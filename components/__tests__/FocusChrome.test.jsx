/**
 * ── THE ROOM THE FOCUS BAR TAKES ─────────────────────────────────────────
 *
 * Mark, 2026-12-09: a full-width countdown between the safe zone and the top
 * of any page, and "let the pages in the app adjust for the reveal of this top
 * header height."
 *
 * The band itself is pinned next door (FocusTopBar.test.jsx). What is pinned
 * HERE is the part no screenshot would catch and no screen was edited for: the
 * top safe-area inset every page in the app reads to clear the status bar grows
 * by exactly the bar's height while a block is running, and by nothing at all
 * when one is not.
 *
 * It is a render test rather than a scan because the mechanism is a CONTEXT
 * OVERRIDE, and the only honest way to ask whether a page would come down is to
 * be a page and read the hook.
 */
import React from 'react';
import { Animated, Text } from 'react-native';
import { act, fireEvent, render } from '@testing-library/react-native';
import { SafeAreaInsetsContext, useSafeAreaInsets } from 'react-native-safe-area-context';

jest.mock('react-native-vector-icons/MaterialCommunityIcons', () => 'Icon');
jest.mock('../../utils/haptics', () => ({ notifyHaptic: jest.fn(), tapHaptic: jest.fn() }));

let mockView = null;
let mockFocusSession = null;
jest.mock('../../context/DownloadsContext', () => ({
  useSyncSignals: () => ({ pomodoroView: mockView, focusSession: mockFocusSession }),
}));
const mockPost = jest.fn(async () => ({}));
jest.mock('../../context/ServerContext', () => ({
  useServer: () => ({ api: { post: mockPost } }),
}));
// Mocked rather than imported for real: ThemeContext reaches AsyncStorage at
// IMPORT time, which takes the whole suite down before an assertion runs.
jest.mock('../../context/ThemeContext', () => ({
  useTheme: () => ({
    theme: {
      mode: 'dark',
      colors: {
        background: '#101010', textPrimary: '#fff', textSecondary: '#bbb', textMuted: '#888',
      },
    },
  }),
}));

let mockMusicOn = false;
let mockMusicDock = false;
jest.mock('../../utils/musicBarUp', () => ({
  useMusicBarPlace: () => (mockMusicOn ? 'top' : mockMusicDock ? 'dock' : null),
}));
jest.mock('../MusicTopBar', () => {
  const ReactLib = require('react');
  const { Text: T } = require('react-native');
  return {
    __esModule: true,
    MUSIC_BAR_HEIGHT: 44,
    default: ({ canOpen = true }) => ReactLib.createElement(T, { testID: 'music-top-bar' }, String(canOpen)),
  };
});

import FocusChrome from '../FocusChrome';
import { OutsideChrome, useChromeRoom, useDockInset, useScreenInsets } from '../../utils/focusChromeShare';
import { DOCK_BAR_ROOM, dockBarRoom } from '../../utils/dockBar';
import { frontHeader } from '../../utils/frontHeader';
import FocusBarOverlay from '../FocusBarOverlay';
import { FOCUS_BAR_HEIGHT } from '../FocusTopBar';

/** A phone with a Dynamic Island, and a home-indicator bar at the foot. */
const PHONE = { top: 59, right: 0, bottom: 34, left: 0 };

const NOW = Date.now();
const running = (mode = 'focus') => ({
  status: 'active', mode, totalDuration: 1500, startedAt: NOW - 100, endsAt: NOW + 1_400_000,
});

/** A page: it clears the hood the way every page in this app does. */
let seen = null;
function Page() {
  seen = useSafeAreaInsets();
  return <Text testID="page">page</Text>;
}

const mount = () => render(
  <SafeAreaInsetsContext.Provider value={PHONE}>
    <FocusChrome><Page /></FocusChrome>
  </SafeAreaInsetsContext.Provider>,
);

beforeEach(() => {
  jest.clearAllMocks();
  mockView = null;
  mockFocusSession = null;
  mockMusicOn = false;
  mockMusicDock = false;
  seen = null;
});

