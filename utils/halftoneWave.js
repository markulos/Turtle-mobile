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

/** How many base periods fit in one tile. The loop rests on this being a
 *  WHOLE number — see the test that samples f(x) against f(x + tile). */
export const PERIODS_PER_TILE = 2;

/**
 * ── THE CURVE ──────────────────────────────────────────────────────────
 *
 * Mark, 2026-12-11: "match the style exactly the same with different points".
 *
 * The first version was one sine plus its third harmonic — periodic, but
 * every crest the same height, which reads as a ribbon. A waveform's crests
 * are not the same height; that unevenness IS the thing being drawn.
 *
 * So: four partials, each at a WHOLE multiple of the base rate, with
 * amplitudes that fall off and phases that do not line up. Whole multiples
 * because that is what keeps the period exactly one tile — the one property
 * the seamless loop depends on. The phases are what stop the partials all
 * peaking together and giving back a single tall sine.
 *
 * Normalised by the sum of the amplitudes, so `amp` means what it says
 * whatever the partials are changed to.
 */
const PARTIALS = [
  { mult: 1, amp: 1.00, phase: 0 },
  { mult: 2, amp: 0.62, phase: 1.1 },
  { mult: 3, amp: 0.40, phase: 2.3 },
  { mult: 5, amp: 0.22, phase: 0.7 },
];
const PARTIAL_SUM = PARTIALS.reduce((t, p) => t + p.amp, 0);

/** Where the curve sits at x. Exported for the tests, which is what makes
 *  "seamless" a checkable claim rather than something to squint at. */
export function waveY({ tile, amp, mid }, x) {
  const k = (2 * Math.PI * PERIODS_PER_TILE) / tile;
  let v = 0;
  for (const p of PARTIALS) v += p.amp * Math.sin(p.mult * k * x + p.phase);
  return mid - (v / PARTIAL_SUM) * amp;
}

/**
 * ── THE BANDS ──────────────────────────────────────────────────────────
 *
 * "make it look grainy/dithered".
 *
 * A halftone is dots that change SIZE. The first version changed their
 * opacity instead — which fades, but fading is not dithering: every dot
 * stays the same dot and the whole thing reads as a photograph behind
 * tracing paper rather than as print.
 *
 * So the fill is cut into bands that follow the curve, each one filled with
 * its own dot size: fat dots against the curve, down to specks at the far
 * edge. Six steps is enough that the ramp reads as continuous and few enough
 * that it is six paths rather than two thousand circles.
 *
 * `depth` is how far below the curve the band ENDS, as a fraction of the
 * FALLOFF — the distance over which the dots run out. A fraction of the
 * drawing's height would be wrong: the curve already swings through most of
 * the box, so the deepest band would land past the bottom edge and the
 * halftone would end on a straight cut, which is the one thing a halftone
 * must not do. Against the falloff it ends where it is told to, and the
 * caller sizes that to leave air before the edge.
 */
export const BANDS = [
  { depth: 0.10, r: 2.15 },
  { depth: 0.20, r: 1.75 },
  { depth: 0.32, r: 1.35 },
  { depth: 0.46, r: 0.95 },
  { depth: 0.62, r: 0.62 },
  { depth: 0.82, r: 0.38 },
];

/**
 * One band, as a closed path: the curve offset by `from`, across and back
 * along the curve offset by `to`.
 *
 * Following the curve on BOTH edges is the point — a band with a straight
 * bottom would put fat dots under a trough and specks under a crest, and the
 * ramp would read as a horizontal gradient laid over a wave instead of as
 * the wave's own shading.
 */
export function bandPath({ tile, tiles = 2, amp, mid, from, to, step = 4 }) {
  const width = tile * tiles;
  const top = [];
  const bottom = [];
  for (let x = 0; x <= width; x += step) {
    const y = waveY({ tile, amp, mid }, x);
    top.push(`${x.toFixed(1)} ${(y + from).toFixed(2)}`);
    bottom.push(`${x.toFixed(1)} ${(y + to).toFixed(2)}`);
  }
  // Land exactly on the far edge whatever `step` leaves over, or the two
  // tiles stop being the same width and the loop jumps.
  const endY = waveY({ tile, amp, mid }, width);
  top.push(`${width} ${(endY + from).toFixed(2)}`);
  bottom.push(`${width} ${(endY + to).toFixed(2)}`);
  bottom.reverse();
  return `M ${top.join(' L ')} L ${bottom.join(' L ')} Z`;
}

/** Every band, outermost first so the fat dots paint last and sit on top. */
export function wavePath({ tile, tiles = 2, amp, mid, falloff, step = 4 }) {
  return BANDS.map((band, i) => ({
    r: band.r,
    d: bandPath({
      tile,
      tiles,
      amp,
      mid,
      from: i === 0 ? 0 : falloff * BANDS[i - 1].depth,
      to: falloff * band.depth,
      step,
    }),
  })).reverse();
}

/**
 * How long one tile takes to pass.
 *
 * "Subtle" is a speed, not an opacity. Fast enough to be clearly alive if you
 * watch it, slow enough that it never pulls the eye off the two words either
 * side — roughly one dot-pitch of travel per frame is the ceiling before it
 * reads as scrolling rather than breathing.
 */
export const DRIFT_MS = 14000;

export default { wavePath, bandPath, waveY, BANDS, PERIODS_PER_TILE, DRIFT_MS };
