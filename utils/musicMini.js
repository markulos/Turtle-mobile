/**
 * WHAT THE PLAYER IS WHILE IT IS CLOSED.
 *
 *   dock   a bar over the dock, on every page (the default)
 *   bar    a slim bar at the top of every page
 *   ball   the floating ball
 *   off    nothing: the player stays on the Music page
 *
 * Mark, 2026-12-31: "make currently playing by default a bottom bar for music
 * that sits right above the dock navbar […] keep top bar as an option in
 * settings". Hours before that the default was the bar at the top, and until
 * then a switch, ball or nothing, kept under another key.
 */
export const MUSIC_MINIS = ['dock', 'bar', 'ball', 'off'];
export const DEFAULT_MUSIC_MINI = 'dock';

/**
 * The stored answer. `saved` is this setting; `oldSwitch` is the one it
 * replaced. Whoever switched the ball OFF wanted the player to stay in Music,
 * and keeps that. An "on" was the default and says nothing, so it gets today's.
 */
export function readMusicMini(saved, oldSwitch) {
  if (MUSIC_MINIS.includes(saved)) return saved;
  return oldSwitch === 'false' ? 'off' : DEFAULT_MUSIC_MINI;
}

/**
 * Does the Music page have its own player strip over the dock? With the bar
 * there it does not: the bar is the same one every page has, and the full
 * player opens from it, over whatever page it is on.
 */
export const hasStrip = (mini) => mini !== 'dock';

/** Does that strip turn into something else when the page is left? */
export const leavesMusic = (mini) => mini === 'bar' || mini === 'ball';