describe('what a page is told the hood is', () => {
  test('nothing running — the phone\'s own inset, untouched', async () => {
    await mount();
    expect(seen).toEqual(PHONE);
  });

  test('a block running — the hood is taller by exactly the bar', async () => {
    mockView = running();
    await mount();
    expect(seen.top).toBe(PHONE.top + FOCUS_BAR_HEIGHT);
  });

  /**
   * The dock reads `bottom`, and it is not moving. A bar at the top that also
   * nudged the floating tab bar would be two changes for one ask — and the
   * dock's clearance is measured against the home indicator, not against this.
   */
  test('…and nothing else about the inset moves', async () => {
    mockView = running();
    await mount();
    expect(seen.bottom).toBe(PHONE.bottom);
    expect(seen.left).toBe(PHONE.left);
    expect(seen.right).toBe(PHONE.right);
  });

  /**
   * ANY type of focus session, which is the clause that shipped broken once
   * (Mark, 2026-11-22). A task-linked block arrives on a different channel
   * from the pond's own pomodoro and has to move the pages just the same.
   */
  test('a TASK-LINKED block moves the pages too', async () => {
    mockFocusSession = {
      mode: 'focus', startedAt: NOW - 1000, endsAt: NOW + 1_400_000, taskTitle: 'SGSA — Washroom schedules',
    };
    const view = await mount();
    expect(seen.top).toBe(PHONE.top + FOCUS_BAR_HEIGHT);
    expect(view.getByTestId('focus-top-bar-detail').props.children).toBe('SGSA — Washroom schedules');
  });
});

describe('the bar itself', () => {
  test('it is drawn while a block runs, and not before', async () => {
    const idle = await mount();
    expect(idle.queryByTestId('focus-top-bar')).toBeNull();

    mockView = running();
    const live = await mount();
    expect(live.getByTestId('focus-top-bar')).toBeTruthy();
  });

  /**
   * It sits in the band BELOW the hood — between the safe zone and the top of
   * the page, which is where it was asked for. The page starts a bar's height
   * further down, so the two cannot overlap.
   */
  test('it is parked at the real top inset, under the status bar', async () => {
    mockView = running();
    const view = await mount();
    const style = [].concat(view.getByTestId('focus-chrome-bar').props.style).filter(Boolean);
    expect(style.some((s) => s.top === PHONE.top)).toBe(true);
  });

  /**
   * Stop goes through `/pomodoro/stop` and not the `pomodoro-stop` socket emit
   * — that emit only ever reached the pond's OWN pomodoro, so on a task-linked
   * block the key was dead. The route cancels whichever timer is live.
   */
  test('Stop ends whichever block is live', async () => {
    mockView = running();
    const view = await mount();
    // AWAITED: an un-awaited act leaves React's scope open and every later
    // render in the file quietly returns nothing.
    await act(async () => { fireEvent.press(view.getByTestId('focus-top-bar-stop')); });
    expect(mockPost).toHaveBeenCalledWith('/pomodoro/stop', {});
  });
});

/**
 * A page presented as a `Modal` is in its own native root, above everything
 * the app-level band can reach — but it clears the hood from the same grown
 * inset, so without a band of its own it would hold 40pt open for a countdown
 * nobody can see. EdgeSwipePage's modal form renders this.
 */
describe('the band inside a page that has its own native root', () => {
  const inChrome = (node) => render(
    <SafeAreaInsetsContext.Provider value={PHONE}>
      <FocusChrome>{node}</FocusChrome>
    </SafeAreaInsetsContext.Provider>,
  );

  test('it draws the same block, parked at the real top of the screen', async () => {
    mockView = running('break');
    const view = await inChrome(<FocusBarOverlay />);
    const overlay = view.getByTestId('focus-bar-overlay');
    expect([].concat(overlay.props.style).filter(Boolean).some((s) => s.top === PHONE.top)).toBe(true);
    // One block, one reading: the modal's copy says what the app's copy says.
    expect(view.getAllByTestId('focus-top-bar-mode').map((n) => n.props.children))
      .toEqual(['BREAK', 'BREAK']);
  });

  test('nothing running, nothing drawn', async () => {
    const view = await inChrome(<FocusBarOverlay />);
    expect(view.queryByTestId('focus-bar-overlay')).toBeNull();
  });

  /**
   * Rendered with no FocusChrome above it — a page mounted bare in a test, or
   * one day somewhere the chrome does not reach. "No block" is the honest
   * answer, and it must not be a crash.
   */
  test('no chrome above it is not a crash', async () => {
    mockView = running();
    const bare = await render(<FocusBarOverlay />);
    expect(bare.toJSON()).toBeNull();
  });
});

