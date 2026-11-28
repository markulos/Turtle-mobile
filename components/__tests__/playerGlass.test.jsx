/**
 * The player's material, and the reason it is a component.
 *
 * Mark, 2026-11-28: "anything you can do to make the music widget stuff
 * have better performance and be less laggy".
 *
 * The player re-renders TWICE A SECOND — it has to, the scrubber's position
 * is a prop. What this file pins is that the expensive part does NOT come
 * with it: a BlurView, two fills, a gradient, the mood wash and a grid of
 * grain tiles, in three surfaces at once.
 *
 * Memoization is invisible — nothing looks different when it stops working
 * — so it is asserted rather than assumed.
 */
import React from 'react';
import Grain from '../Grain';
import PlayerGlass from '../PlayerGlass';
import { washStep, WASH_STEP_S } from '../../screens/TurtleScreen/components/MoodWash';

const MEMO = Symbol.for('react.memo');

describe('what the twice-a-second tick must not touch', () => {
  test('THE MATERIAL IS MEMOIZED', () => {
    expect(PlayerGlass.$$typeof).toBe(MEMO);
  });

  test('…and so is the grain, which is a grid of tiles', () => {
    // It lays a tile every GRAIN_TILE points — two dozen over a
    // full-screen card — and it sits in the glass, the ball AND the album
    // sleeve. Three unmemoized grids twice a second was the worst of it.
    expect(Grain.$$typeof).toBe(MEMO);
  });

  test('THE WASH DOES NOT MOVE ON THE TICK, which is what makes the memo work', () => {
    // The memo only helps if its props hold still. The one prop that
    // tracks playback is bucketed to WASH_STEP_S of the track, so half a
    // second of progress is the same number — and the same number is a
    // skipped render rather than a re-blurred screen.
    const d = 240;
    const a = washStep(30, d);
    expect(washStep(30.5, d)).toBe(a);
    expect(washStep(31.9, d)).toBe(a);
    // …and it does move eventually, or the light would never travel.
    expect(washStep(30 + WASH_STEP_S * 2, d)).not.toBe(a);
  });

  test('a track with no duration still gives a stable wash', () => {
    // Division by a zero duration is how a bucketed value becomes NaN, and
    // NaN !== NaN would re-render this on every single tick.
    expect(washStep(12, 0)).toBe(washStep(99, 0));
    expect(Number.isNaN(washStep(12, 0))).toBe(false);
  });
});
