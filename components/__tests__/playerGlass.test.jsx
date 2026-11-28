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
import { act, fireEvent, render } from '@testing-library/react-native';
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

/**
 * ── THE MORPH MUST NOT RE-LAYOUT ─────────────────────────────────────────
 *
 * Mark, 2026-11-28: "animations like keyboard going up or music player
 * morph still arent 60fps smooth and have small lag".
 *
 * An animation can be perfect on the UI thread and still stutter if the JS
 * thread is re-rendering under it. The glass animates its EDGES, which is a
 * native layout pass every frame — and everything inside it used to pay:
 * the blur re-computed because its bounds moved, and the grain fired an
 * onLayout and a setState, which is a React render of the whole card, sixty
 * times a second, during the gesture.
 */
// The grain layer is accessibility-hidden on purpose — it is decoration —
// and RTL skips hidden nodes unless asked, hence the option on every query.
describe('told its size, the grain does not measure', () => {
  test('NO onLayout when the box is given', async () => {
    const view = await render(<Grain level={1} width={390} height={844} />);
    expect(view.getByTestId('grain-clip', { includeHiddenElements: true }).props.onLayout).toBeUndefined();
  });

  test('…and it still measures when it is not', async () => {
    // The old behaviour has to survive: most callers sit in a box that
    // never animates and should not have to know their own size.
    const view = await render(<Grain level={1} />);
    expect(typeof view.getByTestId('grain-clip', { includeHiddenElements: true }).props.onLayout).toBe('function');
  });

  test('a told size lays the same grid a measured one would', async () => {
    // Count the tiles by walking the clip's own children — the grid is
    // what has to match, however it learned its size.
    const tilesIn = (view) => view
      .getByTestId('grain-clip', { includeHiddenElements: true })
      .children.filter((c) => typeof c === 'object').length;

    const told = await render(<Grain level={1} width={256} height={256} />);
    const toldTiles = tilesIn(told);

    const measured = await render(<Grain level={1} />);
    await act(async () => {
      fireEvent(measured.getByTestId('grain-clip', { includeHiddenElements: true }), 'layout', {
        nativeEvent: { layout: { x: 0, y: 0, width: 256, height: 256 } },
      });
    });
    expect(tilesIn(measured)).toBe(toldTiles);
    expect(toldTiles).toBeGreaterThan(0);
  });

  test('THE PLAYER PASSES ITS SIZE DOWN', async () => {
    // The whole chain only works if the glass actually hands the box over.
    const view = await render(
      <PlayerGlass theme={{ mode: 'dark' }} trackKey="x" wash={0} grain={1} width={390} height={844} />,
    );
    expect(view.getByTestId('grain-clip', { includeHiddenElements: true }).props.onLayout).toBeUndefined();
  });
});
