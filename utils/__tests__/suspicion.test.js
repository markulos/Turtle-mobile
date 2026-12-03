/**
 * What the Analytics tab decides is worth waking the owner for.
 *
 * Mark, 2026-12-02: "report any suspicious activity". The web's tab SHOWS the
 * door log; the reason a log like that stops being read is that it looks the
 * same on a quiet week as on a bad one. These rules are the other half, and
 * they are where the judgement is — so they are where the tests are.
 *
 * Two things are pinned throughout, and the second matters as much as the
 * first: that a real pattern IS reported, and that an ordinary week reports
 * NOTHING. A rule that fires on a normal day is furniture within a week, and
 * then the one person who can act has stopped looking.
 */
import {
  SEVERITY_ORDER, THRESHOLDS, findSuspicious, isRefusal, refusalsByIp, suspicionSummary,
} from '../suspicion';
import { buildSecurityView } from '../securityLog';

const NOW = Date.UTC(2026, 11, 2, 12, 0, 0);
const ago = (mins) => NOW - mins * 60_000;

/** A suspect row from a pond that KNOWS the difference (sends `refused`). */
const suspect = (over = {}) => ({
  ip: '203.0.113.9', ip_kind: 'internet',
  attempts: 1, succeeded: 0, failed: 0, refused: 0, errored: 0, identifiers: 1,
  first_at: ago(120), last_at: ago(10), ...over,
});

const row = (over = {}) => ({
  id: 1, at: ago(5), kind: 'password', outcome: 'ok', ip: '100.64.0.2',
  ip_kind: 'tailnet', user_agent: 'Turtle', is_bot: 0, identifier: null,
  reason: null, path: '/api/auth/login', ...over,
});

/** A payload shaped like the endpoint's, with a server that HAS the newer
 *  aggregates — so the vault rules are being given real data to look at. */
const payload = (over = {}) => ({
  since: ago(60 * 24 * 7), total: 0,
  recent: [], byOutcome: [], byKind: [], suspects: [],
  logins: [], byOrigin: [], byCountry: [], vaultRecent: [], vaultByKind: [], byDay: [],
  ...over,
});

const find = (over = {}) => {
  const data = payload(over);
  return findSuspicious(data, buildSecurityView(data), NOW);
};
const ids = (list) => list.map((f) => f.id);

describe('an ordinary week reports nothing', () => {
  /** THE MOST IMPORTANT TEST IN THE FILE. */
  test('a quiet pond is silent', () => {
    expect(find()).toEqual([]);
  });

  test('signing in from the internet is not an incident', () => {
    // Mark signs in over 5G constantly. A rule that fired on this would fire
    // daily, which is how an alert becomes wallpaper.
    expect(find({
      recent: [row({ ip_kind: 'internet', outcome: 'ok' })],
      suspects: [suspect({ attempts: 4, succeeded: 4, failed: 0, refused: 0 })],
    })).toEqual([]);
  });

  test('reading your own passwords on your own phone is not an incident', () => {
    expect(find({
      vaultRecent: [
        { at: ago(3), kind: 'vault-read', outcome: 'ok', ip_kind: 'internet' },
        { at: ago(2), kind: 'vault-unlock-request', outcome: 'ok', ip_kind: 'internet' },
        { at: ago(1), kind: 'vault-unlock-approve', outcome: 'ok', ip_kind: 'internet' },
      ],
    })).toEqual([]);
  });

  test('a couple of fumbled codes is a person, not an attack', () => {
    expect(find({ suspects: [suspect({ attempts: 3, failed: 2, refused: 2 })] })).toEqual([]);
  });

  test('two numbers from one address is a household', () => {
    expect(find({ suspects: [suspect({ attempts: 4, failed: 1, refused: 1, identifiers: 2 })] })).toEqual([]);
  });
});

