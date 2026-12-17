/**
 * Which boards in the vault are actually MUSIC.
 *
 * Mark, 2026-12-17: "there is a current discrepancy between photo albums and
 * music albums, have an indicator when an album/board is a music album/board
 * and allow it to be opened and played".
 *
 * ── Why the discrepancy exists at all ──────────────────────────────────────
 *
 * A music playlist and a photo board are THE SAME OBJECT: a tag. The pond's
 * `albums` registry holds every tag anyone has filed media under, and
 * `GET /media/albums` counts the media carrying each one with no idea what
 * kind of media it is. So the moment you make a playlist in the music vault,
 * it appears in the Boards grid as an ordinary board — and because the pond
 * makes cover art for audio, it arrives wearing four album sleeves that look
 * exactly like photographs. Tapping it opened the photo grid: a wall of
 * square sleeves that cannot be played.
 *
 * Measured on the live pond, 2026-12-17: eleven boards in the grid are
 * entirely music ('80s retrodrive', 'French bombastic', 'Deep Work', 'Coca
 * Cola', 'Audio' at 258 items, …), none of them marked, none playable.
 *
 * ── Why this is decided on the phone and not by the server ────────────────
 *
 * The app already holds the whole audio library — MusicPlayerContext fetches
 * it on sign-in, not on opening the music tab — and every row carries its own
 * tags. So the answer costs one pass over a list that is already in memory,
 * and it ships over the air. The server could say it in the albums payload
 * (one more GROUP BY), and it should eventually, because this derivation is
 * capped by the library's own page size. That cap is also why
 * `musicBoardCounts` reports counts rather than a bare set: a board is only
 * CALLED music when its audio count covers the whole board, so a short
 * library makes a board fall back to looking like photos — the safe way to be
 * wrong.
 */

import { audioTags, VOICE_RECORDINGS_TAG } from './voiceRecordings';

const voiceTag = String(VOICE_RECORDINGS_TAG).trim().toLowerCase();

/**
 * tag → how many audio rows carry it, keyed lower-case.
 *
 * Lower-case because album names are `COLLATE NOCASE` everywhere in the pond
 * — 'Architecture' and 'architecture' are both real registry rows on the live
 * library, and a case-sensitive lookup would mark one and miss its twin.
 *
 * `Voice recordings` is deliberately NOT counted. It is audio, but it is not
 * a playlist: the music vault gives it its own page, and marking it would
 * send a tap to a playlist page built from the music library, which by
 * definition does not contain it — an empty screen where a working one
 * already exists.
 */
export function musicBoardCounts(...rowLists) {
  const counts = new Map();
  for (const rows of rowLists) {
    if (!Array.isArray(rows)) continue;
    for (const row of rows) {
      for (const tag of audioTags(row)) {
        const key = String(tag).trim().toLowerCase();
        if (!key || key === voiceTag) continue;
        counts.set(key, (counts.get(key) || 0) + 1);
      }
    }
  }
  return counts;
}

/**
 * Is this board entirely music, and how many tracks is it?
 *
 * EVERY item has to be audio. A holiday board with one song dropped in it is
 * still a holiday board, and hijacking its tap to the player would be a worse
 * bug than the one this fixes. `total` is what the server counted, so a board
 * only qualifies when the library can account for all of it.
 */
export function musicBoardFacts(name, total, counts) {
  const tracks = counts?.get?.(String(name ?? '').trim().toLowerCase()) || 0;
  const items = Number(total) || 0;
  return { isMusic: tracks > 0 && tracks >= items, trackCount: tracks };
}

/** "12 tracks", the music board's answer to "12 items". */
export const formatTrackLabel = (count) => {
  const safe = Number(count) > 0 ? Math.floor(Number(count)) : 0;
  return `${safe} track${safe === 1 ? '' : 's'}`;
};

/**
 * The rows of one music board, in the order the library has them.
 *
 * Matched case-insensitively for the same reason the counts are keyed that
 * way. Returns a new array the caller may hand straight to `playRows` as a
 * queue.
 */
export function tracksForBoard(name, ...rowLists) {
  const key = String(name ?? '').trim().toLowerCase();
  if (!key) return [];
  const out = [];
  for (const rows of rowLists) {
    if (!Array.isArray(rows)) continue;
    for (const row of rows) {
      if (audioTags(row).some((t) => String(t).trim().toLowerCase() === key)) out.push(row);
    }
  }
  return out;
}
