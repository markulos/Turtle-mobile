/**
 * NowPlayingCard — the transport strip and the now-playing panel, as ONE card.
 *
 * Mark, 2026-11-26: "similar to the code for the to-do drag up for the planner
 * can you make the currently playing overlay drag card be unified with its
 * panel on close and on drag up open and make a transform animation so it
 * stays low but moves up a bit the header and then the timeline can go up a
 * bit and the album/soundwave card over it. make it expand transform and
 * seamless."
 *
 * ── WHAT THIS REPLACES ───────────────────────────────────────────────────
 *
 * There used to be two surfaces: a pinned strip at the bottom of MusicVault,
 * and a separate full-screen NowPlayingPanel that slid up over it. Two mounts,
 * two animated values, two sets of transport keys wired to the same handlers.
 * Opening was a switch — 12pt of upward travel called setState and a different
 * view flew in from off-screen. Nothing about it was continuous, and the two
 * could disagree about what was playing for a frame.
 *
 * Now there is one card, always mounted while a track is loaded, and ONE
 * shared value:
 *
 *     sheet = 0  →  collapsed: only the strip band shows above the dock
 *     sheet = 1  →  expanded:  the card fills the screen, cover and all
 *
 * The finger drives that value 1:1, and on release it springs to the nearer
 * end CARRYING THE FLING'S VELOCITY, so letting go is the moment the finger
 * stops steering rather than a restart from rest. Grabbing it mid-spring
 * continues from wherever it got to, because the gesture writes the value the
 * spring is driving. This is the planner day sheet's drive, which is the one
 * Mark named (TasksScreen/components/CalendarView.jsx, `sheet`/`headerPan`).
 *
 * ── HOW IT EXPANDS WITHOUT ANYTHING RE-LAYING OUT ────────────────────────
 *
 * The load-bearing rule, inherited from the planner: nothing that changes with
 * collapsed/expanded may change a LAYOUT height, because the measured heights
 * are the distance the spring is animating against. A style that re-lays out
 * mid-spring changes the travel underneath the spring. So every difference
 * between the two states is a transform:
 *
 *   · the SURFACE (the card's own background) is a full-height absolute fill
 *     translated DOWN by `travel` when collapsed. Its top edge is therefore
 *     the band's top edge, and it sweeps up as the card opens. Its bottom runs
 *     off the screen, where the host clips it — which is why the rounded top
 *     corners survive the whole trip and no height is ever animated.
 *
 *   · the CONTENT is an absolute fill of that surface, counter-translated by
 *     the same `travel`, so it stays pinned to the screen while the surface
 *     slides over it. The clip edge moves; the controls do not.
 *
 *   · the controls COMPACT toward the bottom when collapsed, by scale + a
 *     translate that takes up the slack the scale left:
 *
 *       keys    scale 0.68 → 1,  down by  slackKeys/2        (re-seats itself)
 *       slider            —   ,  down by  slackKeys           (follows the keys)
 *       titles  scale 0.80 → 1,  down by  slackKeys + slackTitle/2
 *
 *     which is exactly the motion asked for: the header stays low and comes up
 *     a bit, the timeline comes up a bit behind it, and the gap they leave is
 *     where the album card arrives.
 *
 *   · the COVER fades and settles the last of the way in. It is the one thing
 *     that does not exist in the collapsed state, so it is the one thing
 *     allowed to appear rather than move.
 *
 * `bandOf` is the whole geometry in one pure function, and it is exported
 * because it is also what the vault reserves at the bottom of its list.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Dimensions, Pressable, StyleSheet, Text, TextInput, View,
} from 'react-native';
import { Image } from 'expo-image';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import Reanimated, {
  runOnJS, useAnimatedProps, useAnimatedStyle, useSharedValue, withSpring,
} from 'react-native-reanimated';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { StatusBar } from 'expo-status-bar';
import { BlurView } from 'expo-blur';
import { LinearGradient } from 'expo-linear-gradient';
import { dimBlurProps, panelFrostDim, panelSheen } from '../../../utils/frostedChat';
import SoundwaveArt from './SoundwaveArt';
import PreparingRing from './PreparingRing';
import { impactHaptic, tapHaptic } from '../../../utils/haptics';

// The ReText pattern, exactly as TimelineScrubber uses it: a TextInput is the
// only text node whose contents can be written from the UI thread.
const AnimatedText = Reanimated.createAnimatedComponent(TextInput);

/**
 * ── TURNING A PANEL INTO A STRIP WITHOUT A SECOND SET OF CONTROLS ────────
 *
 * The expanded layout is the real one; collapsed is the same boxes, scaled
 * and slid down into each other's whitespace. Nothing re-lays out, which is
 * the rule the whole card hangs on.
 *
 * The SCALES are what the eye reads as "a bar": a 68pt play key at 0.55 is
 * 37pt, and a 20pt title at 0.7 is 14 — which is within a point of the sizes
 * the old strip used.
 */
export const KEYS_SCALE = 0.55;
export const TITLE_SCALE = 0.7;

/**
 * …and the OVERLAPS are the rest of it. Scaling alone leaves the panel's
 * generous spacing behind — it only shrinks the ink, not the air around it —
 * and a 280pt "bar" is most of a phone.
 *
 * Each number is the dead space in the block BELOW, so the two never collide:
 *
 *   · the timeline comes down only a few points. There is less room here
 *     than it looks: the keys shrink about their CENTRE and then slide back
 *     down to re-seat, so the slack their scale left is already spent, and
 *     spending it twice put the elapsed time level with the play key.
 *   · the slider block carries 14pt of top padding and centres a 5pt track in
 *     a 44pt target, which is 33 of nothing above the line. The title comes
 *     down 24 of that.
 */
export const OVERLAP_SLIDER = 6;
export const OVERLAP_TITLES = 24;

