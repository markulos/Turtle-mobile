/**
 * The first page of each board opened since the app started, so that opening
 * it again shows its photos at once instead of an empty grid.
 *
 * The pond needs about 10 to 90 ms for that page and it is 9 KB; the rest of
 * the wait is the trip there and back (240 ms in the middle of the phone's own
 * readings, close to 2 s on a bad connection). The pond is still asked every
 * time and its answer is folded in over this (utils/softReload), so where the
 * two agree nothing on screen changes.
 *
 * In memory only, for as long as the app runs, and only the last few boards: a
 * page is some 70 KB. The key says whose pond, whose account and which filters,
 * so nobody is shown a board under somebody else's name or another order.
 */
export const BOARDS_KEPT = 12;

const pages = new Map();

/** null = not enough known to say whose board this is; nothing is kept. */
export function boardPageKey({ origin, identity, kind, signature, board }) {
  if (!origin || !identity || !board || board === 'All') return null;
  return JSON.stringify([origin, identity, kind || 'all', signature || '', board]);
}

export function readBoardPage(key) {
  if (!key || !pages.has(key)) return null;
  const page = pages.get(key);
  pages.delete(key); // the last one asked for is the last one to go
  pages.set(key, page);
  return page;
}

export function keepBoardPage(key, { items, total, hasMore }) {
  if (!key) return;
  pages.delete(key);
  if (!Array.isArray(items) || !items.length) return;
  pages.set(key, { items, total: total || items.length, hasMore: !!hasMore });
  while (pages.size > BOARDS_KEPT) pages.delete(pages.keys().next().value);
}

export function forgetBoardPages() { pages.clear(); }
