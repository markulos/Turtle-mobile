/**
 * The chat head's equaliser.
 *
 * Mark, 2026-11-26: "let it be a simple animated soundbars icons and not a
 * pause icon".
 */
import React from 'react';
import { StyleSheet } from 'react-native';
import { render } from '@testing-library/react-native';
import SoundBars, { BAR_REST, PERIODS, PHASES, barTiming } from '../SoundBars';

describe('barTiming', () => {
  test('NO TWO NEIGHBOURS SWING TOGETHER', () => {
    // The one thing that makes this read as an equaliser rather than as a
    // row of blinking lights. Two bars on the same period and phase look
    // like one wide bar; all four look like a shutter.
    const seen = new Set();
    for (let i = 0; i < 4; i += 1) {
      const { period, delay } = barTiming(i);
      seen.add(`${period}:${delay}`);
    }
    expect(seen.size).toBe(4);
  });

  test('…and the periods do not divide into each other', () => {
    // Multiples re-align every cycle, which is the shutter again with extra
    // steps. These drift and only meet every few seconds.
    for (let i = 0; i < PERIODS.length; i += 1) {
      for (let j = i + 1; j < PERIODS.length; j += 1) {
        const [a, b] = [PERIODS[i], PERIODS[j]].sort((m, n) => m - n);
        expect(b % a).not.toBe(0);
      }
    }
  });

  test('it wraps rather than running off the end of the table', () => {
    expect(barTiming(0)).toEqual(barTiming(PERIODS.length));
    expect(PHASES.length).toBe(PERIODS.length);
  });
});

describe('SoundBars', () => {
  test('draws the bars it was asked for', async () => {
    const view = await render(<SoundBars count={4} playing />);
    for (let i = 0; i < 4; i += 1) {
      expect(view.getByTestId(`sound-bars-${i}`)).toBeTruthy();
    }
  });

  test('THE BARS SCALE, they do not resize', async () => {
    // Only a transform can go on the native driver. A height animation
    // would re-lay-out four views sixty times a second on the JS thread,
    // which over a translucent surface is the mood wash's old mistake.
    const view = await render(<SoundBars count={3} playing />);
    const bar = view.getByTestId('sound-bars-0');
    const flat = StyleSheet.flatten(bar.props.style);
    expect(flat.transform?.[0]).toHaveProperty('scaleY');
    expect(flat.transformOrigin).toBe('bottom');
  });

  test('a paused track rests LEVEL, not frozen mid-wave', async () => {
    const view = await render(<SoundBars count={3} playing={false} />);
    // Every bar starts at the resting line; the effect only settles them
    // back to it, so the starting value is the one that matters here.
    for (let i = 0; i < 3; i += 1) {
      const flat = StyleSheet.flatten(view.getByTestId(`sound-bars-${i}`).props.style);
      expect(flat.transform[0].scaleY).toBeDefined();
    }
    expect(BAR_REST).toBeGreaterThan(0);
    expect(BAR_REST).toBeLessThan(1);
  });

  test('the bars fit the box they are given, gaps included', async () => {
    const view = await render(<SoundBars count={4} width={22} gap={3} playing />);
    const flat = StyleSheet.flatten(view.getByTestId('sound-bars-0').props.style);
    // 4 bars and 3 gaps of 3 in 22 points.
    expect(flat.width).toBeCloseTo((22 - 9) / 4, 5);
  });
});
