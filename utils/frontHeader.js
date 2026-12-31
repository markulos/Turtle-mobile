import { createLiveValue } from './liveValue';

/**
 * Which page's header is in front, as the node that says how far it has gone up.
 *
 * One tab is in front at a time, and pages may lie over it (a thread over the
 * Profile tab, a board over Library). A page lying over a tab counts only while
 * THAT tab is in front, so it is kept with the tab it was opened over: come
 * back to the tab and it is still the one on top.
 *
 * `current` is null when the header in front does not move, which is also what
 * it is on a page that says nothing at all.
 */
export function createFrontHeader() {
  const current = createLiveValue(null);
  let tab = null;       // { hidden, covers: [] }
  const loose = { hidden: null, covers: [] };   // tabs that never said anything
  const settle = () => {
    const at = tab || loose;
    const top = at.covers[at.covers.length - 1];
    current.set(top ? top.hidden : at.hidden);
  };
  const tabs = new WeakMap();
  return {
    current,
    /**
     * A tab came to the front. `who` is any object that stays the same for the
     * tab's life: its header's node is made again when the header's height
     * changes, and the pages lying over it must not be forgotten with the old one.
     * Returns what to call when it leaves.
     */
    enter(who, hidden) {
      const mine = tabs.get(who) || { hidden: null, covers: [] };
      mine.hidden = hidden ?? null;
      tabs.set(who, mine);
      tab = mine;
      settle();
      // The next tab may have come forward before this one said goodbye.
      return () => { if (tab === mine) { tab = null; settle(); } };
    },
    /** A page opened over whatever is in front. Returns what to call when it closes. */
    cover(hidden) {
      const at = tab || loose;
      const entry = { hidden: hidden ?? null };
      at.covers.push(entry);
      settle();
      return () => {
        const i = at.covers.indexOf(entry);
        if (i >= 0) at.covers.splice(i, 1);
        settle();
      };
    },
  };
}

export const frontHeader = createFrontHeader();

export default frontHeader;
