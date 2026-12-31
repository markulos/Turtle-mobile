import React from 'react';
import { Animated, Easing } from 'react-native';
import { act, render } from '@testing-library/react-native';
import { along, breathPath, pathOf, repeat } from '../nativeLoop';
import SoundBars from '../../components/SoundBars';
import * as nativeLoop from '../nativeLoop';

/** Repeating motion the native side runs by itself: see the header there. */
describe('one round as a curve', () => {
  test('a breath starts and ends at rest and is up in the middle', () => {
    const p = breathPath(1000);
    expect(p.ms).toBe(2000);
    expect(p.at[0]).toBe(0);
    expect(p.at[p.at.length - 1]).toBe(1);
    expect(p.y[0]).toBe(0);
    expect(p.y[p.y.length - 1]).toBe(0);
    expect(p.y[p.at.indexOf(0.5)]).toBe(1);
  });

  test('time only goes forward, which the native side insists on', () => {
    const p = pathOf([[180, 0], [560, 1, Easing.inOut(Easing.sin)], [560, 0, Easing.inOut(Easing.sin)], [0, 1], [700, 0]]);
    p.at.slice(1).forEach((t, i) => expect(t).toBeGreaterThan(p.at[i]));
    expect(p.at).toHaveLength(p.y.length);
  });

  test('a step to where it already is, is a pause', () => {
    const p = pathOf([[100, 1], [300, 1], [100, 0]]);
    expect(p.y[p.at.indexOf(0.2)]).toBe(1);
    expect(p.y[p.at.indexOf(0.8)]).toBe(1);
  });

  test('it follows the easing between the ends', () => {
    const ease = Easing.out(Easing.quad);
    const p = pathOf([[800, 1, ease]]);
    p.at.forEach((t, i) => expect(p.y[i]).toBeCloseTo(ease(t), 6));
  });

  test('a style reads it between any two numbers, with a unit if it has one', () => {
    const v = new Animated.Value(0);
    const p = breathPath(1000);
    expect(along(v, p, 0.45, 1).__getValue()).toBeCloseTo(0.45, 6);
    expect(along(v, p, -4, 4, 'deg').__getValue()).toBe('-4deg');
    v.setValue(0.5);
    expect(along(v, p, 0.45, 1).__getValue()).toBeCloseTo(1, 6);
  });
});

test('a round is ONE native run, repeated by the native side', () => {
  const timing = jest.spyOn(Animated, 'timing');
  repeat(new Animated.Value(0), breathPath(500));
  repeat(new Animated.Value(0), breathPath(500), 3);
  expect(timing.mock.calls[0][1]).toMatchObject({ toValue: 1, duration: 1000, iterations: -1, useNativeDriver: true });
  expect(timing.mock.calls[1][1]).toMatchObject({ iterations: 3 });
  timing.mockRestore();
});

test('paused and played again at once, the equaliser is not stopped by the pause', async () => {
  jest.useFakeTimers();
  const runs = [];
  const spy = jest.spyOn(nativeLoop, 'repeat').mockImplementation(() => {
    const run = { start: jest.fn(), stop: jest.fn() };
    runs.push(run);
    return run;
  });
  const view = await render(<SoundBars count={2} playing />);
  await view.rerender(<SoundBars count={2} playing={false} />);
  await act(async () => { jest.advanceTimersByTime(100); });
  await view.rerender(<SoundBars count={2} playing />);
  await act(async () => { jest.advanceTimersByTime(1000); });
  // Stopping acts on the value, so a late stop of the first two would have
  // ended the second two.
  expect(runs).toHaveLength(4);
  runs.forEach((r) => { expect(r.start).toHaveBeenCalledTimes(1); expect(r.stop).not.toHaveBeenCalled(); });
  await view.rerender(<SoundBars count={2} playing={false} />);
  await act(async () => { jest.advanceTimersByTime(1000); });
  expect(runs[2].stop).toHaveBeenCalled();
  spy.mockRestore();
  jest.useRealTimers();
});
