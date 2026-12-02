/**
 * pinnedFiles — the folders and files you want at the top of the Files tab.
 *
 * The same shape as `utils/pinnedNotes`, for the same reasons: a SYNCHRONOUS
 * in-memory value so render paths never await, hydrated once from AsyncStorage
 * at import, with subscribers so a pin takes effect on every surface at once.
 *
 * ─── Why it is stored in two places ────────────────────────────────────────
 *
 * AsyncStorage is what makes it instant. Pins read only from the pond would
 * mean every cold start paints the Files root without its shelf and then
 * grows one a round trip later — the list jumping under your thumb as you
 * reach for it.
 *
 * `users.settings.pinnedFiles` on the pond is what makes them YOURS rather
 * than this phone's — and it is also the WEB app's copy. The desktop Files tab
 * reads and writes the same key (`web-app/src/components/photos/files/
 * pinnedFiles.ts`), so a folder pinned at the desk is at the top of the phone's
 * Files tab and the other way round. That is the whole point of putting it on
 * the account, and it is why the shape here must not drift from the shape
 * there. It needs no server change: PATCH /api/me/settings shallow-merges
 * whatever keys it is given (services/userSettings.js) and GET /api/me returns
 * the blob whole.
 *
 * Local wins on a conflict, because local is the only copy that can be newer:
 * it is written first and the pond is written behind it.
 *
 * ─── Two lists, one key ───────────────────────────────────────────────────
 *
 * `{ folders: [{id, name}], files: [{id, name}] }`. One key because the merge
 * is top-level: writing half the blob IS the new blob, so both lists have to
 * go on every save. A folder and a file are kept apart because they are
 * resolved from different endpoints and drawn as different things.
 *
 * ─── Why a name is stored next to the id ──────────────────────────────────
 *
 * So the shelf can be DRAWN before anything is fetched, and so a pin whose
 * subject was deleted can still say which one it was. It is a cached label,
 * not the truth — `notePinnedNames` replaces it with what actually loaded,
 * which is what makes a rename show up instead of a stale caption.
 *
 * ─── Why nothing is ever pruned ───────────────────────────────────────────
 *
 * An id that resolves to nothing is not always a thing that is gone — it is
 * also what an unreachable pond answers. Unpinning on that would be silent
 * data loss on BOTH apps. Pins leave by being unpinned, and nothing else.
 */
import { useEffect, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';

const STORAGE_KEY = 'files:pinned';
/** The key inside `users.settings`. Shared with the web app — do not rename. */
export const SETTINGS_KEY = 'pinnedFiles';

/** How many of each kind. Matches the web app's MAX_PINNED — the two halves
 *  write one list, so a cap only one of them enforces is not a cap. */
export const MAX_PINNED = 12;

/** The folder-name cap the server enforces (services/folders.js NAME_MAX). */
const NAME_MAX = 120;

export const NO_PINS = { folders: [], files: [] };

let pins = NO_PINS;
/** Has this DEVICE ever recorded pins? Distinguishes "none" from "unknown",
 *  which is what lets the pond's copy fill a gap without overwriting a real
 *  "I unpinned everything". */
let known = false;
let hydrated = false;
const listeners = new Set();

const announce = () => {
  listeners.forEach((l) => { try { l(); } catch { /* listener's problem */ } });
};

/** A label as stored: trimmed, single-spaced, bounded. '' for anything else. */
export function pinLabel(raw) {
  if (typeof raw !== 'string' && typeof raw !== 'number') return '';
  return String(raw)
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .trim()
    .replace(/\s+/g, ' ')
    .slice(0, NAME_MAX);
}

/**
 * One stored list, cleaned: no blanks, no duplicates, capped.
 *
 * Decoded defensively — the key shares a column with every other setting and
 * is editable through the generic account API, so a malformed row must cost
 * that row and nothing else. A bare id is accepted as well as a pair: it is
 * what an earlier shape would have written.
 */
export function normalizePins(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  const seen = new Set();
  for (const entry of raw) {
    const isPair = entry && typeof entry === 'object';
    const id = isPair ? String(entry.id ?? '').trim()
      : (typeof entry === 'string' || typeof entry === 'number' ? String(entry).trim() : '');
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push({ id, name: isPair ? pinLabel(entry.name) : '' });
    if (out.length >= MAX_PINNED) break;
  }
  return out;
}

export function decodePins(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return NO_PINS;
  const folders = normalizePins(raw.folders);
  const files = normalizePins(raw.files);
  return folders.length === 0 && files.length === 0 ? NO_PINS : { folders, files };
}

/** What goes to the pond: BOTH lists, every time (the merge is top-level). */
export function encodePins(value) {
  const list = (refs) => (refs || []).slice(0, MAX_PINNED).map((r) => ({ id: r.id, name: pinLabel(r.name) }));
  return { folders: list(value.folders), files: list(value.files) };
}

export const hasPin = (refs, id) => {
  if (id === null || id === undefined || id === '') return false;
  const key = String(id);
  return (refs || []).some((r) => r.id === key);
};

/**
 * `ref` pinned, or unpinned if it already was. Newest pin leads.
 *
 * Returns the SAME array when the cap refuses it, which is how the caller
 * tells "nothing happened" from "pinned" without a second return value.
 */
export function togglePin(refs, ref) {
  const id = String(ref?.id ?? '');
  const list = refs || [];
  if (!id) return list;
  if (hasPin(list, id)) return list.filter((r) => r.id !== id);
  if (list.length >= MAX_PINNED) return list;
  return [{ id, name: pinLabel(ref.name) }, ...list];
}

/** Drop a pin without toggling it on. */
export function dropPin(refs, id) {
  const list = refs || [];
  const key = String(id);
  return hasPin(list, key) ? list.filter((r) => r.id !== key) : list;
}

/** The same pins with their labels brought up to date. Same array back when
 *  nothing changed, so an unchanged shelf costs no write. */
export function refreshLabels(refs, names) {
  const list = refs || [];
  let changed = false;
  const next = list.map((r) => {
    const live = pinLabel(names instanceof Map ? names.get(r.id) : names?.[r.id]);
    if (!live || live === r.name) return r;
    changed = true;
    return { id: r.id, name: live };
  });
  return changed ? next : list;
}

const persistLocal = (value) => {
  AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(encodePins(value))).catch(() => {
    /* the in-memory value still holds for this session */
  });
};

