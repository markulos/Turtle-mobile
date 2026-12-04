import { useSyncExternalStore } from 'react';

/**
 * ── THE LIVE LOG'S LINES, HELD OUTSIDE REACT STATE ───────────────────────
 *
 * The Claude session hook lives in TurtleScreen, and its transcript used to
 * be `useState` there. A session that is working sends a batch of lines
 * several times a second, so the 5,000-line screen re-rendered several times
 * a second to hand a new array to the ONE component that draws it — the
 * console panel.
 *
 * This is the same list with the same `set(valueOrUpdater)` the hook already
 * called, kept in a plain object. The screen holds the store (which never
 * changes identity) and the console subscribes, so a batch of lines renders
 * the console and nothing above it.
 */
export function createTranscriptStore(initial = []) {
  let value = initial;
  const subscribers = new Set();
  return {
    get: () => value,
    /** A value, or `(prev) => next` — the shape of a React state setter. */
    set: (next) => {
      const resolved = typeof next === 'function' ? next(value) : next;
      // Same array back means "nothing changed": say nothing, as React would.
      if (resolved === value) return;
      value = resolved;
      subscribers.forEach((notify) => notify());
    },
    subscribe: (notify) => {
      subscribers.add(notify);
      return () => subscribers.delete(notify);
    },
  };
}

const EMPTY = Object.freeze([]);
const NOTHING_TO_WATCH = () => () => {};
const NO_LINES = () => EMPTY;

/**
 * The store's current lines, re-rendering the caller when they change.
 * No store (a caller that passes the lines as a prop instead) reads as empty
 * and never notifies — the hook still has to be called every render.
 */
export function useTranscript(store) {
  return useSyncExternalStore(
    store ? store.subscribe : NOTHING_TO_WATCH,
    store ? store.get : NO_LINES,
    store ? store.get : NO_LINES,
  );
}
