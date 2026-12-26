/**
 * What the vault looked like last time, so it can look like that at once.
 *
 * Mark, 2026-12-26: "why loading isn't as quick as it could be. Make it as
 * fast loading and lightweight without breaking functionality or
 * indexing/skeleton".
 *
 * Measured on the phone, opening All Photos took 2.3 seconds to its first
 * real photo, and the timeline (which is what makes the whole library
 * scrollable and gives the scrubber its months) took 2.2 on its own. None of
 * that is the pond thinking: the page is a 3 millisecond query. It is the
 * round trip, and nothing was shown until it came back.
 *
 * So the newest page and the timeline are kept on the phone, and the next
 * open starts from them: photos, months and the full-length grid in the time
 * it takes to read one small entry from storage. The pond is still asked,
 * exactly as before, and its answer replaces this the moment it lands; where
 * the two agree, which is nearly always, nothing on screen changes at all
 * (the rows are folded in, see utils/softReload).
 *
 * WHAT MAKES IT SAFE TO SHOW:
 *   · it is keyed by the pond AND the account, so nobody is shown another
 *     person's library, even for a frame;
 *   · it carries the signature of the filters it was fetched under, and is
 *     used only under the same ones: a page sorted by taken date is not the
 *     first page of a library sorted by upload date;
 *   · it only ever fills an EMPTY grid. If the pond answers first, its answer
 *     stands and this is dropped.
 *
 * The thumbnails themselves are already on disk (expo-image keeps them), so a
 * cached row usually paints with its real picture, not a placeholder.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';

export const FIRST_PAINT_VERSION = 1;
// One page: what the grid asks the pond for first.
export const FIRST_PAINT_ITEMS = 60;
// Older than this and it is more likely to mislead than to help.
export const FIRST_PAINT_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

/** null when either half of "whose library, on which pond" is unknown. */
export function firstPaintKey({ origin, identity, kind }) {
  if (!origin || !identity) return null;
  return `vault:first-paint:${origin}|${identity}|${kind || 'all'}`;
}

/** The entry to store, or null when there is not a whole one to store. */
export function packFirstPaint({ signature, items, timeline, now = Date.now() }) {
  if (typeof signature !== 'string') return null;
  if (!Array.isArray(items) || items.length === 0) return null;
  if (!timeline || !Array.isArray(timeline.months) || !(timeline.total > 0)) return null;
  return {
    v: FIRST_PAINT_VERSION,
    signature,
    savedAt: now,
    items: items.slice(0, FIRST_PAINT_ITEMS),
    timeline: { months: timeline.months, total: timeline.total },
  };
}

/** `{ items, timeline }` from a stored entry, or null if it must not be shown. */
export function unpackFirstPaint(text, { signature, now = Date.now() } = {}) {
  if (!text) return null;
  let entry;
  try { entry = JSON.parse(text); } catch { return null; }
  if (!entry || entry.v !== FIRST_PAINT_VERSION) return null;
  if (entry.signature !== signature) return null;
  if (!(now - entry.savedAt < FIRST_PAINT_MAX_AGE_MS)) return null;
  const { items, timeline } = entry;
  if (!Array.isArray(items) || items.length === 0) return null;
  // A row with no id cannot be keyed, and a slot is not a photo.
  if (!items.every((it) => it && it.id && !it.isSkeleton)) return null;
  if (!timeline || !Array.isArray(timeline.months) || !(timeline.total > 0)) return null;
  // The grid is laid out to `total`; fewer than what is in hand is nonsense.
  if (timeline.total < items.length) return null;
  return { items, timeline: { months: timeline.months, total: timeline.total } };
}

export async function readFirstPaint(key, opts) {
  if (!key) return null;
  try {
    return unpackFirstPaint(await AsyncStorage.getItem(key), opts);
  } catch {
    return null;
  }
}

export async function writeFirstPaint(key, entry) {
  if (!key || !entry) return;
  try {
    await AsyncStorage.setItem(key, JSON.stringify(entry));
  } catch {
    // Storage full or gone: the next open simply waits for the pond, as before.
  }
}
