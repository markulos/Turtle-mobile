/**
 * The depth token, and the two promises it makes: it is LIGHT-ONLY, and it is
 * SUBTLE. Both are easy to break by hand later — "just bump the opacity" is
 * how a soft falloff becomes a drawn edge, and dropping the mode check is how
 * dark mode gains 124 invisible shadow layers.
 */
import { StyleSheet } from 'react-native';
import { cardEdge, depth, DEPTH, LEVELS, insetRule, ridgeRule, RULE_W } from '../surfaceDepth';

const light = { mode: 'light' };
const dark = { mode: 'dark' };

describe('depth', () => {
  test('gives a light surface its shadow', () => {
    const d = depth(light, 'card');
    expect(d.shadowOpacity).toBe(0.06);
    expect(d.shadowRadius).toBe(8);
    expect(d.elevation).toBe(2);
  });

  test('gives a DARK surface nothing at all', () => {
    // A black shadow behind a near-black card on a black page is invisible; all
    // it costs is a layer per element, and Android's elevation draws a halo.
    // Spread unconditionally, this has to be an empty object.
    for (const level of LEVELS) expect(depth(dark, level)).toEqual({});
  });

  test('survives a missing theme rather than throwing into a stylesheet', () => {
    expect(depth(undefined)).toEqual({});
    expect(depth(null, 'card')).toEqual({});
  });

  test('defaults to the card level, and ignores a level nobody defined', () => {
    expect(depth(light)).toEqual(DEPTH.card);
    expect(depth(light, 'nonsense')).toEqual(DEPTH.card);
  });
});

describe('the values stay subtle', () => {
  test('no level is darker than a tenth of black, bar the sheet overlay', () => {
    for (const level of LEVELS) {
      expect(DEPTH[level].shadowOpacity).toBeLessThanOrEqual(0.12);
    }
    // A control should be barely there — it is pressable, not raised.
    expect(DEPTH.control.shadowOpacity).toBeLessThanOrEqual(0.05);
  });

  test('every shadow is a GRADIENT: spread much wider than it is offset', () => {
    // This is what makes it read as a soft falloff instead of a drawn edge. A
    // radius at or under the offset is a hard line under the element.
    for (const level of LEVELS) {
      const { shadowRadius, shadowOffset } = DEPTH[level];
      expect(shadowRadius).toBeGreaterThan(Math.abs(shadowOffset.height) * 1.5);
    }
  });

  test('the levels climb in the order they are named', () => {
    const order = ['control', 'card', 'raised', 'overlay'];
    expect(LEVELS).toEqual(order);
    for (let i = 1; i < order.length; i += 1) {
      expect(DEPTH[order[i]].shadowRadius).toBeGreaterThan(DEPTH[order[i - 1]].shadowRadius);
      expect(DEPTH[order[i]].elevation).toBeGreaterThan(DEPTH[order[i - 1]].elevation);
    }
  });

  test('the shadow is a blue-black, not a neutral one', () => {
    // A neutral black greys the pixels under it on a white page and reads as
    // dirt; a touch of blue reads as light.
    for (const level of LEVELS) {
      const c = DEPTH[level].shadowColor;
      const [r, g, b] = [c.slice(1, 3), c.slice(3, 5), c.slice(5, 7)].map((h) => parseInt(h, 16));
      expect(b).toBeGreaterThan(r);
      expect(b).toBeLessThan(0x40); // still a shadow, not a blue glow
    }
  });
});

/**
 * A separator that reads as a GROOVE rather than a drawn line: a shadow
 * hairline with a highlight directly beneath it. One hairline can only ever be
 * a line someone drew ON the page; two are a line cut INTO it.
 */
