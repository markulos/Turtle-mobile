/**
 * The door log's model, as the phone reads it.
 *
 * A PORT of the web app's `settings/securityLog.ts`, so the thing worth
 * pinning hardest is that the two agree: both surfaces answer the same
 * question off the same endpoint, and a phone that says a different number
 * of refusals than the browser is worse than a phone with no panel.
 *
 * The other half is the FALLBACK. An OTA lands in minutes and a server
 * restart waits for the owner, so this runs against a pond that does not
 * send `logins`/`byOrigin`/`byCountry`/`vaultRecent`/`byDay` for as long as
 * it takes — and a derived number must never be presented as a total.
 */
import {
  LIST_CAP, RANGES, ago, buildSecurityView, cappedCount, deviceFromUserAgent,
  isVaultKind, originLabel, outcomeTotals, placeLabel, vaultEventCount,
  vaultLabel, vaultRecordingKnown,
} from '../securityLog';

const NOW = Date.UTC(2026, 11, 2, 12, 0, 0);
const at = (mins) => NOW - mins * 60_000;

const row = (over = {}) => ({
  id: 1, at: at(5), kind: 'password', outcome: 'ok', ip: '100.64.0.2',
  ip_kind: 'tailnet', user_agent: null, is_bot: 0, identifier: null,
  reason: null, path: null, ...over,
});

describe('reading a row', () => {
  test('how long ago, in the units a person uses', () => {
    expect(ago(NOW - 5_000, NOW)).toBe('5s ago');
    expect(ago(NOW - 5 * 60_000, NOW)).toBe('5m ago');
    expect(ago(NOW - 5 * 3600_000, NOW)).toBe('5h ago');
    expect(ago(NOW - 5 * 86400_000, NOW)).toBe('5d ago');
  });

  test('a clock skew does not produce a negative age', () => {
    expect(ago(NOW + 60_000, NOW)).toBe('0s ago');
  });

  test('an origin reads as a place, not a field name', () => {
    expect(originLabel('loopback')).toBe('This machine');
    expect(originLabel('tailnet')).toBe('Tailnet');
    expect(originLabel('internet')).toBe('Internet');
    expect(originLabel(null)).toBe('Unknown');
    // An origin the server grows later still renders as itself rather than
    // disappearing into "Unknown".
    expect(originLabel('starlink')).toBe('starlink');
  });

  /** Order matters: Edge and Chrome both say "Chrome", and every iOS
   *  browser says "Safari". */
  test('a user-agent reads as a device', () => {
    expect(deviceFromUserAgent('Mozilla/5.0 (Windows NT 10.0) Chrome/120 Edg/120')).toBe('Edge · Windows');
    expect(deviceFromUserAgent('Mozilla/5.0 (Macintosh) Chrome/120 Safari/537')).toBe('Chrome · macOS');
    expect(deviceFromUserAgent('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0) Safari/604')).toBe('Safari · iOS');
    expect(deviceFromUserAgent('okhttp/4.9 expo')).toBe('Turtle app');
    expect(deviceFromUserAgent('curl/8.4.0')).toBe('Script');
    expect(deviceFromUserAgent(null)).toBe('Unknown device');
  });

  test('a place does not say the same word twice', () => {
    expect(placeLabel({ city: 'Toronto', region: 'Ontario', country: 'CA' })).toBe('Toronto, Ontario, CA');
    expect(placeLabel({ city: 'Singapore', region: 'Singapore', country: 'SG' })).toBe('Singapore, SG');
    expect(placeLabel({})).toBeNull();
  });

  test('the vault kinds are named for people', () => {
    expect(isVaultKind('vault-read')).toBe(true);
    expect(isVaultKind('password')).toBe(false);
    expect(vaultLabel('vault-unlock-deny')).toBe('Unlock declined on your phone');
    // An unknown kind renders as itself rather than vanishing.
    expect(vaultLabel('vault-something-new')).toBe('vault-something-new');
  });

  test('90 days is the longest window, because that is the retention', () => {
    expect(RANGES.at(-1).ms).toBe(90 * 24 * 60 * 60 * 1000);
  });
});

