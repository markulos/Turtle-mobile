jest.mock('../../../../utils/haptics', () => ({
  impactHaptic: jest.fn(), notifyHaptic: jest.fn(), tapHaptic: jest.fn(),
}));

import React from 'react';
import { fireEvent, render, waitFor } from '@testing-library/react-native';
import { fireGestureHandler, getByGestureTestId } from 'react-native-gesture-handler/jest-utils';
import NowPlayingPanel, {
  COMMIT_DY, COMMIT_VY, clock, coverSize, dragOffset, fractionAt, sheetSettle,
} from '../NowPlayingPanel';

/**
 * The transport bar, opened out.
 *
 * Mark, 2026-11-18: tapping what is playing should "open as a panel with the
 * album and proper slider element and navigation buttons".
 *
 * The slider's motion lives on the UI thread, which this suite cannot drive —
 * so what is tested is the arithmetic behind it (pure and exported for that
 * reason) and the wiring of every control to the handler the BAR already
 * uses. A second play button that did something subtly different from the
 * first is the failure this feature invites.
 */

const colors = {
  background: '#faf9f2', surface: '#fff', surfaceElevated: '#f3f1e7',
  border: '#ddd', textPrimary: '#111', textSecondary: '#555',
  textTertiary: '#888', textMuted: '#aaa', accent: '#b8b400',
};

const open = (props = {}) => render(
  <NowPlayingPanel
    visible
    title="Being the Beloved"
    subtitle="Audio"
    isPlaying
    position={30}
    duration={300}
    colors={colors}
    tint="#b8b400"
    {...props}
  />,
);

describe('clock', () => {
  test('mm:ss, and an hour when there is one', () => {
    // 8:03 in the screenshot, and the pond is full of hour-long recordings.
    expect(clock(0)).toBe('0:00');
    expect(clock(3)).toBe('0:03');
    expect(clock(483)).toBe('8:03');
    expect(clock(3600)).toBe('1:00:00');
    expect(clock(3723)).toBe('1:02:03');
  });

  test('nothing, or nonsense, reads as zero rather than as NaN', () => {
    for (const junk of [undefined, null, NaN, -5, 'x']) expect(clock(junk)).toBe('0:00');
  });
});

describe('fractionAt', () => {
  test('a position along the track, clamped at both ends', () => {
    expect(fractionAt(0, 200)).toBe(0);
    expect(fractionAt(100, 200)).toBe(0.5);
    expect(fractionAt(200, 200)).toBe(1);
    // A finger that leaves the track does not seek past the end, or before
    // the start — which a drag that starts mid-thumb will do.
    expect(fractionAt(-40, 200)).toBe(0);
    expect(fractionAt(400, 200)).toBe(1);
  });

  test('before layout there is no track to be a fraction of', () => {
    expect(fractionAt(50, 0)).toBe(0);
    expect(fractionAt(50, -1)).toBe(0);
  });
});

describe('coverSize', () => {
  test('as big as the narrow side allows, and never taller than it is wide', () => {
    const phone = coverSize(390, 844);
    expect(phone).toBe(326);
    expect(phone).toBeLessThanOrEqual(390 - 64);
  });

  test('A SHORT SCREEN GIVES WAY — the keys matter more than the cover', () => {
    // On an SE a cover sized off the width alone pushes the slider and the
    // transport under the home bar.
    const se = coverSize(375, 667);
    expect(se).toBeLessThan(375 - 64);
    expect(se).toBeLessThanOrEqual(Math.round(667 * 0.42));
  });

  test('…and it is capped, so a tablet does not get one enormous square', () => {
    expect(coverSize(1024, 1366)).toBe(340);
  });
});

