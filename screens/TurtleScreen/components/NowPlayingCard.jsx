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
  Easing, runOnJS, useAnimatedProps, useAnimatedStyle, useSharedValue, withSpring,
  withTiming,
} from 'react-native-reanimated';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { StatusBar } from 'expo-status-bar';
import { BlurView } from 'expo-blur';
import { LinearGradient } from 'expo-linear-gradient';
import { dimBlurProps, panelFrostDim, panelSheen } from '../../../utils/frostedChat';
import SoundwaveArt from './SoundwaveArt';
import Grain from '../../../components/Grain';
import AlbumPlaceholder from './AlbumPlaceholder';
import { isEmptyFrame } from '../../../utils/blurhashAverage';
import { periodFor } from '../../../services/trackTempo';
import { titleLine } from '../../../utils/trackTitle';
import MarqueeText from '../../../components/MarqueeText';
import ClaudeTurtleBuddy from '../../../components/ClaudeTurtleBuddy';
import { CLAUDE_MARK_LEVEL, ledgeOffset } from '../../../components/ClaudeTurtleMark';
import MoodWash, { washStep } from './MoodWash';
import PreparingRing from './PreparingRing';
import Svg, { Path, Rect } from 'react-native-svg';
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
 * THE CONTROLS DO NOT SCALE. Mark, 2026-11-26: "keep their size consistent
 * from open to close". A transport that grew as the card opened read as the
 * buttons resizing under the thumb, which is the one thing a control must
 * never do — you aim at a target that is still moving. They are full size in
 * both states and simply slide up into place.
 *
 * The TITLE still does, and it is type rather than a control: 20pt bold
 * centred is a heading on an open card and a shout on a bar, and 0.7 of it
 * is within a point of the size the old strip used.
 */
export const TITLE_SCALE = 0.7;

/**
 * ── THE BAR IS THE COMPOSER, TO THE POINT ────────────────────────────────
 *
 * Mark, 2026-11-26: "make the music collapsed widget the same size (exact
 * same dimensions) and border radius as the messaging orchestrator".
 *
 * The inset and the radius already matched. The HEIGHT did not, and it was
 * the one of the three that nothing in the code was holding to — it fell out
 * of two hand-tuned overlap constants and whatever the expanded layout
 * happened to measure, so it drifted every time a block changed.
 *
 * So it is a TARGET now, and it is the composer's own resting height, added
 * up from that card's own style numbers (components/ChatComposer `card` /
 * `input` / `actions`, and TurtleScreen's `inputArea` / `botSlot`):
 *
 *     card paddingTop                                 6
 *     topZone  paddingTop 6 + botSlot 36             42
 *     input    paddingTop 12 + line 20 + bottom 4    36
 *     actions  paddingTop 8 + send 34 + bottom 12    54
 *                                                  ────
 *                                                   138
 *
 * Collapsed, this card's glass is exactly that tall. Everything else about
 * the compaction is derived from it (see `squeezeOf`) rather than tuned, so
 * a change to the expanded layout moves the squeeze and leaves the bar the
 * size it is supposed to be.
 */
export const BAR_HEIGHT = 138;

/**
 * The composer's inset, radius and float, read off `inputArea` rather than
 * guessed. Collapsed, this card is that card; opened, it lets go of the
 * inset and fills the screen.
 *
 * BAR_FOOT is the part of the strip's own footer padding that falls INSIDE
 * the glass, which is what sets the gap underneath it: the glass stops
 * `footer - BAR_FOOT` above the screen's bottom, the footer is
 * `bottomInset + 18`, and `bottomInset` here is `dockOccupied()` — the same
 * base the composer measures its own margin from. 10 is therefore the value
 * that makes that gap TurtleScreen's `COMPOSER_MARGIN`, which is 8.
 *
 * ABOVE `bandOf` and friends deliberately: a worklet freezes the constants
 * it can see when it is DEFINED, and one declared below arrives undefined.
 */
export const BAR_INSET = 10;
export const BAR_RADIUS = 28;
export const BAR_FOOT = 10;
/** The card's corner once it is a card rather than a bar. */
export const CARD_RADIUS = 24;

/**
 * How much the strip has to give back to be BAR_HEIGHT tall.
 *
 * Scaling the title alone leaves the panel's generous spacing behind — it
 * shrinks the ink, not the air around it — so the blocks also slide into one
 * another's dead space. This is the TOTAL of that sliding, and it is a
 * subtraction rather than a pair of constants: whatever the expanded layout
 * measures, the collapsed bar comes out the one height.
 *
 * `footer` is in it because the strip's bottom padding is inside the band but
 * only BAR_FOOT of it is inside the glass — the rest is the dock's room.
 */
export function squeezeOf(stripH, titlesH, footer) {
  'worklet';
  const target = BAR_HEIGHT + Math.max(0, footer) - BAR_FOOT;
  return Math.max(0, stripH - titlesH * (1 - TITLE_SCALE) - target);
}

