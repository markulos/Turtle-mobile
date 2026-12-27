/**
 * Which rows of the photo grid are mounted, worked out and never measured.
 *
 * Mark, 2026-12-26: "fix why scroll of all photos is not always 60 fps smooth
 * on drag scroll". The list library the grid stood on does not know that
 * every row is the same height. So it finds out, continually: each time its
 * window moves it renders, MEASURES every slot it has mounted (a synchronous
 * call into native per slot), and renders again. Timed on an iPhone 13, one
 * such pass is about 12ms of JS whether it brings in one row or four (the
 * tiles themselves are under a millisecond a row), and there are about two
 * passes for every row scrolled past, one for each edge of the window. A slow
 * drag spent a sixth of its JS frames late on that; handing the list rows
 * instead of photos (a third as many slots) moved it from 15.8% to 13.1%.
 *
 * Every tile here is a square of a known size. So the window is arithmetic:
 * from the scroll offset alone, which rows are near the screen, and which
 * recycled slot each of them takes. Nothing is measured and nothing is
 * rendered twice, and the window moves once per row and not once per edge.
 *
 * Timed the same way on the same phone, a move of this window is about 6ms,
 * nearly all of it fixed (React and the native commit) and under a
 * millisecond per row brought in. So the window can also move in STRIDES of
 * several rows: half as many moves at a stride of two, each barely dearer.
 *
 * Free of react-native imports, so all of it is unit-testable.
 */

/**
 * How many rows are kept mounted: the screen, plus `overscan` points either
 * side, plus one for the row that is part on and part off. Constant for a
 * given screen and row height, which is what lets a slot be recycled by
 * `row % slots` (see `slotOf`).
 */
export function slotCount({ viewport, rowHeight, overscan, stride = 1 }) {
  if (!(rowHeight > 0)) return 0;
  // A window that only starts on every `stride`-th row can start up to
  // `stride − 1` rows early, and needs that many more slots to reach as far.
  return Math.ceil((Math.max(0, viewport) + 2 * Math.max(0, overscan)) / rowHeight) + 1 + (Math.max(1, stride) - 1);
}

/**
 * The rows to mount: `{ first, last, slots }`, `last < first` when there are
 * none.
 *
 * `offset` is the scroll view's own offset and `bodyTop` is where the rows
 * begin inside its content (after the padding and the header), so
 * `offset - bodyTop` is how far into the rows the top of the screen is.
 *
 * `leadRows` shifts the window toward where a fast scroll is going. It is
 * limited here so that at least one row of overscan is always kept on the
 * side being left: the screen itself is covered whatever it is given.
 *
 * `stride` makes the window start only on every `stride`-th row, so it moves
 * once per `stride` rows scrolled and brings that many in at a time.
 */
export function windowFor({ offset, bodyTop = 0, viewport, rowHeight, rowCount, overscan, leadRows = 0, stride = 1 }) {
  const step = Math.max(1, Math.floor(stride) || 1);
  const slots = slotCount({ viewport, rowHeight, overscan, stride: step });
  if (!(rowCount > 0) || slots === 0) return { first: 0, last: -1, slots };
  const top = (Number(offset) || 0) - (Number(bodyTop) || 0);
  const spare = Math.max(0, Math.floor(Math.max(0, overscan) / rowHeight) - 1);
  const lead = Math.max(-spare, Math.min(spare, Math.trunc(Number(leadRows) || 0)));
  const ideal = Math.floor((Math.floor((top - Math.max(0, overscan)) / rowHeight) + lead) / step) * step;
  const first = Math.max(0, Math.min(ideal, rowCount - slots));
  const last = Math.min(rowCount - 1, first + slots - 1);
  return { first, last, slots };
}

/**
 * The recycled slot a row takes. Any `slots` rows in a run have different
 * slots, so within a window no two rows share one; and the row that comes in
 * at one edge takes exactly the slot of the row that went out at the other.
 * That is recycling: the same mounted row is handed different photos.
 */
export function slotOf(row, slots) {
  return slots > 0 ? row % slots : 0;
}

/**
 * How many whole rows to lead by, from the scroll's speed in points per
 * millisecond (positive = offset growing). Sticky: a lead already chosen is
 * kept until the speed calls for one at least two rows different, so jitter
 * in the speed does not shuffle rows in and out at the edges.
 */
export function leadFor({ velocity, lookaheadMs, rowHeight, current = 0 }) {
  if (!(rowHeight > 0)) return 0;
  const want = Math.trunc(((Number(velocity) || 0) * lookaheadMs) / rowHeight);
  return Math.abs(want - current) >= 2 ? want : current;
}

/**
 * The rows that count as viewable: at least `fraction` of the row inside the
 * screen. `{ first, last }`, with `last < first` when none are. This is the
 * list library's own rule (item visible percent), applied to rows of a known
 * height instead of to measured ones.
 */
export function viewableRows({ offset, bodyTop = 0, viewport, rowHeight, rowCount, fraction = 0.65 }) {
  if (!(rowCount > 0) || !(rowHeight > 0) || !(viewport > 0)) return { first: 0, last: -1 };
  const top = (Number(offset) || 0) - (Number(bodyTop) || 0);
  // Row r spans [r·h, (r+1)·h). Its part inside [top, top+viewport) is at
  // least fraction·h when r ≥ top/h − (1−fraction) and r ≤ (top+viewport)/h − fraction.
  const first = Math.max(0, Math.ceil(top / rowHeight - (1 - fraction) - 1e-9));
  const last = Math.min(rowCount - 1, Math.floor((top + viewport) / rowHeight - fraction + 1e-9));
  return last < first ? { first: 0, last: -1 } : { first, last };
}

/** The rows two ranges share; `last < first` when they share none. */
export function overlapRows(a, b) {
  if (!a || !b || a.last < a.first || b.last < b.first) return { first: 0, last: -1 };
  const first = Math.max(a.first, b.first);
  const last = Math.min(a.last, b.last);
  return last < first ? { first: 0, last: -1 } : { first, last };
}

/**
 * Is the end of the content within `threshold` screens of the bottom of the
 * screen? The list library's own rule for `onEndReached`.
 */
export function isNearEnd({ offset, viewport, contentHeight, threshold }) {
  if (!(viewport > 0) || !(contentHeight > 0)) return false;
  return Math.ceil(offset + viewport) >= contentHeight - threshold * viewport;
}
