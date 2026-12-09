import React from 'react';
import { act, fireEvent, render } from '@testing-library/react-native';

jest.mock('react-native-vector-icons/MaterialCommunityIcons', () => 'Icon');
jest.mock('../../utils/haptics', () => ({ notifyHaptic: jest.fn(), tapHaptic: jest.fn() }));

import FocusTopBar, {
  BREAK_COLOR, FOCUS_COLOR, FOCUS_BAR_HEIGHT, focusProgress, remainingLabel,
} from '../FocusTopBar';
import { focusCardFor } from '../../utils/pomodoroState';

/**
 * THE RUNNING BLOCK, ON EVERY PAGE.
 *
 * Mark, 2026-12-02: the countdown belongs in the header, full width, reading
 * like a Live Activity — for "break and focus. (any type of focus session)".
 * Mark, 2026-12-09: the same band, at the top of ANY page, with "just the bar
 * […] the highlight colour and the backdrop matches the page background".
 *
 * The 2026-12-02 clause is the one worth pinning: a block started against a
 * TASK runs on a different channel from the pond's own pomodoro, and the Lock
 * Screen card shipped once without it (Mark, 2026-11-22: "why when there's a
 * task associated to the focus session the live activity widget does not
 * show?"). So the band draws `focusCardFor`, and the tests below go through
 * that function rather than hand-building a card — a band wired to
 * `pomodoroView` alone would still pass every render test and be blind to
 * half of what Mark asked for.
 */

const theme = { mode: 'dark', colors: new Proxy({}, { get: (_, k) => `#${String(k).slice(0, 6)}` }) };

// AWAITED everywhere below: this RNTL's `render` is async, and an
// un-awaited one returns a promise that has no queries on it.
const bar = (card, over = {}) => render(
  <FocusTopBar card={card} onStop={jest.fn()} theme={theme} {...over} />,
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
    const view = await bar(focusCardFor(pondTimer('focus'), null));
    expect(words(view)).toContain('FOCUS');
    expect(view.getByTestId('focus-top-bar-mode').props.style.color).toBe(FOCUS_COLOR);
  });

  test('a pond BREAK block, in the break colour — the screenshot Mark sent', async () => {
    const view = await bar(focusCardFor(pondTimer('break'), null));
    expect(words(view)).toContain('BREAK');
    expect(view.getByTestId('focus-top-bar-mode').props.style.color).toBe(BREAK_COLOR);
  });

  /** ANY type of focus session: a task-linked block is a different channel
   *  and must show here too — with the task's name on it. */
  test('a TASK-LINKED block shows, and says what it is for', async () => {
    const card = focusCardFor(null, {
      mode: 'focus', startedAt: now - 60_000, endsAt: now + 240_000, taskTitle: 'Finish the tax folder',
    });
    const view = await bar(card);
    expect(words(view)).toContain('FOCUS');
    expect(view.getByTestId('focus-top-bar-detail').props.children).toBe('Finish the tax folder');
  });

  /** The middle of the row never goes blank: an empty gap reads as a band
   *  that failed to load rather than as a plain pomodoro. */
  test('a block with no task names its end time instead', async () => {
    const view = await bar(focusCardFor(pondTimer('focus'), null));
    expect(String(view.getByTestId('focus-top-bar-detail').props.children)).toMatch(/^ends ~/);
  });

  /**
   * Mark, 2026-12-09: "just the bar is the highlight colour and the backdrop
   * matches the page background." The band used to be a wash of `${accent}1F`
   * edge to edge, which was fine as part of the chat header's own surface and
   * is a coloured stripe the whole app has to wear now. Two assertions,
   * because the pair is the ask: the ground is the page's, the rail is not.
   */
  test('the ground is the page background and only the rail carries the colour', async () => {
    const view = await bar(focusCardFor(pondTimer('focus'), null));
    expect(view.getByTestId('focus-top-bar').props.style.backgroundColor)
      .toBe(theme.colors.background);
    const rail = view.getByTestId('focus-top-bar-rail').props.style;
    expect([].concat(rail).some((s) => s && s.backgroundColor === FOCUS_COLOR)).toBe(true);
  });

  /**
   * The band's height is not a measurement — FocusChrome adds exactly this
   * number to the top inset of every page in the app BEFORE the bar exists, so
   * a band that sized itself to its contents would leave every screen holding
   * open the wrong amount of room. If this assertion ever has to change, the
   * pages' gap changes with it.
   */
  test('it is exactly the height the pages make room for', async () => {
    const view = await bar(focusCardFor(pondTimer('focus'), null));
    expect(view.getByTestId('focus-top-bar').props.style.height).toBe(FOCUS_BAR_HEIGHT);
  });

  test('Stop is a real control, and it is the one the bar calls', async () => {
    const onStop = jest.fn();
    const view = await bar(focusCardFor(pondTimer('focus'), null), { onStop });
    // AWAITED: an un-awaited act leaves React's scope open and every later
    // render in the file quietly returns nothing.
    await act(async () => { fireEvent.press(view.getByTestId('focus-top-bar-stop')); });
    expect(onStop).toHaveBeenCalledTimes(1);
  });
});

describe('when there is nothing to show', () => {
  test('no live block renders nothing at all', async () => {
    expect((await bar(focusCardFor(null, null))).toJSON()).toBeNull();
    expect((await bar(null)).toJSON()).toBeNull();
  });

  /**
   * An ENDED block is not this component's: it is a line in the chat's
   * transcript (FocusLogMessage), because it is a thing that happened at a
   * time. A band across every page in the app is the wrong shape for
   * something that is over — and it would hold 40pt open for it.
   */
  test('an ended timer is not drawn as a band', async () => {
    const ended = { status: 'completed', mode: 'focus', endsAt: Date.now() - 1000 };
    expect((await bar(focusCardFor(ended, null))).toJSON()).toBeNull();
    expect((await bar(ended)).toJSON()).toBeNull();
  });
});
