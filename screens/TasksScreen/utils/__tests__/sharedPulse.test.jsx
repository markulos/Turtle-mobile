import React from 'react';
import { Text } from 'react-native';
import { act, render } from '@testing-library/react-native';
import { PULSE_BREATHS, useSharedPulse } from '../sharedPulse';
import * as nativeLoop from '../../../../utils/nativeLoop';

/**
 * The Agenda opens on today with the past above it, and those placeholders
 * pulsed behind every tab for as long as the app was open (2026-12-31).
 */
let loops;
beforeEach(() => {
  loops = [];
  jest.spyOn(nativeLoop, 'repeat').mockImplementation((value, path, rounds) => {
    const loop = { rounds, start: jest.fn((done) => { loop.done = done; }), stop: jest.fn(() => loop.done?.({ finished: false })) };
    loops.push(loop);
    return loop;
  });
});
afterEach(() => jest.restoreAllMocks());

function Row({ id }) { useSharedPulse(id); return <Text>{id}</Text>; }
const Rows = ({ ids }) => ids.map((id, slot) => <Row key={slot} id={id} />); // eslint-disable-line react/no-array-index-key
const end = async (loop) => act(async () => { loop.done({ finished: true }); });

test('many rows share one pulse, and it ends', async () => {
  const view = await render(<Rows ids={['a']} />);
  expect(loops).toHaveLength(1);
  expect(loops[0].rounds).toBe(PULSE_BREATHS);
  await end(loops[0]);
  expect(loops).toHaveLength(1);
  await view.unmount();
});

test('a row that comes up while it breathes keeps it going once more', async () => {
  const view = await render(<Rows ids={['a']} />);
  await view.rerender(<Rows ids={['a', 'b']} />);
  expect(loops).toHaveLength(1);
  await end(loops[0]);
  expect(loops).toHaveLength(2);
  await end(loops[1]);
  expect(loops).toHaveLength(2);
  await view.unmount();
});

test('after it rests, the next placeholder to scroll in wakes it, a recycled row too', async () => {
  const view = await render(<Rows ids={['a']} />);
  await end(loops[0]);
  await view.rerender(<Rows ids={['z']} />);
  expect(loops).toHaveLength(2);
  await view.unmount();
});

test('it stops with the last row, and starts afresh with the next', async () => {
  const view = await render(<Rows ids={['a']} />);
  await view.unmount();
  expect(loops[0].stop).toHaveBeenCalled();
  const again = await render(<Rows ids={['b']} />);
  expect(loops).toHaveLength(2);
  await again.unmount();
});
