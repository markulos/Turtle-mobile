/**
 * When a music bar takes room from every page, and at which end.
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

import { BAR_WAIT_MS, barUp, useMusicBarPlace } from '../musicBarUp';

const song = { mediaId: '1', title: 'Song' };
let place;
function Probe() { place = useMusicBarPlace(); return <Text>x</Text>; }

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
  expect(place).toBe(null);
  await settle();
  expect(place).toBe('top');
});

test('the last track, loaded again at launch and silent, is not something playing', async () => {
  mockPlayer = { activeTrack: song, isPlaying: false };
  await render(<Probe />);
  await settle();
  expect(place).toBe(null);
});

test('pausing leaves it there: the next thing wanted is play', async () => {
  const view = await render(<Probe />);
  await settle();
  mockPlayer = { activeTrack: song, isPlaying: false };
  await view.rerender(<Probe />);
  await settle();
  expect(place).toBe('top');
});

test('put away by hand it goes at once, and playing again brings it back', async () => {
  const view = await render(<Probe />);
  await settle();
  mockPlayer = { activeTrack: song, isPlaying: false };
  await view.rerender(<Probe />);
  await act(async () => { barUp.set(false); });
  expect(place).toBe(null);
  mockPlayer = { activeTrack: song, isPlaying: true };
  await view.rerender(<Probe />);
  await settle();
  expect(place).toBe('top');
});

test('on the Music page the player is on screen already, so no bar until it is closed', async () => {
  mockBall = { balled: false, nowPlaying: { title: 'Song' } };
  const view = await render(<Probe />);
  await settle();
  expect(place).toBe(null);
  mockBall = { balled: true, nowPlaying: { title: 'Song' } };
  await view.rerender(<Probe />);
  await settle();
  expect(place).toBe('top');
});

test('the other two choices never show it', async () => {
  for (const mini of ['ball', 'off']) {
    mockMini = mini;
    const view = await render(<Probe />);
    await settle();
    expect(place).toBe(null);
    await view.unmount();
  }
});

/** Mark, 2026-12-31: the bar over the dock, which is what a phone has by default. */
describe('over the dock', () => {
  beforeEach(() => { mockMini = 'dock'; });

  test('it is there at once: the press that starts a song is answered by it', async () => {
    await render(<Probe />);
    expect(place).toBe('dock');
  });

  test('the silent track of a new launch shows nothing on a page that is not Library', async () => {
    mockPlayer = { activeTrack: song, isPlaying: false };
    await render(<Probe />);
    await settle();
    expect(place).toBe(null);
  });

  test('…and is the player in Library, where it is taken up again, put away or not', async () => {
    mockPlayer = { activeTrack: song, isPlaying: false };
    mockBall = { balled: false, nowPlaying: { title: 'Song' } };
    const view = await render(<Probe />);
    expect(place).toBe(null);          // the page arrives first
    await settle();
    expect(place).toBe('dock');
    mockBall = { balled: false, nowPlaying: null };
    await view.rerender(<Probe />);
    await settle();
    expect(place).toBe(null);
  });

  test('no song, no bar', async () => {
    mockPlayer = { activeTrack: null, isPlaying: false };
    mockBall = { balled: false, nowPlaying: { title: null } };
    await render(<Probe />);
    await settle();
    expect(place).toBe(null);
  });
});
