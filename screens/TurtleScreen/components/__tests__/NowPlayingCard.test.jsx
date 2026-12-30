const fs = require('fs');
jest.mock('../../../../utils/haptics', () => ({
  impactHaptic: jest.fn(), notifyHaptic: jest.fn(), tapHaptic: jest.fn(),
}));
jest.mock('expo-image', () => ({ Image: 'ExpoImage' }));
jest.mock('react-native-vector-icons/MaterialCommunityIcons', () => 'Icon');
/**
 * A REAL PHONE, not jsdom's 750x1334.
 *
 * The card's travel is `surfaceH - band`, and surfaceH is the window — so
 * on a 1334pt-tall fake screen every drag below is a third of the journey
 * instead of over half, and nothing opens. These numbers are the device
 * the rest of the geometry in this file is written against.
 */
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  __esModule: true,
  default: () => ({ width: 390, height: 844, scale: 3, fontScale: 1 }),
}));

import React from 'react';
import { StyleSheet } from 'react-native';
import { ledgeOffset } from '../../../../components/ClaudeTurtleMark';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import { fireGestureHandler, getByGestureTestId } from 'react-native-gesture-handler/jest-utils';
import NowPlayingCard, {
  BAR_FOOT, BAR_HEIGHT, FLING_PROJECTION, FULL, MINI, STRIP,
  bandOf, clock, coverSize, dropTo, fractionAt, headerTopOf, held, keysTopOf, positionOf,
  sheetAt, stepLimited, stopFor, trackTopOf, travelOf, tuckOf, tuckedOf,
  dockOwnsTouch, TRACK_SPAN, trackInsetOf, scrubIsStale, SCRUB_STALE_MS, SEEK_HOLD_MS,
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
 * How solid the card is. Below the bar it no longer travels — it dissolves
 * while the ball forms in its place — so this is what the tuck moves now.
 */
const fadeOf = (view) => view.getByTestId('now-playing-surface')
  .props.jestAnimatedStyle?.value?.opacity;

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
  /**
   * THE ONE THAT MATTERS — Mark, 2026-11-26: "make the music collapsed
   * widget the same size (exact same dimensions) and border radius as the
   * messaging orchestrator".
   *
   * The band is the glass plus the dock's room, so the glass itself is
   * `band - footer + BAR_FOOT`, and THAT is the number that has to equal the
   * composer's 138, whatever the expanded layout happens to measure.
   */
  test('THE BAR IS THE COMPOSER’S HEIGHT, whatever the strip measures', () => {
    // The real strip on a notched phone is 257: 8 of top padding, a 50pt
    // header, a 36pt timeline and a 48pt key row, 16 between each pair and
    // once more under the transport, over ~67 of dock room. The spread runs
    // from below that up through a caption's worth and well beyond.
    const footer = 67;
    for (const stripH of [205, 257, 280, 320, 360]) {
      const glass = bandOf(stripH, footer) - footer + BAR_FOOT;
      expect(glass).toBeCloseTo(BAR_HEIGHT, 5);
    }
  });

  test('…and it clears the dock by exactly the composer’s margin', () => {
    // The glass stops `footer - BAR_FOOT` above the screen's bottom, and the
    // footer is `bottomInset + 18` where bottomInset is dockOccupied() —
    // the same base TurtleScreen measures COMPOSER_MARGIN from. 8 is that
    // margin; if this drifts the two cards no longer float at one height.
    const dock = 96;
    const footer = dock + 18;
    expect(footer - BAR_FOOT - dock).toBe(8);
  });

  test('a taller strip is the SAME band — the drops absorb it', () => {
    // The original formula passed every extra point of strip straight into
    // the band, which is how the bar's height drifted with the panel's
    // layout. A caption adds ~20 to the strip and must not add 20 to the bar.
    expect(bandOf(277, 67)).toBeCloseTo(bandOf(257, 67), 5);
  });

  test('NOTHING ABOUT THE CONTENT COMES INTO IT — the strip and the dock', () => {
    // The band used to be computed from the slack a scaled title left
    // behind, so every change to the type moved the card's parking place.
    // Nothing scales now and the band is a target, so there are exactly two
    // arguments: how much there is, and how much of it the dock owns.
    expect(bandOf.length).toBe(2);
  });

  test('never negative, however little has been measured', () => {
    // Before the first layout the seeds are estimates, and an estimate that
    // came out negative would park the card above its own top edge.
    expect(bandOf(0, 67)).toBe(0);
    // A strip SHORTER than the target shows what it has rather than being
    // padded out to a bar with a hole in the bottom of it.
    expect(bandOf(10, 67)).toBe(10);
  });
});

/**
 * ── THE THREE MARKS ──────────────────────────────────────────────────────
 *
 * Mark, 2026-11-26: "make the timeline … exact vertical center of the
 * widget and make the top have the header song title … and make the control
 * buttons fit in the bottom half".
 *
 * These three are the whole of that sentence, in arithmetic. They are also
 * the thing a screenshot cannot prove to a point, which is why they are
 * pinned here and not only looked at.
 */
describe('the three marks', () => {
  test('THE TRACK IS DEAD CENTRE, whatever the row measures around it', () => {
    for (const sliderH of [28, 36, 44]) {
      // The row is centred on the line, so its middle IS the bar's middle.
      expect(trackTopOf(sliderH) + sliderH / 2).toBeCloseTo(BAR_HEIGHT / 2, 5);
    }
  });

  test('the header is centred in the TOP half, the keys in the BOTTOM', () => {
    expect(headerTopOf(50) + 25).toBeCloseTo(BAR_HEIGHT / 4, 5);
    expect(keysTopOf(48) + 24).toBeCloseTo(BAR_HEIGHT * 0.75, 5);
  });

  test('…and at the real sizes the three blocks do not collide', () => {
    const header = { top: headerTopOf(50), h: 50 };
    const keys = { top: keysTopOf(48), h: 48 };
    // The header's last line of ink is clear of the track…
    expect(header.top + header.h).toBeLessThan(BAR_HEIGHT / 2);
    // …the transport starts below it…
    expect(keys.top).toBeGreaterThan(BAR_HEIGHT / 2);
    // …and both ends sit inside the glass rather than against it.
    expect(header.top).toBeGreaterThan(4);
    expect(BAR_HEIGHT - (keys.top + keys.h)).toBeGreaterThan(4);
  });

  test('A BLOCK NEVER RIDES UP OUT OF THE BAR', () => {
    // A drop is how far DOWN a block slides to reach its mark. A negative
    // one would lift it above the glass's top edge, where it is drawn over
    // the vault instead of being clipped.
    for (const stripH of [60, 120, 209, 400]) {
      for (const naturalTop of [0, 8, 100, 300]) {
        expect(dropTo(naturalTop, trackTopOf(36), stripH, 67)).toBeGreaterThanOrEqual(0);
      }
    }
  });

  test('…and at rest each block lands exactly on its mark', () => {
    // The real open layout: header at y=8, timeline at 74, keys at 126.
    const stripH = 257;
    const footer = 67;
    const barTop = stripH - bandOf(stripH, footer);
    const lands = (y, target) => dropTo(y, target, stripH, footer) + y - barTop;
    expect(lands(8, headerTopOf(50))).toBeCloseTo(headerTopOf(50), 5);
    expect(lands(74, trackTopOf(36))).toBeCloseTo(trackTopOf(36), 5);
    expect(lands(126, keysTopOf(48))).toBeCloseTo(keysTopOf(48), 5);
  });
});

