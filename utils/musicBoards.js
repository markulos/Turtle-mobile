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
  for (const { name, trackCount } of musicPlaylists(...rowLists)) {
    counts.set(name.trim().toLowerCase(), trackCount);
  }
  return counts;
}

/**
 * The same pass, answering the other question: WHICH PLAYLISTS ARE THERE?
 *
 * Mark, 2026-12-24: "on sharing something to the app, if music vault is
 * chosen, let the choice of picks on where to store be the music playlists."
 * The share sheet offers every board in the pond, which for a track is
 * mostly wrong — `Egypt 2022` is not somewhere a song goes — and the one
 * list that IS right is this one.
 *
 * A playlist is a tag on an audio row and nothing else, which is exactly
 * what the music vault's own `playlistIndex` is built from, so these are the
 * names Mark sees on the Music tab rather than a second opinion about them.
 *
 * NOT the all-or-nothing test `musicBoardFacts` applies. That one decides
 * whether tapping a board should hijack you to the player, where being wrong
 * costs you a screen you cannot get back from; this one decides what to
 * OFFER, where a holiday board with one song already in it is a perfectly
 * reasonable place to put a second. Voice recordings stays excluded — it is
 * audio, but it is not a playlist.
 *
 * Keeps the first spelling it sees. The counts map lower-cases because it is
 * looked up by key; a list that is going to be READ has to carry the name as
 * its owner typed it.
 */
export function musicPlaylists(...rowLists) {
  const byKey = new Map();
  for (const rows of rowLists) {
    if (!Array.isArray(rows)) continue;
    for (const row of rows) {
      for (const tag of audioTags(row)) {
        const name = String(tag).trim();
        const key = name.toLowerCase();
        if (!key || key === voiceTag) continue;
        const seen = byKey.get(key);
        if (seen) seen.trackCount += 1;
        else byKey.set(key, { name, trackCount: 1 });
      }
    }
  }
  return Array.from(byKey.values());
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
 * Is this media row audio?
 *
 * Lives here, beside the rule that uses it, because it is the same question
 * `musicBoardCounts` asks of the library — only asked of rows the library
 * does not hold. The row's own type first, then its mime, then the extension:
 * an older upload may carry only one of the three.
 */
export function isAudioRow(row) {
  if (String(row?.type || '').toLowerCase() === 'audio') return true;
  if (String(row?.mimeType || '').toLowerCase().startsWith('audio/')) return true;
  const name = String(row?.originalName || row?.filename || '').toLowerCase();
  return /\.(mp3|m4a|aac|wav|flac|ogg|opus|wma|aiff?)$/.test(name);
}

/**
 * The same question about a board SOMEBODY ELSE owns.
 *
 * Mark, 2026-12-17: "also make shared with me music albums redirect to music
 * to be viewed and played". A board in the "Shared with you" strip is the
 * same tag wearing the same sleeve art, so it had the same bug — tapping
 * Michelle's playlist opened a photo grid full of covers with no transport.
 *
 * It cannot be answered the way an owned board is. `musicBoardCounts` reads
 * the audio library on this phone, and another member's tracks are not in it
 * — the rows have to be counted from what `/shared-albums/<id>/items`
 * returned. That listing is PAGED, so `audioCount` can be short of the truth
 * while `total` (the server's own count for the share) is not: comparing the
 * two is what keeps a truncated read from being mistaken for a mixed board.
 *
 * ALL-or-nothing, exactly as `musicBoardFacts` is. A board of holiday photos
 * with one song in it stays a photo board, and a read that could not see all
 * of it falls back to photos — the safe way to be wrong, because the photo
 * grid can show audio rows and the music page cannot show pictures.
 */
export function sharedBoardFacts(audioCount, total) {
  const tracks = Number(audioCount) > 0 ? Math.floor(Number(audioCount)) : 0;
  const items = Number(total) || 0;
  return { isMusic: tracks > 0 && tracks >= items, trackCount: tracks };
}

/**
 * WHERE ONE ROW LIVES — for something arriving from outside the vault.
 *
 * Mark, 2026-12-27: "on notification of download finished ... on click
 * redirect to that notification element, for a downloaded video let it be
 * viewing this element on its board."
 *
 * The same music-or-photos question this file exists for, asked of one row
 * rather than of a board, because the answer is a different PLACE:
 *
 *  · a picture or a video is something you LOOK at. It opens in the viewer,
 *    with its board up behind so closing the viewer leaves you where the
 *    thing lives rather than back wherever you tapped from.
 *  · a TRACK is not. The vault's viewer is a photo viewer, and a song's home
 *    is its playlist on the Music tab — the one place with a transport. Its
 *    board travels only when that board is a known music one: `openBoard`
 *    lands on a playlist page built from the audio library, and a board the
 *    library cannot account for would be an empty page where the Music tab
 *    itself is a working one. Same "safe way to be wrong" as the rule above.
 *
 * ITS FIRST TAG is the board. A downloaded row usually carries exactly one,
 * and where there are several nothing on a notification says which was meant.
 *
 * Pure, so the rule can be read and tested without the 6,000-line gallery
 * that acts on it (MediaGallery.openMediaById).
 */
export function rowDestination(row, { musicBoard = false } = {}) {
  const board = audioTags(row).map((t) => String(t).trim()).find(Boolean) || null;
  if (isAudioRow(row)) return { tab: 'music', board: musicBoard ? board : null, viewer: false };
  return { tab: 'albums', board, viewer: true };
}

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
