/**
 * The photo grid as ROWS: the arithmetic between a row and its photos.
 *
 * Mark, 2026-12-26: "fix why scroll of all photos is not always 60 fps smooth
 * on drag scroll". The grid mounts whole rows of tiles, not tiles: its
 * scroller (PhotoGrid/WindowedGrid, utils/gridWindow) is told how many rows
 * there are and how tall one is, and a row finds its photos by arithmetic.
 * Row r, column c is photo r × cols + c.
 *
 * Everything that already worked in photo indices (the slots a landed page
 * fills, drag-select, the range anchor, the viewer's fly-back) still does,
 * because the tiles stand exactly where they stood.
 *
 * Free of react-native imports, so the arithmetic is unit-testable.
 */

/** How many rows `length` photos make at `cols` to a row. */
export function rowCount(length, cols) {
  const n = Number(length) || 0;
  const c = Math.max(1, Number(cols) || 1);
  return n > 0 ? Math.ceil(n / c) : 0;
}

/** The photo index of column `col` of row `row`. */
export function photoIndexAt(row, col, cols) {
  return row * cols + col;
}

/**
 * The photo indices standing in rows `firstRow` to `lastRow`, in order, and
 * none past the last photo. The scroller reports which ROWS are viewable, and
 * what is asked of them (which video is nearest the middle of the screen) is
 * a question about photos. `lastRow < firstRow` is no rows.
 */
export function photoIndicesOfRows(firstRow, lastRow, cols, length) {
  const out = [];
  if (!Number.isInteger(firstRow) || !Number.isInteger(lastRow) || !(cols > 0)) return out;
  for (let r = Math.max(0, firstRow); r <= lastRow; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      const index = r * cols + c;
      if (index >= length) return out;
      out.push(index);
    }
  }
  return out;
}
