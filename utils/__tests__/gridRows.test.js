/**
 * The photo grid as rows: the arithmetic between a row and its photos.
 *
 * Mark, 2026-12-26: "fix why scroll of all photos is not always 60 fps smooth
 * on drag scroll". The list is handed one item per row so that it has a third
 * as many slots to walk on every step; these pin that a row still shows the
 * photos that stood there, and that the list's data holds still when only the
 * photos change.
 */
import { rowCount, photoIndexAt, rowsFor, viewablePhotoIndices } from '../gridRows';

test('rows are counted up: a part row is a row', () => {
  expect(rowCount(0, 3)).toBe(0);
  expect(rowCount(1, 3)).toBe(1);
  expect(rowCount(3, 3)).toBe(1);
  expect(rowCount(4, 3)).toBe(2);
  expect(rowCount(28000, 5)).toBe(5600);
  expect(rowCount(undefined, 3)).toBe(0);
});

test('EVERY PHOTO STANDS IN EXACTLY ONE PLACE, at every column count', () => {
  for (const cols of [2, 3, 4, 5]) {
    const length = 23;
    const seen = [];
    for (let r = 0; r < rowCount(length, cols); r += 1) {
      for (let c = 0; c < cols; c += 1) {
        const i = photoIndexAt(r, c, cols);
        if (i < length) seen.push(i);
      }
    }
    expect(seen).toEqual(Array.from({ length }, (_, i) => i));
  }
});

test('the same count is the same array, so a landed page does not change the list data', () => {
  const a = rowsFor(40);
  expect(rowsFor(40)).toBe(a);
  expect(a).toHaveLength(40);
  expect(a[7]).toEqual({ row: 7, key: 'r7' });
});

test('a row keeps its descriptor when rows are added or taken away', () => {
  const few = rowsFor(10);
  const more = rowsFor(25);
  const fewer = rowsFor(4);
  expect(more[9]).toBe(few[9]);
  expect(fewer[3]).toBe(few[3]);
  expect(more).toHaveLength(25);
  expect(fewer).toHaveLength(4);
  // Each row's key is its own.
  expect(new Set(more.map((r) => r.key)).size).toBe(25);
});

test('no rows is an empty list, so the empty state shows', () => {
  expect(rowsFor(0)).toEqual([]);
  expect(rowsFor(-3)).toEqual([]);
});

test('viewable rows are read as the photos in them, stopping at the last photo', () => {
  const rows = rowsFor(4);
  const viewable = [{ item: rows[2], index: 2 }, { item: rows[3], index: 3 }];
  expect(viewablePhotoIndices(viewable, 3, 11)).toEqual([6, 7, 8, 9, 10]);
  expect(viewablePhotoIndices(viewable, 2, 100)).toEqual([4, 5, 6, 7]);
  expect(viewablePhotoIndices([], 3, 11)).toEqual([]);
  expect(viewablePhotoIndices(null, 3, 11)).toEqual([]);
  expect(viewablePhotoIndices([{ item: null }], 3, 11)).toEqual([]);
});
