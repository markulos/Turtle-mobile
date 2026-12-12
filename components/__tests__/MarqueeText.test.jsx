import React from 'react';
import { Text } from 'react-native';
import { act, fireEvent, render } from '@testing-library/react-native';
import MarqueeText, { MIN_OVERFLOW, SPEED_PPS, sweepMs } from '../MarqueeText';

/**
 * A line too long for its box, shown in full now and then.
 *
 * Mark, 2026-11-26: "if it is too long don't wrap around but make it move
 * side to side every once in a while to see the full length".
 *
 * The sweep itself is an animation this suite cannot watch. What it can pin
 * is the thing that decides whether there is one at all — because this sits
 * above a blurred surface, where a layer that moves makes the system blur
 * the region again every frame, and that is what made the whole app lag a
 * week ago. A name that fits must cost nothing.
 */

/**
 * Measure the box and the line, in one awaited act.
 *
 * Both events set state, and in this setup a state update that is not inside
 * an AWAITED act does not merely warn — it leaves the renderer in a state
 * where every later test in the file mounts nothing and fails looking for a
 * testID. Which is the house note on act() being paid for again.
 */
const measure = (view, boxW, textW) => act(async () => {
  fireEvent(view.getByTestId('marquee'), 'layout', {
    nativeEvent: { layout: { width: boxW, height: 22, x: 0, y: 0 } },
  });
  fireEvent(view.getByTestId('marquee-text'), 'textLayout', {
    nativeEvent: { lines: [{ width: textW }] },
  });
});

/** Where the line has slid to, as the animation has actually written it. */
const shiftOf = (view) => view.getByTestId('marquee-text')
  .props.jestAnimatedStyle?.value?.transform?.[0]?.translateX ?? 0;

// `render` is ASYNC in this setup — see the house note on RNTL act().
const mount = (props = {}) => render(
  <MarqueeText active {...props}><Text>Some track name</Text></MarqueeText>,
);

describe('sweepMs', () => {
  test('a longer name takes longer to cross', () => {
    expect(sweepMs(340)).toBeGreaterThan(sweepMs(80));
  });

  test('SLOW ENOUGH TO READ, which is the point of it', () => {
    // 34 points a second. A name that whips past is a name you have still
    // not read, and the whole reason it moves is so you can.
    expect(sweepMs(340)).toBeCloseTo((340 / SPEED_PPS) * 1000, -2);
  });

  test('…and never so short it reads as a jump', () => {
    expect(sweepMs(1)).toBeGreaterThanOrEqual(450);
    expect(sweepMs(0)).toBeGreaterThanOrEqual(450);
  });
});

describe('the line itself', () => {
  test('it is ONE line, always — it does not wrap', async () => {
    const view = await mount();
    expect(view.getByTestId('marquee-text').props.numberOfLines).toBe(1);
  });

  test('A NAME THAT FITS DOES NOT MOVE', async () => {
    // The performance claim, and most tracks. Nothing animated, so nothing
    // above the blur changes and the frame costs what a <Text> costs.
    const view = await mount();
    await measure(view, 300, 180);
    expect(shiftOf(view)).toBe(0);
  });

  test('…nor does one that only just overflows', async () => {
    // A few points of clipping is not worth a loop over a blurred surface.
    const view = await mount();
    await measure(view, 300, 300 + MIN_OVERFLOW - 1);
    expect(shiftOf(view)).toBe(0);
  });

  test('a long name is CLIPPED, so the sweep is a reveal', async () => {
    // Without the clip the text would simply wander off across the card.
    const view = await mount();
    const { StyleSheet } = require('react-native');
    const box = StyleSheet.flatten(view.getByTestId('marquee').props.style);
    expect(box.overflow).toBe('hidden');
  });

  test('IT RESTS BEFORE IT MOVES — "every once in a while"', async () => {
    // A name sliding back and forth without stopping is one you can neither
    // read nor ignore. It holds at the front long enough to read it first.
    const view = await mount();
    await measure(view, 200, 420);
    // Still at the start a moment later: the rest comes first.
    await act(async () => { await new Promise((r) => setTimeout(r, 120)); });
    expect(shiftOf(view)).toBe(0);
  });

  test('and nothing runs while the track is not playing', async () => {
    const view = await mount({ active: false });
    await measure(view, 200, 420);
    await act(async () => { await new Promise((r) => setTimeout(r, 120)); });
    expect(shiftOf(view)).toBe(0);
  });
});

/**
 * ── WHO PLACES A LINE THAT FITS ────────────────────────────────────────
 *
 * Mark, 2026-12-11, of the player: "why is the title of the song not
 * centred?" The line was pinned to the LEFT of its window and sized to its
 * own glyphs — which it must be while sliding — so a short name sat at the
 * left edge of a window that is the middle third of the screen, and the
 * caller's `textAlign: 'center'` had nothing to act on.
 */
describe('alignment', () => {
  const lineStyle = (view) => {
    const { StyleSheet } = require('react-native');
    return StyleSheet.flatten(view.getByTestId('marquee-text').props.style);
  };

  test('A NAME THAT FITS FILLS THE WINDOW, so textAlign decides', async () => {
    const view = await mount();
    await measure(view, 300, 180);
    expect(lineStyle(view).alignSelf).toBe('stretch');
  });

  test('…and one that overflows stays pinned, or it could not slide', async () => {
    // Clamped to the window it would ellipsize at numberOfLines={1} and
    // there would be nothing left to reveal.
    const view = await mount();
    await measure(view, 200, 420);
    expect(lineStyle(view).alignSelf).toBe('flex-start');
  });

  test('a PAUSED long name does not jump sideways', async () => {
    // The test is whether it FITS, not whether it is running — keyed on
    // `active` instead, the title would hop every time the music stopped.
    const view = await mount({ active: false });
    await measure(view, 200, 420);
    expect(lineStyle(view).alignSelf).toBe('flex-start');
  });

  test('a hair of overflow still CLIPS rather than ellipsizing', async () => {
    // Clipping 8 points off the end shows more of the name than stretching
    // it into an ellipsis would.
    const view = await mount();
    await measure(view, 300, 300 + MIN_OVERFLOW - 1);
    expect(lineStyle(view).alignSelf).toBe('flex-start');
  });

  test('before it has been measured it is pinned, not stretched', async () => {
    // The other way round, a long name lays out ellipsized for a frame and
    // then expands — the more visible of the two flashes.
    const view = await mount();
    expect(lineStyle(view).alignSelf).toBe('flex-start');
  });
});
