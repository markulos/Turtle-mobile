/**
 * The app-level driver for the iOS Live Activity and the completion confetti.
 * The RULES are pinned in utils/__tests__/pomodoroState.test.js; this proves
 * the wiring — that each decision reaches the right service call, once, from a
 * component that has no tab to wait for.
 */
import React from 'react';
import { Platform } from 'react-native';
import { render, waitFor } from '@testing-library/react-native';

let mockView = null;
const mockCelebrate = jest.fn();
// The TASK-linked block, already read. It used to be this component's own
// state — push-applied and rehydrated from /pomodoros/active in here — and it
// moved to the sync context on 2026-12-02 when the chat header started drawing
// the same block: two readers applying one push separately is how a timer gets
// two answers. So the driver is handed the answer now, and the reading itself
// is pinned in context/__tests__/DownloadsContext.test.jsx.
let mockFocusSession = null;
jest.mock('../../context/DownloadsContext', () => ({
  useSyncSignals: () => ({ pomodoroView: mockView, focusSession: mockFocusSession }),
}));
jest.mock('../../context/CelebrationContext', () => ({
  useCelebration: () => ({ celebrate: mockCelebrate }),
}));
// Mocked like the other two contexts rather than imported for real: this is a
// headless worker mounted bare, and ThemeContext reaches AsyncStorage at IMPORT
// time — which takes the whole suite down before a single assertion runs.
jest.mock('../../context/ThemeContext', () => ({
  useTheme: () => ({ theme: { colors: { accent: '#F97316' } } }),
}));
jest.mock('../../services/liveActivity', () => ({
  showRunning: jest.fn(),
  clear: jest.fn(),
}));

import * as liveActivity from '../../services/liveActivity';
import PomodoroLiveEffects from '../PomodoroLiveEffects';

// Real clock: the freshness window is two minutes, far longer than a test.
const NOW = Date.now();
const running = { status: 'active', mode: 'focus', totalDuration: 1500, startedAt: NOW - 100, endsAt: NOW + 1400 };
const finished = (mode = 'focus', endedAt = NOW - 1000) => ({
  status: 'completed', mode, totalDuration: 1500, startedAt: endedAt - 1500, endedAt,
});

beforeEach(() => {
  jest.clearAllMocks();
  mockView = null;
  mockFocusSession = null;
});

const show = async (view, screen) => {
  mockView = view;
  await screen.rerender(<PomodoroLiveEffects />);
};

test('a focus block watched from start to finish: countdown on the island, then the card ENDS, and confetti once', async () => {
  const screen = await render(<PomodoroLiveEffects />);
  // Nothing running at boot: the island is cleared, nothing celebrates.
  expect(liveActivity.clear).toHaveBeenCalledTimes(1);
  expect(mockCelebrate).not.toHaveBeenCalled();

  await show(running, screen);
  expect(liveActivity.showRunning).toHaveBeenCalledWith('focus', NOW + 1400, { accent: '#F97316', label: null });

  await show(finished(), screen);
  // The block is over, so the card comes off the Lock Screen — there is no
  // "done" card to dismiss any more (Mark, 2026-11-21). The completion PUSH is
  // what announces the end.
  expect(liveActivity.clear).toHaveBeenCalledTimes(2);
  expect(mockCelebrate).toHaveBeenCalledTimes(1);
  expect(mockCelebrate).toHaveBeenCalledWith({ points: 25, kind: 'pomodoro' });

  // The same completion arriving again (the pond replays on every reconnect)
  // is not a second party.
  await show(finished(), screen);
  expect(mockCelebrate).toHaveBeenCalledTimes(1);

  // Dismissed — the shared view goes null — and it stays cleared. TWO clears
  // for the whole run, not one per render: the effect depends on the CARD's
  // fields, so a replay of a completion it has already acted on tells iOS
  // nothing a second time.
  await show(null, screen);
  expect(liveActivity.clear).toHaveBeenCalledTimes(2);
  expect(liveActivity.showRunning).toHaveBeenCalledTimes(1);
});

test('a stale completion replayed on app open clears the island and earns nothing', async () => {
  mockView = finished('focus', NOW - 10 * 60 * 1000);
  await render(<PomodoroLiveEffects />);
  expect(liveActivity.clear).toHaveBeenCalledTimes(1);
  expect(mockCelebrate).not.toHaveBeenCalled();
});

