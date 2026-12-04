/**
 * The security log, as the phone's Analytics tab reads it.
 *
 * One fetch of GET /api/auth/attempts (owner-only) feeds every card. The
 * shapes and the arithmetic live here, away from the markup, because the
 * interesting part is not how it is drawn — it is what counts as a sign-in,
 * what counts as an origin, and what to do when the server has not caught up
 * yet.
 *
 * A PORT of the web app's `settings/securityLog.ts`, deliberately rule for
 * rule: the two surfaces answer the same question off the same endpoint, and
 * a phone that disagrees with the browser about how many times somebody was
 * refused is worse than a phone with no panel at all. Where the web file is
 * the reference, this one follows it; the one thing that is NEW here is the
 * suspicion report, which lives in utils/suspicion.js.
 *
 * ── Why half of this is a fallback ───────────────────────────────────────
 * An OTA lands in minutes; a server restart waits for the owner. So this can
 * be on a phone for days before the pond that computes `logins`/`byOrigin`/
 * `byCountry`/`vaultRecent`/`byDay` is running. Rather than render empty
 * cards until then, every one of those is DERIVED from the `recent` page when
 * the server did not send it.
 *
 * The derivation is honestly worse and the UI has to say so: `recent` is one
 * capped page, so a derived count is "in the last 200 events", not "in the
 * last 30 days". `derived` on the result is what the panel reads to put that
 * caveat on screen. Never present a derived number as a total.
 */
/** Windows the owner actually thinks in. 90 days is authWatch's retention. */
export const RANGES = [
  { label: '24h', ms: 24 * 60 * 60 * 1000 },
  { label: '7 days', ms: 7 * 24 * 60 * 60 * 1000 },
  { label: '30 days', ms: 30 * 24 * 60 * 60 * 1000 },
  { label: '90 days', ms: 90 * 24 * 60 * 60 * 1000 },
];

/**
 * Kinds that mean somebody got through the front door. Mirrors authWatch.
 *
 * `login-push-approve` is a sign-in like the other two: a browser approved
 * from a phone holds a seven-day session. Left out, the derived list below
 * would quietly under-count every sign-in that did not cost a text.
 */
export const SIGNIN_KINDS = ['password', 'otp-verify', 'login-push-approve'];

export const isVaultKind = (kind) => typeof kind === 'string' && kind.startsWith('vault-');

/** How each vault kind reads to a person. Mirrors the web panel's wording. */
export const VAULT_KIND_LABEL = {
  'vault-read': 'Passwords read',
  'vault-write': 'Passwords saved',
  'vault-unlock-request': 'Unlock asked of your phone',
  'vault-unlock-approve': 'Unlock approved on your phone',
  'vault-unlock-deny': 'Unlock declined on your phone',
  'vault-otp-verify': 'Vault SMS code',
};

export const vaultLabel = (kind) => VAULT_KIND_LABEL[kind] || kind;

export function ago(ts, now = Date.now()) {
  const s = Math.max(0, Math.round((now - Number(ts)) / 1000));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  if (s < 86400) return `${Math.round(s / 3600)}h ago`;
  return `${Math.round(s / 86400)}d ago`;
}

/** How an origin reads in a sentence. */
export const ORIGIN_LABEL = {
  loopback: 'This machine',
  lan: 'Local network',
  tailnet: 'Tailnet',
  internet: 'Internet',
  unknown: 'Unknown',
};

export const originLabel = (kind) => ORIGIN_LABEL[kind || 'unknown'] || kind || 'Unknown';

/**
 * A readable device from a user-agent.
 *
 * Deliberately coarse. A full UA parser is a dependency and a maintenance
 * subscription, and the question this answers is "was that my laptop or my
 * phone", which three families and three systems cover. Order matters: Edge
 * and Chrome both say "Chrome", and every iOS browser says "Safari".
 */
export function deviceFromUserAgent(ua) {
  if (!ua) return 'Unknown device';
  const s = String(ua).toLowerCase();

  let browser = 'Browser';
  if (s.includes('edg/') || s.includes('edga/')) browser = 'Edge';
  else if (s.includes('opr/') || s.includes('opera')) browser = 'Opera';
  else if (s.includes('firefox')) browser = 'Firefox';
  else if (s.includes('chrome') || s.includes('crios')) browser = 'Chrome';
  else if (s.includes('safari')) browser = 'Safari';
  else if (s.includes('okhttp') || s.includes('expo')) browser = 'Turtle app';
  else if (s.includes('curl') || s.includes('wget') || s.includes('python')) browser = 'Script';

  let os = '';
  if (s.includes('iphone') || s.includes('ipad') || s.includes('ios')) os = 'iOS';
  else if (s.includes('android')) os = 'Android';
  else if (s.includes('windows')) os = 'Windows';
  else if (s.includes('mac os') || s.includes('macintosh')) os = 'macOS';
  else if (s.includes('linux')) os = 'Linux';

  return os ? `${browser} · ${os}` : browser;
}

/** The place a row happened, when geo has resolved it. */
export function placeLabel(a) {
  const parts = [a?.city, a?.region, a?.country].filter((p) => !!p && String(p).trim() !== '');
  if (parts.length === 0) return null;
  // City and region are often the same word for a city-state; don't say it twice.
  return Array.from(new Set(parts)).join(', ');
}

