import AsyncStorage from '@react-native-async-storage/async-storage';

/**
 * The one track the player was last holding.
 *
 * Mark, 2026-11-29: "have some form of music memory of last played track on
 * opening music by showing the widget with previously played on reopen app
 * and opening music."
 *
 * ── WHY A WHOLE QUEUE ITEM AND NOT AN ID ─────────────────────────────────
 *
 * An id would have to be resolved against the library before anything could
 * be drawn, which means a request, which means the bar appears some time
 * after the tab does — the thing we have spent all of this work removing.
 * The queue item already carries its title, its artist and its artwork, so
 * a remembered one can be handed straight to the player and the bar is
 * right on the first frame.
 */
const KEY = '@connected_pass_last_track';

/**
 * Fields worth keeping.
 *
 * Deliberately not the whole item: a queue entry picks up native playback
 * bookkeeping, and writing an unbounded blob to disk on every track change
 * is how a storage key quietly grows until it is slow to read.
 */
const FIELDS = [
  'id', 'mediaId', 'url', 'title', 'artist', 'album', 'artwork',
  'duration', 'contentType', 'headers',
];

export function packTrack(track) {
  if (!track || typeof track !== 'object') return null;
  const out = {};
  for (const f of FIELDS) {
    if (track[f] !== undefined) out[f] = track[f];
  }
  // Nothing to play and nothing to show: not worth remembering.
  if (!out.url || !(out.title || out.mediaId || out.id)) return null;
  return out;
}

export async function writeLastTrack(track) {
  const packed = packTrack(track);
  if (!packed) return;
  try {
    await AsyncStorage.setItem(KEY, JSON.stringify(packed));
  } catch {
    // A player that cannot remember is still a player.
  }
}

export async function readLastTrack() {
  try {
    const raw = await AsyncStorage.getItem(KEY);
    if (!raw) return null;
    // Re-packed on the way out as well: the shape on disk was written by
    // whatever version of the app was installed last, and a field we have
    // since stopped understanding should not reach the player.
    return packTrack(JSON.parse(raw));
  } catch {
    return null;
  }
}

export async function forgetLastTrack() {
  try {
    await AsyncStorage.removeItem(KEY);
  } catch {
    // As above.
  }
}

export const LAST_TRACK_KEY = KEY;
