import { containSize } from './zoomMath';
import { rotatedUrl } from './mediaRotation';
import { displayPath } from './mediaDisplay';

/**
 * What a page of the photo viewer draws, and in what order it asks for it.
 *
 * THE PICTURE. The 1600 px copy, straight away. The viewer used to open an old
 * photo with its `compressedUrl` first: 2560 px, 588 KB on average, against
 * 122 KB for the copy it swapped to right after (60 photos of 2022, measured
 * 2026-12-31). Nearly every photo from before 2026 has one and none since, so it
 * was the OLD boards whose photos were slow to open. It is now only what is
 * asked for when the 1600 px copy fails.
 *
 * UNTIL IT IS HERE the page shows the picture its tile already has on the phone,
 * exactly where that crop sits in the photo (`tileBox`). It costs nothing to
 * load and it is what the finger was on.
 */

/** Every address worth trying for this photo, best first. */
export function pictureSources(item, getFullUrl) {
  if (!item) return [];
  const out = [];
  // No thumbnail and no compressed copy = the pond has no row for it yet (a
  // photo still on this phone); it has nothing to serve either.
  if (item.compressedUrl || item.thumbnailUrl) out.push(rotatedUrl(getFullUrl, item, displayPath(item.id)));
  if (item.compressedUrl) out.push(rotatedUrl(getFullUrl, item, item.compressedUrl));
  // The original is a last resort: it can be a 25 MB HEIC, and it is served as
  // it was taken, so it gets no rotation token.
  if (!out.length && (item.rawUrl || item.url)) out.push(getFullUrl(item.rawUrl || item.url));
  return out;
}

/** The address the grid's tile uses, letter for letter, so it is already here. */
export function tileSource(item, getFullUrl) {
  return item && item.thumbnailUrl ? rotatedUrl(getFullUrl, item, item.thumbnailUrl) : null;
}

const centred = (w, h, screenW, screenH) => ({
  position: 'absolute', width: w, height: h, left: (screenW - w) / 2, top: (screenH - h) / 2,
});

/**
 * Where the tile's picture sits. A tile is the middle square of its photo, so
 * in the letterboxed photo it is a square of the photo's short side, centred.
 * Shape not known: the screen's width, which is right for every upright photo.
 */
export function tileBox(aspect, screenW, screenH) {
  const photo = containSize(screenW, screenH, aspect);
  const side = Math.min(photo.width, photo.height);
  return centred(side, side, screenW, screenH);
}

/** The whole photo's place, for the blur that stands in for the rest of it. */
export function photoBox(aspect, screenW, screenH) {
  const photo = containSize(screenW, screenH, aspect);
  return centred(photo.width, photo.height, screenW, screenH);
}
