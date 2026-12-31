import { MAX_SCALE, containSize, nativeMaxScale } from './zoomMath';

/**
 * The shape (width over height) of the photo on screen, for the limits of a
 * zoomed drag. 0 = not known, which the zoom reads as "the whole screen".
 *
 * `seen` is the shape of the picture that was actually DRAWN, and it wins. The
 * pond's own numbers are not always the picture's: one photo in twelve has the
 * camera's (an upright photo written down as 4032 x 3024, its turn left out),
 * and two in three have none. Believed as they were, the drag stopped at the
 * edges of a picture lying on its side, well short of the real ones.
 */
export function photoShape(item, seen) {
  if (seen > 0) return seen;
  // A video's stored size is the encoded frame, before its rotation flag.
  if (!item || item.type === 'video') return 0;
  return item.width > 0 && item.height > 0 ? item.width / item.height : 0;
}

/** How far this photo may be zoomed: a little past its own dots. */
export function zoomCeiling(item, aspect, screenW, screenH, pixelRatio) {
  if (!item || item.type === 'video' || !(item.width > 0) || !(item.height > 0)) return MAX_SCALE;
  const long = Math.max(item.width, item.height);
  const short = Math.min(item.width, item.height);
  // Which of the two is its width is for the shape to say.
  const across = aspect > 0 ? (aspect < 1 ? short : long) : item.width;
  return nativeMaxScale(across, containSize(screenW, screenH, aspect).width, pixelRatio);
}
