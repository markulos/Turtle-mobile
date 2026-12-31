/**
 * WHERE A PAGE OF WRITING HAS TO SCROLL SO THE LINE BEING WRITTEN IS SEEN.
 *
 * A long note is one tall field inside a scroller, so nothing native keeps the
 * caret clear of what lies over the page's foot (the keyboard, and the toolbar
 * that rides on it). The old answer was "go to the end": pressing line 23 of a
 * long note threw the page to its last line. The rule now is the one every
 * editor has: the page moves only when the caret would be hidden, and only as
 * far as it takes to show it.
 *
 * Pure arithmetic on one ruler, the scroller's CONTENT, so it can be tested.
 */

/** Air kept between the caret and whatever covers the page. */
export const CARET_AIR = 14;

/**
 * @param caretTop/caretBottom the caret's line, in content coordinates
 * @param scrollY where the scroller is
 * @param viewH   the scroller's own height
 * @param covered how much of its foot is covered (keyboard + toolbar, or dock + toolbar)
 * @returns the offset to scroll to, or null when the caret is already in view
 */
export function caretScrollTarget({ caretTop, caretBottom, scrollY, viewH, covered, air = CARET_AIR }) {
  if (![caretTop, caretBottom, scrollY, viewH, covered].every(Number.isFinite) || viewH <= 0) return null;
  const top = scrollY + air;
  const bottom = scrollY + viewH - covered - air;
  // Taller than the gap there is (a tiny screen, a huge type size): the top of the line wins.
  if (bottom - top < caretBottom - caretTop) return Math.max(0, caretTop - air);
  if (caretBottom > bottom) return Math.max(0, scrollY + (caretBottom - bottom));
  if (caretTop < top && scrollY > 0) return Math.max(0, caretTop - air);
  return null;
}

/**
 * May the room kept under the text for the keyboard be taken away now?
 *
 * Taking it away while it is on screen pulls the end of the page down under
 * the reader: the page jumps by the height of a keyboard, by itself. So it
 * goes only once no part of it is in view, which nobody can see.
 *
 * @param shrinkBy how much shorter the content becomes
 */
export function roomIsOutOfSight({ scrollY, viewH, contentH, shrinkBy }) {
  if (![scrollY, viewH, contentH, shrinkBy].every(Number.isFinite)) return true;
  return scrollY <= Math.max(0, contentH - shrinkBy - viewH) + 1;
}
