import { wavePath, waveY, PERIODS_PER_TILE, DRIFT_MS } from '../halftoneWave';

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
    // A single sine's peaks are all the same height; the brief was a
    // soundwave. Sampling a whole tile should find more than one peak value.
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

describe('wavePath', () => {
  const d = wavePath({ ...GEO, tiles: 2, height: 120 });

  it('is a closed, filled shape — a stroke would not take a pattern', () => {
    expect(d.startsWith('M ')).toBe(true);
    expect(d.endsWith('Z')).toBe(true);
    expect(d).toContain(`L ${GEO.tile * 2} 120`);
  });

  it('LANDS EXACTLY on the far edge whatever the step leaves over', () => {
    // Two tiles only agree on their width if the last point is the width. An
    // odd step used to stop short, and the loop jumped by the remainder.
    for (const step of [3, 4, 7, 11]) {
      const path = wavePath({ ...GEO, tiles: 2, height: 120, step });
      expect(path).toContain(`L ${GEO.tile * 2} `);
    }
  });

  it('draws two tiles, so there is always one off-screen to slide in', () => {
    const one = wavePath({ ...GEO, tiles: 1, height: 120 });
    expect(d.length).toBeGreaterThan(one.length);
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
