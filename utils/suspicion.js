/**
 * ── WHAT, IF ANYTHING, LOOKS WRONG ──────────────────────────────────────
 *
 * Mark, 2026-12-02: "have the analytics tab in the mobile app for the owner
 * account like in the web/desktop and report any suspicious activity".
 *
 * The web's Analytics tab SHOWS the door log: totals, origins, sign-ins, the
 * vault. Reading it is the owner's job, and the reason a log like that stops
 * being read is that it looks the same on a quiet week as on a bad one. This
 * is the other half: the same data, reduced to the handful of sentences worth
 * waking somebody for, or to "nothing out of the ordinary" when there is
 * genuinely nothing.
 *
 * Pure, and the whole module is rules. It is where the judgement lives, so it
 * is where the tests are.
 *
 * ── THE RULES IT WILL NOT HAVE ──────────────────────────────────────────
 *
 * Every rule below had to survive one question: would it fire on a normal
 * week in THIS pond? Two that did not, and are deliberately absent:
 *
 *   · "a sign-in from the open internet". Mark signs in over 5G constantly.
 *     An alert that fires daily is furniture within a week.
 *   · "the vault was read from the internet". Same reason — reading your own
 *     passwords on your phone is the feature, not an incident.
 *
 * What is left is failure, repetition, and things the owner did not ask for.
 * A quiet report is the correct output almost always, and a report that cries
 * wolf is worse than no report, because it trains the one person who can act
 * to stop looking.
 */

/** Ranked loudest-first. The panel colours on this and sorts by it. */
export const SEVERITY_ORDER = { high: 0, medium: 1, low: 2 };

/**
 * ── A REFUSAL IS THE DOOR SAYING NO. AN ERROR IS THE POND FAILING. ──────
 *
 * The single most important line in this file, and it was learned the hard
 * way: the first version counted everything that was not `ok` as a refusal,
 * and run against this pond's real 90 days it reported two successful
 * break-ins and a brute-force campaign. There were none. 49 of the 61 non-ok
 * rows were `otp-request → error` — `SMS_SEND_FAILED` and `INVALID_PHONE` —
 * which is the texting provider and junk input, not a person being turned
 * away.
 *
 * It would have cried wolf on the first day it shipped, which is the exact
 * failure this module exists to avoid: the first false alarm is the last
 * time anybody reads the report.
 *
 * So only these count toward a suspicion. `error` has its own finding, and
 * it is worded as an outage rather than an attack.
 */
export const REFUSAL_OUTCOMES = ['bad-secret', 'not-invited', 'rate-limited', 'blocked'];

export const isRefusal = (outcome) => REFUSAL_OUTCOMES.includes(outcome);

/**
 * ── THRESHOLDS ──────────────────────────────────────────────────────────
 *
 * Named, because every one of them is a judgement that someone will want to
 * revisit, and a bare `>= 5` in a condition is a judgement nobody can find.
 */
export const THRESHOLDS = {
  /** Refusals from one address before it is worth a sentence. A wrong code
   *  typed twice is a person; ten is not. */
  hammering: 10,
  /** …and the point where it stops being someone fumbling at all. */
  hammeringLoud: 50,
  /** Refusals from an address that then SUCCEEDED. Deliberately low: the
   *  pattern matters far more than the count, and five wrong tries before a
   *  right one is not how anyone signs into their own pond. */
  breakIn: 5,
  /** Distinct identifiers (phone numbers) tried from one address. Two can be
   *  a household; three is someone working through a list. */
  enumeration: 3,
  /** Bot-flagged requests at the door before it is worth mentioning. Scanners
   *  are constant background noise on any public address, so this is high and
   *  the finding is only ever `low`. */
  bots: 25,
  /** Malformed sign-in submissions from one address — junk typed into the
   *  phone-number box, which never reaches a code. Automated poking that got
   *  nowhere, so it is reported quietly and only in bulk. */
  junk: 8,
  /** Texts the pond FAILED to send before the owner should hear about it.
   *  One is a bad number; a dozen means nobody can sign in. */
  smsFailures: 5,
};

