/**
 * Which pushes you want — the switches behind `settings.notifications`.
 *
 * ── The contract with the pond ─────────────────────────────────────────────
 *
 * The server gates every push at one choke point (`notifPrefAllows` in
 * server.js): a push carries a `data.type`, each type maps to ONE key here,
 * and the push is sent unless that key is explicitly `false`. So this is an
 * OPT-OUT model and the honest default for every switch is ON — a key that has
 * never been written is a notification you still get.
 *
 * ── Why the whole object goes back ────────────────────────────────────────
 *
 * `PATCH /api/me/settings` merges one level deep ONLY (services/userSettings:
 * `base[k] = v`), so sending `{ notifications: { shares: false } }` would
 * replace the whole notifications object and silently un-mute everything else.
 * `nextPrefs` exists to make that impossible to get wrong: it returns the
 * COMPLETE object to send.
 *
 * ── What is deliberately not here ─────────────────────────────────────────
 *
 * `vaultUnlock`. That push is not news, it is a request — the web vault asking
 * this phone to approve an unlock with Face ID. A switch for it would let
 * somebody turn off the thing they are about to go looking for, and the
 * failure would read as the vault being broken. It stays always-on.
 *
 * Pure: no React, no network. The screen and the tests both read it.
 */

/**
 * The switches, in the order they are shown. `key` is the pond's own
 * settings.notifications key; the copy is what the row says.
 */
export const NOTIFICATION_PREFS = [
  {
    key: 'shares',
    label: 'Shared with you',
    description: 'When somebody in the pond gives you a board, a playlist, a song, a folder or their calendar.',
  },
  {
    key: 'messages',
    label: 'Messages',
    description: 'A direct message from another member, with a preview of what they said.',
  },
  {
    key: 'taskAssignment',
    label: 'Task assignments',
    description: 'When somebody adds you to one of their tasks or events.',
  },
  {
    key: 'taskReminders',
    label: 'Reminders',
    description: 'Your own task and event reminders, at the lead times you set on them.',
  },
  {
    key: 'pomodoro',
    label: 'Focus timer',
    description: 'A focus block or break finishing on your other devices.',
  },
  /**
   * ── WHAT THE POND DID WHILE YOU WERE ELSEWHERE ─────────────────────────
   *
   * Mark, 2026-12-23: "notify on more actions and group uploads and any
   * other action that is worth having in notifications."
   *
   * One switch per QUESTION a person would ask, not per event: "tell me
   * about downloads" covers the ones that failed as well, which is why
   * there is no second row for those. All of them are grouped at the source
   * (server services/batchNotices.js) — a playlist is one notice, not forty
   * — so turning one off is about whether you care, never about volume.
   */
  {
    key: 'downloads',
    label: 'Downloads',
    description: 'When music or video you asked the pond to fetch has finished — or could not be fetched.',
  },
  {
    key: 'uploads',
    label: 'Uploads',
    description: 'When files land in your vault through one of your share links.',
  },
  {
    key: 'transcripts',
    label: 'Transcriptions',
    description: 'When a recording you sent to be transcribed is ready to read.',
  },
  /**
   * The pond has gated this one since the daily audit shipped and the phone
   * never offered the switch — so the only way to stop it was to turn off
   * notifications for the whole app.
   */
  {
    key: 'mail',
    label: 'Urgent email',
    description: 'An email the daily audit judged could not wait until you next looked.',
  },
];

/** Every key the switches own, for a read-modify-write that loses nothing. */
export const NOTIFICATION_PREF_KEYS = NOTIFICATION_PREFS.map((p) => p.key);

/**
 * The switch positions, from whatever `/me` returned.
 *
 * Anything that is not exactly `false` reads as ON — the pond's own rule, and
 * the reason a pond that has never heard of a key still notifies.
 */
export function prefsFromSettings(settings) {
  const n = settings && typeof settings.notifications === 'object' && settings.notifications
    ? settings.notifications
    : {};
  const out = {};
  for (const key of NOTIFICATION_PREF_KEYS) out[key] = n[key] !== false;
  return out;
}

/**
 * The COMPLETE notifications object to PATCH after flipping one switch.
 *
 * Carries every key the switches own — never just the one that changed, see
 * the header — and preserves any key this build does not know about, because
 * a newer client may have written one and an older one must not erase it.
 */
export function nextPrefs(settings, key, value) {
  const n = settings && typeof settings.notifications === 'object' && settings.notifications
    ? { ...settings.notifications }
    : {};
  const current = prefsFromSettings(settings);
  const out = { ...n };
  for (const k of NOTIFICATION_PREF_KEYS) out[k] = k === key ? !!value : current[k];
  return out;
}