describe('totals come from the server, not from the page', () => {
  test('successes and refusals are summed off byOutcome', () => {
    expect(outcomeTotals({
      byOutcome: [{ outcome: 'ok', n: 12 }, { outcome: 'bad-secret', n: 40 }, { outcome: 'blocked', n: 3 }],
    })).toEqual({ ok: 12, failed: 43 });
    expect(outcomeTotals(null)).toEqual({ ok: 0, failed: 0 });
  });

  /**
   * `logins` and `vaultRecent` are capped server-side, so a tile that prints
   * `list.length` stops counting at the cap while still looking like a total.
   */
  test('a count that hit the cap says so', () => {
    expect(cappedCount(7)).toBe('7');
    expect(cappedCount(LIST_CAP)).toBe('100+');
    expect(cappedCount(LIST_CAP + 50)).toBe('100+');
  });

  /** These two disagreed on screen in the browser: the overview tile said 3
   *  while the vault card's own tiles summed to 20. */
  test('vault events are counted over the window, not over the page', () => {
    expect(vaultEventCount({
      vaultByKind: [{ kind: 'vault-read', n: 18 }, { kind: 'vault-write', n: 2 }],
      vaultRecent: [row(), row(), row()],
    })).toBe(20);
    // …falling back to the page only when there are no counts at all.
    expect(vaultEventCount({ vaultByKind: [], vaultRecent: [row(), row()] })).toBe(2);
  });
});

describe('a pond that has not caught up yet', () => {
  const recent = [
    row({ id: 1, kind: 'password', outcome: 'ok', ip: '1.1.1.1', ip_kind: 'internet', country: 'CA' }),
    row({ id: 2, kind: 'password', outcome: 'bad-secret', ip: '1.1.1.1', ip_kind: 'internet', country: 'CA' }),
    row({ id: 3, kind: 'otp-verify', outcome: 'ok', ip: '100.64.0.2', ip_kind: 'tailnet' }),
    row({ id: 4, kind: 'vault-read', outcome: 'ok', ip: '100.64.0.2', ip_kind: 'tailnet' }),
  ];

  test('every card is derived from the page, and SAYS it was', () => {
    const v = buildSecurityView({ recent });
    expect(v.logins.map((l) => l.id)).toEqual([1, 3]);
    expect(v.byOrigin).toEqual([
      { ip_kind: 'internet', attempts: 2, succeeded: 1, failed: 1, addresses: 1 },
      { ip_kind: 'tailnet', attempts: 2, succeeded: 2, failed: 0, addresses: 1 },
    ]);
    expect(v.byCountry).toEqual([{ country: 'CA', attempts: 2, addresses: 1 }]);
    expect(v.vaultRecent.map((r) => r.id)).toEqual([4]);
    expect(v.vaultByKind).toEqual([{ kind: 'vault-read', n: 1 }]);
    // Every one of them flagged, so the panel can caveat the number.
    for (const k of ['logins', 'byOrigin', 'byCountry', 'vaultRecent', 'vaultByKind', 'byDay']) {
      expect(v.derived.has(k)).toBe(true);
    }
  });

  test('the server’s own aggregates win, and are not flagged', () => {
    const v = buildSecurityView({
      recent,
      logins: [row({ id: 99 })],
      byOrigin: [{ ip_kind: 'lan', attempts: 5, succeeded: 5, failed: 0, addresses: 2 }],
      byCountry: [{ country: 'US', attempts: 9, addresses: 3 }],
      vaultRecent: [row({ id: 98, kind: 'vault-write' })],
      vaultByKind: [{ kind: 'vault-write', n: 40 }],
      byDay: [{ day: '2026-12-01', attempts: 3, succeeded: 3, failed: 0 }],
    });
    expect(v.logins.map((l) => l.id)).toEqual([99]);
    expect(v.byCountry[0].country).toBe('US');
    expect(v.vaultByKind[0].n).toBe(40);
    expect(v.derived.size).toBe(0);
  });

  /**
   * THE ONE THAT IS NOT JUST A CAVEAT. A pond that predates vault recording
   * returns no vault rows — and an empty card reads as "nothing has touched
   * your passwords", which is the most reassuring possible rendering of "I
   * have no idea". The panel has to be able to tell those apart.
   */
  test('an unrecorded vault is distinguishable from a quiet one', () => {
    expect(vaultRecordingKnown(buildSecurityView({ recent: [] }))).toBe(false);
    expect(vaultRecordingKnown(buildSecurityView({ recent: [], vaultByKind: [] }))).toBe(true);
  });

  test('an empty day bucket is grouped at local midnight, like the server does', () => {
    const v = buildSecurityView({ recent: [row({ at: NOW })] });
    const d = new Date(NOW);
    const expected = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    expect(v.byDay).toEqual([{ day: expected, attempts: 1, succeeded: 1, failed: 0 }]);
  });

  test('no payload at all is empty, not a crash', () => {
    const v = buildSecurityView(null);
    expect(v.logins).toEqual([]);
    expect(v.byOrigin).toEqual([]);
    expect(v.vaultRecent).toEqual([]);
  });
});
