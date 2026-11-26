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