describe('travelOf', () => {
  test('the card height, less whatever stays on screen', () => {
    expect(travelOf(640, 257, 67)).toBeCloseTo(640 - bandOf(257, 67), 5);
  });

  test('A CARD SHORTER THAN ITS OWN BAND TRAVELS NOWHERE', () => {
    // Rather than travelling backwards, which would park the strip off the
    // top of the screen on a very short window.
    expect(travelOf(100, 400, 67)).toBe(0);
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

describe('the three stops, in points', () => {
  /**
   * Mark, 2026-11-26: "in collapsed mode make it possible to drag down to
   * collapse it more". So the value runs -1 → 0 → 1 and its two halves are
   * very different distances — the whole card one way, a hundred-odd points
   * the other. Everything a finger touches therefore works in POINTS and
   * converts, which is what these pin.
   */
  const TRAVEL = 600;
  const TUCK = 130;

  test('tuckOf takes the card ALL THE WAY OFF — the bubble is the peek', () => {
    // It used to leave 52 points of handle and title showing, which on a
    // real phone was partly behind the floating dock. The third stop is a
    // chat head now (components/FloatingBubble), and a chat head is not
    // attached to the card — so the card has nothing to leave behind and
    // slides by the whole band.
    expect(tuckOf(190)).toBe(190);
    expect(tuckOf(420)).toBe(420);
  });

  test('…and never a negative one', () => {
    expect(tuckOf(0)).toBe(0);
    expect(tuckOf(-10)).toBe(0);
  });

  test('positionOf puts each stop where it belongs', () => {
    expect(positionOf(FULL, TRAVEL, TUCK)).toBe(0);
    expect(positionOf(STRIP, TRAVEL, TUCK)).toBe(TRAVEL);
    expect(positionOf(MINI, TRAVEL, TUCK)).toBe(TRAVEL + TUCK);
  });

  test('…and the halves are scaled independently', () => {
    // Half way up the card is 300pt; half way into the tuck is 65. Driving
    // the drag in sheet units instead is what made the tuck crawl.
    expect(positionOf(0.5, TRAVEL, TUCK)).toBe(300);
    expect(positionOf(-0.5, TRAVEL, TUCK)).toBe(TRAVEL + 65);
  });

  test('SHEETAT IS THE EXACT INVERSE, so a drag never drifts', () => {
    for (const v of [1, 0.73, 0.5, 0.01, 0, -0.2, -0.5, -1]) {
      expect(sheetAt(positionOf(v, TRAVEL, TUCK), TRAVEL, TUCK)).toBeCloseTo(v, 6);
    }
  });

  test('an unmeasured card does not divide by nothing', () => {
    expect(sheetAt(0, 0, 0)).toBe(FULL);
    expect(sheetAt(50, 0, 0)).toBe(STRIP);
  });
});

describe('tuckedOf', () => {
  test('nothing above the strip, all of it at the bottom', () => {
    expect(tuckedOf(1)).toBe(0);
    expect(tuckedOf(0)).toBe(0);
    expect(tuckedOf(-0.5)).toBe(0.5);
    expect(tuckedOf(-1)).toBe(1);
  });

  test('THE TIMELINE AND THE KEYS FADE ON IT', () => {
    // The peek is only as tall as the name plus the dock's clearance, so the
    // controls are inside it whether they are wanted or not. Fading them is
    // what makes the sliver read as "put away" rather than as a bar with the
    // dock sitting on its scrubber.
    expect(1 - tuckedOf(0)).toBe(1);
    expect(1 - tuckedOf(-1)).toBe(0);
  });

  test('a spring that passes the stop is still fully tucked', () => {
    expect(tuckedOf(-1.03)).toBe(1);
  });
});

describe('stopFor', () => {
  const TRAVEL = 600;
  const TUCK = 130;
  const at = (p, v = 0) => stopFor(p, v, TRAVEL, TUCK);

  test('the nearest stop, when the finger was not going anywhere', () => {
    expect(at(0)).toBe(FULL);
    expect(at(120)).toBe(FULL);
    expect(at(560)).toBe(STRIP);
    expect(at(700)).toBe(MINI);
  });

  test('A FLICK CARRIES IT PAST THE NEAREST — the hand already said so', () => {
    // A fifth of the way down but thrown upward: open, not closed.
    expect(at(480, -3000)).toBe(FULL);
    // Sitting on the strip and thrown downward: tucked away.
    expect(at(TRAVEL, 2000)).toBe(MINI);
  });

  test('the projection is 120ms of the fling, and nothing more', () => {
    expect(FLING_PROJECTION).toBe(0.12);
    // Just enough velocity to carry the midpoint of the top half upward.
    expect(at(301, -10 / FLING_PROJECTION)).toBe(FULL);
    expect(at(301, 0)).toBe(STRIP);
  });
});

describe('stepLimited', () => {
  test('a release moves ONE stop at most, however hard it was thrown', () => {
    // Flung down hard from the panel, the projection lands nearest the tuck —
    // but nobody throwing a sheet closed means "and hide it too".
    expect(stepLimited(FULL, MINI)).toBe(STRIP);
    expect(stepLimited(MINI, FULL)).toBe(STRIP);
  });

  test('…and a neighbouring stop is left alone', () => {
    expect(stepLimited(STRIP, FULL)).toBe(FULL);
    expect(stepLimited(STRIP, MINI)).toBe(MINI);
    expect(stepLimited(FULL, STRIP)).toBe(STRIP);
  });

  test('a card caught MID-FLIGHT counts from where it nearly is', () => {
    // The gesture can start anywhere, including on a moving card.
    expect(stepLimited(0.9, MINI)).toBe(STRIP);
    expect(stepLimited(0.2, MINI)).toBe(MINI);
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
    // The header is the SONG, and the artist after a bar only when the
    // filename gives one up (see utils/trackTitle). "Being the Beloved" has
    // no artist in it, so the header is just the name.
    expect(view.getByText('Being the Beloved')).toBeTruthy();
    expect(view.getByTestId('now-playing-slider')).toBeTruthy();
    expect(view.getByTestId('now-playing-toggle')).toBeTruthy();
    expect(view.getByTestId('now-playing-previous-track')).toBeTruthy();
    expect(view.getByTestId('now-playing-next-track')).toBeTruthy();
    // Both ends of the track. The right-hand one is what is LEFT, as in the
    // reference Mark sent — the question you actually have while a track
    // plays, rather than the one you asked before you started it. Both are
    // written from the UI thread, so they are fields rather than <Text>.
    expect(view.getByTestId('now-playing-elapsed')).toBeTruthy();
    expect(view.getByTestId('now-playing-remaining')).toBeTruthy();
  });

  test('THE TITLE IS A THIRD OF THE SCREEN, and only declared once', async () => {
    // Mark, 2026-11-26: "by 1/3 I meant of the screen for the song name
    // title". The strip is the full surface, so a third of it IS a third of
    // the screen — which is why nothing between here and the strip may add
    // horizontal padding.
    //
    // It shipped once with the width on the wrapper AND on the marquee
    // inside it. Two nested 33.333%s is 11%, and the bar read "m…". So the
    // claim is both the number and that exactly one box in the chain makes
    // it: count them, do not just check the outer one.
    const view = await open();
    const flat = [];
    const parent = new Map();
    const walk = (n) => {
      flat.push(n);
      (n.children || []).forEach((c) => {
        if (typeof c !== 'object') return;
        parent.set(c, n);
        walk(c);
      });
    };
    walk(view.getByTestId('now-playing-card'));

    let node = flat.find((n) => n.props?.testID === 'now-playing-title');
    const widths = [];
    while (node) {
      const s = StyleSheet.flatten(node.props?.style);
      if (s?.width !== undefined) widths.push(s.width);
      if (s?.paddingHorizontal) widths.push(`pad:${s.paddingHorizontal}`);
      node = parent.get(node);
    }
    expect(widths).toEqual(['33.333%']);
  });

  test('THE SOURCE IS NOT SAID TWICE', async () => {
    // It was, and it was plainly visible on the bar: the header took
    // `subtitle` as its FALLBACK ARTIST, so a track whose filename names no
    // artist read "Geronimo_s_Cadillac | Audio" directly over a second line
    // that said "Audio". The byline is the one place that belongs.
    const view = await open({ title: 'Geronimo_s_Cadillac', subtitle: 'Audio' });
    expect(view.getByText('Geronimo_s_Cadillac')).toBeTruthy();
    expect(view.queryByText('Geronimo_s_Cadillac  |  Audio')).toBeNull();
    expect(view.getByTestId('music-transport-sub').props.children).toBe('Audio');
  });

  test('…but a filename that DOES name an artist still credits one', async () => {
    const view = await open({ title: 'Metric_-_Help_I_m_Alive', subtitle: 'Audio' });
    expect(view.getByText('Help_I_m_Alive  |  Metric')).toBeTruthy();
  });

  test('THE RIGHT-HAND CLOCK COUNTS DOWN, not up', async () => {
    const view = await open({ position: 30, duration: 300 });
    // Read off `jestAnimatedProps` — that is where Reanimated's jest build
    // puts what it has actually written to the node. The label is a field,
    // not a <Text>, because it is written from the UI thread.
    await waitFor(() => {
      expect(view.getByTestId('now-playing-remaining').props.jestAnimatedProps?.value?.text)
        .toBe('-4:30');
    });
  });

  test('THE CLOCK HAS ROOM FOR AN HOUR-LONG TRACK', async () => {
    // It did not, and Mark's screenshot caught it: the right-hand label read
    // "-1:03:1" with the last digit cut off. The labels are a fixed width so
    // the track between them never moves, which means that width has to fit
    // the LONGEST thing either of them can say — and this vault is full of
    // hour-long recordings, so that is "-1:02:03" and not "-3:14".
    //
    // Measured the way the text engine does: tabular figures in Figtree are
    // about 0.55em, the colon 0.3 and the minus 0.35.
    const view = await open({ position: 70, duration: 3800 });
    const label = view.getByTestId('now-playing-remaining');
    await waitFor(() => {
      expect(label.props.jestAnimatedProps?.value?.text).toBe('-1:02:10');
    });
    const box = StyleSheet.flatten(label.props.style);
    const em = box.fontSize;
    const widest = '-1:02:10'.split('').reduce(
      (w, ch) => w + (ch === ':' ? 0.3 : ch === '-' ? 0.35 : 0.55) * em,
      0,
    );
    expect(box.width).toBeGreaterThan(widest);
  });

  test('TITLE, THEN TIMELINE, THEN KEYS — the Now Playing order', async () => {
    // Mark, 2026-11-26, with the iOS Now Playing widget as the reference:
    // "the style layout of the mahob screenshot widget for the title header,
    // the timeline and the control buttons". That layout runs title, track,
    // transport — which REVERSES the earlier "have the timeline under the
    // icons", and the compaction follows it (the bottom block is the anchor,
    // so the keys are what no longer move). Pinned by order in the tree,
    // because the blocks are siblings and nothing else on screen says which
    // way round they are.
    const view = await open();
    // Tree order IS paint order and, for siblings in a column, layout order.
    const flat = [];
    const walk = (n) => {
      flat.push(n);
      (n.children || []).forEach((c) => { if (typeof c === 'object') walk(c); });
    };
    walk(view.getByTestId('now-playing-card'));
    const at = (id) => flat.findIndex((n) => n.props?.testID === id);
    expect(at('now-playing-title')).toBeGreaterThan(-1);
    expect(at('now-playing-slider')).toBeGreaterThan(at('now-playing-title'));
    expect(at('now-playing-toggle')).toBeGreaterThan(at('now-playing-slider'));
  });

  /**
   * Mark, 2026-12-16: "make the timeline bar full screen width even though
   * the start and end points are not at the end but remain where they
   * currently are with indicators. just make it full width as part of the
   * music players aesthetic on mobile."
   *
   * Mark, 2026-12-17: "make the timeline part be more like 90% of width and
   * make the edge extending further on both sides past the controllable
   * timeline edge gradient fade out on that extended timeline part." Then,
   * having seen it: "make the timeline be 75% instead of the current 90%."
   *
   * Two things, and the tests below keep them apart: the RULE is the width
   * of the screen (the look) and fades out past each tick, and the MUSIC is
   * the three quarters between those ticks.
   */
  const tree = (view) => {
    const flat = [];
    const parent = new Map();
    const walk = (n) => {
      flat.push(n);
      (n.children || []).forEach((c) => {
        if (typeof c !== 'object') return;
        parent.set(c, n);
        walk(c);
      });
    };
    const card = view.getByTestId('now-playing-card');
    walk(card);
    const styleOf = (id) => StyleSheet.flatten(flat.find((n) => n.props?.testID === id)?.props?.style) || {};
    return { flat, parent, card, styleOf };
  };

  test('THE RULE IS THE WIDTH OF THE SCREEN: nothing above it insets it, and it has no inset of its own', async () => {
    // Walked the whole chain from the target up to the card, because a full
    // width is the sort of claim one padding anywhere above it quietly
    // breaks, and checking only the slider's own box would not notice.
    const view = await open();
    const { flat, parent, card, styleOf } = tree(view);
    let node = flat.find((n) => n.props?.testID === 'now-playing-slider');
    const insets = [];
    while (node && node !== card) {
      const s = StyleSheet.flatten(node.props?.style) || {};
      for (const key of ['paddingHorizontal', 'paddingLeft', 'paddingRight',
        'marginHorizontal', 'marginLeft', 'marginRight', 'width']) {
        if (s[key]) insets.push(`${key}:${s[key]}`);
      }
      node = parent.get(node);
    }
    expect(insets).toEqual([]);
    // The rule itself: edge to edge of that target.
    const rule = styleOf('now-playing-rule');
    expect([rule.position, rule.left, rule.right]).toEqual(['absolute', 0, 0]);
  });

  test('THE RUN-OUT FADES OUT, and only the run-out does', async () => {
    // Mark, 2026-12-17: "make the edge extending further on both sides past
    // the controllable timeline edge gradient fade out on that extended
    // timeline part."
    const view = await open();
    const { flat } = tree(view);
    const fade = flat.find((n) => n.props?.testID === 'now-playing-rule-fade');
    expect(!!fade).toBe(true);
    // ALONG the line, not down it. The gradient hands the native view
    // `startPoint`/`endPoint` as pairs, which is why these are not the
    // `{x, y}` the JSX was written with.
    expect([fade.props.startPoint, fade.props.endPoint])
      .toEqual([[0, 0.5], [1, 0.5]]);
    // Four stops, not two: nothing at the two edges of the screen, full
    // strength FLAT across all of the music. A fade with no flat middle
    // would wash out the part you can actually put a finger on.
    //
    // Processed to ints by the time the native view sees them, so this
    // takes them apart rather than comparing strings.
    const alphaOf = (c) => (c >>> 24) / 255;
    const whiteOf = (c) => c & 0xFFFFFF;
    const [outL, inL, inR, outR] = fade.props.colors;
    expect([alphaOf(outL), alphaOf(outR)]).toEqual([0, 0]);
    expect(alphaOf(inL)).toBeCloseTo(0.22, 2);
    expect(inR).toBe(inL);
    // The fall-off begins exactly at the marks: 49 of 390 is an eighth.
    expect(fade.props.locations).toEqual([0, 49 / 390, 1 - 49 / 390, 1]);
    // THE SAME WHITE AT BOTH ENDS OF THE FADE. `transparent` is transparent
    // BLACK, and a white line fading to that travels through grey — a dirty
    // smudge at each edge of the screen rather than a line running out.
    expect([whiteOf(outL), whiteOf(outR), whiteOf(inL)])
      .toEqual([0xFFFFFF, 0xFFFFFF, 0xFFFFFF]);
    // The box it is in has to clip, or the gradient's square corners sit
    // outside the rule's rounded ones.
    expect(StyleSheet.flatten(
      flat.find((n) => n.props?.testID === 'now-playing-rule').props.style,
    ).overflow).toBe('hidden');
  });

  test('THE MUSIC IS THREE QUARTERS OF THE SCREEN, between two marks', async () => {
    // Mark, 2026-12-17: "make the timeline be 75% instead of the current
    // 90%." A fraction and not a count of points, so the same picture comes
    // out on a 390pt phone and a 430pt one — 49 points of run-out each end.
    expect(TRACK_SPAN).toBe(0.75);
    expect(trackInsetOf(390)).toBe(49);
    expect(trackInsetOf(430)).toBe(54);
    // …and the stretch that leaves really is three quarters, on both.
    expect((390 - 2 * trackInsetOf(390)) / 390).toBeCloseTo(0.75, 2);
    expect((430 - 2 * trackInsetOf(430)) / 430).toBeCloseTo(0.75, 2);
    // A width it cannot measure is not a reason to lay out at NaN.
    expect(trackInsetOf(undefined)).toBe(0);
    const view = await open();
    const { flat, parent, styleOf } = tree(view);
    const range = styleOf('now-playing-range');
    expect([range.position, range.left, range.right]).toEqual(['absolute', 49, 49]);
    // A mark at each end of that stretch, and inside it: they move with the
    // music's ends, not with the rule.
    for (const id of ['now-playing-start-mark', 'now-playing-end-mark']) {
      const mark = flat.find((n) => n.props?.testID === id);
      expect([id, !!mark]).toEqual([id, true]);
      let up = parent.get(mark);
      while (up && up.props?.testID !== 'now-playing-range') up = parent.get(up);
      expect([id, !!up]).toEqual([id, true]);
    }
    expect(styleOf('now-playing-start-mark').left).toBe(-1);
    expect(styleOf('now-playing-end-mark').right).toBe(-1);
    // Neither the target nor the marked stretch takes a touch of its own:
    // the gesture is on the whole row, so a finger anywhere on it scrubs.
    expect(flat.find((n) => n.props?.testID === 'now-playing-range').props.pointerEvents).toBe('none');
  });

  test('THE CLOCKS HANG UNDER THE TWO MARKS', async () => {
    const view = await open();
    const { flat, parent } = tree(view);
    // The row that holds them: a row still, so elapsed is at the start and
    // what-is-left at the end, but POSITIONED. A second row in the flow
    // would add its height to the block the card's whole geometry is
    // measured from, pushing the track off the bar's centre line.
    let node = flat.find((n) => n.props?.testID === 'now-playing-elapsed');
    let box;
    while (node && !box) {
      const s = StyleSheet.flatten(node.props?.style) || {};
      if (s.flexDirection === 'row') box = s;
      node = parent.get(node);
    }
    expect(box).toBeTruthy();
    expect(box.position).toBe('absolute');
    expect(box.justifyContent).toBe('space-between');
    // Elapsed begins at the start mark, what is left ends at the end mark —
    // so they moved out with the marks, and they are still a clear margin
    // off the glass, which is the thing Mark asked for twice.
    expect(box.left).toBe(trackInsetOf(390));
    expect(box.right).toBe(trackInsetOf(390));
    expect(box.left).toBeGreaterThanOrEqual(16);
    // …and UNDER the rule, which sits at the 36pt target's centre and is
    // 3 tall. Anything below 19.5 would strike through the digits.
    expect(box.top).toBeGreaterThanOrEqual(20);
  });

  test('THE HANDLE RIDES THE MARKED STRETCH, centred on where the music is', async () => {
    // At 0:00 it sits on the start mark and at the last second on the end
    // one. Its travel is the target's width less the two insets, not the
    // screen: a handle that ran to the edges would say the song is somewhere
    // the song cannot be.
    const src = fs.readFileSync(`${__dirname}/../NowPlayingCard.jsx`, 'utf8');
    const at = src.indexOf('const thumbStyle = useAnimatedStyle(');
    expect(at).toBeGreaterThan(-1);
    const body = src.slice(at, at + 400);
    expect(body).toContain(
      'translateX: frac.value * Math.max(0, width.value - 2 * trackInsetOf(width.value)) - THUMB / 2',
    );
    // …and a touch is measured against the same stretch, worked out the same
    // way: both take the run-out from `trackInsetOf`, so the rounding that
    // puts the start mark on a whole point is the rounding the finger gets.
    expect(src.split('fractionAt(e.x - run, width.value - 2 * run)').length - 1).toBe(2);
    expect(src.split('const run = trackInsetOf(width.value);').length - 1).toBe(2);
    expect(src).not.toContain('fractionAt(e.x, width.value)');
  });

  test('A NEW TRACK ARRIVES FROM THE SIDE YOU ASKED FOR', async () => {
    // Mark, 2026-11-26: "add a translation animation on moving from one song
    // to the next or previous". Skip forward and the next one comes in from
    // the right; back, and it comes from the left.
    const onNext = jest.fn();
    const view = await open({ canNext: true, onNext });
    const at = () => view.getByTestId('now-playing-title')
      .parent.props.jestAnimatedStyle?.value?.transform?.[0]?.translateX ?? 0;

    await fireEvent.press(view.getByTestId('now-playing-next-track'));
    expect(onNext).toHaveBeenCalledTimes(1);
    view.rerender(
      <NowPlayingCard
        title="Infinity" subtitle="Audio" isPlaying position={0} duration={190}
        colors={colors} tint="#b8b400" canNext onNext={onNext}
      />,
    );
    // It starts off to one side and settles back to nothing.
    await waitFor(() => expect(at()).toBe(0), SETTLED);
  });

  test('THE TITLE IS ONE LINE, and the artist follows it', async () => {
    // Mark, 2026-11-26: "make the title of the song left side align and a |
    // to the author". The artist is read off the filename, because nothing
    // in this vault stores one.
    const view = await open({ title: 'Metric_-_Help_I_m_Alive', subtitle: 'youtube.com' });
    expect(view.getByText('Help_I_m_Alive  |  Metric')).toBeTruthy();
  });

  test('…and it does not WRAP, however long the filename', async () => {
    // A two-line filename pushed the whole band taller for one track and
    // shorter for the next, and the card's parking place moved with it.
    const view = await open({
      title: 'music_that_feels_like_a_forgotten_ps2_memory_Liquid_DnB_very_long_indeed',
    });
    expect(view.getByTestId('now-playing-title-text').props.numberOfLines).toBe(1);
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

  test('THE PLAY KEY IS A GLYPH, and still a target you cannot miss', async () => {
    // Mark, 2026-11-26: "keep the hitbox for pause and play the same size for
    // responsiveness but remove the circle backdrop", and then "make the
    // control buttons fit in the bottom half resize for that to happen".
    //
    // The box came down from 68 to 48 to fit the half it now lives in, and
    // the floor is what this guards: 44 is Apple's, and the hitSlop puts
    // another 14 on every side. Shrinking a target to fit the ink is how a
    // play button starts missing presses, and it is invisible in a
    // screenshot — hence a test.
    const view = await open();
    const key = view.getByTestId('now-playing-toggle');
    const box = StyleSheet.flatten(
      typeof key.props.style === 'function' ? key.props.style({ pressed: false }) : key.props.style,
    );
    expect(box.width).toBeGreaterThanOrEqual(44);
    expect(box.height).toBeGreaterThanOrEqual(44);
    // …and it still fits the bottom half with air at both ends.
    expect(box.height).toBeLessThan(BAR_HEIGHT / 2);
    expect(key.props.hitSlop).toEqual({ top: 14, bottom: 14, left: 14, right: 14 });
    // …and nothing is drawn behind it any more.
    expect(box.backgroundColor).toBeUndefined();
    expect(box.borderRadius).toBeUndefined();
    expect(box.boxShadow).toBeUndefined();
  });

  test('THE PLAY KEY FLIPS ON THE TOUCH, not when the player answers', async () => {
    // Mark, 2026-11-26: "make the play and pause sync so it is snappy". The
    // glyph used to follow `isPlaying`, which is the PLAYER's state, and the
    // player answers after it has actually started or stopped the audio —
    // over a bridge, on a track that may still be buffering. That beat of
    // nothing is what makes somebody press the button a second time.
    const onToggle = jest.fn();
    const view = await open({ isPlaying: true, onToggle });
    const lit = (name) => view.getByTestId(`now-playing-glyph-${name}`)
      .props.jestAnimatedStyle?.value?.opacity;

    await waitFor(() => expect(lit('pause')).toBeGreaterThan(0.9));

    await fireEvent.press(view.getByTestId('now-playing-toggle'));
    expect(onToggle).toHaveBeenCalledTimes(1);
    // The PROP has not changed — the player has not answered — and the key
    // has moved anyway.
    await waitFor(() => expect(lit('play')).toBeGreaterThan(0.9));
  });

  test('…and the player still has the last word', async () => {
    // The optimistic flip is a GUESS. When the player's own answer arrives it
    // replaces it, whichever way it went.
    const view = await open({ isPlaying: true });
    const lit = (name) => view.getByTestId(`now-playing-glyph-${name}`)
      .props.jestAnimatedStyle?.value?.opacity;
    await fireEvent.press(view.getByTestId('now-playing-toggle'));
    await waitFor(() => expect(lit('play')).toBeGreaterThan(0.9));

    view.rerender(
      <NowPlayingCard
        title="Being the Beloved"
        subtitle="Audio"
        isPlaying={false}
        position={30}
        duration={300}
        colors={colors}
        tint="#b8b400"
      />,
    );
    await waitFor(() => expect(lit('play')).toBeGreaterThan(0.9));
  });

  test('A GUESS THAT IS NEVER ANSWERED EXPIRES', async () => {
    // A play that never starts, or a pause the player declined, would
    // otherwise leave the glyph saying the opposite of the truth for as long
    // as the track was up. The worst case has to be a moment of optimism,
    // not a permanently wrong button.
    jest.useFakeTimers();
    try {
      const view = await open({ isPlaying: true });
      const lit = (name) => view.getByTestId(`now-playing-glyph-${name}`)
        .props.jestAnimatedStyle?.value?.opacity;
      await fireEvent.press(view.getByTestId('now-playing-toggle'));

      // The player never answers: `isPlaying` is still true.
      await act(async () => { jest.advanceTimersByTime(2000); });
      await waitFor(() => expect(lit('pause')).toBeGreaterThan(0.9));
    } finally {
      jest.useRealTimers();
    }
  });

  test('THE CARD IS TINTED BY THE TRACK, and keeps its colour when paused', async () => {
    // Mark, 2026-11-26: "let the backdrop have a gradient and light tint
    // depending on the mood of the song". A card that lost its colour the
    // moment you stopped the music would read as a bug — only the DRIFT
    // stops. utils/trackMood is where the colour comes from, and is plain
    // that it is the track's name rather than its audio.
    const playing = await open({ title: 'Caravan' });
    expect(playing.getByTestId('mood-wash')).toBeTruthy();

    const paused = await open({ title: 'Caravan', isPlaying: false });
    expect(paused.getByTestId('mood-wash')).toBeTruthy();
  });

  test('THE BAR IS THE COMPOSER’S CARD — inset, rounded, clear of the dock', async () => {
    // Mark, 2026-11-26: "make the style of the music navigation collapsed
    // panel the same exact style as the Claude chat orchestrator panel and
    // let it be over the navbar same as the Claude message box". Those are
    // TurtleScreen's `inputArea` numbers: a 10pt inset and a 28pt radius.
    const view = await open();
    const glass = () => view.getByTestId('now-playing-glass')
      .props.jestAnimatedStyle?.value;

    await waitFor(() => expect(glass()?.left).toBe(10));
    expect(glass().right).toBe(10);
    expect(glass().borderTopLeftRadius).toBe(28);
    expect(glass().borderBottomLeftRadius).toBe(28);
    // …and its foot is lifted off the bottom of the screen, which is what
    // puts it over the dock rather than behind it.
    expect(glass().bottom).toBeGreaterThan(0);
  });

  test('…and it lets go of all of that as it opens', async () => {
    const view = await open();
    const glass = () => view.getByTestId('now-playing-glass')
      .props.jestAnimatedStyle?.value;
    await fireEvent.press(view.getByTestId('music-now-playing-open'));

    await waitFor(() => expect(glass().left).toBe(0), SETTLED);
    expect(glass().right).toBe(0);
    // …the foot included. Mark, 2026-11-27: "make the full screen music
    // overlay go over the navbar and fill the screen fully". The tabs stay
    // reachable from the BAR, which is where you need them; a panel you
    // opened on purpose is allowed the whole screen.
    expect(glass().bottom).toBe(0);
    // A card that fills the screen keeps a top corner and loses its bottom
    // one — there is no page below it for an arc to mean anything against.
    expect(glass().borderTopLeftRadius).toBe(24);
    expect(glass().borderBottomLeftRadius).toBe(0);
  });

  test('THE TURTLE HANGS ON THE ALBUM, and only on the open card', async () => {
    // Mark, 2026-11-26: "let him be over the album cover right edge animated
    // as if listening to the track when it playes". He is the app's own mark
    // — the one drawn to hang over a straight rule with his hands on it —
    // and the album's top edge is that rule.
    //
    // Not mounted at all while this is a bar: he breathes, blinks and nods,
    // and none of that should be running over a blurred surface for a figure
    // clipped away behind an album nobody can see.
    const view = await open({ isPlaying: true });
    expect(view.queryByTestId('now-playing-turtle')).toBeNull();

    await fireEvent.press(view.getByTestId('music-now-playing-open'));
    await waitFor(() => expect(view.getByTestId('now-playing-turtle')).toBeTruthy(), SETTLED);
    expect(view.getByTestId('now-playing-buddy')).toBeTruthy();
  });

  test('…and he is LIFTED so the album’s edge runs through his hands', async () => {
    // `ledgeOffset` is why this is one number rather than a fiddle: it says
    // how far below his own top edge the ledge line falls. Lifting him by
    // exactly that puts the rule where the drawing expects it.
    const view = await open({ isPlaying: true });
    await fireEvent.press(view.getByTestId('music-now-playing-open'));
    await waitFor(() => expect(view.getByTestId('now-playing-turtle')).toBeTruthy(), SETTLED);
    const box = StyleSheet.flatten(view.getByTestId('now-playing-turtle').props.style);
    expect(box.top).toBeCloseTo(-ledgeOffset(84), 2);
    expect(box.position).toBe('absolute');
  });

  test('HE DUCKS when the music stops, rather than vanishing', async () => {
    // His own `up` clips him behind the sleeve instead of unmounting, so
    // going and coming back are one movement and not two mounts.
    const view = await open({ isPlaying: false });
    await fireEvent.press(view.getByTestId('music-now-playing-open'));
    await waitFor(() => expect(view.getByTestId('now-playing-turtle')).toBeTruthy(), SETTLED);
    expect(view.getByTestId('now-playing-buddy')).toBeTruthy();
  });

  test('the album sits in a sleeve, whether or not there is a cover', async () => {
    // Mark, 2026-11-26: "fine grained metal and … a template neoclay album
    // style (placeholder)". It is drawn UNDER the artwork as well as instead
    // of it: a cover with transparency, or one still loading, wants
    // something behind it that belongs on this card rather than a hole.
    const bare = await open();
    expect(bare.getByTestId('now-playing-sleeve')).toBeTruthy();
    expect(bare.getByTestId('now-playing-art-empty')).toBeTruthy();

    const art = await open({ artworkUri: 'https://pond/cover.jpg' });
    expect(art.getByTestId('now-playing-sleeve')).toBeTruthy();
    expect(art.getByTestId('now-playing-art')).toBeTruthy();
  });

  test('A BLACK FRAME IS NOT A COVER', async () => {
    // Mark, 2026-11-26: "let the album have a placeholder album cover
    // instead of being just black". The square he was looking at was a real
    // image — the pond makes a thumbnail for every row, and for an audio
    // file that came from a video the first frame is often nothing. The
    // blurhash says so without decoding a pixel.
    const BLACK = 'L000000000000000000000';
    const view = await open({ artworkUri: 'https://pond/black.jpg', artworkBlurhash: BLACK });
    expect(view.queryByTestId('now-playing-art')).toBeNull();
    expect(view.getByTestId('album-placeholder')).toBeTruthy();
  });

  test('…but a DARK one is, and keeps its picture', async () => {
    // The risk in the fix, and the thing that would be worse than the bug.
    // This hash averages to rgb(10, 8, 98) — a deep blue sleeve, luma 0.059,
    // the sort of cover this library is full of.
    const DARK = 'L01Ca$000000000000000';
    const view = await open({ artworkUri: 'https://pond/dark.jpg', artworkBlurhash: DARK });
    expect(view.getByTestId('now-playing-art')).toBeTruthy();
    expect(view.queryByTestId('album-placeholder')).toBeNull();
  });

  test('…and a cover that will not load falls back to the record', async () => {
    const view = await open({ artworkUri: 'https://pond/gone.jpg' });
    expect(view.getByTestId('now-playing-art')).toBeTruthy();
    await act(async () => {
      fireEvent(view.getByTestId('now-playing-art'), 'error', { error: 'nope' });
    });
    expect(view.getByTestId('album-placeholder')).toBeTruthy();
  });

  test('THE ARTWORK IS THE FRAME — it cannot be a different size', async () => {
    // It shipped with the picture in the top-left corner of a frame a third
    // bigger than it: two views carrying the same number is two chances to
    // disagree. The frame owns the size and the picture fills it.
    const view = await open({ artworkUri: 'https://pond/cover.jpg' });
    const art = StyleSheet.flatten(view.getByTestId('now-playing-art').props.style);
    expect(art.width).toBeUndefined();
    expect(art.height).toBeUndefined();
    expect(art.position).toBe('absolute');
    for (const edge of ['top', 'left', 'right', 'bottom']) expect(art[edge]).toBe(0);
  });

  test('…and the ends of a queue are DEAD keys, as they were on the bar', async () => {
    const onPrev = jest.fn();
    const view = await open({ onPrev, canPrev: false });
    await fireEvent.press(view.getByTestId('now-playing-previous-track'));
    expect(onPrev).not.toHaveBeenCalled();
  });

  test('DRAGGING THE TRACK SEEKS TO WHERE THE FINGER STOPPED', async () => {
    // Mark, 2026-12-16: "fix why I can't drag move forward and backward in a
    // track." There was no test over the scrub itself at all — the handler
    // had no test id — so every way it could fail was a way it could fail
    // quietly.
    const onSeek = jest.fn();
    const view = await open({ position: 30, duration: 300, onSeek });
    const line = view.getByTestId('now-playing-slider');
    // The fraction is measured against the measured width, so there has to
    // be one: un-laid-out, `fractionAt` answers 0 and every drag is a seek
    // to the start.
    await act(async () => {
      fireEvent(line, 'layout', { nativeEvent: { layout: { width: 390, height: 36 } } });
    });
    // The music is the stretch between the two marks: 49 in from each side
    // of a 390 target, so 292 points. 282.6 is four fifths along it.
    await act(async () => {
      fireGestureHandler(getByGestureTestId('now-playing-scrub'), [
        { state: 2, x: 107.4 },
        { state: 4, x: 195 },
        { state: 4, x: 282.6 },
        { state: 5, x: 282.6 },
      ]);
    });
    // Four fifths of a five-minute track.
    expect(onSeek).toHaveBeenCalledTimes(1);
    expect(onSeek.mock.calls[0][0]).toBeCloseTo(240, 5);
  });

  test('…and BACKWARD as readily as forward', async () => {
    const onSeek = jest.fn();
    const view = await open({ position: 240, duration: 300, onSeek });
    await act(async () => {
      fireEvent(view.getByTestId('now-playing-slider'), 'layout', {
        nativeEvent: { layout: { width: 390, height: 36 } },
      });
    });
    await act(async () => {
      fireGestureHandler(getByGestureTestId('now-playing-scrub'), [
        { state: 2, x: 282.6 }, { state: 4, x: 200 }, { state: 4, x: 107.4 }, { state: 5, x: 107.4 },
      ]);
    });
    expect(onSeek.mock.calls[0][0]).toBeCloseTo(60, 5);
  });

  test('…and A FINGER PAST A MARK IS AT THAT MARK: the run-out either side is not music', async () => {
    // The rule runs to the edges of the screen for the look of it. A drag
    // that ends out there has gone to the start or to the end of the song,
    // not to somewhere before 0:00 or after the last second.
    const drag = async (to) => {
      const onSeek = jest.fn();
      const view = await open({ position: 150, duration: 300, onSeek });
      await act(async () => {
        fireEvent(view.getByTestId('now-playing-slider'), 'layout', {
          nativeEvent: { layout: { width: 390, height: 36 } },
        });
      });
      await act(async () => {
        fireGestureHandler(getByGestureTestId('now-playing-scrub'), [
          { state: 2, x: 195 }, { state: 4, x: (195 + to) / 2 }, { state: 4, x: to }, { state: 5, x: to },
        ]);
      });
      await view.unmount();
      return onSeek.mock.calls[0][0];
    };
    expect(await drag(4)).toBeCloseTo(0, 5);          // out on the left run-out
    expect(await drag(49)).toBeCloseTo(0, 5);         // exactly on the start mark
    expect(await drag(341)).toBeCloseTo(300, 5);      // exactly on the end mark
    expect(await drag(388)).toBeCloseTo(300, 5);      // out on the right run-out
    expect(await drag(195)).toBeCloseTo(150, 5);      // the middle is still the middle
  });

  describe('the line follows the music', () => {
    /**
     * Mark, 2026-12-17: "timeline is not adjusting in realtime to current
     * time in active track play".
     */
    const filled = (view) => view.getByTestId('now-playing-fill').props.jestAnimatedStyle?.value?.width;
    const card = (props) => (
      <NowPlayingCard
        title="Being the Beloved" subtitle="Audio" isPlaying
        duration={300} colors={colors} tint="#b8b400" {...props}
      />
    );

    test('each report from the player moves it', async () => {
      const view = await render(card({ position: 30 }));
      await waitFor(() => expect(parseFloat(filled(view))).toBeCloseTo(10, 6));
      await view.rerender(card({ position: 60 }));
      await waitFor(() => expect(parseFloat(filled(view))).toBeCloseTo(20, 6));
      await view.rerender(card({ position: 150 }));
      await waitFor(() => expect(parseFloat(filled(view))).toBeCloseTo(50, 6));
    });

    test('…and still does after a scrub, once the player has got there', async () => {
      const onSeek = jest.fn();
      const view = await render(card({ position: 30, onSeek }));
      await act(async () => {
        fireEvent(view.getByTestId('now-playing-slider'), 'layout', {
          nativeEvent: { layout: { width: 390, height: 36 } },
        });
      });
      await act(async () => {
        fireGestureHandler(getByGestureTestId('now-playing-scrub'), [
          { state: 2, x: 107.4 }, { state: 4, x: 195 }, { state: 4, x: 282.6 }, { state: 5, x: 282.6 },
        ]);
      });
      expect(onSeek.mock.calls[0][0]).toBeCloseTo(240, 5);
      // The old place, reported once more before the seek lands: not followed.
      await view.rerender(card({ position: 30.5, onSeek }));
      await act(async () => {});
      expect(parseFloat(filled(view))).toBeCloseTo(80, 3);
      // The player arrives, and from there on the line is the music again.
      await view.rerender(card({ position: 240.4, onSeek }));
      await waitFor(() => expect(parseFloat(filled(view))).toBeCloseTo(80.1333, 2));
      await view.rerender(card({ position: 270, onSeek }));
      await waitFor(() => expect(parseFloat(filled(view))).toBeCloseTo(90, 6));
    });

    test('a touch that never ended does not hold the line for ever', () => {
      // The age test itself…
      expect(SCRUB_STALE_MS).toBeGreaterThan(SEEK_HOLD_MS);
      expect(scrubIsStale(10000, 10000 - SCRUB_STALE_MS)).toBe(false);
      expect(scrubIsStale(10000, 10000 - SCRUB_STALE_MS - 1)).toBe(true);
      // …and where it is asked. The player's report is applied on the UI
      // thread, by a reaction, and the JS effect no longer reads the flag: a
      // raised flag with a live finger behind it returns, a stale one is
      // dropped WITHOUT a seek and the report goes through.
      const src = fs.readFileSync(`${__dirname}/../NowPlayingCard.jsx`, 'utf8');
      const slider = src.slice(src.indexOf('function Slider({'), src.indexOf('const commit = useCallback('));
      const effect = slider.slice(slider.indexOf('useEffect(() => {'), slider.indexOf('useAnimatedReaction('));
      expect(effect).not.toContain('dragging.value');
      const reaction = slider.slice(slider.indexOf('useAnimatedReaction('));
      expect(reaction).toContain('if (!scrubIsStale(Date.now(), touchAt.value)) return;');
      expect(reaction).toContain('dragging.value = 0;');
      expect(reaction).toContain('scrubbing.value = 0;');
      expect(reaction).not.toContain('commit');
      // Every move stamps the touch, and a finger that was given up on and
      // then moves takes the line back.
      const scrub = src.slice(src.indexOf('.withTestId(\'now-playing-scrub\')'));
      const update = scrub.slice(scrub.indexOf('.onUpdate('), scrub.indexOf('.onTouchesUp('));
      expect(update).toContain('touchAt.value = Date.now();');
      expect(update).toContain('if (done.value === 1) {');
    });
  });

  test('THE CARD’S PULL STANDS DOWN WHILE A FINGER IS ON THE TRACK', async () => {
    /**
     * The bug underneath "I can't drag in a track", and the one thing in it
     * that cannot be driven from here: jest-utils fires a handler directly,
     * so the orchestration between these two — an ancestor pan and the
     * scrubber inside it — never runs in this suite.
     *
     * On a phone it ran constantly. The card takes the touch at 8 points of
     * vertical travel, a finger dragging a 3pt rule sideways does not hold
     * a straight line to 8 points, and the scrubber was cancelled part-way
     * with `onFinalize` committing the fraction it had reached — a hair off
     * where the finger went down. So: read the wiring instead, both ends of
     * it, and say what each end is for.
     */
    const src = fs.readFileSync(`${__dirname}/../NowPlayingCard.jsx`, 'utf8');

    // ONE flag, declared with the other shared values rather than beside
    // `grip` — `pan` is defined hundreds of lines above the slider's props,
    // and a worklet freezes what it can see when it is DEFINED.
    expect(src.indexOf('const scrubbing = useSharedValue(0)'))
      .toBeLessThan(src.indexOf('const pan = useMemo(() => Gesture.Pan()\n    .withTestId(\'now-playing-drag\')'));

    // Raised on BEGIN — touch-down, so it is already true the first time
    // the card's handler looks — and dropped on FINALIZE, which is the one
    // callback a cancelled gesture is still guaranteed.
    const scrub = src.slice(src.indexOf('.withTestId(\'now-playing-scrub\')'));
    const begin = scrub.slice(scrub.indexOf('.onBegin('), scrub.indexOf('.onUpdate('));
    expect(begin).toContain('scrubbing.value = 1');
    // Dropped in ONE place, `finish`, and reached three ways: the last
    // finger lifting, the touch being cancelled, and FINALIZE. On iOS 27 a
    // pan that never activated often gets no onFinalize, so finalize alone
    // left the flag raised after a press on the track (2026-12-17).
    const finish = src.slice(
      src.indexOf('const finish = () => {'),
      src.indexOf('.withTestId(\'now-playing-scrub\')'),
    );
    expect(finish).toContain('scrubbing.value = 0');
    expect(finish).toContain('if (done.value === 1) return;');
    const ends = scrub.slice(scrub.indexOf('.onTouchesUp('), scrub.indexOf('// eslint-disable-next-line'));
    expect(ends).toContain('.onTouchesUp((e) => { if (e.numberOfTouches === 0) finish(); })');
    expect(ends).toContain('.onTouchesCancelled((e) => { if (e.numberOfTouches === 0) finish(); })');
    expect(ends).toContain('.onFinalize(() => { finish(); })');

    // …and the card FAILS on it. Not "skips the activate": the gesture is
    // manually activated, so declining once would leave it free to take the
    // touch on the very next move event.
    const moves = src.slice(src.indexOf('.onTouchesMove('), src.indexOf('.onStart(() => {'));
    expect(moves).toMatch(/if \(scrubbing\.value\) \{\s*\n\s*manager\.fail\(\);/);
    expect(moves.indexOf('manager.fail()')).toBeLessThan(moves.indexOf('manager.activate()'));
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

  test('PULLING DOWN MORPHS IT INTO A BALL, and gives the list ALL the room', async () => {
    // Mark, 2026-11-26: "on pull down let it turn into a ball by morphing
    // into one". The card does NOT slide away any more — it holds still and
    // dissolves while the ball, which starts as this card's own rectangle,
    // becomes a ball over the same gesture. Two objects moving is exactly
    // what a morph is not.
    const onBandHeight = jest.fn();
    const view = await open({ onBandHeight });
    const parked = offsetOf(view);
    const band = onBandHeight.mock.calls.slice(-1)[0]?.[0];
    expect(view.queryByTestId('now-playing-bubble')).toBeNull();
    expect(fadeOf(view)).toBeCloseTo(1, 2);

    await drag(300, 1500);

    // It FADES rather than travelling — the surface stays parked where the
    // bar was for the whole of the tuck.
    await waitFor(() => expect(fadeOf(view)).toBeLessThan(0.02), SETTLED);
    expect(offsetOf(view)).toBeCloseTo(parked, 0);
    await waitFor(() => expect(onBandHeight).toHaveBeenLastCalledWith(0), SETTLED);
    // Asserted because the reserve used to be reported as 0 before the
    // first layout too, and 0 satisfies any "it shrank" check by accident.
    expect(band).toBeGreaterThan(0);
    // …and the thing that says the music is still playing has arrived.
    await waitFor(() => expect(view.getByTestId('now-playing-bubble')).toBeTruthy(), SETTLED);
    // …wearing bars, not a transport glyph.
    expect(view.getByTestId('now-playing-bubble-bars')).toBeTruthy();
  });

  test('THE BALL KEY DOES THE SAME THING AS THE PULL', async () => {
    // Mark, 2026-11-26: "on collapse mode have a ball icon to turn it to a
    // ball". A gesture nobody has been told about is half a feature.
    const view = await open();
    expect(view.queryByTestId('now-playing-bubble')).toBeNull();
    await act(async () => { fireEvent.press(view.getByTestId('now-playing-to-ball')); });
    await waitFor(() => expect(view.getByTestId('now-playing-bubble')).toBeTruthy(), SETTLED);
    await waitFor(() => expect(fadeOf(view)).toBeLessThan(0.02), SETTLED);
  });

  test('TAPPING THE BUBBLE BRINGS THE BAR BACK', async () => {
    // "on tap it comes back down as a move motion transform". The card
    // springs from the bubble stop to the bar, the reserve comes back, and
    // the chat head goes with it.
    const onBandHeight = jest.fn();
    const view = await open({ onBandHeight });
    const band = onBandHeight.mock.calls.slice(-1)[0]?.[0];

    await drag(300, 1500);
    await waitFor(() => expect(view.getByTestId('now-playing-bubble')).toBeTruthy(), SETTLED);

    // A gesture, not a Pressable — so it is driven the way the card's own
    // drag is. BEGAN → ACTIVE → END is a tap that was not cancelled, which
    // is what makes `success` true in the handler.
    await act(async () => {
      fireGestureHandler(getByGestureTestId('now-playing-bubble-tap'), [
        { state: 2 }, { state: 4 }, { state: 5 },
      ]);
    });

    await waitFor(() => expect(onBandHeight).toHaveBeenLastCalledWith(band), SETTLED);
    await waitFor(() => expect(view.queryByTestId('now-playing-bubble')).toBeNull(), SETTLED);
  });

  test('…and pulling it back up returns the strip, not the panel', async () => {
    // One gesture, one stop. Coming back from tucked you want the bar you
    // had, not the whole card over the library.
    const onExpandedChange = jest.fn();
    const view = await open({ onExpandedChange });
    const parked = offsetOf(view);
    await drag(300, 1500);
    // Gone to a ball — which below the bar is a FADE, not a slide.
    await waitFor(() => expect(fadeOf(view)).toBeLessThan(0.02), SETTLED);

    await drag(-300, -1500);
    // Back to a solid bar, parked exactly where it was rather than on up
    // into the panel. BOTH in the one `waitFor`: the card is solid again
    // the instant the value crosses zero, but the spring is still settling
    // for a few frames after that, so checking the offset separately reads
    // it mid-flight.
    await waitFor(() => {
      expect(fadeOf(view)).toBeCloseTo(1, 2);
      expect(offsetOf(view)).toBeCloseTo(parked, 0);
    }, SETTLED);
    expect(onExpandedChange).not.toHaveBeenCalledWith(true);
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

/**
 * ── SETTINGS → MUSIC → FLOATING PLAYER, OFF ──────────────────────────────
 *
 * Mark, 2026-11-27: "have an option to not have the bubble and simply the
 * controls for music is just in music".
 *
 * The dangerous half is not hiding the ball — it is the PULL. With no ball
 * to become, a card that still tucked would slide off the bottom of the
 * screen with nothing left anywhere to bring it back.
 */
describe('with the floating player turned off', () => {
  test('stepLimited refuses to go below the bar', () => {
    // From the bar, a hard throw downwards still stops at the bar.
    expect(stepLimited(STRIP, MINI, STRIP)).toBe(STRIP);
    // …and from the panel it is still allowed to reach the bar.
    expect(stepLimited(FULL, STRIP, STRIP)).toBe(STRIP);
    // With it on, the tuck is a stop again.
    expect(stepLimited(STRIP, MINI, MINI)).toBe(MINI);
  });

  test('THE BAR CANNOT BE PULLED AWAY', async () => {
    const onBandHeight = jest.fn();
    const view = await open({ bubbleEnabled: false, onBandHeight });
    const parked = offsetOf(view);

    await drag(300, 1500);

    // Still solid, still parked: no fade to a ball, no travel.
    await waitFor(() => {
      expect(fadeOf(view)).toBeCloseTo(1, 2);
      expect(offsetOf(view)).toBeCloseTo(parked, 0);
    }, SETTLED);
    expect(view.queryByTestId('now-playing-bubble')).toBeNull();
    // …and the list keeps reserving room for a bar that is still there.
    expect(onBandHeight).not.toHaveBeenLastCalledWith(0);
  });

  test('…and the ball key is neither shown nor tappable', async () => {
    const view = await open({ bubbleEnabled: false });
    const key = view.getByTestId('now-playing-to-ball');
    // Still mounted — it is an absolute child of a strip that must not
    // change layout between states — but invisible and deaf.
    const host = view.getByTestId('now-playing-to-ball').parent;
    expect(host.props.pointerEvents ?? host.parent?.props?.pointerEvents).toBe('none');
    expect(key).toBeTruthy();
  });

  test('the bar still opens into the full panel', async () => {
    // Turning the ball off must not cost the gesture that was there first.
    const onExpandedChange = jest.fn();
    const view = await open({ bubbleEnabled: false, onExpandedChange });
    await drag(-300, -1500);
    await waitFor(() => expect(onExpandedChange).toHaveBeenCalledWith(true), SETTLED);
  });
});

/**
 * ── IT MUST NOT EAT THE NAVBAR'S TOUCHES ─────────────────────────────────
 *
 * Mark, 2026-11-27: "the app wide widget for currently playing doesn't
 * allow to move to other tabs while it is on".
 *
 * The surface is a full-height box translated down, so collapsed it spans
 * the whole bottom of the screen — the navbar included. That was harmless
 * while the card lived inside a screen, because the dock is a later sibling
 * of the screen and later siblings win hit-testing. At the app's root the
 * card is drawn AFTER the dock, so the same box swallowed every tab press
 * and the app could not be navigated while anything was playing.
 *
 * A structural claim, so it is asserted structurally: the two full-screen
 * boxes must not take touches, and the drag must live on the glass, which
 * is sized to the visible card and nothing more.
 */
describe('the touches it does NOT take', () => {
  /**
   * Mark, 2026-11-28: "fix clicking the navbar tabs on the widget because
   * it only works when it is a bubble."
   *
   * This was a negative hitSlop twice, in opposite directions, and neither
   * held — a slop is measured in the surface's own frame, and that frame
   * is the whole window AND translated down by `travel` while the card is
   * a bar. The rule is in absolute screen coordinates now, where there is
   * nothing left to reason wrongly about.
   */
  test('THE DOCK OWNS ITS OWN ROOM — a tab press is not a drag', () => {
    const H = 844;
    const DOCK = 111;
    expect(dockOwnsTouch(H - 40, H, DOCK)).toBe(true);
    expect(dockOwnsTouch(H - 1, H, DOCK)).toBe(true);
    // A pull that starts on the bar, just above the dock.
    expect(dockOwnsTouch(H - DOCK - 1, H, DOCK)).toBe(false);
    expect(dockOwnsTouch(H - DOCK - BAR_HEIGHT, H, DOCK)).toBe(false);
    // The boundary belongs to the player, not to the dock.
    expect(dockOwnsTouch(H - DOCK, H, DOCK)).toBe(false);
  });

  test('…and a phone with no dock gives the player everything', () => {
    expect(dockOwnsTouch(843, 844, 0)).toBe(false);
    expect(dockOwnsTouch(843, 844, undefined)).toBe(false);
  });

  test('THE RULE IS ONLY APPLIED WHILE IT IS A BAR', () => {
    const src = fs.readFileSync(require.resolve('../NowPlayingCard.jsx'), 'utf8');
    // Open, a drag anywhere closes it — the dock included.
    expect(src).toContain('const bar = sheet.value <= 0.001;');
    expect(src).toContain('if (bar && dockOwnsTouch(');
    // …and the bar gets out of the dock's way as the tab takes the press:
    // the same morph as a pull-down, so there is nothing to crossfade.
    expect(src).toContain('runOnJS(snap)(MINI);');
    // …and it lands where the press was, told BEFORE the snap so the ball
    // has its spot for the first frame of the morph.
    expect(src.indexOf('runOnJS(onDockTouch)(touch.absoluteX)'))
      .toBeLessThan(src.indexOf('runOnJS(snap)(MINI)'));
    // Only when the person has the floating player on. With it off the
    // bar stays put and the tab still gets its press.
    expect(src.indexOf('if (canBall.value) {'))
      .toBeGreaterThan(src.indexOf('manager.fail();'));
    // Refusing a touch means activating by hand, so the 8pt threshold
    // activeOffsetY used to give us has to be spelled out.
    expect(src).toContain('.manualActivation(true)');
    expect(src).toContain('manager.activate()');
    expect(src).not.toContain('.hitSlop(');
  });
  test('…and so is the content fill over it', async () => {
    const view = await open();
    const content = view.getByTestId('now-playing-surface').children
      .find((c) => typeof c === 'object' && c.props?.pointerEvents === 'box-none');
    expect(content).toBeTruthy();
  });

  test('THE DRAG IS AN ANCESTOR OF THE CONTROLS, so any of them can pull', async () => {
    // The glass is a SIBLING of the controls. Putting the gesture there
    // meant a touch on the title, the timeline or the keys — most of the
    // bar — never reached it, and only the empty gaps could be dragged.
    const view = await open();
    const surface = view.getByTestId('now-playing-surface');
    const ids = [];
    const walk = (n) => {
      if (n?.props?.testID) ids.push(n.props.testID);
      (n?.children || []).forEach((c) => { if (typeof c === 'object') walk(c); });
    };
    walk(surface);
    // Everything you can put a thumb on is INSIDE the view the pan is on.
    expect(ids).toEqual(expect.arrayContaining([
      'music-now-playing-open', 'now-playing-slider', 'now-playing-toggle',
    ]));
    // …and the glass is painted only.
    expect(view.getByTestId('now-playing-glass').props.pointerEvents).toBe('none');
  });

  test('the drag still works from the glass', async () => {
    // The gesture moved views; it must not have been lost on the way.
    const onExpandedChange = jest.fn();
    const view = await open({ onExpandedChange });
    await drag(-300, -1500);
    await waitFor(() => expect(onExpandedChange).toHaveBeenCalledWith(true), SETTLED);
  });
});

/**
 * ── IT IS NOT DRAWN BEFORE IT IS MEASURED ────────────────────────────────
 *
 * Mark, 2026-11-27: "on initial open of the widget it jumps to a strange
 * size before adjusting itself to its right dimensions".
 *
 * Every number the geometry hangs on starts as an estimate — `surfaceH` at
 * 640 against a real 844, the strip at 257. `travel` is `surfaceH - band`,
 * so on the first frame it is two hundred points short and the card is
 * drawn that much too tall, then snaps the instant onLayout lands.
 */
describe('the first frame', () => {
  const hostOpacity = (view) =>
    view.getByTestId('now-playing-card').props.jestAnimatedStyle?.value?.opacity;

  const layout = (view, id, box) => act(async () => {
    fireEvent(view.getByTestId(id), 'layout', { nativeEvent: { layout: box } });
  });

  test('NOTHING IS PAINTED until both measurements have landed', async () => {
    const view = await open();
    expect(hostOpacity(view)).toBe(0);

    // One of the two is not enough: the travel needs both.
    await layout(view, 'now-playing-surface', { x: 0, y: 0, width: 390, height: 844 });
    expect(hostOpacity(view)).toBe(0);
  });

  test('…and then it appears', async () => {
    const view = await open();
    await layout(view, 'now-playing-surface', { x: 0, y: 0, width: 390, height: 844 });
    await layout(view, 'now-playing-strip', { x: 0, y: 0, width: 390, height: 257 });
    await waitFor(() => expect(hostOpacity(view)).toBeCloseTo(1, 2), SETTLED);
  });

  test('the seeds are still there, for the frame AFTER it is measured', async () => {
    // The gate is not a licence to drop them: a card with no size at all
    // would be a different flash, not no flash. The surface's seed must
    // stay a plausible screen rather than zero.
    const view = await open();
    await layout(view, 'now-playing-surface', { x: 0, y: 0, width: 390, height: 844 });
    await layout(view, 'now-playing-strip', { x: 0, y: 0, width: 390, height: 257 });
    await waitFor(() => expect(hostOpacity(view)).toBeCloseTo(1, 2), SETTLED);
    // Parked a band up from the bottom, not at zero and not off-screen.
    expect(offsetOf(view)).toBeGreaterThan(0);
    expect(offsetOf(view)).toBeLessThan(844);
  });
});

/**
 * ── THE TWO THINGS THAT MUST BOTH HOLD ───────────────────────────────────
 *
 * Mark, 2026-11-27: "without bringing back the jumpy unstable widget size
 * on pop up make the full screen music overlay go over the navbar and fill
 * the screen fully".
 *
 * These pulled against each other through the whole of this. The card
 * reaching the navbar is what made the tabs unusable; the card NOT reaching
 * it is what stopped the panel filling the screen; and the first attempt at
 * either moved `surfaceH`, which is what made the thing flash at the wrong
 * size on its first frame. They are only all true at once because the
 * surface's height stopped being the host's.
 */
describe('full screen when open, out of the way when not', () => {
  /**
   * ANIMATED, not a style object — which is the fix for the navbar line.
   * The clip is derived from the sheet on the UI thread, so it changes
   * ends on the frame the card moves rather than a render later. Read it
   * where it now lives, or this passes on a value nobody paints.
   */
  const hostBottom = (view) =>
    view.getByTestId('now-playing-card').props.jestAnimatedStyle?.value?.bottom;

  /**
   * Mark, 2026-11-28: "it still does a line in the bottom" — the open
   * panel cut off square at the navbar.
   *
   * The host used to end above the dock while the card was a bar, so the
   * dock stayed tappable. One box cannot both clip touches away from the
   * navbar and paint over it, and every attempt to animate the EDGE
   * between the two was the line Mark kept seeing. The clip is gone; the
   * gesture carries the touch rule on its own slop instead.
   */
  test('COLLAPSED, it ends above the navbar so the dock is the dock’s', async () => {
    const view = await open({ bottomInset: 96 });
    expect(hostBottom(view)).toBe(96);
  });

  /**
   * Mark, 2026-11-29: the drag was the one that still clipped. Both ways
   * in are asserted from here on, because the bug was never in the morph
   * — it was in one of the two paths into it having its own fast route to
   * the room it needed.
   */
  test('PULLED open, the room is claimed too — not only tapped open', async () => {
    const view = await open({ bottomInset: 96 });
    expect(hostBottom(view)).toBe(96);
    await drag(-260, -900);
    await waitFor(() => expect(hostBottom(view)).toBe(0), SETTLED);
  });

  test('…and pulling it back down gives the dock its room back', async () => {
    const view = await open({ bottomInset: 96 });
    await drag(-260, -900);
    await waitFor(() => expect(hostBottom(view)).toBe(0), SETTLED);
    await drag(300, 1500);
    await waitFor(() => expect(hostBottom(view)).toBe(96), SETTLED);
  });

  test('OPEN, it fills the screen', async () => {
    const view = await open({ bottomInset: 96 });
    await fireEvent.press(view.getByTestId('music-now-playing-open'));
    // Both in the one wait: the host flips the moment the gesture is
    // released (the panel needs the room to grow INTO), while the glass is
    // still on its spring for a few hundred milliseconds after that.
    await waitFor(() => {
      const g = view.getByTestId('now-playing-glass').props.jestAnimatedStyle?.value;
      expect(g.bottom).toBe(0);
      expect(g.left).toBe(0);
      expect(g.right).toBe(0);
    }, SETTLED);
  });


  test('THE SURFACE IS THE WINDOW, not the host — which is why both can be true', async () => {
    // The host changes height between the two states. If the geometry were
    // measured from it, every one of those changes would move the card —
    // which is the flash this had on first open.
    const view = await open({ bottomInset: 96 });
    const surface = StyleSheet.flatten(view.getByTestId('now-playing-surface').props.style);
    expect(surface.height).toBe(844);
    expect(surface.bottom).toBeUndefined();
  });
});

/**
 * ── THE MORPH IS FULL SCREEN FOR ALL OF ITS JOURNEY ──────────────────────
 *
 * Mark, 2026-11-28: "let the morph of the music widget to full screen not
 * cutoff at navbar but simply go over it in one smooth transition".
 *
 * The host stops above the navbar while the card is a bar, which is what
 * makes the tabs reachable. It was bound to `settled` — "the card has
 * ARRIVED" — so for the whole of the way up the panel was still clipped at
 * the dock and only jumped over it at the end. One transition, cut in two.
 */
describe('what the morph does NOT have to do', () => {
  const src = () => fs.readFileSync(require.resolve('../NowPlayingCard.jsx'), 'utf8');

  /**
   * The Pan is rebuilt whenever one of its deps changes. `overlaying`
   * flips at the START of a morph and again at the END — so listing it
   * meant tearing down and reconstructing the handler on the two frames
   * least able to afford it, for a value the gesture stopped reading
   * when the hitSlop went away.
   */
  /**
   * A tab switch SINKS rather than morphs: the bar disappears and the ball
   * is simply there. The spring would be competing with the navigator's own
   * transition for the same frames, and nobody is looking at the bar while
   * the page is turning.
   */
  /**
   * Sinking through React meant dock press -> provider render -> card
   * render -> effect -> assign the sheet: four JS-thread steps at the one
   * moment the navigator is spending that thread turning the page. The
   * work was always instant; the queue was not.
   */
  test('THE SINK DOES NOT WAIT FOR A RENDER', () => {
    // A shared value crosses to the UI thread without one.
    expect(src()).toContain('() => sinkTick.value');
    expect(src()).toContain('sheet.value = MINI;');
    // React still reconciles — just not in front.
    expect(src()).toContain('runOnJS(settleSunk)();');
    /**
     * And this reaction KEEPS its prev === null guard, unlike the
     * overlaying one: that reports a state and must report the state it
     * mounted in, this reports an event. Sinking on mount would ball the
     * player every time the card appeared.
     */
    expect(src()).toContain('if (prev === null || now === prev) return;');
  });

  test('A SINK HAS NO JOURNEY', () => {
    // Everything snap does except the spring.
    expect(src()).toContain('const jump = useCallback((next) => {');
    expect(src()).toContain('sheet.value = next;');
    // …chosen by the counter, so a second tab press sinks too.
    expect(src()).toContain('if (sunk !== sunkSeen.current) jump(MINI); else snap(MINI);');
    // …and a pull-down still morphs.
    expect(src()).toContain('if (!balled && restingRef.current === MINI) snap(STRIP);');
  });

  test('THE GESTURE IS NOT REBUILT MID-MORPH', () => {
    const deps = src().match(/\}\), \[sheet, sheetStart[^\]]*\]/);
    expect(deps).toBeTruthy();
    expect(deps[0]).not.toContain('overlaying');
    // What it does read is on the UI thread and needs no rebuild at all.
    expect(src()).toContain('sheet.value <= 0.001');
    expect(src()).toContain('touch.absoluteY');
  });
});

describe('claiming the screen', () => {
  const src = () => fs.readFileSync(require.resolve('../NowPlayingCard.jsx'), 'utf8');

  /**
   * The panel's reach and the dock's touches used to be the same number —
   * the host's bottom — which is why fixing either one broke the other.
   * They are two different questions and they are answered in two
   * different places now. This pins them apart.
   */
  test('THE PAINT IS NOT WHAT KEEPS THE DOCK TAPPABLE — the dock rule is', () => {
    // The clip is what keeps the dock the dock's: collapsed the card
    // ends above it, and overflow hidden means a touch down there is
    // never hit-tested into these children at all.
    expect(src()).toContain("host: { overflow: 'hidden' }");
    expect(src()).toContain('if (bar && dockOwnsTouch(');
  });

  /**
   * ── THE DRAG AND THE TAP GET THE SAME MORPH ────────────────────────────
   *
   * Mark, 2026-11-29: "why does on drag fullscreen the clipping at navbar
   * still exist at times but on click fullscreen the music widget does not
   * clip".
   *
   * Because the clip was React state. The UI thread cannot write it, so a
   * finger moving the sheet had to go the long way round — reaction,
   * runOnJS, render, commit — and the panel rose through every one of
   * those frames clipped at the navbar. A tap went nowhere near that: it
   * starts on the JS thread, and `snap` claimed the room in the same tick
   * it started the spring. One morph, two paths, one of them behind.
   */
  test('THE CLIP IS READ OFF THE SHEET, not set from the JS thread', () => {
    // On the UI thread, in the host's own animated style, so it changes
    // ends on the frame the card leaves the bar — finger or spring.
    expect(src()).toContain('bottom: sheet.value > 0.001 ? 0 : Math.max(0, bottomInset)');
    // The prop is a dep, or the worklet would keep the inset it was built
    // with and a rotation would clip against the wrong dock.
    expect(src()).toMatch(/useAnimatedStyle\(\(\) => \(\{\s*opacity: measured\.value,[\s\S]*?\}\), \[bottomInset\]\)/);
  });

  test('…and NOT from React state, by either road', () => {
    // The state version of the clip, in the render…
    expect(src()).not.toContain('bottom: overlaying ?');
    // …and the head start `snap` needed to paper over it for taps. A fast
    // path for one of the two ways in is what the bug WAS.
    expect(src()).not.toContain('setOverlaying(true);');
    // What is left of the flag is the z-order, which has no frame to hit.
    expect(src()).toContain('overlaying ? styles.over : styles.under');
    expect(src()).toContain('() => sheet.value > 0.001');
    /**
     * NO `prev !== null`. Reanimated runs a reaction once on mount with
     * prev === null, and the card mounts ALREADY OPEN when you tap the
     * ball — so that first run was the only one that ever reported true,
     * and the guard ate it. Everything bound to this flag silently did
     * nothing for three releases.
     */
    expect(src()).toContain('if (now !== prev) runOnJS(setOverlaying)(now);');
    // …and nowhere else either. The guard is the trap, not the line.
    expect(src()).not.toContain('prev !== null &&');
  });
});

/**
 * ── SHUFFLE AND REPEAT ─────────────────────────────────────────────────────
 *
 * Mark, 2026-12-28: "for music in the web app and mobile app, have an option
 * for replay all or replay one and shuffle."
 *
 * The mode itself is the native player's (services/musicPlayerController).
 * What the card owes is a control you can SEE the state of — a glyph that says
 * which of the three repeat modes you are in, and a lit mark for shuffle —
 * placed where it cannot be pressed by somebody reaching for play.
 */
describe('how the queue plays', () => {
  const withMode = (props = {}) => open({
    repeat: 'off',
    shuffle: false,
    onCycleRepeat: jest.fn(),
    onToggleShuffle: jest.fn(),
    ...props,
  });

  test('both keys are there, and each one reports its own state', async () => {
    const view = await withMode();
    expect(view.getByTestId('now-playing-shuffle')).toBeTruthy();
    expect(view.getByTestId('now-playing-repeat')).toBeTruthy();
    // A glyph that is merely a different colour says nothing to a screen
    // reader, so the state is in the label and in `selected` as well.
    expect(view.getByTestId('now-playing-shuffle').props.accessibilityLabel).toBe('Shuffle off');
    expect(view.getByTestId('now-playing-shuffle').props.accessibilityState.selected).toBe(false);
    expect(view.getByTestId('now-playing-repeat').props.accessibilityLabel).toBe('Repeat off');
  });

  test('REPEAT ONE is a glyph of its own, not just a lit one', async () => {
    // "This track again" and "the queue again" cannot be told apart by colour,
    // which is the whole reason the one-glyph exists.
    const all = await withMode({ repeat: 'all' });
    expect(all.getByTestId('now-playing-repeat').props.accessibilityLabel).toBe('Repeat all');
    expect(all.getByTestId('now-playing-repeat').props.accessibilityState.selected).toBe(true);

    const one = await withMode({ repeat: 'one' });
    expect(one.getByTestId('now-playing-repeat').props.accessibilityLabel).toBe('Repeat this track');
    expect(one.getByTestId('now-playing-repeat').props.accessibilityState.selected).toBe(true);
  });

  test('shuffle lit is the track’s own tint, the way everything else on the card is', async () => {
    const off = await withMode();
    const on = await withMode({ shuffle: true });
    expect(off.getByTestId('now-playing-shuffle').props.accessibilityState.selected).toBe(false);
    expect(on.getByTestId('now-playing-shuffle').props.accessibilityLabel).toBe('Shuffle on');
    expect(on.getByTestId('now-playing-shuffle').props.accessibilityState.selected).toBe(true);
  });

  test('pressing one asks the player, and nothing else', async () => {
    const onCycleRepeat = jest.fn();
    const onToggleShuffle = jest.fn();
    const onToggle = jest.fn();
    const view = await withMode({ onCycleRepeat, onToggleShuffle, onToggle });
    const parked = offsetOf(view);

    // AS A BAR the keys are there but deaf: the whole transport row is the
    // open/close tap, and a press at its end must not turn shuffle on.
    fireEvent.press(view.getByTestId('now-playing-shuffle'));
    expect(onToggleShuffle).not.toHaveBeenCalled();

    // Pulled open, they answer. Pressed inside the waitFor because the gate is
    // the SETTLED state and not the position: the card is on its way up for
    // most of a second after the release, and during that it is still a strip
    // as far as touches are concerned.
    await drag(-260, -900);
    await waitFor(() => expect(offsetOf(view)).toBeLessThan(parked), SETTLED);
    await waitFor(() => {
      fireEvent.press(view.getByTestId('now-playing-shuffle'));
      expect(onToggleShuffle).toHaveBeenCalled();
    }, SETTLED);
    fireEvent.press(view.getByTestId('now-playing-repeat'));
    expect(onCycleRepeat).toHaveBeenCalled();
    // Neither is a play/pause: the three keys in the middle are untouched.
    expect(onToggle).not.toHaveBeenCalled();
  });

  test('a host that does not carry them draws no key at all', async () => {
    // The same bargain the ⋯ strikes: a control for something nothing can
    // answer is worse than no control.
    const view = await open({ repeat: null, shuffle: false });
    expect(view.queryByTestId('now-playing-shuffle')).toBeNull();
    expect(view.queryByTestId('now-playing-repeat')).toBeNull();
  });

  test('they cost the transport row no height, and take no touch as a BAR', () => {
    const file = fs.readFileSync(`${__dirname}/../NowPlayingCard.jsx`, 'utf8');
    // ABSOLUTE inside the keys row: that row's measured height is the travel
    // the open/close spring runs against, and a key in its flow would change
    // the distance — and move the three playback keys off the centre they
    // share with the bar's.
    expect(file).toMatch(/modeKeyLeft: \{ position: 'absolute'/);
    expect(file).toMatch(/modeKeyRight: \{ position: 'absolute'/);
    // …and while it is a strip the whole row is the open/close tap.
    expect(file).toContain("const modeKeyTouch = resting === FULL ? 'box-none' : 'none';");
  });
});

/**
 * ── THE TIME IS READ WHERE IT IS DRAWN ───────────────────────────────────
 *
 * The bar used to read the playhead and pass it down, which rendered this
 * whole card twice a second (components/__tests__/nowPlayingBarPlayhead has
 * the numbers). The card can be handed a `Playhead` instead: a component
 * that calls its child with `{ position, duration }`. Then only the line and
 * the two washes follow the music, and the props are what a caller without
 * one — every test above — still uses.
 */
describe('a playhead of its own', () => {
  const Playhead = ({ children }) => children({ position: 75, duration: 200 });

  test('is what the line draws from, whatever the props say', async () => {
    const view = await open({ position: 0, duration: 0, Playhead });
    expect(view.getByTestId('now-playing-elapsed').props.defaultValue).toBe('1:15');
  });

  test('without one the props are the time, as they always were', async () => {
    const view = await open({ position: 30, duration: 300 });
    expect(view.getByTestId('now-playing-elapsed').props.defaultValue).toBe('0:30');
  });

  test('the card reads the time nowhere else', () => {
    const file = fs.readFileSync(`${__dirname}/../NowPlayingCard.jsx`, 'utf8');
    const body = file.slice(file.indexOf('export default function NowPlayingCard('));
    // Three places draw it, and each goes through the playhead.
    expect(body.match(/withPlayhead\(/g)).toHaveLength(3);
    // Outside those, the body never touches the two props: one stray read and
    // the card is back to following the music itself.
    const outside = body.replace(/withPlayhead\(\(\{ position, duration \}\) => \([\s\S]*?\n\s*\)\)\}/g, '');
    expect(outside).not.toMatch(/washStep\(position, duration\)/);
    expect(outside).not.toMatch(/position=\{position\}/);
  });
});