describe('the patterns that are worth a sentence', () => {
  test('refusals and then a way IN is the loudest thing there is', () => {
    const [f, ...rest] = find({
      suspects: [suspect({ attempts: 9, failed: 8, refused: 8, succeeded: 1 })],
    });
    expect(f.id).toBe('break-in:203.0.113.9');
    expect(f.severity).toBe('high');
    expect(f.detail).toMatch(/turned away 8 times and then got in/);
    // It says what to DO. A finding you cannot act on is a statistic.
    expect(f.detail).toMatch(/change your password/i);
    // …and it is the ONLY row for that address: three findings about one
    // address buries the one that matters.
    expect(rest).toEqual([]);
  });

  test('a wall of refusals with no way in', () => {
    const [f] = find({ suspects: [suspect({ attempts: 12, failed: 12, refused: 12 })] });
    expect(f.id).toBe('hammering:203.0.113.9');
    expect(f.severity).toBe('medium');
    expect(f.detail).toMatch(/12 refused tries/);
  });

  test('…and a much bigger wall is louder', () => {
    const [f] = find({ suspects: [suspect({ attempts: 400, failed: 400, refused: 400 })] });
    expect(f.severity).toBe('high');
  });

  test('several numbers tried from one address, and refused', () => {
    const [f] = find({ suspects: [suspect({ attempts: 6, failed: 4, refused: 4, identifiers: 5 })] });
    expect(f.id).toBe('enumeration:203.0.113.9');
    expect(f.detail).toMatch(/5 different numbers/);
  });

  /** A decline means something ASKED. If it was not the owner at a keyboard,
   *  something else wanted their passwords — the most actionable row here. */
  test('a declined vault unlock', () => {
    const [f] = find({
      vaultRecent: [{ at: ago(4), kind: 'vault-unlock-deny', outcome: 'ok' }],
    });
    expect(f.id).toBe('vault-denied');
    expect(f.severity).toBe('high');
    expect(f.at).toBe(ago(4));
  });

  test('a wrong code against the vault', () => {
    const [f] = find({
      vaultRecent: [{ at: ago(6), kind: 'vault-otp-verify', outcome: 'bad-secret' }],
    });
    expect(f.id).toBe('vault-bad-code');
    expect(f.severity).toBe('high');
  });

  test('a correct vault code is not a finding', () => {
    expect(find({
      vaultRecent: [{ at: ago(6), kind: 'vault-otp-verify', outcome: 'ok' }],
    })).toEqual([]);
  });

  test('scanners are mentioned, quietly, and only in bulk', () => {
    const few = find({ recent: Array.from({ length: 5 }, () => row({ is_bot: 1 })) });
    expect(few).toEqual([]);
    const many = find({ recent: Array.from({ length: THRESHOLDS.bots }, () => row({ is_bot: 1 })) });
    expect(ids(many)).toEqual(['bots']);
    expect(many[0].severity).toBe('low');
  });
});

describe('the order they are read in', () => {
  test('loudest first, then most recent', () => {
    const list = find({
      recent: Array.from({ length: 40 }, () => row({ is_bot: 1 })),
      suspects: [
        suspect({ ip: '1.1.1.1', attempts: 12, failed: 12, refused: 12, last_at: ago(90) }),
        suspect({ ip: '2.2.2.2', attempts: 9, failed: 8, refused: 8, succeeded: 1, last_at: ago(30) }),
      ],
      vaultRecent: [{ at: ago(1), kind: 'vault-unlock-deny', outcome: 'ok' }],
    });
    expect(ids(list)).toEqual([
      'vault-denied',          // high, 1m ago
      'break-in:2.2.2.2',      // high, 30m ago
      'hammering:1.1.1.1',     // medium
      'bots',                  // low
    ]);
    // Every severity used is one the panel knows how to colour.
    for (const f of list) expect(SEVERITY_ORDER[f.severity]).toBeGreaterThanOrEqual(0);
  });

  test('ids are stable per subject, so a list can key on them', () => {
    const once = find({ suspects: [suspect({ attempts: 12, failed: 12, refused: 12 })] });
    const twice = find({ suspects: [suspect({ attempts: 12, failed: 12, refused: 12 })] });
    expect(ids(once)).toEqual(ids(twice));
  });
});

