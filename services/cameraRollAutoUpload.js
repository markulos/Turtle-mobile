// cameraRollAutoUpload — background-uploads Phase 5: new camera photos and
// videos go to the vault on their own (the iCloud-like goal), behind a
// Settings switch.
//
// ── A LEDGER, NOT A WATERMARK (2026-12-16) ─────────────────────────────────
//
// Mark: "the auto upload leaves some of the not yet uploaded pictures behind
// (from [the] day auto upload was turned on)".
//
// This used to keep ONE number, the creation time of the newest photo handed
// to the uploader, and scan only for photos newer than it. The number moved
// the moment a batch was ACCEPTED, not when its photos had arrived, and that
// is three ways to leave a photo behind for good:
//
//   • it failed. A connection cut mid-file (the pond's log has these, a
//     handful a day), a photo still in iCloud that could not be fetched in a
//     background window, a batch dismissed while paused. The uploader marks
//     the item failed or missing; the watermark was already past it.
//   • there were more than one scan's worth. A scan took the NEWEST 200 and
//     set the watermark to the newest of them, so everything older than
//     those 200 was skipped, whatever the comment said about the next scan.
//   • the app was killed between "accepted" and "saved".
//
// So what is remembered now is what has actually LANDED: an asset id goes in
// the ledger only when the uploader reports it uploaded, or already in the
// vault (`markAutoUploadDone`, called at the end of every batch, manual ones
// too). A scan lists every photo since the switch was turned on that is not
// in the ledger, oldest first, and hands over the next batch of them. A
// photo that failed is simply still not in the ledger, and goes again.
//
// To keep a scan one page in the ordinary case there is a FLOOR: the creation
// time of the oldest photo not yet landed. Scans start there, and ledger
// entries older than it are dropped. With nothing owing, the floor is the
// newest photo and a scan reads a single page.
//
// Scans run when the app comes to the foreground, when the library reports a
// change while the app is open, inside the Phase 2 background window
// (services/backgroundUploadTask), and straight after a batch that left more
// behind than it could carry. iOS never runs a third-party app on "photo
// taken", so those windows are as close as it gets.
//
// Dedupe is the uploader's job (fingerprint check before any bytes move), so
// a photo that reaches the pond twice by another road is still one photo —
// and is how an install coming from the watermark catches up: it looks back
// LOOKBACK_MS before its old watermark, and whatever is already in the vault
// comes back "duplicate" and is ticked off without a byte sent.
import AsyncStorage from '@react-native-async-storage/async-storage';
import { AppState } from 'react-native';
import * as MediaLibrary from 'expo-media-library';

export const AUTO_UPLOAD_KEY = 'turtle:autoUpload:v1';
export const AUTO_UPLOAD_TAGS = ['Phone Uploads'];
/** Assets per library page. */
const PAGE_SIZE = 200;
/** A scan never reads more than this many pages (12,000 photos owing). */
const MAX_PAGES = 60;
/** The most one batch carries; the rest go in the batch after it. */
export const BATCH_MAX = 200;
/**
 * How far before its old watermark an install upgrading from the watermark
 * looks for photos that were left behind. It never knew which day the switch
 * was turned on, so this is a bound, not a fact; older gaps are Smart Sync's.
 */
export const LOOKBACK_MS = 14 * 24 * 60 * 60 * 1000;
const LISTENER_DEBOUNCE_MS = 3000;

const DEFAULTS = {
  enabled: false, since: 0, floor: 0, done: {}, more: false, lastScanAt: 0, lastCount: 0,
};
let cache = null;

/** A stored record from the watermark days becomes a ledger with a lookback. */
function migrate(raw) {
  const s = { ...DEFAULTS, ...raw };
  if (!s.done || typeof s.done !== 'object') s.done = {};
  if (!(s.since > 0) && raw && raw.watermark > 0) {
    s.since = Math.max(1, raw.watermark - LOOKBACK_MS);
    s.floor = s.since;
  }
  if (!(s.floor > 0)) s.floor = s.since || 0;
  delete s.watermark;
  return s;
}

export async function getAutoUploadSettings() {
  if (cache) return cache;
  try {
    const raw = await AsyncStorage.getItem(AUTO_UPLOAD_KEY);
    cache = raw ? migrate(JSON.parse(raw)) : { ...DEFAULTS, done: {} };
  } catch {
    cache = { ...DEFAULTS, done: {} };
  }
  return cache;
}

