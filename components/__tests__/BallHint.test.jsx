/** Shown once, a moment after the first ball, and never again on this phone. */
import React from 'react';
import { act, fireEvent, render } from '@testing-library/react-native';

const mockStore = {};
jest.mock('@react-native-async-storage/async-storage', () => ({
  __esModule: true,
  default: {
    getItem: jest.fn(async (k) => mockStore[k] ?? null),
    setItem: jest.fn(async (k, v) => { mockStore[k] = v; }),
  },
}));
jest.mock('react-native-vector-icons/MaterialCommunityIcons', () => 'Icon');
jest.mock('../../utils/haptics', () => ({ tapHaptic: jest.fn() }));
jest.mock('../../context/ThemeContext', () => ({
  useTheme: () => ({ theme: { colors: { surfaceElevated: '#222', border: '#333', textPrimary: '#fff', textSecondary: '#bbb', accent: '#b8b400' } } }),
}));

import BallHint, { BALL_HINT_DELAY_MS, BALL_HINT_KEY, useBallHint } from '../BallHint';

function Host({ ball }) {
  const [show, close] = useBallHint(ball);
  return show ? <BallHint onClose={close} bottom={200} /> : null;
}
const wait = async () => {
  await act(async () => {});
  await act(async () => { jest.advanceTimersByTime(BALL_HINT_DELAY_MS + 10); });
};

beforeEach(() => { jest.useFakeTimers(); delete mockStore[BALL_HINT_KEY]; });
afterEach(() => jest.useRealTimers());

test('says how to open, pause and move it, and one key closes it for good', async () => {
  const view = await render(<Host ball />);
  await wait();
  expect(view.getByText('Tap')).toBeTruthy();
  expect(view.getByText('Hold')).toBeTruthy();
  expect(view.getByText('Drag')).toBeTruthy();
  await act(async () => { fireEvent.press(view.getByLabelText('Got it')); });
  expect(view.queryByTestId('ball-hint')).toBeNull();
  expect(mockStore[BALL_HINT_KEY]).toBe('true');

  const again = await render(<Host ball />);
  await wait();
  expect(again.queryByTestId('ball-hint')).toBeNull();
});

test('no ball, no lesson, and nothing is marked as seen', async () => {
  const view = await render(<Host ball={false} />);
  await wait();
  expect(view.queryByTestId('ball-hint')).toBeNull();
  expect(mockStore[BALL_HINT_KEY]).toBeUndefined();
});

test('a ball that left before the lesson came has not used it up', async () => {
  const view = await render(<Host ball />);
  await act(async () => {});
  await view.rerender(<Host ball={false} />);
  await wait();
  expect(view.queryByTestId('ball-hint')).toBeNull();
  await view.rerender(<Host ball />);
  await wait();
  expect(view.getByTestId('ball-hint')).toBeTruthy();
});
