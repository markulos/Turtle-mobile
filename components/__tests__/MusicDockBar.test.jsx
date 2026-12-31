/**
 * What is playing, over the dock: what is on it, how it gets small, and that it
 * is never in the way.
 */
import React from 'react';
import { act, fireEvent, render } from '@testing-library/react-native';

jest.mock('react-native-vector-icons/MaterialCommunityIcons', () => 'Icon');
jest.mock('expo-image', () => ({ Image: 'ExpoImage' }));
jest.mock('../../utils/haptics', () => ({ tapHaptic: jest.fn() }));
jest.mock('react-native-safe-area-context', () => {
  const ReactLib = require('react');
  return {
    SafeAreaInsetsContext: ReactLib.createContext(null),
    useSafeAreaInsets: () => ({ top: 59, right: 0, bottom: 34, left: 0 }),
  };
});
jest.mock('react-native-gesture-handler', () => {
  const chain = () => {
    const g = { fns: {} };
    ['activeOffsetY', 'failOffsetX', 'runOnJS'].forEach((name) => { g[name] = () => g; });
    g.onEnd = (fn) => { g.fns.end = fn; mockFlick = fn; return g; };
    return g;
  };
  return { Gesture: { Pan: chain }, GestureDetector: ({ children }) => children };
});
let mockFlick;
jest.mock('../../context/ThemeContext', () => ({
  useTheme: () => ({
    musicMini: 'dock',
    theme: {
      mode: 'dark',
      colors: {
        background: '#000', textPrimary: '#fff', textSecondary: '#bbb', surface: '#111',
        surfaceElevated: '#222', border: '#333', accent: '#b8b400',
      },
    },
  }),
}));
let mockHidden = false;
jest.mock('../../context/ChromeContext', () => ({ useChrome: () => ({ dockHidden: mockHidden }) }));
let mockPlayer;
jest.mock('../../context/MusicPlayerContext', () => ({
  useMusicPlayer: () => mockPlayer,
  useMusicClock: () => ({ get: () => ({ position: 30, duration: 120 }), subscribe: () => () => {} }),
}));
let mockBall;
jest.mock('../../context/MusicBallContext', () => ({ useMusicBall: () => mockBall }));
const mockOpen = jest.fn();
jest.mock('../../utils/useOpenPlayer', () => ({ __esModule: true, default: () => mockOpen }));

import MusicDockBar from '../MusicDockBar';
import { dockOccupied } from '../tabBarLayout';
import { barTucked, DOCK_BAR_GAP, DOCK_BAR_H, DOCK_BAR_ROOM } from '../../utils/dockBar';
import { ChromeRoomContext } from '../../utils/focusChromeShare';
import { barUp } from '../../utils/musicBarUp';

const flat = (node) => Object.assign({}, ...[].concat(node.props.style).flat(3).filter(Boolean));
const tree = (props = {}, below = DOCK_BAR_ROOM) => (
  <ChromeRoomContext.Provider value={{ rise: 0, below }}>
    <MusicDockBar tab={0} {...props} />
  </ChromeRoomContext.Provider>
);

beforeEach(() => {
  jest.useFakeTimers();
  jest.clearAllMocks();
  mockHidden = false;
  mockBall = { nowPlaying: null, setBalled: jest.fn() };
  mockPlayer = {
    activeTrack: { mediaId: '1', title: 'Help I’m Alive', artist: 'Metric', artworkUrl: 'https://pond/cover.jpg' },
    isPlaying: true, preparing: false, interrupted: false,
    togglePlayback: jest.fn(), previous: jest.fn(), next: jest.fn(), resumeInterrupted: jest.fn(),
  };
  barTucked.set(false);
});
afterEach(() => jest.useRealTimers());

test('the picture, the name, and the three keys', async () => {
  const view = await render(tree());
  expect(view.getByTestId('music-dock-bar-cover').props.source).toEqual({ uri: 'https://pond/cover.jpg' });
  expect(view.getByText('Metric')).toBeTruthy();
  await act(async () => { fireEvent.press(view.getByLabelText('Previous track')); });
  await act(async () => { fireEvent.press(view.getByLabelText('Pause')); });
  await act(async () => { fireEvent.press(view.getByLabelText('Next track')); });
  expect(mockPlayer.previous).toHaveBeenCalledTimes(1);
  expect(mockPlayer.togglePlayback).toHaveBeenCalledTimes(1);
  expect(mockPlayer.next).toHaveBeenCalledTimes(1);
  await act(async () => { fireEvent.press(view.getByTestId('music-dock-bar-open')); });
  expect(mockOpen).toHaveBeenCalledTimes(1);
});

