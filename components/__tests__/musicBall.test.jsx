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
// Only the one function, by its REAL name. The previous version of this
// mock invented `navigate`, which the module does not export — so the
// component called `undefined()` on every tap and the test agreed with it.
// See 'the function it calls actually exists', below.
jest.mock('../../services/navigationRef', () => ({
  ...jest.requireActual('../../services/navigationRef'),
  navigateToTab: jest.fn(),
}));
// The real one reaches for AsyncStorage, which has no native module here.
//
// THE CONTEXT SHAPE, not a theme object. `useTheme()` returns the whole
// context and the palette is one field of it — the first version of this
// mock returned the palette, which is the same confusion the component
// itself had (it passed the context straight to `panelFrostDim`). A mock
// that agrees with the bug is how both of them shipped.
const mockTheme = { musicMini: 'ball', grain: 1, theme: { mode: 'dark', colors: { accent: '#b8b400' } } };
jest.mock('../../context/ThemeContext', () => ({ useTheme: () => mockTheme }));
const mockOpenTarget = jest.fn();
jest.mock('../../context/OpenTargetContext', () => ({
  useOpenTarget: () => ({ open: mockOpenTarget, clear: jest.fn(), pending: null }),
}));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 59, bottom: 34, left: 0, right: 0 }),
}));
/**
 * THE FRAME LOOP IS STUBBED, and only here.
 *
 * Reanimated unregisters a frame callback through a MOCKED rAF on unmount.
 * This file switches between real and fake timers (the idle fade is a
 * timeout), so a teardown queued by one test lands in another's clock and
 * runs `unregisterFrameCallback` against a registry that has already gone —
 * `Cannot set properties of undefined (setting 'startTime')`, attributed to
 * whichever test happened to be running. It moved between tests from run to
 * run, which is the tell for a harness artefact rather than a bug.
 *
 * Nothing in this file exercises the physics: the throw, the bounces and
 * the sleep all have their own suite against the pure `stepBubble`. So the
 * loop is stubbed out, the flake goes with it, and what is tested here is
 * what this file is actually about — the wiring and the fade.
 */
jest.mock('react-native-reanimated', () => {
  const actual = jest.requireActual('react-native-reanimated');
  return {
    ...actual,
    // Spreading the module loses `default`, which is `Reanimated.View` —
    // and losing that renders every animated view as `undefined`.
    __esModule: true,
    default: actual.default,
    useFrameCallback: () => ({ setActive: () => {}, isActive: false }),
  };
});

import React from 'react';
import { act, render, waitFor } from '@testing-library/react-native';
import { fireGestureHandler, getByGestureTestId } from 'react-native-gesture-handler/jest-utils';
import MusicBall, { BALL_HOME_TAB } from '../MusicBall';
import {
  IDLE_AFTER_MS, IDLE_FADE_MS, IDLE_OPACITY, ROUSE_MS, boundsFor, insideAny, obstaclesFor,
} from '../FloatingBubble';
import { dockOccupied } from '../tabBarLayout';
import { MusicBallProvider, useMusicBall } from '../../context/MusicBallContext';
import { navigateToTab } from '../../services/navigationRef';

let mockHint = false;
const mockCloseHint = jest.fn();
jest.mock('../BallHint', () => {
  const ReactLib = require('react');
  const { View: V } = require('react-native');
  return {
    __esModule: true,
    default: () => ReactLib.createElement(V, { testID: 'ball-hint' }),
    useBallHint: () => [mockHint, mockCloseHint],
  };
});

