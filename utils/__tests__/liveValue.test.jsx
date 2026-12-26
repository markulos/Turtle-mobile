import React from 'react';
import { Text } from 'react-native';
import { act, render } from '@testing-library/react-native';
import { createLiveValue, useLiveValue, useLiveSelector } from '../liveValue';

/**
 * State that changes while a list is moving, kept out of the screen's own
 * state so that only what reads it renders (see utils/liveValue for what that
 * cost, measured).
 */
describe('a live value', () => {
  test('tells its subscribers when it changes, and only then', () => {
    const live = createLiveValue(false);
    const seen = jest.fn();
    const off = live.subscribe(seen);
    live.set(false);
    expect(seen).not.toHaveBeenCalled();
    live.set(true);
    expect(live.get()).toBe(true);
    expect(seen).toHaveBeenCalledTimes(1);
    off();
    live.set(false);
    expect(seen).toHaveBeenCalledTimes(1);
  });
});

describe('reading one from a component', () => {
  test('the reader renders with the new value; its parent does not render at all', async () => {
    const live = createLiveValue('a');
    let parentRenders = 0;
    const Reader = () => <Text>{useLiveValue(live)}</Text>;
    const Parent = () => { parentRenders += 1; return <Reader />; };
    const view = await render(<Parent />);
    expect(view.queryByText('a')).toBeTruthy();
    await act(async () => { live.set('b'); });
    expect(view.queryByText('b')).toBeTruthy();
    expect(parentRenders).toBe(1);
  });

  test('fifty cells ask "is it me?" and only the two whose answer moved render', async () => {
    const live = createLiveValue(null);
    const renders = new Map();
    const Cell = ({ id }) => {
      renders.set(id, (renders.get(id) || 0) + 1);
      const mine = useLiveSelector(live, (active) => active === id);
      return <Text>{mine ? `playing ${id}` : `still ${id}`}</Text>;
    };
    const ids = Array.from({ length: 50 }, (_, i) => `v${i}`);
    const view = await render(<>{ids.map((id) => <Cell key={id} id={id} />)}</>);
    await act(async () => { live.set('v7'); });
    await act(async () => { live.set('v9'); });
    expect(view.queryByText('playing v9')).toBeTruthy();
    expect(view.queryByText('still v7')).toBeTruthy();
    // v7 rendered to start, to stop, and v9 to start; everyone else once.
    expect(renders.get('v7')).toBe(3);
    expect(renders.get('v9')).toBe(2);
    expect(ids.filter((id) => renders.get(id) === 1)).toHaveLength(48);
  });

  test('a component handed no live value still renders, and reads nothing', async () => {
    const Cell = () => <Text>{useLiveSelector(undefined, (v) => v === 'x') ? 'yes' : 'no'}</Text>;
    const view = await render(<Cell />);
    expect(view.queryByText('no')).toBeTruthy();
  });
});