/**
 * The release spring — CRITICALLY DAMPED, and that is the fix for "it lags at
 * the end".
 *
 * The planner's sheet is underdamped (damping 21 on 205/0.9, a ratio of 0.77)
 * and that slight pass-beyond-and-settle is most of what makes it feel real.
 * It cannot work here: this card's top edge rests just under the hood, so the
 * overshoot had nowhere to go and was being clamped away. The card hit the top
 * and STOPPED, and then nothing happened for a fifth of a second while the
 * spring quietly settled from 1.02 back to 1 behind the clamp. Dead time at
 * the end of a gesture is exactly what reads as lag.
 *
 * 2·√(stiffness·mass) = 2·√198 = 28.1, so damping 28 is the fastest approach
 * that never passes the stop. Nothing to hide, nothing to wait for: the
 * movement ends when the movement ends.
 */
const SPRING = { damping: 28, stiffness: 220, mass: 0.9 };

// How much of the fling to project past the finger before deciding which stop
// it was headed for: 120ms of travel at the speed it left at. ABOVE the
// worklets that read it — a worklet freezes the constants it can see when it
// is DEFINED, and one declared below arrives as undefined.
export const FLING_PROJECTION = 0.12;

/**
 * ── THE THIRD STOP ───────────────────────────────────────────────────────
 *
 * Mark, 2026-11-26: "in collapsed mode make it possible to drag down to
 * collapse it more".
 *
 * So the value runs -1 → 0 → 1: tucked away, strip, panel. Tucked, the card
 * slides further down until only this much of it is left — the grab handle
 * and the name of what is playing, which is enough to say the music is still
 * there and to be the target that brings it back. Everything below that goes
 * with it, and the vault's list gets the room.
 */
export const MINI = -1;
export const STRIP = 0;
export const FULL = 1;
export const MINI_PEEK = 52;

/**
 * How much further down the card goes when it is tucked away.
 *
 * `footer` is the strip's own bottom padding — the dock's room plus a breath.
 * It has to come OFF the tuck: the bottom of the band is that padding, so
 * tucking by the whole band less the peek slides the name down behind the
 * floating dock, which is a peek you cannot read and cannot tap. Leaving the
 * footer in place parks the sliver just above the dock, where the rest of the
 * app ends.
 */
export function tuckOf(band, footer) {
  'worklet';
  return Math.max(0, band - MINI_PEEK - Math.max(0, footer));
}

/**
 * Where the card sits, in POINTS below its open position.
 *
 * The two halves of the value are different distances — 0→1 is the whole
 * card, 0→-1 is a hundred-odd points — so anything that has to be 1:1 with a
 * finger works here, in points, and converts back with `sheetAt`. Driving the
 * gesture in sheet units instead made the tuck crawl at a quarter speed.
 */
export function positionOf(sheet, travel, tuck) {
  'worklet';
  if (sheet >= 0) return travel * (1 - Math.min(1, sheet));
  return travel + tuck * Math.min(1, -sheet);
}

/** …and back again. The exact inverse, so a drag never drifts. */
export function sheetAt(position, travel, tuck) {
  'worklet';
  if (position <= travel) return travel > 0 ? 1 - position / travel : FULL;
  return tuck > 0 ? -Math.min(1, (position - travel) / tuck) : STRIP;
}

/**
 * ONE GESTURE, ONE STEP.
 *
 * A hard flick down from the panel projects far enough to be nearest the
 * tucked stop, and would skip the strip entirely — which is not what anybody
 * means by throwing a sheet closed. The strip is the home position; the tuck
 * is a deliberate extra you ask for from the strip. So a release can only
 * ever move to a neighbouring stop, however hard it was thrown.
 */
export function stepLimited(from, next) {
  'worklet';
  const base = Math.max(MINI, Math.min(FULL, Math.round(from)));
  return Math.max(base - 1, Math.min(base + 1, next));
}

/**
 * Which of the three the card was headed for when the finger left it.
 *
 * Nearest stop to where the fling would have carried it — the same
 * position-plus-projected-velocity rule as before, but in points, because
 * with three stops "past the midpoint" is no longer one question.
 */
export function stopFor(position, velocityY, travel, tuck) {
  'worklet';
  const projected = position + velocityY * FLING_PROJECTION;
  const stops = [FULL, STRIP, MINI];
  let best = STRIP;
  let bestGap = Infinity;
  for (let i = 0; i < stops.length; i += 1) {
    const gap = Math.abs(projected - positionOf(stops[i], travel, tuck));
    if (gap < bestGap) { bestGap = gap; best = stops[i]; }
  }
  return best;
}

/**
 * The collapsed band: how much of the card shows above the dock.
 *
 * The strip's LAYOUT height, less the slack its two scaled blocks give back.
 * Exported pure because it is three things at once — the height the surface
 * stops at, the distance the spring travels, and the room the vault's track
 * list has to keep clear at the bottom — and those three must never be
 * computed twice and drift.
 */
export function bandOf(stripH, keysH, titlesH) {
  'worklet';
  const slack = keysH * (1 - KEYS_SCALE) + titlesH * (1 - TITLE_SCALE);
  return Math.max(0, stripH - slack - OVERLAP_SLIDER - OVERLAP_TITLES);
}

/** How far the surface slides between collapsed and expanded. */
export function travelOf(surfaceH, stripH, keysH, titlesH) {
  'worklet';
  return Math.max(0, surfaceH - bandOf(stripH, keysH, titlesH));
}

/**
 * The TUCKED half of the value, 0 → 1 as it goes from the strip to put away.
 * The mirror of `held`, and the thing the controls fade out on.
 */
export function tuckedOf(sheet) {
  'worklet';
  return sheet >= 0 ? 0 : sheet < -1 ? 1 : -sheet;
}

/**
 * The OPEN half of the value, 0 → 1.
 *
 * Everything that compacts the controls reads this rather than the raw value,
 * because the raw one also runs negative (the tuck, see MINI) and a title at
 * scale 0.4 is not what "collapse it more" meant. Below the strip the card
 * slides away whole; its contents stop changing shape.
 */
