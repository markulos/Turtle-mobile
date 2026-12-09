/**
 * mediaDisplay — the one place that spells the address of a photo's 1600 px copy.
 *
 * WHY THE `.jpg`. The pond serves that copy at `/api/media/display/<id>`.
 * Cloudflare's edge never caches an address with no file extension
 * (`cf-cache-status: DYNAMIC` every time); the same address ending in `.jpg` is
 * cached (20-85 ms on a repeat). The pond ignores a trailing extension, so
 * `<id>.jpg` returns the identical bytes on every server version in use.
 *
 * WHY EVERY CALLER GOES THROUGH HERE. The photo viewer's HD manager prefetches
 * this address into expo-image's disk cache, and the viewer page then asks for
 * it. expo-image caches by URL, so the two strings must be byte-identical or the
 * prefetch is wasted. One builder keeps them identical. A test scans the source
 * and fails if anything else spells the route out by hand.
 *
 * Dependency-free on purpose (no react-native imports).
 */

/** The 1600 px copy of a photo, server-relative. */
export function displayPath(id) {
  return `/api/media/display/${encodeURIComponent(String(id))}.jpg`;
}
