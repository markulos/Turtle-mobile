/**
 * DOES THIS TRACK HAVE A COVER, AND WHERE IS IT?
 *
 * Mark, 2026-12-10, of the Music tab: "replace that album track icon to the
 * track icon (album icon) if the track has one."
 *
 * "If the track has one" is the whole of the problem. The pond writes a
 * thumbnail URL onto EVERY media row whether or not it ever made a picture,
 * and the route serves a 200 either way — so neither the URL nor the HTTP
 * status can answer the question. Measured against the live library
 * (2026-12-10, 331 audio rows):
 *
 *   · 41 rows carry a real cover — a 200×200 webp of 1–8 KB.
 *   · 290 rows get a 138-byte webp that is PURE BLACK, mean 0,0,0, stdev 0.
 *
 * Showing those 290 would be worse than the glyph they replaced: a column of
 * black squares reads as 290 broken images, not as 290 tracks without art.
 *
 * ── The signal that does work ────────────────────────────────────────────
 *
 * The BLURHASH. The pond computes one when it actually produces a picture,
 * and the split above is exact: all 41 rows with a cover have a blurhash,
 * all 290 without one have `blurhash: null`. Not a heuristic — it is the
 * same event recorded twice, and it costs no network and no decode.
 *
 * The server agrees, in its own words. `scripts/heal-audio-art-and-titles`
 * decides which rows still need a cover with `hasArtwork = !!row.blurhash`,
 * because "generateThumbnailVariants computes one from the SOURCE and leaves
 * it null when there was no source — which is exactly the placeholder case".
 * Same rule, both ends, arrived at separately.
 *
 * Then `isEmptyFrame` on top, because a row CAN have both a blurhash and a
 * black picture: an audio file ripped from a video gets the first frame, and
 * the first frame is very often black. One of Mark's 41 is exactly that
 * (White Foxes, luma 0.008). utils/blurhashAverage was written for that case
 * and is reused rather than re-derived.
 *
 * ── Why this is not isEmptyFrame alone ───────────────────────────────────
 *
 * `isEmptyFrame` answers FALSE for a missing blurhash, on the deliberate
 * grounds that not knowing is not evidence of blackness. That is right where
 * it was written — the now-playing card already knew it had a picture — and
 * exactly wrong here, where a missing blurhash is the pond saying it never
 * made one. Hence a predicate of its own rather than a second reading of
 * that one.
 */
import { isEmptyFrame } from '../../../utils/blurhashAverage';
import { resolveMediaUrl } from '../../../services/musicTrackMapper';

/**
 * Did the pond actually find a cover for this row?
 *
 * `artworkUrl` short-circuits it: that field is a cover somebody attached on
 * purpose, not a picture the pond generated, so it needs no proof. Nothing
 * on `/media/gallery` sets it today — it arrives on web-search results and
 * on queue items — but a predicate that only believed generated thumbnails
 * would start throwing real covers away the day it does.
 */
export function hasTrackCover(row) {
  if (!row) return false;
  if (row.artworkUrl) return true;
  if (!row.thumbnailUrl && !row.thumbnailLgUrl && !row.thumbUrl) return false;
  // No blurhash means no picture was ever made — see the note above.
  if (!row.blurhash) return false;
  return !isEmptyFrame(row.blurhash);
}

/** The stored path of a row's cover, best first for the size asked for. */
function coverPath(row, large) {
  const generated = large
    ? (row.thumbnailLgUrl || row.thumbnailUrl || row.thumbUrl)
    : (row.thumbnailUrl || row.thumbUrl || row.thumbnailLgUrl);
  return row.artworkUrl || generated || null;
}

/**
 * The cover to draw, resolved against the media base, or null when there
 * isn't one.
 *
 * `large` picks the 300pt variant for the now-playing panel; a 44pt list tile
 * takes the small one, which is what it is for. Real artwork outranks both:
 * the thumbnails are something the pond MADE, and for an audio row that came
 * from a video what it made is the first frame.
 */
export function trackCoverUri(row, base, { large = false } = {}) {
  if (!hasTrackCover(row)) return null;
  return resolveMediaUrl(coverPath(row, large), base) || null;
}

/**
 * The picture for an audio row on a board that mixes it with photos, as a
 * stored path, or null for the music placeholder.
 *
 * A photo without a thumbnail falls back to its raw file. An audio row must
 * not: its raw file is the song, and an Image given a song draws nothing.
 *
 * Not every board payload carries the blurhash `hasTrackCover` reads (the
 * board conversation's rows do not). A row without the FIELD has not said it
 * has no cover, so it keeps the thumbnail it came with; `blurhash: null` is
 * the pond saying there is none.
 */
export function audioPicturePath(row) {
  if (!row) return null;
  if (row.blurhash !== undefined && !hasTrackCover(row)) return null;
  return coverPath(row, false);
}

export default { hasTrackCover, trackCoverUri, audioPicturePath };
