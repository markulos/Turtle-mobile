/**
 * useImportedEvents: the events of the calendars brought in from elsewhere,
 * as rows the Tasks calendar can draw (utils/importedEvents says what a row
 * is and why it is kept out of the task list).
 *
 * Read from the pond, not from the phone: the pond holds what every source
 * sent (this phone's calendars today; a subscription link and a Google or
 * Microsoft account later), so one read shows them all, on every device.
 *
 * Nothing is fetched only once (AGENTS.md): it re-reads when the pond is
 * reached or reached again, when the app comes back to the front, when the
 * pond says a calendar changed, and when the day rolls over. The last answer
 * is kept on disk per sign-in, so the calendar is not blank while offline.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { getApiAuthToken } from '../../../context/ServerContext';
import { useSyncSignals } from '../../../context/DownloadsContext';
import { importWindow, importedToItems } from '../../../utils/importedEvents';

/** Reads closer together than this are folded into one. */
export const MIN_GAP_MS = 4000;

// Scoped to the sign-in, like the task cache: another person on this phone,
// or nobody after signing out, never reads the last one's calendar.
const cacheKey = () => {
  const token = getApiAuthToken() || 'anon';
  let h = 0;
  for (let i = 0; i < token.length; i++) h = (h * 31 + token.charCodeAt(i)) | 0;
  return `turtle.importedEvents.${h >>> 0}`;
};

const EMPTY = { events: [], sources: [] };

export default function useImportedEvents(api, isConnected) {
  const { calendarsVersion = 0 } = useSyncSignals() || {};
  const [answer, setAnswer] = useState(EMPTY);
  const lastAt = useRef(0);
  const inFlight = useRef(false);
  const again = useRef(false);
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);

  // What was last read, while the first answer is on its way (or cannot come).
  useEffect(() => {
    let cancelled = false;
    AsyncStorage.getItem(cacheKey()).then((raw) => {
      if (cancelled || !raw) return;
      try {
        const kept = JSON.parse(raw);
        if (kept && Array.isArray(kept.events) && Array.isArray(kept.sources)) {
          // Only until a live answer lands: never over one.
          setAnswer((now) => (now === EMPTY ? { events: kept.events, sources: kept.sources } : now));
        }
      } catch (_e) { /* a damaged cache is no cache */ }
    }).catch(() => {});
    return () => { cancelled = true; };
  }, [api]);

  const load = useCallback(async ({ force = false } = {}) => {
    if (!isConnected || !api) return;
    if (inFlight.current) { again.current = true; return; }
    if (!force && Date.now() - lastAt.current < MIN_GAP_MS) return;
    inFlight.current = true;
    lastAt.current = Date.now();
    try {
      const { start, end } = importWindow();
      const res = await api.get(`/calendars/events?start=${start}&end=${end}`);
      if (!alive.current || !res || res.success === false) return;
      const next = { events: Array.isArray(res.events) ? res.events : [], sources: Array.isArray(res.sources) ? res.sources : [] };
      setAnswer(next);
      AsyncStorage.setItem(cacheKey(), JSON.stringify(next)).catch(() => {});
    } catch (_e) {
      // A pond from before this existed answers 404, and an unreachable one
      // throws: either way the calendar keeps what it had.
    } finally {
      inFlight.current = false;
      if (again.current && alive.current) { again.current = false; load({ force: true }); }
    }
  }, [api, isConnected]);

  // Reached, or reached again.
  useEffect(() => { load({ force: true }); }, [load]);

  // The pond says a calendar changed.
  useEffect(() => {
    if (calendarsVersion === 0) return;
    load({ force: true });
  }, [calendarsVersion, load]);

  // Back at the front: the socket slept, and the day may have rolled over.
  const loadRef = useRef(load);
  loadRef.current = load;
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => { if (s === 'active') loadRef.current(); });
    return () => sub?.remove?.();
  }, []);

  const items = useMemo(() => importedToItems(answer.events, answer.sources), [answer]);
  return { items, sources: answer.sources, refresh: load };
}