async function save(patch) {
  const next = { ...(await getAutoUploadSettings()), ...patch };
  cache = next;
  try { await AsyncStorage.setItem(AUTO_UPLOAD_KEY, JSON.stringify(next)); } catch { /* next launch re-reads */ }
  return next;
}

/**
 * Turn the feature on or off. Turning ON asks for the photo-library
 * permission and, the first time, starts the ledger at NOW: only photos
 * taken from here on upload by themselves (older ones stay a Smart Sync
 * choice). Resolves the saved settings; `granted` false means the switch
 * could not be turned on.
 */
export async function setAutoUploadEnabled(enabled) {
  if (!enabled) return { ...(await save({ enabled: false })), granted: true };
  let granted = false;
  try {
    let { status } = await MediaLibrary.getPermissionsAsync();
    if (status !== 'granted') ({ status } = await MediaLibrary.requestPermissionsAsync());
    granted = status === 'granted';
  } catch { granted = false; }
  if (!granted) return { ...(await getAutoUploadSettings()), granted: false };
  const cur = await getAutoUploadSettings();
  const since = cur.since > 0 ? cur.since : Date.now();
  const next = await save({ enabled: true, since, floor: cur.floor > 0 ? cur.floor : since });
  // On, but only a selection is visible: nothing will upload by itself, and
  // the screen that turned it on says so.
  return { ...next, granted: true, limited: (await libraryAccess()) === 'limited' };
}

/**
 * How much of the library the OS lets us see: 'all', 'limited' or 'none'.
 * Reading it shows nothing on screen.
 *
 * ── LIMITED ACCESS IS NOT ACCESS, FOR ANYTHING AUTOMATIC ────────────────
 *
 * Mark, 2026-12-17: "the user Michelle always has this message on the start
 * of the app. It is never fixed. This is the only user that gets this."
 * The message is the system's own sheet, "Select More Photos... / Keep
 * Current Selection". She is the one person who answered the photo question
 * with "selected photos only", and for such a person iOS puts that sheet up
 * by itself the first time in each launch that the app touches the library.
 * Two things here touched it at every launch, switch on or off: the change
 * listener (registering a library observer counts) and the launch scan.
 *
 * So nothing in this file reads the library by itself unless the access is
 * to ALL photos. Auto-upload of a hand-picked selection would not be
 * auto-upload anyway. Something the person starts by hand (the switch in
 * Settings) still may.
 */
export async function libraryAccess() {
  try {
    const p = await MediaLibrary.getPermissionsAsync();
    if (!p) return 'none';
    if (p.status === 'limited' || p.accessPrivileges === 'limited') return 'limited';
    return p.status === 'granted' ? 'all' : 'none';
  } catch { return 'none'; }
}

const toUploadAsset = (a) => ({
  assetId: a.id || null,
  uri: a.uri || null,
  fileName: a.filename || (a.uri ? String(a.uri).split('/').pop() : null),
  mimeType: a.mimeType || null,
  type: a.mediaType === 'video' ? 'video' : 'image',
  duration: a.duration || null,
  width: a.width || null,
  height: a.height || null,
  creationTime: a.creationTime || 0,
});

/**
 * Everything created since the switch was turned on that has not landed,
 * oldest first. `owing` is all of it; `newest` the newest creation time seen
 * (landed or not); `complete` false when the page cap cut the listing short.
 */
async function listOwing(s) {
  const from = Math.max(s.since || 0, s.floor || 0);
  const owing = [];
  let newest = 0;
  let after;
  let complete = true;
  for (let page = 0; ; page += 1) {
    if (page >= MAX_PAGES) { complete = false; break; }
    // eslint-disable-next-line no-await-in-loop
    const result = await MediaLibrary.getAssetsAsync({
      first: PAGE_SIZE,
      after,
      sortBy: [[MediaLibrary.SortBy.creationTime, true]],
      mediaType: [MediaLibrary.MediaType.photo, MediaLibrary.MediaType.video],
      // `createdAfter` is exclusive, and the floor is the oldest photo owing.
      createdAfter: Math.max(0, from - 1),
    });
    const list = result?.assets || [];
    for (const a of list) {
      const t = (a && a.creationTime) || 0;
      if (!a || !a.id || t < from || t <= (s.since || 0)) continue;
      if (t > newest) newest = t;
      if (!s.done[a.id]) owing.push(toUploadAsset(a));
    }
    if (!result?.hasNextPage || !result?.endCursor || list.length === 0) break;
    after = result.endCursor;
  }
  owing.sort((a, b) => a.creationTime - b.creationTime);
  return { owing, newest, complete };
}

