/**
 * TimelineScrubber — Google-Photos-grade date rail for the photo vault grid.
 *
 * Why this exists as its own component: the previous scrubber lived inside
 * MediaGallery and drove the thumb + month label through React STATE — a
 * setState (i.e. a re-render of a 4,700-line component) per scrub frame.
 * This one runs entirely on the UI thread:
 *
 *   • `scrollY` / `maxScroll` arrive as Reanimated shared values (written by
 *     the grid's onScroll). Thumb position, bubble position, rail opacity and
 *     the month/count labels are all derived in worklets — ZERO React renders
 *     while scrolling or dragging.
 *   • The month label is updated via the ReText pattern (an Animated TextInput
 *     whose `text` prop is driven by useAnimatedProps), so text changes at
 *     scroll speed without touching the React tree.
 *   • Month lookup is a binary search over the timeline's cumulative start
 *     indices — O(log months) per frame, in the worklet.
 *   • Show/hide is a withSequence fade scheduled on the UI thread; only the
 *     0↔1 visibility TRANSITION crosses to JS (to flip pointerEvents so the
 *     idle rail never steals taps from the photos under it).
 *
 * Conventions (the grid is scaleY(-1)-inverted, newest-first):
 *   • dataFrac f: 0 = newest … 1 = oldest  (= scrollY / maxScroll)
 *   • visual frac vf: 0 = rail top (oldest) … 1 = rail bottom (newest);
 *     vf = 1 - f. Year marks come in as vf.
 *
 * Props:
 *   scrollY, maxScroll — shared values from the grid
 *   data  — { starts:number[] (cumulative, ascending), labels:string[],
 *            countLabels:string[], total:number, yearMarks:[{frac, year}] }
 *   onJump(dataFrac) — JS callback: scroll the grid to this fraction
 *   topInset / bottomInset — rail bounds
 *   accent — thumb color;  dark — theme mode for contrast chrome
 */
import React, { memo, useEffect, useMemo, useState } from 'react';
// TextInput is not a field here: the month label is an Animated TextInput
// driven by the ReText pattern, so the worklet can write it without a React
// render. It never carries a placeholder.
import { Platform, StyleSheet, Text, TextInput, Vibration, View } from 'react-native';
import Reanimated, {
  Easing,
  useSharedValue,
  useDerivedValue,
  useAnimatedStyle,
  useAnimatedProps,
  useAnimatedReaction,
  withTiming,
  withSpring,
  withDelay,
  withSequence,
  cancelAnimation,
  runOnJS,
} from 'react-native-reanimated';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Svg, { Path } from 'react-native-svg';
// The agenda's swerve, solved once and shared. See the LUMP block below.
import notchGeometry, { notchAnchor } from '../../../utils/notchProfile';

// Haptics: expo-haptics once the dev app is rebuilt with it; a 4ms vibration
// on Android until then; silent no-op on iOS without the module.
let _Haptics = null;
try { _Haptics = require('expo-haptics'); } catch (e) { _Haptics = null; }
// Per-month tick while scrubbing. A "Rigid" impact is the crisp, percussive
// tap Google Photos uses on each boundary — far more satisfying than the faint
// selectionAsync tick. Fall back down the chain on older expo-haptics / Android.
const tickHaptic = () => {
  try {
    if (_Haptics && _Haptics.impactAsync) {
      const s = _Haptics.ImpactFeedbackStyle || {};
      _Haptics.impactAsync(s.Rigid || s.Light);
      return;
    }
    if (_Haptics && _Haptics.selectionAsync) { _Haptics.selectionAsync(); return; }
    if (Platform.OS === 'android') Vibration.vibrate(8);
  } catch (e) { /* haptics are garnish, never an error */ }
};
// Grab feels firmer than a tick — a Medium impact when you catch the handle.
const grabHaptic = () => {
  try {
    if (_Haptics && _Haptics.impactAsync) {
      const s = _Haptics.ImpactFeedbackStyle || {};
      _Haptics.impactAsync(s.Medium || s.Light);
      return;
    }
    if (Platform.OS === 'android') { Vibration.vibrate(12); return; }
    tickHaptic();
  } catch (e) { /* ignore */ }
};

const AnimatedTextInput = Reanimated.createAnimatedComponent(TextInput);

const THUMB = 24;            // resting thumb diameter (bigger Google-Photos-style grab handle)
const RAIL_W = 36;           // touch strip width
/**
 * ── THE INDEX BAR ──────────────────────────────────────────────────────────
 *
 * Mark, 2026-12-17: "make the index sidebar for music be the alphabet in thin
 * white letters in a black backdrop index bar and consolidate the scroll bar
 * to match its theme."
 *
 * The rail's other dress. Over the photo grid this thing has to be nearly
 * invisible — it floats on somebody's photographs and earns its keep by
 * disappearing — so it is a 3pt hairline with a dot on it. Over a LIST it can
 * be a real index, the iOS-Contacts object: a solid bar you can read at a
 * glance, with the letters printed down it.
 *
 * "Consolidate the scroll bar" is the second half and the reason this is one
 * component rather than two. The letters and the scroll position used to be
 * separate furniture — ticks down the rail, a coloured dot riding past them —
 * so the eye had two things to track. Here the thumb is a translucent lens
 * INSIDE the same black bar: the letter it is over is where you are, which
 * makes the index and the scrollbar one object instead of two sharing an
 * edge.
 */
/**
 * The bar's inset from the screen edge — 10, and it used to be 2.
 *
 * Mark, 2026-12-18: "push index bar more far left with a greater space from
 * right edge of screen so that thumb can hitbox it more easily."
 *
 * At 2 the bar is sitting on the bezel, and on a phone with rounded sides
 * part of it is on the curve — which is the one place a thumb cannot land
 * squarely. Every index on the platform stands off the edge for this reason.
 * It is also eight free points of distance for everything the bar carries
 * out to its left, which is the other half of the same note.
 */
const INDEX_RIGHT = 10;
/**
 * The bar's fill, and the lump's. ONE value: the swell only reads as the bar
 * bulging — rather than as a shape parked against it — while the two are
 * exactly the same colour.
 *
 * Near-black rather than #000 so it reads as a control sitting ON the page in
 * light mode instead of a cut-out hole in it, and so it stays distinct from a
 * true-black dark page (see the DARK MODE IS NOT TRUE BLACK rule in
 * docs/STYLE-RULES).
 */
const BAR_FILL = 'rgba(12,12,13,0.92)';
/**
 * The bar has NO WIDTH of its own. Mark, 2026-12-17: "adjust the index bar
 * width so it auto resizes to its appropriate width".
 *
 * It was 22pt because 22 looked about right for a letter, which is the kind
 * of number that is wrong on the next font scale and silently clips somebody
 * reading at 1.4×. An absolutely-positioned View with only `right` set takes
 * its CONTENT's width, so the column of letters measures itself and the black
 * backdrop is exactly that plus this padding either side.
 */
const INDEX_PAD_H = 5;
/**
 * …and the bar is pulled tight to the edge. Mark, 2026-12-18: "push the
 * index rail further out from the left edge of the screen."
 *
 * In his shot the bar's left edge is sitting on the rows' overflow menus —
 * the "•••" reads as "••". Every point the assembly gives back comes off
 * that overlap, and there are two to take: a point of the bar's own side
 * padding, and a point of its inset from the screen. The rest of the
 * distance comes from the notch, which is now 12 deep rather than 20.
 */
/** The letter's line box. Fixed, because the lens's travel is computed from it. */
const LETTER_H = 12;
/**
 * The closest two letters may ever be printed.
 *
 * This is the whole fix for Mark's second note — "can you not have the
 * alphabet letters collide with one another like this". They used to be laid
 * out PROPORTIONALLY, at the fraction of the list where each letter's tracks
 * began, which reads beautifully on an even library and piles four letters
 * into one line on a real one: his G section is hundreds of tracks, so G owns
 * a third of the bar and J through S shared about nine points between them.
 *
 * An index is not a histogram. The letters are now evenly spaced — the iOS
 * answer, and the only one where collision is impossible — and how many of
 * them fit is decided by measuring the rail against this pitch rather than by
 * hoping.
 */
const LETTER_PITCH = 13;
/** The lens that marks the letter you are on. Shorter than the photo thumb. */
const LENS_H = 18;

/**
 * ── THE LUMP ───────────────────────────────────────────────────────────────
 *
 * Mark, 2026-12-17: replace the floating readout with "a lump that expands on
 * the side like the inverse of the lump found in the agenda sidebar in the
 * mobile planner tab".
 *
 * The agenda's (TimelineTaskRow's `notchProfileD`) is a SWERVE CUT INTO its
 * gutter line: the thread bends away from the page to make a bay, and the
 * reading sits in the hollow. Concave, and it deepens as you scrub.
 *
 * This is that turned inside out. The bar is solid where the agenda's is a
 * thread, so the same gesture has to go the other way: a swell pushed OUT of
 * the bar's side, carrying the letter with it. Same colour as the bar, so the
 * two merge into one silhouette rather than reading as a pill parked next to
 * it — the agenda gets the same effect by filling its bay with the page's own
 * white.
 *
 * It also borrows the agenda's two motions, because they are what make the
 * thing feel physical rather than switched on: it stands further out while
 * you are actually dragging, and takes an extra bite for an instant each time
 * you cross into a new letter — the same frame the phone ticks.
 *
 * And it replaces the old floating bubble for a plain reason: that bubble was
 * positioned by the scroll FRACTION while the lens moved in letter slots, so
 * the two disagreed by up to half a screen. Mark's words: "fix the mismatch
 * between the index and the index bar." A readout anchored to the same slot
 * the lens uses cannot drift from it.
 */
