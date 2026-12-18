/**
 * useFolderData — one folder listing, the house way: the cached page paints
 * first, the network replaces it, and every mutation lands on screen before
 * the request leaves (functional updaters, so two quick taps never clobber
 * each other). Requests go through sendOrQueue: offline they park in the
 * outbox and the optimistic state stays; only a permanent failure reverts.
 *
 * The cache key carries a hash of the auth token (like useTaskData) so a
 * different sign-in never sees a previous user's tree.
 *
 * ── A FOLDER ARRIVES A CHUNK AT A TIME ───────────────────────────────────
 *
 * Mark, 2026-12-09, pointing at a folder of 543: "showing more than the first
 * 200 photos by requesting fetch for more is deployed on the web/desktop app
 * for media inside of folders. Can you fix it for scroll in mobile as well?"
 *
 * It was one request, full stop. The page printed an honest "Showing the first
 * 200 of 543" and there was no control, and no scroll, that would ever ask for
 * the rest — they were unreachable from the phone.
 *
 * So: `loadMore()` adds the next chunk on the end, and the page asks for it as
 * the reader comes near the bottom. The shape is the web's (`useFolders` in
 * web-app/src/components/photos/files), because the two are reading the same
 * paginated route and the traps are the route's, not the platform's:
 *
 *   · THE OFFSET IS ROWS SERVED, not `items.length`. A row that arrived in two
 *     chunks is deduped out of the list but still took a place in the server's
 *     numbering, and an offset short by one asks for that row again, forever.
 *   · AN EMPTY CHUNK ENDS THE LIST whatever `hasMore` says. It is the one
 *     shape that can be asked for for ever, since it never moves the offset.
 *   · A FAILED CHUNK IS ITS OWN ERROR (`moreError`), not `error`: the folder on
 *     screen is still good, and an auto-loader wired to a failing request is a
 *     request per scroll frame. The view stops asking and offers Retry.
 *   · DELETING ROWS MOVES THE SERVER'S NUMBERING. `served` comes down with
 *     them, or the next chunk starts past rows nobody has seen.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useServer, getApiAuthToken } from '../../../../context/ServerContext';
import { sendOrQueue } from '../../../../services/offlineQueue';

/**
 * Rows per request.
 *
 * 100 rather than the server's own 200 default, for the reason the Photos
 * tab's grid asks for 60 ("micro-batching for zero-stutter appends"): what the
 * reader waits on is the FIRST chunk, and the rest arrives behind them while
 * they are already looking at something. The server's ceiling is 500, so
 * nothing here is near it.
 */
const PAGE = 100;

/** Only this many rows of a listing are kept on disk — see `cache` below. */
const CACHE_ROWS = PAGE;

const cacheKey = (parent, sort, order) => {
  const token = getApiAuthToken() || 'anon';
  let h = 0;
  for (let i = 0; i < token.length; i++) h = (h * 31 + token.charCodeAt(i)) | 0;
  return `turtle.filesCache.${h >>> 0}.${parent}.${sort}.${order}`;
};

/**
 * ── PUTTING A FOLDER BACK WHERE THE LIST IS ACTUALLY ORDERED ───────────────
 *
 * The local transforms below re-sorted the whole folder list BY NAME, and
 * the list is not ordered by name: the request is
 * `/folders?...&sort=date&order=desc` and that is the default both here and
 * in FolderPage. So making a folder, or renaming one, silently reshuffled
 * everything on screen into A–Z until the next refresh put it back — the
 * kind of thing you see and cannot explain, because nothing you did was
 * about order. Mark, 2026-12-18: "see if you can fix the silent reshuffle."
 *
 * One comparator, keyed the same way `sortFolderItems` keys the file list,
 * and every transform takes the sort it is operating under. A folder list
 * has only the two keys the rows can show — a name and a made-on date; size
 * and type are file facts, and a sort on one of those leaves the folders in
 * date order, which is what they were in before anyone touched the control.
 */
