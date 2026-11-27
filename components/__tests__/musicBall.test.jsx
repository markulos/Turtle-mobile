/**
 * The music ball, at the app's root.
 *
 * Mark, 2026-11-27: "make the morphed music ball appear globally across the
 * app no matter the navbar tab", and "make the music ball also collide with
 * any orchestrator message box".
 *
 * What is worth pinning here is the WIRING, because the physics already has
 * its own suite: does it appear only when it should, does it read the
 * furniture other screens registered, and does tapping it put the app back
 * where the bar lives.
 */
jest.mock('../../utils/haptics', () => ({
  impactHaptic: jest.fn(), notifyHaptic: jest.fn(), tapHaptic: jest.fn(),
}));
jest.mock('react-native-vector-icons/MaterialCommunityIcons', () => 'Icon');
jest.mock('expo-linear-gradient', () => ({ LinearGradient: 'LinearGradient' }));
jest.mock('../../services/navigationRef', () => ({ navigate: jest.fn() }));
// The real one reaches for AsyncStorage, which has no native module here.
jest.mock('../../context/ThemeContext', () => ({
  useTheme: () => ({ mode: 'dark', grain: 1, colors: { accent: '#b8b400' } }),
}));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 59, bottom: 34, left: 0, right: 0 }),
}));

import React from 'react';
import { act, render, waitFor } from '@testing-library/react-native';
import { fireGestureHandler, getByGestureTestId } from 'react-native-gesture-handler/jest-utils';
import MusicBall, { BALL_HOME_TAB } from '../MusicBall';
import { MusicBallProvider, useMusicBall } from '../../context/MusicBallContext';
import { navigate } from '../../services/navigationRef';

const mockPlayer = {
  activeTrack: { id: 'one', filename: 'Help_I_m_Alive.mp3' },
  isPlaying: true,
  preparing: false,
  position: 30,
  duration: 300,
};
jest.mock('../../context/MusicPlayerContext', () => ({
  useMusicPlayer: () => mockPlayer,
}));

/** A handle on the context from inside the provider, for driving it. */
let ctl = null;
function Probe() {
  ctl = useMusicBall();
  return null;
}

const mount = () => render(
  <MusicBallProvider>
    <Probe />
    <MusicBall />
  </MusicBallProvider>,
);

beforeEach(() => {
  ctl = null;
  navigate.mockClear();
  mockPlayer.activeTrack = { id: 'one', filename: 'Help_I_m_Alive.mp3' };
});

describe('when it is there at all', () => {
  test('NOTHING until the player has been balled', async () => {
    const view = await mount();
    expect(view.queryByTestId('music-ball')).toBeNull();
  });

  test('…and it appears the moment it is', async () => {
    const view = await mount();
    await act(async () => { ctl.setBalled(true); });
    await waitFor(() => expect(view.getByTestId('music-ball')).toBeTruthy());
    // Bars, not a transport glyph — the ball is the music where you left
    // it, not a button you press to pause.
    expect(view.getByTestId('music-ball-bars')).toBeTruthy();
  });

  test('A BALL WITH NO TRACK IS NOT A BALL', async () => {
    // Balled is sticky state; the track can end or the library can be
    // swapped out from under it. Without this the app would float an empty
    // circle nobody can get rid of.
    mockPlayer.activeTrack = null;
    const view = await mount();
    await act(async () => { ctl.setBalled(true); });
    expect(view.queryByTestId('music-ball')).toBeNull();
  });
});

describe('what it bounces off', () => {
  test('it does not morph when there is no bar on screen to morph from', async () => {
    // On every tab but the Media one there is nothing it could have come
    // out of, so it arrives on its own rather than pretending to be a
    // rectangle that is not there.
    const view = await mount();
    await act(async () => { ctl.setBalled(true); });
    expect(ctl.barRect).toBeNull();
    expect(view.getByTestId('music-ball')).toBeTruthy();
  });

  test('A SCREEN CAN REGISTER ITS OWN FURNITURE', async () => {
    // The composer does exactly this. The registry is what lets the ball
    // bounce off something it has no way to see.
    await mount();
    const composer = { left: 10, right: 380, top: 500, bottom: 640 };
    await act(async () => { ctl.publishSolid('composer', composer); });
    await waitFor(() => expect(ctl.solids).toEqual([composer]));
  });

  test('…and it goes when the screen does', async () => {
    await mount();
    await act(async () => {
      ctl.publishSolid('composer', { left: 10, right: 380, top: 500, bottom: 640 });
    });
    await waitFor(() => expect(ctl.solids).toHaveLength(1));
    await act(async () => { ctl.publishSolid('composer', null); });
    await waitFor(() => expect(ctl.solids).toEqual([]));
  });

  test('publishing the SAME rect twice does not churn the app root', async () => {
    // The composer re-renders on every keystroke. A new object identity
    // each time would re-render everything under the provider with it.
    await mount();
    const rect = { left: 10, right: 380, top: 500, bottom: 640 };
    await act(async () => { ctl.publishSolid('composer', rect); });
    const first = ctl.solids;
    await act(async () => { ctl.publishSolid('composer', { ...rect }); });
    expect(ctl.solids).toBe(first);
  });
});

describe('tapping it', () => {
  test('UN-BALLS IT AND GOES TO THE TAB THE BAR LIVES ON', async () => {
    // Tapping a chat head opens the conversation. Un-balling is what
    // restores the bar; the card does that for itself when it sees the
    // flag go false, which is why this only has to do the two things.
    const view = await mount();
    await act(async () => { ctl.setBalled(true); });
    await waitFor(() => expect(view.getByTestId('music-ball')).toBeTruthy());

    await act(async () => {
      fireGestureHandler(getByGestureTestId('music-ball-tap'), [
        { state: 2 }, { state: 4 }, { state: 5 },
      ]);
    });

    expect(navigate).toHaveBeenCalledWith(BALL_HOME_TAB);
    await waitFor(() => expect(view.queryByTestId('music-ball')).toBeNull());
  });
});
