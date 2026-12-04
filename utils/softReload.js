/**
 * ── A LIST THAT IS TOLD "SOMETHING CHANGED" FAR MORE OFTEN THAN IT DID ───
 *
 * The photo grid refetches its loaded window whenever the pond says a media
 * row was added, removed or updated. `updated` fires for every row a backfill
 * touches — thumbnails, blurhashes, durations — so during one the grid was
 * refetching, replacing its whole array with identical rows under new object
 * identities, and rebuilding every slot from it, once per event.
 *
 * Two small pure pieces fix that, and they are here rather than in the grid
 * so they can be tested without mounting it:
 *
 *   softReloadDelay  — how long to wait before the next refetch
 *   reconcileRows    — what to do with the answer
 */

/** A lone event is acted on this soon — unchanged from before. */
export const SOFT_RELOAD_DEBOUNCE_MS = 600;
/** …but two refetches are never closer together than this. */
export const SOFT_RELOAD_MIN_GAP_MS = 4000;

/**
 * Milliseconds until the pending refetch should run.
 *
 *  · A single event waits the debounce, as it always did, so your own upload
 *    still appears at once.
 *  · A steady stream cannot push the refetch back for ever (it used to: each
 *    event restarted the timer), nor run it once per event — it runs at most
 *    once per `minGapMs`.
 *
 * `pendingSince` is when the FIRST event of the batch still waiting arrived.
 */
export function softReloadDelay({
  now,
  lastReloadAt = 0,
  pendingSince = now,
  debounceMs = SOFT_RELOAD_DEBOUNCE_MS,
  minGapMs = SOFT_RELOAD_MIN_GAP_MS,
}) {
  const afterQuiet = now + debounceMs;
  const noLaterThan = pendingSince + minGapMs;
  const noSoonerThan = lastReloadAt + minGapMs;
  const at = Math.max(Math.min(afterQuiet, noLaterThan), noSoonerThan);
  return Math.max(0, at - now);
}

function sameValue(a, b) {
  if (a === b) return true;
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    // Rows are flat; the few nested fields (tag lists, dimensions) are small.
    try { return JSON.stringify(a) === JSON.stringify(b); } catch { return false; }
  }
  return false;
}

/** Field-by-field: is this the same row, as far as anything drawn can tell? */
export function sameRow(a, b) {
  if (a === b) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
  const keys = Object.keys(a);
  if (keys.length !== Object.keys(b).length) return false;
  for (let i = 0; i < keys.length; i += 1) {
    const k = keys[i];
    if (!Object.prototype.hasOwnProperty.call(b, k) || !sameValue(a[k], b[k])) return false;
  }
  return true;
}

/**
 * Fold a freshly fetched list into the one on screen, keeping every object
 * that did not change.
 *
 *  · Nothing changed at all → the SAME ARRAY comes back, so React drops the
 *    state update and the grid does not rebuild a single slot.
 *  · Some rows changed → a new array in the server's order, in which the
 *    unchanged rows are still the old objects, so their memoised cells hold.
 *
 * The server's answer always wins on content and on order; this only decides
 * which object carries it.
 */
export function reconcileRows(prev, next, keyOf = (row) => row?.id) {
  const incoming = Array.isArray(next) ? next : [];
  if (!Array.isArray(prev) || prev.length === 0) return incoming;

  const byKey = new Map();
  for (let i = 0; i < prev.length; i += 1) {
    const key = keyOf(prev[i]);
    if (key != null) byKey.set(key, prev[i]);
  }

  let identical = prev.length === incoming.length;
  const out = new Array(incoming.length);
  for (let i = 0; i < incoming.length; i += 1) {
    const row = incoming[i];
    const key = keyOf(row);
    const old = key != null ? byKey.get(key) : undefined;
    if (old !== undefined && sameRow(old, row)) {
      out[i] = old;
      if (identical && prev[i] !== old) identical = false;
    } else {
      out[i] = row;
      identical = false;
    }
  }
  return identical ? prev : out;
}