/**
 * The view model every card reads, with the server's own aggregates when it
 * has them and a derivation from `recent` when it does not.
 */
export function buildSecurityView(data) {
  const recent = (data && data.recent) || [];
  const derived = new Set();

  const logins = data?.logins ?? (() => {
    derived.add('logins');
    return recent.filter((a) => a.outcome === 'ok' && SIGNIN_KINDS.includes(a.kind));
  })();

  const byOrigin = data?.byOrigin ?? (() => {
    derived.add('byOrigin');
    const acc = new Map();
    const seen = new Map();
    for (const a of recent) {
      const k = a.ip_kind || 'unknown';
      const row = acc.get(k) || { ip_kind: k, attempts: 0, succeeded: 0, failed: 0, addresses: 0 };
      row.attempts += 1;
      if (a.outcome === 'ok') row.succeeded += 1; else row.failed += 1;
      acc.set(k, row);
      if (a.ip) {
        const ips = seen.get(k) || new Set();
        ips.add(a.ip);
        seen.set(k, ips);
      }
    }
    for (const [k, row] of acc) row.addresses = seen.get(k)?.size ?? 0;
    return [...acc.values()].sort((x, y) => y.attempts - x.attempts);
  })();

  const byCountry = data?.byCountry ?? (() => {
    derived.add('byCountry');
    const acc = new Map();
    const seen = new Map();
    for (const a of recent) {
      if (!a.country) continue;
      const row = acc.get(a.country) || { country: a.country, attempts: 0, addresses: 0 };
      row.attempts += 1;
      acc.set(a.country, row);
      if (a.ip) {
        const ips = seen.get(a.country) || new Set();
        ips.add(a.ip);
        seen.set(a.country, ips);
      }
    }
    for (const [c, row] of acc) row.addresses = seen.get(c)?.size ?? 0;
    return [...acc.values()].sort((x, y) => y.attempts - x.attempts);
  })();

  const vaultRecent = data?.vaultRecent ?? (() => {
    derived.add('vaultRecent');
    return recent.filter((a) => isVaultKind(a.kind));
  })();

  const vaultByKind = data?.vaultByKind ?? (() => {
    derived.add('vaultByKind');
    const acc = new Map();
    for (const a of vaultRecent) acc.set(a.kind, (acc.get(a.kind) || 0) + 1);
    return [...acc.entries()].map(([kind, n]) => ({ kind, n }));
  })();

  const byDay = data?.byDay ?? (() => {
    derived.add('byDay');
    const acc = new Map();
    for (const a of recent) {
      // Local midnight, matching the server's `'localtime'` bucketing.
      const d = new Date(a.at);
      const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      const row = acc.get(day) || { day, attempts: 0, succeeded: 0, failed: 0 };
      row.attempts += 1;
      if (a.outcome === 'ok') row.succeeded += 1; else row.failed += 1;
      acc.set(day, row);
    }
    return [...acc.values()].sort((x, y) => x.day.localeCompare(y.day));
  })();

  return { logins, byOrigin, byCountry, vaultRecent, vaultByKind, byDay, derived };
}

/** Successes and refusals across the window, from the server's own counts. */
export function outcomeTotals(data) {
  const rows = (data && data.byOutcome) || [];
  return {
    ok: rows.find((o) => o.outcome === 'ok')?.n || 0,
    failed: rows.filter((o) => o.outcome !== 'ok').reduce((n, o) => n + o.n, 0),
  };
}

/**
 * How many rows the server will return in a list before it stops.
 *
 * `logins` and `vaultRecent` are capped server-side. A tile that prints
 * `list.length` therefore stops counting at the cap and goes on looking like
 * a total, which is the quiet kind of wrong — so a count that has hit the cap
 * renders as "100+" rather than "100".
 */
export const LIST_CAP = 100;

/** A count for a tile, honest about having been truncated. */
export function cappedCount(n) {
  return n >= LIST_CAP ? `${LIST_CAP}+` : String(n);
}

/**
 * How many vault events happened in the window.
 *
 * From `vaultByKind`, which the server counts across the WHOLE window — not
 * from the length of `vaultRecent`, which is one capped page. Those two
 * disagreed on screen in the browser: the overview tile said 3 while the
 * vault card's own tiles summed to 20.
 */
export function vaultEventCount(view) {
  const summed = (view?.vaultByKind || []).reduce((n, k) => n + k.n, 0);
  return summed || (view?.vaultRecent || []).length;
}

/**
 * DOES THIS POND RECORD VAULT ACCESS AT ALL?
 *
 * Not the same question as "did anything touch the vault", and conflating
 * them is a lie by omission: a pond that predates the vault kinds returns no
 * vault rows, which an empty card reads as "nothing has touched your
 * passwords" — the most reassuring possible rendering of "I have no idea".
 *
 * The server sending `vaultByKind` AT ALL is the tell, which is why
 * `buildSecurityView` records what it had to derive. Feature-detected on a
 * field rather than a version, because the field is the thing we need.
 */
export function vaultRecordingKnown(view) {
  return !view?.derived?.has('vaultByKind');
}