/**
 * The SAME SOLVED CURVE the agenda cuts, from utils/notchProfile — not a
 * pill, which is what this was and why Mark sent it back: "the lump isn't
 * exactly how I want it, match the animation and sleek style found in agenda
 * tab". A rounded rectangle butting into the bar reads as two objects; a
 * swerve whose shoulders are tangent to the bar's edge reads as the bar.
 *
 * Deeper and far longer in the shoulders than the agenda's 6.5 × 96, because
 * this one has to carry a letter out where that one only marks a line. The
 * ratios are what carry the style across: a tip small against the depth so
 * the nose stays defined, fillets large against it so the shoulders melt into
 * the edge over a long run.
 */
/**
 * ── HOW FAR IT REACHES, in points out from the bar's edge ─────────────────
 *
 * Mark, 2026-12-18: "keep the notch subtle and small and on both sides when
 * there's no thumb covering it."
 *
 * Which split the swerve's one depth into three, because the resting mark
 * and the dragging tail stopped being the same object. At rest it is a
 * WHERE-YOU-ARE mark on a bar nobody is touching, and it should barely
 * register — 6, which is the agenda's own 6.5 almost exactly, and shallow
 * enough to show on the BEZEL side too without reaching the edge. Under a
 * thumb it is a tail that has to cross 20pt of page to the letter panel and
 * push through it, which is 26.
 */
const LUMP_REST = 6;
const LUMP_DRAG = 26;
/** The extra nip as the list crosses into a letter. */
const LUMP_BITE = 3;
/**
 * …and the profile is SOLVED AT THE DEEPEST IT EVER GOES, so that every
 * state is a scale DOWN from it. That is not tidiness.
 *
 * The swell is `scaleX` on a view holding an SVG, and an SVG on iOS is a
 * layer with a bitmap in it drawn at its LAYOUT size — a transform does not
 * redraw it, it resamples it. Scaling UP from a 6pt-deep drawing to a 26pt
 * one is a 4.3× upsample, which is a soft, fuzzy edge on the one shape the
 * whole control is made of. Solved at 34 and scaled down, nothing is ever
 * magnified.
 *
 * 34 is the drag plus the bite plus headroom for the open spring's single
 * overshoot (ζ 0.54, ~14%), so the scale stays under 1 at every instant.
 */
const LUMP_MAX = LUMP_DRAG + LUMP_BITE + 5;
const LUMP = notchGeometry({ depth: LUMP_MAX, tipR: 7, filletR: 35, span: 86, pad: 2 });
const LUMP_REST_S = LUMP_REST / LUMP.depth;
const LUMP_DRAG_S = LUMP_DRAG / LUMP.depth;
const LUMP_BITE_S = LUMP_BITE / LUMP.depth;
/**
 * How much room the BEZEL-side swell needs: its resting reach, bitten, plus
 * a point so the clip is never on the nose. The bar stands 10 off the edge,
 * so this has to stay under that or the swell prints on the bezel.
 */
const LUMP_BACK = Math.ceil(LUMP_REST * (1 + LUMP_BITE / LUMP_DRAG)) + 1;

/**
 * ── AIR AT THE TWO ENDS, AND IT IS THE SWERVE THAT SETS IT ────────────────
 *
 * Mark, 2026-12-18: "fix notch styling discrepancy at ends." At 'A' the
 * swerve was half a swerve — cut flat, with a 4pt cliff where the curve
 * should have been — and at 'H' it was the whole shape. Two different
 * objects, depending where you had scrolled to.
 *
 * The cause is arithmetic, not style. The swerve's curve is `shoulderY` tall
 * either side of its tip (41pt at this depth, because big fillets are what
 * make it sleek and big fillets are TALL). 'A' was printed 15pt from the end
 * of the bar, so most of the curve had no bar to melt into and the clip
 * below took it off square. Nothing was going to look right there: the
 * shape was asking for room the bar had not been given.
 *
 * So the air at the ends is no longer a number somebody liked the look of —
 * it is derived from the shape that has to fit in it. The first and last
 * letters now sit at least a full shoulder from the caps, which makes the
 * swerve identical at 'A', at 'H' and at 'Z', and takes the lens's own
 * corners out of the bar's rounded cap while it is at it. Change the
 * profile and this follows it.
 *
 * It costs letters only on a rail under ~420pt, where `markCap` was already
 * dropping them; on a phone-sized rail there is room for 37 at this pitch
 * and the alphabet needs 27. Tried and rejected: allowing the cut where the
 * shape is shallower than half a point, which would buy back 5pt of it. The
 * swerve still ends in a visible nick rather than melting out, and 5pt of
 * bar is not worth a nick at 'A'.
 */
const INDEX_PAD_V = Math.max(9, Math.ceil(LUMP.shoulderY - LETTER_H / 2));

/**
 * ── THE MOTION ────────────────────────────────────────────────────────────
 *
 * Mark, 2026-12-17, on the first cut: "the notch has to be much smaller, move
 * fluidly in motion like it does in the agenda page (match that motion
 * graphics logic code if needed)."
 *
 * Both halves of that were one mistake. Mine was 34 deep over 186 — five
 * times the agenda's depth — and it rested at NOTHING and sprang to full, so
 * every touch popped a huge lobe out of the bar and took it away again. The
 * agenda never does that. Its swerve is always lightly cut, and scrubbing
 * merely DEEPENS it: a change to a shape already there, which is what reads
 * as fluid.
 *
 * The RESTING DEPTH is what carries that across, and it is now the agenda's
 * almost to the point: 6, against its 6.5. What cannot come across is the
 * MULTIPLIER — the agenda's swerve deepens by a third because it only has to
 * mark a line on its own band, and this one has to cross the page to a panel
 * held clear of a thumb. So the proportion is the thing that changed and the
 * springs are untouched: it still starts from a shape that is already cut,
 * and it still settles rather than snapping.
 *
 * `friction`/`tension` are RN Animated's names for `damping`/`stiffness` at
 * mass 1, so the pair below is the same spring the agenda's pointer uses,
 * written in Reanimated's dialect.
 */

/**
 * RN Animated's `tension`/`friction` → Reanimated's `stiffness`/`damping`.
 *
 * NOT the same numbers, which is the error that put Mark's "don't make the
 * notch bounce twice" on the board. I had written the agenda's friction 7 /
 * tension 90 straight across as damping 7 / stiffness 90 and called it the
 * same spring. It is not: RN runs those through Origami's curve first
 * (Libraries/Animated/SpringConfig.js), and the real conversion is below.
 *
 * The difference is the whole complaint. A spring's bounce count is set by
 * its damping RATIO, ζ = damping / 2√(stiffness·mass):
 *
 *   agenda, properly converted   damping 22,  stiffness 411   ζ = 0.54
 *   what I shipped               damping  7,  stiffness  90   ζ = 0.37
 *
 * 0.54 overshoots once and settles. 0.37 overshoots, comes back, and
 * overshoots again — so the version meant to match the agenda bounced
 * visibly more than the thing it was copying.
 */
const origami = (tension, friction) => ({
  stiffness: (tension - 30) * 3.62 + 194,
  damping: (friction - 8) * 3 + 25,
});

/** The agenda's open spring, converted properly. ζ = 0.54 — one overshoot. */
const LUMP_SPRING = origami(90, 7);
/**
 * The bite, damped PAST the agenda's.
 *
 * Converted honestly the agenda's own beat is ζ = 0.33, which is two bounces
 * — fine on a swerve cut into a line, too much on a shape standing out of
 * the bar. Mark asked for one, so the damping goes up to ζ ≈ 0.55 and the
 * stiffness stays: same speed, one overshoot.
 */
const LUMP_BEAT_SPRING = { ...origami(140, 5), damping: 27 };
/**
 * The TRAVEL spring — how the mark moves down the bar, as opposed to how the
 * swerve deepens.
 *
 * Stiffer and much more damped than the shape's: this one is not meant to be
 * felt. It exists to take the lurch out of a position that changes pace at
 * every letter boundary, so it wants to be near-critically damped (no bounce
 * — the mark overshooting its letter and coming back would be worse than the
 * lurch) and fast enough not to read as lag behind the list.
 */
const SLOT_SPRING = { damping: 38, stiffness: 400, mass: 1 };

/**
 * ── THE CALLOUT ────────────────────────────────────────────────────────────
 *
 * Mark, 2026-12-18: "can you make the notch have an extension to the left of
 * it as a separate piece that extends out so that when my finger is on it I
 * can still see what letter the index is on?"
 *
 * The bar is 21pt wide and a thumb on it is about 45 across — so the one
 * moment the reading matters most is the one moment it is underneath a
 * finger. Every index bar on the platform answers this the same way, with a
 * callout thrown clear of the hand.
 *
 * It only appears while DRAGGING, which is the moment it exists for: with no
 * finger on the bar the lens is already showing you the letter, and a black
 * tile parked over somebody's track titles on every scroll would be worse
 * than useless. It is also, since the swerve gave up its own letter, the
 * only place the reading is printed large.
 *
 * ── AND WHILE A THUMB IS ON THE BAR IT IS NOT DETACHED ────────────────────
 *
 * Mark, 2026-12-18: "let the notch extend out to the edges of the letter
 * panel on thumb cover mode so the design looks unified."
 *
 * It shipped as two black shapes with 12pt of page between them, and read as
 * exactly that: a bar that had grown a pip, and a tile parked beside it. A
 * tail that stops short of the thing it is pointing at is not pointing, it
 * is gesturing. So under a finger the swerve now reaches the panel and the
 * three pieces — bar, tail, panel — are one silhouette.
 */
