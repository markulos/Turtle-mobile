/**
 * When the music bar takes 44 points from every page, and when it does not.
 */
import React from 'react';
import { Text } from 'react-native';
import { act, render } from '@testing-library/react-native';

let mockPlayer;
let mockBall;
let mockMini;
jest.mock('../../context/MusicPlayerContext', () => ({ useMusicPlayer: () => mockPlayer }));
jest.mock('../../context/MusicBallContext', () => ({ useMusicBall: () => mockBall }));
jest.mock('../../context/ThemeContext', () => ({ useTheme: () => ({ musicMini: mockMini }) }));

import { BAR_WAIT_MS, barUp, useMusicBarShown } from '../musicBarUp';

const song = { mediaId: '1', title: 'Song' };
let shown;
function Probe() { shown = useMusicBarShown(); return <Text>x</Text>; }

const settle = () => act(async () => { jest.advanceTimersByTime(BAR_WAIT_MS + 10); });

beforeEach(() => {
  jest.useFakeTimers();
  barUp.set(false);
  mockPlayer = { activeTrack: song, isPlaying: true };
  mockBall = { balled: false, nowPlaying: null };
  mockMini = 'bar';
});
afterEach(() => jest.useRealTimers());

test('something plays: the bar comes, after the page has had its moment', async () => {
  await render(<Probe />);
  expect(shown).toBe(false);
  await settle();
  expect(shown).toBe(true);
});

test('the last track, loaded again at launch and silent, is not something playing', async () => {
  mockPlayer = { activeTrack: song, isPlaying: false };
  await render(<Probe />);
  await settle();
  expect(shown).toBe(false);
});

test('pausing leaves it there: the next thing wanted is play', async () => {
  const view = await render(<Probe />);
  await settle();
  mockPlayer = { activeTrack: song, isPlaying: false };
  await view.rerender(<Probe />);
  await settle();
  expect(shown).toBe(true);
});

test('put away by hand it goes at once, and playing again brings it back', async () => {
  const view = await render(<Probe />);
  await settle();
  mockPlayer = { activeTrack: song, isPlaying: false };
  await view.rerender(<Probe />);
  await act(async () => { barUp.set(false); });
  expect(shown).toBe(false);
  mockPlayer = { activeTrack: song, isPlaying: true };
  await view.rerender(<Probe />);
  await settle();
  expect(shown).toBe(true);
});

test('on the Music page the player is on screen already, so no bar until it is closed', async () => {
  mockBall = { balled: false, nowPlaying: { title: 'Song' } };
  const view = await render(<Probe />);
  await settle();
  expect(shown).toBe(false);
  mockBall = { balled: true, nowPlaying: { title: 'Song' } };
  await view.rerender(<Probe />);
  await settle();
  expect(shown).toBe(true);
});

test('the other two choices never show it', async () => {
  for (const mini of ['ball', 'off']) {
    mockMini = mini;
    const view = await render(<Probe />);
    await settle();
    expect(shown).toBe(false);
    await view.unmount();
  }
});
