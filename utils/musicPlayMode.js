/**
 * HOW THE QUEUE PLAYS — repeat all, repeat one, shuffle.
 *
 * Mark, 2026-12-28: "for music in the web app and mobile app, have an option
 * for replay all or replay one and shuffle."
 *
 * The same two values the web player has had all along (its MusicPlayerContext
 * keeps `shuffle` and `repeat: 'off' | 'all' | 'one'`), with the same names and
 * the same cycle, so the two apps cannot drift into disagreeing about what
 * "repeat" means.
 *
 * PURE, and apart from the store that remembers it (services/musicPlayModeStore)
 * because the player's own controller reads these constants and must not pull
 * native storage in behind them.
 */
export const REPEAT_OFF = 'off';
export const REPEAT_ALL = 'all';
export const REPEAT_ONE = 'one';

/**
 * The order the one button steps through: off -> all -> one -> off.
 *
 * The web's own cycle, and the convention every music app shares. "All" comes
 * first because it is the one people mean when they say repeat; "one" is the
 * deliberate stop on the way back to off.
 */
export const REPEAT_CYCLE = [REPEAT_OFF, REPEAT_ALL, REPEAT_ONE];

/** The next mode for a press, from whatever the player is in now. */
export function nextRepeat(mode) {
  const at = REPEAT_CYCLE.indexOf(mode);
  return REPEAT_CYCLE[(at + 1) % REPEAT_CYCLE.length];
}

/** A stored (or hand-typed) value, as something the player can be given. */
export function normalizePlayMode(raw) {
  const mode = raw && typeof raw === 'object' ? raw : {};
  return {
    repeat: REPEAT_CYCLE.includes(mode.repeat) ? mode.repeat : REPEAT_OFF,
    shuffle: mode.shuffle === true,
  };
}