// 34 × 26. It went 44 × 40 → 34 × 30 → 30 × 22 on "let the letter next to it
// and overlay be thinner" and "less in height to match the notch style
// better", and comes back up a size on "expand the letter and notch".
//
// Both moves were the same rule, which is that the panel is sized against
// the TAIL and not against the letter: a tile nearly as tall as it is wide
// reads as a different kind of object parked next to a slim taper, and a
// tile the tail nearly fills reads as the tail with a box on the end. The
// tail is 20 deep now instead of 12 and its neck at the join runs 15.6 →
// 19.7, so the panel comes up with it. Low and wide, still.
const CALLOUT_W = 34;
const CALLOUT_H = 26;
/**
 * WHERE THE TAIL ENDS AND THE PANEL BEGINS — one number, and it is the only
 * one the join needs.
 *
 * The two pieces are the same translucent black, so they must not overlap:
 * 0.92 laid over 0.92 prints as a dark patch, which is the seam the bay
 * already closes on the bar's edge to avoid. They must not leave a gap
 * either, or they are two shapes again. That leaves ABUTTING, over a width,
 * which is exactly how the swerve meets the bar at the other end.
 *
 * So the panel's right edge is a cut line, and the swerve is drawn through
 * it and TRUNCATED on it by the clip it already lives in. The cut takes the
 * nose off and leaves a flat neck the panel's edge covers exactly.
 *
 * It is 20 — a number of its own since the swerve stopped resting there, and
 * the one that decides whether a thumb covers the reading. A thumb on the
 * bar covers roughly 45pt in from the edge; INDEX_RIGHT + the bar + this is
 * 51, so "move the letter further from my thumb" is this and the inset and
 * nothing else.
 *
 * What the drag does to it, with the swerve reaching 26 and 29:
 *
 *   dragging     6 of the swerve is past the line, and the neck it leaves is
 *                14.7pt into a 26pt panel — a tail entering a bubble
 *   on the bite  neck 16.4 — the join swells on each letter crossing and
 *                settles, which is the agenda's kick in the one place it can
 *                still be read now the tip is inside the panel
 *
 * A line further out narrows the neck until the panel's edge stands proud of
 * it top and bottom, which is a tail stuck ON a tile rather than a tile the
 * tail runs into. A line further in puts the reading back under the hand.
 */
const JOIN_X = 20;
const LUMP_JOIN_S = JOIN_X / LUMP.depth;
/**
 * …which the panel's right corners have to stay out of the way of. The neck
 * is 16.4 at the peak of the bite and the panel is 26 tall, so much over 4
 * leaves the tail's flat cut standing proud of the panel's silhouette above
 * and below the join — the thing the line above exists to avoid, reintroduced
 * by a radius. Rounded on the reading side, near-square on the side the tail
 * grows out of, which is what a tailed bubble is.
 */
const CALLOUT_R_JOIN = 3;
/**
 * How far into the panel's OWN travel it has finished fading up.
 *
 * It fades at all only to cover the first instant, where a 26pt-tall sliver
 * would otherwise appear out of a neck a few points deep. Past that the fade
 * is a liability: a half-opaque panel against an opaque tail is two TONES
 * meeting at the join, which is the one thing the join was built to avoid,
 * and it is on screen for exactly as long as the eye is following the shape
 * out. So it is over by the time the panel is a sliver no longer.
 */
const CALLOUT_FADE_AT = 0.45;

/**
 * How far the whole strip slides off to the right when idle.
 *
 * Measured from the screen edge to the far side of the callout, plus slack:
 * the bar is the nearest thing in the strip and the callout the furthest, so
 * sizing this to the bar would leave the letter hanging in the page.
 */
const INDEX_SLIDE = INDEX_RIGHT + 24 + JOIN_X + CALLOUT_W + 8;
/**
 * How wide the stationary, clipping strip is — see the note on it in the
 * JSX. Wide enough for the furthest-left thing the index draws (the callout)
 * with headroom, and no wider: it is `box-none`, but every point of it is a
 * point the clip has to keep.
 */
const INDEX_STRIP_W = INDEX_SLIDE + 12;
const HIDE_DELAY_MS = 1400;  // idle time before the rail fades
// How long the thumb holds the position the finger released at, while the grid
// finishes its jump and starts reporting its own scroll offset again. Long
// enough to cover a scrollToOffset plus the resulting onScroll, short enough
// that a real scroll straight after a drag still moves the thumb.
const SETTLE_MS = 350;
/**
 * How often the idle-fade timer may be RE-ARMED while the list is moving.
 *
 * Arming it means building `withSequence(withTiming, withDelay(withTiming))`
 * and restarting it on the UI thread, and that is not cheap: measured at
 * 229 µs per call, against 75 ns for a plain style object — three thousand
 * times the cost. It was being done on EVERY scroll frame, which is 13.7 ms
 * of UI-thread work for every second of scrolling, to re-arm a timer that is
 * 1400 ms long. (Measured in Node on V8; Hermes on the phone is slower.)
 *
 * Coalescing to a quarter-second costs nothing anybody can see: the rail now
 * fades 1400–1650 ms after the last movement instead of exactly 1400. The
 * FIRST frame of any new scroll is always outside the window, so the reveal
 * is as immediate as it ever was.
 */
const ARM_COALESCE_MS = 250;
/**
 * Floor on the gap between scrub ticks.
 *
 * A tick per boundary is right when boundaries are months. The music rail's
 * are letters over a list sorted by DATE, so its 300 tracks make 170 groups —
 * a boundary every 1.76 rows, and a drag down the rail fired 170 haptics and
 * 170 runOnJS hops. 55 ms caps that at ~18/s, which still reads as one tick
 * per thing you pass while scrubbing slowly, and stops a fast drag flooding
 * both the haptic engine and the JS thread.
 */
const TICK_MIN_MS = 55;

/** VoiceOver / TalkBack: swipe up and down on the handle. */
const A11Y_ACTIONS = [{ name: 'increment' }, { name: 'decrement' }];

