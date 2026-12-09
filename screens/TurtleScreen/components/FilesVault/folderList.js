/**
 * The two halves of reading a folder that arrives a chunk at a time, shared
 * by the folder pages — mine (FolderPage) and one somebody gave me
 * (SharedFolderPage). The web keeps the same rule in one place for the same
 * reason (useLoadAhead): both pages have the same two triggers and the same
 * two traps, and a copy of either in two files is a copy that drifts.
 *
 * Mark, 2026-12-09: "showing more than the first 200 photos by requesting
 * fetch for more is deployed on the web/desktop app for media inside of
 * folders. Can you fix it for scroll in mobile as well?"
 */
import { useCallback, useEffect, useRef } from 'react';

/**
 * Chunks the list may pull ON ITS OWN before it waits to be asked.
 *
 * Without a budget the second trigger below runs away: in a folder of twenty
 * thousand documents with the in-folder search narrowing every chunk to
 * nothing, the end of the list is permanently in view and the page walks the
 * whole folder — a hundred requests for a reader who has not moved. Five, and
 * then the footer's own key is the way on. The same number as the web's.
 */
export const CHAIN_BUDGET = 5;

/**
 * How close to the end, in SCREENFULS, counts as "coming to the end".
 *
 * 2.5 is the Photos tab's own number (its grid passes the same to FlashList):
 * a chunk has to be asked for early enough to land before the reader gets
 * there, and a 3-up grid goes past a screenful in about one flick.
 */
export const END_THRESHOLD = 2.5;

/**
 * Keep a chunked list topped up as its reader scrolls.
 *
 * The triggers are a scroll that brings the end within END_THRESHOLD, and the
 * chunk that just landed re-checking without waiting for another scroll. The
 * second is not a nicety: a chunk that does not fill the window leaves the end
 * of the list already in view and nothing will ever scroll again, which is the
 * normal case once a search has hidden most of what arrived. Both come through
 * FlatList's `onEndReached`, which fires on a content-size change as well as on
 * a scroll — so this cannot tell them apart by the callback, and uses the thing
 * that actually distinguishes a reader from a chain: a finger on the glass.
 *
 * @param canLoad  is there a next chunk, and is nothing in the way of asking?
 * @param load     ask for it
 * @param resetOn  a different list — the budget starts over (another folder)
 * @returns props for the list, plus `loadNow` for a key a PERSON presses
 *          (no budget: they asked).
 */
export function useChunkChain({ canLoad, load, resetOn }) {
  const spent = useRef(0);
  useEffect(() => { spent.current = 0; }, [resetOn]);

  const onEndReached = useCallback(() => {
    if (!canLoad || spent.current >= CHAIN_BUDGET) return;
    spent.current += 1;
    load();
  }, [canLoad, load]);

  /** Somebody is reading: they can have as many chunks as they can scroll past. */
  const onScrollBeginDrag = useCallback(() => { spent.current = 0; }, []);

  const loadNow = useCallback(() => { spent.current = 0; load(); }, [load]);

  return { onEndReached, onScrollBeginDrag, onEndReachedThreshold: END_THRESHOLD, loadNow };
}

/**
 * What a folder page's list actually scrolls: the documents as rows, then the
 * photos `cols` to a row.
 *
 * ONE FLAT ARRAY, and that is the point. Both pages used to draw every photo
 * inside `ListFooterComponent`, and a FlatList does not virtualise its footer
 * — two hundred tiles and two hundred decoded thumbnails were mounted whether
 * or not any of them was on screen. Paging on top of that would have made
 * every chunk permanently more expensive than the last.
 */
export function buildFolderRows(docs, media, cols) {
  const rows = docs.map((item) => ({ kind: 'doc', key: `d:${item.id}`, item }));
  if (media.length) {
    rows.push({ kind: 'mediaLabel', key: 'media-label', count: media.length });
    for (let i = 0; i < media.length; i += cols) {
      const slice = media.slice(i, i + cols);
      rows.push({ kind: 'mediaRow', key: `m:${slice[0].id}`, items: slice });
    }
  }
  return rows;
}