const mockPlayer = {
  togglePlayback: jest.fn(),
  activeTrack: { id: 'one', filename: 'Help_I_m_Alive.mp3' },
  isPlaying: true,
  preparing: false,
  position: 30,
  duration: 300,
};
jest.mock('../../context/MusicPlayerContext', () => ({
  useMusicPlayer: () => mockPlayer,
  useMusicProgress: () => ({ position: mockPlayer.position, duration: mockPlayer.duration }),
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
  navigateToTab.mockClear();
  mockOpenTarget.mockClear();
  mockPlayer.activeTrack = { id: 'one', filename: 'Help_I_m_Alive.mp3' };
  mockTheme.musicMini = 'ball';
  mockHint = false;
  mockCloseHint.mockClear();
  mockPlayer.togglePlayback.mockClear();
});

describe('when it is there at all', () => {
  test('ANYTHING PLAYING MEANS A BALL — it does not wait to be balled', async () => {
    // Mark, 2026-11-27: "just have the bubble show up anytime any music is
    // playing as a redundancy fallback". It used to mount on `balled`,
    // which only the vault sets, so a track started by any path the vault
    // did not publish left nothing on screen at all.
    const view = await mount();
    expect(view.getByTestId('music-ball')).toBeTruthy();
  });

  test('…and nothing when nothing is playing', async () => {
    mockPlayer.activeTrack = null;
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

    expect(navigateToTab).toHaveBeenCalledWith(BALL_HOME_TAB);
    // …and the MUSIC PAGE on it. The tab remembers whichever of Boards,
    // Music or Files you were last on, so the tab alone could land you
    // somewhere the player is not.
    expect(mockOpenTarget).toHaveBeenCalledWith({ kind: 'musicPlayer' });
    // The ball STAYS — something is still playing, and until the Music tab
    // puts a bar on screen it is the only thing saying so. It goes quiet
    // when a bar arrives, not when the flag flips.
    expect(view.getByTestId('music-ball')).toBeTruthy();
  });
});

/**
 * ── THE IDLE GHOST ───────────────────────────────────────────────────────
 *
 * Mark, 2026-11-27: "make the music bubble very close to transparent when
 * left on idle and colour again on move".
 */
describe('fading out of the way', () => {
  const opacityOf = (view) =>
    view.getByTestId('music-ball').props.jestAnimatedStyle?.value?.opacity;

  beforeEach(() => {
    jest.useFakeTimers();
    // Reanimated unregisters its frame callback through a mocked rAF on
    // UNMOUNT, so the previous test's teardown is still queued when this
    // one installs a fake clock — and advancing it then runs that
    // unregister against a registry that has already gone. Dropping what
    // is pending before the test starts is the fix; it is a harness
    // artefact, not something the ball does.
    jest.clearAllTimers();
  });
  afterEach(() => {
    jest.clearAllTimers();
    jest.useRealTimers();
  });

  test('IT ARRIVES AT FULL STRENGTH', async () => {
    const view = await mount();
    await act(async () => { ctl.setBalled(true); });
    expect(opacityOf(view)).toBeGreaterThan(0.9);
  });

  test('…and dims to a ghost once it is left alone', async () => {
    const view = await mount();
    await act(async () => { ctl.setBalled(true); });
    await act(async () => { jest.advanceTimersByTime(IDLE_AFTER_MS + IDLE_FADE_MS + 100); });
    expect(opacityOf(view)).toBeCloseTo(IDLE_OPACITY, 2);
    // A GHOST, not gone: it is the only way back to the bar, so it has to
    // stay findable.
    expect(IDLE_OPACITY).toBeGreaterThan(0.1);
  });

  test('A TOUCH BRINGS THE COLOUR BACK', async () => {
    const view = await mount();
    await act(async () => { ctl.setBalled(true); });
    await act(async () => { jest.advanceTimersByTime(IDLE_AFTER_MS + IDLE_FADE_MS + 100); });
    expect(opacityOf(view)).toBeCloseTo(IDLE_OPACITY, 2);

    // `onBegin`, so a finger landing is enough — it does not have to
    // travel far enough to count as a drag first.
    await act(async () => {
      fireGestureHandler(getByGestureTestId('music-ball-pan'), [{ state: 2 }]);
      jest.advanceTimersByTime(ROUSE_MS + 50);
    });
    expect(opacityOf(view)).toBeGreaterThan(0.9);
  });

  test('it does not dim while it is still being thrown', async () => {
    // The idle clock is longer than a throw takes to settle, so a ball
    // being bounced around does not flicker between bounces.
    const view = await mount();
    await act(async () => { ctl.setBalled(true); });
    await act(async () => { jest.advanceTimersByTime(IDLE_AFTER_MS - 200); });
    expect(opacityOf(view)).toBeGreaterThan(0.9);
  });
});

/**
 * ── THE TWO THINGS THE MOCKS HID ─────────────────────────────────────────
 *
 * Mark, 2026-11-27: "why doesn't the bubble collide with the navbar also on
 * click the app crashes".
 *
 * Both were shipped green. Each test above was true of the mock it was
 * given rather than of the app, which is the failure mode this block is
 * here to close: it asks the REAL modules the questions the mocks answered.
 */
describe('what the mocks were covering for', () => {
  test('THE NAVIGATION FUNCTION IT CALLS ACTUALLY EXISTS', () => {
    // The ball imported `navigate`; the module exports `navigateToTab`. So
    // every tap called `undefined()` and took the app down — and the mock
    // invented the missing name, so the suite was perfectly happy.
    const real = jest.requireActual('../../services/navigationRef');
    expect(typeof real.navigateToTab).toBe('function');
    expect(real.navigate).toBeUndefined();
  });

  test('THE NAVBAR RECTANGLE IS WHERE THE NAVBAR IS', () => {
    // `boundsFor` wants the room the DOCK occupies — the capsule, its float
    // gap and the home indicator — not the safe-area inset. The ball passed
    // `insets.bottom`, which is 34 where the answer is 111, and so put the
    // navbar's rectangle 77 points too low: off the bottom of the screen,
    // where nothing can ever hit it. Hence "it doesn't collide".
    const insetBottom = 34;
    const real = boundsFor({
      width: 390, height: 844, topInset: 59, dockRoom: dockOccupied(insetBottom), size: 62,
    });
    const wrong = boundsFor({
      width: 390, height: 844, topInset: 59, dockRoom: insetBottom, size: 62,
    });
    // The real bar's top edge, from the dock's own constants.
    expect(real.dock.top).toBe(844 - dockOccupied(insetBottom));
    // …and the mistake is not a rounding error, it is most of a bar.
    expect(wrong.dock.top - real.dock.top).toBeGreaterThan(60);
    // The wrong one is so low the ball can never reach it: its corner
    // cannot go past `bounds.bottom`, and the whole capsule is below that.
    expect(wrong.dock.top).toBeGreaterThan(real.bounds.bottom);
    expect(real.dock.top).toBeLessThan(real.bounds.bottom);
  });
});

/**
 * ── FURNITURE THAT IS NOT ON THE PAGE ────────────────────────────────────
 *
 * Mark, 2026-11-27: "if the orchestrator is not there on the page don't let
 * the collide hitbox be there also."
 *
 * The registry's contract, from the ball's side. The screen's half — only
 * publishing while focused — is in TurtleScreen, and the reason it has to
 * be focus and not mount is that the tab navigator keeps a screen alive
 * once it has been opened: clearing on unmount would have left the
 * composer's rect registered for the rest of the session.
 */
describe('a hitbox only exists while its furniture does', () => {
  const composer = { left: 10, right: 380, top: 500, bottom: 640 };

  test('CLEARING IT LEAVES NOTHING BEHIND', async () => {
    await mount();
    await act(async () => { ctl.publishSolid('composer', composer); });
    await waitFor(() => expect(ctl.solids).toEqual([composer]));
    await act(async () => { ctl.publishSolid('composer', null); });
    await waitFor(() => expect(ctl.solids).toEqual([]));
    // …and the ball is free to sit where the message box used to be.
    const { bounds, dock } = boundsFor({
      width: 390, height: 844, topInset: 59, dockRoom: dockOccupied(34), size: 62,
    });
    const none = obstaclesFor([dock, ...ctl.solids], 62);
    expect(none).toHaveLength(1);
    expect(insideAny({ x: 180, y: composer.top - 62 + 10 }, none)).toBe(false);
    expect(bounds.bottom).toBeGreaterThan(0);
  });

  test('…and re-registering it puts the hitbox back', async () => {
    await mount();
    await act(async () => { ctl.publishSolid('composer', composer); });
    await act(async () => { ctl.publishSolid('composer', null); });
    await act(async () => { ctl.publishSolid('composer', composer); });
    await waitFor(() => expect(ctl.solids).toEqual([composer]));
    const solid = obstaclesFor(ctl.solids, 62);
    expect(insideAny({ x: 180, y: composer.top - 62 + 10 }, solid)).toBe(true);
  });

  test('clearing one does not clear the others', async () => {
    await mount();
    await act(async () => {
      ctl.publishSolid('composer', composer);
      ctl.publishSolid('somethingElse', { left: 0, right: 90, top: 200, bottom: 260 });
    });
    await waitFor(() => expect(ctl.solids).toHaveLength(2));
    await act(async () => { ctl.publishSolid('composer', null); });
    await waitFor(() => expect(ctl.solids).toHaveLength(1));
  });
});

/**
 * ── THE SETTING THAT TURNS IT OFF ────────────────────────────────────────
 *
 * Mark, 2026-11-27: "in settings … have an option to not have the bubble
 * and simply the controls for music is just in music but by default have
 * the bubble active."
 */
describe('Settings → Music → When the player is closed', () => {
  // The default is the bar at the top since 2026-12-31 (utils/musicMini has the
  // rule for phones that answered the old switch). The ball is a choice.
  test('it is the BAR by default, read and stored under its own key', () => {
    const src = require('fs').readFileSync(
      require('path').join(__dirname, '..', '..', 'context', 'ThemeContext.js'), 'utf8',
    );
    expect(src).toContain('useState(DEFAULT_MUSIC_MINI)');
    expect(src).toContain('readMusicMini(savedMini, oldSwitch)');
  });

  test.each(['bar', 'off'])('set to %s, there is no ball however balled we are', async (mini) => {
    mockTheme.musicMini = mini;
    const view = await mount();
    await act(async () => { ctl.setBalled(true); });
    expect(view.queryByTestId('music-ball')).toBeNull();
  });

  test('…and choosing the ball brings it back', async () => {
    mockTheme.musicMini = 'ball';
    const view = await mount();
    await act(async () => { ctl.setBalled(true); });
    await waitFor(() => expect(view.getByTestId('music-ball')).toBeTruthy());
  });
});

/**
 * ── A MORPH, NOT A FADE ──────────────────────────────────────────────────
 *
 * Mark, 2026-11-27: "can you let on pull down a morph to the bubble form vs
 * fade to bubble form".
 *
 * A regression from hoisting the ball out of the card: `balled` only turns
 * true once the card has SETTLED, so the root-level ball mounted after the
 * gesture was over and all you saw was the card fading and a ball arriving.
 * The morph machinery was intact; nothing was mounted to run it.
 */
describe('mounting in time to morph', () => {
  const barRect = { x: 10, y: 602, width: 370, height: 138, radius: 28 };

  test('IT IS THERE FROM THE FIRST POINT OF THE PULL, before it is balled', async () => {
    const view = await mount();
    await act(async () => {
      ctl.publishBarRect(barRect);
      ctl.setMorphing(true);
    });
    // Not balled yet — the card has not settled — and yet here it is.
    expect(ctl.balled).toBe(false);
    await waitFor(() => expect(view.getByTestId('music-ball')).toBeTruthy());
  });

  test('…and it starts as the BAR, not as a ball', async () => {
    const view = await mount();
    // The bar exists BEFORE the pull does, which is the real order and the
    // one the morph needs: `from` has to be a rect by the time the ball
    // reads it, or it has nothing to be the shape of.
    await act(async () => { ctl.publishBarRect(barRect); });
    await act(async () => { ctl.setMorphing(true); });
    const style = view.getByTestId('music-ball').props.jestAnimatedStyle?.value;
    // morph is 0, so the animated style is the bar's rectangle — a 62pt
    // circle here would mean the morph never ran and the card merely faded.
    expect(style.width).toBeCloseTo(barRect.width, 0);
    expect(style.height).toBeCloseTo(barRect.height, 0);
    expect(style.borderRadius).toBeCloseTo(barRect.radius, 0);
  });

  test('abandoning the pull leaves it mounted but INVISIBLE', async () => {
    // It stays in the tree while a bar is on screen — that is what makes
    // the next pull start on the same frame as the finger instead of
    // waiting for a React render. At morph 0 it is sitting exactly on top
    // of that bar, so it must be drawn at nothing.
    const view = await mount();
    await act(async () => { ctl.publishBarRect(barRect); ctl.setMorphing(true); });
    await waitFor(() => expect(view.getByTestId('music-ball')).toBeTruthy());
    await act(async () => { ctl.setMorphing(false); });
    const style = view.getByTestId('music-ball').props.jestAnimatedStyle?.value;
    expect(style.opacity).toBe(0);
    // …and deaf, so it cannot swallow a tap meant for the bar underneath.
    expect(view.getByTestId('music-ball').props.pointerEvents).toBe('none');
  });

  test('…and with no bar on screen it is simply a ball again', async () => {
    // Not gone: something is still playing. With no bar to hide behind it
    // is the fallback, which is the whole point of it.
    const view = await mount();
    await act(async () => { ctl.setMorphing(true); });
    await act(async () => { ctl.setMorphing(false); });
    const style = view.getByTestId('music-ball').props.jestAnimatedStyle?.value;
    expect(style.width).toBe(62);
    expect(style.opacity).toBeGreaterThan(0);
  });

  test('with no bar on screen it does NOT pretend to morph out of one', async () => {
    // Every tab but the Media one. There is nothing it could have come
    // from, so it arrives on its own rather than growing out of thin air.
    const view = await mount();
    await act(async () => { ctl.setBalled(true); });
    const style = view.getByTestId('music-ball').props.jestAnimatedStyle?.value;
    expect(style.width).toBe(62);
    expect(style.borderRadius).toBe(31);
  });
});

/**
 * ── HOLDING IT PAUSES ────────────────────────────────────────────────────
 *
 * Mark, 2026-12-31: "have a small simple overlay showing user how and where to
 * pause with the ball". There was no way to pause with it, only to open the
 * player and pause there. A tap keeps its one meaning.
 */
describe('pausing from the ball', () => {
  const holdIt = () => act(async () => {
    fireGestureHandler(getByGestureTestId('music-ball-hold'), [{ x: 10, y: 10 }]);
  });

  test('a hold pauses, and goes nowhere', async () => {
    await mount();
    await holdIt();
    expect(mockPlayer.togglePlayback).toHaveBeenCalledTimes(1);
    expect(navigateToTab).not.toHaveBeenCalled();
  });

  test('a tap still opens the player, and pauses nothing', async () => {
    await mount();
    await act(async () => { fireGestureHandler(getByGestureTestId('music-ball-tap'), [{}]); });
    expect(navigateToTab).toHaveBeenCalledWith(BALL_HOME_TAB);
    expect(mockPlayer.togglePlayback).not.toHaveBeenCalled();
  });

  test('a screen reader has both, by name', async () => {
    const view = await mount();
    const ball = view.getByTestId('music-ball');
    expect(ball.props.accessibilityLabel).toMatch(/Opens the player/);
    expect(ball.props.accessibilityActions.map((a) => a.name)).toEqual(['activate', 'longpress']);
  });

  test('the first time, the lesson is drawn under the ball; using the ball ends it', async () => {
    mockHint = true;
    const view = await mount();
    expect(view.getByTestId('ball-hint')).toBeTruthy();
    await holdIt();
    expect(mockCloseHint).toHaveBeenCalledTimes(1);
  });
});
