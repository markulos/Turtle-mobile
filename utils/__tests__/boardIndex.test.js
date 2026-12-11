import { boardLetter, boardLetterIndex, sortBoardsByName, SCRUB_MIN_BOARDS } from '../boardIndex';

/**
 * ── THE A–Z INDEX ON THE SEND-TO-TURTLE SHEET ──────────────────────────
 *
 * Mark, 2026-12-11: "for board search match Pinterest … but do have the
 * search and the index sidebar to make it simple and intuitive."
 *
 * The rail only means something if the list under it is alphabetical. An
 * index over an arbitrary order is a readout — which is exactly what the
 * music rail turned out to be, 170 letter groups over 300 date-sorted
 * tracks. So the sort and the description of the sort live together here.
 */
const b = (name, over = {}) => ({ name, kind: 'tag', ...over });

describe('boardLetter', () => {
  it('files a board under its first letter', () => {
    expect(boardLetter('Archi walk')).toBe('A');
    expect(boardLetter('zebra')).toBe('Z');
  });

  it('puts everything that is not a letter under #', () => {
    for (const n of ['2021', '100msdcf', '', '  ', '🎉 party', '_drafts', null, undefined]) {
      expect(boardLetter(n)).toBe('#');
    }
  });

  it('ignores leading space, because a name with one is not a new letter', () => {
    expect(boardLetter('  aqua')).toBe('A');
  });
});

describe('sortBoardsByName', () => {
  it('is A–Z and does not care about case', () => {
    const out = sortBoardsByName([b('zebra'), b('Archi walk'), b('arch sketch')]);
    expect(out.map((x) => x.name)).toEqual(['arch sketch', 'Archi walk', 'zebra']);
  });

  it('files an accent with its letter, not after Z', () => {
    const out = sortBoardsByName([b('Zoo'), b('Église'), b('Attic')]);
    expect(out.map((x) => x.name)).toEqual(['Attic', 'Église', 'Zoo']);
  });

  /** Two names differing only in case must not swap between renders. */
  it('is stable for names that differ only in case', () => {
    const once = sortBoardsByName([b('aqua'), b('Aqua')]).map((x) => x.name);
    const twice = sortBoardsByName([b('Aqua'), b('aqua')]).map((x) => x.name);
    expect(once).toEqual(twice);
  });

  it('does not mutate what it was given', () => {
    const input = [b('z'), b('a')];
    sortBoardsByName(input);
    expect(input.map((x) => x.name)).toEqual(['z', 'a']);
  });

  it('survives a list that is not one', () => {
    expect(sortBoardsByName(null)).toEqual([]);
    expect(sortBoardsByName(undefined)).toEqual([]);
  });
});

describe('boardLetterIndex', () => {
  const sorted = sortBoardsByName([
    b('2021'), b('100msdcf'), b('aqua'), b('Arch detailing'), b('Archi walk'), b('Beach'),
  ]);

  it('groups the sorted list into runs of one letter', () => {
    const idx = boardLetterIndex(sorted);
    expect(idx.labels).toEqual(['#', 'A', 'B']);
    expect(idx.starts).toEqual([0, 2, 5]);
    expect(idx.total).toBe(6);
  });

  it('counts each run, in words the bubble can show', () => {
    expect(boardLetterIndex(sorted).countLabels).toEqual(['2 boards', '3 boards', '1 board']);
  });

  /**
   * `starts` must be ASCENDING or the scrubber's binary search walks off: it
   * looks for the greatest start <= the current index.
   */
  it('emits starts in ascending order', () => {
    const { starts } = boardLetterIndex(sorted);
    expect(starts).toEqual([...starts].sort((x, y) => x - y));
  });

  it('paints no year ticks — this is an alphabet, not a timeline', () => {
    expect(boardLetterIndex(sorted).yearMarks).toEqual([]);
  });

  it('is empty for a list too short to index', () => {
    for (const list of [[], [b('one')], null, undefined]) {
      expect(boardLetterIndex(list)).toEqual({
        starts: [], labels: [], countLabels: [], total: 0, yearMarks: [],
      });
    }
  });

  /** A rail over a list you can flick through in one gesture is noise. */
  it('has a threshold worth having a rail for', () => {
    expect(SCRUB_MIN_BOARDS).toBeGreaterThanOrEqual(15);
  });
});