/** Hydrate once at module load. Until it lands, nothing is pinned. */
AsyncStorage.getItem(STORAGE_KEY)
  .then((raw) => {
    hydrated = true;
    if (!raw) return;
    try {
      pins = decodePins(JSON.parse(raw));
      known = true;
      announce();
    } catch { /* unreadable — nothing is pinned, and the next pin rewrites it */ }
  })
  .catch(() => { hydrated = true; });

/** The pins, newest first in each list. */
export function pinnedFiles() {
  return pins;
}

/** Has the stored value been read yet? Lets a caller avoid a first-frame flip. */
export function pinnedFilesReady() {
  return hydrated;
}

/** Has this device ever recorded pins of its own? False on a fresh install,
 *  which is the only case the pond's copy is allowed to fill. */
export function pinnedFilesKnown() {
  return known;
}

export const isFolderPinned = (id) => hasPin(pins.folders, id);
export const isFilePinned = (id) => hasPin(pins.files, id);

const commit = async (next, api) => {
  pins = next;
  known = true;
  hydrated = true;
  announce();
  persistLocal(next);
  if (api?.patch) {
    // The WHOLE blob: PATCH /me/settings merges at the top level, so a
    // partial list here would be the new list, not a patch of it.
    try { await api.patch('/me/settings', { [SETTINGS_KEY]: encodePins(next) }); }
    catch { /* the pond catches up the next time a pin is saved */ }
  }
};

/**
 * Pin a folder, or unpin it if it already is. Returns `false` when the cap
 * refused it, so the caller can say so rather than looking broken.
 *
 * Local first and synchronously, so the shelf has already moved when this
 * returns; the pond is told behind it. `api` is optional: without it the pin
 * still holds on this device, the same trade every other preference makes.
 */
export async function toggleFolderPin(ref, api) {
  const next = togglePin(pins.folders, ref);
  if (next === pins.folders) return false;
  await commit({ ...pins, folders: next }, api);
  return true;
}

export async function toggleFilePin(ref, api) {
  const next = togglePin(pins.files, ref);
  if (next === pins.files) return false;
  await commit({ ...pins, files: next }, api);
  return true;
}

export async function unpinFolder(id, api) {
  const next = dropPin(pins.folders, id);
  if (next === pins.folders) return pins;
  await commit({ ...pins, folders: next }, api);
  return pins;
}

export async function unpinFile(id, api) {
  const next = dropPin(pins.files, id);
  if (next === pins.files) return pins;
  await commit({ ...pins, files: next }, api);
  return pins;
}

/**
 * Names the shelf has just read, written back over the cached labels. Saves
 * only when something actually differs, so the ordinary case costs nothing.
 */
export async function notePinnedNames(kind, names, api) {
  if (!known) return;
  const current = pins[kind];
  const next = refreshLabels(current, names);
  if (next === current) return;
  await commit({ ...pins, [kind]: next }, api);
}

/**
 * Adopt the pond's pins — called with `settings` from GET /api/me.
 *
 * Only fills a GAP: a device that has never recorded pins of its own (a fresh
 * install, or a second phone). It must not overwrite this device's lists, or
 * an unpin made seconds ago would come back while the pond's own write was
 * still in flight.
 */
export function adoptServerPinnedFiles(settings) {
  if (known) return;
  const next = decodePins(settings && typeof settings === 'object' ? settings[SETTINGS_KEY] : null);
  if (next === NO_PINS) return;
  pins = next;
  known = true;
  hydrated = true;
  persistLocal(next);
  announce();
}

/** Subscribe to changes. Returns the unsubscribe. */
export function subscribePinnedFiles(listener) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** Reset everything. For tests — nothing in the app calls this. */
export function __resetPinnedFiles() {
  pins = NO_PINS;
  known = false;
  hydrated = false;
  listeners.clear();
}

/** The pins, re-rendering the caller when they change. */
export function usePinnedFiles() {
  const [value, setValue] = useState(pins);
  useEffect(() => {
    // Read once on mount as well as on change: the AsyncStorage hydration may
    // have landed between this component's render and its effect.
    setValue(pinnedFiles());
    return subscribePinnedFiles(() => setValue(pinnedFiles()));
  }, []);
  return value;
}

export default usePinnedFiles;
