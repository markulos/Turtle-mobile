/**
 * A value with subscribers, for state that changes WHILE A LIST IS MOVING.
 *
 * Mark, 2026-12-26: "fix why scroll of all photos is not always 60 fps smooth
 * on drag scroll". Measured on the phone, a fast fling lost 17% of its time
 * on the JS thread, in lumps of about a quarter of a second, once per fling.
 * Each lump was the whole gallery rendering again: the screen is thousands of
 * lines with every board, sheet and tab under it, and three things that only
 * the grid cares about were kept in ITS state, so each change re-rendered all
 * of it:
 *
 *   · whether the "Latest" pill is wanted (flips as the scroll changes direction)
 *   · which video is playing its preview  (changes as a scroll settles)
 *
 * (the third, a page of the library landing, is held back mid-fling instead:
 * see `isFlying` in utils/gridPerf.)
 *
 * Neither is the gallery's business. Each is one value read by one or two
 * small components, so it lives here, outside React state, and only what
 * subscribes to it renders when it moves.
 */
import { useSyncExternalStore } from 'react';

export function createLiveValue(initial) {
  let value = initial;
  const listeners = new Set();
  return {
    get: () => value,
    set(next) {
      if (Object.is(value, next)) return;
      value = next;
      listeners.forEach((fn) => fn());
    },
    subscribe(fn) {
      listeners.add(fn);
      return () => { listeners.delete(fn); };
    },
  };
}

/**
 * The same idea for many values under keys: a map that tells its readers when
 * any entry moves, and a hook that renders its caller only when ITS entry
 * does. The photo grid uses one for the photos of pages that have landed but
 * are not yet in the gallery's data (utils/gridPerf, `isMoving`).
 */
export function createLiveMap() {
  const map = new Map();
  const listeners = new Set();
  const tell = () => listeners.forEach((fn) => fn());
  return {
    get: (key) => map.get(key),
    get size() { return map.size; },
    setMany(entries) {
      if (!entries || entries.length === 0) return;
      for (let i = 0; i < entries.length; i += 1) map.set(entries[i][0], entries[i][1]);
      tell();
    },
    deleteMany(keys) {
      let hit = false;
      for (const key of keys) if (map.delete(key)) hit = true;
      if (hit) tell();
    },
    clear() {
      if (map.size === 0) return;
      map.clear();
      tell();
    },
    subscribe(fn) {
      listeners.add(fn);
      return () => { listeners.delete(fn); };
    },
  };
}

const NO_MAP = createLiveMap();

/** The entry under `key`, or null. With `wanted` false it reads nothing. */
export function useLiveMapEntry(liveMap, key, wanted = true) {
  const source = liveMap || NO_MAP;
  const read = () => (wanted ? source.get(key) : undefined) ?? null;
  return useSyncExternalStore(source.subscribe, read, read);
}

// For a component that may be rendered with no live value at all: hooks
// cannot be skipped, so it subscribes to one that never changes.
const NEVER = createLiveValue(null);

/** The value itself. Renders the caller whenever it changes. */
export function useLiveValue(live) {
  const source = live || NEVER;
  return useSyncExternalStore(source.subscribe, source.get, source.get);
}

/**
 * Something derived from the value. Renders the caller only when the DERIVED
 * thing changes, which is the point: fifty cells can each ask "is it me?" and
 * the two whose answer moved are the two that render.
 *
 * `select` must return a primitive (or a stable object).
 */
export function useLiveSelector(live, select) {
  const source = live || NEVER;
  const read = () => select(source.get());
  return useSyncExternalStore(source.subscribe, read, read);
}
