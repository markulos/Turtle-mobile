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
import { BlurView } from 'expo-blur';
import { LinearGradient } from 'expo-linear-gradient';
import {
  PANEL_BLUR, blurProps, frostBorderColor, panelFrost, panelSheen,
} from '../../../utils/frostedChat';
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

// The planner's sheet spring (CalendarView's SHEET_SPRING). One drag-up
// gesture in this app, one feel.
const SPRING = { damping: 21, stiffness: 205, mass: 0.9 };
// How much of the fling to project past the finger before deciding which end
// it was headed for: 120ms of travel at the speed it left at.
export const FLING_PROJECTION = 0.12;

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
 * The card's position, with the spring's overshoot absorbed.
 *
 * The release spring is underdamped — damping 21 against 205/0.9 is a ratio
 * of about 0.77 — and that slight pass-beyond-and-settle is most of what
 * makes it feel like a real thing rather than a tween. At the CLOSED end it
 * has somewhere to go: the extra travel is off the bottom of the screen,
 * where the host clips it.
 *
 * At the OPEN end it does not. The card's top edge rests just under the hood,
 * so an overshoot of 2% of 600pt is a dozen points of card sliding up into
 * the status bar and back. Clamping the POSITION keeps the spring's whole
 * velocity profile — the fast handover from the fling, the deceleration —
 * and only hides the part of it that has nowhere to be.
 */
export function held(sheet) {
  'worklet';
  return sheet < 0 ? 0 : sheet > 1 ? 1 : sheet;
}

/**
 * Which end the card was headed for when the finger left it.
 *
 * Position PLUS projected velocity, never either alone: a hard flick from
 * below the midpoint still means "open", and a slow push past it that was
 * already turning back still means "closed". `velocity` is in sheet units per
 * second — the gesture divides the raw px/s by the travel, so the threshold
 * means the same thing on every screen size.
 */