/**
 * HOW MANY TIMES EACH ADDRESS WAS ACTUALLY REFUSED.
 *
 * `suspects[].refused` is the right answer and is counted over the whole
 * window — but only a pond that knows the difference sends it. Against an
 * older one, `failed` lumps refusals in with the pond's own SMS errors, so
 * trusting it is what produced the phantom break-ins.
 *
 * The fallback counts refusals out of `recent`, which is honest about WHAT
 * it is counting at the cost of only seeing one capped page. Undercounting a
 * real attack by a page is recoverable; inventing one is not.
 */
export function refusalsByIp(data) {
  const out = new Map();
  const suspects = (data && data.suspects) || [];
  const serverKnows = suspects.some((s) => typeof s.refused === 'number');
  if (serverKnows) {
    for (const s of suspects) out.set(s.ip, Number(s.refused) || 0);
    return { counts: out, whole: true };
  }
  for (const a of (data && data.recent) || []) {
    if (!a.ip || !isRefusal(a.outcome)) continue;
    out.set(a.ip, (out.get(a.ip) || 0) + 1);
  }
  return { counts: out, whole: false };
}

/** A short, exact address label. Long IPv6 is unreadable on a phone row. */
const shortIp = (ip) => {
  const s = String(ip || '').trim();
  if (!s) return 'an unknown address';
  return s.length > 24 ? `${s.slice(0, 22)}…` : s;
};

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

/**
 * Every finding the data supports, loudest first.
 *
 * `data` is the raw /api/auth/attempts payload; `view` is buildSecurityView's
 * result (needed for the vault, which the payload may not carry).
 *
 * Each finding: { id, severity, title, detail, count, at }.
 *   · `id` is stable per subject, so a list can key on it and a future
 *     "dismiss this" has something to remember.
 *   · `at` is the most recent moment the finding is about, or null — the
 *     panel puts an "ago" on it, and a finding with no time is not sortable
 *     by recency and should not pretend to be.
 */