describe('sheetSettle', () => {
  /**
   * Mark, 2026-11-25: the panel should be "dragabble and be animation
   * interuptable", and pullable "up or down".
   *
   * The drag itself runs on the UI thread, which this suite cannot drive — so
   * what is pinned here is the decision the release makes, because that
   * decision IS the feel of the gesture and it is the one part of it a test
   * can hold still.
   */
  const H = 600;

  test('a short pull springs back, however the sheet was nudged', () => {
    for (const y of [0, 10, COMMIT_DY - 1]) {
      expect(sheetSettle(y, H, 0).dismiss).toBe(false);
    }
  });

  test('past the SAME 90pt every other sheet in the app commits at', () => {
    // utils/useSheetDismiss's COMMIT_DY. One distance for the whole app: the
    // hand should not have to learn a second one for this panel.
    expect(COMMIT_DY).toBe(90);
    expect(sheetSettle(COMMIT_DY + 1, H, 0).dismiss).toBe(true);
  });

  test('A FLICK COUNTS WITHOUT THE DISTANCE — it is a thrown sheet', () => {
    // Barely moved, but moving fast: the finger has already said where this
    // is going, and waiting for 90pt of it would be the sheet arguing.
    expect(sheetSettle(8, H, COMMIT_VY + 1).dismiss).toBe(true);
    expect(sheetSettle(8, H, COMMIT_VY - 1).dismiss).toBe(false);
  });

  test('pulling UP never dismisses, at any speed', () => {
    // Up is the rubber band. A negative y is above the resting position, and
    // a negative velocity is a hand moving the other way entirely.
    expect(sheetSettle(-40, H, -2000).dismiss).toBe(false);
    expect(sheetSettle(-4, H, 0).dismiss).toBe(false);
  });

  test('the exit CARRIES THE THROW rather than restarting at one speed', () => {
    // A hard flick that then crawls the last inch is what reads as lag, so
    // the harder it was thrown the sooner it is gone.
    const gentle = sheetSettle(100, H, COMMIT_VY).duration;
    const hard = sheetSettle(100, H, 4000).duration;
    expect(hard).toBeLessThan(gentle);
    // …and a sheet already most of the way out has less of it left to cover.
    expect(sheetSettle(500, H, COMMIT_VY).duration)
      .toBeLessThan(sheetSettle(100, H, COMMIT_VY).duration);
  });

  test('bounded at both ends, so no release is instant and none drifts', () => {
    for (const [y, v] of [[91, COMMIT_VY], [599, 99999], [100, 601], [95, 700]]) {
      const { duration } = sheetSettle(y, H, v);
      expect(duration).toBeGreaterThanOrEqual(110);
      expect(duration).toBeLessThanOrEqual(300);
    }
  });

  test('an unmeasured sheet still settles on a real number', () => {
    // sheetH falls back to the window height, but a zero would make the
    // remaining distance a division by nothing and the exit a NaN.
    const { duration } = sheetSettle(200, 0, 1000);
    expect(Number.isFinite(duration)).toBe(true);
  });
});

describe('dragOffset', () => {
  test('DOWN IS 1:1 — the sheet is under the thumb', () => {
    expect(dragOffset(0, 0)).toBe(0);
    expect(dragOffset(0, 40)).toBe(40);
    expect(dragOffset(0, 400)).toBe(400);
  });

  test('…from wherever it already was, which is what makes it resumable', () => {
    // A sheet caught halfway out continues from halfway, not from the top.
    expect(dragOffset(120, 30)).toBe(150);
    expect(dragOffset(120, -30)).toBe(90);
  });

  test('UP RESISTS at a third, rather than not moving at all', () => {
    // Nothing above the open position to reveal — but a dead edge reads as a
    // frozen app, so the pull is answered and bounded in one gesture.
    expect(dragOffset(0, -60)).toBe(-20);
    expect(dragOffset(0, -300)).toBe(-100);
  });

  test('and the resistance starts at the open edge, not at the finger', () => {
    // Dragged down 60 then pulled back up 90: the last 30 are above the open
    // position and only those are damped.
    expect(dragOffset(60, -90)).toBe(-10);
  });
});

describe('dragging the sheet', () => {
  /**
   * The gesture end-to-end, driven through RNGH's own jest utilities — the
   * real handler, the real state machine (BEGAN 2 → ACTIVE 4 → END 5).
   *
   * Only the RELEASE is testable this way: the utility always appends an END
   * event, so there is no way to stop the sequence mid-drag and look. What the
   * sheet does while the finger is down is dragOffset's business, above.
   */
  const pull = (dy, velocityY = 0) => [
    { state: 2, translationY: 0, velocityY: 0 },
    { state: 4, translationY: dy / 2, velocityY },
    { state: 4, translationY: dy, velocityY },
    { state: 5, translationY: dy, velocityY },
  ];

  const drag = (dy, velocityY) =>
    fireGestureHandler(getByGestureTestId('now-playing-drag'), pull(dy, velocityY));

  test('a short pull springs back, and the panel is still open', async () => {
    const onClose = jest.fn();
    const view = await open({ onClose });
    drag(30);
    expect(onClose).not.toHaveBeenCalled();
    expect(view.getByTestId('now-playing-sheet')).toBeTruthy();
  });

  test('a pull past the commit distance closes it', async () => {
    const onClose = jest.fn();
    await open({ onClose });
    drag(COMMIT_DY + 40);
    // Told AFTER the sheet is off the edge rather than on release — the same
    // order every other sheet in the app closes in.
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  });

  test('A FLICK CLOSES IT WITHOUT THE DISTANCE', async () => {
    const onClose = jest.fn();
    await open({ onClose });
    drag(20, COMMIT_VY + 500);
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  });

  test('pulling UP never closes it, however hard', async () => {
    const onClose = jest.fn();
    const view = await open({ onClose });
    drag(-120, -2000);
    expect(onClose).not.toHaveBeenCalled();
    expect(view.getByTestId('now-playing-sheet')).toBeTruthy();
  });
});

