/**
 * The push switches — utils/notificationPrefs.
 *
 * The pond gates every push on `settings.notifications.<key>` and sends unless
 * the key is exactly `false`. Two things follow, and both are what these pin:
 * an unwritten key is ON, and a PATCH has to carry the WHOLE notifications
 * object — `/me/settings` merges one level, so posting only the key that
 * changed would un-mute everything else.
 */
import {
  NOTIFICATION_PREFS, NOTIFICATION_PREF_KEYS, nextPrefs, prefsFromSettings,
} from '../notificationPrefs';

test('every switch has a key, a label and a reason to exist', () => {
  expect(NOTIFICATION_PREFS.length).toBeGreaterThanOrEqual(5);
  for (const p of NOTIFICATION_PREFS) {
    expect(typeof p.key).toBe('string');
    expect(p.label.length).toBeGreaterThan(0);
    expect(p.description.length).toBeGreaterThan(20);
  }
  // The keys are the pond's own (server.js NOTIF_TYPE_TO_PREF). A typo here is
  // a switch wired to nothing — it would turn itself off and change nothing.
  expect(NOTIFICATION_PREF_KEYS).toEqual(
    expect.arrayContaining(['shares', 'messages', 'taskAssignment', 'taskReminders', 'pomodoro']),
  );
});

test('vaultUnlock is NOT a switch', () => {
  // It is not news, it is the web vault asking this phone to approve an
  // unlock. A switch would let somebody turn off the thing they are about to
  // go looking for, and it would read as the vault being broken.
  expect(NOTIFICATION_PREF_KEYS).not.toContain('vaultUnlock');
});

describe('reading the switches', () => {
  test('a pond that has never been asked says everything is ON', () => {
    const on = prefsFromSettings(null);
    for (const key of NOTIFICATION_PREF_KEYS) expect(on[key]).toBe(true);
    expect(prefsFromSettings({})).toEqual(on);
    expect(prefsFromSettings({ notifications: null })).toEqual(on);
  });

  test('only an explicit false is off', () => {
    const prefs = prefsFromSettings({ notifications: { shares: false, messages: true, pomodoro: 0 } });
    expect(prefs.shares).toBe(false);
    expect(prefs.messages).toBe(true);
    // 0 is not `false` — the pond's rule is literal, and guessing here would
    // mute something the server is still sending.
    expect(prefs.pomodoro).toBe(true);
  });
});

describe('writing one switch', () => {
  test('sends back every key, not just the one that moved', () => {
    const settings = { notifications: { messages: false } };
    const next = nextPrefs(settings, 'shares', false);
    expect(next.shares).toBe(false);
    // Still muted. Sending `{ shares: false }` alone would have un-muted it.
    expect(next.messages).toBe(false);
    for (const key of NOTIFICATION_PREF_KEYS) expect(typeof next[key]).toBe('boolean');
  });

  test('keeps a key this build has never heard of', () => {
    // A newer client may have written one; an older one must not erase it.
    const next = nextPrefs({ notifications: { wormholes: false } }, 'shares', false);
    expect(next.wormholes).toBe(false);
    expect(next.shares).toBe(false);
  });

  test('turning one back on leaves the rest alone', () => {
    const muted = nextPrefs({ notifications: { shares: false, messages: false } }, 'shares', true);
    expect(muted.shares).toBe(true);
    expect(muted.messages).toBe(false);
  });

  test('survives being handed nothing at all', () => {
    const next = nextPrefs(null, 'shares', false);
    expect(next.shares).toBe(false);
    expect(next.messages).toBe(true);
  });
});


/**
 * ── THE SWITCHES THE POND'S OWN WORK NEEDS ───────────────────────────────
 *
 * Mark, 2026-12-23. The failure mode as this list grows is a push type with
 * no switch: unlisted means ungated means always-on, and the only recourse
 * left to a person is to silence the whole app. These are the keys the pond
 * gates on (NOTIF_TYPE_TO_PREF in server.js).
 */
describe('a switch for everything the pond can send', () => {
  const keys = NOTIFICATION_PREFS.map((p) => p.key);

  it('offers the grouped ones', () => {
    expect(keys).toEqual(expect.arrayContaining(['downloads', 'uploads', 'transcripts']));
  });

  it('…and the urgent-email one the pond has gated all along', () => {
    expect(keys).toContain('mail');
  });

  it('has ONE switch for downloads, both outcomes', () => {
    // "Tell me about downloads" is one question; a separate row for failures
    // would be a switch nobody can answer.
    expect(keys.filter((k) => k.startsWith('download'))).toEqual(['downloads']);
  });

  it('still refuses a switch for the vault unlock', () => {
    // It is a request, not news — see the module header.
    expect(keys).not.toContain('vaultUnlock');
  });

  it('every switch says what it is for, in words', () => {
    for (const p of NOTIFICATION_PREFS) {
      expect(p.label.length).toBeGreaterThan(2);
      expect(p.description.length).toBeGreaterThan(20);
      expect(p.description.endsWith('.')).toBe(true);
    }
  });

  it('a new key defaults ON and survives a flip of another', () => {
    const settings = { notifications: { downloads: false } };
    expect(prefsFromSettings(settings).downloads).toBe(false);
    expect(prefsFromSettings(settings).uploads).toBe(true);
    const next = nextPrefs(settings, 'uploads', false);
    expect(next.downloads).toBe(false);
    expect(next.uploads).toBe(false);
    expect(next.shares).toBe(true);
  });
});
