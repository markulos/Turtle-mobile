import {
  isFreshEnd, focusLogLine, focusNavParams, LAST_FOCUS_TASK, FOCUS_LOG_ACTIONS, LOG_WINDOW_MS,
} from '../focusLog';
import { ENDED_FRESH_MS } from '../pomodoroState';

/**
 * ── A FINISHED BLOCK, AS A LINE IN THE CHAT ─────────────────────────────
 *
 * Mark, 2026-12-04: "let the break completed notification in the chat appear
 * in the main chat as a timestamp log as a simple message and don't show it
 * in the Claude log chat (remove this overlay notification style) and let it
 * just be a message in the main chat that has buttons that bring you to the
 * planner focus tab to give options to continue a new focus session or break
 * (by default have the last focus session task)".
 *
 * The decisions, away from the renderer: WHEN a line is posted (the one that
 * matters — the pond replays old completions on every reconnect), what it
 * says, and what the keys under it hand to the planner.
 */

const AT = new Date('2026-12-04T14:30:00').getTime();
const ended = (over = {}) => ({
  status: 'completed',
  mode: 'break',
  totalDuration: 300,
  startedAt: AT - 5 * 60000,
  endedAt: AT,
  ...over,
});

describe('when a block is worth a line', () => {
  test('one that just ended is', () => {
    expect(isFreshEnd(ended(), AT + 1000)).toBe(true);
  });

  /**
   * THE ONE THAT MATTERS. The pond replays its last ended block to every
   * socket that connects, so a cold start or a reconnect after the phone was
   * in a pocket hands us a completion that may be hours old. Logging it would
   * drop this morning's break into the middle of this afternoon's chat.
   */
  test('one replayed from hours ago is not', () => {
    expect(isFreshEnd(ended(), AT + LOG_WINDOW_MS + 1)).toBe(false);
    expect(isFreshEnd(ended(), AT + 3 * 3600_000)).toBe(false);
  });

  /**
   * …but the window is NOT the Lock Screen's two minutes, and that is
   * deliberate. The line goes in the chat tab, so a block that ends while you
   * are in Photos is only noticed when you come back — and four minutes later
   * is a completely ordinary time to come back. Pinned because reaching for
   * ENDED_FRESH_MS here looks like the tidy thing to do and silently throws
   * those records away.
   */
  test('one that ended while you were on another tab still is', () => {
    expect(ENDED_FRESH_MS).toBeLessThan(LOG_WINDOW_MS);
    expect(isFreshEnd(ended(), AT + ENDED_FRESH_MS + 1)).toBe(true);
    expect(isFreshEnd(ended(), AT + 20 * 60000)).toBe(true);
  });

  test('a running block is not, and nor is nothing at all', () => {
    expect(isFreshEnd({ status: 'active', mode: 'focus', endedAt: AT }, AT)).toBe(false);
    expect(isFreshEnd(null, AT)).toBe(false);
    expect(isFreshEnd(ended({ endedAt: undefined }), AT)).toBe(false);
  });

  test('a stamp in the future is a clock disagreement, not a reason to drop the line', () => {
    // Phone and pond can differ by a second or two; throwing the line away
    // over that would lose exactly the completion that just happened.
    expect(isFreshEnd(ended({ endedAt: AT + 2000 }), AT)).toBe(true);
  });
});

describe('what the line says', () => {
  test('a finished break: what it was, how long, and the window it filled', () => {
    const line = focusLogLine(ended(), AT);
    expect(line.title).toBe('Break completed');
    expect(line.mode).toBe('break');
    expect(line.icon).toBe('coffee');
    expect(line.meta).toMatch(/^5 min · /);
    expect(line.meta).toMatch(/–/, 'the span, because the row can only timestamp one end of it');
    expect(line.at).toBeTruthy();
    expect(line.day).toBe('', 'nothing to say about the day while it is today');
  });

  test('a finished focus session says so, and wears the other glyph', () => {
    const line = focusLogLine(ended({ mode: 'focus', startedAt: AT - 25 * 60000 }), AT);
    expect(line.title).toBe('Focus session completed');
    expect(line.icon).toBe('brain');
    expect(line.meta).toMatch(/^25 min · /);
  });

  /**
   * A stopped block reports what it RAN, not what it was set to. "Focus
   * session completed · 25 min" on a block abandoned after four minutes is
   * the kind of small lie that makes a log not worth reading.
   */
  test('a stopped block says stopped, and counts the time that actually passed', () => {
    const line = focusLogLine(
      { status: 'stopped', mode: 'focus', totalDuration: 1500, startedAt: AT - 4 * 60000, endedAt: AT },
      AT,
    );
    expect(line.title).toBe('Focus session stopped');
    expect(line.stopped).toBe(true);
    expect(line.meta).toMatch(/^4 min · /);
  });

  test('a block under a minute still reads as a minute, never as zero', () => {
    const line = focusLogLine({ ...ended(), startedAt: AT - 20000 }, AT);
    expect(line.meta).toMatch(/^1 min · /);
  });

  test('a line that survived the night says which day it was', () => {
    const yesterday = AT - 24 * 3600_000;
    const line = focusLogLine(ended({ startedAt: yesterday - 300000, endedAt: yesterday }), AT);
    expect(line.day).toBe('yesterday');
  });

  test('a block with no stamps is no line at all, rather than a row of NaN', () => {
    expect(focusLogLine(null, AT)).toBeNull();
    expect(focusLogLine({ status: 'completed', mode: 'focus' }, AT)).toBeNull();
  });
});

describe('where the keys under it go', () => {
  test('there are two: carry on, or take a break', () => {
    expect(FOCUS_LOG_ACTIONS.map((a) => a.mode)).toEqual(['focus', 'break']);
    expect(FOCUS_LOG_ACTIONS.map((a) => a.label)).toEqual(['Focus again', 'Take a break']);
  });

  /**
   * "By default have the last focus session task" — asked as a QUESTION, not
   * carried as a guess. The chat has no task list, and the pond's own
   * pomodoro ends with no task on it at all; the planner has the focus log
   * and the live tasks, so the planner answers.
   */
  test('a focus key asks the planner for the last session’s task', () => {
    expect(focusNavParams('focus')).toEqual({ focusView: 'focus', focusTaskId: LAST_FOCUS_TASK });
  });

  /** A break is never task-linked, and asking for one would set a task the
   *  break cannot use — and lose the one you were working on before it. */
  test('a break key asks for no task', () => {
    expect(focusNavParams('break')).toEqual({ focusView: 'break', focusTaskId: null });
  });

  test('anything unrecognised is treated as focus, never as a blank page', () => {
    expect(focusNavParams(undefined).focusView).toBe('focus');
  });
});
