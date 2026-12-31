import fs from 'fs';
import path from 'path';
import { WASH_STEP_S, washStep } from '../MoodWash';

/**
 * The wash's cost, which is the only thing about it that has ever been wrong.
 *
 * Mark shipped the first version and came back with "since the last update
 * for gradient the app is super laggy". It was two full-screen gradients
 * with animated opacity on a clock repeating forever on the UI thread, over
 * a full-screen BlurView — and anything that changes above a blur makes the
 * system blur that region again. Sixty times a second, for the life of the
 * track, including while the card was a strip at the bottom of the screen.
 *
 * So these are performance tests, written as source and arithmetic because
 * jest cannot see a dropped frame.
 */

const SRC = fs.readFileSync(path.join(__dirname, '..', 'MoodWash.jsx'), 'utf8');
const GALLERY = fs.readFileSync(path.join(__dirname, '..', 'MediaGallery.jsx'), 'utf8');
const VAULT = fs.readFileSync(path.join(__dirname, '..', 'MusicVault.jsx'), 'utf8');
const APP = fs.readFileSync(path.join(__dirname, '..', '..', '..', '..', 'App.js'), 'utf8');

describe('washStep', () => {
  test('quantises progress, so the wash re-renders rarely', () => {
    // The card re-renders twice a second for the progress bar. If the wash
    // took that progress raw it would re-paint over the blur twice a second
    // for nothing — the light moves a third of a card across a whole song.
    const d = 300;
    expect(washStep(0, d)).toBe(washStep(1.9, d));
    expect(washStep(0, d)).not.toBe(washStep(WASH_STEP_S + 1, d));
  });

  test('…and the step is small enough that it cannot be seen as a step', () => {
    // A three-minute song: every update has to move the light by well under
    // a percent of the card's width, or the drift reads as a judder.
    const d = 180;
    const a = washStep(60, d);
    const b = washStep(60 + WASH_STEP_S, d);
    expect(Math.abs(b - a) * 0.34).toBeLessThan(0.01);
  });

  test('a track of unknown length has nowhere to be through', () => {
    expect(washStep(42, 0)).toBe(0);
    expect(washStep(42, undefined)).toBe(0);
  });

  test('and nonsense positions stay inside the track', () => {
    expect(washStep(-10, 300)).toBe(0);
    expect(washStep(9999, 300)).toBeLessThanOrEqual(1);
    expect(Number.isFinite(washStep(NaN, 300))).toBe(true);
  });
});

describe('what it is not allowed to do', () => {
  test('NOTHING ON THE UI THREAD — no clock, no shared value, no spring', () => {
    // The exact shape of the regression. A gradient over a blur must not be
    // driven per frame; if this ever needs animating again, the answer is to
    // move it BELOW the blur or to drop the blur, not to add a clock back.
    for (const banned of ['useSharedValue', 'withRepeat', 'withTiming', 'useAnimatedStyle']) {
      expect(SRC).not.toContain(banned);
    }
  });

  test('…and no animated component wrapping the gradient', () => {
    expect(SRC).not.toContain('createAnimatedComponent');
    expect(SRC).not.toContain("from 'react-native-reanimated'");
  });

  test('ONE gradient, not two', () => {
    // Two layers is twice the compositing above the blur, for a difference
    // four stops in one gradient carry anyway.
    expect(SRC.match(/<LinearGradient/g) || []).toHaveLength(1);
  });

  test('and it is memoized, so the progress poll does not reach it', () => {
    expect(SRC).toContain('React.memo');
  });
});

/**
 * WHERE THE CARD PAINTS, which is the other half of "the transition is more
 * smooth".
 *
 * Mark, 2026-11-26: "instead of having the panel open all the way then have
 * the header on top hide afterwards, just make the panel go over the top
 * header from the start".
 *
 * It could not. Paint order in RN is tree order, so a card two levels inside
 * the pager cannot cover the screen's header however it is z-indexed. The
 * lift that faked it was applied when the GESTURE ENDED — which is after all
 * the visible movement — so the header sat on top of the card for the whole
 * rise and then vanished. The card is portalled to the gallery's root now
 * and there is nothing to time.
 *
 * A source scan because MediaGallery has no render test to hang this on: it
 * is six thousand lines and mounting it is not a thing this suite does.
 */
