jest.mock('../../../../utils/haptics', () => ({
  impactHaptic: jest.fn(), notifyHaptic: jest.fn(), tapHaptic: jest.fn(),
}));
jest.mock('expo-image', () => ({ Image: 'ExpoImage' }));
jest.mock('react-native-vector-icons/MaterialCommunityIcons', () => 'Icon');

import React from 'react';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import { fireGestureHandler, getByGestureTestId } from 'react-native-gesture-handler/jest-utils';
import NowPlayingCard, {
  FLING_PROJECTION, KEYS_SCALE, OVERLAP_SLIDER, OVERLAP_TITLES, TITLE_SCALE, bandOf, clock,
  coverSize, fractionAt, held, travelOf, willRaise,
} from '../NowPlayingCard';

/**
 * The transport strip and the now-playing panel, as ONE card.
 *
 * Mark, 2026-11-26: "make the currently playing overlay drag card be unified
 * with its panel on close and on drag up open … make it expand transform and
 * seamless."
 *
 * The motion lives on the UI thread, which this suite can only partly drive —
 * so what is pinned is the GEOMETRY (pure, exported, and the part that is
 * genuinely hard to get right), the release decision, and the wiring of every
 * control to the handler the old bar already used. A second play button that
 * did something subtly different from the first is the failure this feature
 * invited for as long as there were two surfaces.
 */

const colors = {
  background: '#faf9f2', surface: '#fff', surfaceElevated: '#f3f1e7',
  border: '#ddd', textPrimary: '#111', textSecondary: '#555',
  textTertiary: '#888', textMuted: '#aaa', accent: '#b8b400',
};