/**
 * Mark, 2026-12-11, on an iPhone 13: with a block running, a page whose header
 * collapses on scroll (Profile) showed its rows in the status-bar strip ABOVE
 * the band as well as below it, so the countdown floated in the middle of the
 * list. The band's ground is the page's background, and so is the strip over
 * it now, in both of the band's mounts.
 */
describe('the strip between the band and the top of the screen', () => {
  const flat = (node) => Object.assign({}, ...[].concat(node.props.style).filter(Boolean));

  test('it is filled, in the band\'s own ground, the height of the real hood', async () => {
    mockView = running();
    const view = await mount();
    const hood = flat(view.getByTestId('focus-chrome-hood'));
    expect(hood.top).toBe(0);
    expect(hood.height).toBe(PHONE.top);
    expect(hood.backgroundColor).toBe('#101010');
  });

  test('it takes no touches, and it is not there with no block', async () => {
    const idle = await mount();
    expect(idle.queryByTestId('focus-chrome-hood')).toBeNull();

    mockView = running();
    const live = await mount();
    expect(live.getByTestId('focus-chrome-hood').props.pointerEvents).toBe('none');
  });

  test('a page in its own native root gets the same strip', async () => {
    mockView = running();
    const view = await render(
      <SafeAreaInsetsContext.Provider value={PHONE}>
        <FocusChrome><FocusBarOverlay /></FocusChrome>
      </SafeAreaInsetsContext.Provider>,
    );
    const hood = flat(view.getByTestId('focus-bar-overlay-hood'));
    expect(hood.top).toBe(0);
    expect(hood.height).toBe(PHONE.top);
    expect(hood.backgroundColor).toBe('#101010');
  });
});

/**
 * Mark, 2026-12-31: the closed player is "a bar on the top similar to focus
 * bar", with "the margins for focus on every page and the new music top header"
 * right. One number for both, added up in one place.
 */
