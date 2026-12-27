/**
 * The photo grid as ROWS: one list item is one row of tiles.
 *
 * Mark, 2026-12-26: "fix why scroll of all photos is not always 60 fps smooth
 * on drag scroll". Measured on the phone, the late JS frames of a scroll are
 * the list library's own work and not this app's: on every step the list
 * walks each slot it has mounted (an element, a key, a synchronous measure of
 * its view, a layout entry), twice. With one item per photo that was about 54
 * slots a pass at three columns. A slot per ROW is a third of that at three
 * columns and a fifth at five, for the same tiles on screen.
 *
 * What the list is given is therefore not the photos but one small descriptor
 * per row, and a row finds its photos by arithmetic: row r, column c is photo
 * r × cols + c. Everything that already worked in photo indices (the slots a
 * landed page fills, drag-select, the viewer's fly-back) still does, because
 * the tiles stand exactly where they stood.
 *
 * The descriptors are made once and reused. A page of the library landing
 * changes which photos a row shows and not which rows exist, so the list's
 * data does not change at all then; the photos reach the rows through
 * `extraData`.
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

// One descriptor per row number, for as long as the app runs. A row's `key`
// names its POSITION, as a photo's slot key did: when a page lands, or the
// column count changes, the mounted row keeps its key and renders again.
const ROWS = [];
let lastCount = -1;
let lastRows = [];

/**
 * The list's data for `count` rows. The same array for the same count, and
 * the same descriptor object for the same row whatever the count, so the list
 * sees a change only when rows are added or taken away.
 */
export function rowsFor(count) {
  const n = Math.max(0, Math.floor(Number(count) || 0));
  if (n === lastCount) return lastRows;
  for (let r = ROWS.length; r < n; r += 1) ROWS.push({ row: r, key: `r${r}` });
  lastCount = n;
  lastRows = ROWS.slice(0, n);
  return lastRows;
}

/**
 * The photo indices of the rows the list calls viewable, in order. The list
 * reports rows now, and what is asked of them (which video is nearest the
 * middle of the screen) is a question about photos.
 */
export function viewablePhotoIndices(viewableRows, cols, length) {
  const out = [];
  const rows = viewableRows || [];
  for (let i = 0; i < rows.length; i += 1) {
    const r = rows[i] && rows[i].item ? rows[i].item.row : null;
    if (!Number.isInteger(r)) continue;
    for (let c = 0; c < cols; c += 1) {
      const index = r * cols + c;
      if (index < length) out.push(index);
    }
  }
  return out;
}
