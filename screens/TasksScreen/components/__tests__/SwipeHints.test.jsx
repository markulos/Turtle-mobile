import React from 'react';
import { act, render } from '@testing-library/react-native';
import SwipeHints, { HINT_BREATHS } from '../SwipeHints';
import * as nativeLoop from '../../../../utils/nativeLoop';

jest.mock('react-native-vector-icons/MaterialCommunityIcons', () => 'Icon');

/**
 * The arrows breathed for as long as the Planner was open, behind every one of
 * its pages, and each frame of it updated the whole app: 60 updates a second
 * with nobody touching the phone (2026-12-31).
 */
const mockScreen = { on: null, focused: true };
jest.mock('../../../../utils/useScreenFocusRef', () => ({
  useScreenFocusRef: (handlers) => { mockScreen.on = handlers; return { current: mockScreen.focused }; },
}));

let loops;
beforeEach(() => {
  loops = [];
  mockScreen.focused = true;
  jest.spyOn(nativeLoop, 'repeat').mockImplementation((value, path, rounds) => {
    const loop = { rounds, start: jest.fn(), stop: jest.fn() };
    loops.push(loop);
    return loop;
  });
});
afterEach(() => jest.restoreAllMocks());

test('nothing moves while another Planner page is in front', async () => {
  const view = await render(<SwipeHints active={false} bottom={10} color="#000" />);
  expect(loops).toHaveLength(0);
  // The arrows are there all the same, at rest.
  expect(view.getByTestId('calendar-hint-up')).toBeTruthy();
});

test('they breathe a few times when the calendar comes to the front, and end', async () => {
  const view = await render(<SwipeHints active={false} bottom={10} color="#000" />);
  await view.rerender(<SwipeHints active bottom={10} color="#000" />);
  expect(loops).toHaveLength(1);
  expect(loops[0].start).toHaveBeenCalled();
  expect(loops[0].rounds).toBe(HINT_BREATHS);
  expect(HINT_BREATHS).toBeGreaterThan(0);
});

test('leaving the page or the tab stops them', async () => {
  const view = await render(<SwipeHints active bottom={10} color="#000" />);
  await view.rerender(<SwipeHints active={false} bottom={10} color="#000" />);
  expect(loops[0].stop).toHaveBeenCalled();
  // Back on the tab, but not on the calendar: still nothing.
  await act(async () => { mockScreen.on.onFocus(); });
  expect(loops).toHaveLength(1);
  await view.rerender(<SwipeHints active bottom={10} color="#000" />);
  await act(async () => { mockScreen.on.onBlur(); });
  expect(loops[1].stop).toHaveBeenCalled();
});

test('a tab that is not on screen does not start them', async () => {
  mockScreen.focused = false;
  await render(<SwipeHints active bottom={10} color="#000" />);
  expect(loops).toHaveLength(0);
});
