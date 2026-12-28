/**
 * The photo grid as rows: the arithmetic between a row and its photos.
 *
 * Mark, 2026-12-26: "fix why scroll of all photos is not always 60 fps smooth
 * on drag scroll". The grid mounts rows of tiles and a row finds its photos
 * by arithmetic; these pin that every photo still stands in exactly one
 * place, at every column count.
 */
import { rowCount, photoIndexAt, photoIndicesOfRows } from '../gridRows';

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

test('rows are read back as the photos in them, stopping at the last photo', () => {
  expect(photoIndicesOfRows(2, 3, 3, 11)).toEqual([6, 7, 8, 9, 10]);
  expect(photoIndicesOfRows(2, 3, 2, 100)).toEqual([4, 5, 6, 7]);
  expect(photoIndicesOfRows(0, 0, 5, 3)).toEqual([0, 1, 2]);
});

test('no rows is no photos', () => {
  expect(photoIndicesOfRows(0, -1, 3, 11)).toEqual([]);
  expect(photoIndicesOfRows(4, 6, 3, 11)).toEqual([]);
  expect(photoIndicesOfRows(undefined, undefined, 3, 11)).toEqual([]);
  expect(photoIndicesOfRows(0, 2, 0, 11)).toEqual([]);
});

test('whole rows, at every column count, are exactly the rows asked for', () => {
  for (const cols of [2, 3, 4, 5]) {
    const got = photoIndicesOfRows(3, 5, cols, 10000);
    expect(got).toHaveLength(3 * cols);
    expect(got[0]).toBe(3 * cols);
    expect(got[got.length - 1]).toBe(6 * cols - 1);
  }
});
