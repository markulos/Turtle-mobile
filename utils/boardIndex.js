/**
 * boardIndex — the A–Z index for a list of boards.
 *
 * Mark, 2026-12-11, of the Send-to-Turtle sheet: "for board search match
 * Pinterest … but do have the search and the index sidebar to make it simple
 * and intuitive."
 *
 * Pinterest's save sheet is a search field, a short "Top choices" list, and
 * then every board you have sorted A–Z with a letter rail down the right.
 * The rail only means anything because the list under it IS alphabetical —
 * an index over an arbitrary order is a readout, not an index (which is
 * exactly what the music rail turned out to be, see TimelineScrubber's note
 * on its 170 letter groups over 300 date-sorted tracks).
 *
 * So this does both halves together: it sorts, and it describes the sort.
 * Pure — no React, no network — so the grouping is tested without a renderer.
 */

/**
 * An accented capital, as its plain letter: 'É' → 'E'.
 *
 * NFD splits a composed character into its base and its accent, so dropping
 * the combining marks leaves the letter. Wrapped, because a `normalize` that
 * is missing or that throws on an odd input must cost this a letter's
 * placement and not the whole sheet.
 */
function fold(ch) {
  try {
    return (ch.normalize ? ch.normalize('NFD').replace(/[̀-ͯ]/g, '') : ch) || ch;
  } catch (e) {
    return ch;
  }
}

/**
 * The letter a board files under. Everything that is not A–Z lands on '#'.
 *
 * THE ACCENT IS FOLDED FIRST. `sortBoardsByName` files "Église" with the E's
 * (that is what `localeCompare` is there for), so a letter function that
 * answered '#' for it put a '#' heading in the middle of the E's — the index
 * and the order it indexes disagreeing about one board. They have to be
 * derived the same way or the rail quietly lies.
 */
export function boardLetter(name) {
  const ch = fold(String(name || '').trim().charAt(0).toUpperCase());
  return ch >= 'A' && ch <= 'Z' ? ch : '#';
}

/**
 * The alphabet the rail shows, in the order the list is sorted in: A–Z, then
 * everything that is not a letter under '#'.
 *
 * Fixed rather than derived from the boards, because Pinterest's rail is —
 * every letter is there whether or not you own a board under it, so the rail
 * is the same shape every time you open the sheet and your thumb learns where
 * 'M' is. A rail that grew and shrank with the list would be a different
 * control each time.
 */
export const BOARD_ALPHABET = Object.freeze([
  ...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split(''),
  '#',
]);

/** Where a letter sits in that order. '#' is last; anything unknown with it. */
function letterRank(letter) {
  const at = BOARD_ALPHABET.indexOf(letter);
  return at < 0 ? BOARD_ALPHABET.length - 1 : at;
}

/**
 * A–Z by name, case-insensitively, with a stable tie-break on the raw name
 * so two boards differing only in case never swap places between renders.
 *
 * `localeCompare` rather than `<`: these are people's board names, and "Église"
 * belongs with the E's rather than after Z.
 *
 * NON-LETTERS SORT LAST, which `localeCompare` on its own does not do — it
 * puts digits and punctuation first, so Mark's twenty-odd date-named boards
 * ("07-2022_egypt", "100msdcf", "2021", "2022-10" …) opened the list and you
 * scrolled past all of them to reach the A's. The rail is the reason it has to
 * change rather than just the reason it can: its last key is '#', and an index
 * whose last key jumps to the TOP of the list is pointing at the wrong end.
 * Sort and index are one decision, which is why they live in one file.
 */
export function sortBoardsByName(boards) {
  const list = Array.isArray(boards) ? boards.slice() : [];
  return list.sort((a, b) => {
    const an = String(a?.name || '');
    const bn = String(b?.name || '');
    const byGroup = letterRank(boardLetter(an)) - letterRank(boardLetter(bn));
    if (byGroup !== 0) return byGroup;
    const by = an.localeCompare(bn, undefined, { sensitivity: 'base' });
    return by !== 0 ? by : an.localeCompare(bn);
  });
}

/**
 * The rail's keys: one per letter of BOARD_ALPHABET, each carrying the
 * position in `sorted` that pressing it should land on.
 *
 *   index    the first board at or AFTER this letter, so a letter you own no
 *            board under is still a live key — press 'Q' with nothing under
 *            Q and you arrive at R, which is where you were going. This is
 *            what lets the rail be the whole alphabet without any of it
 *            being dead.
 *   present  whether a board actually starts with it. Not used to grey the
 *            key out (Pinterest's are all one colour, and a half-lit rail
 *            reads as broken), but it is what the key ANNOUNCES to a screen
 *            reader, where "empty" is worth knowing before you press.
 *
 * A letter past the last board gets the final position rather than -1: the
 * bottom of the list is the honest answer to "take me to Z" when the last
 * board is a T, and it keeps every caller from having to handle a miss.
 *
 * Expects the list ALREADY sorted (by `sortBoardsByName`); it describes an
 * order rather than imposing one, because the caller is the one that has to
 * render in the same order and splitting that would let the two drift.
 */