export function held(sheet) {
  'worklet';
  return sheet < 0 ? 0 : sheet > 1 ? 1 : sheet;
}


/** mm:ss, and h:mm:ss once there is an hour to show. */
export function clock(seconds) {
  'worklet';

  const s = Math.max(0, Math.floor(Number(seconds) || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const pad = (n) => String(n).padStart(2, '0');
  return h ? `${h}:${pad(m)}:${pad(sec)}` : `${m}:${pad(sec)}`;
}

/** Where a drag has got to along the track, as a fraction, clamped. */
export function fractionAt(x, width) {
  'worklet';
  if (!(width > 0)) return 0;
  const f = x / width;
  return f < 0 ? 0 : f > 1 ? 1 : f;
}

/**
 * The cover, as big as the room above the band allows.
 *
 * `height` is the COVER REGION — what the card has left once the strip has
 * taken its band — not the window. It used to be given the window and a 0.42
 * factor to guess the rest; measuring the region directly is both honest and
 * bigger, and on a short screen it shrinks on its own because the region does.
 * The 32pt of air at each end is what stops it touching the title below it.
 */
export function coverSize(width, height) {
  const byWidth = Math.max(0, width - 64);
  const byHeight = Math.max(0, height - 64);
  return Math.round(Math.max(120, Math.min(byWidth, byHeight, 340)));
}

/**
 * THE INK ON DARK GLASS.
 *
 * The pane is dark in both app modes (utils/frostedChat's panelFrostDim), so
 * the card cannot take its text colours from the app theme: in light mode
 * that is near-black type on a near-black pane. These are the card's own, and
 * they are pushed to the ends — the surface is translucent, so whatever is
 * blurring through it is always doing something to the contrast.
 *
 * The accent is NOT in here. The play key and the played part of the track
 * are Mark's highlight colour, which is chosen to be seen.
 */
const INK = {
  title: '#FFFFFF',
  quiet: 'rgba(255,255,255,0.62)',
  dead: 'rgba(255,255,255,0.30)',
  track: 'rgba(255,255,255,0.22)',
  edge: 'rgba(255,255,255,0.14)',
};

// The pane is dark whatever the app is, so its sheen takes the dark branch:
// on dark glass the light is the only thing that shows.
const DIM = { mode: 'dark' };

// A thin line with a small knob, as in the reference Mark sent: the track is
// a hairline of information and the handle is the only thing on it that is
// supposed to catch the eye. The 44pt TARGET is unchanged — see sliderHit.
// Big enough to still be the primary control with nothing behind it: the
// skip keys are 40, and a 34pt glyph that had been carrying a 68pt disc
// reads as the smallest of the three the moment the disc goes.
const PLAY_GLYPH = 54;

const THUMB = 12;

/**
 * The scrubber. One slider for both states — collapsed it is the thin line the
 * old strip had, expanded it is the handle you can take hold of, and the
 * difference is the thumb's opacity and nothing else.
 *
 * On the UI thread deliberately: a drag that re-rendered this card for every
 * finger position would fight the half-second progress poll underneath it.
 * While the finger is down the elapsed label follows the THUMB rather than the
 * player — otherwise the number says where the music still is and the handle
 * says where you are putting it.
 */
function Slider({ position, duration, onSeek, colors, tint, disabled, grip }) {
  const c = colors;
  const width = useSharedValue(1);
  const frac = useSharedValue(0);
  const dragging = useSharedValue(0);
  const label = useSharedValue(clock(0));
  // What is LEFT, as in the reference Mark sent: "-2:58". A track's remaining
  // time is the question you actually have while it plays; its total length
  // is one you asked once, before you started it.
  const left = useSharedValue('');
  const total = useSharedValue(0);

  useEffect(() => {
    total.value = Number(duration) || 0;
    if (dragging.value) return;
    const d = Number(duration) || 0;
    frac.value = d > 0 ? Math.min(1, Math.max(0, (Number(position) || 0) / d)) : 0;
    label.value = clock(position);
    left.value = d > 0 ? `-${clock(d - (Number(position) || 0))}` : '';
  }, [position, duration, frac, label, left, dragging, total]);

  const commit = useCallback((f) => {
    const d = Number(duration) || 0;
    if (d > 0) onSeek?.(f * d);
  }, [duration, onSeek]);

  const grab = useCallback(() => { impactHaptic('light'); }, []);

  const pan = useMemo(() => Gesture.Pan()
    .enabled(!disabled)
    // The whole point of a handle: it answers the finger where it lands, and
    // the first movement must not have to clear a slop threshold to count.
    // It is also what keeps the CARD's drag off the scrubber's back — this one
    // is already the active handler before the card's 8pt threshold is spent.
    .minDistance(0)
    .onBegin((e) => {
      dragging.value = 1;
      frac.value = fractionAt(e.x, width.value);
      label.value = clock(frac.value * total.value);
      left.value = total.value > 0 ? `-${clock(total.value - frac.value * total.value)}` : '';
      runOnJS(grab)();
    })
    .onUpdate((e) => {
      frac.value = fractionAt(e.x, width.value);
      label.value = clock(frac.value * total.value);
      left.value = total.value > 0 ? `-${clock(total.value - frac.value * total.value)}` : '';
    })
    .onFinalize(() => {
      const f = frac.value;
      dragging.value = 0;
      runOnJS(commit)(f);
    }), [disabled, dragging, frac, label, left, total, width, grab, commit]);

  const fillStyle = useAnimatedStyle(() => ({ width: `${frac.value * 100}%` }));
  // The handle only exists once there is room for it. `grip` is the card's own
  // 0→1, so the thumb grows out of the line as the card opens instead of
  // sitting on a 4pt strip where it would be the biggest thing in the bar.
  const thumbStyle = useAnimatedStyle(() => ({
    left: `${frac.value * 100}%`,
    opacity: grip.value,
    transform: [{ scale: grip.value * (dragging.value ? 1.25 : 1) }],
  }));
  const elapsedProps = useAnimatedProps(() => ({ text: label.value }));
  const leftProps = useAnimatedProps(() => ({ text: left.value }));

  return (
    <View style={styles.sliderBlock}>
      <GestureDetector gesture={pan}>
        {/* The hit area is the row, not the 5pt track: a 5pt target is a
            target you miss, and missing a scrubber moves the music. */}
        <View
          style={styles.sliderHit}
          onLayout={(e) => { width.value = e.nativeEvent.layout.width || 1; }}
          testID="now-playing-slider"
        >
          <View style={[styles.sliderTrack, { backgroundColor: INK.track }]}>
            <Reanimated.View style={[styles.sliderFill, { backgroundColor: tint }, fillStyle]} />
          </View>
          <Reanimated.View
            pointerEvents="none"
            style={[
              styles.thumb,
              { backgroundColor: tint },
              thumbStyle,
            ]}
          />
        </View>
      </GestureDetector>
      <View style={styles.times}>
        {/* Not a field: a label that can be written from the UI thread,
            which a <Text> cannot. */}
        <AnimatedText
          editable={false}
          defaultValue=""
          underlineColorAndroid="transparent"
          style={[styles.time, { color: INK.quiet }]}
          animatedProps={elapsedProps}
          testID="now-playing-elapsed"
        />
        <AnimatedText
          editable={false}
          defaultValue=""
          underlineColorAndroid="transparent"
          style={[styles.time, styles.timeRight, { color: INK.quiet }]}
          animatedProps={leftProps}
          testID="now-playing-remaining"
        />
      </View>
    </View>
  );
}

export default function NowPlayingCard({
  title,
  subtitle,
  artworkUri,
  isPlaying,
  preparing = false,
  preparingPct = 0,
  preparingStalled = false,
  position = 0,
  duration = 0,
  canPrev = false,
  canNext = false,
  onPrev,
  onNext,
  onToggle,
  onSeek,
  colors,
  tint,
  /** Room the floating dock takes at the foot of the screen. */
  bottomInset = 0,
  /** The hood. The card's top edge stops under it when expanded. */
  topInset = 0,
  /**
   * The live app theme. Only `mode` is read, and only by the glass: the frost,
   * the blur and the sheen each take the dark or the light branch, and the
   * colour map alone cannot say which.
   */
  theme = { mode: 'light' },
  /** Spectrum bars over the cover (ThemeContext.soundwave). */
  soundwave = false,
  /** The transport is dead until the player is ready. */
  ready = true,
  /**
   * What the play key is CALLED right now.
   *
   * Supplied by the vault rather than worked out here, because while a track
   * is being found the honest label is how far in the wait is ("Finding the
   * audio… 42%") and after a stall it is an instruction ("tap to try again").
   * Both of those come out of the ladder's own progress, which lives up
   * there. A flat "Loading" is the thing somebody presses twice.
   */
  toggleLabel = null,
  /** The follow-along line, when this track has a transcript. */
  caption = null,
  onPressCaption,
  /**
   * (expanded: boolean) => void — the card reached, or is committed to, an
   * end. True fires on RELEASE so the host can lift its pager before the card
   * arrives over the header; false waits for the settle, so nothing paints
   * back over a card that is still moving.
   */
  onExpandedChange,
  /** (points: number) => void — how much the collapsed card occupies. */
  onBandHeight,
  testID = 'now-playing-card',
}) {
  const c = colors;

  // ── the drive ──────────────────────────────────────────────────────────
  const sheet = useSharedValue(0);
  const sheetStart = useSharedValue(0);
  // Measured. Seeded non-zero so the first frame computes a collapsed card
  // rather than a travel of nothing, which would flash it open on mount.
  const surfaceH = useSharedValue(640);
  const stripH = useSharedValue(190);
  const keysH = useSharedValue(92);
  const titlesH = useSharedValue(46);
  // Seeded from the window rather than waiting for the first layout: a cover
  // that starts at zero is a frame of empty card behind the clip edge, and —
  // since the region it measures is only the space the band leaves — the
  // window is already the right order of magnitude. onLayout refines it.
  const [cover, setCover] = useState(() => {
    const win = Dimensions.get('window');
    return coverSize(win.width, win.height);
  });
  // The strip's own bottom padding, where a worklet can read it: the tuck has
  // to leave this much alone (see tuckOf).
  const footerH = useSharedValue(0);
  // The region's own height, for the cover's travel below.
  const coverRegionH = useSharedValue(0);

  /**
   * Which end we are at, as a REF.
   *
   * State here would land a full re-render of this card on the first frame of
   * every spring — the planner's note records that as "the hitch you feel as
   * the panel starts moving". The one thing that genuinely needs a render is
   * the scrim's pointerEvents, and that is allowed to wait for the settle.
   */
  const expandedRef = useRef(false);
  const [settled, setSettled] = useState(false);
  // Which of the three stops the card is parked at. The ref is what the tap
  // reads (no render in the way); the state is only for the bottom reserve
  // the vault keeps clear, which shrinks when the card tucks away.
  const restingRef = useRef(STRIP);
  const [resting, setRestingState] = useState(STRIP);

  const announce = useCallback((raise) => {
    expandedRef.current = raise;
    onExpandedChange?.(raise);
  }, [onExpandedChange]);

  /**
   * Fires from the spring's completion callback.
   *
   * ON THE NEXT FRAME, deliberately. Everything here is expensive — the host
   * drops its pager lift, the card changes layer, the scrim stops catching
   * touches, the vault re-reserves the bottom of its list — and landing all
   * of it in the same tick as the spring's last frame is a dropped frame
   * exactly where the eye is, which is the other half of "it lags at the
   * end". One frame later the card is standing still and nobody can see it.
   */
  const settle = useCallback((next) => {
    requestAnimationFrame(() => {
      setSettled(next === FULL);
      setRestingState(next);
      if (next !== FULL) announce(false);
    });
  }, [announce]);

  // Fires on RELEASE. Going UP the host has to know immediately — it lifts the
  // pager over the vault's header, and a lift that waited for the settle would
  // let the header paint over the card for the whole rise.
  const commit = useCallback((next) => {
    expandedRef.current = next === FULL;
    // The REF moves on release, not on the settle: it is "where this card is
    // headed", and a second tap landing mid-spring has to read that rather
    // than where it set off from. The state behind it is the bottom reserve,
    // and that genuinely should wait until the card has stopped.
    restingRef.current = next;
    if (next === FULL) {
      onExpandedChange?.(true);
      setSettled(true);
    }
  }, [onExpandedChange]);

  const snap = useCallback((next, velocity = 0) => {
    commit(next);
    sheet.value = withSpring(next, { ...SPRING, velocity }, (finished) => {
      'worklet';
      if (finished) runOnJS(settle)(next);
    });
  }, [commit, settle, sheet]);

  /**
   * The tap shortcut, through all three stops.
   *
   * Always one step UP, except from the top, which goes back to the strip.
   * A tap is for people who would rather not think about a gesture, so it has
   * to be predictable: tucked away → strip → panel → strip.
   */
  const toggle = useCallback(() => {
    tapHaptic();
    snap(restingRef.current === FULL ? STRIP : restingRef.current + 1);
  }, [snap]);

  const collapse = useCallback(() => { tapHaptic(); snap(STRIP); }, [snap]);

  const pan = useMemo(() => Gesture.Pan()
    .withTestId('now-playing-drag')
    .activeOffsetY([-8, 8])
    .onStart(() => {
      // The grab IS the interruption: assigning `sheet` cancels the spring
      // that was driving it, and the finger continues from there.
      sheetStart.value = sheet.value;
    })
    .onUpdate((e) => {
      // IN POINTS, not in sheet units. The two halves of the value are
      // different distances — strip→panel is the whole card, strip→tucked is
      // a hundred-odd points — so a drag measured in sheet units moved the
      // card at a quarter speed on the way down.
      const travel = Math.max(1, travelOf(surfaceH.value, stripH.value, keysH.value, titlesH.value));
      const tuck = tuckOf(bandOf(stripH.value, keysH.value, titlesH.value), footerH.value);
      const from = positionOf(sheetStart.value, travel, tuck);
      const to = Math.min(travel + tuck, Math.max(0, from + e.translationY));
      sheet.value = sheetAt(to, travel, tuck);
    })
    .onEnd((e) => {
      const travel = Math.max(1, travelOf(surfaceH.value, stripH.value, keysH.value, titlesH.value));
      const tuck = tuckOf(bandOf(stripH.value, keysH.value, titlesH.value), footerH.value);
      const here = positionOf(sheet.value, travel, tuck);
      const next = stepLimited(sheetStart.value, stopFor(here, e.velocityY, travel, tuck));
      // The fling's speed in the units of the half it is heading into, so the
      // spring takes over at the speed the finger was already going.
      const span = Math.max(1, next < STRIP || sheet.value < STRIP ? tuck : travel);
      const velocity = -e.velocityY / span;
      sheet.value = withSpring(next, { ...SPRING, velocity }, (finished) => {
        'worklet';
        if (finished) runOnJS(settle)(next);
      });
      runOnJS(commit)(next);
    }), [sheet, sheetStart, surfaceH, stripH, keysH, titlesH, settle, commit]);

  // ── the transforms ─────────────────────────────────────────────────────
  //
  // Every one of these is a transform. Not one of them changes a layout box:
  // the measured heights ARE the travel, and a height that moved mid-spring
  // would move the ground the spring is standing on.

  // The surface slides down out of the way, leaving its top edge at the band.
  const surfaceStyle = useAnimatedStyle(() => {
    const travel = travelOf(surfaceH.value, stripH.value, keysH.value, titlesH.value);
    // …and further still once the value goes negative. Below the strip the
    // card simply leaves: the content is NOT counter-translated for this part
    // (see contentStyle, which only ever undoes `travel`), so the controls
    // ride down out of sight and only the handle and the name are left.
    const tucked = tuckedOf(sheet.value);
    const tuck = tuckOf(bandOf(stripH.value, keysH.value, titlesH.value), footerH.value);
    return { transform: [{ translateY: travel * (1 - held(sheet.value)) + tuck * tucked }] };
  });
  // …and the content stays exactly where it is while that happens. The clip
  // edge moves over the controls; the controls do not move with it.
  const contentStyle = useAnimatedStyle(() => {
    const travel = travelOf(surfaceH.value, stripH.value, keysH.value, titlesH.value);
    return { transform: [{ translateY: -travel * (1 - held(sheet.value)) }] };
  });

  // Scale about the centre leaves slack at both edges; the translate hands the
  // bottom half of it back so the keys still sit on the card's foot.
  const keysStyle = useAnimatedStyle(() => {
    const open = held(sheet.value);
    const slack = keysH.value * (1 - KEYS_SCALE);
    return {
      opacity: 1 - tuckedOf(sheet.value),
      transform: [
        { translateY: (slack / 2) * (1 - open) },
        { scale: KEYS_SCALE + (1 - KEYS_SCALE) * open },
      ],
    };
  });
  // The timeline follows the keys down by the whole of their slack, and then
  // into the padding above them — which, read the other way, is the timeline
  // coming up a bit as the card opens.
  const sliderStyle = useAnimatedStyle(() => {
    const drop = keysH.value * (1 - KEYS_SCALE) + OVERLAP_SLIDER;
    return {
      // …and gone once the card is tucked away. The peek is only as tall as
      // the name plus the dock's own clearance, so the timeline and the keys
      // are inside it whether they are wanted or not; fading them is what
      // makes the sliver read as "put away" rather than as a bar with the
      // dock sitting on top of its scrubber.
      opacity: 1 - tuckedOf(sheet.value),
      transform: [{ translateY: drop * (1 - held(sheet.value)) }],
    };
  });
  // The title closes the same gap, plus the half of its own that its scale
  // left under it, plus the air above the track.
  const titlesStyle = useAnimatedStyle(() => {
    const open = held(sheet.value);
    const drop = keysH.value * (1 - KEYS_SCALE) + OVERLAP_SLIDER
      + (titlesH.value * (1 - TITLE_SCALE)) / 2 + OVERLAP_TITLES;
    return {
      transform: [
        { translateY: drop * (1 - open) },
        { scale: TITLE_SCALE + (1 - TITLE_SCALE) * open },
      ],
    };
  });
  // The caption rides the FULL compaction: it is the band's top edge, and
  // `bandOf` measures down from exactly here.
  const captionStyle = useAnimatedStyle(() => {
    const drop = keysH.value * (1 - KEYS_SCALE) + titlesH.value * (1 - TITLE_SCALE)
      + OVERLAP_SLIDER + OVERLAP_TITLES;
    return { transform: [{ translateY: drop * (1 - held(sheet.value)) }] };
  });

  /**
   * The cover is the one thing allowed to APPEAR rather than move.
   *
   * It does not exist in the collapsed state — there is nowhere for it to be —
   * so it fades and settles the last of the way in behind the clip edge that
   * is already revealing it. Starting at 0.08 keeps it out of the first few
   * points of a drag, where a half-lit album over a strip reads as a glitch
   * rather than as the beginning of something.
   */
  /**
   * THE ALBUM GROWS INTO PLACE.
   *
   * Mark, 2026-11-26: "make the album grow into place". It has nowhere to be
   * when the card is a strip, so it is the one element allowed to arrive
   * rather than move — but arriving at full size and fading in is a cut, not
   * an arrival. Three things at once, all off the one value:
   *
   *   · it GROWS, 0.66 → 1. Big enough at the start to read as the album
   *     already, small enough that reaching full size is something you watch.
   *   · it RIDES UP from just over the title into the middle of its region.
   *     Centred the whole way, a half-open card showed it as a sliver
   *     marooned at the top with a screen of nothing under it.
   *   · it FADES, but only over the first quarter, so it is solid for the
   *     part of the journey you are actually looking at it.
   *
   * On a SMOOTHSTEP rather than the raw value: a linear grow under a spring
   * arrives at full size while the card is still moving, which reads as the
   * album stopping early. Easing both ends puts the last of the growth where
   * the spring's own settle is.
   */
  const coverStyle = useAnimatedStyle(() => {
    const raw = Math.min(1, Math.max(0, (held(sheet.value) - 0.05) / 0.95));
    const grown = raw * raw * (3 - 2 * raw);
    const low = Math.max(0, (coverRegionH.value - cover) / 2);
    return {
      opacity: Math.min(1, raw / 0.25),
      transform: [{ translateY: low * (1 - grown) }, { scale: 0.66 + 0.34 * grown }],
    };
  });
  // The vault dims behind the glass rather than disappearing.
  const scrimStyle = useAnimatedStyle(() => ({ opacity: 0.45 * held(sheet.value) }));
  // Handed to the slider so its thumb grows out of the line with the card.
  const grip = sheet;

  // The band, in React, for the vault's list reserve. Thresholded to whole
  // points: a write per sub-pixel wobble would re-render the whole vault.
  const [band, setBand] = useState(0);
  const footer = Math.max(bottomInset, 0) + 10;
  useEffect(() => { footerH.value = footer; }, [footer, footerH]);
  // What the card actually occupies where it is parked — the band, or the
  // sliver it leaves when tucked away. This is the point of the third stop:
  // the list gets the room back.
  useEffect(() => {
    onBandHeight?.(resting === MINI ? Math.min(band, MINI_PEEK + footer) : band);
  }, [band, resting, footer, onBandHeight]);
  const remeasure = useCallback(() => {
    const next = Math.round(bandOf(stripH.value, keysH.value, titlesH.value));
    setBand((prev) => (Math.abs(prev - next) >= 1 ? next : prev));
  }, [stripH, keysH, titlesH]);

  const key = (name, size, enabled, onPress, label) => (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !enabled }}
      disabled={!enabled}
      hitSlop={{ top: 14, bottom: 14, left: 14, right: 14 }}
      onPress={() => { tapHaptic(); onPress?.(); }}
      style={({ pressed }) => [{ opacity: pressed ? 0.6 : 1 }]}
      testID={`now-playing-${label.toLowerCase().replace(/\s+/g, '-')}`}
    >
      <Icon name={name} size={size} color={enabled ? INK.title : INK.dead} />
    </Pressable>
  );

  return (
    <View
      /**
       * THE CARD CHANGES LAYERS WITH ITS STATE, and it has to.
       *
       * Expanded, it is the surface you opened on purpose and nothing in the
       * vault belongs over it — the ⋯ card included, which sits at 400. As a
       * strip it is the opposite: it is page furniture, and a ⋯ sheet opened
       * from a track in the list has to cover it the way it covered the old
       * in-page bar. Unifying the two surfaces collapsed two z-indexes into
       * one, so the one that is left moves.
       *
       * It lifts on RELEASE and drops on the SETTLE, exactly like the host's
       * pager lift: above everything for the whole of the journey, at either
       * end of it.
       */
      style={[StyleSheet.absoluteFill, styles.host, settled ? styles.over : styles.under]}
      pointerEvents="box-none"
      testID={testID}
      onLayout={(e) => { surfaceH.value = Math.max(1, e.nativeEvent.layout.height); }}
    >
      {/* The glass runs behind the clock now, and it is dark in both app
          modes — so the hood's own ink has to follow it up. Declarative:
          mounting this overrides App.js's, and unmounting restores it. */}
      {settled ? <StatusBar style="light" /> : null}

      {/* Only catchable once the card has actually settled open — collapsed,
          the whole page above the band belongs to the vault. */}
      <Reanimated.View
        style={[StyleSheet.absoluteFill, styles.scrim, scrimStyle]}
        pointerEvents={settled ? 'auto' : 'none'}
      >
        <Pressable
          style={StyleSheet.absoluteFill}
          accessibilityLabel="Close now playing"
          testID="now-playing-scrim"
          onPress={collapse}
        />
      </Reanimated.View>

      <GestureDetector gesture={pan}>
        <Reanimated.View
          testID="now-playing-surface"
          style={[
            styles.surface,
            // TOP OF THE SCREEN, not top of the safe area. Mark, 2026-11-26:
            // "just make the panel grow to full screen on the top". The hood
            // is handled by the content's own padding instead, so the glass
            // runs behind the clock and the battery the way a full-screen
            // player's does — and the status bar goes light while it is up.
            { top: 0, borderTopColor: INK.edge },
            surfaceStyle,
          ]}
        >
          {/* THE PANE OF GLASS — the planner day sheet's exact material
              (utils/frostedChat), which is what Mark asked for: "a different
              backdrop colour like the one found in calendar". A blur, a
              translucent tint over it, and a sheen over that.

              Nothing inside paints an opaque surface on top, or the glass
              would only ever be visible in transit. The vault behind also
              dims as the card rises (the scrim), and the three together are
              what buy the glass — a frost over a blank wall is just a wall. */}
          <BlurView
            pointerEvents="none"
            style={StyleSheet.absoluteFill}
            {...dimBlurProps()}
          />
          <View
            pointerEvents="none"
            style={[StyleSheet.absoluteFill, { backgroundColor: panelFrostDim(theme) }]}
          />
          <LinearGradient
            pointerEvents="none"
            style={StyleSheet.absoluteFill}
            {...panelSheen(DIM)}
            start={{ x: 0, y: 0 }}
            end={{ x: 0, y: 1 }}
          />
          <Reanimated.View style={[StyleSheet.absoluteFill, styles.content, contentStyle]}>
            {/* The album, and the bars over it. One wrapper so the visualiser
                is clipped to the cover's own rounded rect whichever square is
                underneath — the artwork or the empty tile. */}
            <View
              style={[styles.coverRegion, { paddingTop: topInset + 12 }]}
              onLayout={(e) => {
                const { width, height } = e.nativeEvent.layout;
                coverRegionH.value = height;
                const next = coverSize(width, height);
                // Thresholded: a write per sub-pixel wobble would re-render
                // the card, and the card re-renders twice a second already.
                setCover((prev) => (Math.abs(prev - next) >= 1 ? next : prev));
              }}
            >
              <Reanimated.View style={[styles.coverClip, { width: cover, height: cover }, coverStyle]}>
                  {artworkUri ? (
                    <Image
                      source={{ uri: artworkUri }}
                      style={[styles.cover, { width: cover, height: cover, backgroundColor: INK.track }]}
                      contentFit="cover"
                      transition={160}
                      testID="now-playing-art"
                    />
                  ) : (
                    // No cover is the COMMON case in this vault — a recording,
                    // a file off a phone, a download with no embedded art. A
                    // big empty frame with the music glyph in it is honest and
                    // is still the anchor the eye needs.
                    <View
                      style={[styles.cover, styles.coverEmpty, { width: cover, height: cover, backgroundColor: `${tint}22` }]}
                      testID="now-playing-art-empty"
                    >
                      <Icon name="music-note" size={Math.round(cover * 0.3)} color={tint} />
                    </View>
                  )}
                  {/* Only while it is on screen: a worklet loop running behind
                      a clip edge is heat for nothing. */}
                  {soundwave && settled ? (
                    <SoundwaveArt playing={isPlaying && !preparing} colour={tint} />
                  ) : null}
              </Reanimated.View>
            </View>

            {/* ── the band ─────────────────────────────────────────────── */}
            <View
              style={[styles.strip, { paddingBottom: footer }]}
              onLayout={(e) => { stripH.value = e.nativeEvent.layout.height; remeasure(); }}
            >
              {caption ? (
                <Reanimated.View style={captionStyle}>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Open the transcript and follow along"
                    testID="follow-along-caption"
                    onPress={() => { tapHaptic(); onPressCaption?.(); }}
                    style={({ pressed }) => [styles.captionRow, { opacity: pressed ? 0.7 : 1 }]}
                  >
                    <Icon name="text-box-outline" size={15} color={INK.quiet} />
                    <Text style={[styles.captionText, { color: INK.quiet }]} numberOfLines={1}>
                      {caption}
                    </Text>
                  </Pressable>
                </Reanimated.View>
              ) : null}

              <Reanimated.View
                style={titlesStyle}
                onLayout={(e) => { titlesH.value = e.nativeEvent.layout.height; remeasure(); }}
              >
                {/* The handle AND the way in: tapping the title opens the card,
                    tapping it again puts it away. The pan above takes over the
                    moment the same touch starts travelling. */}
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`${title}. ${subtitle || ''}`}
                  onPress={toggle}
                  testID="music-now-playing-open"
                  style={styles.titles}
                >
                  <View style={[styles.grabHandle, { backgroundColor: INK.dead }]} />
                  <Text style={[styles.title, { color: INK.title }]} numberOfLines={2}>{title}</Text>
                  {!!subtitle && (
                    <Text
                      style={[styles.subtitle, { color: INK.quiet }]}
                      numberOfLines={1}
                      testID="music-transport-sub"
                    >
                      {subtitle}
                    </Text>
                  )}
                </Pressable>
              </Reanimated.View>

              <Reanimated.View style={sliderStyle}>
                <Slider
                  position={position}
                  duration={duration}
                  onSeek={onSeek}
                  colors={c}
                  tint={tint}
                  grip={grip}
                  // Nothing to scrub through until the player knows how long
                  // it is.
                  disabled={!(duration > 0)}
                />
              </Reanimated.View>

              <Reanimated.View
                style={[styles.keys, keysStyle]}
                onLayout={(e) => { keysH.value = e.nativeEvent.layout.height; remeasure(); }}
              >
                {key('skip-previous', 40, canPrev, onPrev, 'Previous track')}
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={toggleLabel || (preparing ? 'Loading' : isPlaying ? 'Pause' : 'Play')}
                  disabled={!ready}
                  hitSlop={{ top: 14, bottom: 14, left: 14, right: 14 }}
                  onPress={() => { impactHaptic('medium'); onToggle?.(); }}
                  style={({ pressed }) => [styles.playKey, { opacity: pressed ? 0.6 : 1 }]}
                  testID="now-playing-toggle"
                >
                  {/* Still tappable while preparing — it is how you call off a
                      wait you have changed your mind about — but it no longer
                      LOOKS like a play button that did nothing. Once the wait
                      has stalled it goes back to being a play key: the ring has
                      nothing left to report. */}
                  {preparing && !preparingStalled ? (
                    <PreparingRing percent={preparingPct} tint={tint} track={INK.track} />
                  ) : (
                    <Icon
                      name={preparing || !isPlaying ? 'play' : 'pause'}
                      size={PLAY_GLYPH}
                      color={tint}
                    />
                  )}
                </Pressable>
                {key('skip-next', 40, canNext, onNext, 'Next track')}
              </Reanimated.View>
            </View>
          </Reanimated.View>
        </Reanimated.View>
      </GestureDetector>
    </View>
  );
}

