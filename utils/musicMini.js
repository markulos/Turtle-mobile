/**
 * WHAT THE PLAYER BECOMES WHEN YOU CLOSE IT.
 *
 *   bar    a slim bar at the top of every page (the default)
 *   ball   the floating ball
 *   off    nothing: the player stays on the Music page
 *
 * Mark, 2026-12-31: "don't make the ball the default for close of the music in
 * the mobile app, make it a bar on the top similar to focus bar". Until then it
 * was a switch, ball or nothing, kept under another key.
 */
export const MUSIC_MINIS = ['bar', 'ball', 'off'];
export const DEFAULT_MUSIC_MINI = 'bar';

/**
 * The stored answer. `saved` is this setting; `oldSwitch` is the one it
 * replaced. Whoever switched the ball OFF wanted the player to stay in Music,
 * and keeps that. An "on" was the default and says nothing, so it gets the bar.
 */
export function readMusicMini(saved, oldSwitch) {
  if (MUSIC_MINIS.includes(saved)) return saved;
  return oldSwitch === 'false' ? 'off' : DEFAULT_MUSIC_MINI;
}

/** May the player leave the Music page at all? */
export const leavesMusic = (mini) => mini !== 'off';
