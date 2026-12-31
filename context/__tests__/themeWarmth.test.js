// ThemeContext reaches AsyncStorage at IMPORT time (it restores the saved
// mode), so pulling the palette out of it drags the native module in with it.
// Mocked rather than worked around: the palette is what is under test, and
// where it happens to live is not this test's business.
jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'));

import { DARK_THEME, LIGHT_THEME_COLORS } from '../ThemeContext';

/**
 * The light page is warm by a BLUE DEFICIT — red and green level, blue below
 * them — and the size of that gap is the whole of the hue. Asserted as a
 * relationship, not as a hex: the exact colour is a taste call and will be
 * nudged again, but "warm, and only just" is the decision.
 */
const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const deficit = (hex) => {
  const [r, g, b] = rgb(hex);
  return Math.round((r + g) / 2) - b;
};

const RAMP = ['background', 'surface', 'surfaceElevated', 'surfaceHighlight'];

describe('the light page is paper, not a lightbox', () => {
  test('it is off-white — never the brightest thing the screen can make', () => {
    expect(LIGHT_THEME_COLORS.background).not.toBe('#FFFFFF');
    const [r] = rgb(LIGHT_THEME_COLORS.background);
    // Still unmistakably a light page, though.
    expect(r).toBeGreaterThan(235);
  });

  test('warm, and only just: blue sits below red and green', () => {
    const d = deficit(LIGHT_THEME_COLORS.background);
    expect(d).toBeGreaterThan(0);
    // Past about six it stops reading as paper and starts reading as a tint
    // somebody chose.
    expect(d).toBeLessThanOrEqual(6);
  });

  // Warmth that fades as the surfaces get deeper is a ramp that changes hue as
  // it descends, and the eye reads that as two different papers rather than one
  // with shadows on it.
  test('every rung carries the same warmth', () => {
    const deficits = RAMP.map((k) => deficit(LIGHT_THEME_COLORS[k]));
    const spread = Math.max(...deficits) - Math.min(...deficits);
    expect(spread).toBeLessThanOrEqual(3);
  });

  // The relationship the whole light theme is built on, and every depth()
  // shadow is tuned against: a surface is a step DOWN from what carries it.
  test('the ramp steps down from the page, rung by rung', () => {
    const lums = RAMP.map((k) => rgb(LIGHT_THEME_COLORS[k]).reduce((a, b) => a + b, 0));
    for (let i = 1; i < lums.length; i += 1) expect(lums[i]).toBeLessThan(lums[i - 1]);
  });

  // …and exactly one rung the other way. Without it there is no way to raise
  // a panel off a light page at all, only a shadow implying it was raised.
  test('surfaceRaised is the one rung ABOVE the page, and is still paper', () => {
    const lum = (k) => rgb(LIGHT_THEME_COLORS[k]).reduce((a, b) => a + b, 0);
    expect(lum('surfaceRaised')).toBeGreaterThan(lum('background'));
    // A step, not a leap: no brighter than the gap between the page and the
    // rung below it, or the panel stops being the same paper.
    expect(lum('surfaceRaised') - lum('background'))
      .toBeLessThanOrEqual(lum('background') - lum('surface'));
    // Never the brightest thing the screen can make, same as the page.
    expect(LIGHT_THEME_COLORS.surfaceRaised).not.toBe('#FFFFFF');
    // And it carries the ramp's warmth rather than going cold at the top.
    expect(Math.abs(deficit(LIGHT_THEME_COLORS.surfaceRaised)
      - deficit(LIGHT_THEME_COLORS.background))).toBeLessThanOrEqual(1);
  });
});

/**
 * The dark page got the same treatment on 2026-11-13, from the other end: its
 * surfaces were near-black and separated from the page by a hairline, which
 * is a wireframe — the outline is what you see and the surface is what you
 * infer. The fill took the weight, and took a little warmth with it.
 */
describe('the dark page carries surfaces, not outlines', () => {
  const C = DARK_THEME.colors;
  const grey = (hex) => rgb(hex).reduce((a, b) => a + b, 0) / 3;
  const alpha = (css) => Number(/rgba\([^)]*,\s*([\d.]+)\)/.exec(css)[1]);

  test('the PAGE stays pure black — everything is measured against it', () => {
    // Warming this would just make the whole app beige.
    expect(C.background).toBe('#000000');
  });

  test('every rung above it is warm, by the same blue deficit as the light page', () => {
    for (const key of ['surface', 'surfaceElevated', 'surfaceHighlight', 'surfaceRaised', 'inputBackground']) {
      const d = deficit(C[key]);
      expect(d).toBeGreaterThan(0);
      // Same ceiling as the light page: past this it is a tint somebody chose.
      expect(d).toBeLessThanOrEqual(6);
    }
  });

  test('the ramp climbs — each surface is paler than the one under it', () => {
    const ramp = ['background', 'surface', 'surfaceElevated', 'surfaceHighlight'];
    for (let i = 1; i < ramp.length; i += 1) {
      expect(grey(C[ramp[i]])).toBeGreaterThan(grey(C[ramp[i - 1]]));
    }
  });

  test('a surface is visible WITHOUT its hairline', () => {
    // The point of the change. The first step off the page used to be ten
    // grey levels with an 0.08 line drawn round it; the line was the panel.
    expect(grey(C.surface) - grey(C.background)).toBeGreaterThan(12);
    expect(alpha(C.border)).toBeLessThan(0.05);
    // Still ordered: `borderStrong` remains for the places that are a real
    // rule rather than a panel edge.
    expect(alpha(C.borderStrong)).toBeGreaterThan(alpha(C.border));
  });
});

describe('the dark page can be read at night', () => {
  const linear = (c) => (c / 255 <= 0.03928 ? c / 255 / 12.92 : ((c / 255 + 0.055) / 1.055) ** 2.4);
  const light = ([r, g, b]) => 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
  /** Contrast of white at `alpha` laid over `hex`. */
  const contrast = (alpha, hex) => {
    const under = rgb(hex);
    return (light(under.map((c) => 255 * alpha + c * (1 - alpha))) + 0.05) / (light(under) + 0.05);
  };
  const alphaOf = (key) => Number(/([\d.]+)\)$/.exec(DARK_THEME.colors[key])[1]);
  const GREYS = ['textSecondary', 'textTertiary', 'textMuted'];

  test.each(GREYS)('%s is a word on every dark surface: 4.5 to 1', (key) => {
    RAMP.forEach((s) => expect(contrast(alphaOf(key), DARK_THEME.colors[s])).toBeGreaterThanOrEqual(4.5));
  });

  test('and they are still three steps, each fainter than the last', () => {
    const steps = GREYS.map(alphaOf);
    expect(steps[0]).toBeGreaterThan(steps[1]);
    expect(steps[1]).toBeGreaterThan(steps[2]);
  });
});
