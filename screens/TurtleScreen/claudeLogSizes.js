/**
 * ── HOW MUCH OF THE CLAUDE LOG MOVES AT ONCE ────────────────────────────
 *
 * Two numbers, in one place, because they are a CONTRACT between the console
 * (which mounts lines) and the session hook (which fetches them). They used
 * to be two 80s in two files, each with a comment asking the next person to
 * keep them in step — and a test to catch it when they did not.
 *
 * Neither lives in the component or the hook, so the hook does not have to
 * import a React component — and reanimated, and the icon font — to know how
 * big a page is.
 *
 * Mark, 2026-12-02: "let the realtime claude log load in tiny lazy loading
 * snippets so that it is even lighter on loading."
 */

/**
 * THE FIRST PAINT: what the console mounts on open, and what a catch-up asks
 * the pond for.
 *
 * A SCREENFUL, with headroom — not five of them. 80 was never measured
 * against anything: at the log's line heights it is ~1400pt of transcript,
 * more than three times the tallest the panel can ever be, so two thirds of
 * what was mounted and re-laid-out on every keyboard open could not be seen
 * on any phone. 36 covers the fully expanded panel on the largest device.
 *
 * It cannot go below what one screen shows, or the panel opens looking
 * truncated with blank space under the last line.
 */
export const LOG_CHUNK = 36;

/**
 * THE SNIPPET: what one widening reveals, and what one fetch brings back.
 *
 * Deliberately smaller than the first paint. Reading back is a scroll, and a
 * scroll wants to feel continuous — twenty lines arrive in a fraction of the
 * time eighty did and land while the finger is still moving, where a big page
 * arrives as a jolt. One fetch is exactly one widening, so neither side ever
 * holds half a page.
 */
export const LOG_STEP = 20;