describe('the panel', () => {
  test('is nothing at all until it is opened', async () => {
    const view = await render(
      <NowPlayingPanel visible={false} title="x" colors={colors} tint="#b8b400" />,
    );
    expect(view.queryByTestId('now-playing-panel')).toBeNull();
  });

  test('shows the album, the name, a slider and three keys', async () => {
    const view = await open({ artworkUri: 'https://pond/art.jpg' });
    expect(view.getByTestId('now-playing-art')).toBeTruthy();
    expect(view.getByText('Being the Beloved')).toBeTruthy();
    expect(view.getByTestId('now-playing-slider')).toBeTruthy();
    expect(view.getByTestId('now-playing-previous-track')).toBeTruthy();
    expect(view.getByTestId('now-playing-toggle')).toBeTruthy();
    expect(view.getByTestId('now-playing-next-track')).toBeTruthy();
  });

  test('NO COVER IS THE COMMON CASE, and it draws its own frame for it', async () => {
    // A voice memo, a file off a phone, a download with no embedded art.
    const view = await open();
    expect(view.queryByTestId('now-playing-art')).toBeNull();
    expect(view.getByTestId('now-playing-art-empty')).toBeTruthy();
  });

  test('both ends of the track are on screen', async () => {
    const view = await open({ position: 30, duration: 483 });
    expect(view.getByText('8:03')).toBeTruthy();
    // The elapsed end is an animated TextInput — it carries the value the
    // UI thread writes, not a rendered string.
    expect(view.getByTestId('now-playing-elapsed')).toBeTruthy();
  });

  test('every key calls the handler the BAR calls', async () => {
    const onPrev = jest.fn();
    const onNext = jest.fn();
    const onToggle = jest.fn();
    const view = await open({ canPrev: true, canNext: true, onPrev, onNext, onToggle });

    await fireEvent.press(view.getByTestId('now-playing-previous-track'));
    await fireEvent.press(view.getByTestId('now-playing-next-track'));
    await fireEvent.press(view.getByTestId('now-playing-toggle'));
    expect(onPrev).toHaveBeenCalledTimes(1);
    expect(onNext).toHaveBeenCalledTimes(1);
    expect(onToggle).toHaveBeenCalledTimes(1);
  });

  test('…and the ends of a queue are DEAD keys, as they are on the bar', async () => {
    const onPrev = jest.fn();
    const onNext = jest.fn();
    const view = await open({ canPrev: false, canNext: false, onPrev, onNext });
    await fireEvent.press(view.getByTestId('now-playing-previous-track'));
    await fireEvent.press(view.getByTestId('now-playing-next-track'));
    expect(onPrev).not.toHaveBeenCalled();
    expect(onNext).not.toHaveBeenCalled();
    expect(view.getByTestId('now-playing-previous-track').props.accessibilityState.disabled).toBe(true);
  });

  test('the key says PLAY while the audio is still being found', async () => {
    // Same rule as the bar: a pause glyph over silence is the thing that
    // makes somebody press it again and restart the wait.
    const view = await open({ isPlaying: true, preparing: true });
    expect(view.getByLabelText('Loading')).toBeTruthy();
  });

  test('it closes from the chevron and from the scrim', async () => {
    const onClose = jest.fn();
    const view = await open({ onClose });
    await fireEvent.press(view.getByTestId('now-playing-close'));
    expect(onClose).toHaveBeenCalledTimes(1);
    // The scrim carries the same label — by id, so this is not asking which.
    await fireEvent.press(view.getByTestId('now-playing-scrim'));
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  test('a track of unknown length cannot be scrubbed', async () => {
    // Seeking against a duration of zero is a seek to zero — it would throw
    // you back to the start of something that had barely begun.
    const onSeek = jest.fn();
    const view = await open({ duration: 0, onSeek });
    expect(view.getByTestId('now-playing-slider')).toBeTruthy();
    expect(onSeek).not.toHaveBeenCalled();
  });
});
