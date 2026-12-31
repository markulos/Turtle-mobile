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
  Dimensions, Pressable, StyleSheet, Text, TextInput, View, useWindowDimensions,
} from 'react-native';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import Reanimated, {
  Easing, runOnJS, useAnimatedProps, useAnimatedReaction, useAnimatedStyle,
  useSharedValue, withSpring, withTiming,
} from 'react-native-reanimated';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { StatusBar } from 'expo-status-bar';
import SoundwaveArt from './SoundwaveArt';
import Grain from '../../../components/Grain';
import AlbumPlaceholder from './AlbumPlaceholder';
import { isEmptyFrame } from '../../../utils/blurhashAverage';
import { periodFor } from '../../../services/trackTempo';
import { titleLine } from '../../../utils/trackTitle';
import MarqueeText from '../../../components/MarqueeText';
import FloatingBubble, { boundsFor } from '../../../components/FloatingBubble';
import SoundBars from '../../../components/SoundBars';
import PlayerGlass from '../../../components/PlayerGlass';
import { useMusicBall } from '../../../context/MusicBallContext';
import ClaudeTurtleBuddy from '../../../components/ClaudeTurtleBuddy';
import { CLAUDE_MARK_LEVEL, ledgeOffset } from '../../../components/ClaudeTurtleMark';
import { washStep } from './MoodWash';
import PreparingRing from './PreparingRing';
import Svg, { Path, Rect } from 'react-native-svg';
import { impactHaptic, tapHaptic } from '../../../utils/haptics';
import { playheadReport } from '../../../utils/playheadReport';

// The ReText pattern, exactly as TimelineScrubber uses it: a TextInput is the
// only text node whose contents can be written from the UI thread.
const AnimatedText = Reanimated.createAnimatedComponent(TextInput);

/**
 * ── TURNING A PANEL INTO A STRIP WITHOUT A SECOND SET OF CONTROLS ────────
 *
 * The expanded layout is the real one; collapsed is the same boxes, slid
 * down into each other's whitespace. Nothing re-lays out, which is the rule
 * the whole card hangs on.
 *
 * NOTHING SCALES ANY MORE, type included. Mark, 2026-11-26: "keep their size
 * consistent from open to close" for the controls, and then "make the top
 * have the header song title … a larger font" for the title — which, on a
 * card whose two states share one set of boxes, means one size for both. A
 * title that shrank to 0.7 on the bar was the reason it read small there.
 *
 * So the difference between the two states is now PURELY position: every
 * block is translated to a target measured from the bar's own top edge. See
 * `headerTopOf` / `trackTopOf` / `keysTopOf`.
 */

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
 * Collapsed, this card's glass is exactly that tall, and every position
 * inside it is a fraction of this number rather than a tuned constant — so
 * a change to the expanded layout moves the DROPS and leaves the bar, and
 * everything in it, where it is supposed to be.
 */
/**
 * Does this touch belong to the navbar rather than to the player?
 *
 * In ABSOLUTE screen coordinates, which is the point: the gesture lives on
 * a surface that is the whole window and is translated down by `travel`,
 * so no region expressed in that surface’s own frame survives contact
 * with reality — two different negative hitSlops failed here before this.
 * A touch knows where it is on the glass; ask it.
 */
export function dockOwnsTouch(absoluteY, height, dockRoom) {
  'worklet';
  return absoluteY > height - Math.max(0, dockRoom || 0);
}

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
 * The collapsed band: how much of the card shows above the dock.
 *
 * Exported pure because it is three things at once — the height the surface
 * stops at, the distance the spring travels, and the room the vault's track
 * list has to keep clear at the bottom — and those three must never be
 * computed twice and drift.
 *
 * It is the glass (BAR_HEIGHT) plus the part of the footer that falls below
 * it, which is the dock's room. A strip with less than that to show simply
 * shows what it has rather than being padded out to a bar with a hole in it.
 */
export function bandOf(stripH, footer) {
  'worklet';
  const target = BAR_HEIGHT + Math.max(0, footer) - BAR_FOOT;
  return Math.min(Math.max(0, stripH), target);
}

/** How far the surface slides between collapsed and expanded. */
export function travelOf(surfaceH, stripH, footer) {
  'worklet';
  return Math.max(0, surfaceH - bandOf(stripH, footer));
}

/**
 * The strip's own bottom padding: the dock's room plus a real gap.
 *
 * Mark, 2026-11-26: "bring the controls a little more up". The dock floats
 * over the foot of this card, so the transport was ending within a few
 * points of it — close enough to read as crowded and to catch the wrong
 * target.
 */
export const STRIP_FOOT = 18;

export function footerFor(bottomInset) {
  'worklet';
  return Math.max(bottomInset, 0) + STRIP_FOOT;
}

/**
 * What a list under this card must keep clear at its foot, for a dock of a
 * given size — the bar, the gap below it and the dock itself.
 *
 * Exported because the vault needs it for the FIRST frame, before this card
 * has mounted and reported its band. That used to be a hand-written 150,
 * which was wrong by about ninety points — the last track in the library sat
 * behind the bar until something else forced a re-render. Anything that has
 * to guess this should guess with the card's own arithmetic.
 */
export function restingBandOf(bottomInset) {
  'worklet';
  // No strip is shorter than the bar it is being held to, so the natural
  // height never binds here: this is the target, in full.
  return BAR_HEIGHT + footerFor(bottomInset) - BAR_FOOT;
}

/**
 * ── THE BAR IN THREE PARTS ───────────────────────────────────────────────
 *
 * Mark, 2026-11-26: "make the timeline wider, more thin, exact vertical
 * center of the widget and make the top have the header song title …
 * centered horizontally and a larger font (whatever fits well in that half
 * top space) and make the control buttons fit in the bottom half".
 *
 * So the bar is a halved box with the track ON the dividing line:
 *
 *     0 ─────────────────────────  the glass's top edge
 *            header, centred in the top half      ← 0.25 · BAR_HEIGHT
 *    69 ─────────────────────────  THE TRACK, dead centre
 *            transport, centred in the bottom half ← 0.75 · BAR_HEIGHT
 *   138 ─────────────────────────  the glass's foot
 *
 * Each of these answers "where is this block's TOP edge, measured from the
 * top of the bar" — a centre less half the block's own measured height. The
 * previous version split one total squeeze by a ratio, which put the track
 * wherever the arithmetic happened to land it; naming the three positions
 * is both what was asked for and the only way the track is reliably on the
 * centre line rather than near it.
 *
 * The blocks' own heights are MEASURED rather than assumed, so a longer
 * title or a different glyph size re-centres instead of drifting.
 */
export function headerTopOf(headerH) {
  'worklet';
  return BAR_HEIGHT * 0.25 - headerH / 2;
}

export function trackTopOf(sliderH) {
  'worklet';
  return BAR_HEIGHT * 0.5 - sliderH / 2;
}

export function keysTopOf(keysH) {
  'worklet';
  return BAR_HEIGHT * 0.75 - keysH / 2;
}

/**
 * How far a block slides between open and collapsed.
 *
 * `naturalTop` is where the block sits in the expanded flow — `onLayout`'s
 * own `y`, which is exact and free, rather than a sum of the heights above
 * it. `targetTop` is one of the three above, measured from the bar's top
 * edge, and the bar's top edge is `stripH - band` down the strip.
 *
 * Never negative: a block whose target is ABOVE where it naturally sits
 * would have to ride up out of the glass, where nothing clips it and it
 * would be drawn over the vault. It stays put instead.
 */
export function dropTo(naturalTop, targetTop, stripH, footer) {
  'worklet';
  return Math.max(0, (stripH - bandOf(stripH, footer)) + targetTop - naturalTop);
}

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
 * ── THE THIRD STOP IS A BUBBLE ───────────────────────────────────────────
 *
 * Mark, 2026-11-26: "in collapsed mode make it possible to drag down to
 * collapse it more", and then: "on collapse of the collapse, can you make
 * the music widget be a bubble that collides with the navbar like a bubble
 * that can be thrown around the screen and on tap it comes back down as a
 * move motion transform … similar to how the old messenger used to float
 * around your screen".
 *
 * So the value still runs -1 → 0 → 1 — bubble, strip, panel — but the
 * bottom stop is no longer a sliver of card. It used to leave 52 points of
 * handle and title above the dock, which on a real phone was partly BEHIND
 * the floating dock and read as the bar having been cut off rather than
 * put away.
 *
 * Now the card leaves completely and a chat head takes its place
 * (components/FloatingBubble). That is why the tuck is the whole band: the
 * card has nothing left to show at this stop, and the thing that says the
 * music is still playing is the bubble, which can be anywhere on screen.
 */
export const MINI = -1;
export const STRIP = 0;
export const FULL = 1;

/** Opened in place, it is fully there this far up (see `inPlace`). */
const SEEN_BY = 0.12;

/** How big the chat head is, and how far it floats clear of the walls. */
export const BUBBLE_SIZE = 62;
export const BUBBLE_MARGIN = 12;

/**
 * How much further down the card goes when it is put away: ALL of it.
 *
 * The band is the whole of what shows above the screen's bottom edge, so
 * sliding by exactly that puts the card's top edge on the bottom edge and
 * nothing of it is left. There is no peek to preserve any more — the
 * bubble is the peek, and it is not attached to the card at all.
 */
