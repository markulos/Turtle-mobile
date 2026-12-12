import {
  boardLetter, boardAlphabet, sortBoardsByName, rankBoardMatches, groupBoardsByName, boardForShare, BOARD_ALPHABET, SCRUB_MIN_BOARDS,
} from '../boardIndex';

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

  /**
   * The sort files "Église" with the E's. A letter function answering '#'
   * for it would put a '#' heading in the middle of the E's — the index and
   * the order it indexes disagreeing about one board.
   */
  it('files an accented letter under its plain one', () => {
    expect(boardLetter('Église')).toBe('E');
    expect(boardLetter('über')).toBe('U');
    expect(boardLetter('Ångström')).toBe('A');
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

  /**
   * The half `localeCompare` does NOT do on its own, and the half the rail
   * depends on: its last key is '#', so everything filed under '#' has to be
   * at the END of the list or that key points at the wrong end of it.
   */
  it('sorts everything that is not a letter AFTER Z', () => {
    const out = sortBoardsByName([b('2021'), b('zebra'), b('100msdcf'), b('aqua'), b('🎉 party')]);
    // Within the # group the locale still decides, which puts the emoji
    // ahead of the digits. Nobody is indexing INSIDE '#'; what matters is
    // that the whole group is past Z.
    expect(out.map((x) => x.name)).toEqual(['aqua', 'zebra', '🎉 party', '100msdcf', '2021']);
  });

  it('still sorts WITHIN the # group', () => {
    const out = sortBoardsByName([b('2022-10'), b('07-2022_egypt'), b('2021')]);
    expect(out.map((x) => x.name)).toEqual(['07-2022_egypt', '2021', '2022-10']);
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

describe('BOARD_ALPHABET', () => {
  /**
   * FIXED, the way Pinterest's rail is: the same 27 keys in the same places
   * every time the sheet opens, so a thumb learns where 'M' is. A rail that
   * grew and shrank with the board list would be a different control each
   * time you looked at it.
   */
  it('is A–Z and then #, always', () => {
    expect(BOARD_ALPHABET).toHaveLength(27);
    expect(BOARD_ALPHABET[0]).toBe('A');
    expect(BOARD_ALPHABET[25]).toBe('Z');
    expect(BOARD_ALPHABET[26]).toBe('#');
  });

  it('reads in the same order the list is sorted in', () => {
    const names = sortBoardsByName([b('zebra'), b('2021'), b('aqua')]).map((x) => boardLetter(x.name));
    const ranks = names.map((l) => BOARD_ALPHABET.indexOf(l));
    expect(ranks).toEqual([...ranks].sort((x, y) => x - y));
  });
});

describe('boardAlphabet', () => {
  const sorted = sortBoardsByName([
    b('2021'), b('100msdcf'), b('aqua'), b('Arch detailing'), b('Archi walk'), b('Beach'),
  ]);
  const keyed = (list) => Object.fromEntries(boardAlphabet(list).map((k) => [k.letter, k.index]));

  it('gives every letter a key, whether or not you own a board under it', () => {
    expect(boardAlphabet(sorted)).toHaveLength(BOARD_ALPHABET.length);
  });

  it('points a letter at its first board', () => {
    const at = keyed(sorted);
    expect(at.A).toBe(0);   // aqua, Arch detailing, Archi walk
    expect(at.B).toBe(3);   // Beach
    expect(at['#']).toBe(4); // 100msdcf, 2021 — last, because that is where they sort
  });

  /**
   * The whole reason the rail can be the full alphabet without any of it
   * being dead: a letter you own nothing under lands you where you were
   * going anyway, which is the next letter that does have something.
   */
  it('sends an empty letter on to the next one that is not', () => {
    const at = keyed(sorted);
    expect(at.C).toBe(4);   // nothing in C..Z, so on to the # group
    expect(at.M).toBe(4);
  });

  it('says which letters are really there, for a screen reader', () => {
    const present = boardAlphabet(sorted).filter((k) => k.present).map((k) => k.letter);
    expect(present).toEqual(['A', 'B', '#']);
  });

  /** The bottom of the list is the honest answer to "take me to Z". */
  it('lands a letter past the last board on the last board', () => {
    const at = keyed(sortBoardsByName([b('aqua'), b('Beach')]));
    expect(at.Z).toBe(1);
    expect(at['#']).toBe(1);
  });

  it('survives a list that is not one', () => {
    for (const list of [[], null, undefined]) {
      const keys = boardAlphabet(list);
      expect(keys).toHaveLength(BOARD_ALPHABET.length);
      expect(keys.every((k) => k.index === 0 && k.present === false)).toBe(true);
    }
  });

  /** A rail over a list you can flick through in one gesture is noise. */
  it('has a threshold worth having a rail for', () => {
    expect(SCRUB_MIN_BOARDS).toBeGreaterThanOrEqual(15);
  });
});

/**
 * 2026-12-12: typing "tur" listed furniture and Architecture ahead of boards
 * that START with "tur" - substring matches in alphabetical order.
 */
describe('rankBoardMatches', () => {
  const nm = (list) => list.map((x) => x.name);
  const mk = (...names) => names.map((name) => ({ kind: 'tag', name }));

  it('puts names that start with the query first, then word starts, then the rest', () => {
    const boards = mk('furniture', 'Architectural Rendering', 'Turtle', 'My Turkey', 'Architecture', 'tur notes');
    expect(nm(rankBoardMatches(boards, 'tur'))).toEqual([
      'tur notes', 'Turtle',          // starts with
      'My Turkey',                   // a word starts with
      'Architectural Rendering', 'Architecture', 'furniture', // elsewhere
    ]);
  });

  it('is case-insensitive and trims the query', () => {
    const boards = mk('Zed', 'zebra', 'abZ');
    expect(nm(rankBoardMatches(boards, '  ZE '))).toEqual(['zebra', 'Zed']);
  });

  it('drops boards that do not contain the query', () => {
    expect(nm(rankBoardMatches(mk('a', 'b'), 'c'))).toEqual([]);
  });

  it('keeps today\'s order for an empty query', () => {
    const boards = mk('b', 'a', 'c');
    expect(nm(rankBoardMatches(boards, ''))).toEqual(['b', 'a', 'c']);
    expect(nm(rankBoardMatches(boards, '   '))).toEqual(['b', 'a', 'c']);
  });

  it('survives a list that is not one', () => {
    expect(rankBoardMatches(null, 'x')).toEqual([]);
    expect(rankBoardMatches(undefined, '')).toEqual([]);
  });
});

// 2026-12-12: one row per name, and a pick files it under every kind.
describe('groupBoardsByName', () => {
  test('the same name in three kinds is one row, case and spacing blind', () => {
    const rows = groupBoardsByName([
      { kind: 'project', name: 'Turtle App' },
      { kind: 'tag', name: ' turtle app ' },
      { kind: 'album', name: 'TURTLE APP' },
    ]);
    expect(rows).toHaveLength(1);
    expect(rows[0].kind).toBe('project');
    expect(rows[0].kinds).toEqual(['project', 'tag', 'album']);
  });

  test('order follows the first member; pinned if any member is', () => {
    const rows = groupBoardsByName([
      { kind: 'tag', name: 'B' },
      { kind: 'tag', name: 'A' },
      { kind: 'album', name: 'b', isPinned: true },
    ]);
    expect(rows.map((r) => r.name)).toEqual(['B', 'A']);
    expect(rows[0].isPinned).toBe(true);
    expect(new Set(rows.map((r) => `${r.kind}::${r.name}`)).size).toBe(2);
  });

  test('a lone board passes through untouched', () => {
    const only = { kind: 'album', name: 'Egypt', isPinned: false };
    expect(groupBoardsByName([only])).toEqual([only]);
    expect(groupBoardsByName(null)).toEqual([]);
  });
});

describe('boardForShare', () => {
  const row = { kind: 'album', name: 'Turtle App', kinds: ['album', 'tag', 'project'] };
  test('words go to a note-making kind, photos alone to the album', () => {
    expect(boardForShare(row, { hasWords: true })).toEqual({ kind: 'tag', name: 'Turtle App' });
    expect(boardForShare(row, { hasWords: false })).toEqual({ kind: 'album', name: 'Turtle App' });
  });
  test('lone and created boards are returned as they are', () => {
    const lone = { kind: 'tag', name: 'X' };
    expect(boardForShare(lone, { hasWords: true })).toBe(lone);
    const made = { kind: 'tag', name: 'N', create: true, kinds: ['tag', 'album'] };
    expect(boardForShare(made)).toBe(made);
  });
});
