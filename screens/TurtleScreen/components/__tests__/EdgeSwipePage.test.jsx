import React from 'react';
import { Keyboard, PanResponder, Text } from 'react-native';
import { act, render } from '@testing-library/react-native';

jest.mock('@react-native-async-storage/async-storage', () => require('@react-native-async-storage/async-storage/jest/async-storage-mock'));
jest.mock('../../../../components/FocusBarOverlay', () => () => null);
import EdgeSwipePage, { backSwipeCloses } from '../EdgeSwipePage';

/** The page's own handlers, so a drag can be given to it point by point. */
let pan;
beforeEach(() => {
  jest.spyOn(PanResponder, 'create').mockImplementation((config) => { pan = config; return { panHandlers: {} }; });
  jest.spyOn(Keyboard, 'dismiss').mockImplementation(() => {});
});
afterEach(() => jest.restoreAllMocks());

const at = (x) => ({ nativeEvent: { pageX: x } });

test('where a back drag closes the page, and where it does not', () => {
  expect(backSwipeCloses(40, 0)).toBe(false);
  expect(backSwipeCloses(400, 0)).toBe(true);
  // A short quick one is enough…
  expect(backSwipeCloses(60, 0.8)).toBe(true);
  // …and a flick back to the left is a change of mind, however far it had come.
  expect(backSwipeCloses(400, -0.8)).toBe(false);
});

test('the keyboard leaves with the page, as the drag begins', async () => {
  const onClose = jest.fn();
  await render(<EdgeSwipePage overlay visible onClose={onClose}><Text>Page</Text></EdgeSwipePage>);
  Keyboard.dismiss.mockClear();
  expect(pan.onMoveShouldSetPanResponder(at(30), { dx: 12, dy: 1 })).toBe(true);
  // Down the page is a scroll, and from the right half it is somebody else's.
  expect(pan.onMoveShouldSetPanResponder(at(30), { dx: 12, dy: 20 })).toBe(false);
  expect(pan.onMoveShouldSetPanResponder(at(700), { dx: 12, dy: 1 })).toBe(false);
  expect(Keyboard.dismiss).not.toHaveBeenCalled();
  await act(async () => { pan.onPanResponderGrant?.(); });
  expect(Keyboard.dismiss).toHaveBeenCalledTimes(1);

  await act(async () => { pan.onPanResponderRelease(null, { dx: 30, vx: 0 }); });
  expect(onClose).not.toHaveBeenCalled();
  await act(async () => { pan.onPanResponderRelease(null, { dx: 700, vx: 0.1 }); });
  expect(onClose).toHaveBeenCalledTimes(1);
});