describe('the song stands there too', () => {
  const flat = (node) => Object.assign({}, ...[].concat(node.props.style).filter(Boolean));

  test('music alone: every page comes down by the music bar', async () => {
    mockMusicOn = true;
    const view = await mount();
    expect(seen.top).toBe(PHONE.top + 44);
    expect(seen.bottom).toBe(PHONE.bottom);
    expect(view.getByTestId('music-top-bar')).toBeTruthy();
    expect(view.getByTestId('focus-chrome-hood')).toBeTruthy();
    expect(view.queryByTestId('focus-top-bar')).toBeNull();
  });

  /**
   * Mark, 2026-12-31: a bar over the dock, and "ensure when on that pages and
   * tabs scroll to make space for it". The top does not move for it.
   */
  test('over the dock: no page comes down, and every page gets its room at the bottom', async () => {
    mockMusicDock = true;
    let room = null;
    let foot = null;
    function Foot() { room = useChromeRoom(); foot = useDockInset(); return <Page />; }
    const view = await render(
      <SafeAreaInsetsContext.Provider value={PHONE}>
        <FocusChrome><Foot /></FocusChrome>
      </SafeAreaInsetsContext.Provider>,
    );
    expect(seen).toEqual(PHONE);
    expect(room).toEqual({ rise: 0, below: DOCK_BAR_ROOM });
    expect(foot).toBe(PHONE.bottom + DOCK_BAR_ROOM);
    // What floats over the whole app is told as well.
    expect(dockBarRoom.get()).toBe(DOCK_BAR_ROOM);
    expect(view.queryByTestId('music-top-bar')).toBeNull();
  });

  test('at the top it goes up with the header in front, and no further than itself', async () => {
    jest.useFakeTimers();
    try {
      mockMusicOn = true;
      const hidden = new Animated.Value(0);
      const view = await mount();
      // The phone moves it without React; here a render reads where it is.
      const lift = async () => {
        await view.rerender(
          <SafeAreaInsetsContext.Provider value={PHONE}><FocusChrome><Page /></FocusChrome></SafeAreaInsetsContext.Provider>,
        );
        return flat(view.getByTestId('music-chrome-ride')).transform[0].translateY;
      };
      expect(await lift()).toBeCloseTo(0);
      let leave;
      await act(async () => { leave = frontHeader.enter({}, hidden); });
      await act(async () => { jest.advanceTimersByTime(400); });
      await act(async () => { hidden.setValue(20); jest.advanceTimersByTime(32); });
      expect(await lift()).toBeCloseTo(-20);
      await act(async () => { hidden.setValue(146); jest.advanceTimersByTime(32); });
      expect(await lift()).toBeCloseTo(-44);
      // The calendar, or a page that says nothing: it stays out.
      await act(async () => { leave(); });
      await act(async () => { jest.advanceTimersByTime(400); });
      expect(await lift()).toBeCloseTo(0);
    } finally { jest.useRealTimers(); }
  });

  // A page that took the new top only once it was opened went blank on the iPhone and stayed so.
  test('the tabs behind are not held back: nothing stands between the chrome and a page', () => {
    const app = require('fs').readFileSync('App.js', 'utf8');
    expect(app).not.toMatch(/screenLayout=/);
  });

  test('a block and a song: room for both, one under the other', async () => {
    mockMusicOn = true;
    mockView = running();
    const view = await mount();
    expect(seen.top).toBe(PHONE.top + FOCUS_BAR_HEIGHT + 44);
    // The box over the pages is empty in places, and must not take touches there.
    expect(view.getByTestId('music-chrome-bar').props.pointerEvents).toBe('box-none');
  });

  test('a page in a window of its own draws both, the song under the block', async () => {
    mockMusicOn = true;
    mockView = running();
    const view = await render(
      <SafeAreaInsetsContext.Provider value={PHONE}>
        <FocusChrome><FocusBarOverlay /></FocusChrome>
      </SafeAreaInsetsContext.Provider>,
    );
    expect(flat(view.getByTestId('music-bar-overlay')).top).toBe(PHONE.top + FOCUS_BAR_HEIGHT);
    // The player would open under this window, so there the name is only a name.
    expect(view.getAllByTestId('music-top-bar').map((n) => n.props.children)).toEqual(['false', 'true']);
  });

  test('…and the song alone sits right under the clock', async () => {
    mockMusicOn = true;
    const view = await render(
      <SafeAreaInsetsContext.Provider value={PHONE}>
        <FocusChrome><FocusBarOverlay /></FocusChrome>
      </SafeAreaInsetsContext.Provider>,
    );
    expect(flat(view.getByTestId('music-bar-overlay')).top).toBe(PHONE.top);
    expect(view.queryByTestId('focus-bar-overlay')).toBeNull();
  });

  /**
   * The photo viewer is a window that draws no bars. It read the grown number
   * all the same, and its top keys sat 40 points too low during a focus block.
   */
  test('a window that draws no bars leaves no room for them', async () => {
    mockMusicOn = true;
    mockView = running();
    let own = null;
    function Outside() { own = useScreenInsets(); return null; }
    await render(
      <SafeAreaInsetsContext.Provider value={PHONE}>
        <FocusChrome><Outside /><OutsideChrome><Page /></OutsideChrome></FocusChrome>
      </SafeAreaInsetsContext.Provider>,
    );
    expect(own).toEqual(PHONE);
    expect(seen).toEqual(PHONE);
  });
});
