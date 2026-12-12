/**
 * useLinkPreview — the unfurled description of one URL, fetched once.
 *
 * Two endpoints, in this order, because they cost very different things:
 *
 *   1. `GET /api/share/link-preview?url=` — reads the pond's `link_previews`
 *      cache and NEVER fetches the remote page. Instant, and the right answer
 *      for a link that was shared into Turtle before.
 *   2. `POST /api/share/preview` — unfurls the page for real (up to ~8s, with
 *      a thumbnail generated server-side). Only reached when step 1 has
 *      nothing, which for a link someone just typed is the usual case. Its
 *      result lands in the same cache, so the SECOND reader of the thread —
 *      including the web app — gets step 1.
 *
 * De-duplicated across the whole app by a module-level cache keyed on URL plus
 * an in-flight promise map. A FlatList recycles rows aggressively, so without
 * that a scroll up and back down would re-ask the pond for every bubble.
 *
 * A FAILURE is remembered only briefly (NEGATIVE_TTL_MS) — a link that could
 * not be unfurled while the phone was off the tailnet has to be retried, which
 * is the "nothing is fetched only once" rule.
 */
import { useEffect, useState } from 'react';
import { useServer } from '../context/ServerContext';
import { isFreshEntry, previewFromFlat, previewFromRow } from './messageLinks';

const cache = new Map();
const inFlight = new Map();

/** Drop everything remembered. For tests — nothing in the app calls this. */
export function __resetLinkPreviewCache() {
  cache.clear();
  inFlight.clear();
}

/** The cheap read, then the expensive unfurl. Never throws. */
async function fetchPreview(api, url) {
  try {
    const res = await api.get(`/share/link-preview?url=${encodeURIComponent(url)}`);
    const cached = previewFromRow(url, res?.preview);
    if (cached) return cached;
  } catch {
    // Unreachable pond, or an older pond without the route. The POST below is
    // the same question asked a more expensive way, so it is still worth a go.
  }
  try {
    const res = await api.post('/share/preview', { url });
    return previewFromFlat(url, res?.preview);
  } catch {
    return null;
  }
}

/**
 * The preview for `url`, or null while it is unknown / not unfurlable.
 * Pass null to ask for nothing (a message with no link).
 */
export function useLinkPreviewState(url) {
  const { api } = useServer();
  // Seeded from the cache so a bubble scrolled back into view draws its card
  // on the FIRST frame instead of flashing without one.
  const [preview, setPreview] = useState(() => (url ? cache.get(url)?.preview ?? null : null));
  /**
   * ── "NOT YET" IS NOT "NO" ────────────────────────────────────────────
   *
   * `preview` is null both while the unfurl is in flight and when the page
   * turned out to have nothing to unfurl, and for a long time nothing
   * needed to tell those apart — a chat bubble with no card looks the same
   * either way.
   *
   * A PLACEHOLDER does need to. One that cannot see the difference either
   * never appears (and the card pops in) or never leaves (and a dead link
   * shimmers for ever). So the state is tracked beside the value.
   *
   * A fresh cache hit is NOT pending: it is already the answer, and a
   * skeleton for a value you are about to paint on the same frame is a
   * flash of loading that never loaded anything.
   */
  const [pending, setPending] = useState(
    () => !!url && !isFreshEntry(cache.get(url), Date.now()),
  );

  useEffect(() => {
    if (!url) { setPreview(null); setPending(false); return undefined; }
    const hit = cache.get(url);
    if (isFreshEntry(hit, Date.now())) {
      setPreview(hit.preview);
      setPending(false);
      return undefined;
    }
    let cancelled = false;
    setPending(true);
    let inflight = inFlight.get(url);
    if (!inflight) {
      inflight = fetchPreview(api, url).then((result) => {
        cache.set(url, { preview: result, at: Date.now() });
        inFlight.delete(url);
        return result;
      });
      inFlight.set(url, inflight);
    }
    inflight.then((result) => {
      if (cancelled) return;
      setPreview(result);
      // Settled either way — a link that cannot be unfurled has finished
      // being unknown, which is the whole point of this flag.
      setPending(false);
    });
    return () => { cancelled = true; };
  }, [api, url]);

  return { preview, pending };
}

/**
 * The preview alone, for the callers that only ever wanted the value —
 * every chat bubble in the app. One implementation, two shapes, so the
 * cache and the de-duplication cannot drift between them.
 */
export default function useLinkPreview(url) {
  return useLinkPreviewState(url).preview;
}
