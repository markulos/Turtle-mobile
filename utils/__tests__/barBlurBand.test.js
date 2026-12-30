import { BLUR_MARGIN, blurBandOf } from '../barBlurBand';

/**
 * Mark, 2026-12-30: "Fix the bar". On the test phone, flinging All Photos
 * lost 4 to 7% of UI frames with the bar over the grid, music playing or
 * PAUSED, and 1 to 2% with the ball out. The bar's blur covered the window.
 */
// An iPhone 13: the bar's glass is from 587 to 725 of 844.
const bar = { open: 0, travel: 587, footer: 129, foot: 10, winH: 844 };

describe('blurBandOf', () => {
  test('a bar is blurred as a bar: it covers the glass and its margin', () => {
    const { top, height } = blurBandOf(bar);
    expect(top).toBe(587 - BLUR_MARGIN);
    expect(top + height).toBe(725 + BLUR_MARGIN);
    // The point of it: a quarter of the window, not all of it.
    expect(height).toBeLessThan(844 / 4);
  });

  test('from the first moment it opens, the whole window, and it stays that size', () => {
    [0.0001, 0.2, 0.5, 1].forEach((open) => {
      expect(blurBandOf({ ...bar, open })).toEqual({ top: 0, height: 844 });
    });
  });

  test('before the card has been measured nothing is left unblurred', () => {
    expect(blurBandOf({ ...bar, travel: 0 })).toEqual({ top: 0, height: 844 });
    expect(blurBandOf({ ...bar, travel: NaN })).toEqual({ top: 0, height: 844 });
  });

  test('it never leaves the window, whatever the numbers', () => {
    const low = blurBandOf({ ...bar, footer: 0 });
    expect(low.top + low.height).toBeLessThanOrEqual(844);
    const high = blurBandOf({ ...bar, travel: 10 });
    expect(high.top).toBe(0);
  });
});
