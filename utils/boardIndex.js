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

/** The letter a board files under. Everything that is not A–Z lands on '#'. */
export function boardLetter(name) {
  const ch = String(name || '').trim().charAt(0).toUpperCase();
  return ch >= 'A' && ch <= 'Z' ? ch : '#';
}

/**
 * A–Z by name, case-insensitively, with a stable tie-break on the raw name
 * so two boards differing only in case never swap places between renders.
 *
 * `localeCompare` rather than `<`: these are people's board names, and "Église"
 * belongs with the E's rather than after Z.
 */
export function sortBoardsByName(boards) {
  const list = Array.isArray(boards) ? boards.slice() : [];
  return list.sort((a, b) => {
    const an = String(a?.name || '');
    const bn = String(b?.name || '');
    const by = an.localeCompare(bn, undefined, { sensitivity: 'base' });
    return by !== 0 ? by : an.localeCompare(bn);
  });
}

/**
 * The scrubber's `data` for an alphabetical board list.
 *
 * Same shape TimelineScrubber takes everywhere else: `starts` are indices
 * into the list (ascending), `labels` are what the bubble says, and
 * `countLabels` is the line under it. No `yearMarks` — those paint fixed
 * ticks down the rail, which is a thing to do when the index is a timeline
 * and noise when it is an alphabet.
 *
 * Expects the list ALREADY sorted (by `sortBoardsByName`); it describes an
 * order rather than imposing one, because the caller is the one that has to
 * render in the same order and splitting that would let the two drift.
 */
export function boardLetterIndex(sorted) {
  const list = Array.isArray(sorted) ? sorted : [];
  const total = list.length;
  if (total < 2) return { starts: [], labels: [], countLabels: [], total: 0, yearMarks: [] };
  const starts = [];
  const labels = [];
  const counts = [];
  let last = null;
  for (let i = 0; i < total; i += 1) {
    const letter = boardLetter(list[i] && list[i].name);
    if (letter !== last) {
      last = letter;
      starts.push(i);
      labels.push(letter);
      counts.push(0);
    }
    counts[counts.length - 1] += 1;
  }
  return {
    starts,
    labels,
    countLabels: counts.map((n) => `${n} board${n === 1 ? '' : 's'}`),
    total,
    yearMarks: [],
  };
}

/**
 * Below this many boards the rail is noise.
 *
 * A rail exists to save a long drag. Over a list you can flick through in one
 * gesture it is just a second control in the corner of the eye — the same
 * judgement the music vault's own threshold makes.
 */
export const SCRUB_MIN_BOARDS = 20;

export default { boardLetter, sortBoardsByName, boardLetterIndex, SCRUB_MIN_BOARDS };