export function findSuspicious(data, view, now = Date.now()) {
  const out = [];
  const suspects = (data && data.suspects) || [];
  const { counts: refusals } = refusalsByIp(data);

  for (const s of suspects) {
    // REFUSALS, not `failed` — see REFUSAL_OUTCOMES. This is the line that
    // decides whether an SMS outage reads as a break-in.
    const failed = refusals.get(s.ip) || 0;
    const succeeded = Number(s.succeeded) || 0;
    const identifiers = Number(s.identifiers) || 0;
    // What the pond itself botched for this address: junk in the number box,
    // or a text it could not send. Never a suspicion on its own.
    const errored = typeof s.errored === 'number'
      ? s.errored
      : Math.max(0, (Number(s.failed) || 0) - failed);

    /**
     * Junk submitted to the login — a number that never parsed, so no code
     * was ever sent and nothing was ever refused. Automated poking that got
     * nowhere. Worth a quiet line so a burst has somewhere to be seen, never
     * an alarm: it is the sound of the internet, not of a break-in.
     */
    if (failed === 0 && succeeded === 0 && errored >= THRESHOLDS.junk) {
      out.push({
        id: `junk:${s.ip}`,
        severity: 'low',
        title: 'Junk submitted to the sign-in box',
        detail: `${plural(errored, 'malformed try', 'malformed tries')} from ${shortIp(s.ip)}.`
          + ' None of them reached a code — automated poking that got nowhere.',
        count: errored,
        at: Number(s.last_at) || null,
      });
      continue;
    }

    /**
     * THE ONE THAT MATTERS MOST: refusals, and then a way in.
     *
     * Reported even when the same address also trips the rules below, and
     * reported INSTEAD of them — "they got in" is the headline, and three
     * rows about one address buries it.
     */
    if (failed >= THRESHOLDS.breakIn && succeeded > 0) {
      out.push({
        id: `break-in:${s.ip}`,
        severity: 'high',
        title: 'Refused repeatedly, then signed in',
        detail: `${shortIp(s.ip)} was turned away ${plural(failed, 'time', 'times')} and then got in`
          + `${succeeded > 1 ? ` ${plural(succeeded, 'time', 'times')}` : ''}.`
          + ' If that was not you, change your password.',
        count: failed,
        at: Number(s.last_at) || null,
      });
      continue;
    }

    if (failed >= THRESHOLDS.hammering) {
      out.push({
        id: `hammering:${s.ip}`,
        severity: failed >= THRESHOLDS.hammeringLoud ? 'high' : 'medium',
        title: 'Repeated failed sign-ins',
        detail: `${plural(failed, 'refused try', 'refused tries')} from ${shortIp(s.ip)}, none of them successful.`,
        count: failed,
        at: Number(s.last_at) || null,
      });
      continue;
    }

    /**
     * Several different numbers from one address is someone working through
     * a list rather than someone mistyping their own. Only when it FAILED:
     * a household signing in from one router is the same address and several
     * identifiers, and all of those succeed.
     */
    if (identifiers >= THRESHOLDS.enumeration && failed > 0) {
      out.push({
        id: `enumeration:${s.ip}`,
        severity: 'medium',
        title: 'Several accounts tried from one address',
        detail: `${shortIp(s.ip)} tried ${plural(identifiers, 'different number', 'different numbers')}`
          + ` and was refused ${plural(failed, 'time', 'times')}.`,
        count: identifiers,
        at: Number(s.last_at) || null,
      });
    }
  }

  out.push(...vaultFindings(view));
  out.push(...pondFindings(data));

  const bots = (data?.recent || []).filter((a) => a.is_bot).length;
  if (bots >= THRESHOLDS.bots) {
    out.push({
      id: 'bots',
      severity: 'low',
      title: 'Automated scanners at the door',
      detail: `${plural(bots, 'request', 'requests')} from tools rather than browsers.`
        + ' Normal for an address the internet can see; worth knowing, not worth acting on.',
      count: bots,
      at: null,
    });
  }

  return out.sort((a, b) => {
    const s = SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity];
    if (s !== 0) return s;
    if ((b.at || 0) !== (a.at || 0)) return (b.at || 0) - (a.at || 0);
    return (b.count || 0) - (a.count || 0);
  });
}

/**
 * ── WHAT THE POND ITSELF GOT WRONG ──────────────────────────────────────
 *
 * Not security, and worded so nobody mistakes it for security — but it
 * belongs on this page, because the data that proves it is right here and
 * the owner is the only person who can fix it.
 *
 * A pond that cannot send its sign-in codes is a pond nobody can sign in to,
 * and that fails SILENTLY: the person trying just sees a code that never
 * arrives and assumes they typed something wrong. On this pond it had been
 * happening for weeks before anyone looked.
 *
 * `byError` is the server's count over the whole window; without it the
 * reasons are counted out of `recent`, which is one capped page.
 */
function pondFindings(data) {
  const out = [];
  const rows = data?.byError ?? (() => {
    const acc = new Map();
    for (const a of data?.recent || []) {
      if (a.outcome !== 'error') continue;
      const reason = a.reason || 'unknown';
      acc.set(reason, (acc.get(reason) || 0) + 1);
    }
    return [...acc.entries()].map(([reason, n]) => ({ reason, n }));
  })();

  // Only the one that means the pond is BROKEN. `INVALID_PHONE` is somebody
  // typing nonsense into the box, which is the junk rule's business, not an
  // outage — counting it here would say the texts are failing when they are
  // not.
  const sendFailed = rows
    .filter((r) => /SEND_FAILED|PROVIDER|BALANCE|FUNDS/i.test(r.reason || ''))
    .reduce((n, r) => n + (Number(r.n) || 0), 0);

  if (sendFailed >= THRESHOLDS.smsFailures) {
    out.push({
      id: 'sms-failing',
      severity: 'medium',
      title: 'Sign-in texts are failing to send',
      detail: `${plural(sendFailed, 'code could not be sent', 'codes could not be sent')}.`
        + ' Anyone it happened to saw a text that never arrived and no reason why —'
        + ' check the texting account has credit.',
      count: sendFailed,
      at: null,
    });
  }
  return out;
}

