/**
 * The average colour of a picture, without the picture.
 *
 * Mark, 2026-11-26, of a now-playing card showing a plain black square: "let
 * the album have a placeholder album cover instead of being just black".
 *
 * That square is not a missing cover — it is a REAL one. The pond generates a
 * thumbnail for every media row, and for an audio file that came from a video
 * the first frame is very often black. Nothing client-side can tell "a cover
 * that happens to be dark" from "no cover at all" by looking at a URL, and
 * decoding the image to find out would mean pulling pixels back into JS for
 * every track.
 *
 * Except the pond has already done it. Every row carries a BLURHASH, and the
 * first thing a blurhash encodes — its DC component, four characters in — is
 * literally the average colour of the image. So the answer is four characters
 * of base-83 and no network, no decode and no native work.
 *
 * ── Why the threshold is where it is ─────────────────────────────────────
 *
 * Plenty of real album art is dark; rejecting all of it would be worse than
 * the bug. What is being caught here is a frame with nothing in it at all, so
 * the bar is set at luma 0.04 — about a tenth of the way to the darkest grey
 * a person would call "a dark cover". A black-and-white photograph averages
 * well above it; a black rectangle is zero.
 */

// Blurhash's own alphabet, in order. Its index IS the digit's value.
const DIGITS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz#$%*+,-.:;=?@[]^_{|}~';

/** A base-83 run as a number, or null if it is not one. */
export function base83(text) {
  if (typeof text !== 'string' || text.length === 0) return null;
  let value = 0;
  for (let i = 0; i < text.length; i += 1) {
    const digit = DIGITS.indexOf(text[i]);
    if (digit < 0) return null;
    value = value * 83 + digit;
  }
  return value;
}

/**
 * The average colour of the image a blurhash came from, as sRGB bytes.
 *
 * The DC component is stored as the three bytes themselves — no gamma to
 * undo — so this is a base-83 read and two shifts. Anything that is not a
 * blurhash returns null rather than a guess, because the whole point of this
 * is to decide whether to throw a picture away.
 */
export function averageOf(hash) {
  if (typeof hash !== 'string' || hash.length < 6) return null;
  const dc = base83(hash.slice(2, 6));
  if (dc == null) return null;
  return { r: (dc >> 16) & 255, g: (dc >> 8) & 255, b: dc & 255 };
}

/** Rec. 709 luma, 0…1. What the eye calls brightness, not the mean of three. */
export function lumaOf(hash) {
  const c = averageOf(hash);
  if (!c) return null;
  return (0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b) / 255;
}

/** How dark a cover has to average before it counts as nothing at all. */
export const BLACK_FRAME_LUMA = 0.04;

/**
 * Is this "cover" an empty frame?
 *
 * FALSE whenever we cannot tell. No blurhash, a malformed one, a row that
 * never had a thumbnail — none of those are evidence of blackness, and
 * throwing away a picture on a hunch is the worse mistake of the two.
 */
export function isEmptyFrame(hash) {
  const luma = lumaOf(hash);
  return luma != null && luma < BLACK_FRAME_LUMA;
}

export default { base83, averageOf, lumaOf, isEmptyFrame, BLACK_FRAME_LUMA };