const styles = StyleSheet.create({
  // `overflow: hidden` is what lets the surface run off the bottom of the
  // screen instead of needing an animated height.
  host: { overflow: 'hidden' },
  over: { zIndex: 500, elevation: 500 },
  // Above the A–Z rail (60) and the lists, below the ⋯ card (400).
  under: { zIndex: 300, elevation: 300 },
  // Flat black with the alpha carried by the animated opacity, so the scrim
  // and the card move on one number. It is what gives the glass something to
  // be in front of.
  scrim: { backgroundColor: '#000' },
  surface: {
    position: 'absolute',
    left: 0,
    right: 0,
    // Deliberately BELOW the host's foot: collapsed, the surface is slid down
    // by its travel and this is the part that leaves the screen. The host
    // clips it, so the rounded top corners survive the whole trip.
    bottom: 0,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderCurve: 'continuous',
    borderTopWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  content: { flexDirection: 'column' },
  // Takes whatever the band leaves and centres the album in it. `flex: 1` is
  // the only reason nothing has to be measured for the cover to be the right
  // size at both ends of the travel.
  coverRegion: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  /**
   * THE ALBUM FLOATS OFF THE GLASS.
   *
   * Mark, 2026-11-26, with a glassmorphism reference: "have a style similar
   * to this with the album having shadows".
   *
   * Two casts, not one. A single soft blur reads as fog around the square; a
   * tight dark one directly under it plus a wide faint one further down is
   * what an object actually does to the light, and it is the difference
   * between a picture printed on the pane and a picture lying on it.
   *
   * RN 0.81 on the New Architecture takes a boxShadow LIST, so this needs no
   * wrapper view — the outer shadow is painted outside the bounds and is not
   * clipped by this view's own `overflow: hidden` (which is there for the
   * spectrum bars).
   */
  coverClip: {
    borderRadius: 20,
    overflow: 'hidden',
    boxShadow: [
      { offsetX: 0, offsetY: 10, blurRadius: 20, color: 'rgba(0,0,0,0.38)' },
      { offsetX: 0, offsetY: 26, blurRadius: 48, color: 'rgba(0,0,0,0.30)' },
    ],
  },
  cover: { borderRadius: 20, borderCurve: 'continuous' },
  coverEmpty: { alignItems: 'center', justifyContent: 'center' },
  strip: { alignSelf: 'stretch', paddingTop: 4 },
  captionRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 28, paddingBottom: 6 },
  captionText: { flex: 1, minWidth: 0, fontSize: 12.5, fontStyle: 'italic' },
  titles: { alignSelf: 'stretch', paddingHorizontal: 28, alignItems: 'center', gap: 4 },
  // The one cue that this is a thing you can pull. It sits inside the title
  // block so it scales with it — small on the strip, a proper grabber open.
  grabHandle: { width: 36, height: 4, borderRadius: 2, marginBottom: 6 },
  title: { fontSize: 20, fontWeight: '800', textAlign: 'center', letterSpacing: -0.3 },
  subtitle: { fontSize: 13.5, textAlign: 'center' },
  sliderBlock: { alignSelf: 'stretch', paddingHorizontal: 28, paddingTop: 14 },
  // 44 tall and the full width: the TARGET, not the line inside it.
  sliderHit: { height: 44, justifyContent: 'center' },
  sliderTrack: { height: 4, borderRadius: 2, overflow: 'hidden' },
  sliderFill: { height: '100%', borderRadius: 2 },
  thumb: {
    position: 'absolute',
    width: THUMB,
    height: THUMB,
    borderRadius: THUMB / 2,
    marginLeft: -THUMB / 2,
    boxShadow: [{ offsetX: 0, offsetY: 2, blurRadius: 6, color: 'rgba(0,0,0,0.35)' }],
  },
  times: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 2 },
  time: { fontSize: 12, fontVariant: ['tabular-nums'], padding: 0 },
  timeRight: { textAlign: 'right' },
  keys: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 34,
    // Tight, because this padding is paid for twice: it is air in the panel
    // AND height in the band, and the band is a bar.
    paddingTop: 10,
  },
  /**
   * THE GLYPH IS THE BUTTON — no disc behind it.
   *
   * Mark, 2026-11-26: "keep the hitbox for pause and play the same size for
   * responsiveness but remove the circle backdrop and just make it the pause
   * and play icon".
   *
   * So the BOX is untouched at 68 × 68 (plus its 14pt hitSlop): that is the
   * target, and shrinking it to fit the ink is how a play button starts
   * missing presses. Only the fill, the radius and the cast are gone. It is
   * also the one place the accent still lands on this card, which is why the
   * glyph takes the colour the disc used to.
   */
  playKey: {
    width: 68,
    height: 68,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