const open = (props = {}) => render(
  <NowPlayingCard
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

const offsetOf = (view) => view.getByTestId('now-playing-surface')
  .props.jestAnimatedStyle?.value?.transform?.[0]?.translateY;

/**
 * BEGAN → ACTIVE → ACTIVE → END, which is what a finger does.
 *
 * Two active frames, and not for show: RNGH hands the first to `onStart` —
 * the callback that reads the value the drag continues from — and only the
 * second to `onUpdate`. A one-frame drag moves nothing, which is a very
 * convincing way to write a passing test of nothing.
 */
const pull = (dy, velocityY = 0) => [
  { state: 2, translationY: 0, velocityY: 0 },
  { state: 4, translationY: dy / 2, velocityY },
  { state: 4, translationY: dy, velocityY },
  { state: 5, translationY: dy, velocityY },
];

const drag = (dy, velocityY) => act(async () => {
  fireGestureHandler(getByGestureTestId('now-playing-drag'), pull(dy, velocityY));
});

// A real spring takes most of a second, and these wait for real ones.
const SETTLED = { timeout: 4000 };

describe('clock', () => {
  test('mm:ss, and an hour when there is one', () => {
    // 8:03 in the screenshot, and the pond is full of hour-long recordings.
    expect(clock(0)).toBe('0:00');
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
    expect(fractionAt(-40, 200)).toBe(0);
    expect(fractionAt(900, 200)).toBe(1);
  });

  test('before layout there is no track to be a fraction of', () => {
    expect(fractionAt(50, 0)).toBe(0);
  });
});

describe('coverSize', () => {
  test('as big as the narrow side allows', () => {
    // 390 wide, 32 of air each side.
    expect(coverSize(390, 900)).toBe(326);
  });

  test('…and capped, so a tablet does not get one enormous square', () => {
    expect(coverSize(1000, 1000)).toBe(340);
  });

  test('A SHORT REGION GIVES WAY — the keys matter more than the cover', () => {
    // It is measured against the room LEFT above the band, so a tall strip
    // shrinks the album rather than pushing the keys under the home bar.
    expect(coverSize(390, 240)).toBe(176);
    expect(coverSize(390, 240)).toBeLessThan(coverSize(390, 500));
  });

  test('never collapses to nothing on a region that has not been measured', () => {
    expect(coverSize(390, 0)).toBe(120);
  });
});

describe('bandOf', () => {
  /**
   * The band is three things at once — where the card's top edge stops when
   * collapsed, the distance the spring travels, and the room the vault's
   * track list keeps clear at the bottom. Getting it wrong does not look like
   * a wrong number; it looks like the play key sliced in half by the screen
   * edge, or a list with a screenful of nothing under it.
   */
  test('the strip, less the slack its blocks hand back AND the air they close', () => {
    expect(bandOf(190, 92, 46)).toBeCloseTo(
      190 - 92 * (1 - KEYS_SCALE) - 46 * (1 - TITLE_SCALE) - OVERLAP_SLIDER - OVERLAP_TITLES,
      5,
    );
  });

  test('A PANEL’S CONTROLS FIT IN A BAR — which is the whole trick', () => {
    // Measured off the real layout on a notched phone: 4 of top padding, a
    // 55pt title block, a 75pt slider block, a 78pt key row and ~59 of dock
    // clearance — 271 of panel. Scaled and closed up it has to come out near
    // the ~150 the old strip occupied; much more and the “bar” is a
    // quarter of the phone.
    const band = bandOf(4 + 55 + 75 + 78 + 59, 78, 55);
    expect(band).toBeLessThan(200);
    expect(band).toBeGreaterThan(140);
  });

  test('a taller strip is a taller band, point for point', () => {
    expect(bandOf(220, 92, 46) - bandOf(190, 92, 46)).toBeCloseTo(30, 5);
  });

  test('BIGGER KEYS SHRINK THE BAND — that is what the scale is for', () => {
    // The keys are the one block that costs real height, and scaling them is
    // how the full-size panel controls fit in a strip at all.
    expect(bandOf(190, 120, 46)).toBeLessThan(bandOf(190, 92, 46));
  });

  test('never negative, however little has been measured', () => {
    // Before the first layout the seeds are estimates, and an estimate that
    // came out negative would park the card above its own top edge.
    expect(bandOf(0, 400, 400)).toBe(0);
    // A strip shorter than the air its blocks close up is still a band of
    // nothing, not a negative one.
    expect(bandOf(10, 0, 0)).toBe(0);
    expect(bandOf(200, 0, 0)).toBe(200 - OVERLAP_SLIDER - OVERLAP_TITLES);
  });
});

describe('travelOf', () => {
  test('the card height, less whatever stays on screen', () => {
    expect(travelOf(640, 190, 92, 46)).toBeCloseTo(640 - bandOf(190, 92, 46), 5);
  });

  test('A CARD SHORTER THAN ITS OWN BAND TRAVELS NOWHERE', () => {
    // Rather than travelling backwards, which would park the strip off the
    // top of the screen on a very short window.
    expect(travelOf(100, 400, 0, 0)).toBe(0);
  });
});

describe('held', () => {
  test('passes the card’s own range straight through', () => {
    expect(held(0)).toBe(0);
    expect(held(0.37)).toBe(0.37);
    expect(held(1)).toBe(1);
  });

  test('THE SPRING’S OVERSHOOT HAS NOWHERE TO GO AT THE TOP', () => {
    // The card rests just under the hood. Letting a 0.77-damped spring pass
    // the stop would slide a dozen points of it up into the status bar and
    // back on every open. The velocity profile is kept; only the position
    // past the stop is absorbed.
    expect(held(1.02)).toBe(1);
    expect(held(-0.04)).toBe(0);
  });
});

describe('willRaise', () => {
  test('past the midpoint on position alone', () => {
    expect(willRaise(0.6, 0)).toBe(true);
    expect(willRaise(0.4, 0)).toBe(false);
  });

  test('A FLICK COMMITS FROM THE WRONG SIDE — the hand already said so', () => {
    // Barely a fifth of the way up, but moving: waiting for the midpoint
    // would be the card arguing with the throw.
    expect(willRaise(0.2, 4)).toBe(true);
    // …and a slow push past it that was already turning back still closes.
    expect(willRaise(0.6, -2)).toBe(false);
  });

  test('the projection is 120ms of the fling, and nothing more', () => {
    // Exactly on the line from both sides, so the constant cannot drift
    // without this failing.
    expect(willRaise(0.5 - 1 * FLING_PROJECTION, 1)).toBe(true);
    expect(willRaise(0.5 - 1.01 * FLING_PROJECTION, 1)).toBe(false);
  });
});

describe('the card', () => {
  test('is ONE surface, always there — there is nothing to mount', async () => {
    // The whole of the change. A card that appears cannot be dragged open.
    const view = await open();
    expect(view.getByTestId('now-playing-card')).toBeTruthy();
    expect(view.getByTestId('now-playing-surface')).toBeTruthy();
  });

  test('it starts collapsed, parked a band up from the bottom', async () => {
    const view = await open();
    expect(offsetOf(view)).toBeGreaterThan(0);
  });

  test('shows the name, the timeline and three keys at both ends', async () => {
    const view = await open();
    expect(view.getByText('Being the Beloved')).toBeTruthy();
    expect(view.getByTestId('now-playing-slider')).toBeTruthy();
    expect(view.getByTestId('now-playing-toggle')).toBeTruthy();
    expect(view.getByTestId('now-playing-previous-track')).toBeTruthy();
    expect(view.getByTestId('now-playing-next-track')).toBeTruthy();
    // The far end of the track, from the one clock both states read.
    expect(view.getByText('5:00')).toBeTruthy();
  });

  test('NO COVER IS THE COMMON CASE, and it draws its own frame for it', async () => {
    // A recording, a file off a phone, a download with no embedded art.
    const view = await open();
    expect(view.getByTestId('now-playing-art-empty')).toBeTruthy();
  });

  test('every key calls the handler the BAR called', async () => {
    const onToggle = jest.fn();
    const onPrev = jest.fn();
    const onNext = jest.fn();
    const view = await open({ onToggle, onPrev, onNext, canPrev: true, canNext: true });
    await fireEvent.press(view.getByTestId('now-playing-toggle'));
    await fireEvent.press(view.getByTestId('now-playing-previous-track'));
    await fireEvent.press(view.getByTestId('now-playing-next-track'));
    expect(onToggle).toHaveBeenCalledTimes(1);
    expect(onPrev).toHaveBeenCalledTimes(1);
    expect(onNext).toHaveBeenCalledTimes(1);
  });

  test('…and the ends of a queue are DEAD keys, as they were on the bar', async () => {
    const onPrev = jest.fn();
    const view = await open({ onPrev, canPrev: false });
    await fireEvent.press(view.getByTestId('now-playing-previous-track'));
    expect(onPrev).not.toHaveBeenCalled();
  });

  test('a track of unknown length cannot be scrubbed', async () => {
    // Seeking against a duration of zero is a seek to zero — it would throw
    // you back to the start of something that had barely begun.
    const onSeek = jest.fn();
    const view = await open({ duration: 0, onSeek });
    expect(view.getByTestId('now-playing-slider')).toBeTruthy();
    expect(onSeek).not.toHaveBeenCalled();
  });

  test('the caption is the way into the transcript, and only when there is one', async () => {
    const quiet = await open();
    expect(quiet.queryByTestId('follow-along-caption')).toBeNull();

    const onPressCaption = jest.fn();
    const view = await open({ caption: 'and then he said', onPressCaption });
    await fireEvent.press(view.getByTestId('follow-along-caption'));
    expect(onPressCaption).toHaveBeenCalledTimes(1);
  });
});

describe('dragging it open and shut', () => {
  test('A PULL UP OPENS IT — the finger drives the card, not a switch', async () => {
    const onExpandedChange = jest.fn();
    const view = await open({ onExpandedChange });
    const parked = offsetOf(view);

    await drag(-260, -900);

    expect(onExpandedChange).toHaveBeenLastCalledWith(true);
    await waitFor(() => expect(offsetOf(view)).toBeLessThan(parked), SETTLED);
  });

  test('…and the host is told on RELEASE, not when the card lands', async () => {
    // It lifts its pager on this, and a lift that waited for the spring would
    // let the vault's header paint over the whole rise.
    const onExpandedChange = jest.fn();
    await open({ onExpandedChange });
    await drag(-260, -900);
    expect(onExpandedChange).toHaveBeenLastCalledWith(true);
  });

  test('a short pull falls back, and says nothing to the host', async () => {
    const onExpandedChange = jest.fn();
    const view = await open({ onExpandedChange });
    const parked = offsetOf(view);

    await drag(-20, 0);

    expect(onExpandedChange).not.toHaveBeenCalledWith(true);
    // Back where it started, rather than left hanging a few points up.
    await waitFor(() => expect(offsetOf(view)).toBeCloseTo(parked, 0), SETTLED);
  });

  test('pulling DOWN on a closed card leaves it exactly where it is', async () => {
    const onExpandedChange = jest.fn();
    const view = await open({ onExpandedChange });
    const parked = offsetOf(view);
    await drag(300, 1500);
    expect(onExpandedChange).not.toHaveBeenCalledWith(true);
    await waitFor(() => expect(offsetOf(view)).toBeCloseTo(parked, 0), SETTLED);
  });

  test('IT CLOSES BY THE SAME GESTURE, the other way', async () => {
    const onExpandedChange = jest.fn();
    const view = await open({ onExpandedChange });
    const parked = offsetOf(view);

    await drag(-400, -1500);
    await waitFor(() => expect(offsetOf(view)).toBeLessThan(1), SETTLED);

    await drag(400, 1500);
    await waitFor(() => expect(offsetOf(view)).toBeCloseTo(parked, 0), SETTLED);
    // Told only once the card has actually finished leaving.
    await waitFor(() => expect(onExpandedChange).toHaveBeenLastCalledWith(false), SETTLED);
  });

  test('the title block is the tap shortcut, and it toggles', async () => {
    const onExpandedChange = jest.fn();
    const view = await open({ onExpandedChange });
    await fireEvent.press(view.getByTestId('music-now-playing-open'));
    expect(onExpandedChange).toHaveBeenLastCalledWith(true);
    await waitFor(() => expect(offsetOf(view)).toBeLessThan(1), SETTLED);

    await fireEvent.press(view.getByTestId('music-now-playing-open'));
    await waitFor(() => expect(onExpandedChange).toHaveBeenLastCalledWith(false), SETTLED);
  });

  test('THE SCRIM IS DEAF WHILE THE CARD IS DOWN', async () => {
    // It covers the whole vault. Catching touches there while the card is a
    // strip at the bottom would make the entire library untappable.
    const view = await open();
    expect(view.getByTestId('now-playing-scrim').parent.props.pointerEvents).toBe('none');
  });

  test('…and catches them once it is open, so tapping away closes it', async () => {
    const onExpandedChange = jest.fn();
    const view = await open({ onExpandedChange });
    await fireEvent.press(view.getByTestId('music-now-playing-open'));
    await waitFor(() => {
      expect(view.getByTestId('now-playing-scrim').parent.props.pointerEvents).toBe('auto');
    });
    await fireEvent.press(view.getByTestId('now-playing-scrim'));
    await waitFor(() => expect(onExpandedChange).toHaveBeenLastCalledWith(false), SETTLED);
  });

  test('IT DROPS A LAYER WHEN IT IS A STRIP, so a ⋯ card can cover it', async () => {
    // Unifying the two surfaces collapsed two z-indexes into one. Expanded,
    // the card is the thing you opened and outranks the ⋯ sheet (400); as a
    // strip it is page furniture and the sheet has to cover it, the way it
    // covered the old in-page bar.
    const { StyleSheet: RNStyleSheet } = require('react-native');
    const view = await open();
    const z = () => RNStyleSheet.flatten(view.getByTestId('now-playing-card').props.style).zIndex;
    expect(z()).toBeLessThan(400);

    await fireEvent.press(view.getByTestId('music-now-playing-open'));
    expect(z()).toBeGreaterThan(400);

    // …and it does not hand the layer back until it has finished leaving.
    await fireEvent.press(view.getByTestId('music-now-playing-open'));
    expect(z()).toBeGreaterThan(400);
    await waitFor(() => expect(z()).toBeLessThan(400), SETTLED);
  });

  test('it reports the band so the vault can keep that much clear', async () => {
    const onBandHeight = jest.fn();
    await open({ onBandHeight });
    await waitFor(() => expect(onBandHeight).toHaveBeenCalled());
    const [[band]] = onBandHeight.mock.calls.slice(-1);
    expect(band).toBeGreaterThanOrEqual(0);
  });
});