export function tuckOf(band) {
  'worklet';
  return Math.max(0, band);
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
export function stepLimited(from, next, lowest = MINI) {
  'worklet';
  const floor = Math.max(MINI, Math.min(STRIP, lowest));
  const base = Math.max(floor, Math.min(FULL, Math.round(from)));
  return Math.max(floor, Math.max(base - 1, Math.min(base + 1, next)));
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
  // The same white with the light taken out of it, for the far end of the
  // run-out's fade. NOT the keyword `transparent`: that is transparent
  // BLACK, and a gradient from white to it travels through grey, which on
  // a 3pt line is a dirty smudge at each edge of the screen.
  runOut: 'rgba(255,255,255,0)',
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

/**
 * ── THE TRANSPORT, SIZED TO THE BOTTOM HALF ──────────────────────────────
 *
 * Mark, 2026-11-26: "make the control buttons fit in the bottom half resize
 * for that to happen".
 *
 * The bottom half is 69pt. The key row has to sit inside it with air at both
 * ends, which puts the row at 48 and the play glyph at 36 — down from a
 * 68pt row and a 52pt glyph, which on their own were more than half the bar.
 *
 * 48 IS STILL A TARGET. Apple's floor is 44, and `hitSlop` adds 14 on every
 * side on top of that, so the thing you can actually hit is 76 square. The
 * glyph got smaller; the button did not.
 *
 * Both states share these numbers — the open card's transport is the bar's.
 * That is Mark's own earlier rule ("keep their size consistent from open to
 * close"): a control that resizes as the card moves is one you aim at while
 * it is still going somewhere.
 */
const PLAY_GLYPH = 36;
const PLAY_KEY = 48;
const SIDE_GLYPH = 30;
/**
 * The mode keys are SMALLER than the three that drive playback — 22 against
 * 30 and 36.
 *
 * They are a state you set once and look at afterwards, not something you aim
 * at while a track is playing, and drawing them the same size as Next would
 * make a five-key row with no centre. The hit slop is the same 14, so the
 * target stays well over the floor.
 */
const MODE_GLYPH = 22;

/**
 * The air between the strip's blocks on the OPEN card — and, under the
 * transport, the room that lets the whole compaction happen at all. See the
 * `strip` style for why the last one is not optional.
 */
const STRIP_GAP = 16;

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
// After a release: how close the player's report has to be to where the
// finger left the music before the line follows the player again, and how
// long it waits for that at most.
export const SEEK_NEAR_S = 1.5;
export const SEEK_HOLD_MS = 1500;
// A touch on the track that has said nothing for this long is taken to be
// over. See `scrubIsStale`.
export const SCRUB_STALE_MS = 4000;

/**
 * Has a touch on the track gone quiet for too long to still be a touch?
 *
 * The line stops following the music while a finger is on it, and that is a
 * flag raised at touch-down and dropped at lift. Every way the lift is heard
 * (the last touch leaving, a cancel, finalize) is one iOS has been seen to
 * skip for some touch or other, and a flag that is never dropped is a line
 * that never moves again. So the flag also has an age.
 */
export function scrubIsStale(now, touchedAt) {
  'worklet';
  return now - touchedAt > SCRUB_STALE_MS;
}
const HANDLE_FADE = { duration: 120 };

/**
 * ── WHERE THE MUSIC STARTS AND ENDS ON THE LINE ─────────────────────────
 *
 * Mark, 2026-12-16: "make the timeline bar full screen width even though
 * the start and end points are not at the end but remain where they
 * currently are with indicators."
 * Mark, 2026-12-17: "make the timeline part be more like 90% of width."
 * Mark, 2026-12-17, having seen it: "make the timeline be 75% instead of
 * the current 90%."
 *
 * Two different things, still. The RULE runs the width of the screen: that
 * is the look. The MUSIC is the stretch between the two ticks — and that
 * stretch is THREE QUARTERS of the screen, not the 86 points in from each
 * side it inherited from the days when a clock sat at each end of the line.
 *
 * A FRACTION, not a number of points. 86 was a sum of four fixed paddings,
 * which is 56% of a 390pt phone and 60% of a 430pt one — the same line
 * reading as a different proportion on every device. A quarter of the
 * screen, split between the two ends, is the same picture everywhere.
 *
 * What is left over — an EIGHTH of the screen at each end — is the RUN-OUT:
 * rule, but not music. It is what fades (see `RUN_OUT_FADE`), and a finger
 * out on it is at the nearest tick.
 *
 * THE RUN-OUT IS THE CONSTANT AND THE SPAN IS DERIVED, which is the opposite
 * of how it reads and is not a style choice. At 90% it mattered and it will
 * matter again: `390 * (1 - 0.9) / 2` is 19.499999999999996 in doubles, so
 * the inset rounded DOWN to 19 and the start tick landed half a point inside
 * where the gesture thought 0:00 was. The share multiplied straight out
 * rounds where it looks like it should, and `1 - 2 * share` is exact going
 * the other way. Change the SHARE here, never the span.
 */
const RUN_OUT_SHARE = 0.125;
export const TRACK_SPAN = 1 - 2 * RUN_OUT_SHARE;

/**
 * One run-out, in points, for a screen this wide.
 *
 * Rounded, because this is a layout box and a fractional left/right edge is
 * a blurred tick. A WORKLET as well as a function, and that is the point of
 * it being one place: the layout takes the inset from the prop and the
 * gesture takes it from the measured width, and if those two ever rounded
 * differently a finger on the start tick would be a frame of music off zero.
 */
export function trackInsetOf(screenWidth) {
  'worklet';
  const w = Math.max(0, Number(screenWidth) || 0);
  return Math.round(w * RUN_OUT_SHARE);
}

/**
 * ── THE RUN-OUT FADES OUT ────────────────────────────────────────────────
 *
 * Mark, 2026-12-17: "make the edge extending further on both sides past the
 * controllable timeline edge gradient fade out on that extended timeline
 * part."
 *
 * So the rule is no longer one flat colour from edge to edge. It is at full
 * strength everywhere the music is, and from each tick outwards it falls
 * away to nothing, reaching nothing exactly at the edge of the screen. The
 * line still runs the whole width — the thing Mark asked for the day before
 * — but it now says which part of itself you can put your finger on.
 *
 * FOUR STOPS AND NOT TWO. A two-stop fade from the middle would wash out the
 * music as well; the two inner stops hold the full colour flat across the
 * whole of it, so the fall-off begins at the tick and nowhere earlier.
 *
 * The colours never change, so they live out here: the Slider re-renders
 * twice a second with the clock, and a gradient handed a fresh array every
 * tick is a native node rebuilt 120 times a minute to draw what it drew
 * before. Only the stops depend on the screen, and those are memoized.
 */
const RUN_OUT_FADE = [INK.runOut, INK.track, INK.track, INK.runOut];
/** Along the line, not down it: a 3pt rule has no top and bottom to speak of. */
const FADE_START = { x: 0, y: 0.5 };
const FADE_END = { x: 1, y: 0.5 };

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
function Slider({
  position, duration, onSeek, colors, tint, disabled, grip, scrubbing, screenW,
}) {
  const c = colors;
  // The run-out, in points, for THIS screen. A layout number, so it is taken
  // from the prop rather than from the measured width: it is read while the
  // styles are being built, and the measurement does not arrive until after
  // the first one. The two agree — the target is the full width of the
  // screen and pays no padding — which is why the worklets below can work
  // the same stretch out from `width.value` without being told it twice.
  const inset = trackInsetOf(screenW);
  /**
   * Where the fall-off begins and ends, as fractions of the rule.
   *
   * Taken from the SAME rounded inset the ticks are laid out at, so the
   * colour starts going on exactly where the music starts, not half a point
   * either side of it.
   */
  const fadeStops = useMemo(() => {
    const f = screenW > 0 ? Math.min(0.5, inset / screenW) : RUN_OUT_SHARE;
    return [0, f, 1 - f, 1];
  }, [inset, screenW]);
  const width = useSharedValue(1);
  const frac = useSharedValue(0);
  const dragging = useSharedValue(0);
  const label = useSharedValue(clock(0));
  // What is LEFT, as in the reference Mark sent: "-2:58". A track's remaining
  // time is the question you actually have while it plays; its total length
  // is one you asked once, before you started it.
  const left = useSharedValue('');
  const total = useSharedValue(0);
  // 0 while a touch on the track has not been finished yet. See `finish`.
  const done = useSharedValue(1);
  /**
   * ── ON THE BAR, THE HANDLE COMES OUT FOR THE FINGER ───────────────────
   *
   * Collapsed there is no handle (`grip` is 0): the line is a 3pt rule and
   * a dot on it would be the biggest thing in the bar. But a finger moving a
   * 3pt rule with nothing under it cannot see what it is doing. So the
   * handle shows while the finger is down and goes when it lifts.
   */
  const handle = useSharedValue(0);
  // Where the finger left the music, until the player says it is there.
  const holdRef = useRef(null);
  // What the player last said, handed to the UI thread to apply. See below.
  const reported = useSharedValue(null);
  // The last of those, so a reading that draws nothing new is not handed on.
  const lastReportRef = useRef(null);
  // The clock's first words. After that it is written from the UI thread only:
  // following the playhead here as well was a second commit for every reading.
  const firstClock = useRef(clock(position)).current;
  // When the track last heard from a finger, for `scrubIsStale`.
  const touchAt = useSharedValue(0);

  useEffect(() => {
    total.value = Number(duration) || 0;
    /**
     * ── THE LINE STAYS WHERE THE FINGER LEFT IT ─────────────────────────
     *
     * Mark, 2026-12-17: "allow to drag move timeline smoothly on the music
     * widget that is collapsed on top of the dock".
     *
     * A seek is not instant, and the progress poll keeps reporting the OLD
     * place for a beat after the finger lifts. Following it put the line
     * back where the music had been and then forward again to where it was
     * sent. So after a release the reported position is ignored until it is
     * near the target, or until SEEK_HOLD_MS has gone by, whichever is first.
     */
    const hold = holdRef.current;
    if (hold) {
      const near = Math.abs((Number(position) || 0) - hold.target) <= SEEK_NEAR_S;
      if (!near && Date.now() < hold.until) return;
      holdRef.current = null;
      // The finger has moved the line since the last report, so even an equal
      // one has to be applied.
      lastReportRef.current = null;
    }
    const next = playheadReport(lastReportRef.current, position, duration, clock);
    if (next === lastReportRef.current) return;
    lastReportRef.current = next;
    reported.value = next;
  }, [position, duration, reported, total]);

  /**
   * ── THE LINE FOLLOWS THE MUSIC UNLESS A FINGER IS REALLY ON IT ─────────
   *
   * Mark, 2026-12-17: "timeline is not adjusting in realtime to current time
   * in active track play".
   *
   * The effect above used to read `dragging` and return, so the only thing
   * between the music and the line was one flag, and that flag is dropped by
   * a lift this code has to be TOLD about. A touch whose end never arrives
   * left it raised, and the line then sat where it was until the next touch
   * on the track happened to end properly.
   *
   * So the player's report is applied HERE, on the thread the flag lives on,
   * each time one arrives (twice a second while music plays). A finger that
   * is on the track still wins. A flag with no finger behind it, which is one
   * that has heard nothing for SCRUB_STALE_MS, is dropped without a seek and
   * the report goes through.
   */
  useAnimatedReaction(
    () => reported.value,
    (r) => {
      if (!r) return;
      if (dragging.value) {
        if (!scrubIsStale(Date.now(), touchAt.value)) return;
        done.value = 1;
        dragging.value = 0;
        scrubbing.value = 0;
        handle.value = withTiming(0, HANDLE_FADE);
      }
      frac.value = r.f;
      label.value = r.label;
      left.value = r.left;
    },
  );

  const commit = useCallback((f) => {
    const d = Number(duration) || 0;
    if (d > 0) {
      holdRef.current = { target: f * d, until: Date.now() + SEEK_HOLD_MS };
      onSeek?.(f * d);
    }
  }, [duration, onSeek]);

  const grab = useCallback(() => { impactHaptic('light'); }, []);

  /**
   * ── THE LAST FINGER LEAVING FINISHES THE SCRUB ────────────────────────
   *
   * This was onFinalize's job alone. On iOS 27 a pan that never ACTIVATED
   * often ends with no onFinalize at all (found on the dock, 2026-12-16,
   * from the iPhone 17's own touch log), and a press on the track that does
   * not travel is exactly such a pan. Then nothing was committed, and both
   * flags stayed raised: the line stopped following the music and the card
   * could not be pulled until the next touch on the track.
   *
   * The lift itself arrives every time. So the scrub is finished there, and
   * onFinalize only does it if nothing else has.
   */
  const finish = () => {
    'worklet';
    if (done.value === 1) return;
    done.value = 1;
    const f = frac.value;
    dragging.value = 0;
    scrubbing.value = 0;
    handle.value = withTiming(0, HANDLE_FADE);
    runOnJS(commit)(f);
  };

  const pan = useMemo(() => Gesture.Pan()
    .withTestId('now-playing-scrub')
    .enabled(!disabled)
    // The whole point of a handle: it answers the finger where it lands, and
    // the first movement must not have to clear a slop threshold to count.
    .minDistance(0)
    .onBegin((e) => {
      done.value = 0;
      dragging.value = 1;
      touchAt.value = Date.now();
      handle.value = withTiming(1, HANDLE_FADE);
      // THE FINGER IS ON THE TRACK, SO THE CARD MUST LET GO. On BEGIN,
      // which is touch-down, so it is already true the first time the
      // card's pull looks at it — that is the end with the whole story on
      // it, see `pan`'s onTouchesMove.
      scrubbing.value = 1;
      const run = trackInsetOf(width.value);
      frac.value = fractionAt(e.x - run, width.value - 2 * run);
      label.value = clock(frac.value * total.value);
      left.value = total.value > 0 ? `-${clock(total.value - frac.value * total.value)}` : '';
      runOnJS(grab)();
    })
    .onUpdate((e) => {
      // Every move says the finger is still here. And if it was held so
      // still that the touch was taken to be over, moving again takes the
      // line back.
      touchAt.value = Date.now();
      if (done.value === 1) {
        done.value = 0;
        dragging.value = 1;
        scrubbing.value = 1;
        handle.value = withTiming(1, HANDLE_FADE);
      }
      const run = trackInsetOf(width.value);
      frac.value = fractionAt(e.x - run, width.value - 2 * run);
      label.value = clock(frac.value * total.value);
      left.value = total.value > 0 ? `-${clock(total.value - frac.value * total.value)}` : '';
    })
    .onTouchesUp((e) => { if (e.numberOfTouches === 0) finish(); })
    .onTouchesCancelled((e) => { if (e.numberOfTouches === 0) finish(); })
    // Still here: a gesture cancelled with no touch event of its own (the
    // system taking it) must not leave the flags raised either.
    .onFinalize(() => { finish(); }),
  // eslint-disable-next-line react-hooks/exhaustive-deps
  [disabled, dragging, frac, label, left, total, width, grab, commit, scrubbing, done, handle, touchAt]);

  const fillStyle = useAnimatedStyle(() => ({ width: `${frac.value * 100}%` }));
  /**
   * ── THE RULE IS THE WIDTH OF THE SCREEN ────────────────────────────────
   *
   * Mark, 2026-12-16: "make the timeline bar full screen width … just make
   * it full width as part of the music player's aesthetic on mobile."
   *
   * The RULE, which is the look, and not the track, which is the music:
   * the song still starts and ends at the two ticks (see TRACK_SPAN).
   *
   * Open, the card IS the screen, so the row's own box, which has no
   * horizontal padding any more, is already the full width and this is 1.
   *
   * COLLAPSED it is not: the strip is the full surface, but the glass under
   * it is inset BAR_INSET with a 28pt corner, so a full-bleed line would
   * stick two 10pt hairlines out of the sides of a floating bar. It pulls
   * back to the glass's own edges, and it does it with a SCALE rather than a
   * padding: this re-runs on every frame of the morph, and a box that
   * re-lays-out per frame is the thing this card is built to avoid.
   *
   * On the rule ALONE. The ticks, the played part and the handle are not
   * scaled, so where the finger is and where the music goes stay the same
   * place in both states; and the target stays the full width, because a
   * scrubber you can miss is a scrubber that moves the music by accident.
   */
  const lineStyle = useAnimatedStyle(() => ({
    transform: [{
      scaleX: 1 - (2 * BAR_INSET / Math.max(1, screenW)) * (1 - held(grip.value)),
    }],
  }));
  /**
   * The handle only exists once there is room for it. `grip` is the card's own
   * 0→1, so the thumb grows out of the line as the card opens instead of
   * sitting on a 4pt strip where it would be the biggest thing in the bar.
   *
   * ITS TRAVEL IS THE STRETCH BETWEEN THE TWO TICKS, and it is centred on
   * where the music is: at 0:00 it sits on the start tick, at the last
   * second on the end one. Each is one run-out in from the glass — an
   * eighth of the screen, about 49 points on a phone — so half a handle
   * past a tick is nowhere near the edge of the phone.
   */
  const thumbStyle = useAnimatedStyle(() => ({
    opacity: Math.max(grip.value, handle.value),
    transform: [
      { translateX: frac.value * Math.max(0, width.value - 2 * trackInsetOf(width.value)) - THUMB / 2 },
      { scale: Math.max(grip.value, handle.value) * (dragging.value ? 1.25 : 1) },
    ],
  }));
  const elapsedProps = useAnimatedProps(() => ({ text: label.value }));
  const leftProps = useAnimatedProps(() => ({ text: left.value }));

  /**
   * ── THE TIMES HANG UNDER THE TWO TICKS ───────────────────────────────
   *
   * They used to FLANK the line, one on each side, which cannot survive a
   * rule that runs the width of the screen: it would run straight through
   * them. So they drop under it, and each sits at its own end of the music:
   * elapsed begins at the start tick, what is left ends at the end tick.
   * A tick and its clock read as one thing, which is what "with indicators"
   * asked for.
   *
   * ABSOLUTE, and that is not a detail. This block's measured height is one
   * of the three the whole card's geometry is built on (`trackTopOf` puts
   * it on the bar's exact centre line); a second row that added 16 points
   * to it would move the track off that centre and push the block up into
   * the song title on the collapsed bar. Positioned, the times cost no
   * height and the line stays where it was.
   *
   * Both labels are still a FIXED width — see `time`.
   */
  return (
    <View style={styles.sliderBlock}>
      <GestureDetector gesture={pan}>
        {/* The hit area is the row, not the 3pt track: a 3pt target is a
            target you miss, and missing a scrubber moves the music. */}
        <View
          style={styles.sliderHit}
          onLayout={(e) => { width.value = e.nativeEvent.layout.width || 1; }}
          testID="now-playing-slider"
        >
          {/* The look: one quiet rule, edge to edge — full strength across
              the music and fading to nothing out on the two run-outs. */}
          <Reanimated.View
            pointerEvents="none"
            style={[styles.sliderRule, lineStyle]}
            testID="now-playing-rule"
          >
            <LinearGradient
              style={StyleSheet.absoluteFill}
              colors={RUN_OUT_FADE}
              locations={fadeStops}
              start={FADE_START}
              end={FADE_END}
              testID="now-playing-rule-fade"
            />
          </Reanimated.View>
          {/* The music: only between the two ticks. Drawn over the rule, so
              the stretch a song can actually be in reads brighter than the
              run-out either side of it. */}
          <View
            style={[styles.sliderRange, { left: inset, right: inset }]}
            pointerEvents="none"
            testID="now-playing-range"
          >
            <View style={[styles.sliderTrack, { backgroundColor: INK.track }]}>
              <Reanimated.View
                style={[styles.sliderFill, { backgroundColor: tint }, fillStyle]}
                testID="now-playing-fill"
              />
            </View>
            <View style={[styles.sliderTick, styles.sliderTickStart, { backgroundColor: INK.quiet }]} testID="now-playing-start-mark" />
            <View style={[styles.sliderTick, styles.sliderTickEnd, { backgroundColor: INK.quiet }]} testID="now-playing-end-mark" />
            <Reanimated.View
              style={[
                styles.thumb,
                { backgroundColor: tint },
                thumbStyle,
              ]}
            />
          </View>
        </View>
      </GestureDetector>
      {/* Not fields for the look of it: these are written from the UI thread
          while the finger is down, so the number says where you are PUTTING
          the music rather than where it still is, and a <Text> cannot be. */}
      <View style={[styles.sliderTimes, { left: inset, right: inset }]} pointerEvents="none">
        <AnimatedText
          editable={false}
          defaultValue={firstClock}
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
  /**
   * Where the music is, read where it is drawn.
   *
   * A component that calls its child with `{ position, duration }`. The bar
   * passes one that follows the player, and passes no `position` or
   * `duration` at all: the playhead moves twice a second, and handed down as
   * a prop it rendered this whole card every time. Only the line and the two
   * washes draw the time, so only they are inside it. See `withPlayhead`
   * below. Tidier, not faster: scrolling photos under the bar measured the
   * same before and after (2026-12-30).
   *
   * Absent, the two props above are the time, which is what every caller
   * that already knows it (the tests, mostly) wants.
   */
  Playhead = null,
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
  /**
   * () => void — open the track's ⋯ options. Absent (and then there is no
   * key at all) wherever nothing can answer it: the options belong to the
   * music library, and away from the Media tab there is nobody to ask.
   */
  onOptions,
  /**
   * HOW THE QUEUE PLAYS — Mark, 2026-12-28: "an option for replay all or
   * replay one and shuffle".
   *
   * 'off' | 'all' | 'one' and a boolean, straight off the player
   * (MusicPlayerContext), with the handlers that step them. Absent on a host
   * that does not carry them, and then the two keys are not drawn at all —
   * the same bargain `onOptions` above strikes.
   */
  repeat = null,
  shuffle = false,
  onCycleRepeat,
  onToggleShuffle,
  onExpandedChange,
  /** (points: number) => void — how much the collapsed card occupies. */
  onBandHeight,
  /**
   * Settings → Music → Floating player. Off, this card has no bubble stop:
   * the bar is as small as it goes. Defaults true so a caller that has not
   * heard of the setting behaves the way the app does.
   */
  bubbleEnabled = true,
  /** What it becomes when it is closed (utils/musicMini): names the close key. */
  closesTo = 'ball',
  /**
   * Opened from the bar over the dock, over whatever page is there: it comes up
   * by itself when it is mounted, and collapsed it is that bar again, so the
   * strip is never seen. Its host takes it down on `onExpandedChange(false)`.
   */
  inPlace = false,
  /**
   * Told the screen x of a press that landed on the dock, just before the
   * bar balls itself out of the way, so the ball can appear there.
   */
  onDockTouch,
  testID = 'now-playing-card',
}) {
  const c = colors;

  /**
   * The three things that draw the time go through this, and nothing else in
   * the card reads `position` or `duration`. With a `Playhead` the drawing is
   * its child, so a tick renders the drawing and stops there; without one it
   * is drawn here from the props, exactly as before.
   *
   * The argument is named for what it shadows on purpose: inside the arrow
   * `position` and `duration` are the playhead's, and the JSX reads the same
   * as it did when they were the card's.
   */
  const withPlayhead = (draw) => (
    Playhead ? <Playhead>{draw}</Playhead> : draw({ position, duration })
  );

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
  /** Where the finger went down — the manual drag threshold reads it. */
  const grabY = useSharedValue(0);
  const sheetStart = useSharedValue(0);
  /**
   * 1 while a finger owns the scrubber.
   *
   * The only traffic between the two gestures on this card, and it goes one
   * way: the slider raises it on touch-down, the card's pull reads it and
   * stands down. Both ends carry the full story — `Slider`'s onBegin and
   * `pan`'s onTouchesMove.
   *
   * UP HERE with the other shared values, and not beside `grip` where it
   * reads more naturally, for the reason spelled out above `win`: a worklet
   * freezes what it can see when it is DEFINED, and `pan` is defined a few
   * hundred lines above the slider's props are assembled.
   */
  const scrubbing = useSharedValue(0);
  /**
   * MAY THIS CARD BECOME A BALL?
   *
   * Settings → Music → Floating player. Off, the bar is the lowest stop:
   * the pull-down has nowhere to go, the ball key is gone, and the card
   * cannot be put somewhere there is no longer anything to fetch it back
   * from. On by default — see ThemeContext's MUSIC_BUBBLE_KEY.
   *
   * A shared value because the gesture reads it on the UI thread, where a
   * React prop is not available.
   */
  const canBall = useSharedValue(true);
  useEffect(() => { canBall.value = bubbleEnabled; }, [bubbleEnabled, canBall]);
  // Measured. Seeded non-zero so the first frame computes a collapsed card
  // rather than a travel of nothing, which would flash it open on mount.
  const surfaceH = useSharedValue(640);
  /**
   * ── NOTHING IS DRAWN UNTIL IT HAS BEEN MEASURED ────────────────────────
   *
   * Mark, 2026-11-27: "on initial open of the widget it jumps to a strange
   * size before adjusting itself to its right dimensions".
   *
   * Every number this card's geometry is built from starts as an estimate —
   * `surfaceH` at 640 against a real 844, the strip at 257, each block at
   * its own guess. `travel` is `surfaceH - band`, so on the very first
   * frame it is two hundred points short and the card is drawn that much
   * too tall: a big slab of glass that snaps to a bar the instant the first
   * onLayout lands. The seeds were there to avoid a frame of a card with no
   * size at all, and they trade one flash for another.
   *
   * So it is simply not painted until the two measurements the geometry
   * actually hangs on have arrived. A shared value rather than state: this
   * must not cost a render, and it fades in over a tenth of a second so the
   * arrival is a soft one rather than a pop.
   */
  // In place there is nothing to hide while it measures: it starts unseen.
  const measured = useSharedValue(inPlace ? 1 : 0);
  const sawSurface = useRef(false);
  const sawStrip = useRef(false);
  const noteMeasured = useCallback(() => {
    if (!sawSurface.current || !sawStrip.current) return;
    if (measured.value === 1) return;
    measured.value = withTiming(1, { duration: 110 });
  }, [measured]);
  /**
   * The three blocks, each as the `y` and the `height` its own onLayout
   * reports. Both halves matter: the height is what centres the block on its
   * target, and the y is where it is sliding FROM — taking it from the
   * layout rather than adding up the heights above it is what keeps a
   * caption, or a title that wrapped, from silently shifting everything.
   *
   * Seeded at the real OPEN layout on a notched phone: 8 of top padding, a
   * 50pt header, a 36pt timeline and a 48pt key row, with STRIP_GAP between
   * each pair and once more under the transport, over ~67 of dock room. So
   * the first frame draws a bar of the right shape rather than one that
   * snaps into place when the first onLayout lands.
   */
  const stripH = useSharedValue(8 + 50 + 16 + 36 + 16 + 48 + 16 + 67);
  const headerY = useSharedValue(8);
  const headerH = useSharedValue(50);
  const sliderY = useSharedValue(8 + 50 + 16);
  const sliderH = useSharedValue(36);
  const keysY = useSharedValue(8 + 50 + 16 + 36 + 16);
  const keysH = useSharedValue(48);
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

  /**
   * ── THE Z-ORDER, AND NOTHING ELSE ANY MORE ───────────────────────────
   *
   * Mark, 2026-11-29: "why does on drag fullscreen the clipping at navbar
   * still exist at times but on click fullscreen the music widget does
   * not clip".
   *
   * Because of this flag, and the hop it takes to get here. It used to
   * carry the CLIP as well — the host's bottom — and React state cannot
   * be written from the UI thread, so the sequence was: the finger moves
   * the sheet, the reaction below notices, `runOnJS` queues a call, the
   * JS thread gets round to it, React renders, the commit lands. The
   * panel is rising through all of that, and the frames it rises through
   * are drawn against the old short host — which is the line across the
   * navbar.
   *
   * A TAP never showed it because `snap` runs on the JS thread and used
   * to claim the room in the same tick it started the spring, so the
   * state landed with the spring's first frame. Two paths to one morph,
   * one of them a frame or two behind: hence "at times", and hence the
   * drag being the one that showed it.
   *
   * The clip is read straight off `sheet` in `hostStyle` now, on the UI
   * thread, on the same frame as the movement it belongs to — whether
   * that frame comes from a finger or from a spring. There is no longer
   * a fast path and a slow one, because there is no path at all.
   *
   * What is left here is the Z-ORDER, which is a different question with
   * a different deadline: it decides whether a ⋯ sheet opened from the
   * list covers the strip, and nothing is on screen to argue with during
   * a morph. A frame late is invisible, so this stays ordinary state.
   */
  const [overlaying, setOverlaying] = useState(false);
  useAnimatedReaction(
    () => sheet.value > 0.001,
    (now, prev) => {
      /**
       * No `prev !== null` guard, and that is the whole bug.
       *
       * Reanimated runs a reaction once on mount with prev === null.
       * The card mounts ALREADY OPEN on the path that matters — tap the
       * ball, land on Music with the panel up — so that first run is the
       * only one that ever reports true, and the guard ate it. The flag
       * stayed false for the whole life of the panel.
       *
       * Which is why binding the clip to it did nothing, and why I
       * concluded the clip itself had to go. It did not.
       */
      if (now !== prev) runOnJS(setOverlaying)(now);
    },
    [],
  );
  // ABOVE the pan: its hitSlop is measured against the window, and a const
  // read from below its own declaration is a ReferenceError under this
  // transform rather than undefined.
  const win = useWindowDimensions();
  /**
   * The surface IS the window, and is told so rather than measured.
   *
   * It used to be the host's onLayout — but the host stops above the
   * navbar now, so measuring it would hand the geometry a screen that is
   * a navbar too short and park the card that far down. The window is
   * what every other number here is written against, and it is known
   * without waiting for a layout pass.
   */
  useEffect(() => {
    surfaceH.value = Math.max(1, win.height);
    sawSurface.current = true;
    noteMeasured();
  }, [win.height, surfaceH, noteMeasured]);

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

  /**
   * The same destination, arrived at with no journey.
   *
   * Everything `snap` does except the spring: the stop is committed, the
   * sheet is simply ASSIGNED, and the settle runs in the same tick. The
   * card is gone and the ball is there on the next frame, with nothing
   * to interpolate and nothing to compete with the navigator over.
   *
   * Assigning a shared value cancels any animation already running on
   * it, so a sink landing mid-morph is safe — it simply ends it.
   */
  /**
   * The bookkeeping for a sink the UI thread has already performed.
   * The sheet is where it needs to be; this is the React side catching
   * up, and it is why `jump` below does not have to be fast.
   */
  const settleSunk = useCallback(() => {
    commit(MINI);
    settle(MINI);
  }, [commit, settle]);

  const jump = useCallback((next) => {
    commit(next);
    sheet.value = next;
    settle(next);
  }, [commit, settle, sheet]);

  const snap = useCallback((next, velocity = 0) => {
    /**
     * ── NOTHING TO CLAIM HERE ANY MORE ──────────────────────────────────
     *
     * This used to lift the clip itself — `if (next > STRIP)
     * setOverlaying(true)` — so that a TAP had the room before its first
     * frame. It worked, and that was the trouble: it worked only for the
     * paths that come through here. A finger moves the sheet without
     * asking this function anything, so the drag kept the slow route and
     * clipped at the navbar while the tap did not.
     *
     * The clip is derived from the sheet now (see `hostStyle`), which
     * covers every way the card can move with one rule. A snap is back to
     * being only what it says: commit the stop, start the spring.
     */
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

  // In place: up when it is mounted, and gone the moment it is down. Not when
  // the spring has finished settling, a third of a second later: until then it
  // lies unseen over the bar and the dock, and takes their touches.
  const openedHere = useRef(false);
  useEffect(() => {
    if (!inPlace || openedHere.current) return;
    openedHere.current = true;
    snap(FULL);
  }, [inPlace, snap]);
  const gone = useCallback(() => { announce(false); }, [announce]);
  useAnimatedReaction(
    () => sheet.value > 0.01,
    (up, was) => { if (inPlace && was === true && !up) runOnJS(gone)(); },
    [inPlace, gone],
  );

  const pan = useMemo(() => Gesture.Pan()
    .withTestId('now-playing-drag')
    /**
     * ── THE AREA, CUT BACK TO WHAT YOU CAN SEE ─────────────────────────
     *
     * A NEGATIVE hitSlop shrinks a handler's region. The surface is the
     * full screen tall, but collapsed only its top BAR_HEIGHT is the bar —
     * everything below that is transparent, and the navbar is under it. So
     * the handler stops at the bar's foot and a tab press gets through.
     *
     * Open, there is nothing to cut: the card IS the screen and a drag
     * anywhere on it should close it, the dock included.
     *
     * Bounding the HANDLER rather than the view is what lets the gesture
     * stay on the surface, where it is an ancestor of the title, the
     * timeline and the keys — so a pull can start on any of them. Moving
     * the gesture down to the glass instead made the bar draggable only
     * from its empty gaps.
     */
    /**
     * ── THE DOCK BELONGS TO THE TABS ────────────────────────────────────
     *
     * Mark, 2026-11-28: "fix clicking the navbar tabs on the widget
     * because it only works when it is a bubble."
     *
     * This was a negative `hitSlop`, twice, in both directions — and the
     * reason neither held is that a slop is measured in the SURFACE’S
     * frame, which is the full window AND is translated down by `travel`
     * while the card is a bar. Reasoning about where that lands on the
     * glass is how I got it backwards the first time and still short the
     * second. The host’s `overflow: hidden` used to cover for it, and
     * removing that clip is what finally stopped the open panel being cut
     * off at the navbar — so it is not coming back.
     *
     * Say the rule where there is nothing to get wrong: a touch carries
     * its own ABSOLUTE position on the screen. If it lands in the dock’s
     * room and the card is only a bar, this gesture refuses it outright
     * and the tab underneath gets its press.
     *
     * Refusing means driving activation by hand, so the drag threshold
     * that `activeOffsetY` was giving us has to be spelled out too — it
     * is the same 8pt, measured from where the finger went down.
     */
    .manualActivation(true)
    .onTouchesDown((e, manager) => {
      const touch = e.allTouches[0];
      if (!touch) return;
      grabY.value = touch.absoluteY;
      // `sheet` at rest as a bar is 0; anything above that and the card
      // is open or opening, when a drag anywhere on it should work.
      const bar = sheet.value <= 0.001;
      if (bar && dockOwnsTouch(touch.absoluteY, win.height, bottomInset)) {
        // The tab gets its press - this gesture wants nothing to do with
        // a touch down there.
        manager.fail();
        /**
         * ── AND THE BAR GETS OUT OF THE WAY ─────────────────────────
         *
         * Mark, 2026-11-28: "turn the widget to ball on navbar touch but
         * make it seamless. I think that's the only way it could work."
         *
         * He is right, and it is the better behaviour besides. A full-width
         * bar sitting on the dock is always going to be arguing with it over
         * touches near the seam; a ball is not, because it is somewhere else
         * by the time your finger lands.
         *
         * Seamless because it is the SAME morph as the pull-down - snapping
         * the sheet to MINI, which the ball already follows frame for frame.
         * Nothing new animates, and nothing crossfades.
         *
         * No haptic: the tab you just pressed gives you its own, and a
         * second one on the same touch reads as a misfire.
         */
        if (canBall.value) {
          // …and it lands where you pressed. Mark, 2026-11-28: "also let
          // it go to where the user clicked on for the navbar." Told
          // BEFORE the snap, so the ball has its spot for the first frame
          // of the morph rather than sliding to it afterwards.
          if (onDockTouch) runOnJS(onDockTouch)(touch.absoluteX);
          runOnJS(snap)(MINI);
        }
      }
    })
    .onTouchesMove((e, manager) => {
      const touch = e.allTouches[0];
      if (!touch) return;
      /**
       * ── THE SCRUBBER OUTRANKS THE PULL ──────────────────────────────
       *
       * Mark, 2026-12-16: "fix why I can't drag move forward and backward
       * in a track."
       *
       * This handler is an ancestor of the timeline — on purpose, so a
       * pull can start anywhere on the glass — and it takes the touch at 8
       * points of vertical travel. A finger dragging a 3pt rule sideways
       * does not hold a straight line to 8 points, so the card kept
       * stealing the scrub part-way through: the slider was cancelled, its
       * onFinalize committed a fraction barely off where the finger went
       * down, and the card slid instead of the music.
       *
       * FAIL, not "skip the activate": the gesture is manually activated,
       * so merely declining once would leave it free to take the touch on
       * the next move event. Failing ends its interest in this touch for
       * good, and the scrubber keeps it to the end.
       *
       * Nothing is lost. The timeline was never a place you could start a
       * pull from anyway — touching it SEEKS, from the first frame (see
       * `Slider`'s onBegin), so a pull that began there had already moved
       * the music before it moved the card.
       */
      if (scrubbing.value) {
        manager.fail();
        return;
      }
      if (Math.abs(touch.absoluteY - grabY.value) > 8) manager.activate();
    })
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
      const travel = Math.max(1, travelOf(surfaceH.value, stripH.value, footerH.value));
      const tuck = canBall.value ? tuckOf(bandOf(stripH.value, footerH.value)) : 0;
      const from = positionOf(sheetStart.value, travel, tuck);
      const to = Math.min(travel + tuck, Math.max(0, from + e.translationY));
      sheet.value = sheetAt(to, travel, tuck);
    })
    .onEnd((e) => {
      const travel = Math.max(1, travelOf(surfaceH.value, stripH.value, footerH.value));
      const tuck = canBall.value ? tuckOf(bandOf(stripH.value, footerH.value)) : 0;
      const here = positionOf(sheet.value, travel, tuck);
      // With the floating player off there is no ball to become, so the
      // bar is the lowest stop. Letting the card tuck anyway would hide it
      // with nothing left on screen to bring it back.
      const next = stepLimited(
        sheetStart.value,
        stopFor(here, e.velocityY, travel, tuck),
        canBall.value ? MINI : STRIP,
      );
      // The fling's speed in the units of the half it is heading into, so the
      // spring takes over at the speed the finger was already going.
      const span = Math.max(1, next < STRIP || sheet.value < STRIP ? tuck : travel);
      const velocity = -e.velocityY / span;
      sheet.value = withSpring(next, { ...SPRING, velocity }, (finished) => {
        'worklet';
        if (finished) runOnJS(settle)(next);
      });
      runOnJS(commit)(next);
    // `settled` and the window are in here because the hitSlop above is
    // read when the gesture is BUILT, not per touch — so the handler has to
    // be rebuilt when the card changes ends or the screen changes shape.
    /**
     * NO `overlaying` HERE.
     *
     * It used to gate the hitSlop, so the gesture had to be rebuilt when
     * it changed. The slop is gone — the dock rule reads `sheet.value`
     * and the touch’s own absolute position, both on the UI thread — so
     * listing it only meant throwing away and reconstructing the whole
     * Pan at the exact moment a morph starts and again when it ends.
     * Those are the two frames least able to afford it, and rebuilding
     * a handler mid-gesture is a good way to drop one.
     */
    }), [sheet, sheetStart, surfaceH, stripH, footerH, settle, commit, win.height, bottomInset,
      scrubbing]);

  // ── the transforms ─────────────────────────────────────────────────────
  //
  // Every one of these is a transform. Not one of them changes a layout box:
  // the measured heights ARE the travel, and a height that moved mid-spring
  // would move the ground the spring is standing on.

  /**
   * The surface slides down out of the way, leaving its top edge at the band.
   *
   * ── AND BELOW THE BAR IT FADES RATHER THAN SLIDING ─────────────────────
   *
   * Mark, 2026-11-26: "on pull down let it turn into a ball by morphing into
   * one". It used to slide the whole card further down while a ball faded in
   * somewhere else — two objects moving, which is exactly what a morph is
   * not. The ball is the one thing moving now (it starts as this card's own
   * rectangle and becomes a ball, see the FloatingBubble below), so the card
   * holds still and dissolves under it.
   *
   * The tuck DISTANCE is untouched: it is still the range the finger drags
   * through, and `positionOf`/`sheetAt` still map the gesture against it.
   * Only what the card does about it has changed.
   */
  const surfaceStyle = useAnimatedStyle(() => {
    const travel = travelOf(surfaceH.value, stripH.value, footerH.value);
    return {
      opacity: (1 - tuckedOf(sheet.value)) * (inPlace ? Math.min(1, held(sheet.value) / SEEN_BY) : 1),
      transform: [{ translateY: travel * (1 - held(sheet.value)) }],
    };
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
    /**
     * THE SHAPE FOLLOWS THE WHOLE MOVEMENT, eased at both ends.
     *
     * Mark, 2026-11-27: "on close from full size to widget in music tab it
     * doesn't morph cleanly."
     *
     * It was `min(1, open / 0.33)` — the entire change of shape crammed
     * into the first third of the travel. Opening that reads as eager,
     * which is what it was for. CLOSING it reads as broken: the card slides
     * two thirds of the way down at full width and then pinches into the
     * bar's inset all at once, right at the end, which is a snap and not a
     * morph.
     *
     * A smoothstep over the whole range instead. The inset, the corner and
     * the slide are now one movement with no step in it anywhere, and
     * because it is eased rather than linear the card still leaves the bar
     * behind early on the way up.
     */
    const grown = open * open * (3 - 2 * open);
    const travel = travelOf(surfaceH.value, stripH.value, footerH.value);
    const inset = BAR_INSET * (1 - grown);
    return {
      left: inset,
      right: inset,
      // Measured from the surface's own foot, which sits `travel` below the
      // screen when collapsed — so this is the gap that clears the dock.
      /**
       * Measured from the surface's own foot, which sits `travel` below
       * the screen when collapsed — so this is the gap that clears the
       * dock. At full open it is zero: Mark, 2026-11-27, "make the full
       * screen music overlay go over the navbar and fill the screen
       * fully". The tabs stay reachable from the BAR, which is where you
       * need them; a panel you opened on purpose is allowed the screen.
       */
      bottom: (travel + Math.max(0, footerH.value - BAR_FOOT)) * (1 - grown),
      borderTopLeftRadius: BAR_RADIUS - (BAR_RADIUS - CARD_RADIUS) * grown,
      borderTopRightRadius: BAR_RADIUS - (BAR_RADIUS - CARD_RADIUS) * grown,
      borderBottomLeftRadius: BAR_RADIUS * (1 - grown),
      borderBottomRightRadius: BAR_RADIUS * (1 - grown),
    };
  });
  /**
   * …and the MATERIAL inside the glass stays still on the screen while
   * the glass moves over it.
   *
   * The glass sits at (inset, travel·(1−open)) in screen coordinates, so
   * this is exactly the negative of that. The layer is window-sized and
   * only ever translated — never resized — which is the whole point:
   * see the note at its render.
   */
  const materialStyle = useAnimatedStyle(() => {
    const open = held(sheet.value);
    const grown = open * open * (3 - 2 * open);
    const travel = travelOf(surfaceH.value, stripH.value, footerH.value);
    return {
      transform: [
        { translateX: -BAR_INSET * (1 - grown) },
        { translateY: -travel * (1 - open) },
      ],
    };
  });

  // …and the content stays exactly where it is while that happens. The clip
  // edge moves over the controls; the controls do not move with it.
  const contentStyle = useAnimatedStyle(() => {
    const travel = travelOf(surfaceH.value, stripH.value, footerH.value);
    return { transform: [{ translateY: -travel * (1 - held(sheet.value)) }] };
  });

  /**
   * ── EVERY BLOCK SLIDES TO ITS OWN MARK ─────────────────────────────────
   *
   * The order down the card is TITLE, TIMELINE, KEYS — the Now Playing
   * widget's, which is the layout Mark sent — and each one is translated to
   * a position measured from the bar's top edge rather than by a share of
   * one pooled squeeze. That is what puts the track on the centre line
   * exactly, instead of wherever the arithmetic came out.
   *
   * `held(sheet)` runs 0→1 as the card opens, so each drop is simply undone
   * on the way up and the blocks ride back to their expanded positions.
   */
  const headerStyle = useAnimatedStyle(() => {
    const drop = dropTo(
      headerY.value, headerTopOf(headerH.value), stripH.value, footerH.value,
    );
    return { transform: [{ translateY: drop * (1 - held(sheet.value)) }] };
  });
  const sliderStyle = useAnimatedStyle(() => {
    const drop = dropTo(
      sliderY.value, trackTopOf(sliderH.value), stripH.value, footerH.value,
    );
    return {
      // Gone once the card is tucked away. The peek is only as tall as the
      // name plus the dock's own clearance, so the timeline and the keys are
      // inside it whether they are wanted or not; fading them is what makes
      // the sliver read as "put away" rather than as a bar with the dock
      // sitting on top of its scrubber.
      opacity: 1 - tuckedOf(sheet.value),
      transform: [{ translateY: drop * (1 - held(sheet.value)) }],
    };
  });
  const keysStyle = useAnimatedStyle(() => {
    const drop = dropTo(
      keysY.value, keysTopOf(keysH.value), stripH.value, footerH.value,
    );
    return {
      opacity: 1 - tuckedOf(sheet.value),
      transform: [{ translateY: drop * (1 - held(sheet.value)) }],
    };
  });
  /**
   * The ball key: only on the BAR.
   *
   * Gone as the card opens — there is nothing to turn into a ball on a
   * full-screen panel — and gone again as it becomes one, since a button
   * riding the morph it started is a button in the way.
   */
  const ballKeyStyle = useAnimatedStyle(() => ({
    opacity: canBall.value ? (1 - held(sheet.value)) * (1 - tuckedOf(sheet.value)) : 0,
  }));

  /**
   * The ⋯ key: only on the OPEN CARD, and the exact mirror of the ball key
   * above — one of them belongs to each state.
   *
   * Mark, 2026-12-04: "for music in mobile in full screen have a three dot
   * button for options for the active track". On the BAR there is no room
   * for it (the band is a name and three transport keys across a strip, and
   * a fourth target beside them is how you mean to press pause and open a
   * menu), and the library row for the same track already has its own ⋯.
   *
   * ABSOLUTE, so it costs no height. Every difference between the card's two
   * states has to be a transform or an opacity — the measured heights are
   * the distance the spring animates against, and a key that added a point
   * to the header would change the travel underneath the spring.
   */
  const optionsKeyStyle = useAnimatedStyle(() => ({ opacity: held(sheet.value) }));

  /**
   * The caption is the one thing with no mark of its own.
   *
   * The bar is spoken for — a header in the top half, the track on the
   * centre line, the transport in the bottom — so a transcript line has
   * nowhere to be on it, and riding to the band's top edge would put it
   * through the grab handle. It follows the header down and fades out as
   * the card closes, which leaves it exactly where it is useful: on the
   * open card, under the album, where the words are big enough to follow.
   */
  const captionStyle = useAnimatedStyle(() => {
    const open = held(sheet.value);
    const drop = dropTo(
      headerY.value, headerTopOf(headerH.value), stripH.value, footerH.value,
    );
    return { opacity: open, transform: [{ translateY: drop * (1 - open) }] };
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
  /**
   * The whole card, held back until it has been measured. On the HOST
   * rather than on the surface so it stays a separate concern from the
   * tuck fade — one of them is "this is turning into a ball", the other is
   * "this does not know its own size yet", and reading one number for both
   * is how they end up fighting.
   */
  /**
   * ── AND THE CLIP, ON THE SAME FRAME AS THE MOVEMENT ──────────────────
   *
   * Collapsed, the host ends above the navbar: with `overflow: hidden` a
   * touch down there is never hit-tested into these children at all, so
   * the tab gets its press from the system and there is no handler to
   * negotiate with. That is the one version of the dock fix that has
   * held, and it is not going anywhere.
   *
   * It only has to let go for the morph — and it has to let go on the
   * FRAME the card leaves the bar, not a render later. That is why it is
   * here rather than in the state above: this worklet is evaluated with
   * the sheet it is reading, so the room is claimed by whatever is
   * driving the card, be that a finger mid-drag or a spring. A drag now
   * crosses the navbar exactly the way a tap does.
   *
   * `bottom` is a layout prop, which this card avoids on principle — and
   * affordable for the same reason the glass's inset is: the value only
   * ever changes when the sheet crosses the bar, which is twice in a
   * morph, and Reanimated applies nothing it has not seen change. It is
   * cheaper than the state it replaces, which cost a render of the whole
   * card at exactly that moment.
   */
  const hostStyle = useAnimatedStyle(() => ({
    opacity: measured.value,
    bottom: sheet.value > 0.001 ? 0 : Math.max(0, bottomInset),
  }), [bottomInset]);
  const scrimStyle = useAnimatedStyle(() => ({ opacity: 0.45 * held(sheet.value) }));

  // Handed to the slider so its thumb grows out of the line with the card.
  const grip = sheet;

  // The band, in React, for the vault's list reserve. Thresholded to whole
  // points: a write per sub-pixel wobble would re-render the whole vault.
  const [band, setBand] = useState(0);
  const footer = footerFor(bottomInset);

  const remeasure = useCallback(() => {
    const next = Math.round(bandOf(stripH.value, footerH.value));
    setBand((prev) => (Math.abs(prev - next) >= 1 ? next : prev));
  }, [stripH, footerH]);

  // The band is the glass PLUS the dock's room, so it moves with the footer
  // and not only with a layout — a rotation changes the safe area without
  // necessarily re-laying the strip out. Remeasuring here is what keeps the
  // vault's bottom reserve honest when that happens.
  useEffect(() => { footerH.value = footer; remeasure(); }, [footer, footerH, remeasure]);
  // What the card actually occupies where it is parked — the band, or the
  // sliver it leaves when tucked away. This is the point of the third stop:
  // the list gets the room back.
  useEffect(() => {
    // NOTHING at the bubble stop. The card is entirely off the screen there
    // and the chat head floats over the list rather than reserving a place
    // in it — so the library gets every point back, which is the whole
    // reason to put the bar away.
    onBandHeight?.(resting === MINI ? 0 : band);
  }, [band, resting, footer, onBandHeight]);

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

  /**
   * ── THE CHAT HEAD ──────────────────────────────────────────────────────
   *
   * Only at the bubble stop, and `resting` rather than the shared value
   * because this is a React mount: it appears once the card has actually
   * settled away, and goes the moment the card is on its way back. The
   * bubble does its own fade, so the handover is a cross-dissolve rather
   * than one thing popping in where another popped out.
   *
   * The walls come from the same helper both bubbles use, so the music one
   * and the focus one cannot disagree about where the navbar is.
   */
  const { bounds: bubbleBounds, dock: bubbleDock } = useMemo(() => boundsFor({
    width: win.width,
    height: win.height,
    topInset,
    // The card is handed `dockOccupied` as its bottomInset (MusicVault
    // passes exactly that), which is what `dockRoom` wants.
    dockRoom: Math.max(bottomInset, 0),
    size: BUBBLE_SIZE,
    margin: BUBBLE_MARGIN,
  }), [win.width, win.height, topInset, bottomInset]);

  /**
   * The rectangle the ball grows out of: this card's own glass, in screen
   * points. The glass's foot sits `footer - BAR_FOOT` above the bottom of
   * the screen and it is BAR_HEIGHT tall — the same two numbers `glassStyle`
   * uses, so the ball starts exactly where the bar is rather than near it.
   */
  const barRect = useMemo(() => ({
    x: BAR_INSET,
    y: win.height - (footer - BAR_FOOT) - BAR_HEIGHT,
    width: Math.max(0, win.width - BAR_INSET * 2),
    height: BAR_HEIGHT,
    radius: BAR_RADIUS,
  }), [win.width, win.height, footer]);

  /**
   * ── THE BALL IS NOT DRAWN HERE ANY MORE ────────────────────────────────
   *
   * Mark, 2026-11-27: "make the morphed music ball appear globally across
   * the app no matter the navbar tab".
   *
   * It used to be a child of this card, which meant it only existed while
   * the music library was on screen — and could never paint over the dock,
   * because nothing inside a screen can. It lives at the app's root now
   * (components/MusicBall). What is left here is the card's half of the
   * conversation: the shape the ball grows out of, how far through the
   * morph the finger is, and whether we are balled at all.
   */
  const ball = useMusicBall();

  /**
   * 0 → 1 as the bar becomes a ball, driven 1:1 by the finger. The SHARED
   * value from the context when there is one, so the root-level ball reads
   * the very same object this writes — a copy would be a frame behind, and
   * a frame behind on a morph is a seam.
   */
  /**
   * A tab switch, heard on the UI thread.
   *
   * The React path below still runs and still reconciles — but it gets
   * there after the navigator has finished with the JS thread, which on
   * a tab change is several frames. This is the same destination,
   * reached without asking anybody to render first.
   */
  const localTick = useSharedValue(0);
  const sinkTick = ball?.sinkTick || localTick;
  useAnimatedReaction(
    () => sinkTick.value,
    (now, prev) => {
      /**
       * `prev === null` IS the right guard here, unlike the overlaying
       * reaction above — that one reports a STATE and has to report the
       * state it mounted in; this one reports an EVENT, and the first
       * run is just the baseline. Sinking on mount would ball the player
       * every time the card appeared.
       */
      if (prev === null || now === prev) return;
      sheet.value = MINI;
      runOnJS(settleSunk)();
    },
    [sinkTick],
  );

  const localMorph = useSharedValue(0);
  const morph = ball?.morph || localMorph;
  useAnimatedReaction(
    () => tuckedOf(sheet.value),
    (now) => { morph.value = now; },
    [morph],
  );

  // Where the ball grows FROM, republished only when the numbers move.
  const publishBarRect = ball?.publishBarRect;
  useEffect(() => {
    if (inPlace) return undefined;
    publishBarRect?.(barRect);
    return () => publishBarRect?.(null);
  }, [publishBarRect, barRect, inPlace]);

  /**
   * THE TWO HALVES AGREE ON ONE BOOLEAN.
   *
   * This card writes it when its own sheet settles; the ball writes it back
   * to false when it is tapped — possibly from another tab, with this card
   * not even mounted. The effect below is this side listening: if the world
   * says we are not a ball and the card is still parked at that stop, come
   * back to the bar.
   *
   * It converges rather than looping because both sides only ever write a
   * value that differs from the one they just read, and React drops a
   * `setState` to the value it already holds.
   */
  const balled = ball?.balled ?? false;
  /**
   * Which sink we have already acted on.
   *
   * A ref and not state: it only ever decides HOW the next transition
   * runs, and a render of its own would be a render in the middle of the
   * one frame this is trying to keep clear.
   */
  const sunk = ball?.sunk ?? 0;
  const sunkSeen = useRef(sunk);
  const setBalled = ball?.setBalled;
  useEffect(() => { setBalled?.(resting === MINI); }, [resting, setBalled]);
  /**
   * TURNING THE SETTING OFF WHILE ALREADY A BALL.
   *
   * The ball unmounts the moment the switch flips, so without this the card
   * would stay parked at a stop nothing can reach any more — the bar gone,
   * the ball gone, and no way to get the player back short of restarting
   * the track. Come home instead.
   */
  useEffect(() => {
    if (!bubbleEnabled && restingRef.current === MINI) snap(STRIP);
  }, [bubbleEnabled, snap]);
  useEffect(() => {
    if (!setBalled) return;
    if (!balled && restingRef.current === MINI) snap(STRIP);
    // A SINK is a tab switch: no morph, because the thing you are looking
    // at is the page, and the spring would be competing with the
    // navigator for those frames. See `sink` in MusicBallContext.
    if (balled && restingRef.current !== MINI) {
      if (sunk !== sunkSeen.current) jump(MINI); else snap(MINI);
    }
    sunkSeen.current = sunk;
  }, [balled, setBalled, snap, jump, sunk]);

  /**
   * MOUNTED FOR THE WHOLE OF THE MORPH, not just at the end — and only when
   * there is no root-level ball to do it instead.
   *
   * A ball that only appears once the card has settled away cannot be the
   * thing the card turned into. React state, because mounting is a render —
   * but only two of them per gesture, at the crossings.
   */
  const [morphing, setMorphing] = useState(false);
  useAnimatedReaction(
    () => sheet.value < -0.0001,
    (now, prev) => {
      // Same shape as the overlaying reaction above, and the same
      // reasoning: Reanimated’s first run has prev === null, and a card
      // that mounts ALREADY at the ball would have had that one run
      // swallowed and never reported again. It has not bitten here yet
      // because the ball is reached by morphing rather than by mounting
      // — but it is the identical trap, and it should not be left set.
      if (now !== prev) runOnJS(setMorphing)(now);
    },
    [],
  );
  /**
   * …and the ROOT-LEVEL ball needs to hear it too, or it mounts after the
   * gesture is over and the whole thing reads as a fade. `balled` only
   * turns true once the card has settled; this is the first point of the
   * pull. See MusicBallContext.
   */
  const announceMorph = ball?.setMorphing;
  useEffect(() => {
    announceMorph?.(morphing);
    return () => announceMorph?.(false);
  }, [morphing, announceMorph]);

  // Tapping it is "come back" — the card springs from the bubble stop to the
  // bar, which is the move Mark asked for. The ball morphs back as it goes.
  const recall = useCallback(() => { snap(STRIP); }, [snap]);
  // …and the button on the bar that puts it there in the first place.
  // Mark, 2026-11-26: "on collapse mode have a ball icon to turn it to a
  // ball" — a gesture nobody has been told about is half a feature.
  const toBall = useCallback(() => { tapHaptic(); snap(MINI); }, [snap]);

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

  /**
   * A MODE key — shuffle and repeat.
   *
   * Not `key` below: these two are never disabled (there is always an answer
   * to "shuffle?"), and what they have instead is a LIT state, which is the
   * only thing on the card that says which mode the queue is in. Lit is the
   * track's own tint, the way every other "this is on" in the player reads;
   * off is the quiet ink, so an untouched pair sits back behind the three
   * keys that drive playback.
   *
   * `accessibilityState.selected` as well as the label, because a glyph that
   * is merely a different colour is nothing at all to a screen reader.
   */
  /**
   * …and they only take a touch once the card has SETTLED open — the same gate
   * the ⋯ key uses. While it is a strip the whole transport row is the
   * open/close tap, and an invisible button at each end of it is how you mean
   * to open the player and turn shuffle on instead.
   */
  const modeKeyTouch = resting === FULL ? 'box-none' : 'none';

  const modeKey = (name, lit, onPress, label, testKey) => (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected: !!lit }}
      hitSlop={{ top: 14, bottom: 14, left: 14, right: 14 }}
      onPress={() => { tapHaptic(); onPress?.(); }}
      style={({ pressed }) => [{ opacity: pressed ? 0.6 : 1 }]}
      testID={`now-playing-${testKey}`}
    >
      <Icon name={name} size={MODE_GLYPH} color={lit ? tint : INK.quiet} />
    </Pressable>
  );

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
    <Reanimated.View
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
      style={[
        StyleSheet.absoluteFill,
        styles.host,
        /**
         * SHORT WHILE IT IS A BAR, the whole screen once it is a panel —
         * and the change of ends is in `hostStyle` below, on the UI
         * thread, because a clip that arrives a render after the movement
         * it belongs to IS the line across the navbar. See there.
         *
         * Free to change at all only because `surfaceH` is the WINDOW
         * rather than this view's measured height: the card's geometry
         * does not move when this does, which is what used to make it
         * jump about on first paint.
         */
        overlaying ? styles.over : styles.under,
        hostStyle,
      ]}
      pointerEvents="box-none"
      testID={testID}

    >
      {/* The glass runs behind the clock now, and it is dark in both app
          modes — so the hood's own ink has to follow it up. Declarative:
          mounting this overrides App.js's, and unmounting restores it. */}
      {settled ? <StatusBar style="light" /> : null}

      {/* Only catchable once the card has actually settled open — collapsed,
          the whole page above the band belongs to the vault. */}
      <Reanimated.View
        style={[
          StyleSheet.absoluteFill,
          styles.scrim,
          // It dims the whole screen, including the dock. Collapsed it is
          // fully transparent AND pointerEvents none, so there is nothing
          // there to intercept a tab tap.
          scrimStyle,
        ]}
        pointerEvents={settled ? 'auto' : 'none'}
      >
        <Pressable
          style={StyleSheet.absoluteFill}
          accessibilityLabel="Close now playing"
          testID="now-playing-scrim"
          onPress={collapse}
        />
      </Reanimated.View>

      {/* ── THE DRAG IS ON THE SURFACE, BOUNDED ─────────────────────────
          The surface is a FULL-HEIGHT box translated down, so collapsed it
          spans the whole bottom of the screen — the navbar included. Inside
          a screen that was harmless, because the dock is a later sibling of
          the screen and later siblings win hit-testing; at the app's root
          the card is drawn AFTER the dock, so the same box swallowed every
          tab press.

          The first fix moved the gesture onto the GLASS, and that was
          wrong: the glass is a SIBLING of the controls, not an ancestor of
          them, so a touch landing on the title, the timeline or the keys —
          which is most of the bar — never reached it at all. Only the bare
          gaps could be dragged, which is exactly "not as responsive on pull
          down".

          So it is back on the surface, where it is an ancestor of
          everything and a drag can start anywhere on the card, and the
          AREA is bounded instead: see `pan`'s hitSlop. */}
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
            { top: 0, height: win.height },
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
            // Painted only. The drag is on the SURFACE, which is an
            // ancestor of the controls as well as of this — see the note
            // there for what happened when it was moved here.
            pointerEvents="none"
            testID="now-playing-glass"
            style={[styles.glass, { borderColor: INK.edge }, glassStyle]}
          >
          {/* ── THE MATERIAL NEVER CHANGES SIZE ──────────────────────
              Mark, 2026-11-28: the morph is not 60fps.

              The glass around this animates its EDGES — left, right,
              bottom, radius — and that is a native layout pass every
              frame. Everything inside it paid for that pass: a
              BlurView re-computing its blur because its bounds moved,
              a gradient re-rasterising, and the grain firing an
              onLayout and a setState, which is a React render of this
              whole card on the JS thread in the middle of a gesture.

              So the material is a FIXED window-sized layer that only
              ever moves, by a transform, to stay where it is on screen
              while the glass clips it. Nothing in it resizes, so
              nothing in it re-renders: the blur is computed once and
              the morph becomes a reveal rather than a stretch.

              `overflow: hidden` on the glass is what makes this a clip
              and not a layer hanging out of the card. */}
          <Reanimated.View
            pointerEvents="none"
            style={[
              styles.material,
              { width: win.width, height: win.height },
              materialStyle,
            ]}
          >
            {withPlayhead(({ position, duration }) => (
              <PlayerGlass
                blur
                theme={theme}
                trackKey={title}
                wash={washStep(position, duration)}
                grain={grain}
                width={win.width}
                height={win.height}
              />
            ))}
          </Reanimated.View>
          </Reanimated.View>

          {/* BOX-NONE for the same reason the surface is: this is an
              absolute fill of a full-height box, so taking touches itself
              would put a dead layer over the navbar. Its CHILDREN — the
              transport, the scrubber, the title — still take their own. */}
          <Reanimated.View
            pointerEvents="box-none"
            style={[StyleSheet.absoluteFill, styles.content, contentStyle]}
          >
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
              style={[styles.strip, { paddingBottom: footer + STRIP_GAP }]}
              testID="now-playing-strip"
              onLayout={(e) => {
                stripH.value = e.nativeEvent.layout.height;
                remeasure();
                sawStrip.current = true;
                noteMeasured();
              }}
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
                style={headerStyle}
                onLayout={(e) => {
                  const { y, height } = e.nativeEvent.layout;
                  headerY.value = y;
                  headerH.value = height;
                  remeasure();
                }}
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
                  {/* THE HEADER LINE: the song, and the artist after a bar
                      when the filename gives one up — "Metric_-_Help_I_m_
                      Alive" — because nothing in this vault stores one.
                      utils/trackTitle is careful about when a dash is a
                      separator and when it is a hyphen.

                      NO FALLBACK ARTIST. It used to be handed `subtitle`,
                      which put the source on the end of the title — and the
                      line below is the subtitle, so every track with no
                      artist in its name read "Geronimo_s_Cadillac | Audio"
                      over "Audio". The second line is where that belongs.

                      It does not WRAP. A two-line filename pushed the whole
                      band taller for one track and shorter for the next, and
                      the card's parking place moved with it. A name too long
                      for the line slides across every few seconds instead —
                      and most names fit, in which case nothing animates at
                      all (components/MarqueeText). */}
                  <Reanimated.View style={[styles.titleLine, arriveStyle]}>
                  {/* No width of its own: it fills the third above it. Giving
                      it `titleLine` too made the window a third of a third. */}
                  <MarqueeText
                    active={isPlaying && !preparing}
                    testID="now-playing-title"
                  >
                    <Text style={[styles.title, { color: INK.title }]}>
                      {titleLine(title)}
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

                {/* ⋯ — everything you can do to the track that is playing.
                    A sibling of the title block and absolutely placed on its
                    right, so it adds no height to the measured header (see
                    optionsKeyStyle). It only takes touches once the card has
                    SETTLED open: while it is a bar this whole row is the
                    open/close tap, and an invisible button in the middle of
                    it would eat a third of that target. */}
                {onOptions ? (
                  <Reanimated.View
                    style={[styles.optionsKey, optionsKeyStyle]}
                    pointerEvents={resting === FULL ? 'box-none' : 'none'}
                  >
                    <Pressable
                      accessibilityRole="button"
                      // NOT "Options for <title>" — that is word for word what the
                      // library row's own ⋯ announces, and both are on screen
                      // at once with the player open over the list.
                      accessibilityLabel={`Options for the playing track, ${title}`}
                      testID="now-playing-options"
                      hitSlop={12}
                      onPress={() => { tapHaptic(); onOptions(); }}
                      style={({ pressed }) => [styles.optionsHit, { opacity: pressed ? 0.6 : 1 }]}
                    >
                      <Icon name="dots-horizontal" size={22} color={INK.quiet} />
                    </Pressable>
                  </Reanimated.View>
                ) : null}
              </Reanimated.View>


              {/* THE TIMELINE SITS ABOVE THE TRANSPORT — the Now Playing
                  widget's order, which is the layout Mark sent. It reads as
                  the line of the song with the keys that drive it underneath,
                  and it puts the two times at the top of the bar where the
                  eye already is rather than at the very bottom edge, hard
                  against the dock. */}
              <Reanimated.View
                style={sliderStyle}
                onLayout={(e) => {
                  const { y, height } = e.nativeEvent.layout;
                  sliderY.value = y;
                  sliderH.value = height;
                  remeasure();
                }}
              >
                {withPlayhead(({ position, duration }) => (
                  <Slider
                    position={position}
                    duration={duration}
                    onSeek={onSeek}
                    colors={c}
                    tint={tint}
                    grip={grip}
                    scrubbing={scrubbing}
                    // The line is the screen wide open and the glass wide on
                    // the bar; this is what the difference between the two is
                    // measured against.
                    screenW={win.width}
                    // Nothing to scrub through until the player knows how long
                    // it is.
                    disabled={!(duration > 0)}
                  />
                ))}
              </Reanimated.View>

              <Reanimated.View
                style={[styles.keys, keysStyle]}
                onLayout={(e) => {
                  const { y, height } = e.nativeEvent.layout;
                  keysY.value = y;
                  keysH.value = height;
                  remeasure();
                }}
              >
                {/* ── SHUFFLE AND REPEAT ─────────────────────────────────
                    Mark, 2026-12-28: "an option for replay all or replay one
                    and shuffle." The outer pair of a five-key transport, in
                    the order every music app puts them in and the web's own
                    now-playing panel already uses: shuffle, prev, play, next,
                    repeat.

                    ABSOLUTE inside the keys row, for the reason the ⋯ and the
                    ball key are: this row's measured height is the distance
                    the open/close spring animates against, and a key in the
                    flow would change the travel. It also keeps the three keys
                    exactly where they were — centred, 36 apart — so the BAR
                    is untouched, which matters because the bar's transport is
                    this same row compacted.

                    Only on the OPEN card. As a strip the whole row is the
                    open/close tap, and two more targets inside it is how you
                    mean to press play and turn shuffle on instead. */}
                {onToggleShuffle ? (
                  <Reanimated.View style={[styles.modeKeyLeft, optionsKeyStyle]} pointerEvents={modeKeyTouch}>
                    {modeKey(
                      'shuffle-variant',
                      shuffle,
                      onToggleShuffle,
                      shuffle ? 'Shuffle on' : 'Shuffle off',
                      'shuffle',
                    )}
                  </Reanimated.View>
                ) : null}
                {key('rewind', SIDE_GLYPH, canPrev, () => stepTo(-1, onPrev), 'Previous track')}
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
                {key('fast-forward', SIDE_GLYPH, canNext, () => stepTo(1, onNext), 'Next track')}
                {onCycleRepeat ? (
                  <Reanimated.View style={[styles.modeKeyRight, optionsKeyStyle]} pointerEvents={modeKeyTouch}>
                    {modeKey(
                      // ONE glyph with a 1 in it, which is the whole of how
                      // "this track again" is told from "the queue again" —
                      // the lit state alone cannot say which of the two it is.
                      repeat === 'one' ? 'repeat-once' : 'repeat',
                      repeat === 'all' || repeat === 'one',
                      onCycleRepeat,
                      repeat === 'one' ? 'Repeat this track' : repeat === 'all' ? 'Repeat all' : 'Repeat off',
                      'repeat',
                    )}
                  </Reanimated.View>
                ) : null}
              </Reanimated.View>

              {/* ── THE BALL KEY ───────────────────────────────────────
                  Mark, 2026-11-26: "on collapse mode have a ball icon to
                  turn it to a ball". Pulling the bar down does the same
                  thing, but a gesture nobody has been told about is half a
                  feature — this is the half you can see.

                  ABSOLUTE, so it cannot touch the header's measured height:
                  that height is what `headerTopOf` centres on, and a button
                  in the flow would move the title off its mark. Inset by
                  BAR_INSET plus a breath, because the strip is the full
                  surface and the glass is inset inside it. */}
              <Reanimated.View
                style={[styles.ballKey, ballKeyStyle]}
                pointerEvents={bubbleEnabled ? 'auto' : 'none'}
              >
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={closesTo === 'bar' ? 'Move the player to the top of the screen' : 'Shrink the player to a ball'}
                  hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
                  onPress={toBall}
                  style={({ pressed }) => [{ opacity: pressed ? 0.5 : 1 }]}
                  testID="now-playing-to-ball"
                >
                  <Icon name={closesTo === 'bar' ? 'dock-top' : 'circle-outline'} size={19} color={INK.quiet} />
                </Pressable>
              </Reanimated.View>
            </View>
          </Reanimated.View>
        </Reanimated.View>
      </GestureDetector>

      {/* ── THE CHAT HEAD ────────────────────────────────────────────────
          OUTSIDE the card's gesture detector and after it in the tree, so
          it floats over the whole screen and takes its own touches. The
          host it sits in is already an absolute fill with `box-none`, so
          the bubble can be anywhere without anything else being covered. */}
      {/* Only when there is no root-level ball to do it instead. With the
          provider mounted — which is the whole app — this stays null and
          components/MusicBall draws the ball over every tab. Kept so the
          card still works, and still tests, on its own. */}
      {!ball && (morphing || resting === MINI) ? (
        <FloatingBubble
          visible
          size={BUBBLE_SIZE}
          bounds={bubbleBounds}
          obstacle={bubbleDock}
          morph={morph}
          from={barRect}
          onPress={recall}
          style={styles.ball}
          testID="now-playing-bubble"
        >
          {/* THE SAME GRADIENT. Mark, 2026-11-26: "keep the same gradient
              colour". So the ball is not given a colour of its own — it
              wears the card's own material, in the same order: the dark
              pane, the track's mood wash over it, the sheen over that, and
              the tooth on top. The bar does not hand its look over to
              something else when it shrinks; it keeps it.

              NO BlurView, and that is the one difference. A blur under a
              layer that MOVES is re-computed every frame, and this one
              moves whenever it is thrown — see MoodWash's header for what
              that cost the whole app the last time. The pane underneath is
              opaque instead, which on a 62pt circle nobody can tell from
              frosted glass. */}
          {withPlayhead(({ position, duration }) => (
            <PlayerGlass
              theme={theme}
              trackKey={title}
              wash={washStep(position, duration)}
              grain={grain}
            />
          ))}
          {/* …and the bars, which say "still playing" the way a transport
              glyph never did: the ball is not a pause button, it is the
              music where you left it. Tapping it brings the bar back. */}
          <SoundBars
            playing={isPlaying && !preparing}
            colour={INK.title}
            width={22}
            height={17}
            testID="now-playing-bubble-bars"
          />
        </FloatingBubble>
      ) : null}
    </Reanimated.View>
  );
}

const styles = StyleSheet.create({
  // `overflow: hidden` is what lets the surface run off the bottom of the
  // screen instead of needing an animated height.
  /**
   * ── THE CARD CANNOT REACH THE NAVBAR ───────────────────────────────────
   *
   * Mark, 2026-11-27, after two goes at this: "the bug of not changing tabs
   * persists".
   *
   * Both earlier attempts tried to stop the card CAPTURING touches over the
   * dock — pointerEvents, then a negative hitSlop on the gesture. Neither
   * held, and the lesson is that "please do not take this touch" is the
   * wrong kind of fix when the alternative is available: the host simply
   * ends above the navbar now, and with `overflow: hidden` a point outside
   * a parent's bounds is never hit-tested into its children. There is no
   * handler to negotiate with because there is no view there at all.
   *
   * It costs nothing visually. The glass already stops at the same line,
   * and the strip already reserves that room as padding — so the only
   * thing below it was empty, clipped surface.
   *
   * The bottom inset is applied inline from `bottomInset`; see the render.
   */
  /**
   * NO CLIP.
   *
   * It used to be `overflow: hidden` with an animated bottom, so that
   * collapsed it ended above the dock and a tab tap had no handler to
   * negotiate with. That worked for touches and was wrong for paint: the
   * open panel was cut off at the navbar with a hard line across it, and
   * no amount of moving the EDGE fixed it, because the edge was the
   * point. Touches are the gesture's own business now — see the slop on
   * the pan — and this just paints.
   */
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
    // Its HEIGHT is set inline, to the window — not stretched to the host's
    // foot. The host is shorter than the screen now (it stops above the
    // navbar, see the note there) and the whole geometry is written against
    // a full-screen surface, so the two had to stop being the same number.
    // What hangs below the host is clipped, which is what it was always for.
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
  // Pinned to the glass's own top-left; the transform does the rest.
  material: { position: 'absolute', left: 0, top: 0 },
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
   * THE EXPANDED STRIP IS THE LOOSE ONE, and it has to be.
   *
   * Collapsed, every block is translated to a mark inside a 138pt bar. The
   * distance it travels to get there is `its mark` minus `where it already
   * is` — so if the open layout is no taller than the bar, every drop comes
   * out at zero and the two states look identical. The panel's generous
   * spacing is not decoration; it is the room the compaction spends.
   *
   * STRIP_GAP is that room: between each pair of blocks, and once more
   * UNDER the transport. The last one is the load-bearing one. Without it
   * the key row sits flush on the footer, which is exactly where it needs
   * to end up collapsed — so it would have nowhere to travel from, and the
   * open card's transport would be jammed against the dock besides.
   *
   * None of it costs height on the bar: a taller strip moves the drops, not
   * the band (see `bandOf`), so the bar is 138 whatever this is.
   */
  strip: { alignSelf: 'stretch', paddingTop: 8, gap: STRIP_GAP },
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
  /**
   * The header's TOUCH target is the full width — tapping anywhere along it
   * opens the card, and shrinking that to match the type would make the one
   * gesture people find by accident harder to find on purpose.
   *
   * NO horizontal padding, and that is load-bearing: the percentage below is
   * a third OF THE SCREEN (Mark, 2026-11-26: "by 1/3 I meant of the screen"),
   * and the strip is the full surface width. Padding this box would quietly
   * make it a third of something smaller.
   */
  titles: { alignSelf: 'stretch', alignItems: 'center', gap: 0 },
  /**
   * The ⋯, pinned to the header's right edge and centred on it.
   *
   * ABSOLUTE so the header's measured height does not move — see
   * optionsKeyStyle for why that matters more here than it looks.
   */
  optionsKey: { position: 'absolute', right: 6, top: 0, bottom: 0, justifyContent: 'center' },
  optionsHit: { paddingHorizontal: 10, paddingVertical: 8 },
  /**
   * …and the TYPE is the middle third of the screen — 130pt on a 390pt
   * phone. Mark, 2026-11-26.
   *
   * ONLY ON THE WRAPPER. This style used to go on the MarqueeText inside it
   * as well, and two nested 33.333%s is 11% — which is how the bar shipped
   * with a title reading "m…". The window inside stretches to this box;
   * this box is the one that is a third.
   */
  titleLine: { alignSelf: 'center', width: '33.333%' },
  // The one cue that this is a thing you can pull. It sits inside the title
  // block so it scales with it — small on the strip, a proper grabber open.
  // Still centred — it is a grip, not a label, and a grab handle off to one
  // side is one nobody finds.
  grabHandle: { width: 32, height: 4, borderRadius: 2, marginBottom: 6, alignSelf: 'center' },
  /**
   * 17 — up from the 12.6 the old scaled title gave, down from the 20 that
   * followed it. Mark, 2026-11-26: "make the font a bit smaller to fit more
   * in". In a 130pt window that is about thirteen characters rather than
   * ten, and it is still the biggest thing on the bar.
   *
   * The header block gets shorter with it, and nothing has to be retuned for
   * that: its height is measured and `headerTopOf` re-centres on it.
   */
  title: { fontSize: 17, fontWeight: '800', letterSpacing: -0.3, lineHeight: 21, textAlign: 'center' },
  subtitle: { fontSize: 12.5, letterSpacing: -0.1, lineHeight: 16, textAlign: 'center' },
  /**
   * A COLUMN now, and with NO horizontal padding at all: the track is the
   * width of the screen (Mark, 2026-12-16), the two clocks hang under its
   * ends, and nothing between this box and the surface may inset it.
   */
  sliderBlock: { alignSelf: 'stretch' },
  // The TARGET, not the line inside it: 36 tall and the whole width. The
  // line within it is what pulls back to the glass on the bar, by a scale —
  // see `lineStyle`. The target itself never does.
  sliderHit: { height: 36, justifyContent: 'center' },
  // The rule that runs the width of the screen. Positioned, on the target's
  // centre line (36 tall, 3 thick), so it adds nothing to the block's height.
  //
  // NO COLOUR OF ITS OWN any more: it is a box for the gradient that fades
  // the two run-outs out (RUN_OUT_FADE), and `overflow` is what keeps that
  // gradient's own square corners inside this one's rounded ends.
  sliderRule: {
    position: 'absolute', left: 0, right: 0, top: 16.5, height: 3, borderRadius: 1.5, overflow: 'hidden',
  },
  // The stretch the music is in: between the two ticks, one run-out in from
  // each side. Those two edges are INLINE — they are a fraction of the
  // screen now, not a constant (see TRACK_SPAN). As tall as the HANDLE, so
  // the dot has somewhere to be: the track is centred in it and the thumb is
  // positioned against it.
  sliderRange: {
    position: 'absolute', top: 12, height: THUMB, justifyContent: 'center',
  },
  // Where the song starts and where it ends. Taller than the rule, thinner
  // than the handle: a mark, not a second control.
  sliderTick: { position: 'absolute', top: 1, width: 2, height: 10, borderRadius: 1 },
  sliderTickStart: { left: -1 },
  sliderTickEnd: { right: -1 },
  // THINNER — 3, not 4. At the exact centre of the bar with nothing else on
  // its line, the track is a rule rather than a bar of its own, and the
  // played part is the only thing on it meant to be read at a glance.
  sliderTrack: { height: 3, borderRadius: 1.5, overflow: 'hidden' },
  sliderFill: { height: '100%', borderRadius: 1.5 },
  // `left: 0` and nothing else: where it is along the stretch is a
  // translate, worked out on the UI thread. See `thumbStyle`.
  thumb: {
    position: 'absolute',
    top: 0,
    left: 0,
    width: THUMB,
    height: THUMB,
    borderRadius: THUMB / 2,
    boxShadow: [{ offsetX: 0, offsetY: 2, blurRadius: 6, color: 'rgba(0,0,0,0.35)' }],
  },
  /**
   * A CLOCK HANGS UNDER ITS OWN TICK — so its left and right are inline,
   * and they are the run-out, exactly as the marked stretch's are.
   *
   * Mark asked for a margin on these twice — "not be at the complete edge",
   * then "for the timestamps add more left and right margin" — and what was
   * wrong both times was that they were six points off the glass. Following
   * the ticks out to an eighth of the screen leaves about fifty: comfortably
   * more than he asked for, and still the ONE rule, which is that a tick and
   * its clock are read as a single mark.
   *
   * `top` is clear of the rule by four and a half points: the line is at
   * the hit area's centre (18) and is 3 tall.
   */
  sliderTimes: {
    position: 'absolute',
    top: 24,
    flexDirection: 'row',
    justifyContent: 'space-between',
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
  /**
   * 50, and the number is the LONGEST LABEL, not a guess.
   *
   * At 44 the right-hand clock was being cut off mid-digit on anything over
   * an hour — Mark's screenshot shows "-1:03:1" where the track had
   * "-1:03:10" to say. Tabular figures in Figtree run about 0.55em, the
   * colon 0.3 and the minus 0.35, so "-1:02:03" is ~45pt at this size: 44
   * was under it by a point. This vault is full of hour-long recordings, so
   * that is the case to fit, not the exception.
   *
   * FIXED, still: it is the one thing on the row that would otherwise
   * resize, and a label that grew as "9:59" became "10:00" would shove the
   * line sideways once a song.
   */
  time: {
    width: 50,
    height: 16,
    fontSize: 11,
    lineHeight: 16,
    fontVariant: ['tabular-nums'],
    padding: 0,
  },
  timeRight: { textAlign: 'right' },
  // No padding of its own any more: the row is POSITIONED now (keysTopOf),
  // so a pad at the top would only move it off the mark it is being centred
  // on. The gap opens up to 36 because the keys themselves got smaller — the
  // row reads as three controls rather than one wide cluster.
  keys: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 36,
  },
  /**
   * Shuffle and repeat, at the ends of the transport row.
   *
   * ABSOLUTE and vertically centred, exactly like the ⋯ key: this row's
   * measured height is the travel the open/close spring runs against, and
   * anything in its flow would change that distance. It is also what keeps
   * the three playback keys on the centre they share with the BAR's.
   *
   * 26 in from the edge: clear of the screen's own rounding, and far enough
   * from `rewind` (which sits 36 + a 30pt glyph from the middle) that the
   * two hit areas do not overlap on a narrow phone.
   */
  modeKeyLeft: { position: 'absolute', left: 26, top: 0, bottom: 0, justifyContent: 'center' },
  modeKeyRight: { position: 'absolute', right: 26, top: 0, bottom: 0, justifyContent: 'center' },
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
    width: PLAY_KEY,
    height: PLAY_KEY,
    alignItems: 'center',
    justifyContent: 'center',
  },
  // The morphing glyph fills the target, so both of its stacked faces are
  // centred on the same point however far through the turn they are.
  playFace: { width: PLAY_KEY, height: PLAY_KEY },
  // The ball wears the card's hairline, so a circle on a pale library has
  // the same edge the bar has.
  ball: { borderWidth: StyleSheet.hairlineWidth, borderColor: INK.edge },
  /**
   * The ball key, pinned to the bar's top-right corner.
   *
   * `right` is BAR_INSET plus a breath because this sits in the STRIP,
   * which is the full surface width, while the glass it has to look inset
   * within is BAR_INSET narrower. The same trap the timeline's margin fell
   * into — see `sliderBlock`.
   */
  ballKey: { position: 'absolute', top: 6, right: BAR_INSET + 12 },
});