/**
 * …and how that total is split between the two gaps, top-down.
 *
 * Half into the air above the keys and half into the air above the track.
 * Both have it to give — the slider centres a 4pt line in a 36pt target (16
 * points of nothing above it) and the key row carries a 52pt glyph in a 68pt
 * one (12 above it) — and an even split keeps each draw well inside what the
 * block below it can absorb, so nothing collides however the two states are
 * reached.
 */
export const SQUEEZE_SLIDER = 0.5;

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
export function bandOf(stripH, titlesH, footer) {
  'worklet';
  const slack = titlesH * (1 - TITLE_SCALE);
  // The natural height of the compacted strip, and the height it is being
  // held to. The squeeze is the difference, so these two agree by
  // construction and the band is BAR_HEIGHT + the dock's room whenever the
  // strip has that much to give — which, with a transport in it, it always
  // does. Shorter than the target it simply stays its own size rather than
  // being padded out to a bar with a hole in it.
  return Math.max(0, stripH - slack - squeezeOf(stripH, titlesH, footer));
}

/** How far the surface slides between collapsed and expanded. */
export function travelOf(surfaceH, stripH, titlesH, footer) {
  'worklet';
  return Math.max(0, surfaceH - bandOf(stripH, titlesH, footer));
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
  // The two hairlines of the bar's lip: the light the edge catches, and the
  // shade immediately under it.
  ridgeLit: 'rgba(255,255,255,0.30)',
  ridgeCast: 'rgba(0,0,0,0.45)',
  // The two sides of modelled light, for the clay surfaces.
  clayLit: 'rgba(255,255,255,0.13)',
  clayCast: 'rgba(0,0,0,0.55)',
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
const PLAY_GLYPH = 52;

// One corner radius for every clay surface on this card, so the sleeve, the
// artwork and the frame around them can never round by different amounts.
// The arriving track's curve: rest to rest, the same shape the card itself
// opens on. Hoisted, because a worklet freezes the constants it can see when
// it is DEFINED (see the house note on TabBarPill's EASE).
const SHEET_EASE = Easing.bezier(0.3, 0, 0.2, 1).factory();

const CLAY_RADIUS = 20;

// Wide enough that his face reads at a glance and his hands are two hands,
// narrow enough that he is a visitor on the album rather than a label across
// the top of it. The art is about 2.3 : 1, so this is ~36pt tall — about a
// quarter of the sleeve's width, which is where he stopped looking like a
// sticker and started looking like somebody leaning on it.
const BUDDY_W = 84;

const THUMB = 12;

/**
 * ── THE PLAY/PAUSE KEY ───────────────────────────────────────────────────
 *
 * Mark, 2026-11-26: "make the play and pause sync so it is snappy and smooth
 * and make its style neoclay and a cool morph animation motion."
 *
 * Three separate things, and they are worth naming apart.
 *
 * SNAPPY is not an animation at all — it is who decides. The glyph used to
 * follow `isPlaying`, which is the PLAYER's state, and the player answers a
 * tap over a bridge after it has actually started or stopped the audio. On a
 * track that is still buffering that is a visible beat of nothing, and a beat
 * of nothing is what makes somebody press again. So the key flips the moment
 * it is touched and reconciles when the truth arrives.
 *
 * SMOOTH is the morph. The two glyphs are stacked and cross-faded on one
 * spring: the outgoing one shrinks and turns out of the way while the
 * incoming one grows and turns into place. A quarter of a turn is too much
 * and a straight fade is not a morph; twenty degrees against a spring with a
 * little bounce in it is the thing that reads as one shape becoming another.
 *
 * NEOCLAY is the modelling. Not a disc — Mark asked for that to go — but the
 * glyph itself formed out of the surface: a dark copy cast down and to the
 * right, a lit copy up and to the left, and the accent on top of both.
 */
const MORPH_SPRING = { damping: 13, stiffness: 260, mass: 0.6 };

/**
 * The two shapes, DRAWN rather than set in an icon font.
 *
 * Mark, 2026-11-26: "border radius the edges of the icon of play and pause".
 * A glyph from the icon set has the corners the typeface gave it and no way
 * to ask for different ones; these are four lines of SVG and the radius is a
 * number. The triangle rounds the only way a triangle can — a stroke of its
 * own colour with a round join, which fattens the outline by half the stroke
 * and turns each point into an arc of that radius.
 */
const PlayShape = React.memo(function PlayShape({ size, colour }) {
  // Matching the pause bars' corner: the two shapes trade places, and one
  // rounder than the other reads as the glyph changing weight.
  const r = size * 0.09;
  const inset = r * 0.6;
  // Nudged right by a hair: a triangle's visual centre is left of its
  // bounding box's, and centred by the box it always looks like it is
  // falling over backwards.
  const x0 = size * 0.30 + inset;
  const x1 = size * 0.78 - inset;
  const yT = size * 0.22 + inset;
  const yB = size * 0.78 - inset;
  return (
    <Svg width={size} height={size} pointerEvents="none">
      <Path
        d={`M ${x0} ${yT} L ${x1} ${size / 2} L ${x0} ${yB} Z`}
        fill={colour}
        stroke={colour}
        strokeWidth={r * 2}
        strokeLinejoin="round"
        strokeLinecap="round"
      />
    </Svg>
  );
});

const PauseShape = React.memo(function PauseShape({ size, colour }) {
  const w = size * 0.15;
  const h = size * 0.56;
  const gap = size * 0.13;
  const y = (size - h) / 2;
  return (
    <Svg width={size} height={size} pointerEvents="none">
      {/* A SOFTENED CORNER, not a pill. Mark, 2026-11-26: "reduce the border
          radius on the play icon" — at 0.42 of the bar's own width these
          were lozenges, which reads as a rounded rectangle rather than as a
          pause. A fifth of the width is a corner you can see and a shape you
          still recognise. */}
      <Rect x={size / 2 - gap / 2 - w} y={y} width={w} height={h} rx={w * 0.2} fill={colour} />
      <Rect x={size / 2 + gap / 2} y={y} width={w} height={h} rx={w * 0.2} fill={colour} />
    </Svg>
  );
});

/**
 * MEMOIZED, and it matters: this card re-renders twice a second for the
 * progress bar, and without it that re-rendered four SVG nodes each time for
 * a glyph that had not changed.
 */
const ClayKey = React.memo(function ClayKey({ playing, size, colour, style }) {
  // One value, two glyphs: 0 is play showing, 1 is pause.
  const pp = useSharedValue(playing ? 1 : 0);
  useEffect(() => {
    pp.value = withSpring(playing ? 1 : 0, MORPH_SPRING);
  }, [playing, pp]);

  const playStyle = useAnimatedStyle(() => ({
    opacity: 1 - pp.value,
    transform: [{ scale: 1 - 0.4 * pp.value }, { rotate: `${-20 * pp.value}deg` }],
  }));
  const pauseStyle = useAnimatedStyle(() => ({
    opacity: pp.value,
    transform: [{ scale: 0.6 + 0.4 * pp.value }, { rotate: `${20 * (1 - pp.value)}deg` }],
  }));

  // Each glyph is three copies. The cast and the lit ones are siblings rather
  // than shadows on the icon itself: RN cannot cast a shadow from a glyph's
  // alpha, and an offset copy is what a modelled surface looks like anyway.
  // Two copies: a soft cast down and to the right, the white shape over it.
  // The lit copy the other clay surfaces carry is dropped here — the glyph is
  // already the brightest thing in the row, and a highlight on white is a
  // smudge.
  const face = (name, Shape, layer) => (
    <Reanimated.View
      key={name}
      testID={`now-playing-glyph-${name}`}
      style={[StyleSheet.absoluteFill, styles.clayFace, layer]}
    >
      <View style={styles.clayCast}>
        <Shape size={size} colour={INK.clayCast} />
      </View>
      <Shape size={size} colour={colour} />
    </Reanimated.View>
  );

  return (
    <View style={style} pointerEvents="none">
      {face('play', PlayShape, playStyle)}
      {face('pause', PauseShape, pauseStyle)}
    </View>
  );
});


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

  /**
   * ── THE TIMES FLANK THE TRACK ────────────────────────────────────────
   *
   * One row — elapsed, the line, what is left — which is the Now Playing
   * widget's timeline and the layout Mark sent. Under the track they were a
   * second line of furniture on a bar that has no room for one; beside it
   * they are the two ends of the same object and the block is 16 points
   * shorter for it.
   *
   * Both labels are a FIXED width. They are the thing that would otherwise
   * resize the track: "9:59" becoming "10:00" is a point and a half of extra
   * digit, and on a flexed row that shoves the line sideways once a song —
   * which, on the one control whose whole job is to say where you are, reads
   * as the music jumping.
   */
  return (
    <View style={styles.sliderBlock}>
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
      <AnimatedText
        editable={false}
        defaultValue=""
        underlineColorAndroid="transparent"
        style={[styles.time, styles.timeRight, { color: INK.quiet }]}
        animatedProps={leftProps}
        testID="now-playing-remaining"
      />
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
  /**
   * The cover's blurhash, when the row has one.
   *
   * Used for ONE thing: deciding whether the cover is a cover. The pond
   * generates a thumbnail for every row, and for an audio file that came
   * from a video the first frame is very often black — a real image of
   * nothing. A blurhash's first four characters are the average colour of
   * what it came from, so this is how the card tells an empty frame from a
   * dark album without decoding a pixel. See utils/blurhashAverage.
   */
  artworkBlurhash = null,
  /**
   * The track's tempo in bpm, when the pond has worked one out. Drives the
   * turtle's nod; absent, he nods at his own pace. See services/trackTempo.
   */
  bpm = null,
  /** Spectrum bars over the cover (ThemeContext.soundwave). */
  soundwave = false,
  /** How much tooth the clay surfaces carry (ThemeContext.grain). */
  grain = 1,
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

  /**
   * IS THERE A COVER? Three ways there is not, and they all look the same on
   * screen: the row never had one, the file would not load, or the pond made
   * one out of a black frame.
   */
  const [artBroke, setArtBroke] = useState(false);
  useEffect(() => { setArtBroke(false); }, [artworkUri]);
  const hasArt = !!artworkUri && !artBroke && !isEmptyFrame(artworkBlurhash);

  /**
   * WHAT THE KEY SHOWS, which is not always what the player is doing yet.
   *
   * `isPlaying` comes back from the player after it has actually started or
   * stopped the audio, which on a track that is still buffering is a visible
   * beat after the tap — and a beat of nothing is what makes somebody press
   * the button again. So the glyph flips on the touch and the player's own
   * answer overwrites it the moment it lands. `wanted` is null whenever the
   * two already agree, so a track that starts or ends on its own still moves
   * the key.
   */
  const [wanted, setWanted] = useState(null);
  const shows = wanted == null ? isPlaying && !preparing : wanted;
  // The player's answer overwrites the guess…
  useEffect(() => { setWanted(null); }, [isPlaying]);
  // …and so does a second and a half of silence. A guess that STUCK would be
  // a key that lies: a play that never starts, or a pause the player
  // declined, would leave the glyph saying the opposite of the truth for as
  // long as the track was up. Expiring it means the worst case is a moment
  // of optimism, not a permanently wrong button.
  useEffect(() => {
    if (wanted == null) return undefined;
    const t = setTimeout(() => setWanted(null), 1500);
    return () => clearTimeout(t);
  }, [wanted]);
  const tapToggle = useCallback(() => {
    impactHaptic('medium');
    setWanted(!(isPlaying && !preparing));
    onToggle?.();
  }, [isPlaying, preparing, onToggle]);

  // ── the drive ──────────────────────────────────────────────────────────
  const sheet = useSharedValue(0);
  const sheetStart = useSharedValue(0);
  // Measured. Seeded non-zero so the first frame computes a collapsed card
  // rather than a travel of nothing, which would flash it open on mount.
  const surfaceH = useSharedValue(640);
  // The real strip on a notched phone: 8 of top padding, a 48pt title block,
  // a 36pt timeline, a 72pt key row and ~67 of dock room. Seeded at the
  // ANSWER rather than near it, because the band is now held to a target and
  // a seed below that target has nothing to squeeze — which is one frame of
  // a bar taller than the composer before the first layout corrects it.
  const stripH = useSharedValue(231);
  const titlesH = useSharedValue(48);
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
      const travel = Math.max(1, travelOf(surfaceH.value, stripH.value, titlesH.value, footerH.value));
      const tuck = tuckOf(bandOf(stripH.value, titlesH.value, footerH.value), footerH.value);
      const from = positionOf(sheetStart.value, travel, tuck);
      const to = Math.min(travel + tuck, Math.max(0, from + e.translationY));
      sheet.value = sheetAt(to, travel, tuck);
    })
    .onEnd((e) => {
      const travel = Math.max(1, travelOf(surfaceH.value, stripH.value, titlesH.value, footerH.value));
      const tuck = tuckOf(bandOf(stripH.value, titlesH.value, footerH.value), footerH.value);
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
    }), [sheet, sheetStart, surfaceH, stripH, titlesH, settle, commit]);

  // ── the transforms ─────────────────────────────────────────────────────
  //
  // Every one of these is a transform. Not one of them changes a layout box:
  // the measured heights ARE the travel, and a height that moved mid-spring
  // would move the ground the spring is standing on.

  // The surface slides down out of the way, leaving its top edge at the band.
  const surfaceStyle = useAnimatedStyle(() => {
    const travel = travelOf(surfaceH.value, stripH.value, titlesH.value, footerH.value);
    // …and further still once the value goes negative. Below the strip the
    // card simply leaves: the content is NOT counter-translated for this part
    // (see contentStyle, which only ever undoes `travel`), so the controls
    // ride down out of sight and only the handle and the name are left.
    const tucked = tuckedOf(sheet.value);
    const tuck = tuckOf(bandOf(stripH.value, titlesH.value, footerH.value), footerH.value);
    return { transform: [{ translateY: travel * (1 - held(sheet.value)) + tuck * tucked }] };
  });

  /**
   * THE GLASS, which is the part that changes SHAPE.
   *
   * Mark, 2026-11-26: "make the style of the music navigation collapsed
   * panel the same exact style as the Claude chat orchestrator panel and let
   * it be over the navbar same as the Claude message box". Those are read
   * off that card rather than guessed — TurtleScreen's `inputArea` is a
   * 10pt inset, a 28pt radius and a hairline, floating a gap above the dock.
   *
   * It is a CHILD of the surface, not the surface itself, because the
   * surface's job is the vertical reveal — translate and clip — and the two
   * have to stay independent. The glass pulls in to the composer's inset as
   * it collapses and lets go of it as it opens.
   *
   * These ARE layout props, which this card avoids on principle. Affordable
   * here for one reason: everything inside the glass is an absolute fill
   * with no text in it, so a resize costs five leaves rather than a
   * measurement pass — and it only moves while a finger does, never at rest.
   */
  const glassStyle = useAnimatedStyle(() => {
    const open = held(sheet.value);
    // Over the first third, so the bar is a card almost as soon as you pull
    // rather than at the very end of the gesture.
    const grown = Math.min(1, open / 0.33);
    const travel = travelOf(surfaceH.value, stripH.value, titlesH.value, footerH.value);
    const inset = BAR_INSET * (1 - grown);
    return {
      left: inset,
      right: inset,
      // Measured from the surface's own foot, which sits `travel` below the
      // screen when collapsed — so this is the gap that clears the dock.
      bottom: (travel + footerH.value - BAR_FOOT) * (1 - grown),
      borderTopLeftRadius: BAR_RADIUS - (BAR_RADIUS - CARD_RADIUS) * grown,
      borderTopRightRadius: BAR_RADIUS - (BAR_RADIUS - CARD_RADIUS) * grown,
      borderBottomLeftRadius: BAR_RADIUS * (1 - grown),
      borderBottomRightRadius: BAR_RADIUS * (1 - grown),
    };
  });
  // …and the content stays exactly where it is while that happens. The clip
  // edge moves over the controls; the controls do not move with it.
  const contentStyle = useAnimatedStyle(() => {
    const travel = travelOf(surfaceH.value, stripH.value, titlesH.value, footerH.value);
    return { transform: [{ translateY: -travel * (1 - held(sheet.value)) }] };
  });

  /**
   * ── WHICH BLOCK MOVES, NOW THAT THE TRANSPORT IS LAST ──────────────────
   *
   * The order down the card is TITLE, TIMELINE, KEYS — the Now Playing
   * widget's, which is the layout Mark sent. The compaction follows the
   * order: the BOTTOM block is the anchor and everything above it slides
   * down into the dead space of the block beneath, so the bar builds upward
   * from the transport and nothing below the finger ever shifts.
   *
   * So the keys are the ones that no longer move, and the timeline is the
   * one that does.
   */
  // The transport is the bottom block and does not move at ALL between the
  // two states — same size, same place. It only goes when the card is tucked.
  const keysStyle = useAnimatedStyle(() => ({
    // Gone once the card is tucked away. The peek is only as tall as the name
    // plus the dock's own clearance, so the timeline and the keys are inside
    // it whether they are wanted or not; fading them is what makes the sliver
    // read as "put away" rather than as a bar with the dock sitting on top of
    // its scrubber.
    opacity: 1 - tuckedOf(sheet.value),
  }));
  // The timeline comes down into the air above the keys — which, read the
  // other way, is the track lifting off the transport as the card opens.
  const sliderStyle = useAnimatedStyle(() => {
    const drop = squeezeOf(stripH.value, titlesH.value, footerH.value) * SQUEEZE_SLIDER;
    return {
      opacity: 1 - tuckedOf(sheet.value),
      transform: [{ translateY: drop * (1 - held(sheet.value)) }],
    };
  });
  // The title closes the same gap, plus the half of its own that its scale
  // left under it, plus its share of the squeeze into the air above the track.
  const titlesStyle = useAnimatedStyle(() => {
    const open = held(sheet.value);
    const squeeze = squeezeOf(stripH.value, titlesH.value, footerH.value);
    const drop = squeeze + (titlesH.value * (1 - TITLE_SCALE)) / 2;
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
    const drop = titlesH.value * (1 - TITLE_SCALE)
      + squeezeOf(stripH.value, titlesH.value, footerH.value);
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
  // Mark, 2026-11-26: "bring the controls a little more up". The dock floats
  // over the foot of this card, so the transport was ending within a few
  // points of it — close enough to read as crowded and to catch the wrong
  // target. This is the dock's room plus a real gap.
  const footer = Math.max(bottomInset, 0) + 18;

  useEffect(() => { footerH.value = footer; }, [footer, footerH]);
  // What the card actually occupies where it is parked — the band, or the
  // sliver it leaves when tucked away. This is the point of the third stop:
  // the list gets the room back.
  useEffect(() => {
    onBandHeight?.(resting === MINI ? Math.min(band, MINI_PEEK + footer) : band);
  }, [band, resting, footer, onBandHeight]);
  const remeasure = useCallback(() => {
    const next = Math.round(bandOf(stripH.value, titlesH.value, footerH.value));
    setBand((prev) => (Math.abs(prev - next) >= 1 ? next : prev));
  }, [stripH, titlesH]);

  /**
   * ── CHANGING TRACK IS A MOVEMENT ─────────────────────────────────────
   *
   * Mark, 2026-11-26: "add a translation animation on moving from one song
   * to the next or previous".
   *
   * The new track arrives from the side the button pointed at: skip forward
   * and it comes in from the right, back and it comes from the left. The
   * one that left is simply replaced — holding both on screen to cross them
   * would be a second copy of the album and the title for a quarter of a
   * second, over a blurred surface, to show something nobody is looking at.
   * What reads as a change is the arrival.
   *
   * The DIRECTION is remembered from the key that was pressed, because the
   * title changing is all the card is told. A track that ends on its own
   * and rolls into the next one is a "next", which is what the default
   * says — and it is also true.
   */
  const way = useRef(1);
  const slide = useSharedValue(0);
  useEffect(() => {
    slide.value = way.current;
    slide.value = withTiming(0, { duration: 280, easing: SHEET_EASE });
    // `title` and nothing else: the card re-renders twice a second for the
    // progress bar, and a dependency that moved with it would restart this
    // on every tick.
  }, [title, slide]);

  const stepTo = useCallback((dir, go) => {
    way.current = dir;
    go?.();
  }, []);

  /** How far the arriving track slides in from. Small — it is a nudge. */
  const SWEEP = 34;
  const arriveStyle = useAnimatedStyle(() => ({
    opacity: 1 - Math.min(1, Math.abs(slide.value)) * 0.75,
    transform: [{ translateX: slide.value * SWEEP }],
  }));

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
            { top: 0 },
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
          <Reanimated.View
            pointerEvents="none"
            testID="now-playing-glass"
            style={[styles.glass, { borderColor: INK.edge }, glassStyle]}
          >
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
          {/* THE LIGHT IN THE ROOM — the track's own colour, sweeping slowly
              across the card as the song plays. Over the sheen and under
              everything else, so it tints the glass rather than the album or
              the type.
              utils/trackMood is plain about where the colour comes from: the
              track's NAME, because the player hands out no samples to read a
              real mood off. And the drift is arithmetic on the position this
              card already re-renders for — the version that ran a clock here
              re-blurred the whole screen sixty times a second. */}
          <MoodWash trackKey={title} progress={washStep(position, duration)} />
          {/* THE TOOTH. Mark, 2026-11-26: "make the backdrop a fine grain so
              it has some texture to it" — the same speckle the sleeve and
              the app's neumorphic pages carry, at the person's own level.
              Over the wash so it breaks up the gradient's banding, under the
              content so it never falls on type or on the album.

              STATIC, which is the whole reason it is affordable here: it
              sits above the blur, and a layer above a blur is only expensive
              if it CHANGES. See MoodWash for what happened when one did. */}
          <Grain fine level={grain} />
          </Reanimated.View>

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
              <Reanimated.View style={[{ width: cover, height: cover }, coverStyle, arriveStyle]}>
                <View style={[StyleSheet.absoluteFill, styles.coverClip]}>
                  {/* THE SLEEVE — a fine-grained metal tile the album sits in.
                      Always drawn, under the artwork as well as instead of
                      it: a cover with transparency, or one still loading, has
                      something behind it that belongs on this card rather
                      than a hole. */}
                  <View style={[StyleSheet.absoluteFill, styles.sleeve]} testID="now-playing-sleeve">
                    <Grain fine level={grain} radius={CLAY_RADIUS} />
                  </View>
                  {hasArt ? (
                    // ABSOLUTE FILL, not a width and a height of its own.
                    // Mark, 2026-11-26: "fix the size of the album to the
                    // album backdrop". Two views carrying the same number is
                    // two chances to disagree, and they did — the artwork sat
                    // in the top-left corner of a frame a third bigger than
                    // it. The frame owns the size now and the picture can
                    // only ever be the frame.
                    <Image
                      source={{ uri: artworkUri }}
                      style={StyleSheet.absoluteFill}
                      contentFit="cover"
                      transition={160}
                      // A cover that will not load is a cover we do not have.
                      onError={() => setArtBroke(true)}
                      testID="now-playing-art"
                    />
                  ) : (
                    // No cover is the COMMON case in this vault — a
                    // recording, a file off a phone, a download whose source
                    // had none — so it gets a record rather than a shrug.
                    <View
                      style={[StyleSheet.absoluteFill, styles.coverEmpty]}
                      testID="now-playing-art-empty"
                    >
                      <AlbumPlaceholder size={cover} trackKey={title} />
                    </View>
                  )}
                  {/* Only while it is on screen: a worklet loop running behind
                      a clip edge is heat for nothing. */}
                  {soundwave && settled ? (
                    <SoundwaveArt playing={isPlaying && !preparing} colour={tint} />
                  ) : null}
                </View>

                {/* ── THE TURTLE, OVER THE SLEEVE'S EDGE ──────────────────
                    Mark, 2026-11-26: "let him be over the album cover right
                    edge animated as if listening to the track when it
                    playes". He is the app's own mark — the one drawn to
                    hang over a straight rule with his hands draped on it —
                    and the album's top edge is a straight rule.

                    `ledgeOffset` is why this is one number and not a
                    fiddle: it says how far below his own top edge the ledge
                    line falls, so lifting him by exactly that puts the rule
                    through his hands where it was drawn to go.

                    He comes UP when the track plays and ducks behind the
                    sleeve when it stops — his own `up`, which clips rather
                    than unmounts, so the two are one movement.

                    MOUNTED ONLY ON THE OPEN CARD. He breathes, blinks and
                    now nods, and all of that is a moving layer over a
                    blurred surface; none of it should run while this is a
                    bar at the foot of the screen with him clipped away
                    behind an album nobody can see. */}
                {settled ? (
                  <View
                    pointerEvents="none"
                    testID="now-playing-turtle"
                    style={[styles.buddy, { top: -ledgeOffset(BUDDY_W) }]}
                  >
                    <ClaudeTurtleBuddy
                      size={BUDDY_W}
                      tilt={CLAUDE_MARK_LEVEL}
                      // Mark, 2026-11-26: "let him have a white colour svg
                      // infill". Line drawings read as line drawings over a
                      // plain header; over an album cover he needs to be an
                      // OBJECT, with something behind the pen. The hands
                      // filled is also what makes them sit ON the sleeve's
                      // edge rather than have it drawn through them.
                      faceFill="#FFFFFF"
                      handFill="#FFFFFF"
                      up={isPlaying && !preparing}
                      // The track's own rate when the pond knows it, and his
                      // own when it does not — `periodFor` also folds a tempo
                      // nobody can nod to (174, 62) onto its half or double.
                      grooving={isPlaying && !preparing && (periodFor(bpm) || true)}
                      testID="now-playing-buddy"
                    />
                  </View>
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
                  {/* ONE LINE, LEFT ALIGNED, with the artist after a bar.
                      Mark, 2026-11-26. The artist is read off the filename —
                      "Metric_-_Help_I_m_Alive" — because nothing in this
                      vault stores one; utils/trackTitle is careful about
                      when a dash is a separator and when it is a hyphen.

                      It does not WRAP. A two-line filename pushed the whole
                      band taller for one track and shorter for the next, and
                      the card's parking place moved with it. A name too long
                      for the line slides across every few seconds instead —
                      and most names fit, in which case nothing animates at
                      all (components/MarqueeText). */}
                  <Reanimated.View style={[styles.titleLine, arriveStyle]}>
                  <MarqueeText
                    style={styles.titleLine}
                    active={isPlaying && !preparing}
                    testID="now-playing-title"
                  >
                    <Text style={[styles.title, { color: INK.title }]}>
                      {titleLine(title, subtitle)}
                    </Text>
                  </MarqueeText>
                  </Reanimated.View>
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


              {/* THE TIMELINE SITS ABOVE THE TRANSPORT — the Now Playing
                  widget's order, which is the layout Mark sent. It reads as
                  the line of the song with the keys that drive it underneath,
                  and it puts the two times at the top of the bar where the
                  eye already is rather than at the very bottom edge, hard
                  against the dock. */}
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
              >
                {key('rewind', 40, canPrev, () => stepTo(-1, onPrev), 'Previous track')}
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={toggleLabel || (preparing ? 'Loading' : isPlaying ? 'Pause' : 'Play')}
                  disabled={!ready}
                  hitSlop={{ top: 14, bottom: 14, left: 14, right: 14 }}
                  onPress={tapToggle}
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
                    <ClayKey
                      playing={shows}
                      size={PLAY_GLYPH}
                      // WHITE, not the accent (Mark, 2026-11-26). The card
                      // carries the track's own colour in the wash behind it
                      // now, and the one control you always look for should
                      // not change its appearance with the song.
                      colour={INK.title}
                      style={styles.playFace}
                    />
                  )}
                </Pressable>
                {key('fast-forward', 40, canNext, () => stepTo(1, onNext), 'Next track')}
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
    borderCurve: 'continuous',
    overflow: 'hidden',
  },
  // In from the album's right corner far enough that his right hand is on
  // the edge rather than round it.
  buddy: { position: 'absolute', right: 14 },
  /**
   * The card's surface, as a layer of its own.
   *
   * Absolutely positioned rather than a fill, because its edges are what
   * move: see glassStyle. The border is the composer's hairline — the one
   * thing that separates a frosted card from the page behind it when the
   * two are close in tone.
   */
  glass: {
    position: 'absolute',
    top: 0,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
    /**
     * A cast under the card, so it reads as something LAID on the library
     * rather than a hole cut in it. Mark, 2026-11-26: "a bit of a subtle
     * glass and shadow edge".
     *
     * Two, as the album has: a tight dark one directly beneath and a wide
     * faint one further down. Softer than the album's, because this is a
     * sheet of glass resting on the page and that is a solid object lying
     * on the glass — the shadow should say which is which.
     */
    boxShadow: [
      { offsetX: 0, offsetY: 4, blurRadius: 12, color: 'rgba(0,0,0,0.26)' },
      { offsetX: 0, offsetY: 14, blurRadius: 34, color: 'rgba(0,0,0,0.22)' },
    ],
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
    borderRadius: CLAY_RADIUS,
    overflow: 'hidden',
    boxShadow: [
      { offsetX: 0, offsetY: 10, blurRadius: 20, color: 'rgba(0,0,0,0.38)' },
      { offsetX: 0, offsetY: 26, blurRadius: 48, color: 'rgba(0,0,0,0.30)' },
    ],
  },
  /**
   * NEOCLAY, IN METAL.
   *
   * Mark, 2026-11-26: the album should "be fine grained metal and have a
   * template neoclay album style (placeholder)".
   *
   * Clay is modelled light, not a drawn edge: a pale inset along the top-left
   * where the light lands and a dark one along the bottom-right where it
   * does not, over a flat graphite fill. The INSET is what makes it a formed
   * surface rather than a card with a border. `components/Grain` on top at
   * its fine setting is the tooth — grey noise modulating the colour
   * underneath, which is what anodized metal actually is, and it respects
   * the person's own grain level from Settings.
   */
  sleeve: {
    backgroundColor: '#2A2A2E',
    borderRadius: CLAY_RADIUS,
    overflow: 'hidden',
    boxShadow: [
      { offsetX: 2, offsetY: 2, blurRadius: 7, color: 'rgba(255,255,255,0.10)', inset: true },
      { offsetX: -2, offsetY: -2, blurRadius: 7, color: 'rgba(0,0,0,0.55)', inset: true },
    ],
  },
  coverEmpty: { alignItems: 'center', justifyContent: 'center' },
  // The glyph, pressed INTO the sleeve: a dark cut with a light edge under
  // it. Two copies and a point of offset is the whole of it.
  clayUnder: { position: 'absolute', transform: [{ translateY: -1 }] },
  // The stacked glyphs of the play key, and the two sides of their modelling.
  clayFace: { alignItems: 'center', justifyContent: 'center' },
  clayCast: { position: 'absolute', transform: [{ translateX: 1.5 }, { translateY: 2 }] },
  clayLit: { position: 'absolute', transform: [{ translateX: -1.5 }, { translateY: -1.5 }] },
  /**
   * 8, not 2. This padding is what the grab handle sits on, and the band's
   * top edge is measured from it — at 2 the handle came within a couple of
   * points of a 28pt corner radius, which on the bar reads as the card
   * having been cut off rather than as something you can pull.
   *
   * It costs nothing in height: the strip getting taller moves the SQUEEZE,
   * not the band (see `squeezeOf`), so the bar is 138 either way.
   */
  strip: { alignSelf: 'stretch', paddingTop: 8 },
  captionRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 24, paddingBottom: 4 },
  captionText: { flex: 1, minWidth: 0, fontSize: 12.5, fontStyle: 'italic' },
  /**
   * CENTRED — the Now Playing widget's title header, which is the layout
   * Mark sent: the name of the track over the quieter line that says what it
   * is, both on the card's centre line with the grab handle above them.
   *
   * This reverses an earlier call of its own ("LEFT, not centred", on the
   * grounds that a centred filename of varying length reads as the card
   * shuffling from track to track). That is still true of a title that
   * JUMPS, which is why the arrival is a slide now rather than a cut — a
   * name that moves in from the side was always going to move, so where it
   * comes to rest stops being the thing you notice.
   */
  titles: { alignSelf: 'stretch', paddingHorizontal: 24, alignItems: 'center', gap: 0 },
  titleLine: { alignSelf: 'stretch' },
  // The one cue that this is a thing you can pull. It sits inside the title
  // block so it scales with it — small on the strip, a proper grabber open.
  // Still centred — it is a grip, not a label, and a grab handle off to one
  // side is one nobody finds.
  grabHandle: { width: 32, height: 4, borderRadius: 2, marginBottom: 6, alignSelf: 'center' },
  title: { fontSize: 18, fontWeight: '800', letterSpacing: -0.3, lineHeight: 22, textAlign: 'center' },
  subtitle: { fontSize: 12.5, letterSpacing: -0.1, lineHeight: 16, textAlign: 'center' },
  // A ROW now: elapsed, the track, what is left. See the note on Slider.
  sliderBlock: {
    alignSelf: 'stretch',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 24,
  },
  // 44 tall and the full width: the TARGET, not the line inside it.
  // 36, not 44. Still a target you cannot miss with the hitSlop below it,
  // and eight points off a bar that is mostly air between controls.
  // `flex: 1` is what gives the two times their fixed ends and the line
  // everything in between.
  sliderHit: { flex: 1, minWidth: 0, height: 36, justifyContent: 'center' },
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
  /**
   * Wide enough for "-1:02:03" and no wider. A TextInput sizes to its
   * CONTENT, so without this the track's two ends would move as the digits
   * did; with it the line is the only thing on the row that ever changes
   * width, which is the one thing on it that is supposed to.
   *
   * `height` is explicit for the same reason the width is: a TextInput's
   * intrinsic height is the platform's idea of a field, not of a label, and
   * on iOS that is several points taller than this type needs — enough to
   * set the row's height instead of the 36pt track doing it.
   */
  time: {
    width: 52,
    height: 16,
    fontSize: 11.5,
    lineHeight: 16,
    fontVariant: ['tabular-nums'],
    padding: 0,
  },
  timeRight: { textAlign: 'right' },
  keys: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 30,
    // Tight, because this padding is paid for twice: it is air in the panel
    // AND height in the band, and the band is a bar.
    paddingTop: 4,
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
  // The morphing glyph fills the target, so both of its stacked faces are
  // centred on the same point however far through the turn they are.
  playFace: { width: 68, height: 68 },
});
