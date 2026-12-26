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