// `Date.parse('')` is NaN and `Date.parse(0)` is the year 2000 — a folder
// made before the column existed must not sort as if it were made then.
const madeAt = (f) => {
  const t = Date.parse(f && f.createdAt ? f.createdAt : '');
  return Number.isNaN(t) ? 0 : t;
};
const FOLDER_KEYS = {
  name: (a, b) => String(a.name || '').localeCompare(String(b.name || ''), undefined, { sensitivity: 'base' }),
  date: (a, b) => madeAt(a) - madeAt(b),
};
export const sortFolders = (folders, sort = 'date', order = 'desc') => {
  const cmp = FOLDER_KEYS[sort] || FOLDER_KEYS.date;
  const sign = order === 'asc' ? 1 : -1;
  // Tie-broken on id, like sortFolderItems — two folders made in the same
  // second must not swap places on every re-render.
  return [...folders].sort((a, b) => sign * cmp(a, b) || String(a.id).localeCompare(String(b.id)) * sign);
};

// ── pure transforms (exported for tests) ────────────────────────────────────
/**
 * The next chunk on the end of what is drawn, without duplicating a row.
 *
 * The server pages by offset over an ordering that can shift under us (a file
 * filed into this folder from the desktop between two chunks slides every row
 * after it down one), so the same row can legitimately arrive twice. Keyed by
 * id and the EARLIER copy wins: the one already on screen is the one whose
 * tile may already have an image decoded against it.
 */
export const appendItems = (items, next) => {
  if (!next?.length) return items;
  const seen = new Set(items.map((i) => String(i.id)));
  const fresh = next.filter((i) => i && !seen.has(String(i.id)));
  return fresh.length ? [...items, ...fresh] : items;
};

export const applyRename = (l, id, name, sort, order) => ({
  ...l,
  folders: sortFolders(l.folders.map((f) => (f.id === id ? { ...f, name } : f)), sort, order),
});
export const withoutFolder = (l, id) => ({ ...l, folders: l.folders.filter((f) => f.id !== id) });
export const withFolder = (l, folder, sort, order) => ({
  ...l,
  folders: sortFolders(
    [...l.folders.filter((f) => f.id !== folder.id), { itemCount: 0, folderCount: 0, covers: [], ...folder }],
    sort,
    order,
  ),
});
export const withoutItems = (l, ids) => {
  const gone = new Set(ids.map(String));
  const items = l.items.filter((i) => !gone.has(String(i.id)));
  const removed = l.items.length - items.length;
  return { ...l, items, pagination: { ...l.pagination, total: Math.max(0, (l.pagination?.total || 0) - removed) } };
};
const bumpCount = (l, folderId, delta) => ({ ...l, folders: l.folders.map((f) => (f.id === folderId ? { ...f, itemCount: Math.max(0, (f.itemCount || 0) + delta) } : f)) });

