import { railMetrics, letterAt, RAIL_WIDTH } from '../BoardLetterRail';

/**
 * ── WHICH LETTER YOUR THUMB IS ON ──────────────────────────────────────
 *
 * The rail's one job, and the one thing in it that can be quietly wrong: a
 * rounding error here does not crash or look broken, it just lands you a
 * letter or two off every time, which is the sort of thing that gets filed
 * as "the index feels inaccurate" six months later.
 *
 * The geometry is pure and exported for exactly this reason — the component
 * itself is a column of Text and a pan, and neither of those is worth a
 * renderer to assert.
 */
const N = 27; // A–Z and #

describe('railMetrics', () => {
  it('fills a tall rail at the comfortable size, and centres the block', () => {
    const { letterH, padTop } = railMetrics(700, N);
    expect(letterH).toBe(16);                       // the cap
    expect(padTop).toBeCloseTo((700 - 16 * N) / 2); // the slack, split
  });

  /**
   * The case a fixed letter height gets wrong: on a short screen the rail
   * would simply run off the bottom, and the last letters of the alphabet
   * would be the ones you could not press.
   */
  it('tightens the letters rather than overflowing a short rail', () => {
    const { letterH, padTop } = railMetrics(320, N);
    expect(letterH * N).toBeLessThanOrEqual(320);
    expect(padTop).toBeGreaterThanOrEqual(0);
  });

  it('never shrinks them below legibility, even with nowhere to put them', () => {
    expect(railMetrics(100, N).letterH).toBe(10);
    expect(railMetrics(0, N).letterH).toBe(10);
  });

  it('survives a rail that has not laid out, or no letters at all', () => {
    expect(() => railMetrics(0, 0)).not.toThrow();
    expect(railMetrics(-5, N).padTop).toBe(0);
  });
});

describe('letterAt', () => {
  const metrics = railMetrics(700, N);
  const at = (y) => letterAt(y, metrics, N);

  it('lands on the letter the finger is over', () => {
    const { letterH, padTop } = metrics;
    expect(at(padTop + 1)).toBe(0);                         // A
    expect(at(padTop + letterH * 12 + letterH / 2)).toBe(12); // M
    expect(at(padTop + letterH * 26 + 1)).toBe(26);         // #
  });

  it('is a half-open range per letter, so no y falls between two', () => {
    const { letterH, padTop } = metrics;
    expect(at(padTop + letterH - 0.01)).toBe(0);
    expect(at(padTop + letterH)).toBe(1);
  });

  /**
   * Clamped rather than rejected. A finger that slides off the end of the
   * rail is still asking for the first or last letter — stopping at the last
   * one it was precisely over would make the ends of the alphabet the
   * hardest part of it to reach, which is the opposite of the point.
   */
  it('clamps a finger that slides off either end', () => {
    expect(at(-400)).toBe(0);
    expect(at(99999)).toBe(N - 1);
  });

  it('never returns an index that is not in the list', () => {
    for (let y = -50; y < 800; y += 7) {
      const i = at(y);
      expect(i).toBeGreaterThanOrEqual(0);
      expect(i).toBeLessThan(N);
      expect(Number.isInteger(i)).toBe(true);
    }
  });

  it('answers 0 for an empty alphabet instead of -1', () => {
    expect(letterAt(10, railMetrics(700, 0), 0)).toBe(0);
  });
});

describe('the rail width', () => {
  /**
   * Shared with the screen, which reserves exactly this much padding beside
   * the list. Two copies of the number is a board name running under the
   * alphabet the first time either one is tuned.
   */
  it('is exported for the list beside it to reserve', () => {
    expect(RAIL_WIDTH).toBeGreaterThan(0);
  });
});
