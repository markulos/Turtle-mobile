/**
 * halftoneWave — the dotted waveform that splits the share sheet's two halves.
 *
 * Mark, 2026-12-11, with a reference shot: "just have a soundwave in the
 * middle that is dividing the top half of the screen from the bottom … make
 * the wave have this style but try to animate it moving subtle in a seamless
 * cycle or how you recommend best to animate this style."
 *
 * ── How it is drawn, and why not the obvious way ────────────────────────
 *
 * The obvious way is a grid of dots whose radius follows the curve. At the
 * density that reference has, that is ~1,500 circles per screen width — and
 * twice that once it is tiled for the loop. Three thousand SVG nodes is not a
 * decoration, it is a frame budget.
 *
 * So the halftone is a PATTERN, not a thousand elements: one dot, tiled by
 * the renderer, used as the FILL of a single path. The fade — dense at the
 * curve, thinning away from it — is a gradient MASK over that one path.
 * Three nodes instead of three thousand, all of it native.
 *
 * ── How it moves ────────────────────────────────────────────────────────
 *
 * Not by redrawing the curve each frame: a new path per frame is a new path
 * string, parsed natively, sixty times a second, and the whole point of the
 * pattern fill was to stop paying that kind of cost.
 *
 * It DRIFTS. The path is built two tiles wide and translated left by exactly
 * one tile, on a linear repeat. Because the wave's period divides the tile
 * exactly (see `wavePath`), the far edge of tile two is identical to the near
 * edge of tile one — so the loop has no seam and no visible restart. One
 * transform on the UI thread; nothing is laid out, nothing re-renders.
 *
 * Pure (no react-native imports) so the geometry is tested without a
 * renderer, and so a screenshot harness can draw the exact same path.
 */

/** How many sine periods fit in one tile. Two reads as a waveform; one reads
 *  as a hill, and four starts to look like a texture rather than a sound. */
export const PERIODS_PER_TILE = 2;

/**
 * The wave, as an SVG path that is FILLED (down to the bottom edge).
 *
 * It is a sum of two sines rather than one: a single sine is a ribbon and
 * reads as decoration. A second at three times the rate and a third of the
 * height gives the uneven peaks a waveform has, and because three is a whole
 * multiple it keeps the SAME period — which is what the seamless loop rests
 * on.
 *
 * `tile` is the width of one repeat; the path is drawn `tiles` of them wide.
 * `amp` is the half-height of the swing, `mid` the line it swings about.
 */
export function wavePath({ tile, tiles = 2, amp, mid, height, step = 4 }) {
  const width = tile * tiles;
  const k = (2 * Math.PI * PERIODS_PER_TILE) / tile;
  const at = (x) => mid - (Math.sin(k * x) + Math.sin(3 * k * x) / 3) * (amp / 1.34);
  const points = [];
  for (let x = 0; x <= width; x += step) points.push(`${x.toFixed(1)} ${at(x).toFixed(2)}`);
  // Land exactly on the right edge whatever `step` leaves over, or the two
  // tiles stop being the same width and the loop jumps.
  points.push(`${width} ${at(width).toFixed(2)}`);
  return `M ${points.join(' L ')} L ${width} ${height} L 0 ${height} Z`;
}

/**
 * Where the curve sits at x — the same function `wavePath` plots.
 *
 * Exported for the tests, which is the whole reason the loop can be trusted:
 * "seamless" is the claim that f(0) and f(tile) are the same point, and that
 * is checkable rather than a thing to look at and hope.
 */
export function waveY({ tile, amp, mid }, x) {
  const k = (2 * Math.PI * PERIODS_PER_TILE) / tile;
  return mid - (Math.sin(k * x) + Math.sin(3 * k * x) / 3) * (amp / 1.34);
}

/**
 * How long one tile takes to pass.
 *
 * "Subtle" is a speed, not an opacity. Fast enough that it is clearly alive
 * if you watch it, slow enough that it never pulls the eye off the two words
 * either side of it — roughly one dot-spacing of travel per frame is the
 * ceiling before it reads as scrolling rather than breathing.
 */
export const DRIFT_MS = 14000;

export default { wavePath, waveY, PERIODS_PER_TILE, DRIFT_MS };
