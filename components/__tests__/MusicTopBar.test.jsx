/**
 * The song at the top of every page: what is on it, and what each key does.
 */
import React from 'react';
import { act, fireEvent, render } from '@testing-library/react-native';

jest.mock('react-native-vector-icons/MaterialCommunityIcons', () => 'Icon');
jest.mock('expo-image', () => ({ Image: 'ExpoImage' }));
jest.mock('../../utils/haptics', () => ({ tapHaptic: jest.fn() }));
jest.mock('../../context/ThemeContext', () => ({
  useTheme: () => ({
    musicMini: 'bar',
    theme: { colors: { background: '#101010', textPrimary: '#fff', textSecondary: '#bbb', surfaceElevated: '#222', accent: '#b8b400' } },
  }),
}));
let mockPlayer;
const mockListeners = new Set();
let mockAt = { position: 30, duration: 120 };
const mockClock = {
  get: () => mockAt,
  subscribe: (fn) => { mockListeners.add(fn); return () => mockListeners.delete(fn); },
};
jest.mock('../../context/MusicPlayerContext', () => ({
  useMusicPlayer: () => mockPlayer, useMusicClock: () => mockClock,
}));
let mockBall;
jest.mock('../../context/MusicBallContext', () => ({ useMusicBall: () => mockBall }));
const mockOpen = jest.fn();
jest.mock('../../utils/useOpenPlayer', () => ({ __esModule: true, default: () => mockOpen }));

import MusicTopBar, { MUSIC_BAR_HEIGHT } from '../MusicTopBar';
import { barUp } from '../../utils/musicBarUp';

const flat = (node) => Object.assign({}, ...[].concat(node.props.style).flat().filter(Boolean));

beforeEach(() => {
  jest.clearAllMocks();
  mockListeners.clear();
  mockAt = { position: 30, duration: 120 };
  mockBall = { nowPlaying: null, setBalled: jest.fn() };
  mockPlayer = {
    activeTrack: { mediaId: '1', title: 'Help I’m Alive', artist: 'Metric', artworkUrl: 'https://pond/cover.jpg' },
    isPlaying: true, preparing: false, interrupted: false,
    togglePlayback: jest.fn(), previous: jest.fn(), next: jest.fn(), resumeInterrupted: jest.fn(),
  };
});

test('the picture, the name, and the three keys', async () => {
  const view = await render(<MusicTopBar />);
  expect(view.getByTestId('music-top-bar-cover').props.source).toEqual({ uri: 'https://pond/cover.jpg' });
  expect(view.getByText('Help I’m Alive')).toBeTruthy();
  expect(view.getByText('Metric')).toBeTruthy();
  await act(async () => { fireEvent.press(view.getByLabelText('Previous track')); });
  await act(async () => { fireEvent.press(view.getByLabelText('Pause')); });
  await act(async () => { fireEvent.press(view.getByLabelText('Next track')); });
  expect(mockPlayer.previous).toHaveBeenCalledTimes(1);
  expect(mockPlayer.togglePlayback).toHaveBeenCalledTimes(1);
  expect(mockPlayer.next).toHaveBeenCalledTimes(1);
});

// The Music page tells the bar what it knows while it is in front, and nothing
// on any other page: the bar was one line on Notes and two on Library, and
// Previous was grey on one and live on the other, for the same song.
test('the same on every page, whether the Music page is in front or not', async () => {
  mockPlayer.activeTrack = { mediaId: '1', title: 'A file', artist: 'Turtle Music' };
  const away = await render(<MusicTopBar />);
  expect(away.getByText('Audio')).toBeTruthy();
  expect(away.getByTestId('music-top-bar-previous').props.accessibilityState.disabled).toBe(false);
  mockBall = { nowPlaying: { title: 'A file', subtitle: 'Audio', canPrev: false, canNext: false }, setBalled: jest.fn() };
  const front = await render(<MusicTopBar />);
  expect(front.getByText('Audio')).toBeTruthy();
  expect(front.getByTestId('music-top-bar-previous').props.accessibilityState.disabled).toBe(false);
  expect(front.getByTestId('music-top-bar-next').props.accessibilityState.disabled).toBe(false);
});

test('exactly as tall as the room made for it, and so is every key', async () => {
  const view = await render(<MusicTopBar />);
  expect(flat(view.getByTestId('music-top-bar')).height).toBe(MUSIC_BAR_HEIGHT);
  expect(MUSIC_BAR_HEIGHT).toBeGreaterThanOrEqual(44);
});

test('no cover of its own: a note in the same square, not a hole', async () => {
  mockPlayer.activeTrack = { mediaId: '1', title: 'Voice memo' };
  const view = await render(<MusicTopBar />);
  expect(view.queryByTestId('music-top-bar-cover')).toBeNull();
  expect(view.getByText('Voice memo')).toBeTruthy();
});

test('touching the name opens the player, except in a window of its own', async () => {
  const view = await render(<MusicTopBar />);
  await act(async () => { fireEvent.press(view.getByTestId('music-top-bar-open')); });
  expect(mockOpen).toHaveBeenCalledTimes(1);
  const inside = await render(<MusicTopBar canOpen={false} />);
  await act(async () => { fireEvent.press(inside.getByTestId('music-top-bar-open')); });
  expect(mockOpen).toHaveBeenCalledTimes(1);
});

test('the way to put it away is there while paused, and only then', async () => {
  const playing = await render(<MusicTopBar />);
  expect(playing.queryByLabelText('Put the player away')).toBeNull();
  mockPlayer = { ...mockPlayer, isPlaying: false };
  barUp.set(true);
  const paused = await render(<MusicTopBar />);
  await act(async () => { fireEvent.press(paused.getByLabelText('Put the player away')); });
  expect(barUp.get()).toBe(false);
  // …and the player is waiting on the Music page, not still away as a bar.
  expect(mockBall.setBalled).toHaveBeenCalledWith(false);
});

test('a track that stopped by itself is prepared again, not only played', async () => {
  mockPlayer = { ...mockPlayer, isPlaying: false, interrupted: true };
  const view = await render(<MusicTopBar />);
  await act(async () => { fireEvent.press(view.getByLabelText('Play')); });
  expect(mockPlayer.resumeInterrupted).toHaveBeenCalledTimes(1);
  expect(mockPlayer.togglePlayback).not.toHaveBeenCalled();
});

test('the line is told by the clock, and the clock stops being heard when it goes', async () => {
  const view = await render(<MusicTopBar />);
  expect(mockListeners.size).toBe(1);
  await view.unmount();
  expect(mockListeners.size).toBe(0);
});