export function boardAlphabet(sorted) {
  const list = Array.isArray(sorted) ? sorted : [];
  const ranks = list.map((b) => letterRank(boardLetter(b && b.name)));
  return BOARD_ALPHABET.map((letter, rank) => {
    let index = -1;
    for (let i = 0; i < ranks.length; i += 1) {
      if (ranks[i] >= rank) { index = i; break; }
    }
    return {
      letter,
      index: index < 0 ? Math.max(0, list.length - 1) : index,
      present: ranks.includes(rank),
    };
  });
}

/**
 * Search results, most relevant first (2026-12-12). Typing "tur" listed
 * "furniture" and "Architecture" ahead of boards that START with "tur",
 * because substring matches came out in alphabetical order. Now:
 *   1. the name starts with the query
 *   2. some word in the name starts with the query
 *   3. the query appears anywhere else in the name
 * Alphabetical within each group, case-insensitive. Boards that do not
 * contain the query are dropped. An empty query returns the list untouched,
 * in its own order.
 */
export function rankBoardMatches(boards, query) {
  const list = Array.isArray(boards) ? boards : [];
  const q = String(query || '').trim().toLowerCase();
  if (!q) return list.slice();
  const scored = [];
  list.forEach((b) => {
    const name = String(b?.name || '').toLowerCase();
    if (!name.includes(q)) return;
    let tier = 2;
    if (name.startsWith(q)) tier = 0;
    else if (name.split(/[\s\-_./,:;()&+]+/).some((w) => w.startsWith(q))) tier = 1;
    scored.push({ b, tier, name });
  });
  scored.sort((x, y) => {
    if (x.tier !== y.tier) return x.tier - y.tier;
    const by = String(x.b?.name || '').localeCompare(String(y.b?.name || ''), undefined, { sensitivity: 'base' });
    return by !== 0 ? by : String(x.b?.name || '').localeCompare(String(y.b?.name || ''));
  });
  return scored.map((x) => x.b);
}

/**
 * One row per board NAME (2026-12-12). The same name often exists as an album,
 * a tag and a project, and the picker listed "Turtle App" three times. Mark:
 * "I just want them to be unified not split into three".
 *
 * Case and edge whitespace do not tell names apart. The merged row is the
 * group's FIRST member (so each list keeps its order and the row key
 * `${kind}::${name}` stays unique) plus `kinds`, every kind in the group, and
 * `isPinned` if any member is pinned. A lone board passes through unchanged.
 */
export function groupBoardsByName(boards) {
  const list = Array.isArray(boards) ? boards : [];
  const byName = new Map();
  const out = [];
  list.forEach((b) => {
    const id = String(b?.name || '').trim().toLowerCase();
    const seen = byName.get(id);
    if (!seen) {
      const row = { ...b };
      byName.set(id, row);
      out.push(row);
      return;
    }
    if (!seen.kinds) seen.kinds = [seen.kind];
    if (!seen.kinds.includes(b.kind)) seen.kinds.push(b.kind);
    if (b.isPinned) seen.isPinned = true;
  });
  return out;
}

/**
 * The board a pick of a merged row is sent to. Every kind stores as the same
 * tag string, so ONE request files the item under all of them; what differs
 * is what the server does with the words: an album drops the note, a tag or
 * project writes it (routes/share.js `wantsNote`). So with text or a link,
 * use a note-making kind; photos alone use the album. Never two uploads.
 */
export function boardForShare(row, { hasWords = false } = {}) {
  const kinds = row && Array.isArray(row.kinds) ? row.kinds : null;
  if (!kinds || row.create) return row;
  const kind = hasWords
    ? (kinds.find((k) => k !== 'album') || row.kind)
    : (kinds.includes('album') ? 'album' : row.kind);
  return { kind, name: row.name };
}

/**
 * Below this many boards the rail is noise.
 *
 * A rail exists to save a long drag. Over a list you can flick through in one
 * gesture it is just a second control in the corner of the eye — the same
 * judgement the music vault's own threshold makes.
 */
export const SCRUB_MIN_BOARDS = 20;

export default { groupBoardsByName, boardForShare, boardLetter, sortBoardsByName, rankBoardMatches, boardAlphabet, BOARD_ALPHABET, SCRUB_MIN_BOARDS };