/** The next batch of photos that have not landed, oldest first, in enqueue shape. */
export async function scanNewAssets() {
  const s = await getAutoUploadSettings();
  if (!s.enabled) return [];
  if ((await libraryAccess()) !== 'all') return [];
  const { owing } = await listOwing(s);
  return owing.slice(0, BATCH_MAX);
}

let running = false;

/**
 * One scan + one batch. `enqueue` is VaultUploadContext's action; it returns
 * false when a batch is already running (nothing is recorded, and the next
 * trigger finds the same photos again). Resolves the number queued.
 *
 * Nothing here marks a photo as done. That happens when the uploader says it
 * landed (`markAutoUploadDone`).
 *
 * `byHand` is true only when the person asked for this scan themselves. A
 * scan nobody asked for does not run on limited access (see libraryAccess).
 */
export async function runAutoUpload({ enqueue, byHand = false }) {
  if (running || typeof enqueue !== 'function') return 0;
  running = true;
  try {
    const s = await getAutoUploadSettings();
    if (!s.enabled) return 0;
    const access = await libraryAccess();
    if (access === 'none' || (access === 'limited' && !byHand)) return 0;
    const { owing, newest, complete } = await listOwing(s);
    // The floor follows the oldest photo still owing; with nothing owing it
    // is the newest photo there is. Ledger entries behind it are spent.
    const floor = owing.length ? owing[0].creationTime : Math.max(s.floor || 0, newest);
    const done = {};
    for (const id of Object.keys(s.done)) if (s.done[id] >= floor) done[id] = s.done[id];
    const batch = owing.slice(0, BATCH_MAX);
    const more = owing.length > batch.length || !complete;
    await save({ floor, done, more, lastScanAt: Date.now() });
    if (batch.length === 0) return 0;
    const ok = enqueue({ assets: batch, tags: AUTO_UPLOAD_TAGS });
    if (!ok) return 0;
    await save({ lastCount: batch.length });
    return batch.length;
  } catch (e) {
    console.warn('[AutoUpload] scan failed:', e?.message || e);
    return 0;
  } finally {
    running = false;
  }
}

/**
 * The uploader's report: these library assets are in the vault now (uploaded,
 * or found already there). Called at the end of EVERY batch, whoever started
 * it, so a photo sent by hand is not sent again by the scanner. Resolves
 * whether the last scan left more behind than its batch carried.
 */
export async function markAutoUploadDone(items) {
  const s = await getAutoUploadSettings();
  const list = Array.isArray(items) ? items : [];
  if (list.length === 0) return !!s.more;
  const done = { ...s.done };
  const now = Date.now();
  for (const it of list) {
    if (!it || !it.assetId) continue;
    // The creation time is what lets the entry be dropped once the floor has
    // passed it. Unknown: now, which is never behind the floor.
    done[it.assetId] = it.creationTime > 0 ? it.creationTime : now;
  }
  await save({ done });
  return !!s.more;
}

/**
 * Wire the foreground triggers: the app becoming active, and the library
 * changing while it is open (debounced — a burst of new photos is one scan).
 * Returns an unsubscribe.
 */
export function subscribeAutoUpload({ enqueue }) {
  let timer = null;
  const kick = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => { timer = null; runAutoUpload({ enqueue }); }, LISTENER_DEBOUNCE_MS);
  };
  // The library listener is added only once the switch is on AND the access
  // is to all photos: registering it is itself a touch of the library, and
  // on limited access that is what put the system's sheet up at every launch.
  let lib = null;
  let stopped = false;
  let checking = false;
  const listen = async () => {
    if (lib || stopped || checking) return;
    checking = true;
    try {
      const s = await getAutoUploadSettings();
      if (!s.enabled || (await libraryAccess()) !== 'all') return;
      if (lib || stopped) return;
      lib = MediaLibrary.addListener(() => { if (AppState.currentState === 'active') kick(); });
    } catch { lib = null; } finally { checking = false; }
  };
  const app = AppState.addEventListener('change', (s) => { if (s === 'active') { listen(); kick(); } });
  listen();
  kick(); // the launch itself is a trigger
  return () => {
    stopped = true;
    if (timer) clearTimeout(timer);
    app.remove();
    try { lib?.remove?.(); } catch { /* already gone */ }
  };
}

/** Tests only. */
export function __resetAutoUploadForTests() { cache = null; running = false; }
