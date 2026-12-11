import { BANDS, bandPath, wavePath, waveY, PERIODS_PER_TILE, DRIFT_MS } from '../halftoneWave';

/**
 * ── THE LOOP IS SEAMLESS, AND THAT IS CHECKABLE ────────────────────────
 *
 * Mark, 2026-12-11: "try to animate it moving subtle in a seamless cycle."
 *
 * The animation is one transform: the path is drawn two tiles wide and slid
 * left by exactly one tile, forever. That only has no seam if the curve at
 * x and at x + tile are the SAME POINT — which is a claim about the wave
 * function, not about the animation, and so is a thing to assert rather than
 * to squint at.
 */
const GEO = { tile: 360, amp: 30, mid: 60 };

describe('the wave repeats exactly', () => {
  it('is identical one tile along, everywhere', () => {
    for (let x = 0; x <= GEO.tile; x += 7) {
      expect(waveY(GEO, x + GEO.tile)).toBeCloseTo(waveY(GEO, x), 9);
    }
  });

  it('…which is only true because the period divides the tile', () => {
    expect(Number.isInteger(PERIODS_PER_TILE)).toBe(true);
    expect(PERIODS_PER_TILE).toBeGreaterThan(0);
  });

  it('has the uneven crests of a waveform, not one sine', () => {
    // Mark, 2026-12-11: "match the style exactly the same with different
    // points". A single sine's crests are all the same height, which reads
    // as a ribbon; the unevenness IS the thing being drawn.
    const ys = [];
    for (let x = 0; x < GEO.tile; x += 1) ys.push(waveY(GEO, x));
    const peaks = ys.filter((y, i) => i > 0 && i < ys.length - 1 && y < ys[i - 1] && y < ys[i + 1]);
    expect(peaks.length).toBeGreaterThan(1);
    expect(new Set(peaks.map((y) => y.toFixed(2))).size).toBeGreaterThan(1);
  });

  it('stays inside the band it was given', () => {
    for (let x = 0; x <= GEO.tile; x += 3) {
      const y = waveY(GEO, x);
      expect(y).toBeGreaterThanOrEqual(GEO.mid - GEO.amp - 0.01);
      expect(y).toBeLessThanOrEqual(GEO.mid + GEO.amp + 0.01);
    }
  });
});

describe('wavePath — the halftone ramp', () => {
  const bands = wavePath({ ...GEO, tiles: 2, falloff: 60 });

  it('is a BAND PER DOT SIZE, which is what makes it a halftone', () => {
    // Mark, 2026-12-11: "make it look grainy/dithered". Dots that change
    // SIZE are dithering; dots that change opacity are a fade.
    expect(bands).toHaveLength(BANDS.length);
    const radii = bands.map((b) => b.r);
    expect(new Set(radii).size).toBe(radii.length);
  });

  it('paints outermost first, so the fat dots end up on top', () => {
    const radii = bands.map((b) => b.r);
    expect(radii).toEqual([...radii].sort((a, b) => a - b));
  });

  it('every band is a closed shape — a stroke would not take a pattern', () => {
    for (const b of bands) {
      expect(b.d.startsWith('M ')).toBe(true);
      expect(b.d.endsWith('Z')).toBe(true);
    }
  });

  it('BOTH edges of a band follow the curve', () => {
    // A straight-bottomed band would put fat dots under a trough and specks
    // under a crest — a horizontal gradient laid over a wave, rather than
    // the wave's own shading.
    const d = bandPath({ ...GEO, tiles: 1, from: 0, to: 20 });
    const ys = [...d.matchAll(/ (\d+\.\d+)/g)].map((m) => Number(m[1]));
    expect(new Set(ys).size).toBeGreaterThan(10);
  });

  it('LANDS EXACTLY on the far edge whatever the step leaves over', () => {
    for (const step of [3, 4, 7, 11]) {
      const one = wavePath({ ...GEO, tiles: 2, falloff: 60, step })[0];
      expect(one.d).toContain(`${GEO.tile * 2} `);
    }
  });

  it('runs out over the FALLOFF, not over the whole box', () => {
    // A halftone that reaches the bottom edge ends on a straight cut, which
    // is the one thing it must not do.
    const shallow = wavePath({ ...GEO, tiles: 1, falloff: 20 });
    const deep = wavePath({ ...GEO, tiles: 1, falloff: 90 });
    // The Y of every `x y` pair — taking every NUMBER instead picks up the
    // x coordinates, and the tile width swamps them all. `set[0]` is the
    // OUTERMOST band (painted first), so it reaches furthest down.
    const lowest = (set) => Math.max(
      ...[...set[0].d.matchAll(/(-?[\d.]+) (-?[\d.]+)/g)].map((m) => Number(m[2])),
    );
    expect(lowest(deep)).toBeGreaterThan(lowest(shallow));
  });
});

describe('the drift', () => {
  /** Subtle is a speed. Faster than this reads as scrolling, not breathing. */
  it('takes long enough that it never pulls the eye', () => {
    expect(DRIFT_MS).toBeGreaterThanOrEqual(8000);
    const pxPerFrame = GEO.tile / (DRIFT_MS / 1000) / 60;
    expect(pxPerFrame).toBeLessThan(6);   // under one dot-pitch a frame
  });
});