export default function useFolderData(parent, { sort = 'date', order = 'desc' } = {}) {
  const { api } = useServer();
  const [data, setData] = useState(null);
  // Always-current snapshot of `data`, mirroring screens/TasksScreen/hooks/
  // useTaskData.js's tasksRef: mutation handlers below read this synchronously
  // instead of peeking at state through a setData updater. A peek's updater
  // function may run twice under StrictMode or run late when another update
  // is already pending, so a fast-rejecting request could otherwise capture a
  // stale "before"/snapshot. Assigned during render, every render.
  const dataRef = useRef(null);
  dataRef.current = data;
  const [loading, setLoading] = useState(true);
  /** A CHUNK is on its way. Never `loading`, which blanks the body for a spinner. */
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState(null);
  /** Why the LAST CHUNK did not arrive — see the header. */
  const [moreError, setMoreError] = useState(null);
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);
  const key = cacheKey(parent, sort, order);

  /**
   * How many rows of the server's ordering we have consumed, and which listing
   * they belong to. That count is where the next chunk starts. Carrying the
   * key makes it self-guarding: a listing we have not read yet has read zero
   * rows, whatever the folder we walked out of had got through.
   */
  const servedRef = useRef({ key, rows: 0 });
  const rowsServed = useCallback((k) => (servedRef.current.key === k ? servedRef.current.rows : 0), []);
  /**
   * Rows have left the server's list (or come back, when a delete is undone),
   * so our place in its numbering moves with them. Signed, and a no-op once
   * the reader has walked into a different folder.
   */
  const moveServed = useCallback((k, delta) => {
    if (!delta || servedRef.current.key !== k) return;
    servedRef.current = { key: k, rows: Math.max(0, servedRef.current.rows + delta) };
  }, []);
  /**
   * The listing a response belongs to. A chunk that lands after the reader has
   * walked into another folder is superseded — drop it rather than let it
   * append somebody else's rows.
   */
  const keyRef = useRef(key);
  /** One chunk at a time, read synchronously from the handler that starts it. */
  const appending = useRef(false);

  const url = useCallback(
    (from) => `/folders?parent=${encodeURIComponent(parent)}&sort=${sort}&order=${order}&limit=${PAGE}&offset=${from}`,
    [parent, sort, order],
  );

  /**
   * Only the FIRST chunk goes to disk.
   *
   * The cache is there so walking back into a folder paints instantly, and the
   * first screen is all that is needed for that. Writing every chunk would put
   * a folder of ten thousand rows through JSON.stringify into AsyncStorage on
   * every scroll — megabytes, on the JS thread, for rows the reader will have
   * scrolled past before they are ever read back.
   */
  const cache = useCallback((listing) => {
    const trimmed = listing.items.length > CACHE_ROWS
      ? { ...listing, items: listing.items.slice(0, CACHE_ROWS) }
      : listing;
    AsyncStorage.setItem(key, JSON.stringify({ listing: trimmed, savedAt: Date.now() })).catch(() => {});
  }, [key]);

  /**
   * Re-read the listing from the top, as DEEP as we had already got.
   *
   * Not just the first chunk: a pull-to-refresh that dropped a reader from row
   * 500 back to row 100 would be a worse answer than the stale count it fixed.
   * One request for a folder nobody has scrolled, which is almost all of them.
   */
  const refresh = useCallback(async () => {
    const requestKey = key;
    keyRef.current = requestKey;
    const chunks = Math.max(1, Math.ceil(rowsServed(requestKey) / PAGE));
    try {
      let items = [];
      let served = 0;
      let last = null;
      let from = 0;
      for (let c = 0; c < chunks; c++) {
        from = c * PAGE;
        const r = await api.get(url(from));
        if (!r || r.success === false) throw new Error(r?.message || r?.error || 'Could not load the folder.');
        if (!alive.current || keyRef.current !== requestKey) return;
        const fetched = r.items || [];
        items = c === 0 ? fetched : appendItems(items, fetched);
        served += fetched.length;
        last = r;
        // The folder shrank while we were away, or we have all of it.
        if (!fetched.length || !r.pagination?.hasMore) break;
      }
      if (!last) return;
      servedRef.current = { key: requestKey, rows: served };
      // ONE write, at the end. Replacing the list chunk by chunk would drop a
      // deep reader to the first screen and yank them back as each one landed.
      const listing = {
        folder: last.folder || null,
        path: last.path || [],
        folders: last.folders || [],
        items,
        unfiled: last.unfiled,
        pagination: last.pagination || { total: items.length, limit: PAGE, offset: from, hasMore: false },
      };
      setData(listing);
      setError(null);
      setMoreError(null);
      cache(listing);
    } catch (e) {
      if (alive.current && keyRef.current === requestKey) setError(e?.message || 'Could not load the folder.');
    } finally {
      if (alive.current && keyRef.current === requestKey) setLoading(false);
    }
  }, [api, key, url, rowsServed, cache]);

  /**
   * The next chunk, on the end of what is drawn.
   *
   * Clears `moreError` on the way in, so the view's Retry key is this same
   * call — and so the VIEW, which is the only thing that knows whether a
   * person asked or a scroll did, is what decides not to retry on its own.
   */
  const loadMore = useCallback(() => {
    const requestKey = key;
    if (!dataRef.current?.pagination?.hasMore) return;
    if (keyRef.current !== requestKey || appending.current) return;
    appending.current = true;
    setLoadingMore(true);
    setMoreError(null);
    void (async () => {
      const from = rowsServed(requestKey);
      try {
        const r = await api.get(url(from));
        if (!r || r.success === false) throw new Error(r?.message || r?.error || 'Could not load the rest of this folder.');
        if (!alive.current || keyRef.current !== requestKey) return;
        const fetched = r.items || [];
        servedRef.current = { key: requestKey, rows: from + fetched.length };
        setData((prev) => (prev ? {
          // Only the items and the counts. `folders` and `path` are the same
          // folder's, and taking this response's copy would stamp on an
          // optimistic row — a folder made a moment ago — that it predates.
          ...prev,
          items: appendItems(prev.items, fetched),
          pagination: {
            total: r.pagination?.total ?? prev.pagination.total,
            limit: PAGE,
            offset: from,
            hasMore: fetched.length > 0 && (r.pagination?.hasMore ?? false),
          },
        } : prev));
      } catch (e) {
        if (alive.current && keyRef.current === requestKey) setMoreError(e?.message || 'Could not load the rest of this folder.');
      } finally {
        appending.current = false;
        if (alive.current && keyRef.current === requestKey) setLoadingMore(false);
      }
    })();
  }, [api, key, url, rowsServed]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    // A different listing has read none of the server's rows — and the chunk
    // that may still be in flight for the old one belongs to nobody now.
    keyRef.current = key;
    servedRef.current = { key, rows: 0 };
    setMoreError(null);
    AsyncStorage.getItem(key).then((raw) => {
      if (cancelled || !raw) return;
      try { const parsed = JSON.parse(raw); if (parsed?.listing) setData((cur) => cur || parsed.listing); } catch { /* cold */ }
    }).catch(() => {}).finally(() => { if (!cancelled) refresh(); });
    return () => { cancelled = true; };
  }, [key, refresh]);

  /** Apply `next` now, send, and undo with `undo` only on a permanent failure. */
  const optimistic = useCallback(async (next, request, undo) => {
    setData((cur) => (cur ? next(cur) : cur));
    try {
      const r = await sendOrQueue(api, request);
      if (!r.queued && r.result && r.result.success === false) throw new Error(r.result.message || r.result.error || 'Request failed');
      return r;
    } catch (e) {
      setData((cur) => (cur && undo ? undo(cur) : cur));
      throw e;
    }
  }, [api]);

  const createFolder = useCallback(async (name) => {
    const tempId = `tmp_${Date.now()}`;
    const parentId = parent === 'root' || parent === 'unfiled' ? null : parent;
    const r = await optimistic(
      // `createdAt` NOW, not left empty: under the date sort this list is
      // actually in, a folder with no date parses to 0 and the one you just
      // made lands at the very bottom. The server sends the real stamp back
      // and the row below replaces this one with it.
      (l) => withFolder(l, { id: tempId, name, parentId, pending: true, createdAt: new Date().toISOString() }, sort, order),
      { method: 'post', path: '/folders', body: { parentId, name }, label: `New folder “${name}”` },
      (l) => withoutFolder(l, tempId),
    );
    const real = r.result?.folder;
    if (real) setData((l) => (l ? withFolder(withoutFolder(l, tempId), real, sort, order) : l));
    return { queued: r.queued, folder: real || null };
  }, [optimistic, parent, sort, order]);

  const renameFolder = useCallback((id, name) => {
    const before = dataRef.current?.folders.find((f) => f.id === id)?.name ?? name;
    return optimistic(
      (l) => applyRename(l, id, name, sort, order),
      { method: 'patch', path: `/folders/${id}`, body: { name }, key: `folder:rename:${id}`, label: `Rename “${name}”` },
      (l) => applyRename(l, id, before, sort, order),
    );
  }, [optimistic, sort, order]);

  const moveFolder = useCallback((id, parentId) => {
    const snapshot = dataRef.current?.folders.find((f) => f.id === id) ?? null;
    const target = parentId === 'root' || parentId === 'unfiled' ? null : parentId;
    return optimistic(
      (l) => withoutFolder(l, id),
      { method: 'patch', path: `/folders/${id}`, body: { parentId: target }, key: `folder:move:${id}`, label: 'Move folder' },
      (l) => (snapshot ? withFolder(l, snapshot, sort, order) : l),
    );
  }, [optimistic, sort, order]);

  const deleteFolder = useCallback((id, moveTo = null) => {
    const snapshot = dataRef.current?.folders.find((f) => f.id === id) ?? null;
    const q = moveTo ? `?moveTo=${encodeURIComponent(moveTo)}` : '';
    return optimistic(
      (l) => withoutFolder(l, id),
      { method: 'delete', path: `/folders/${id}${q}`, key: `folder:delete:${id}`, label: 'Delete folder' },
      (l) => (snapshot ? withFolder(l, snapshot, sort, order) : l),
    );
  }, [optimistic, sort, order]);

  /**
   * How many of `ids` are actually drawn — which is how far our place in the
   * server's numbering moves when they go. Not `ids.length`: a selection can
   * name a row that another device already deleted.
   */
  const drawnCount = useCallback((ids) => {
    const want = new Set(ids.map(String));
    return (dataRef.current?.items || []).reduce((n, i) => n + (want.has(String(i.id)) ? 1 : 0), 0);
  }, []);

  const moveItems = useCallback((ids, folderId) => {
    const snapshot = dataRef.current;
    const target = folderId || null;
    const gone = drawnCount(ids);
    moveServed(key, -gone);
    return optimistic(
      (l) => bumpCount(withoutItems(l, ids), target, ids.length),
      { method: 'post', path: '/media/move', body: { ids, folderId: target }, key: `media:move:${ids.slice().sort().join(',').slice(0, 200)}`, label: `Move ${ids.length} item${ids.length === 1 ? '' : 's'}` },
      (l) => { moveServed(key, gone); return snapshot || l; },
    );
  }, [optimistic, drawnCount, moveServed, key]);

  const removeItems = useCallback(async (ids) => {
    // Snapshot from the ref mirror, synchronously — same reason as the other
    // mutations above: a setData((l) => { snapshot = l; ... }) peek can still
    // be sitting unflushed when a fast-rejecting request needs it (proven by
    // this hook's own tests), so a permanent failure would silently skip both
    // the error and the restore below.
    const snapshot = dataRef.current;
    const gone = drawnCount(ids);
    moveServed(key, -gone);
    setData((l) => (l ? withoutItems(l, ids) : l));
    const failed = [];
    const results = [];
    for (let i = 0; i < ids.length; i += 6) {
      await Promise.all(ids.slice(i, i + 6).map(async (id) => {
        try { results.push(await sendOrQueue(api, { method: 'delete', path: `/media/${id}`, key: `media:delete:${id}`, label: 'Delete' })); }
        catch (e) { failed.push({ id, message: e?.message || 'Delete failed' }); }
      }));
    }
    if (failed.length && snapshot) {
      const keep = new Set(failed.map((f) => String(f.id)));
      const back = snapshot.items.filter((it) => keep.has(String(it.id)));
      // The ones that survived are still in the server's list, so the rows we
      // had consumed come back with them.
      moveServed(key, back.length);
      setData((l) => (l ? { ...l, items: [...l.items, ...back] } : l));
      throw new Error(`${failed.length} item${failed.length === 1 ? '' : 's'} could not be deleted. ${failed[0].message}`);
    }
    return { queued: results.some((r) => r?.queued) };
  }, [api, drawnCount, moveServed, key]);

  return {
    data, loading, loadingMore, error, moreError,
    refresh, loadMore,
    createFolder, renameFolder, moveFolder, deleteFolder, moveItems, removeItems,
  };
}