describe('the verdict line', () => {
  const S = (sev) => ({ id: sev, severity: sev, title: '', detail: '', count: 1, at: null });

  test('it names the loudest thing present', () => {
    expect(suspicionSummary([S('high'), S('medium')], { rangeLabel: '30 days' }).tone).toBe('high');
    expect(suspicionSummary([S('medium'), S('low')], { rangeLabel: '30 days' }).tone).toBe('medium');
    expect(suspicionSummary([S('low')], { rangeLabel: '30 days' }).tone).toBe('low');
  });

  test('all clear says so, with the window it is talking about', () => {
    const s = suspicionSummary([], { rangeLabel: '7 days' });
    expect(s.tone).toBe('clear');
    expect(s.text).toMatch(/Nothing out of the ordinary in the last 7 days/);
  });

  /**
   * THE DISTINCTION THAT MATTERS. A pond that does not record vault access
   * has not CLEARED the vault — it has not looked. "All clear" would be the
   * most confident possible way of saying "I do not know".
   */
  test('an unrecorded vault is never reported as a clean vault', () => {
    const s = suspicionSummary([], { rangeLabel: '7 days', complete: false });
    expect(s.tone).toBe('partial');
    expect(s.text).toMatch(/vault is not being recorded yet/);
    expect(s.text).not.toMatch(/^Nothing out of the ordinary in the last 7 days\.$/);
  });
});

describe('junk in is not a crash', () => {
  test('no payload at all', () => {
    expect(findSuspicious(null, buildSecurityView(null), NOW)).toEqual([]);
    expect(findSuspicious(undefined, undefined, NOW)).toEqual([]);
  });

  test('a suspect row with missing numbers', () => {
    expect(findSuspicious({ suspects: [{ ip: null }] }, buildSecurityView(null), NOW)).toEqual([]);
  });

  test('an address with no ip still reads as a sentence', () => {
    const [f] = findSuspicious(
      { suspects: [{ ip: null, failed: 30, refused: 30, succeeded: 0, identifiers: 1, last_at: ago(2) }] },
      buildSecurityView(null), NOW,
    );
    expect(f.detail).toMatch(/an unknown address/);
  });

  test('a very long address is cut rather than overflowing a phone row', () => {
    const long = '2001:0db8:85a3:0000:0000:8a2e:0370:7334';
    const [f] = findSuspicious(
      { suspects: [{ ip: long, failed: 30, refused: 30, succeeded: 0, identifiers: 1, last_at: ago(2) }] },
      buildSecurityView(null), NOW,
    );
    expect(f.detail).toContain('…');
    expect(f.detail).not.toContain(long);
  });
});

/**
 * ── THE DAY IT CRIED WOLF ───────────────────────────────────────────────
 *
 * Run against this pond's real 90 days before shipping, the first version of
 * these rules reported TWO successful break-ins and a brute-force campaign.
 * There were none. 49 of the 61 non-`ok` rows were `otp-request → error` —
 * `SMS_SEND_FAILED` and `INVALID_PHONE`, the texting provider and junk input
 * — and counting them as refusals turned an SMS outage into an intrusion.
 *
 * The fixtures below ARE those addresses, with their real shapes. They are
 * the regression: a refusal is the door saying no, an error is this pond
 * failing at its own job, and nothing may ever fold them together again.
 */
