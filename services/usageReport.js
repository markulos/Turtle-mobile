/**
 * Tells the pond which parts of the app were opened, and for how long. A name
 * from a short list ("Notes"), never what was in it. The browser has the same
 * (web-app/src/services/usageReport.ts), and the pond adds them together.
 *
 * It must not be felt. Time is worked out from two clock readings when you go
 * from one place to another, so nothing ticks; nothing here is React state, so
 * nothing re-renders; and one small request goes out every five minutes, or as
 * the app is put away. What you DO is never sent: the pond counts the writes
 * it receives anyway. Somebody who switched counting off is not counted by the
 * pond, whatever arrives.
 */
import { useEffect } from 'react';

export const EVERY_MS = 5 * 60 * 1000;
/** Longer than this without a report is a phone that slept, not a person looking. */
const LONGEST_MS = EVERY_MS + 60 * 1000;

export function createUsageReport({ now = Date.now } = {}) {
  let counts = new Map();
  let tab = null;
  let pages = [];       // open over a tab: { name, tab, id }
  let from = null;      // null while the app is away
  let send = null;
  let stopped = false;

  const row = (name) => {
    if (!counts.has(name)) counts.set(name, { opens: 0, seconds: 0 });
    return counts.get(name);
  };
  const current = () => {
    for (let i = pages.length - 1; i >= 0; i -= 1) if (pages[i].tab === tab) return pages[i].name;
    return tab;
  };
  /** Gives the time since the last look to the place that was in front. */
  const settle = () => {
    const at = now();
    const name = current();
    if (from !== null && name) row(name).seconds += Math.min(Math.max(0, at - from), LONGEST_MS) / 1000;
    if (from !== null) from = at;
  };

  const flush = async () => {
    settle();
    const last = current();
    if (stopped || !send || !last || !counts.size) return;
    const sent = counts;
    counts = new Map();
    try {
      const known = await send({
        platform: 'phone',
        last,
        screens: [...sent].map(([name, r]) => ({ name, opens: r.opens, seconds: Math.round(r.seconds) })),
      });
      if (known === false) stopped = true; // a pond too old to be told
    } catch {
      // Offline: these numbers go with the next report, unless it never comes.
      for (const [name, r] of sent) { const kept = row(name); kept.opens += r.opens; kept.seconds += r.seconds; }
    }
  };

  return {
    flush,
    /** The dock moved to a tab. */
    tab(name) {
      if (!name || name === tab) return;
      settle();
      tab = name;
      row(current()).opens += 1;
    },
    /** A page opened over a tab, in front or not. Returns how to say it closed. */
    page(name, over = tab) {
      settle();
      const entry = { name, tab: over };
      pages.push(entry);
      if (over === tab) row(name).opens += 1;
      return () => { settle(); pages = pages.filter((p) => p !== entry); };
    },
    here() { if (from === null) from = now(); },
    away() { const sent = flush(); from = null; return sent; },
    connect(fn) { send = fn; stopped = false; },
  };
}

export const usageReport = createUsageReport();

/**
 * Names the page while it is open: `useUsagePage(open ? 'messages' : null, 'Profile')`.
 * The dock tab it belongs to is said outright, because a tab's screen can mount
 * a moment before the dock has said it moved.
 */
export function useUsagePage(name, tab) {
  useEffect(() => (name ? usageReport.page(name, tab) : undefined), [name, tab]);
}