const TimelineScrubber = ({
  scrollY,
  maxScroll,
  data,
  onJump,
  topInset = 0,
  bottomInset = 0,
  accent = '#fff',
  dark = true,
  // Orientation of the list this rail drives.
  //   inverted=true  (default) — the photos grid: scaleY(-1), newest-first, so
  //                  dataFrac 0 = newest sits at the rail BOTTOM (vf = 1 - f).
  //   inverted=false — a normal top-down list (the albums A→Z grid): dataFrac 0
  //                  = first item sits at the rail TOP (vf = f).
  // Only the visual mapping flips; the binary-search over `data.starts` is the
  // same because `starts` is always ordered to match scroll direction (index 0
  // = the item at scrollY 0). `data.yearMarks[].frac` is pre-computed as the
  // VISUAL fraction by the caller, so marks need no flag here.
  inverted = true,
  // Draw as a solid black index bar with the marks printed down it, rather
  // than as a hairline with ticks beside it. See INDEX_PAD_H above. Only honest
  // on a list the marks actually INDEX — i.e. one sorted by the thing the
  // marks are — so it is the caller's call, not this component's.
  indexBar = false,
}) => {
  // Rail visibility mirrored to JS ONLY at the 0↔1 transition, to gate
  // pointerEvents. Everything else stays on the UI thread.
  const [railActive, setRailActive] = useState(false);
  // What the index bar measured itself to be. Both are written once, from an
  // onLayout, and then sit still — the font and the rail's bounds do not
  // change while you scroll — so this costs one render, not one per frame.
  const [barW, setBarW] = useState(0);
  const [railH, setRailH] = useState(0);

  const trackH = useSharedValue(1);
  const visible = useSharedValue(0);
  const dragging = useSharedValue(0);
  const dragFrac = useSharedValue(0);   // dataFrac while dragging
  const frac = useSharedValue(0);       // current dataFrac (scroll- or drag-driven)
  const startFrac = useSharedValue(0);  // dataFrac captured at grab — drag is relative to it
  const startSlot = useSharedValue(0);  // ...and the letter slot, for an index drag
  const monthIdx = useSharedValue(-1);
  // Which printed letter the lens is resting on. A slot, not a fraction: the
  // letters are evenly spaced, so position on the bar is an index into them.
  // Integer, and it only changes as you cross a boundary — it drives the
  // readout and the bite, not the position.
  const markIdx = useSharedValue(0);
  /**
   * WHERE ON THE ALPHABET YOU ARE, as a CONTINUOUS slot — 2.4 is "two fifths
   * of the way from C to D".
   *
   * Mark, 2026-12-17: "the notch doesn't move with the index scroll." It was
   * drawn at `markIdx`, a whole slot, so it could only move when the LETTER
   * changed. On his library that is barely ever: CD1-Track No01 through No50
   * are all one C, so the notch parked on C and sat there through hundreds of
   * rows of scrolling, which is indistinguishable from broken.
   *
   * Interpolating inside the letter fixes it without giving back what the
   * slots were for. It is exactly on a letter at that letter's first track —
   * so the index still tells the truth, which is the mismatch this all
   * started with — and it glides between them the rest of the time.
   */
  const slotPos = useSharedValue(0);
  // The lump's one-shot kick as the list crosses into a new letter.
  const lumpKick = useSharedValue(0);
  const labelText = useSharedValue('');
  const countText = useSharedValue('');
  const lastSent = useSharedValue(-1);  // throttle for drag → onJump
  // Post-drag settle window. The rail and the grid measure position in two
  // different spaces — the rail in ITEMS (frac × data.total), the grid in
  // PIXELS (scrollY / maxScroll) — and those are only inverses when every row
  // is the same height. With month headers in the list they aren't, so the
  // instant a drag ended the grid reported back a slightly different fraction,
  // the thumb snapped to it, and the label flip-flopped between the two months
  // either side of the boundary. While settling, the rail holds the fraction
  // the finger asked for and ignores the echo.
  const settling = useSharedValue(0);
  const settleFrac = useSharedValue(0);
  // Clocks for the two rate limits below. Date.now() rather than
  // performance.now(): only the WEB worklet initializer polyfills the latter,
  // and reaching for it is a release-build crash on first touch.
  const lastArm = useSharedValue(0);
  const lastTick = useSharedValue(0);

  const scheduleHide = () => {
    'worklet';
    visible.value = withSequence(
      withTiming(1, { duration: 90 }),
      withDelay(HIDE_DELAY_MS, withTiming(0, { duration: 420 })),
    );
  };

  /** Re-arm the idle fade, at most once per ARM_COALESCE_MS. See the const. */
  const armHide = () => {
    'worklet';
    const now = Date.now();
    if (now - lastArm.value < ARM_COALESCE_MS) return;
    lastArm.value = now;
    scheduleHide();
  };

  /**
   * THE BITE — the swerve taking an extra nip as the list crosses into a new
   * letter, the same frame the phone ticks. The agenda's day-crossing kick.
   *
   * It has two callers because a letter can be crossed two ways, and only
   * one of them used to land it. Scrolling, the reaction below notices.
   * DRAGGING, the pan knows first — it is the pan that decides which letter
   * the finger is on — and it writes `markIdx` as it goes, so by the time
   * the reaction looked, the crossing it tests for had already happened and
   * the bite was silently skipped on the one gesture it exists for. Now the
   * side that knows fires it.
   */
  const bite = () => {
    'worklet';
    lumpKick.value = withSequence(
      withTiming(1, { duration: 110, easing: Easing.out(Easing.cubic) }),
      withSpring(0, LUMP_BEAT_SPRING),
    );
  };

  // Year ticks are static per data change — cap density so a 20-year library
  // doesn't shingle the rail. Memoised on `data` because the comment above is
  // the whole point: it was being filtered afresh on every render.
  /**
   * How many marks the rail can PRINT without them touching.
   *
   * The index bar MEASURES: the whole alphabet when the rail is tall enough
   * for 27 letters at LETTER_PITCH, fewer when it is not — a short rail (a
   * small phone, a big hood, the transport bar up) drops to every second
   * letter instead of overprinting them. The hairline rail keeps its old flat
   * cap: its ticks sit beside the photos rather than on a bar, and 14 is
   * about where year labels start to shingle.
   */
  const markCap = indexBar
    ? Math.max(4, Math.min(27, Math.floor((railH - 2 * INDEX_PAD_V) / LETTER_PITCH) || 27))
    : 14;
  const marks = useMemo(() => {
    const ms = data.yearMarks || [];
    if (ms.length <= markCap) return ms;
    const step = Math.ceil(ms.length / markCap);
    return ms.filter((_, i) => i % step === 0);
  }, [data, markCap]);

  /**
   * group index → the slot that group's letter is printed in.
   *
   * The lens sits on a LETTER, and the reaction above knows only which GROUP
   * of the list it is over. Those are not the same list: '#' groups and any
   * letter dropped by the cap above have no slot, so they map to the nearest
   * printed one BEFORE them — the lens then rests on the last letter you
   * actually passed rather than jumping to one you have not reached.
   */
  const markOfGroup = useMemo(() => {
    const labels = data.labels || [];
    const out = new Array(labels.length).fill(0);
    let at = 0;
    for (let i = 0; i < labels.length; i += 1) {
      const found = marks.findIndex((m, j) => j >= at && m.year === labels[i]);
      if (found >= 0) at = found;
      out[i] = at;
    }
    return out;
  }, [data, marks]);

  /**
   * WHERE EACH LETTER IS PRINTED, in points down the rail.
   *
   * The letters lay themselves out with `space-between`, so this is the same
   * arithmetic Yoga is doing, written once here because the lens and the
   * drag both have to land on exactly the slots the eye can see. Keep it in
   * step with `indexColumn`'s padding if that ever changes.
   */
  const slotCount = marks.length;
  const slotStep = slotCount > 1
    ? Math.max(1, (railH - 2 * INDEX_PAD_V - LETTER_H) / (slotCount - 1))
    : 1;
  const slotTop = INDEX_PAD_V + LETTER_H / 2;
  // The jump target behind each printed letter, as a VISUAL fraction. A plain
  // array so the drag worklet can index it without reaching into objects.
  const slotFracs = useMemo(() => marks.map((m) => m.frac), [marks]);

  /**
   * The slot geometry reaches the gesture through a SHARED VALUE, not through
   * its dependency array, and that is deliberate.
   *
   * `marks` is memoised on `data`, and `data` is a new object on every
   * keystroke in the music search field — so putting these in the pan's deps
   * would rebuild the native handler on every letter typed, which is the
   * exact regression `scrubberCost.scan` was written to prevent (a handler
   * replaced under a finger is a drag that stops tracking). A shared value
   * has a stable identity, so the gesture is built once and reads whatever
   * is current.
   */
  const slots = useSharedValue({ on: false, n: 0, step: 1, fracs: [] });
  useEffect(() => {
    slots.value = {
      on: !!indexBar && slotCount > 1,
      n: slotCount,
      step: slotStep,
      fracs: slotFracs,
    };
  }, [slots, indexBar, slotCount, slotStep, slotFracs]);

  // Scroll / drag → current fraction, month label, haptic tick, reveal.
  useAnimatedReaction(
    () => {
      if (dragging.value === 1) return dragFrac.value;
      // Hold through the settle window rather than chase the grid's echo.
      if (settling.value > 0.5) return settleFrac.value;
      const max = maxScroll.value;
      // Unmeasured content (a fresh mount, a relayout, a column change) reports
      // maxScroll ≈ 0. Dividing by the old Math.max(1, …) floor turned every
      // scrollY into a fraction ≥ 1, which pinned the thumb to the far end and
      // left it stuck there. Hold the last known position until a real height
      // arrives.
      if (!(max > 1)) return frac.value;
      return Math.min(1, Math.max(0, scrollY.value / max));
    },
    (f, prev) => {
      if (f === prev) return;
      frac.value = f;
      /**
       * THE CONTINUOUS SLOT. Every frame, which is the whole point — this is
       * what makes the mark travel while you scroll through one long letter
       * instead of parking on it.
       *
       * A walk, not a binary search: there are at most 27 letters, and the
       * loop below is cheaper than the branchy version would be. It finds
       * the printed letter you are at or past, then measures how far you are
       * toward the next one. Exact at every letter's own start, so the mark
       * still lands ON a letter when you reach it.
       */
      const S = slots.value;
      if (S.on) {
        const vf = inverted ? 1 - f : f;
        let i = 0;
        while (i + 1 < S.n && S.fracs[i + 1] <= vf) i += 1;
        const a = S.fracs[i];
        // The last letter runs to the end of the list, which is not a slot.
        const b = i + 1 < S.n ? S.fracs[i + 1] : 1;
        const t = b > a ? Math.min(1, Math.max(0, (vf - a) / (b - a))) : 0;
        slotPos.value = i + (i + 1 < S.n ? t : 0);
      }
      const total = data.total;
      if (total > 0 && data.starts.length > 0) {
        const cum = Math.round(f * (total - 1));
        // Greatest month start <= cum (starts ascend, newest-first timeline).
        let lo = 0, hi = data.starts.length - 1, ans = 0;
        while (lo <= hi) {
          const mid = (lo + hi) >> 1;
          if (data.starts[mid] <= cum) { ans = mid; lo = mid + 1; }
          else hi = mid - 1;
        }
        if (ans !== monthIdx.value) {
          monthIdx.value = ans;
          // The lens follows the LETTER, not the raw fraction. Inside one
          // long section (a G of two hundred tracks) it holds still on G,
          // which is what an index does — it says where you are, not how
          // many pixels in.
          const nextMark = markOfGroup[ans] || 0;
          // The lump's bite, on the frame the letter changes. Built HERE
          // rather than inside a per-frame style: this runs when you cross a
          // boundary, not sixty times a second (see the note by thumbScale).
          // Silent while a finger is down — the pan has already fired it and
          // already moved markIdx past the crossing.
          if (indexBar && nextMark !== markIdx.value) bite();
          markIdx.value = nextMark;
          labelText.value = data.labels[ans] || '';
          countText.value = data.countLabels[ans] || '';
          // Rate-limited: see TICK_MIN_MS. A boundary every 1.76 rows is not
          // a boundary worth a separate buzz.
          if (dragging.value === 1) {
            const t = Date.now();
            if (t - lastTick.value >= TICK_MIN_MS) {
              lastTick.value = t;
              runOnJS(tickHaptic)();
            }
          }
        }
      }
      // Any movement reveals the rail; idle fades it (unless dragging pins it).
      if (dragging.value !== 1) armHide();
    },
    [data, markOfGroup],
  );

  // Mirror visibility to pointerEvents at the threshold crossing only.
  useAnimatedReaction(
    () => visible.value > 0.03,
    (on, prev) => { if (on !== prev) runOnJS(setRailActive)(on); },
    [],
  );

  /**
   * The only thing the GESTURE needs out of `data`.
   *
   * The pan's worklets read `data.total` and nothing else, but they closed
   * over the whole object — so the memo below had to be keyed on `data`, and
   * `data` is a new object on every keystroke in the music search field.
   * Every keystroke therefore tore down the native pan handler and built
   * another, which was most of what memoising it was supposed to stop.
   *
   * A number has value identity, so the handler now survives any data change
   * that does not alter the COUNT — which is the only part of it the gesture
   * can tell apart anyway.
   */
  const scrubTotal = Math.max(1, data.total || 0);

  /**
   * One GROUP at a time, for somebody who cannot drag.
   *
   * `frac` is a shared value, so the current position is read on the JS side
   * from the group list instead: find the group the thumb is over, step to
   * the next or previous one, and jump to where that group starts. Falls
   * back to a twentieth of the list when there are no groups to step through
   * — a rail with no index is still a scrollbar.
   */
  const onA11yAction = React.useCallback((e) => {
    const dir = e?.nativeEvent?.actionName === 'decrement' ? -1 : 1;
    const starts = Array.isArray(data.starts) ? data.starts : [];
    const total = Math.max(1, data.total || 0);
    const here = Math.round(frac.value * (total - 1));
    if (!starts.length) {
      onJump(Math.min(1, Math.max(0, frac.value + dir / 20)));
      return;
    }
    let at = 0;
    for (let i = 0; i < starts.length; i += 1) if (starts[i] <= here) at = i;
    const next = Math.min(starts.length - 1, Math.max(0, at + dir));
    onJump(Math.min(1, Math.max(0, starts[next] / Math.max(1, total - 1))));
  }, [data, onJump, frac]);

  const jumpThrottled = (f) => {
    'worklet';
    // Fire onJump once per single item of travel (was 3 = a full grid row). The
    // tighter gate makes the grid track the finger much more closely — the rail
    // feels responsive rather than stepping a row at a time — while still
    // coalescing sub-item jitter so scrollToOffset isn't called every frame.
    // The end-of-rail clauses used to fire on EVERY frame once the finger was
    // parked at the top or bottom — a scrollToOffset per frame to an offset the
    // grid was already at, which is what made a held drag at the end feel like
    // it was fighting back. Only fire when the value actually changed.
    const atEnd = (f <= 0 || f >= 1) && f !== lastSent.value;
    if (lastSent.value < 0 || Math.abs(f - lastSent.value) * scrubTotal >= 1 || atEnd) {
      lastSent.value = f;
      runOnJS(onJump)(f);
    }
  };

  // The pan is attached to the THUMB only (see JSX), so a grab always starts on
  // the dot — never on empty rail. We therefore track movement RELATIVE to the
  // grab point (translationY) instead of jumping to the raw touch Y: the thumb
  // stays put the instant you grab it, then follows your finger 1:1. This is the
  // Google-Photos handle feel — tapping elsewhere on the rail does nothing.
  //
  // MEMOISED, because a Gesture object is not free to replace: handing
  // GestureDetector a new one tears the native handler down and builds
  // another. This was rebuilt on every render of this component — which is
  // every keystroke in the music search field, since filtering makes a new
  // `data` — and a handler being replaced under a finger is a drag that stops
  // tracking. `data` and `inverted` are read inside the worklets, so they are
  // dependencies; everything else here is a shared value and never changes
  // identity.
  const pan = useMemo(() => Gesture.Pan()
    /**
     * ── THE GRAB ZONE ───────────────────────────────────────────────────
     *
     * Mark, 2026-12-10: "make the hitbox a bit larger so it is easier to
     * grab and slide but don't make it too much that it gets in the way and
     * is accidentally moved."
     *
     * Those two pull in opposite directions on the HORIZONTAL axis only, and
     * that is the whole design. Think about what is on each side of the
     * handle:
     *
     *   ABOVE and BELOW it is rail — nothing to hit by accident, because the
     *   strip is `box-none` and the thumb is the only target in it. Vertical
     *   slop is therefore free, and it is also the axis you MISS on: a thumb
     *   reaching for a 24pt dot lands long or short far more often than it
     *   lands left or right of a strip pinned to the screen edge.
     *
     *   LEFT of it is the grid. Every point of slop there is a point of
     *   somebody's photo that now scrubs instead of opening. That is the
     *   "gets in the way" half, and it is the one to be mean with.
     *
     *   RIGHT of it is the bezel. Slop there costs nothing and buys nothing
     *   past the first few points — the finger cannot land off-screen — so
     *   it only needs to cover the thumb's own 1pt inset and a fingertip's
     *   worth of overhang.
     *
     * So: generous vertically, modest horizontally, asymmetric. The totals,
     * against the two standards —
     *
     *   vertical    24 + 30 + 30 = 84pt   (HIG floor 44, Material 48)
     *   horizontal  24 + 26 + 14 = 64pt, of which ~50 is on screen
     *
     * — leave the handle comfortably over both minimums on the axis that is
     * hard to hit, while reaching only ~50pt in from the edge, which is just
     * over a third of one column of a three-up grid. Before this it was
     * 68 × 66; the change is +16 vertical and −4 of reach into the content.
     */
    /**
     * ON THE INDEX BAR, BIGGER. Mark, 2026-12-18: "increase the hitbox."
     *
     * Everything above is reasoned for a 24pt dot floating invisibly over
     * somebody's photographs, where reaching left costs a photo its tap. The
     * index bar is none of those things: the handle is an 18pt lens, six
     * points shorter, and what is to the LEFT of it is not content you can
     * act on — it is the bar's own swerve and then a strip of list the rail
     * is already drawn over.
     *
     * So the vertical slop roughly doubles (the axis a thumb misses on, and
     * the one with nothing but bar above and below), and the left reach goes
     * out past the swerve so a finger landing on the lump grabs it.
     *
     * The RIGHT grew with the gap. It only ever had to cover the bezel and a
     * fingertip's overhang, and at an inset of 2 that was 16. The bar now
     * stands 10pt off the edge — Mark, 2026-12-18, "so that thumb can hitbox
     * it more easily" — and 16 would have spent eight of those ten points
     * covering page the bar used to occupy, leaving less overhang past the
     * edge than before the bar moved. 24 keeps it.
     */
    .hitSlop(indexBar
      ? { top: 56, bottom: 56, left: 44, right: 24 }
      : { top: 30, bottom: 30, left: 26, right: 14 })
    .onBegin(() => {
      'worklet';
      dragging.value = 1;
      cancelAnimation(visible);
      visible.value = withTiming(1, { duration: 80 });
      startFrac.value = frac.value; // anchor to current thumb position — no jump
      startSlot.value = markIdx.value;
      dragFrac.value = frac.value;
      lastSent.value = -1;
      runOnJS(grabHaptic)();
    })
    .onUpdate((e) => {
      'worklet';
      /**
       * ── DRAGGING AN INDEX IS NOT DRAGGING A SCROLLBAR ──────────────────
       *
       * A scrollbar maps the finger to a FRACTION of the content, which is
       * what the hairline rail does below. An index maps it to a LETTER —
       * and it has to, now that the letters are evenly spaced: the two
       * disagree wherever the library is lumpy, so a proportional drag would
       * park the lens on 'M' while the list showed the G's. Dragging a third
       * of the way down a printed alphabet means "take me to the letter a
       * third of the way down the alphabet", and nothing else.
       *
       * Slots rather than pixels-to-fraction, anchored on the slot the lens
       * was on when it was grabbed, so the letter under the finger does not
       * jump on the first frame.
       */
      const S = slots.value;
      if (S.on) {
        const i = Math.min(S.n - 1, Math.max(0, Math.round(startSlot.value + e.translationY / S.step)));
        // A letter crossed under the finger: bite, and record it. At most
        // one per frame, and at most one per letter on the way down the
        // rail — the same budget the reaction's copy has always had.
        if (i !== markIdx.value) {
          markIdx.value = i;
          bite();
        }
        const vf = S.fracs[i];
        const f = inverted ? 1 - vf : vf;
        dragFrac.value = f;
        jumpThrottled(f);
        return;
      }
      const span = Math.max(1, trackH.value - THUMB);
      const startVf = inverted ? 1 - startFrac.value : startFrac.value;
      const vf = Math.min(1, Math.max(0, startVf + e.translationY / span));
      const f = inverted ? 1 - vf : vf;
      dragFrac.value = f;
      jumpThrottled(f);
    })
    .onFinalize(() => {
      'worklet';
      runOnJS(onJump)(dragFrac.value); // settle exactly where the finger left
      // Pin the thumb where the finger left it while the grid catches up and
      // re-reports its own (pixel-derived) fraction. withDelay is the timer:
      // the value stays 1 through the delay, then drops to 0 and normal
      // scroll-following resumes.
      settleFrac.value = dragFrac.value;
      settling.value = 1;
      settling.value = withDelay(SETTLE_MS, withTiming(0, { duration: 0 }));
      dragging.value = 0;
      // Straight to scheduleHide, NOT through armHide: a release must always
      // start the fade clock, even if the coalescing window happens to be
      // open. Stamp it so the first scroll frame after the release does not
      // immediately re-arm on top of this one.
      lastArm.value = Date.now();
      scheduleHide();
    // `indexBar` joins the deps because the grab zone above branches on it.
    // It is a boolean that changes only when the list's sort does, so this
    // cannot reintroduce the per-keystroke rebuild the note above is about.
    }), [scrubTotal, inverted, onJump, indexBar]);

  // ── Animated styles (all UI thread) ────────────────────────────────────
  //
  // THE GRAB SPRINGS LIVE OUT HERE, and that is the point. Both styles below
  // re-run on every frame the thumb moves — that is their job — and a
  // `withSpring(...)` written INSIDE one is therefore a fresh spring built
  // 60 times a second for a target that only changes when a finger lands or
  // lifts. Measured at 48 µs and 51 µs a call: together, 6 ms of UI-thread
  // work per second of scrolling, to animate nothing.
  //
  // A derived value re-runs only when a shared value it READS changes, so
  // these are built twice per drag — on grab and on release — and the styles
  // below just read the number the spring is currently at.
  const thumbScale = useDerivedValue(
    () => withSpring(dragging.value === 1 ? 1.45 : 1, { damping: 16, stiffness: 260 }),
  );
  const bubbleScale = useDerivedValue(
    () => withSpring(dragging.value === 1 ? 1.12 : 0.94, { damping: 18, stiffness: 240 }),
  );

  /**
   * HOW THE RAIL ARRIVES. Mark, 2026-12-18: "make the index come into the
   * page through smooth translation X in and out rather than fade in and
   * out."
   *
   * A fade is right for the hairline over the photo grid — it is barely
   * there to begin with, and a thing that is mostly transparent should
   * arrive by becoming less so. The index bar is a solid object: fading a
   * solid object in and out reads as it being switched on, where sliding it
   * reads as it coming in from the edge it lives on, which is where it
   * visibly is.
   *
   * The WHOLE strip travels, so the bar, the swerve and the readout arrive
   * as one piece. INDEX_SLIDE has to clear the furthest-left thing in it —
   * the readout, not the bar — or the index parks off screen with a letter
   * still poking into the page.
   */
  const railStyle = useAnimatedStyle(() => (indexBar
    ? { transform: [{ translateX: (1 - visible.value) * INDEX_SLIDE }] }
    : { opacity: visible.value }));

  /**
   * THE LUMP, in two layers that must not be one.
   *
   * The swell is `scaleX` on a plain box, which is the cheapest way to make
   * something grow out of an edge — and it would stretch any text inside it
   * into smears on exactly the frames you are reading it. So the shape
   * scales and the letter is its SIBLING, riding the same slot with nothing
   * but a fade. (The agenda does the same: its readout is beside the SVG
   * bay, never inside it.)
   *
   * Anchored at the bar's right edge, the way the agenda anchors its swerve
   * on the thread: for `translateX then scaleX` on a box of width W, holding
   * the right edge still needs t = (W / 2)(1 − s). Anchor it anywhere else
   * and the lump slides along the bar as it grows instead of swelling out of
   * it.
   */
  /**
   * Opening is a spring, not a ramp — it arrives with the smallest amount of
   * overshoot, which makes it feel like a part settling rather than a value
   * being set, and closing is the same spring run backwards. The agenda's,
   * exactly.
   *
   * IN ITS OWN DERIVED VALUE, which is not tidiness. A derived value re-runs
   * whenever anything it READS changes — so with the spring and the bite in
   * one expression, every frame of the bite rebuilt the drag spring, which
   * is the fault the note by `thumbScale` describes and is why the swerve
   * stuttered on a letter change instead of animating through it. Split, the
   * spring is built twice a drag and the bite is pure arithmetic over it.
   *
   * It rests CUT — at LUMP_REST_S, never at zero: the swerve is always there
   * and dragging only deepens it. That is the difference between a shape
   * that breathes and one that pops in and out, and it is what "move
   * fluidly" meant.
   */
  const lumpOpen = useDerivedValue(
    () => withSpring(dragging.value === 1 ? LUMP_DRAG_S - LUMP_REST_S : 0, LUMP_SPRING),
  );
  const lumpGrow = useDerivedValue(
    () => LUMP_REST_S + lumpOpen.value + lumpKick.value * LUMP_BITE_S,
  );
  /**
   * THE BEZEL-SIDE SWELL, which only exists with no thumb on the bar.
   *
   * Mark, 2026-12-18: "keep the notch subtle and small and on both sides
   * when there's no thumb covering it." Both halves of that are here: it
   * never grows past the resting reach, and it withdraws to nothing as the
   * front one reaches out, so the moment a finger is down the bar has one
   * tail and not two horns.
   *
   * Plain arithmetic over `lumpOpen`, deliberately — a second spring would
   * be a second thing to get out of step with the first, and the whole
   * point is that the two sides are one gesture.
   */
  const lumpBack = useDerivedValue(() => {
    const out = Math.max(0, Math.min(1, lumpOpen.value / (LUMP_DRAG_S - LUMP_REST_S)));
    return LUMP_REST_S * (1 + lumpKick.value * (LUMP_BITE / LUMP_DRAG)) * (1 - out);
  });

  /**
   * THE TRAVEL, SMOOTHED — and all three parts ride this one value.
   *
   * Mark, 2026-12-17: "let the notch translate Y smoothly at the same spot of
   * the index ref".
   *
   * `slotPos` is exact but it is not smooth: it is piecewise-linear in the
   * scroll, so its SPEED changes the instant you cross a letter. Scrolling at
   * one steady rate, the mark crawls through a two-hundred-track C and then
   * bolts across a D with four in it. The value never jumps; the lurch is all
   * in the derivative, which is exactly what a spring takes out.
   *
   * Near-critically damped on purpose: enough to smooth the change of pace,
   * stiff enough that it is not visibly behind the list. And it SETTLES on
   * the target, which is the half that matters — the notch, the lens and the
   * letter all read it, so they move as one object and come to rest exactly
   * on the index letter rather than a few points shy of it.
   *
   * This one spring IS rebuilt per scroll frame, unlike the one above, and
   * that is not the same fault: the target genuinely changes every frame, so
   * the work is work rather than waste. The cheap alternative — an
   * exponential follower driven from the reaction — stops updating the
   * moment the scroll stops and therefore parks off-target.
   */
  const slotY = useDerivedValue(() => withSpring(slotPos.value, SLOT_SPRING));

  // The same slot the lens lands on, which is the whole point: a readout
  // anchored to the letter cannot drift from the letter. Written out in both
  // styles rather than shared through a helper — a captured function has to
  // be a worklet to survive the UI thread, and two lines of arithmetic are
  // cheaper than that contract.
  const lumpStyle = useAnimatedStyle(() => ({
    transform: [
      // The profile is centred in its own box, so the box is centred on the
      // slot — that is what puts the tip exactly beside the letter. The
      // CONTINUOUS slot, so it travels while you scroll through one letter.
      { translateY: slotTop + slotY.value * slotStep - LUMP.span / 2 },
      { translateX: notchAnchor(LUMP.edgeX, LUMP.svgW, lumpGrow.value) },
      { scaleX: lumpGrow.value },
    ],
  }));

  // The bezel side, the same shape mirrored: the anchor and the scale both
  // flip, which lands `edgeX` on the bar's RIGHT edge and reaches the other
  // way. Same slot, so the bar swells as one waist rather than twice.
  const lumpBackStyle = useAnimatedStyle(() => ({
    transform: [
      { translateY: slotTop + slotY.value * slotStep - LUMP.span / 2 },
      { translateX: -notchAnchor(LUMP.edgeX, LUMP.svgW, lumpBack.value) },
      { scaleX: -lumpBack.value },
    ],
  }));

  /**
   * The callout, in two parts that are one gesture.
   *
   * IT IS PUSHED OUT BY THE TAIL, not by the spring. Driven off `lumpOpen`
   * directly — which is how it shipped — it was fully out and opaque while
   * the swerve was still 6pt from the join line, because the swerve now
   * starts at 6 and has 20 to cross before it reaches the panel at all. A
   * third of the animation was a detached tile beside a stretching tail,
   * which is the exact thing joining them was for. Measured instead as how
   * far the swerve has driven PAST the line, the panel cannot begin to show
   * until the tail is there to carry it, and the two are one object from
   * the first frame either is visible.
   *
   * The OUTER box holds the slot and the fade. It is also the clip, and that
   * is what makes the travel safe now the two pieces touch: a panel that
   * flew in from the right would spend its whole journey lapped over the
   * truncated tail, printing the 0.92-on-0.92 seam on every frame of the one
   * animation anybody watches closely. Clipped at the join line instead, the
   * panel slides out FROM the tail and can never cross it.
   *
   * The INNER one is the panel itself, and it travels its own width — so at
   * rest it is entirely behind the cut line and the assembly is just a bar
   * with a swerve, which is what it should be with no finger on it.
   */
  const calloutOut = useDerivedValue(
    () => Math.max(0, Math.min(1, (lumpGrow.value - LUMP_JOIN_S) / (LUMP_DRAG_S - LUMP_JOIN_S))),
  );
  const calloutStyle = useAnimatedStyle(() => ({
    opacity: Math.min(1, calloutOut.value / CALLOUT_FADE_AT),
    transform: [{ translateY: slotTop + slotY.value * slotStep - CALLOUT_H / 2 }],
  }));
  const calloutSlideStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: (1 - calloutOut.value) * CALLOUT_W }],
  }));

  const thumbStyle = useAnimatedStyle(() => {
    // On an index bar the handle lands on a LETTER SLOT, not on a fraction of
    // the content — the letters are evenly spaced and the lens has to sit on
    // one of them to mean anything. Inside a long section it therefore holds
    // still, which is the honest reading: you are still under that letter.
    if (indexBar) {
      return {
        transform: [
          { translateY: slotTop + slotY.value * slotStep - LENS_H / 2 },
          { scale: thumbScale.value },
        ],
      };
    }
    const vf = inverted ? 1 - frac.value : frac.value;
    return {
      transform: [
        { translateY: vf * Math.max(0, trackH.value - THUMB) },
        { scale: thumbScale.value },
      ],
    };
  });

  const bubbleStyle = useAnimatedStyle(() => {
    const vf = inverted ? 1 - frac.value : frac.value;
    const y = vf * Math.max(0, trackH.value - THUMB) + THUMB / 2;
    const clamped = Math.min(Math.max(y, 26), Math.max(26, trackH.value - 26));
    return {
      opacity: visible.value,
      transform: [
        { translateY: clamped },
        { scale: bubbleScale.value },
      ],
    };
  });

  // Count line grows in only while dragging — the compact pill stays terse.
  const countStyle = useAnimatedStyle(() => ({
    opacity: withTiming(dragging.value === 1 ? 1 : 0, { duration: 140 }),
    height: withTiming(dragging.value === 1 ? 14 : 0, { duration: 140 }),
  }));

  const labelProps = useAnimatedProps(() => ({ text: labelText.value }));
  const countProps = useAnimatedProps(() => ({ text: countText.value }));

  const chrome = dark ? '#000' : '#fff';
  const tickColor = dark ? 'rgba(255,255,255,0.45)' : 'rgba(0,0,0,0.40)';

  return (
    // box-none: the strip itself is NOT touchable, so taps/drags over empty rail
    // fall through to the photo grid underneath. Only the thumb (below) grabs.
    <View
      testID="timeline-scrubber"
      pointerEvents="box-none"
      onLayout={(e) => {
        const h = e.nativeEvent.layout.height;
        trackH.value = h;
        // Also to JS, once: the letter count is decided by how many fit.
        setRailH((prev) => (Math.abs(prev - h) >= 1 ? h : prev));
      }}
      /**
       * THE STRIP HOLDS STILL AND CLIPS; the layer inside it is what travels.
       *
       * Mark, 2026-12-18: "because we used translate X to hide the index bar
       * it is now in the middle of the tab next to music."
       *
       * Exactly right, and the reason is that this rail lives on a PAGE OF A
       * PAGER. There is no off-screen to the right of the Music page — the
       * Files page is there, butted against it — so sliding the bar out by
       * 110pt did not hide it, it posted it into the neighbour. A fade had
       * no such problem, which is why this only appeared when the fade went.
       *
       * So the travelling view is now INSIDE a stationary one that is as wide
       * as the furthest-left thing in it and clips to its own right edge. The
       * bar slides off the page it belongs to and stops existing there, which
       * is what "off screen" has to mean inside a pager.
       *
       * Only when there is an index bar: the hairline rail's bubble reaches
       * far further left than this box and does not travel at all, so
       * clipping it would cut the month label off.
       */
      style={[
        styles.strip,
        { top: topInset, bottom: bottomInset },
        indexBar && { width: INDEX_STRIP_W, overflow: 'hidden' },
      ]}
    >
    <Reanimated.View pointerEvents="box-none" style={[styles.travel, railStyle]}>
      {/* THE BACKDROP, and it has to be its own layer rather than the letter
          column's own background. The lens rides BETWEEN the two: painted
          over the black it reads as a lens, and the letters are painted over
          IT so the one you are on is not washed out. Collapse backdrop and
          letters into one view — which is how this first shipped — and the
          column's fill covers the lens completely, so the bar has an
          alphabet and no visible scroll position at all.

          Sized from the width the letters measured, so it is still the
          content that decides how wide the bar is. */}
      {indexBar ? (
        <View pointerEvents="none" style={[styles.indexBackdrop, { width: barW }]} />
      ) : (
        <View pointerEvents="none" style={[styles.rail, { backgroundColor: dark ? 'rgba(255,255,255,0.18)' : 'rgba(0,0,0,0.14)' }]} />
      )}

      {/* Year milestones — the hairline rail's form. The index bar prints its
          marks after the thumb instead; see below. */}
      {!indexBar && marks.map((m) => (
        <View key={m.year} pointerEvents="none" style={[styles.tickRow, { top: `${m.frac * 100}%` }]}>
          <Text style={[styles.tickText, { color: tickColor }]}>{m.year}</Text>
          <View style={[styles.tickDash, { backgroundColor: tickColor }]} />
        </View>
      ))}

      {/* THE LUMP — the index bar's readout, swelling out of the bar's side
          at the letter you are on. Drawn BEFORE the handle and the letters,
          so the lens still sits on top of it and the alphabet is never
          covered by the thing that is supposed to be pointing at one of its
          letters. Same fill as the bar: the two merge into one silhouette.

          Its sibling text follows: scaling the shape would smear any letter
          inside it. */}
      {indexBar ? (
        <>
          {/* The swerve. Its box sits with the profile's own edge ON the
              bar's left edge, and the bay is carried `pad` past it so the
              two fills overlap and leave no hairline seam. Filled in the
              bar's colour: the agenda fills the same path with the page's
              and gets a cut — the inverse, which is what was asked for. */}
          {/* THE CUT LINE, and the backstop at the bar's ends.
              Its LEFT edge is the panel's right edge, so a swerve pushed
              past it comes off flat exactly where the panel takes over —
              see JOIN_X. That is the whole join: no gap to read as two
              shapes, no overlap to print a seam.
              Top and bottom it still clips to the bar's run, which is now
              only a backstop: INDEX_PAD_V gives the swerve a full shoulder
              of room at 'A' and 'Z', so there is nothing left to cut off
              the end unless the rail is shorter than the whole alphabet
              needs. Clamping its position instead would decouple it from
              the letter, which is the mismatch this all started with.
              It reaches LUMP_BACK past the bar on the bezel side too, for
              the resting swell there — and no further, so that swell can
              never print on the bezel however the bar measures. */}
          <View
            pointerEvents="none"
            style={[
              styles.lumpClip,
              { right: INDEX_RIGHT - LUMP_BACK, width: barW + JOIN_X + LUMP_BACK, borderRadius: barW / 2 },
            ]}
          >
            <Reanimated.View
              pointerEvents="none"
              style={[styles.lump, { right: barW + LUMP_BACK - LUMP.pad }, lumpStyle]}
            >
              <Svg width={LUMP.svgW} height={LUMP.span}>
                {/* Closed ON the edge, with NO overset into the bar. The
                  agenda laps its bay a point past its band because that fill
                  is opaque page-colour; this one is the bar's own
                  translucent black, so a lapped point composites 0.92 over
                  0.92 and prints as a dark seam straight down the bar — it
                  did, and it was the one thing that looked wrong at this
                  size. The two abut exactly: the box is placed so its edgeX
                  lands on the bar's left edge, so there is nothing to lap. */}
              <Path d={LUMP.bayD(LUMP.edgeX)} fill={BAR_FILL} />
              </Svg>
            </Reanimated.View>
            {/* THE SAME SWELL ON THE BEZEL SIDE, and the same reasoning
                about laps: `left` here is the mirror of the `right` above,
                so after the flip its edgeX lands exactly on the bar's right
                edge and abuts it. One more static SVG and one more style of
                three numbers; it is scaled to nothing while dragging rather
                than unmounted, so the React tree never changes under a
                finger. */}
            <Reanimated.View
              pointerEvents="none"
              style={[styles.lump, { left: barW + JOIN_X - LUMP.pad }, lumpBackStyle]}
            >
              <Svg width={LUMP.svgW} height={LUMP.span}>
                <Path d={LUMP.bayD(LUMP.edgeX)} fill={BAR_FILL} />
              </Svg>
            </Reanimated.View>
          </View>
          {/* THE CALLOUT — the reading thrown clear of the hand, and the far
              end of the one silhouette. Its right edge IS the cut line the
              clip above makes, so the swerve runs into it rather than
              pointing at it from across a gap. The outer box is the clip the
              panel slides out of; the panel inside carries the fill and the
              letter. */}
          <Reanimated.View
            pointerEvents="none"
            style={[styles.callout, { right: INDEX_RIGHT + barW + JOIN_X }, calloutStyle]}
          >
            <Reanimated.View style={[styles.calloutPanel, calloutSlideStyle]}>
              <AnimatedTextInput
                editable={false}
                defaultValue=""
                animatedProps={labelProps}
                style={styles.calloutLetter}
                underlineColorAndroid="transparent"
              />
            </Reanimated.View>
          </Reanimated.View>
        </>
      ) : null}

      {/* Floating month bubble — the hairline rail's readout, a GP-style pill
          left of the thumb. The index bar has the lump above instead. */}
      {!indexBar && (
      <Reanimated.View pointerEvents="none" style={[styles.bubble, bubbleStyle]}>
        <AnimatedTextInput
          editable={false}
          defaultValue=""
          animatedProps={labelProps}
          style={styles.bubbleLabel}
          underlineColorAndroid="transparent"
        />
        <Reanimated.View style={countStyle}>
          <AnimatedTextInput
            editable={false}
            defaultValue=""
            animatedProps={countProps}
            style={styles.bubbleCount}
            underlineColorAndroid="transparent"
          />
        </Reanimated.View>
      </Reanimated.View>
      )}

      {/* Thumb — the ONLY touch target. Grab the dot to scrub; it's interactive
          only while the rail is revealed (railActive), so the idle rail never
          steals taps from the photos beneath it. */}
      <GestureDetector gesture={pan}>
        <Reanimated.View
          pointerEvents={railActive ? 'auto' : 'none'}
          /**
           * An index rail is a SLIDER, and it had nothing: no role, no name,
           * no way to move it without a drag. `adjustable` is the standard
           * answer on both platforms — VoiceOver reads it as a slider and
           * offers swipe up/down, TalkBack the same — and the increment and
           * decrement below step by one GROUP, which is the unit the rail is
           * an index OF. A percentage step would be a scrollbar; this is an
           * index, and "the next month" is the thing somebody wants.
           */
          accessible
          accessibilityRole="adjustable"
          accessibilityLabel="Scrub the list"
          accessibilityActions={A11Y_ACTIONS}
          onAccessibilityAction={onA11yAction}
          style={[
            indexBar ? styles.lens : styles.thumb,
            indexBar
              // Inset one point inside the bar, whatever the bar measured
              // itself to be.
              ? { width: Math.max(0, barW - 2), right: INDEX_RIGHT + 1 }
              : { backgroundColor: accent, borderColor: chrome },
            thumbStyle,
          ]}
        />
      </GestureDetector>

      {/* ── THE BAR, which IS the alphabet ───────────────────────────────────
          ONE View: the black backdrop is the column the letters lay out in.
          That is what makes it measure itself — an absolutely-positioned box
          with only `right` set takes its CONTENT's width, so the bar comes out
          exactly as wide as the widest letter plus its padding, at whatever
          font scale the phone is set to. It was a hardcoded 22 before, which
          was a number that happened to look right once.

          `space-between` is the other half of Mark's note: evenly spaced
          letters CANNOT collide. The proportional placement this replaces put
          each letter where its tracks began, which reads well on an even
          library and piles J through S into nine points on a real one.

          LAST in the tree, after the handle, because the lens is a
          translucent capsule riding inside the bar — drawn over the letters it
          would wash out the one letter that matters, the one you are on.
          `pointerEvents="none"`, so the handle underneath still takes the
          drag. Black in both themes on purpose: it is not a surface, it is a
          control laid over one, and thin white type wants the same backdrop in
          either mode. */}
      {indexBar ? (
        <View
          pointerEvents="none"
          style={styles.indexColumn}
          onLayout={(e) => {
            const w = e.nativeEvent.layout.width;
            setBarW((prev) => (Math.abs(prev - w) >= 1 ? w : prev));
          }}
        >
          {marks.map((m) => (
            // One line, always: a wrapped letter would shunt every letter
            // below it off the slot that is its whole meaning.
            <Text key={m.year} testID="scrubber-index-letter" numberOfLines={1} style={styles.indexLetter}>
              {m.year}
            </Text>
          ))}
        </View>
      ) : null}
    </Reanimated.View>
    </View>
  );
};

