import React from 'react';
import fs from 'fs';
import path from 'path';
import { act, render, fireEvent } from '@testing-library/react-native';

import FocusLogMessage from '../FocusLogMessage';
import { focusLogLine } from '../../../../utils/focusLog';

/**
 * ── THE LINE A FINISHED BLOCK LEAVES ────────────────────────────────────
 *
 * Mark, 2026-12-04: "let it just be a message in the main chat that has
 * buttons that bring you to the planner focus tab".
 *
 * What is held here is the shape, because the shape IS the request. The
 * thing this replaced was a card with a Dismiss on it, pinned above the
 * composer and therefore over the Claude console; the next person to touch
 * this will reach for a card, because every other thing in a chat is one.
 */
jest.mock('../../../../utils/haptics', () => ({
  tapHaptic: jest.fn(), impactHaptic: jest.fn(), notifyHaptic: jest.fn(),
}));

const theme = {
  mode: 'dark',
  colors: new Proxy({}, { get: () => '#888888' }),
};

const AT = new Date('2026-12-04T09:59:00').getTime();
const line = focusLogLine(
  { status: 'completed', mode: 'break', totalDuration: 300, startedAt: AT - 300000, endedAt: AT },
  AT,
);

const show = async (props = {}) => render(
  <FocusLogMessage line={line} theme={theme} {...props} />,
);

describe('a finished block in the transcript', () => {
  test('reads as a log: what happened, how long, and the clock', async () => {
    const view = await show();
    expect(view.getByText('Break completed')).toBeTruthy();
    expect(view.getByText(/5 min · /)).toBeTruthy();
    // The timestamp is the point — "appear in the main chat as a timestamp log".
    expect(view.getByText(line.at)).toBeTruthy();
  });

  test('offers both ways on, and hands each mode to the caller', async () => {
    const onPick = jest.fn();
    const view = await show({ onPick });

    await act(async () => { fireEvent.press(view.getByTestId('focus-log-focus')); });
    expect(onPick).toHaveBeenLastCalledWith('focus');

    await act(async () => { fireEvent.press(view.getByTestId('focus-log-break')); });
    expect(onPick).toHaveBeenLastCalledWith('break');
  });

  test('nothing to draw is nothing drawn, not a half-empty row', async () => {
    const view = await render(<FocusLogMessage line={null} theme={theme} />);
    expect(view.queryByTestId('focus-log-message')).toBeNull();
  });

  /**
   * ── IT IS NOT A CARD, AND IT HAS NO DISMISS ───────────────────────────
   *
   * Both halves of what was wrong with the thing it replaced. A Dismiss is
   * what made the old one chrome rather than content — you got rid of it and
   * then there was no record the block had ever happened. And it is in the
   * LIST, so the Claude console covers it like it covers every other message,
   * instead of being stacked on top of the console in the dock.
   */
  test('no Dismiss, and no bubble to dismiss', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'FocusLogMessage.jsx'), 'utf8');
    const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    expect(code).not.toMatch(/Dismiss/i);
    expect(code).not.toMatch(/onDismiss/);
    // A ruled row, not a filled card: no backgroundColor and no borderRadius
    // on the row itself.
    const row = code.match(/row: \{[\s\S]*?\n {4}\},/)[0];
    expect(row).not.toMatch(/backgroundColor/);
    expect(row).toMatch(/borderTopWidth: StyleSheet\.hairlineWidth/);
  });

  /** The keys navigate; they must never start a block from here. A tap that
   *  silently began twenty-five minutes is a tap you cannot take back. */
  test('the keys start nothing', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'FocusLogMessage.jsx'), 'utf8');
    expect(src).not.toMatch(/\bstart\(/i);
    expect(src).not.toMatch(/pomodoro\./);
  });
});

/**
 * The card this replaced is GONE, not merely unused — a 280pt component with
 * a Dismiss on it, sitting in the dock, is exactly what somebody re-mounts
 * while looking for "where did the timer card go".
 */
describe('the dock card it replaced', () => {
  const chat = fs.readFileSync(path.join(__dirname, '..', '..', 'index.jsx'), 'utf8');

  test('the component file is deleted', () => {
    expect(fs.existsSync(path.join(__dirname, '..', 'TimerMessage.jsx'))).toBe(false);
  });

  test('the chat does not mount it, measure a slot for it, or style one', () => {
    expect(chat).not.toMatch(/TimerMessage/);
    expect(chat).not.toMatch(/timerCardSlot/);
    // The dock's "how much is stacked above the console" measurement existed
    // only for that card. Nothing is above it now.
    expect(chat).not.toMatch(/dockAboveConsole/);
  });

  test('the finished block is posted into the message list instead', () => {
    expect(chat).toMatch(/type: 'focusLog'/);
    expect(chat).toMatch(/<FocusLogMessage/);
    // And the ended state is dismissed once it has been logged, or the pond's
    // replay of it would post the same line on every reconnect.
    expect(chat).toMatch(/pomodoro\.dismiss\(\)/);
  });
});