describe('the SMS outage that looked like a break-in', () => {
  /** 167.37.63.8: 7 failed sends, 7 good requests, 7 good verifies. The old
   *  rule called this "refused 8 times then got in 14 times". */
  test('failed texts beside successful sign-ins are not a break-in', () => {
    const list = find({
      suspects: [suspect({
        ip: '167.37.63.8', attempts: 22, succeeded: 14, failed: 8, refused: 1, errored: 7, identifiers: 2,
      })],
    });
    expect(ids(list)).toEqual([]);
  });

  /** 139.178.131.78: 16 × otp-request → error, nothing else. The old rule
   *  called this "16 refused tries, none successful". */
  test('an address that only ever got errors is not hammering the door', () => {
    const list = find({
      suspects: [suspect({
        ip: '139.178.131.78', attempts: 16, succeeded: 0, failed: 16, refused: 0, errored: 16, identifiers: 2,
      })],
    });
    // Reported — but as junk, quietly, and not as an attack.
    expect(ids(list)).toEqual(['junk:139.178.131.78']);
    expect(list[0].severity).toBe('low');
    expect(list[0].detail).toMatch(/None of them reached a code/);
  });

  /** 100.105.43.69, on the TAILNET: 8 failed sends and one mistyped code.
   *  The old rule called it a break-in over the owner's own tailnet. */
  test('one fumbled code behind a wall of failed sends is a person', () => {
    expect(find({
      suspects: [suspect({
        ip: '100.105.43.69', ip_kind: 'tailnet',
        attempts: 11, succeeded: 2, failed: 9, refused: 1, errored: 8, identifiers: 1,
      })],
    })).toEqual([]);
  });

  /** …and the outage ITSELF is reported, because it is real and it is the
   *  owner's to fix: a code that never arrives looks like a typo to whoever
   *  was waiting for it. */
  test('the failing texts are reported as an outage, not as an attack', () => {
    const [f] = find({ byError: [{ reason: 'SMS_SEND_FAILED', n: 17 }, { reason: 'INVALID_PHONE', n: 31 }] });
    expect(f.id).toBe('sms-failing');
    expect(f.severity).toBe('medium');
    // The 31 junk submissions are NOT counted as an outage — the texts that
    // failed are the 17, and saying 48 would be wrong in the alarming direction.
    expect(f.detail).toMatch(/17 codes could not be sent/);
    expect(f.title).not.toMatch(/attack|intrusion|suspicious/i);
  });

  test('a single failed text is a bad number, not an outage', () => {
    expect(find({ byError: [{ reason: 'SMS_SEND_FAILED', n: 1 }] })).toEqual([]);
  });
});

describe('a pond that does not split refusals from errors', () => {
  /**
   * The live pond sends `failed` and no `refused`. Trusting `failed` is what
   * produced the phantom break-ins, so against that pond the refusals are
   * counted out of `recent`, where the outcome of each row is visible.
   * Undercounting a real attack by one page is recoverable; inventing one is
   * not.
   */
  const old = (over = {}) => ({ ip: '9.9.9.9', ip_kind: 'internet', attempts: 20, succeeded: 2, failed: 18, identifiers: 1, last_at: ago(5), ...over });

  test('refusals are counted from the rows, not from `failed`', () => {
    const errors = Array.from({ length: 18 }, (_, i) => row({ id: i, ip: '9.9.9.9', outcome: 'error', reason: 'SMS_SEND_FAILED' }));
    expect(ids(find({ suspects: [old()], recent: errors }))).toEqual(['sms-failing']);
  });

  test('…and a real wall of refusals still comes through', () => {
    const refused = Array.from({ length: 18 }, (_, i) => row({ id: i, ip: '9.9.9.9', outcome: 'bad-secret' }));
    const list = find({ suspects: [old({ succeeded: 0 })], recent: refused });
    expect(ids(list)).toEqual(['hammering:9.9.9.9']);
  });

  test('the server’s own count wins when it sends one', () => {
    const r = refusalsByIp({ suspects: [{ ip: 'a', refused: 4 }], recent: [row({ ip: 'a', outcome: 'bad-secret' })] });
    expect(r.whole).toBe(true);
    expect(r.counts.get('a')).toBe(4);
    const d = refusalsByIp({ suspects: [{ ip: 'a', failed: 9 }], recent: [row({ ip: 'a', outcome: 'bad-secret' })] });
    expect(d.whole).toBe(false);
    expect(d.counts.get('a')).toBe(1);
  });

  test('what counts as the door saying no', () => {
    for (const o of ['bad-secret', 'not-invited', 'rate-limited', 'blocked']) expect(isRefusal(o)).toBe(true);
    for (const o of ['ok', 'error', undefined]) expect(isRefusal(o)).toBe(false);
  });
});