const styles = StyleSheet.create({
  // The layer that slides. Fills the strip, so every `right:` inside it is
  // still measured from the screen edge exactly as before.
  travel: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 0,
    right: 0,
  },
  strip: {
    position: 'absolute',
    right: 0,
    width: RAIL_W,
    zIndex: 60,
  },
  rail: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    right: 8,
    width: 3,
    borderRadius: 2,
  },
  // The black bar itself. Its WIDTH is the one the letters measured — see the
  // JSX — and its fill is shared with the lump, which is what lets the swell
  // merge into it. See BAR_FILL.
  indexBackdrop: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    right: INDEX_RIGHT,
    borderRadius: 999,
    backgroundColor: BAR_FILL,
  },
  // The letters, and the thing that MEASURES. No width and no fill: with only
  // `right` set it takes its content's width, which is the auto-sizing, and
  // it is transparent so the lens underneath shows through.
  indexColumn: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    right: INDEX_RIGHT,
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: INDEX_PAD_V,
    paddingHorizontal: INDEX_PAD_H,
  },
  indexLetter: {
    // A FIXED line box, because the lens's travel is computed from it (see
    // slotStep). Letting the font decide would drift the lens off the letters
    // by a point per slot, which compounds all the way down the bar.
    height: LETTER_H,
    lineHeight: LETTER_H,
    textAlign: 'center',
    fontSize: 9.5,
    // THIN, as asked — and it genuinely is: utils/fonts maps 300 to
    // Figtree_300Light, which is loaded. fontWeight alone would have drawn
    // regular and looked like the ask was ignored.
    fontWeight: '300',
    letterSpacing: 0.2,
    // Not pure white: at 9.5pt light on black, #fff shimmers. A hair under it
    // reads as clean thin type while staying well past AA on this backdrop.
    color: 'rgba(255,255,255,0.88)',
  },
  // Spans the bar's run exactly; reaches left as far as the join line —
  // which is what cuts the swerve off square where the panel takes over —
  // and right as far as the bezel-side swell needs. Which is why it cannot
  // be the bar itself. `right`, width and radius are all set per render
  // from the measured bar; see the JSX.
  lumpClip: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    overflow: 'hidden',
  },
  // The swerve's box. No fill of its own and no radius — the shape is the
  // SVG path inside it. `right` is set per render from the measured bar.
  lump: {
    position: 'absolute',
    top: 0,
    width: LUMP.svgW,
    height: LUMP.span,
  },
  // The callout's box, which paints nothing: it is the slot, the fade and
  // the clip the panel comes out of. `right` is set per render so its right
  // edge lands on the join line — see JOIN_X.
  callout: {
    position: 'absolute',
    top: 0,
    width: CALLOUT_W,
    height: CALLOUT_H,
    overflow: 'hidden',
  },
  // The panel. Same fill as the bar and the swerve, because the three are
  // one shape while a finger is down. Rounded on the reading side and
  // near-square where the tail joins it; see CALLOUT_R_JOIN.
  calloutPanel: {
    width: CALLOUT_W,
    height: CALLOUT_H,
    borderTopLeftRadius: 9,
    borderBottomLeftRadius: 9,
    borderTopRightRadius: CALLOUT_R_JOIN,
    borderBottomRightRadius: CALLOUT_R_JOIN,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: BAR_FILL,
  },
  calloutLetter: {
    color: '#FFFFFF',
    // Up with the panel. "Expand the letter" is the ask it answers, and the
    // reason behind the ask is that it is read at arm's length with a thumb
    // beside it, which is the worst condition any type in the app is read in.
    fontSize: 18,
    // THIN, like the alphabet it is reading off. At 700 it was the heaviest
    // thing on the page beside a bar of 300-weight letters — the one place
    // the index stopped looking like itself. utils/fonts maps this to
    // Figtree_300Light, so it is a genuinely lighter face and not a synthetic
    // weight iOS would refuse to make.
    fontWeight: '300',
    padding: 0,
    margin: 0,
    width: CALLOUT_W,
    textAlign: 'center',
  },
  // The scroll position, consolidated INTO the bar: a translucent lens over
  // the letter you are on, rather than a second object travelling beside the
  // letters. No border and no shadow — both would make it furniture again.
  // Width and `right` come from the measured bar; see the JSX.
  lens: {
    position: 'absolute',
    top: 0,
    height: LENS_H,
    borderRadius: LENS_H / 2,
    backgroundColor: 'rgba(255,255,255,0.26)',
  },
  tickRow: {
    position: 'absolute',
    right: 0,
    marginTop: -6,
    flexDirection: 'row',
    alignItems: 'center',
  },
  tickText: {
    fontSize: 9,
    fontWeight: '700',
    marginRight: 4,
    fontVariant: ['tabular-nums'],
  },
  tickDash: {
    width: 7,
    height: 2,
    borderRadius: 1,
  },
  thumb: {
    position: 'absolute',
    right: 1,
    top: 0,
    width: THUMB,
    height: THUMB,
    borderRadius: THUMB / 2,
    borderWidth: 2,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.3,
    shadowRadius: 4,
    elevation: 5,
  },
  bubble: {
    position: 'absolute',
    right: RAIL_W - 2,
    top: -22,
    alignItems: 'flex-end',
    paddingVertical: 8,
    paddingHorizontal: 16,
    borderRadius: 22,
    backgroundColor: 'rgba(18,18,18,0.94)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.18)',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.35,
    shadowRadius: 8,
    elevation: 6,
  },
  bubbleLabel: {
    color: '#fff',
    fontSize: 16,
    fontWeight: '800',
    letterSpacing: 0.3,
    padding: 0,
    margin: 0,
    // Sized to fit the widest month name ("September" at 16px/800 + spacing).
    // A right-aligned single-line TextInput clips its content when it overflows,
    // so the field must always be at least as wide as the longest label.
    minWidth: 112,
    textAlign: 'right',
  },
  bubbleCount: {
    color: 'rgba(255,255,255,0.6)',
    fontSize: 11,
    fontWeight: '600',
    padding: 0,
    margin: 0,
    minWidth: 112,
    textAlign: 'right',
  },
});

export default memo(TimelineScrubber);
