/**
 * useSharedFolders — the folders OTHER PEOPLE have given me.
 *
 * ── The other direction, and why it is a separate reader ──────────────────
 *
 * `useFolderShares` beside this one is the OUT direction: folders of mine
 * that others can see, which is a badge on my own grid. This is the IN
 * direction, and the two must not be folded together — a folder you were
 * given is not a folder you shared, and one list drawing both would put
 * "shared" on somebody else's folder sitting in your tree.
 *
 * They are also different KINDS of thing. A folder of my own is a row I can
 * rename, move, fill and delete, and `/api/folders` answers all of that. A
 * folder I was given is a read scoped to a grant, and the server will not let
 * me reach outside it. Folding them into `useFolderData` would mean every
 * mutation there growing an "unless it isn't yours" branch, which is the kind
 * of shared path that eventually lets a rename through.
 *
 * ── The share id is the handle, not the folder id ─────────────────────────
 *
 * Everything downstream is addressed by `shareId`
 * (`/api/shared-folders/:id/items`). The folder id is carried for display
 * only. That is the server's design and it is load-bearing: the owner is read
 * off the SHARE ROW, so no parameter anywhere lets a reader name a folder
 * they were not given.
 *
 * ── Failing quietly ───────────────────────────────────────────────────────
 *
 * An empty list on error, for the same reason `useFolderShares` does it: this
 * adds a section to the Files root, and a section that will not load must not
 * take your own folders down with it. A pond that predates folder sharing
 * answers 404 here and reads, correctly, as "nobody has shared anything".
 *
 * Mirrors the web app's `useSharedFolders` — one endpoint family, the same
 * shapes, so the two clients cannot disagree about what a share is.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { useServer } from '../../../../context/ServerContext';

/** `3 folders · 48 items`, or the half of it that is true. */
export function sharedMeta(folder) {
  const items = folder?.itemCount || 0;
  const folders = folder?.folderCount || 0;
  const parts = [];
  if (folders > 0) parts.push(`${folders} folder${folders === 1 ? '' : 's'}`);
  parts.push(`${items} item${items === 1 ? '' : 's'}`);
  return parts.join(' · ');
}

export default function useSharedFolders() {
  const { api } = useServer();
  const [folders, setFolders] = useState([]);
  // Null until the first answer lands — the difference between "nobody has
  // shared anything with you" (say nothing) and "we have not asked yet" (also
  // say nothing, but do not render an empty-state that may be wrong).
  const [loaded, setLoaded] = useState(false);
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);

  const refresh = useCallback(async () => {
    try {
      const r = await api.get('/shared-folders');
      if (!alive.current) return;
      setFolders(Array.isArray(r?.folders) ? r.folders : []);
    } catch {
      if (alive.current) setFolders([]);
    } finally {
      if (alive.current) setLoaded(true);
    }
  }, [api]);

  useEffect(() => { refresh(); }, [refresh]);

  return { shared: folders, sharedLoaded: loaded, refreshShared: refresh };
}
