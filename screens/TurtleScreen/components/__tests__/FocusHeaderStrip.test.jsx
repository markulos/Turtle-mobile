import React from 'react';
import { act, fireEvent, render } from '@testing-library/react-native';

jest.mock('react-native-vector-icons/MaterialCommunityIcons', () => 'Icon');
jest.mock('../../../../utils/haptics', () => ({ notifyHaptic: jest.fn(), tapHaptic: jest.fn() }));

import FocusHeaderStrip, {
  BREAK_COLOR, FOCUS_COLOR, focusProgress, remainingLabel,
} from '../FocusHeaderStrip';
import { focusCardFor } from '../../../../utils/pomodoroState';

/**
 * THE RUNNING BLOCK, ON THE CHAT HEADER.
 *
 * Mark, 2026-12-02: the countdown belongs in the header, full width, above
 * the title, reading like a Live Activity — for "break and focus. (any type
 * of focus session)".
 *
 * The last clause is the one worth pinning: a block started against a TASK
 * runs on a different channel from the pond's own pomodoro, and the Lock
 * Screen card shipped once without it (Mark, 2026-11-22: "why when there's a
 * task associated to the focus session the live activity widget does not
 * show?"). So the strip draws `focusCardFor`, and the tests below go through
 * that function rather than hand-building a card — a strip wired to
 * `pomodoroView` alone would still pass every render test and be blind to
 * half of what Mark asked for.
 */

const theme = { mode: 'dark', colors: new Proxy({}, { get: (_, k) => `#${String(k).slice(0, 6)}` }) };

// AWAITED everywhere below: this RNTL's `render` is async, and an
// un-awaited one returns a promise that has no queries on it.
const strip = (card, over = {}) => render(
  <FocusHeaderStrip card={card} onStop={jest.fn()} theme={theme} {...over} />,
);

/** Every rendered string in the tree — the same walk the other header tests
 *  use, because this RNTL has no `root.findAll`. */
const words = (view) => {
  const out = [];
  const walk = (n) => {
    if (n == null) return;
    if (typeof n === 'string') { out.push(n); return; }
    if (Array.isArray(n)) { n.forEach(walk); return; }
    walk(n.children);
  };
  walk(view.toJSON());
  return out;
};

describe('the countdown', () => {
  test('mm:ss, ceiled and padded — the same arithmetic as every other clock', () => {
    const t = 1_700_000_000_000;
    expect(remainingLabel(t + 125_400, t)).toBe('02:06');  // ceils the part second
    expect(remainingLabel(t + 9_000, t)).toBe('00:09');
    expect(remainingLabel(t - 5_000, t)).toBe('00:00');    // never negative
  });

  test('a block past its end sits at zero rather than counting up', () => {
    expect(remainingLabel(1000, 999_999)).toBe('00:00');
  });
});

describe('the progress rail', () => {
  const start = 1_700_000_000_000;
  const end = start + 600_000; // ten minutes

  test('it runs from empty to full across the block', () => {
    expect(focusProgress(start, end, start)).toBe(0);
    expect(focusProgress(start, end, start + 300_000)).toBeCloseTo(0.5);
    expect(focusProgress(start, end, end)).toBe(1);
  });

  test('it clamps instead of overflowing when a block has run over', () => {
    expect(focusProgress(start, end, end + 999_999)).toBe(1);
    expect(focusProgress(start, end, start - 999_999)).toBe(0);
  });

  /**
   * An invented duration would be CONFIDENTLY WRONG about how much of your
   * hour is gone. Empty says "no idea", which is the truth.
   */
  test('no start stamp draws an empty rail, not a guessed one', () => {
    expect(focusProgress(undefined, end, start + 300_000)).toBe(0);
    expect(focusProgress(null, end, start + 300_000)).toBe(0);
    expect(focusProgress(end, start, start)).toBe(0); // ends before it began
  });
});

describe('what the band shows', () => {
  const now = Date.now();
  const pondTimer = (mode) => ({
    status: 'active', mode, startedAt: now - 60_000, endsAt: now + 240_000,
  });

  test('a pond FOCUS block, in the focus colour', async () => {
    const view = await strip(focusCardFor(pondTimer('focus'), null));
    expect(words(view)).toContain('FOCUS');
    expect(view.getByTestId('focus-header-mode').props.style.color).toBe(FOCUS_COLOR);
  });

  test('a pond BREAK block, in the break colour — the screenshot Mark sent', async () => {
    const view = await strip(focusCardFor(pondTimer('break'), null));
    expect(words(view)).toContain('BREAK');
    expect(view.getByTestId('focus-header-mode').props.style.color).toBe(BREAK_COLOR);
  });

  /** ANY type of focus session: a task-linked block is a different channel
   *  and must show here too — with the task's name on it. */
  test('a TASK-LINKED block shows, and says what it is for', async () => {
    const card = focusCardFor(null, {
      mode: 'focus', startedAt: now - 60_000, endsAt: now + 240_000, taskTitle: 'Finish the tax folder',
    });
    const view = await strip(card);
    expect(words(view)).toContain('FOCUS');
    expect(view.getByTestId('focus-header-detail').props.children).toBe('Finish the tax folder');
  });

  /** The middle of the row never goes blank: an empty gap reads as a band
   *  that failed to load rather than as a plain pomodoro. */
  test('a block with no task names its end time instead', async () => {
    const view = await strip(focusCardFor(pondTimer('focus'), null));
    expect(String(view.getByTestId('focus-header-detail').props.children)).toMatch(/^ends ~/);
  });

  test('Stop is a real control, and it is the one the header calls', async () => {
    const onStop = jest.fn();
    const view = await strip(focusCardFor(pondTimer('focus'), null), { onStop });
    // AWAITED: an un-awaited act leaves React's scope open and every later
    // render in the file quietly returns nothing.
    await act(async () => { fireEvent.press(view.getByTestId('focus-header-stop')); });
    expect(onStop).toHaveBeenCalledTimes(1);
  });
});

describe('when there is nothing to show', () => {
  test('no live block renders nothing at all', async () => {
    expect((await strip(focusCardFor(null, null))).toJSON()).toBeNull();
    expect((await strip(null)).toJSON()).toBeNull();
  });

  /**
   * An ENDED block is not this component's: it keeps its card above the
   * composer, because it is a result with a Dismiss on it. A band across the
   * header is the wrong shape for something that is over.
   */
  test('an ended timer is not drawn as a band', async () => {
    const ended = { status: 'completed', mode: 'focus', endsAt: Date.now() - 1000 };
    expect((await strip(focusCardFor(ended, null))).toJSON()).toBeNull();
    expect((await strip(ended)).toJSON()).toBeNull();
  });
});