test('it stands on the dock, in exactly the room the pages leave', async () => {
  const view = await render(tree());
  const place = flat(view.getByTestId('music-dock-bar'));
  expect(place.bottom).toBe(dockOccupied(34) + DOCK_BAR_GAP);
  expect(place.height + DOCK_BAR_GAP).toBe(DOCK_BAR_ROOM);
  // Between the keys and beside them the page is still the page.
  expect(view.getByTestId('music-dock-bar').props.pointerEvents).toBe('box-none');
  ['previous', 'toggle', 'next'].forEach((key) => {
    const box = flat(view.getByTestId(`music-dock-bar-${key}`));
    expect(box.width).toBeGreaterThanOrEqual(44);
    expect(box.height).toBeGreaterThanOrEqual(44);
  });
  expect(DOCK_BAR_H).toBeGreaterThanOrEqual(44);
});

test('no room, no bar; and it leaves after it has faded', async () => {
  const view = await render(tree({}, 0));
  expect(view.queryByTestId('music-dock-bar')).toBeNull();
  await view.rerender(tree());
  expect(view.getByTestId('music-dock-bar')).toBeTruthy();
  await view.rerender(tree({}, 0));
  expect(view.getByTestId('music-dock-bar')).toBeTruthy();
  await act(async () => { jest.advanceTimersByTime(400); });
  expect(view.queryByTestId('music-dock-bar')).toBeNull();
});

test('small, only the small pill can be touched; a tap on it brings the keys back', async () => {
  const view = await render(tree());
  await act(async () => { barTucked.set(true); });
  await act(async () => { jest.advanceTimersByTime(300); });
  const full = () => view.getByTestId('music-dock-bar-full', { includeHiddenElements: true });
  expect(full().props.pointerEvents).toBe('none');
  const lip = view.getByTestId('music-dock-bar-lip');
  // 24 drawn, 44 to touch.
  expect(flat(lip).height + lip.props.hitSlop.top + lip.props.hitSlop.bottom).toBeGreaterThanOrEqual(43);
  await act(async () => { fireEvent.press(lip); });
  await act(async () => { jest.advanceTimersByTime(300); });
  expect(barTucked.get()).toBe(false);
  expect(full().props.pointerEvents).toBe('auto');
});

test('another tab starts with the bar out', async () => {
  const view = await render(tree());
  await act(async () => { barTucked.set(true); });
  await view.rerender(tree({ tab: 3 }));
  expect(barTucked.get()).toBe(false);
});

test('flicked up it opens the player, down it gets small, sideways neither', async () => {
  await render(tree());
  // It crosses from the gesture's thread, which here is a microtask.
  const flick = (e) => act(async () => { mockFlick(e); jest.runAllTicks(); });
  await flick({ translationY: -40, velocityY: -100 });
  expect(mockOpen).toHaveBeenCalledTimes(1);
  await flick({ translationY: 4, velocityY: 20 });
  expect(barTucked.get()).toBe(false);
  await flick({ translationY: 40, velocityY: 100 });
  expect(barTucked.get()).toBe(true);
  expect(mockOpen).toHaveBeenCalledTimes(1);
});

test('a × while it is paused, except in Library, where the player stays anyway', async () => {
  const playing = await render(tree());
  expect(playing.queryByTestId('music-dock-bar-close')).toBeNull();
  mockPlayer = { ...mockPlayer, isPlaying: false };
  const paused = await render(tree());
  barUp.set(true);
  await act(async () => { fireEvent.press(paused.getByTestId('music-dock-bar-close')); });
  expect(barUp.get()).toBe(false);
  mockBall = { nowPlaying: { title: 'Help I’m Alive' }, setBalled: jest.fn() };
  const home = await render(tree());
  expect(home.queryByTestId('music-dock-bar-close')).toBeNull();
});

test('it goes with the dock when a page takes the dock away', async () => {
  mockHidden = true;
  const view = await render(tree());
  expect(flat(view.getByTestId('music-dock-bar', { includeHiddenElements: true })).display).toBe('none');
});