export function willRaise(sheet, velocity) {
  'worklet';
  return sheet + velocity * FLING_PROJECTION >= 0.5;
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

const THUMB = 16;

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
  const total = useSharedValue(0);

  useEffect(() => {
    total.value = Number(duration) || 0;
    if (dragging.value) return;
    const d = Number(duration) || 0;
    frac.value = d > 0 ? Math.min(1, Math.max(0, (Number(position) || 0) / d)) : 0;
    label.value = clock(position);
  }, [position, duration, frac, label, dragging, total]);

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
      runOnJS(grab)();
    })
    .onUpdate((e) => {
      frac.value = fractionAt(e.x, width.value);
      label.value = clock(frac.value * total.value);
    })
    .onFinalize(() => {
      const f = frac.value;
      dragging.value = 0;
      runOnJS(commit)(f);
    }), [disabled, dragging, frac, label, total, width, grab, commit]);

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
          <View style={[styles.sliderTrack, { backgroundColor: c.border }]}>
            <Reanimated.View style={[styles.sliderFill, { backgroundColor: tint }, fillStyle]} />
          </View>
          <Reanimated.View
            pointerEvents="none"
            style={[
              styles.thumb,
              { backgroundColor: tint, borderColor: c.surfaceElevated || c.surface },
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
          style={[styles.time, { color: c.textTertiary }]}
          animatedProps={elapsedProps}
          testID="now-playing-elapsed"
        />
        <Text style={[styles.time, { color: c.textTertiary }]}>{clock(duration)}</Text>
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

  const announce = useCallback((raise) => {
    expandedRef.current = raise;
    onExpandedChange?.(raise);
  }, [onExpandedChange]);

  // Fires from the spring's completion callback: the host's heavy work lands
  // after the movement, never during it.
  const settle = useCallback((raise) => {
    setSettled(raise);
    if (!raise) announce(false);
  }, [announce]);

  // Fires on RELEASE. Going UP the host has to know immediately — it lifts the
  // pager over the vault's header, and a lift that waited for the settle would
  // let the header paint over the card for the whole rise.
  const commit = useCallback((raise) => {
    expandedRef.current = raise;
    if (raise) {
      onExpandedChange?.(true);
      setSettled(true);
    }
  }, [onExpandedChange]);

  const snap = useCallback((raise, velocity = 0) => {
    commit(raise);
    sheet.value = withSpring(raise ? 1 : 0, { ...SPRING, velocity }, (finished) => {
      'worklet';
      if (finished) runOnJS(settle)(raise);
    });
  }, [commit, settle, sheet]);

  const toggle = useCallback(() => {
    tapHaptic();
    snap(!expandedRef.current);
  }, [snap]);

  const collapse = useCallback(() => { tapHaptic(); snap(false); }, [snap]);

  /**
   * The drag, on the whole card.
   *
   * `activeOffsetY` is doing two jobs. A short tap never becomes a drag, so
   * the transport keys and the handle keep their presses — and the scrubber,
   * which claims its touches on BEGIN, is always the active handler long
   * before this one's 8pt of travel is spent, so a scrub is never a pull.
   */
  const pan = useMemo(() => Gesture.Pan()
    .withTestId('now-playing-drag')
    .activeOffsetY([-8, 8])
    .onStart(() => {
      // The grab IS the interruption: assigning `sheet` cancels the spring
      // that was driving it, and the finger continues from there.
      sheetStart.value = sheet.value;
    })
    .onUpdate((e) => {
      const travel = Math.max(1, travelOf(surfaceH.value, stripH.value, keysH.value, titlesH.value));
      // Up (negative translationY) opens.
      const next = sheetStart.value - e.translationY / travel;
      sheet.value = next < 0 ? 0 : next > 1 ? 1 : next;
    })
    .onEnd((e) => {
      const travel = Math.max(1, travelOf(surfaceH.value, stripH.value, keysH.value, titlesH.value));
      // px/s into the card's own 0→1 units, so the threshold and the spring's
      // handover speed mean the same thing on any screen.
      const velocity = -e.velocityY / travel;
      const raise = willRaise(sheet.value, velocity);
      sheet.value = withSpring(raise ? 1 : 0, { ...SPRING, velocity }, (finished) => {
        'worklet';
        if (finished) runOnJS(settle)(raise);
      });
      runOnJS(commit)(raise);
    }), [sheet, sheetStart, surfaceH, stripH, keysH, titlesH, settle, commit]);

  // ── the transforms ─────────────────────────────────────────────────────
  //
  // Every one of these is a transform. Not one of them changes a layout box:
  // the measured heights ARE the travel, and a height that moved mid-spring
  // would move the ground the spring is standing on.

  // The surface slides down out of the way, leaving its top edge at the band.
  const surfaceStyle = useAnimatedStyle(() => {
    const travel = travelOf(surfaceH.value, stripH.value, keysH.value, titlesH.value);
    return { transform: [{ translateY: travel * (1 - held(sheet.value)) }] };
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
    return { transform: [{ translateY: drop * (1 - held(sheet.value)) }] };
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
  useEffect(() => { onBandHeight?.(band); }, [band, onBandHeight]);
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
      <Icon name={name} size={size} color={enabled ? c.textPrimary : c.textMuted} />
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
      onLayout={(e) => { surfaceH.value = Math.max(1, e.nativeEvent.layout.height - topInset); }}
    >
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
            { top: topInset, borderTopColor: frostBorderColor(theme) },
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
            {...blurProps(theme)}
            intensity={PANEL_BLUR}
          />
          <View
            pointerEvents="none"
            style={[StyleSheet.absoluteFill, { backgroundColor: panelFrost(theme) }]}
          />
          <LinearGradient
            pointerEvents="none"
            style={StyleSheet.absoluteFill}
            {...panelSheen(theme)}
            start={{ x: 0, y: 0 }}
            end={{ x: 0, y: 1 }}
          />
          <Reanimated.View style={[StyleSheet.absoluteFill, styles.content, contentStyle]}>
            {/* The album, and the bars over it. One wrapper so the visualiser
                is clipped to the cover's own rounded rect whichever square is
                underneath — the artwork or the empty tile. */}
            <View
              style={styles.coverRegion}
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
                      style={[styles.cover, { width: cover, height: cover, backgroundColor: c.surfaceElevated }]}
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
              style={[styles.strip, { paddingBottom: Math.max(bottomInset, 0) + 10 }]}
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
                    <Icon name="text-box-outline" size={15} color={c.textTertiary} />
                    <Text style={[styles.captionText, { color: c.textSecondary }]} numberOfLines={1}>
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
                  <View style={[styles.grabHandle, { backgroundColor: c.border }]} />
                  <Text style={[styles.title, { color: c.textPrimary }]} numberOfLines={2}>{title}</Text>
                  {!!subtitle && (
                    <Text
                      style={[styles.subtitle, { color: c.textTertiary }]}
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
                  style={({ pressed }) => [
                    styles.playKey,
                    { backgroundColor: tint, opacity: pressed ? 0.75 : 1 },
                  ]}
                  testID="now-playing-toggle"
                >
                  {/* Still tappable while preparing — it is how you call off a
                      wait you have changed your mind about — but it no longer
                      LOOKS like a play button that did nothing. Once the wait
                      has stalled it goes back to being a play key: the ring has
                      nothing left to report. */}
                  {preparing && !preparingStalled ? (
                    <PreparingRing percent={preparingPct} tint={c.background} track={`${c.background}44`} />
                  ) : (
                    <Icon
                      name={preparing || !isPlaying ? 'play' : 'pause'}
                      size={34}
                      color={c.background}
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
  coverClip: { borderRadius: 18, overflow: 'hidden' },
  cover: { borderRadius: 18, borderCurve: 'continuous' },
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
  sliderTrack: { height: 5, borderRadius: 3, overflow: 'hidden' },
  sliderFill: { height: '100%', borderRadius: 3 },
  thumb: {
    position: 'absolute',
    width: THUMB,
    height: THUMB,
    borderRadius: THUMB / 2,
    borderWidth: 2,
    marginLeft: -THUMB / 2,
  },
  times: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 2 },
  time: { fontSize: 12, fontVariant: ['tabular-nums'], padding: 0 },
  keys: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 34,
    // Tight, because this padding is paid for twice: it is air in the panel
    // AND height in the band, and the band is a bar.
    paddingTop: 10,
  },
  playKey: {
    width: 68,
    height: 68,
    borderRadius: 34,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
