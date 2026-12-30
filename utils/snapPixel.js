/**
 * A position rounded to the nearest physical pixel.
 *
 * For a mark that follows a scroll. Every value handed to an animated style is
 * a commit of the whole view tree (Reanimated 4.1 on iOS has no other way to
 * apply one), and a mark that follows a library a million points tall moves
 * hundredths of a point per frame: sixty commits a second to draw the same
 * pixels. Rounded, the value is the SAME number until the mark really moves,
 * and a derived value that comes out the same wakes nothing.
 */
export function snapPixel(v, ratio) {
  'worklet';
  const r = ratio > 0 ? ratio : 1;
  return Math.round(v * r) / r;
}
