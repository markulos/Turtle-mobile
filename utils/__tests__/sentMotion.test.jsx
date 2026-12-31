import React from 'react';
import { Animated } from 'react-native';
import { render } from '@testing-library/react-native';
import SentRise from '../../components/SentRise';
import { justMade, usePop, FRESH_MS } from '../sentMotion';

const runs = () => Animated.timing.mock.calls.length;
beforeEach(() => {
  jest.spyOn(Animated, 'timing').mockImplementation(() => ({ start: jest.fn() }));
});
afterEach(() => jest.restoreAllMocks());

test('only what was made a moment ago counts as just sent', () => {
  const now = 1_000_000;
  expect(justMade(now - 50, now)).toBe(true);
  expect(justMade(new Date(now - 50).toISOString(), now)).toBe(true);
  expect(justMade(now - FRESH_MS - 1, now)).toBe(false);
  expect(justMade(undefined, now)).toBe(false);
});

test('a message just sent rises once, on the native side, and never again', async () => {
  const view = await render(<SentRise id="a" fresh />);
  expect(runs()).toBe(1);
  expect(Animated.timing.mock.calls[0][1].useNativeDriver).toBe(true);
  await view.rerender(<SentRise id="a" fresh />);
  await view.rerender(<SentRise id="a" fresh={false} />);
  expect(runs()).toBe(1);
});

test('old messages stand still, also in a cell that is used again', async () => {
  const view = await render(<SentRise id="old" />);
  await view.rerender(<SentRise id="older" />);
  expect(runs()).toBe(0);
  await view.rerender(<SentRise id="new" fresh />);
  expect(runs()).toBe(1);
});

test('marking pops; arriving at something already marked does not', async () => {
  const Mark = ({ on, of }) => { usePop(on, of); return null; };
  const view = await render(<Mark on={false} of="1" />);
  await view.rerender(<Mark on of="2" />);
  expect(runs()).toBe(0);
  await view.rerender(<Mark on={false} of="2" />);
  expect(runs()).toBe(0);
  await view.rerender(<Mark on of="2" />);
  expect(runs()).toBe(1);
});