describe('the card paints over the header', () => {
  test('the gallery hosts a portal, and the host is LAST', () => {
    expect(GALLERY).toContain('<ScreenPortalProvider>');
    const HOST = '<ScreenPortalHost style={styles.portalHost} />';
    const host = GALLERY.indexOf(HOST);
    expect(host).toBeGreaterThan(0);
    // Nothing of the screen's OWN may be rendered after it: paint order in
    // RN is tree order, so a later sibling would be over the portal and the
    // card would be back under something again.
    const after = GALLERY.slice(host + HOST.length,
      GALLERY.indexOf('</ScreenPortalProvider>'));
    expect(after).not.toMatch(/<[A-Z]/);
    // …and over the header and the notch shield, whose zIndex beats the order.
    expect(GALLERY).toMatch(/portalHost: \{ zIndex: 40 \}/);
  });

  /**
   * …and the card no longer needs sending anywhere: it LEFT THE SCREEN.
   *
   * Mark, 2026-11-27, Option B — the panel is mounted at the app root so it
   * can paint over the navbar on every tab, which puts it over this screen's
   * header for free. The vault's own portal of it became a helper nobody
   * called, and sat there for a fortnight reading as the mechanism.
   *
   * What the portal does NOW is the opposite direction: the track's ⋯ menu
   * goes UP to the app root to cover that card. See
   * components/__tests__/nowPlayingOptions.scan.test.js.
   */
  test('…and the vault no longer portals the card, because the card is not its to draw', () => {
    expect(VAULT).not.toContain('<ScreenPortal id="now-playing">');
    expect(VAULT).not.toContain('function portalled');
    expect(APP).toContain('<NowPlayingBar />');
  });

  test('THE OLD LIFT IS GONE, not merely unused', () => {
    // It was a zIndex on the pager, toggled from the card's settle. Leaving
    // it in place would be a second mechanism for the same thing, timed
    // differently, waiting to disagree with the portal.
    expect(GALLERY).not.toContain('pagerOverHeader');
    expect(GALLERY).not.toContain('musicNowPlaying');
  });
});

/**
 * Mark, 2026-12-30: "when music is playing the photo grid is still fluid
 * 60fps". The gradient is painted on the CPU at the size of its view, and the
 * view was the window: a 50 ms frame at every step of the wash.
 */
describe('what the wash costs to paint', () => {
  const React = require('react');
  const { StyleSheet } = require('react-native');
  const { render } = require('@testing-library/react-native');
  const { default: MoodWash, WASH_SHRINK, WASH_COVER } = require('../MoodWash');

  test('it is painted at a fraction of the pane and scaled to cover it', async () => {
    const view = await render(<MoodWash trackKey="x" progress={0.2} />);
    const s = StyleSheet.flatten(view.getByTestId('mood-wash').props.style);
    expect(s.width).toBe(`${100 / WASH_SHRINK}%`);
    expect(s.height).toBe(`${100 / WASH_SHRINK}%`);
    expect(s.transformOrigin).toBe('top left');
    expect(s.transform).toEqual([{ scale: WASH_COVER }]);
    expect(WASH_SHRINK).toBeGreaterThanOrEqual(8);
  });

  test('it covers the pane on every size of phone, rounding included', () => {
    [320, 375, 390, 393, 402, 414, 430, 440, 62].forEach((w) => {
      [2, 3].forEach((px) => {
        const painted = Math.floor((w / WASH_SHRINK) * px) / px; // the worst rounding
        expect(painted * WASH_COVER).toBeGreaterThanOrEqual(w);
      });
    });
  });
});