describe('insetRule', () => {
  const light = { mode: 'light', colors: { border: 'rgba(0,0,0,0.1)' } };
  const dark = { mode: 'dark', colors: { border: 'rgba(255,255,255,0.1)' } };

  test('light gets TWO lines — the pair is the whole effect', () => {
    const r = insetRule(light);
    expect(r.borderTopWidth).toBeGreaterThan(0);
    expect(r.borderBottomWidth).toBeGreaterThan(0);
  });

  test('a shadow above and a highlight below, in that order', () => {
    const r = insetRule(light);
    // Upside down it is a ridge, not a groove — the order carries the meaning.
    expect(r.borderTopColor).toMatch(/^rgba\(0, 0, 0/);
    expect(r.borderBottomColor).toMatch(/^rgba\(255, 255, 255/);
  });

  // Same reason `depth()` returns nothing in dark mode: a white highlight on a
  // black page is not a groove, it is a white line.
  test('dark gets the plain hairline it always had', () => {
    const r = insetRule(dark);
    expect(r.borderTopWidth).toBeUndefined();
    expect(r.borderBottomColor).toBe(dark.colors.border);
  });

  // It must NOT set a height. The two borders already give a childless View
  // exactly the right one — and a `height: 0` in here is a footgun: spread onto
  // a header CONTAINER by mistake it collapses the header to nothing, which is
  // a bug that ships looking like a missing header rather than a bad style.
  test('it sets no height — the borders give a bare View the right one', () => {
    expect(insetRule(light).height).toBeUndefined();
    expect(insetRule(dark).height).toBeUndefined();
  });

  test('a missing theme degrades to the plain line rather than throwing', () => {
    expect(() => insetRule(undefined)).not.toThrow();
  });

  /**
   * THE GROOVE DOES NOT TAKE THE ACCENT, and this is what keeps it that way.
   *
   * ThemeContext washes `colors.border` with the chosen accent so every outline
   * in the app carries it. That is right for an outline and wrong for this one
   * line: on the off-white page the wash is a tint, but on pure black an accent
   * at 0.22 is a warm brown hairline under the header — a coloured border,
   * which is the one thing the wash is documented not to be. It shipped that
   * way once because this branch asked for `border` and the meaning of `border`
   * changed underneath it; nothing failed when it did.
   */
  const washed = {
    mode: 'dark',
    colors: {
      border: 'rgba(255, 159, 10, 0.22)',       // the accent wash
      borderNeutral: 'rgba(255, 255, 255, 0.08)', // what the groove must use
    },
  };

  test('a dark groove uses the UNTINTED token, not the accent-washed border', () => {
    expect(insetRule(washed).borderBottomColor).toBe(washed.colors.borderNeutral);
    expect(ridgeRule(washed).borderBottomColor).toBe(washed.colors.borderNeutral);
  });

  test('and falls back to border, so a hand-built dark palette still draws', () => {
    // The frosted Task Schedule sheet builds its own palette from DARK_THEME
    // and never goes through the accent fold, so it has no borderNeutral.
    expect(insetRule(dark).borderBottomColor).toBe(dark.colors.border);
  });
});

/**
 * The same two hairlines the other way up. `insetRule` is a cut, `ridgeRule` is
 * an edge standing proud — the ORDER alone carries the whole meaning, which is
 * why neither may ever be "simplified" into a single line.
 */
describe('ridgeRule', () => {
  const light = { mode: 'light', colors: { border: 'rgba(0,0,0,0.1)' } };
  const dark = { mode: 'dark', colors: { border: 'rgba(255,255,255,0.1)' } };

  test('highlight on top, shadow beneath — the inverse of the groove', () => {
    const r = ridgeRule(light);
    expect(r.borderTopColor).toMatch(/^rgba\(255, 255, 255/);
    expect(r.borderBottomColor).toMatch(/^rgba\(0, 0, 0/);
  });

  // If these ever agree, one of them has been flattened into the other and the
  // page has two names for one thing.
  test('and it is genuinely the opposite, not a copy', () => {
    const ridge = ridgeRule(light);
    const groove = insetRule(light);
    expect(ridge.borderTopColor).toBe(groove.borderBottomColor);
    expect(ridge.borderTopColor).not.toBe(groove.borderTopColor);
  });

  test('dark mode takes the plain hairline it always had', () => {
    expect(ridgeRule(dark).borderTopWidth).toBeUndefined();
    expect(ridgeRule(dark).borderBottomColor).toBe(dark.colors.border);
  });

  test('it sets no height either, for the same reason', () => {
    expect(ridgeRule(light).height).toBeUndefined();
  });

  test('a missing theme degrades rather than throwing', () => {
    expect(() => ridgeRule(undefined)).not.toThrow();
  });

  /**
   * `{ strong: true }` — for a ridge dividing two halves of ONE surface (the
   * Settings dropdown's header from its list), where there is no change of
   * material to help and the ordinary weight reads as a row separator.
   */
  describe('the strong weight', () => {
    test('presses the SHADOW harder and leaves the light alone', () => {
      const plain = ridgeRule(light);
      const strong = ridgeRule(light, { strong: true });
      // One edge, lit the same way: two highlights would be two materials.
      expect(strong.borderTopColor).toBe(plain.borderTopColor);
      expect(strong.borderBottomColor).not.toBe(plain.borderBottomColor);
      // …and darker, not merely different.
      const alpha = (c) => Number(c.match(/([\d.]+)\)$/)[1]);
      expect(alpha(strong.borderBottomColor)).toBeGreaterThan(alpha(plain.borderBottomColor));
    });

    test('is still a ridge, not a line someone drew', () => {
      expect(ridgeRule(light, { strong: true }).borderTopWidth).toBe(RULE_W);
    });

    test('dark mode reaches for borderStrong, and still degrades to the hairline', () => {
      const withStrong = { mode: 'dark', colors: { border: 'x', borderStrong: 'rgba(255,255,255,0.09)' } };
      expect(ridgeRule(withStrong, { strong: true }).borderBottomColor).toBe('rgba(255,255,255,0.09)');
      expect(ridgeRule(dark, { strong: true }).borderBottomColor).toBe(dark.colors.border);
    });

    test('and the default is unchanged — every existing caller is untouched', () => {
      expect(ridgeRule(light)).toEqual(ridgeRule(light, {}));
    });
  });
});

/**
 * Both rules are TWO lines, and the width is what decides whether they read as
 * two. At a hairline the pair sat a third of a point apart and most renderers
 * resolved them into one grey smudge — the very thing having two is meant to
 * avoid.
 */
describe('the rules are thick enough to be two lines', () => {
  const light = { mode: 'light', colors: { border: 'rgba(0,0,0,0.1)' } };

  test('each line is a whole point, not a hairline', () => {
    expect(RULE_W).toBe(1);
    expect(insetRule(light).borderTopWidth).toBe(RULE_W);
    expect(ridgeRule(light).borderBottomWidth).toBe(RULE_W);
  });

  // Still small: the pair is a line you notice the QUALITY of, not the weight.
  test('and the pair still reads as a line, not a bar', () => {
    const r = insetRule(light);
    expect(r.borderTopWidth + r.borderBottomWidth).toBeLessThanOrEqual(2);
  });

  test('both rules use the same width, so the two never disagree', () => {
    expect(ridgeRule(light).borderTopWidth).toBe(insetRule(light).borderTopWidth);
  });
});

/**
 * The card EDGE. Separate from depth() because the two fail separately: the
 * shadow makes a card float, the border says where it ends. In a long list the
 * eye is counting boundaries, which is the job a hairline was not doing.
 */
describe('cardEdge', () => {
  const light = { mode: 'light', colors: { border: 'rgba(0,0,0,0.1)', borderStrong: 'rgba(0,0,0,0.2)' } };
  const dark = { mode: 'dark', colors: { border: 'rgba(255,255,255,0.08)', borderStrong: 'rgba(255,255,255,0.15)' } };

  it('is a full point, not a hairline', () => {
    // 0.33pt on a 3x screen at 10% black is a line the renderer barely commits
    // to — which is the whole complaint this exists to answer.
    expect(cardEdge(light).borderWidth).toBe(RULE_W);
    expect(cardEdge(light).borderWidth).toBeGreaterThan(StyleSheet.hairlineWidth);
  });

  it('takes the STRONG border token, not the plain one', () => {
    expect(cardEdge(light).borderColor).toBe(light.colors.borderStrong);
    expect(cardEdge(dark).borderColor).toBe(dark.colors.borderStrong);
  });

  it('applies in BOTH themes, unlike depth()', () => {
    // depth() is deliberately light-only; a dark card still needs its boundary,
    // because the tonal step between surface and page is small in a long list.
    expect(depth(dark, 'card')).toEqual({});
    expect(cardEdge(dark).borderWidth).toBe(RULE_W);
  });

  it('falls back rather than drawing an invisible edge on a themeless call', () => {
    expect(cardEdge(undefined).borderColor).toBeTruthy();
    expect(cardEdge({}).borderWidth).toBe(RULE_W);
  });
});
