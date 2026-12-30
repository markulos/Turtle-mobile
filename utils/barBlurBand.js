/**
 * How much of the window the player's blur has to cover.
 *
 * The card's material is one window-sized layer that is only ever moved, so
 * that opening the card is a reveal and not a stretch (NowPlayingCard says
 * why). Its blur was window-sized with it. A blur over something that MOVES
 * is worked out again every frame, over everything it covers, and the bar
 * sits on whatever page is being scrolled: the phone was blurring a whole
 * screen of photos to show 138 points of it.
 *
 * So the blur alone has two sizes. While the card is a bar it is the bar,
 * plus a margin; from the first moment it opens it is the window, as before.
 * One change of size at each end of the movement and none during it.
 *
 * All in the material's own coordinates, which are the screen's.
 */

/**
 * A blur reads the picture around each point, and at its own edge there is
 * nothing beyond to read. The margin puts that edge out of sight, so the bar
 * looks the same as it did under a blur the size of the window.
 */
export const BLUR_MARGIN = 32;

export function blurBandOf({ open, travel, footer, foot, winH }) {
  'worklet';

  // Opening, open, or not measured yet: everything.
  if (open > 0 || !(travel > 0)) return { top: 0, height: winH };
  const top = Math.max(0, travel - BLUR_MARGIN);
  // The glass ends `foot` above where the strip's own footer starts.
  const glassEnd = winH - Math.max(0, footer - foot);
  const bottom = Math.min(winH, glassEnd + BLUR_MARGIN);
  if (bottom <= top) return { top: 0, height: winH };
  return { top, height: bottom - top };
}