/**
 * The vault's own findings.
 *
 * Read off `vaultRecent`, which is the rows themselves — the per-kind counts
 * cover the whole window but carry no time, and "when" is most of what makes
 * one of these worth reading.
 *
 * Note what is NOT here: a wrong MASTER PASSWORD. It is verified in the
 * browser and the pond only ever holds ciphertext, so no such event exists to
 * find. The panel says that out loud rather than letting a quiet report imply
 * a check that was never made.
 */
function vaultFindings(view) {
  const rows = (view && view.vaultRecent) || [];
  const out = [];

  /**
   * AN UNLOCK NOBODY ASKED FOR. A decline is the owner tapping "no" on their
   * own phone — which means something ASKED, and if it was not you at a
   * keyboard, something else wanted your passwords. The most actionable thing
   * in the whole log.
   */
  const denied = rows.filter((r) => r.kind === 'vault-unlock-deny');
  if (denied.length > 0) {
    out.push({
      id: 'vault-denied',
      severity: 'high',
      title: 'A vault unlock was declined',
      detail: `${plural(denied.length, 'unlock request was', 'unlock requests were')} declined on your phone.`
        + ' Each one means something asked for your passwords — if you did not, that is worth chasing.',
      count: denied.length,
      at: Math.max(...denied.map((r) => Number(r.at) || 0)) || null,
    });
  }

  // A wrong SMS second factor on the vault specifically. The front door's
  // wrong codes are counted by the rules above; this one is the vault.
  const badCode = rows.filter((r) => r.kind === 'vault-otp-verify' && r.outcome !== 'ok');
  if (badCode.length > 0) {
    out.push({
      id: 'vault-bad-code',
      severity: 'high',
      title: 'Wrong vault SMS code',
      detail: `${plural(badCode.length, 'wrong code was', 'wrong codes were')} entered against the vault.`,
      count: badCode.length,
      at: Math.max(...badCode.map((r) => Number(r.at) || 0)) || null,
    });
  }

  // Passwords being REPLACED is not suspicious on its own — it is the owner
  // saving a password — so this is `low` and exists only so a write nobody
  // remembers making has somewhere to be noticed.
  const writes = rows.filter((r) => r.kind === 'vault-write' && r.outcome === 'ok');
  if (writes.length > 0) {
    out.push({
      id: 'vault-writes',
      severity: 'low',
      title: 'Passwords were saved',
      detail: `${plural(writes.length, 'change', 'changes')} written to the vault.`
        + ' Expected if that was you.',
      count: writes.length,
      at: Math.max(...writes.map((r) => Number(r.at) || 0)) || null,
    });
  }

  return out;
}

/**
 * The one-line verdict above the list.
 *
 * Says the reassuring thing ONLY when the data could have shown otherwise —
 * see `vaultRecordingKnown`. A pond that does not record vault access has not
 * cleared the vault; it has not looked, and "all clear" would be the most
 * confident possible way of saying "I do not know".
 */
export function suspicionSummary(findings, { rangeLabel = 'this period', complete = true } = {}) {
  const high = findings.filter((f) => f.severity === 'high').length;
  const medium = findings.filter((f) => f.severity === 'medium').length;
  if (high > 0) {
    return { tone: 'high', text: `${plural(high, 'thing', 'things')} worth your attention in the last ${rangeLabel}.` };
  }
  if (medium > 0) {
    return { tone: 'medium', text: `${plural(medium, 'thing', 'things')} to glance at in the last ${rangeLabel}.` };
  }
  if (findings.length > 0) {
    return { tone: 'low', text: `Nothing alarming in the last ${rangeLabel} — a couple of notes below.` };
  }
  return complete
    ? { tone: 'clear', text: `Nothing out of the ordinary in the last ${rangeLabel}.` }
    : { tone: 'partial', text: `Nothing out of the ordinary at the door in the last ${rangeLabel}. The vault is not being recorded yet.` };
}