test('a fresh completion the app reconnected to leaves NO card, and no confetti', async () => {
  // It was a card you had to dismiss; now the only trace of a finished block
  // on the Lock Screen is the push that announced it.
  mockView = finished('focus', NOW - 30_000);
  await render(<PomodoroLiveEffects />);
  expect(liveActivity.clear).toHaveBeenCalledTimes(1);
  expect(liveActivity.showRunning).not.toHaveBeenCalled();
  expect(mockCelebrate).not.toHaveBeenCalled();
});

test('a break that runs out ends its card too, and earns nothing', async () => {
  const screen = await render(<PomodoroLiveEffects />);
  await show({ ...running, mode: 'break' }, screen);
  await show(finished('break'), screen);
  expect(liveActivity.clear).toHaveBeenCalledTimes(2);
  expect(mockCelebrate).not.toHaveBeenCalled();
});

test('off iOS the island is never touched, but confetti still fires', async () => {
  const os = Platform.OS;
  Platform.OS = 'android';
  try {
    const screen = await render(<PomodoroLiveEffects />);
    await show(running, screen);
    await show(finished(), screen);
    expect(liveActivity.showRunning).not.toHaveBeenCalled();
    expect(liveActivity.clear).not.toHaveBeenCalled();
    expect(mockCelebrate).toHaveBeenCalledTimes(1);
  } finally {
    Platform.OS = os;
  }
});

test('the card is started in the account\'s own colour', async () => {
  // The bar takes the accent; the ink and the background are the service's own
  // (a Lock Screen card has to be legible whatever colour somebody picked).
  const screen = await render(<PomodoroLiveEffects />);
  await show(running, screen);
  expect(liveActivity.showRunning).toHaveBeenCalledWith('focus', running.endsAt, { accent: '#F97316', label: null });
});

describe('a TASK-linked block', () => {
  // Mark, 2026-11-22: "why when there's a task associated to the focus session
  // the live activity widget does not show?" Because it travels on the other
  // channel — socket `focus:changed` and GET /pomodoros/active — and this
  // driver only ever watched the pond's own timer.
  //
  // READING that channel is the context's job now (and is tested there). What
  // is still this component's, and is what Mark's question was actually about,
  // is that the block reaches the Lock Screen at all once it has been read.
  const session = (over = {}) => ({
    id: 'tp-1', taskId: 't-42', taskTitle: 'Finish the tax folder', mode: 'focus',
    startedAt: NOW - 60_000, endsAt: NOW + 14 * 60_000, durationMinutes: 25, ...over,
  });

  test('puts a card up, with the TASK on it', async () => {
    mockFocusSession = session();
    await render(<PomodoroLiveEffects />);
    await waitFor(() => expect(liveActivity.showRunning).toHaveBeenCalled());
    const [mode, endsAt, opts] = liveActivity.showRunning.mock.calls[0];
    expect(mode).toBe('focus');
    expect(endsAt).toBe(NOW + 14 * 60_000);
    expect(opts.label).toBe('Finish the tax folder');
  });

  test('nothing read means nothing on the Lock Screen', async () => {
    await render(<PomodoroLiveEffects />);
    await waitFor(() => expect(liveActivity.clear).toHaveBeenCalled());
    expect(liveActivity.showRunning).not.toHaveBeenCalled();
  });

  test('an already-elapsed block is not a card', async () => {
    mockFocusSession = session({ startedAt: NOW - 60 * 60_000, endsAt: NOW - 1000 });
    await render(<PomodoroLiveEffects />);
    await waitFor(() => expect(liveActivity.clear).toHaveBeenCalled());
    expect(liveActivity.showRunning).not.toHaveBeenCalled();
  });

  test('the TASK wins over the pond timer, because it knows what you are on', async () => {
    mockView = running;
    mockFocusSession = session();
    await render(<PomodoroLiveEffects />);
    await waitFor(() => {
      const last = liveActivity.showRunning.mock.calls.at(-1);
      expect(last && last[2].label).toBe('Finish the tax folder');
    });
  });
});
