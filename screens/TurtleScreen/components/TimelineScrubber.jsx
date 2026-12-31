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
import React, {
  memo, useCallback, useEffect, useMemo, useRef, useState,
} from 'react';
// TextInput is not a field here: the month label is an Animated TextInput
// driven by the ReText pattern, so the worklet can write it without a React
// render. It never carries a placeholder.
// `Animated` (RN's own, not Reanimated) is here for the line's HEAD, whose
// motion is the list's own native scroll node and has to be that same node
// or the line's top edge and the row it sits on disagree by a frame — and
// under a busy JS thread by much more than that. See headStart.
import { Animated as RNAnimated, PixelRatio, Platform, StyleSheet, Text, TextInput, Vibration, View } from 'react-native';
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
import { LinearGradient } from 'expo-linear-gradient';
import Svg, { Defs, LinearGradient as SvgGradient, Path, Stop } from 'react-native-svg';
// The agenda's swerve, solved once and shared. See the LUMP block below.
import notchGeometry, { notchAnchor } from '../../../utils/notchProfile';
import { rideNode } from '../../../utils/railRide';
import { snapPixel } from '../../../utils/snapPixel';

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
 * ── THE INDEX RAIL, over a LIST ────────────────────────────────────────────
 *
 * Mark, 2026-12-17: "make the index sidebar for music be the alphabet in thin
 * white letters in a black backdrop index bar and consolidate the scroll bar
 * to match its theme." Then, 2026-12-27: "match exactly the design for the
 * alphabet index ruler to match exactly the design style of the recent index
 * bar but place the reference letters next to the ruler with the alphabet
 * letters."
 *
 * The rail's other dress, and for ten days it was TWO dresses: a 21pt slab of
 * near-black with the alphabet printed down it when the list was sorted A→Z,
 * a hairline with a sliding thumb when it was sorted by date. Switching the
 * sort changed what the scrollbar WAS, which is more than a sort is allowed
 * to do, and the slab was only ever a backdrop — thin white type needs a
 * surface, and that surface is what made the rail furniture.
 *
 * ONE object now, and it is the line's: a hairline on the bezel, a 2pt track
 * with a thumb sliding on it, a swerve that opens out of the line under a
 * finger, and a reading thrown clear of the hand. Sorted A→Z it prints the
 * alphabet BESIDE that — a ruler and its scale, the letter level with the
 * thumb being the letter you are on.
 *
 * "Consolidate the scroll bar" survives all of it, and is the reason this is
 * one component rather than two: the letters and the scroll position are not
 * separate furniture. The thumb travels in LETTER SLOTS, so the index and the
 * scrollbar are one object rather than two sharing an edge.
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
 * It is also free distance for everything the bar carries out to its left,
 * which is the other half of the same note.
 *
 * 18 now, from 10. Mark, 2026-12-18: "can you push it further out from the
 * edge … because it doesn't register easily (hitbox is hard to come by with
 * finger on edge)." The grab zone is 72pt wide either way — it is hitSlop
 * off the lens and has never been the bar's width — but at an inset of 10
 * THIRTEEN of those points fell off the screen, and the rest of its right
 * half lay in the outermost strip, which is where a fingertip lands least
 * reliably and where the pager is also watching for a swipe. Moving the bar
 * in moves the whole target in: the same 72pt, with 5 wasted instead of 13
 * and its middle somewhere a thumb actually settles.
 *
 * 8 now, from 18. Mark, 2026-12-25, of the music rows: "make the three dots
 * and the timestamp for the tracks be on the right side of the tracks closer
 * to the edge", then 12pt. There is only one right edge and the rail and the
 * row's controls were both asking for it — the rows stood 46pt off because
 * INDEX_GRAB_W had to cover a bar that started 18pt in. Bringing the bar out
 * is what buys the rows those 12 points; the grab came in with it (see
 * INDEX_GRAB_W), so the target still covers the bar exactly as before.
 *
 * 8 is the FLOOR, not a free number: at 2 the bar sits on a rounded phone's
 * curve, which is the one place a thumb cannot land squarely, and the scan
 * pins it.
 *
 * 36 now, and the other way about. Mark, 2026-12-26: "make it 36pt and make
 * its hitbox be 48 but let the triple dots be more to the right even if it
 * oversets from underneath the scroll line."
 *
 * Which settles the fight the last three passes were losing: the rail and
 * the row's controls were both trying to own the same edge, and every
 * compromise cost one of them. They are no longer stacked — the ROW takes
 * the edge (12pt, see MusicVault's ROW_EDGE_PAD) and the BAR stands off it
 * far enough to sit INBOARD of the dots, so the dots poke out from under it
 * rather than being held away from it.
 *
 * The bar is therefore drawn over the row's duration text where the two
 * meet. That is the "even if it oversets", and it is a decision rather than
 * an oversight.
 *
 * ── AND THEN THE SLAB WENT AWAY ALTOGETHER ───────────────────────────────
 *
 * Mark, 2026-12-27: "match exactly the design for the alphabet index ruler
 * to match exactly the design style of the recent index bar but place the
 * reference letters next to the ruler with the alphabet letters."
 *
 * So there is ONE dress now, and it is the line's: a hairline on the bezel,
 * a 2pt track with a sliding thumb on it, a swerve that opens under a
 * finger, a readout thrown clear of the hand. Sorting A→Z no longer changes
 * what the scrollbar IS — it prints an alphabet BESIDE it, the way a ruler
 * carries its scale beside the edge it measures. See LETTER_LANE.
 *
 * This number survives the slab because it was never only the slab's: it is
 * where the RULER is held (INDEX_GRAB_RIGHT) and where its track runs
 * (HANDLE_LANE). Both of those were tuned against a thumb and are unchanged
 * by the alphabet moving off the bar.
 */
const INDEX_RIGHT = 36;
/**
 * …and the drawn line is on the bezel, in BOTH orders now.
 *
 * Mark, 2026-12-26: "make the edge scroll line for index be all the way to
 * the right edge […] the notch should come out from the total right edge."
 *
 * 0, flush: Mark, 2026-12-26, "make the notch edge be flush with the right
 * edge". It was 2 for a day on my own reasoning that a hairline would be
 * half-lost to a rounded phone's curve — he has the phone and says
 * otherwise, and the notch swelling off the very edge is the shape he is
 * after.
 *
 * It used to be half of a two-dress argument — the lettered panel sat
 * inboard at INDEX_RIGHT and only the line came out here. The panel is
 * gone (see above), so the indicator is simply on the edge it indicates,
 * always, and nothing about the sort moves it.
 */
const INDEX_LINE_RIGHT = 0;
/**
 * THE HANDLE ON THE LINE — the grab, made visible.
 *
 * Mark, 2026-12-26: "on scroll put a placeholder handle to grab and scroll
 * (on the left of the notch)." It answers the gap I flagged when the line
 * moved to the bezel: what you drag stayed at INDEX_RIGHT while the thing
 * you could SEE went to the edge, so the rail was asking to be grabbed
 * somewhere it had drawn nothing.
 *
 * So it sits at INDEX_RIGHT — the near edge of the grab strip, and the
 * same place the alphabet panel occupies in the other dress. Both dresses
 * are therefore grabbed in one spot, which is what 2026-12-18 asked for;
 * this just stops the line's dress being the one that keeps it a secret.
 *
 * NOT the dot that was removed ("when there's no thumb remove the ball on
 * the index"). That one rode the bar as a POSITION mark and competed with
 * the readout. This is a grab, off the bar entirely, and it lives in the
 * travelling layer so it fades in with the rail on scroll and leaves with
 * it — which is the "on scroll" half of the ask.
 *
 * ── AND IT IS ITS LENGTH, NOT A DIAMETER ─────────────────────────────
 *
 * Mark, 2026-12-27: "let the scroll handler dot be the width of the rail."
 *
 * It was a 26pt circle on a 2pt track, which is a ball resting against a
 * line rather than a thing that slides along one — and 26pt of it is 26pt
 * of the page it is parked over, which is how it came to be sitting on
 * top of its own readout. A scrollbar's thumb is the width of its track;
 * that is what makes the pair read as one control. So the width is the
 * TRACK's (HANDLE_W), this number is how LONG it grows under a thumb, and
 * the growth is scaleY alone — see handleStyle.
 */
const HANDLE_D = 26;
/**
 * …and 26 is the size it reaches UNDER A THUMB, not the size it sits at.
 *
 * Mark, 2026-12-26: "let the scroll dot handler be a small dot that gets
 * bigger on drag so that it looks sleek."
 *
 * Which retires the square-with-a-radius of the same morning (HANDLE_R was
 * 9, the dock pill's own ratio) for the reason the lens is a capsule and
 * not a tile: 26pt is the right size for something you are HOLDING and far
 * too much furniture for something that is only saying where you are — and
 * it was wearing its holding size the whole time the list scrolled, parked
 * over a row of track titles. Small at rest it is a scroll position; big
 * under a finger it is a grip. One object, two jobs, and the growth is what
 * says which one is happening.
 *
 * A DOT, so the growth costs nothing to draw: `borderRadius: HANDLE_D / 2`
 * is a circle at every scale, where a fixed 9pt corner on a shrinking box
 * is a different shape at each end of the travel.
 *
 * 10 is a dot on a 2pt track — read at a glance, and small enough that the
 * duration it is drawn over is still legible past it.
 */
const HANDLE_DOT = 10;
/**
 * …and it is LAID OUT LONG AND SCALED SHORT, so a drag lengthens it rather
 * than inflating it. scaleY ONLY (see handleStyle): a plain `scale` would
 * take the width with it and the thumb would be thinner than its own track
 * at rest, which is the thing this is no longer allowed to be.
 */
const HANDLE_REST_S = HANDLE_DOT / HANDLE_D;
/**
 * THE TRACK THE HANDLE RUNS ON. Mark, 2026-12-26: "make the scroll handler
 * drag be on a thin rail".
 *
 * Without it the handle is a chip floating in the middle of a row — it
 * reads as something stuck to the list rather than as something that
 * slides, and there is nothing on screen saying how far it can go. A
 * hairline behind it turns it into a scrollbar: the travel is visible, so
 * the position means something.
 *
 * Thin on purpose, and the thumb is now exactly as thin — one lane, one
 * width, the thumb a darker stretch of the line it is on rather than a
 * ball resting against it. It is NOT the bezel line: that one is the
 * index's own mark and stays flush at the edge (INDEX_LINE_RIGHT).
 */
const HANDLE_RAIL_W = 2;
/** The thumb's width IS the track's. See HANDLE_D for the day that changed. */
const HANDLE_W = HANDLE_RAIL_W;
/**
 * …and where that lane runs: 12pt in from the grab's edge, which is where
 * the 26pt chip used to centre it. The chip is gone and the arithmetic
 * that placed it with it, but the LINE has not moved — it is the thing on
 * screen, and nothing about this change is supposed to shift it.
 */
const HANDLE_LANE = INDEX_RIGHT + 12;
/**
 * ── AND THE ALPHABET STANDS BESIDE THE RULER ─────────────────────────────
 *
 * Mark, 2026-12-27: "place the reference letters next to the ruler with the
 * alphabet letters."
 *
 * The letters were ON the bar for ten days, which is what made the bar a
 * 21pt slab of black: the fill was never the design, it was the backdrop
 * thin white type needed. With the ruler matching the recent one, the
 * letters have nowhere to be printed and want none — they are the scale
 * beside a rule, read against the thumb that slides on it.
 *
 * INBOARD of the track, which is the only side free. Outboard of it the
 * row's ⋯ sits at 12 → 36 (MusicVault's ROW_EDGE_PAD + MORE_BTN_W), so
 * letters out there would be printed on a button. Two points off the
 * track's inner edge, and the column carries INDEX_PAD_H either side of
 * the glyph on top of that.
 *
 * It is inside the grab strip (36 → 84), which is the half that makes it an
 * index rather than a decoration: you put your thumb on the letter you want
 * and the list goes there.
 */
const LETTER_LANE = HANDLE_LANE + HANDLE_RAIL_W + 2;
/**
 * The ruler's ink, and the lump's. ONE value: the swell only reads as the
 * line bulging — rather than as a shape parked against it — while the two
 * are exactly the same colour.
 *
 * Near-black rather than #000 so it reads as a control sitting ON the page in
 * light mode instead of a cut-out hole in it, and so it stays distinct from a
 * true-black dark page (see the DARK MODE IS NOT TRUE BLACK rule in
 * docs/STYLE-RULES).
 *
 * OPAQUE, and it is the only fill left. The slab's was rgba(…,0.92) — a
 * 21pt block of black wants to let a little of the page through, one
 * physical pixel of line does not, and two translucent fills overlapping
 * (the swerve on the line) print the seam the bay was shaped to avoid.
 */
const LINE_FILL = '#0C0C0D';
/** …and the same colour at nothing, for the ramps at either end. */
const LINE_FILL_OUT = `${LINE_FILL}00`;
/**
 * The alphabet column has NO WIDTH of its own. Mark, 2026-12-17: "adjust the
 * index bar width so it auto resizes to its appropriate width".
 *
 * It was 22pt because 22 looked about right for a letter, which is the kind
 * of number that is wrong on the next font scale and silently clips somebody
 * reading at 1.4×. An absolutely-positioned View with only `right` set takes
 * its CONTENT's width, so the column measures itself and this is the air
 * either side of the glyph.
 */
const INDEX_PAD_H = 5;
/**
 * …with a FLOOR, so the lane the rows keep clear does not breathe with the
 * glyph. 21 is what the alphabet measures to at the default font scale; at
 * larger ones the column grows past it and takes a little more of the page.
 */
const BAR_MIN_W = 21;
/**
 * How far the rail reaches in from the screen edge, for the ONE caller that
 * has to lay out around it.
 *
 * Exported because the music rows share this edge: the ⋯ is outboard of
 * everything here and needs no help, and the duration — which used to be
 * drawn straight through by the slab — keeps a lane past the letters. See
 * MusicVault's DUR_LANE.
 *
 * The floor, not the measured width — a measured value would mean the rows
 * relayout as the letters settle.
 */
export const INDEX_BAR_REACH = LETTER_LANE + BAR_MIN_W;
/**
 * …and the RULER's own reach, which is its track. Anything that must clear
 * the rail takes the max of the two: the alphabet is only printed in one
 * order, and the lane must not change when the sort does.
 */
export const INDEX_HANDLE_REACH = HANDLE_LANE + HANDLE_RAIL_W;
/**
 * …and the drawn line is SLIM. Mark, 2026-12-18: "thin out the bar if it is
 * the dates", then "thin it out more".
 *
 * A 21pt slab of black down the whole page with nothing printed on it is a
 * lot of furniture for a scroll position — the width was only ever earned
 * by the letters, and with no letters it is unearned. It went 21 → 10 → 7 →
 * 4 over three looks at it ("really thin" was the last of them), and 4 is a
 * LINE with a swerve on it for where you are.
 *
 * It is the whole rail's width now, in both orders (2026-12-27). The
 * letters never paid for it — they paid for a BACKDROP, and they do not
 * have one any more.
 *
 * Nothing about touching it changes with the width. The target is a 48pt
 * view (`styles.grab`) and always was going to have to be — see the note
 * on it in the JSX. That is what makes a hairline reasonable at all.
 */
const BAR_LINE_W = StyleSheet.hairlineWidth;
/**
 * …and the swerve lifts toward its tip. Mark, 2026-12-18: "see if you can
 * give it a slight gradient."
 *
 * Two stops, right to left: the bar's own colour exactly where the two
 * meet, and this at the nose. The direction is not a choice — the join is
 * an abutment of two fills, so the stop AT the edge has to be the bar's
 * colour or the gradient prints the seam three passes went into removing.
 * Lifting rather than deepening because a tip that darkens reads as a
 * shadow UNDER the bar, and this is the part standing out of it.
 */
const LUMP_TIP = '#2E2E31';
/**
 * WHERE YOU ARE, WHEN NOTHING IS BEING DRAGGED: nothing, until a month
 * changes under you.
 *
 * Mark, 2026-12-18: first "keep it as a dot", then "when there's no thumb
 * remove the ball on the index, and on change of timeline index mark let it
 * show the date timeline mark — the same one the thumb over would have
 * shown — only on index mark delta though."
 *
 * So the line carries no permanent mark at all. Scrolling, the readout
 * itself appears for a moment each time you cross into a new month and
 * then goes; a mark that is always there is a thing to read, and a mark
 * that appears exactly when the answer changes IS the answer.
 *
 * The three numbers are a flash, not an animation: up fast enough to catch
 * the crossing, held long enough to read a date, and gone. Crossings
 * restart it, so it simply stays up through a run of months and fades once
 * you settle.
 */
const FLASH_IN_MS = 110;
const FLASH_HOLD_MS = 600;
const FLASH_OUT_MS = 260;
/**
 * How wide the rail's touch target is, and where it starts.
 *
 * It must COVER WHAT IT TARGETS and then some: the track at 48 → 50 and,
 * when the list is sorted A→Z, the alphabet at 52 → 73. The scan pins the
 * relation rather than the number, because the two cannot be moved apart.
 *
 * 48 (Mark, 2026-12-26), which is Material's minimum and over the HIG's 44
 * — the most generous this has ever been. It can afford to be, because the
 * strip no longer has to share the edge with a row's ⋯ button.
 *
 * AND IT IS NOT PINNED TO THE SCREEN EDGE. A 48pt strip measured from the
 * bezel would reach 48 and stop just short of the track it is the target
 * for; anchored at 36 it runs 36 → 84 and covers the track, the letters and
 * air on both sides of them.
 */
const INDEX_GRAB_W = 48;
/**
 * …so the strip starts OUTBOARD of the ruler and grows INWARD from it.
 *
 * A target that does not cover the thing it targets is not a target, and
 * that relation is what the scan pins — not either number on its own.
 *
 * INWARD IS THE CHEAP DIRECTION, AND IT USED TO BE THE DEAR ONE. The old
 * note by the hitSlop says to be mean leftward because every point there is
 * a point of content that scrubs instead of opening — written when the only
 * thing outboard of the rail was bezel. Outboard is where the row's ⋯ lives
 * now, so spending the width there would bury a real button under a strip
 * that takes a tap. Inward it costs the duration text, which is not a
 * control and keeps a lane of its own anyway (DUR_LANE).
 *
 * It does NOT follow the line out to the bezel: the hairline is an
 * INDICATOR, and what you hold is the lane the thumb and the letters share.
 * Mark, 2026-12-18: "make the index side scroller the same between
 * different index arrangements."
 */
const INDEX_GRAB_RIGHT = INDEX_RIGHT;
/** The letter's line box. Fixed, because the slot travel is computed from it. */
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
/**
 * …and that is ALL it is, under a thumb as well. Mark, 2026-12-18: "on thumb
 * over let the notch be subtle, and don't let its end taper cut off."
 *
 * It had been opening to 26 to cross the page and run into the letter panel,
 * which made it a wedge rather than a swerve and — because the join was a
 * CUT at the panel's edge — stood its nose off square. Both are the same
 * decision undone. The panel stands off on its own again (see CALLOUT_GAP),
 * so nothing has to be crossed and nothing has to be cut, and the swerve
 * goes back to the agenda's own multipliers: always lightly there, deepening
 * by a third under a finger, a nip on each letter. 6 → 7.9 → 9.3.
 */
const LUMP_OPEN_S = 1.32;   // NOTCH_OPEN_S
const LUMP_BEAT_S = 0.23;   // NOTCH_BEAT_S
/** The deepest it ever reaches — what the panel has to stand clear OF. */
const LUMP_MAX_REACH = LUMP_REST * (LUMP_OPEN_S + LUMP_BEAT_S);
/**
 * The profile is SOLVED AT THE DEEPEST IT EVER GOES, so that every state is
 * a scale DOWN from it. That is not tidiness.
 *
 * The swell is `scaleX` on a view holding an SVG, and an SVG on iOS is a
 * layer with a bitmap in it drawn at its LAYOUT size — a transform does not
 * redraw it, it resamples it. Solve it at the RESTING depth and every frame
 * of the open is a magnified bitmap with soft, fuzzy flanks, on the one
 * shape the whole control is made of. Solved at the top of its travel —
 * the open, the bite, and the open spring's single ~14% overshoot — nothing
 * is ever magnified.
 *
 * `tipR` and `filletR` are then set to hold shoulderY at the 41 it has been
 * all along, so the RESTING silhouette is the one already on Mark's phone:
 * this pass is about the thumb state and should change nothing else. They
 * are bigger numbers than the agenda's 9 and 30 for the same reason they
 * were before — against a 10pt depth rather than its 6.5, the ratios are
 * what carry across, and these are 1.3 and 7.6 of the depth.
 */
const LUMP_MAX = Math.ceil(LUMP_REST * (1 + 1.14 * (LUMP_OPEN_S - 1) + LUMP_BEAT_S));
const LUMP = notchGeometry({ depth: LUMP_MAX, tipR: 13, filletR: 76, span: 86, pad: 2 });
/** Where the swerve gets to under a thumb, and its nip — see `lumpGrow`. */
const LUMP_DRAG_S = (LUMP_REST * LUMP_OPEN_S) / LUMP_MAX;
const LUMP_BITE_S = (LUMP_REST * LUMP_BEAT_S) / LUMP_MAX;
/**
 * How much room each side of the bar needs inside the clip.
 *
 * It has to clear the deepest reach with slack — the clip is the only
 * thing that could cut the nose off, and a cut nose is what the pass
 * before last was undoing. There is no BACK any more: the swerve is on one
 * side, which is the left.
 */
const LUMP_FRONT = Math.ceil(LUMP_MAX_REACH) + 3;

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
 * ── SEPARATE, WHICH IS WHERE THIS ENDED UP ────────────────────────────────
 *
 * It was joined to the swerve for a few hours on 2026-12-18 — "let the notch
 * extend out to the edges of the letter panel … so the design looks
 * unified" — and the join worked, in that there was no gap and no seam. What
 * it cost was the swerve: to cross the page the notch had to open to 26,
 * which is a wedge and not a swerve, and the join itself was a CUT, so the
 * tail stood off square where the panel began. Mark, on seeing it: "on thumb
 * over let the notch be subtle, and don't let its end taper cut off, and let
 * the letter panel overlay be a margin out not touching the notch."
 *
 * So the pieces are separate again, and the reasoning for it is the same as
 * it was the first time: merged, the panel has to be the bar's colour and
 * drags the whole silhouette out into the page. Detached, it can come and go
 * with the finger while the bar holds still — and the swerve is free to stay
 * a swerve.
 */
// 34 × 26. It went 44 × 40 → 34 × 30 → 30 × 22 on "let the letter next to it
// and overlay be thinner" and "less in height to match the notch style
// better", and comes back up a size on "expand the letter and notch".
//
// Both moves were the same rule, which is that the panel is sized against
// the SWERVE and not against the letter: a tile nearly as tall as it is wide
// reads as a different kind of object parked next to a slim taper.
//
// 41 × 31 now — Mark, 2026-12-18: "a bit larger like 1.2 its current size so
// it can be well seen and read." 34 × 26 × 1.2, and the letter and the
// radius go up by the same factor, because the ratio is the thing that was
// being judged and scaling one part of it is how a shape stops looking like
// itself. It is still wider than it is tall.
const CALLOUT_W = 41;
const CALLOUT_H = 31;
/**
 * …and the same panel when the reading is a DATE rather than a letter.
 *
 * It cannot measure itself. The reading is written by a worklet through the
 * ReText pattern — an `AnimatedTextInput` whose text is set natively — so no
 * React render happens when it changes and Yoga is never asked again. A box
 * that hugged its content would hug whatever was in it at mount and clip
 * everything after. So the width is DECLARED, by the caller that knows what
 * kind of label it is passing.
 *
 * Sized for the longest the month form gets ("Sept 2026") at a type size
 * chosen for a word rather than a glyph: 22pt is right for one letter read
 * at arm's length and far too loud for eight characters.
 */
const CALLOUT_W_DATE = 104;
const CALLOUT_FONT = 22;
const CALLOUT_FONT_DATE = 16;
/**
 * …and rounded the same on every edge. Mark, 2026-12-18: "border radius all
 * its edges subtly."
 *
 * It wore 9 on the reading side and 3 where the tail met it, which was the
 * join's doing: the tail's flat cut had to stay inside the panel's
 * silhouette, so that edge had to be near-square. Nothing meets it now, so
 * nothing argues for two radii — and two radii on a free-standing tile
 * reads as a tab, which is a different object. 10 on a 31pt box is rounded
 * without being a pill, and it is the 8-on-26 that was approved, scaled
 * with everything else.
 */
const CALLOUT_R = 10;
/**
 * The air between the swerve's nose and the panel, measured from the
 * swerve's DEEPEST reach.
 *
 * The agenda keeps `NOTCH_MAX_REACH` for exactly this and says why: the
 * readout has to clear the swerve at full stretch, not at rest, or the
 * swerve grows into it on exactly the frames you are reading it. That is
 * `LUMP_MAX_REACH` here — the open AND the bite, so a letter crossing
 * cannot close the gap.
 *
 * It is also the only thing left that moves the reading out from under a
 * hand, which is what it is really for. 45pt in from the edge is a thumb's
 * CONTACT patch; the finger behind it covers more, and 51 — INDEX_RIGHT +
 * the bar + the reach + the 11 this was — turned out to be inside that.
 * Mark, 2026-12-18, for the second time: "make the letter hover panel be
 * more left of the index … so it can be well seen and read."
 *
 * 20, which puts the panel's near edge at 60. The swerve still points
 * across it: 20pt is a margin between two pieces of one control, not the
 * half-screen the first floating bubble used to sit at.
 */
const CALLOUT_GAP = 20;
/**
 * …AND IT IS MEASURED OFF THE HAND, NOT OFF THE BAR.
 *
 * Mark, 2026-12-27: "let the panel showing the index scroll location panel
 * be left off the scroller rail handler so the finger scroll does not
 * cover it."
 *
 * Measuring from the bar worked while the bar was a 21pt slab sitting where
 * the hand is — clearing it cleared the thumb. The bar is a hairline on the
 * bezel in every order now, so that sum would put the readout's near edge at
 * 30: inside the touch strip (36 → 84), under the thumb, under the finger
 * behind it. In his shot the month panel is printed with the handle sitting
 * on top of the last glyph.
 *
 * So it stands off the far side of the GRAB, which is the one thing on
 * screen that says where a hand can be — 104, clear of the letters (52 →
 * 73) as well, since they are inside that strip. The swerve at the bezel
 * points the whole way across: it is a 6pt nick, not a nose, so there is no
 * join to break.
 */
const CALLOUT_LINE_RIGHT = INDEX_GRAB_RIGHT + INDEX_GRAB_W + CALLOUT_GAP;
/** How far it travels on its way out — small; it is a reveal, not a flight. */
const CALLOUT_TRAVEL = 12;

/**
 * How wide the strip the index draws in has to be.
 *
 * Measured from the screen edge to the far side of the readout, plus slack:
 * the bar is the nearest thing in it and the readout the furthest, so sizing
 * this to the bar would leave the letter outside its own parent — which
 * draws fine on iOS and is clipped on Android.
 *
 * It used to be the SLIDE distance as well, when the rail arrived by
 * travelling; it fades now, so this is only ever a bound.
 */
const INDEX_STRIP_W = Math.max(
  INDEX_BAR_REACH + LUMP_MAX_REACH + CALLOUT_GAP + CALLOUT_W_DATE + 20,
  // …and the readout stands off the GRAB, which is further in than the
  // letters. See CALLOUT_LINE_RIGHT. Costs nothing: the strip paints
  // nothing of its own and takes no touch.
  CALLOUT_LINE_RIGHT + CALLOUT_W_DATE + 20,
);
/**
 * ── THE TWO ENDS OF THE RAIL ARE NOT THE SAME KIND OF END ─────────────────
 *
 * Mark, 2026-12-26: "the track index rail line should start at the top of
 * the first track upper edge and on scroll down should be visible full
 * height to top edge of screen as a fixed rail along tracks but gradient
 * tapper off behind the dock navbar overlay."
 *
 * Three things, and the first two are one thing seen at two scroll
 * positions. The rail is now as tall as the TRACKS are — top edge of the
 * list to the bottom of the screen — and the chrome at either end is what
 * decides how much of it you see:
 *
 *   • THE TOP starts lower and climbs. `headStart` is how far down the
 *     screen the line BEGINS — the first track's upper edge, below the
 *     dock and below whatever destination rows the list keeps in its
 *     header ("let the gradient and index scroll bar line be underneath
 *     transcript to start from there", same day) — and it rides an
 *     Animated node the caller gives, so as those scroll away the line
 *     grows up behind them one point for one point until it reaches the
 *     top of the screen.
 *
 *     It is a TRANSFORM, not a height and not a cover. Not a height,
 *     because the rail's height decides how many letters are printed and
 *     a height that changes per frame is a React render per frame. Not a
 *     cover either, which is what this was for a day: a band of the
 *     page's own colour over the rail's head is invisible over the dock
 *     and ruinous over anything else, and it took the chevrons off four
 *     rows, half of "Recent" and a bite out of the search field before
 *     that was obvious (Mark, same day: "let the gradient overlay exist
 *     underneath transcript, recent and the various button overlays, and
 *     the search input"). Underneath them is not somewhere a later
 *     sibling can be — the strip is mounted after the list and paints
 *     over all of it — so the answer is not to paint at all. `scaleY`
 *     about a fixed foot shortens the drawn line from its top, and the
 *     14pt ramp at its head is made OF the line rather than of the page.
 *     Both are native-driven and neither touches a pixel the rail does
 *     not own.
 *
 *   • THE BOTTOM is tapered. `bottomTail` is drawn rail that is not
 *     travelled: the line runs on past the end of its own travel, under
 *     the floating dock, fading as it goes. It answers the thing a hard
 *     stop above the dock got wrong — a line that ends in mid-air reads as
 *     a line that was cut, where one that fades under the dock reads as a
 *     line the dock is sitting on.
 *
 * The dot never enters the tail. Travel ends where the tail begins, which
 * is above the dock, because a handle you cannot see and cannot touch is
 * not the end of a scrollbar — see `railRun`.
 */
/** The ramp the rail comes in on at its head, matching the tail at its foot. */
const HEAD_FADE = 14;
/**
 * How coarsely the LETTERED panel's head moves, in points of scroll.
 *
 * Its head is a layout and not a transform — see the note by `headStep` —
 * so every step of it is a React render of this component. 24 is about
 * fifteen renders across a header's worth of scroll and a step small
 * enough to read as a bar growing; 0 would be a render per frame, and the
 * page's own scroll handler is required to stay free of React work.
 */
const HEAD_LAYOUT_STEP = 24;

/**
 * The head itself: a short ramp out of nothing, in the LINE's own colour,
 * sitting on the line's top edge and travelling with it. The cover this
 * replaced was the same idea upside down — the page's colour fading out
 * over the line — and the difference is everything. A ramp made of the
 * line paints only where the line would have been; a ramp made of the page
 * paints over whatever the page is showing there, which on this list was
 * four chevrons, half of "Recent" and the end of the search field.
 */
const RailHead = ({ colors, right, width, style }) => (
  <RNAnimated.View testID="scrubber-rail-head" pointerEvents="none" style={[styles.railHead, { right, width }, style]}>
    <LinearGradient pointerEvents="none" colors={colors} style={StyleSheet.absoluteFill} />
  </RNAnimated.View>
);
// Physical pixels per point. A number, because a worklet freezes what it sees.
const PIXELS = PixelRatio.get();
const HIDE_DELAY_MS = 1400;  // idle time before the rail fades
/**
 * ── THE SHAPE GOES WHEN THE MOVEMENT DOES ──────────────────────────────────
 *
 * Mark, 2026-12-23: "on inactivity or stop scroll let the notch collapse in
 * fluid like motion to the line before it fades out as it does on inactivity."
 * Then, 2026-12-24: "make the notch fluid close into the thin line on the side
 * much sooner than it does now, right when drag move stops."
 *
 * The first pass gave the retract its own spring but hung it off the FADE's
 * clock — `HIDE_DELAY_MS - RETRACT_LEAD_MS`, which is 1040 ms, plus the 90 ms
 * lead-in. So the swerve sat at full reach for over a second of stillness and
 * only then melted. Early enough to be ahead of the fade, nowhere near the
 * moment it was meant to answer: the thumb lifting.
 *
 * The retract is measured from the LAST MOVEMENT now, and the fade is left on
 * the clock it has always had (the rail is still gone HIDE_DELAY_MS + 420
 * after it). They are no longer a fixed distance apart, because they were
 * never answering the same question — one says "you have stopped", the other
 * says "you have gone".
 *
 * ── Why two numbers ────────────────────────────────────────────────────────
 *
 * The two paths do not know the same thing.
 *
 * A RELEASE is a fact: the finger lifted, on that frame, and `onFinalize`
 * says so. Nothing to wait for, so nothing waits — the close starts as the
 * 90 ms lead-in ends, which is below the threshold at which a delay is a
 * delay rather than a response.
 *
 * A SCROLL ending is not an event at all; it is the absence of the next
 * frame, and the rail only samples that every ARM_COALESCE_MS (250) because
 * re-arming costs 229 µs and was being done sixty times a second. So the
 * quiet has to be longer than one sampling window or the retract fires
 * BETWEEN two arms of a scroll that never stopped — the lettered slab's
 * resting cut would wobble shut and snap back out, four times a second, the
 * whole way down the list. 90 + 260 = 350 against a 250 ms window leaves
 * 100 ms for a late scroll frame on a busy thread. The scan pins that margin;
 * shrink this and it fails, which is the point of it.
 */
const RETRACT_AFTER_DRAG_MS = 0;
const RETRACT_AFTER_SCROLL_MS = 260;
/**
 * The close: critically damped, and clamped.
 *
 * It is NOT the open spring run backwards (LUMP_SPRING, ζ = 0.54). That one
 * overshoots by design — right for a shape arriving, wrong for one leaving,
 * where the overshoot is a scaleX below zero, i.e. the swerve turning itself
 * inside out through the bar for a frame. `overshootClamping` makes that
 * impossible even if the numbers are ever retuned.
 *
 * ζ = 1 exactly (ω = 20 rad/s), which is the slowest curve that cannot
 * bounce: it leaves at its own pace and arrives without a tick, where a
 * stiffer one would read as the notch being switched off.
 */
const LUMP_CLOSE_SPRING = { stiffness: 400, damping: 40, overshootClamping: true };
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
  // Dress this as a LIST index — the ruler at the bezel, a thumb on its
  // track, an absolute touch strip — rather than as the photo grid's
  // floating dot with year ticks beside it.
  //
  // It does not imply PRINTED letters. `data.yearMarks` decides that, and a
  // ruler with none is the right dress for a list sorted by something a
  // column of glyphs cannot say — a date. Mark, 2026-12-18: "make the index
  // side scroller the same between different index arrangements … unify both
  // styles into one", which 2026-12-27 finished: the letters are the only
  // difference left. The marks must still only be emitted when the list is
  // in the order they claim, which is the caller's call and not this
  // component's; see MusicVault's musicScrubData.
  indexBar = false,
  // The reading is a DATE, so the panel is a word wide instead of a glyph.
  // Declared rather than measured — see CALLOUT_W_DATE.
  dateReadout = false,
  // How far PAST the end of its travel the line is drawn, fading out. The
  // strip is laid out this much taller than it scrubs. See the block above.
  bottomTail = 0,
  // { y, offset } — where the drawn line BEGINS: the screen y of the first
  // row it indexes, and the Animated node that carries that edge up as the
  // rows above it scroll away. Null when the line runs the whole strip.
  headStart = null,
}) => {
  // Rail visibility mirrored to JS ONLY at the 0↔1 transition, to gate
  // pointerEvents. Everything else stays on the UI thread.
  const [railActive, setRailActive] = useState(false);
  // How much of the lettered band is still behind the header, to the
  // nearest HEAD_LAYOUT_STEP. Null until the first scroll says.
  const [headStep, setHeadStep] = useState(null);
  // What the rail measured itself to be. Written once, from an onLayout,
  // and then sits still — the rail's bounds do not change while you scroll
  // — so this costs one render, not one per frame.
  const [railH, setRailH] = useState(0);

  const trackH = useSharedValue(1);
  const visible = useSharedValue(0);
  /**
   * How much SHAPE the rail is wearing — 1 while it is in use, 0 once it has
   * put the swerve away. Separate from `visible`, which is only its light.
   *
   * Armed by the same call as the fade so the two can never disagree about
   * when the rail went idle (see scheduleHide), and read by `lumpGrow`, which
   * multiplies every dress's reach by it. See RETRACT_AFTER_DRAG_MS.
   */
  const awake = useSharedValue(1);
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
  /**
   * …and the readout's own one-shot, for the LINE, which has no permanent
   * mark on it. See FLASH_IN_MS. Separate from `lumpKick` because the two
   * are different lengths and different jobs: that one is a nip in a shape
   * you are already looking at, this one is the only thing that appears.
   */
  const markFlash = useSharedValue(0);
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

  /**
   * ONE CALL ARMS BOTH DEADLINES, and that is why they are in one function.
   *
   * The shape and the light leave on two clocks now, both started here from
   * one instant: the swerve melts as soon as the movement stops, the line
   * fades a second later. Still one function, because a second place that
   * armed only the fade would leave the swerve out through it — and both
   * keep the same 90 ms lead-in, which is what RE-OPENS a notch caught
   * mid-retract when a new movement arrives.
   *
   * `retractDelay` is how long the stop has to be believed for. See
   * RETRACT_AFTER_DRAG_MS: a release knows, a scroll infers.
   */
  const scheduleHide = (retractDelay) => {
    'worklet';
    visible.value = withSequence(
      withTiming(1, { duration: 90 }),
      withDelay(HIDE_DELAY_MS, withTiming(0, { duration: 420 })),
    );
    awake.value = withSequence(
      withTiming(1, { duration: 90 }),
      withDelay(retractDelay, withSpring(0, LUMP_CLOSE_SPRING)),
    );
  };

  /** Re-arm the idle fade, at most once per ARM_COALESCE_MS. See the const. */
  const armHide = () => {
    'worklet';
    const now = Date.now();
    if (now - lastArm.value < ARM_COALESCE_MS) return;
    lastArm.value = now;
    scheduleHide(RETRACT_AFTER_SCROLL_MS);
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
  /**
   * THE READOUT'S FLASH, raised by the SCROLL path only.
   *
   * Under a thumb the callout is already out and held there by the drag,
   * so firing this as well would only fight it; `Math.max` in the style
   * means it could not win anyway, but not firing it keeps the clock from
   * being rebuilt once a month-crossing during a scrub.
   *
   * And only when there is NO printed alphabet. With the letters beside
   * the ruler the crossing says itself — the thumb moves to the letter —
   * so a tile flying out on every letter you scroll past would be noise.
   * The condition is read off the shared value rather than off a captured
   * prop: it runs inside the scroll reaction, which is rebuilt on `data`,
   * and the sort can change without `data` doing so.
   */
  const flashMark = () => {
    'worklet';
    markFlash.value = withSequence(
      withTiming(1, { duration: FLASH_IN_MS, easing: Easing.out(Easing.cubic) }),
      withDelay(FLASH_HOLD_MS, withTiming(0, { duration: FLASH_OUT_MS })),
    );
  };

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
  /**
   * HOW MUCH OF THE STRIP IS TRAVEL — which is no longer all of it.
   *
   * The strip is laid out `bottomTail` taller than the rail scrubs, so the
   * line can run on under the dock and fade (see the block by HEAD_FADE).
   * Every number that places something ON the rail reads this and not
   * `railH`: the letters, the slots, the lens, the swerve, the dot and the
   * touch strip. One of them reading the full height is a mark that points
   * at a track other than the one it means — the whole mismatch this
   * component was rebuilt to end.
   */
  const railRun = Math.max(1, railH - bottomTail);

  const markCap = indexBar
    ? Math.max(4, Math.min(27, Math.floor((railRun - 2 * INDEX_PAD_V) / LETTER_PITCH) || 27))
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
  /**
   * …AND WHEN THERE ARE NO LETTERS TO PRINT, the same arithmetic with ONE
   * slot that runs the whole way down.
   *
   * The bar now dresses a list that is sorted by DATE as well as one sorted
   * A–Z (Mark, 2026-12-18: "make the index side scroller the same between
   * different index arrangements"). A date-sorted library has no honest
   * column to print — the letters are everywhere, and months would be a
   * glyph the bar is not wide enough for — so it prints nothing and the
   * mark simply rides the scroll.
   *
   * Expressed as `slotPos ∈ [0,1]` over a step of the whole travel rather
   * than as a second position formula, so the lens, the swerve and the
   * readout keep reading the one expression they have always read. A second
   * formula is how three things that must agree stop agreeing.
   */
  const slotCount = marks.length;
  const hasSlots = !!indexBar && slotCount > 1;

  /**
   * ── HOW THE LINE'S HEAD IS HELD DOWN ─────────────────────────────────
   *
   * `headPts` is how much of the band is hidden at rest — the gap between
   * the strip's own top and the first row the rail indexes — and `headUp`
   * is that number falling to zero as the caller's node (the list's
   * scroll) carries those rows away. Everything below reads `headUp`: the
   * line's scale, its ramp, and whether the dot is out yet.
   *
   * THE LINE ONLY. The lettered panel reaches the same place by a stepped
   * LAYOUT instead (`headStep`, below the mirror) — see the note there
   * for why an alphabet cannot be cut by a transform. Declared after
   * `hasSlots` so it can tell the two apart; nothing above this uses it.
   *
   * `scaleY` about a fixed FOOT, which is the whole trick. For a box of
   * height H scaled by s about its centre, the bottom edge rises by
   * H(1−s)/2, so translating back down by exactly that pins the foot and
   * the top edge alone comes down by H(1−s). Set s = 1 − headUp/H and the
   * top edge is headUp below where it was, to the point, on the native
   * thread, with no layout and no re-render. Guarded on `railH` because
   * before the strip has measured itself H is 1 and the scale is nonsense.
   */
  const headPts = headStart ? Math.max(0, headStart.y - topInset) : 0;
  const steppedHead = !!headStart && hasSlots;
  const headUp = (headStart && headStart.offset && !steppedHead && headPts > 0 && railH > 0)
    ? headStart.offset.interpolate({ inputRange: [0, headPts], outputRange: [headPts, 0], extrapolate: 'clamp' })
    : null;
  const headShift = headUp ? {
    transform: [
      // headUp / 2 — the translate that holds the foot still.
      { translateY: headUp.interpolate({ inputRange: [0, 2], outputRange: [0, 1] }) },
      { scaleY: headUp.interpolate({ inputRange: [0, railRun], outputRange: [1, 0], extrapolate: 'clamp' }) },
    ],
  } : null;
  // The ramp rides the top edge, and stops existing once there is no head
  // left to ramp out of — a taper at the top of a full-height line reads as
  // the line being cut, which is the thing the tail at the foot avoids.
  const headRamp = headUp ? {
    opacity: headUp.interpolate({ inputRange: [0, HEAD_FADE], outputRange: [0, 1], extrapolate: 'clamp' }),
    transform: [{ translateY: headUp }],
  } : null;
  // …and the dot is not out while the line it rides is still short of it.
  // The crossing point is within a point or two of "headUp reaches zero"
  // (the dot descends by railRun over the same scroll the head climbs
  // headPts, and railRun is a fraction of the content), so this is the
  // same moment the cover used to uncover it — without the cover.
  const headDot = headUp ? {
    opacity: headUp.interpolate({ inputRange: [0, 24], outputRange: [1, 0], extrapolate: 'clamp' }),
  } : null;
  // …and the panel's own, which is a number of points off the top of the
  // band rather than anything animated. All of it until the first scroll
  // event arrives, which is the resting case anyway.
  const headLayout = steppedHead
    ? Math.min(headPts, headStep == null ? headPts : headStep)
    : 0;

  const slotRun = Math.max(1, railRun - 2 * INDEX_PAD_V - LETTER_H);
  const slotStep = hasSlots ? Math.max(1, slotRun / (slotCount - 1)) : slotRun;
  const slotTop = INDEX_PAD_V + LETTER_H / 2;
  // The jump target behind each printed letter, as a VISUAL fraction. A plain
  // array so the drag worklet can index it without reaching into objects.
  const slotFracs = useMemo(() => marks.map((m) => m.frac), [marks]);

  /**
   * ── WHO MOVES THE MARK ───────────────────────────────────────────────
   *
   * At rest, the LIST does. The mark follows a scroll, so it moves on every
   * frame of one, and through Reanimated each of those moves is a commit of
   * the whole view tree on the main thread: 24 to 30 a second on the Music
   * list, plus the worklets that work it out, a quarter of a second of every
   * second of a fling (test phone, 2026-12-30). A native-driver transform on
   * the list's own offset moves the same view with no commit at all.
   *
   * In a hand, Reanimated does, exactly as before: the finger owns the
   * position then, and the list only follows it. See `held`.
   *
   * Only for the plain order. The lettered one runs at a different speed
   * inside every letter and is smoothed by a spring (see `slotY`), which the
   * native value cannot do; there, and with no offset to ride, the mark is
   * Reanimated's all the time.
   */
  const rideOffset = (indexBar && !hasSlots && !inverted && headStart?.offset) || null;
  const rides = !!rideOffset;
  // The list's travel as a native node, so a list that grows while its rows
  // are measured moves the mark without this component rendering.
  const maxNode = useRef(null);
  if (!maxNode.current) maxNode.current = new RNAnimated.Value(1);
  const setRideMax = useCallback((max) => {
    maxNode.current.setValue(Math.max(1, Number(max) || 1));
  }, []);
  useAnimatedReaction(
    () => maxScroll.value,
    (max, prev) => { if (max !== prev) runOnJS(setRideMax)(max); },
    [setRideMax],
  );
  const ride = useMemo(() => {
    if (!rideOffset) return null;
    return {
      transform: [{ translateY: rideNode(rideOffset, maxNode.current, slotTop, slotRun) }],
    };
  }, [rideOffset, slotTop, slotRun]);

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
  const slots = useSharedValue({ on: false, bar: false, n: 0, top: 0, step: 1, run: 1, fracs: [] });
  useEffect(() => {
    slots.value = {
      // `on` is "there are printed slots to land on" — the drag maps to a
      // LETTER. `bar` is "the bar is drawn", with or without them: a
      // date-sorted list still rides it, just proportionally.
      on: hasSlots,
      bar: !!indexBar,
      n: slotCount,
      // `top` and `run` are what turn a touch's y into a position: the
      // index bar is touched ABSOLUTELY, so the gesture needs the same
      // geometry the letters are laid out on.
      top: slotTop,
      step: slotStep,
      run: slotRun,
      fracs: slotFracs,
    };
  }, [slots, indexBar, hasSlots, slotCount, slotTop, slotStep, slotRun, slotFracs]);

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
      } else if (S.bar) {
        // No printed column: the mark is the scroll position, carried in the
        // same units (`slotStep` is the whole travel, so this is 0…1).
        slotPos.value = inverted ? 1 - f : f;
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
          // already moved markIdx past the crossing. With no printed column
          // there is no mark to change, so the GROUP boundary is the
          // crossing — which is the one this block already ran for.
          if (indexBar && (!slots.value.on || nextMark !== markIdx.value)) bite();
          // …and on the LINE, the month you have just crossed into, said
          // once. This is the index mark delta and nothing else: no mark
          // is carried between them.
          if (slots.value.bar && !slots.value.on && dragging.value !== 1) flashMark();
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
   * ── THE LETTERED PANEL'S HEAD, WHICH IS A LAYOUT ─────────────────────
   *
   * The line's head is `headShift`, a scale about a fixed foot, and it
   * costs nothing per frame. The panel cannot have that: the alphabet is
   * a column that is not scaled with the slab, and WHICH letters print at
   * all is decided by the band's height (markCap). Cut the slab by a
   * transform and the top half of the alphabet is left printed on the
   * page with no bar under it, pointing at the wrong tracks.
   *
   * So for this dress the band itself shortens — a real layout — and it
   * does it in steps. `HEAD_LAYOUT_STEP` points per step is about fifteen
   * renders across a header's worth of scroll, each adding a letter or
   * two, and none at all once the header has gone. Rounded UP, so the
   * band is never SHORTER than the bar drawn in it: a letter printed
   * above the slab's own top edge is the thing this is avoiding.
   *
   * It re-renders THIS component and not the page: the same reason the
   * mirror above exists, and the reason MusicVault's own scroll handler
   * is required to stay free of React work (scrubberCost.scan pins it).
   */
  const headStepSv = useSharedValue(-1);
  /**
   * …AND IT IS FORGOTTEN WHENEVER THE BAND CHANGES. `headPts` arrives in
   * two measurements (the dock's height, then the list header's), so the
   * reaction below runs first against a head of 0 and settles on 0. The
   * reaction is rebuilt when `headPts` lands — but a rebuilt reaction
   * does not re-fire for a value it has already seen, so without this the
   * panel keeps the full-height band it was told about before anything
   * had been measured. Null means "all of it", which is the resting case.
   */
  useEffect(() => {
    headStepSv.value = -1;
    setHeadStep(null);
  }, [headPts, steppedHead, headStepSv]);
  useAnimatedReaction(
    () => {
      if (!steppedHead || headPts <= 0) return 0;
      const hide = Math.min(headPts, Math.max(0, headPts - scrollY.value));
      return Math.min(headPts, Math.ceil(hide / HEAD_LAYOUT_STEP) * HEAD_LAYOUT_STEP);
    },
    (next) => {
      if (next !== headStepSv.value) {
        headStepSv.value = next;
        runOnJS(setHeadStep)(next);
      }
    },
    [steppedHead, headPts],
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

  /**
   * TOUCH Y → POSITION, for the index bar.
   *
   * An index is touched ABSOLUTELY: you put your thumb on the letter you
   * want and the list goes there, and sliding moves it. That is what every
   * index on the platform does and it is what "make it easy to touch and
   * drag scroll" asks for. The photo rail keeps the other contract — you
   * grab a dot that is floating over somebody's photographs, and a tap on
   * empty rail must fall through to the picture under it.
   *
   * `y` is the touch inside the grab strip, which spans the rail exactly,
   * so it is in the same units the letters are laid out in.
   */
  const seekTo = (y) => {
    'worklet';
    const S = slots.value;
    if (S.on) {
      const i = Math.min(S.n - 1, Math.max(0, Math.round((y - S.top) / S.step)));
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
    const vf = Math.min(1, Math.max(0, (y - S.top) / S.run));
    const f = inverted ? 1 - vf : vf;
    dragFrac.value = f;
    jumpThrottled(f);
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
     * …AND ON iOS IT DOES NOTHING, WHICH IS WHY THE INDEX BAR STOPPED
     * RELYING ON IT.
     *
     * Mark, 2026-12-18, twice: "the hitbox is hard to come by", then "does
     * not even register". RNGH says why in its own source — apple/
     * RNGestureHandler.mm, `gestureRecognizer:shouldReceiveTouch:`:
     *
     *   "If hitSlop is set we use it to determine if a given gesture
     *    recognizer should start processing touch stream. This only works
     *    for NEGATIVE values of hitSlop as this method won't be triggered
     *    unless touch starts in the bounds of the attached view. To achieve
     *    similar effect with positive values of hitSlop one should set
     *    hitSlop for the underlying view."
     *
     * Every number above is positive, so on iOS the target has always been
     * the attached view and nothing more: a 24pt dot on the photo rail, and
     * on the index bar the LENS — 19 × 18 with letters, 5 × 18 without. It
     * reads as correct in the file and is inert on the phone, which is the
     * worst kind of wrong.
     *
     * The index bar now has a real one, `styles.grab`, and takes no slop at
     * all. What is left here is the photo rail's, where it is the Android
     * half of the same job and where the dot is at least a dot. Leaving the
     * iOS gap there is deliberate for now and not fixed by this pass.
     */
    .hitSlop(indexBar ? {} : { top: 30, bottom: 30, left: 26, right: 14 })
    .onBegin((e) => {
      'worklet';
      dragging.value = 1;
      cancelAnimation(visible);
      visible.value = withTiming(1, { duration: 80 });
      // A thumb landing DURING a retract has to find the shape there, not
      // halfway into the line: the drag's own spring opens the swerve, and
      // anything still closing underneath it would multiply that to nothing.
      cancelAnimation(awake);
      awake.value = withTiming(1, { duration: 80 });
      startFrac.value = frac.value; // anchor to current thumb position — no jump
      startSlot.value = markIdx.value;
      dragFrac.value = frac.value;
      lastSent.value = -1;
      // The index goes where you PUT your thumb, on the frame you put it
      // there — the strip is the whole rail, so there is no "grab the
      // handle first". The photo rail's dot keeps its relative contract.
      if (slots.value.bar) seekTo(e.y);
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
      // ABSOLUTE on the bar — the thumb IS the position, printed slots or
      // not. `seekTo` bites on each letter crossed, at most one per frame,
      // which is the budget the reaction's copy has always had.
      if (S.bar) {
        seekTo(e.y);
        return;
      }
      // A FRACTION of the content, which is the honest mapping for a list
      // with no printed index — the date-sorted library, and the photo grid
      // this rail started as. The span is the travel the HANDLE has, and on
      // the bar that is the lens's run between the end caps, not the photo
      // thumb's: a finger that moves the mark faster than itself reads as
      // the rail slipping.
      const span = Math.max(1, S.bar ? S.run : trackH.value - THUMB);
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
      // immediately re-arm on top of this one — which matters more now that
      // it would re-arm with the SCROLL delay and push this close out.
      lastArm.value = Date.now();
      scheduleHide(RETRACT_AFTER_DRAG_MS);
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
  // The handle's swell under a thumb, and it is the REST that is the
  // unusual end of it: 1 is the dragging size, because the view is laid out
  // at HANDLE_D and shrinks to the dot (see HANDLE_REST_S). The same
  // contract as the two above, and for the same reason — built on grab and
  // on release, never inside an animated style.
  //
  // Its own value rather than `thumbScale` because that one is a 1.45 swell
  // on a 24pt dot that is already drawn full size; this one travels 10 → 26
  // and wants a spring it cannot overshoot far on, with 16pt of growth to
  // overshoot WITH.
  const handleScale = useDerivedValue(
    () => withSpring(dragging.value === 1 ? 1 : HANDLE_REST_S, { damping: 17, stiffness: 250 }),
  );

  /**
   * HOW THE RAIL ARRIVES — A FADE, in both dresses.
   *
   * Mark, 2026-12-18: "make the index come into the page through smooth
   * translation X in and out rather than fade in and out", and then, once
   * the bar had been thinned to a line: "make the animation be simply that
   * it fades out."
   *
   * The slide was the right call for a 21pt slab — fading a solid object in
   * and out reads as it being switched on, where sliding it reads as it
   * coming in from the edge it lives on. A 4pt line is not a solid object.
   * It is barely there to begin with, which is the exact case the hairline
   * has always faded for, and a thing that is mostly not there should
   * arrive by becoming less so.
   *
   * It also takes a whole mechanism out with it. The strip had to CLIP
   * itself, because this rail lives on a page of a pager and a bar sliding
   * out by 180pt was not going off screen, it was going onto the Files
   * page. Nothing travels now, so nothing can be posted next door, and the
   * clip goes. The strip keeps its WIDTH — the readout still has to have
   * somewhere to be drawn, and on Android a child outside its parent's
   * bounds is clipped whether you asked for it or not.
   */
  const railStyle = useAnimatedStyle(() => ({ opacity: visible.value }));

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
   * It rests FLUSH and opens under a thumb — see `lumpGrow`. The slab used
   * to rest lightly cut, which is the agenda's own character, but a
   * permanent bulge on one physical pixel of line is not a breath.
   */
  /**
   * …AND IT DOES NOT COME BACK ON THE SPRING IT WENT OUT ON.
   *
   * LUMP_SPRING has one deliberate overshoot — right for a shape arriving,
   * and on the way home it undershoots PAST flush. `lumpGrow` clamps that at
   * zero, so the swerve's last tenth was being cut off rather than eased
   * out, it sat flush for a few frames, and then a hair of it popped back.
   * A closing clipped at both ends is the opposite of Mark's "collapse in
   * fluid like motion to the line" (2026-12-23) — and on the LINE, where the
   * swerve is the only thing drawn, it was the whole of what you see.
   *
   * So the direction picks the spring: out on the lively one, home on the
   * critically damped LUMP_CLOSE_SPRING, which cannot cross zero and so has
   * nothing to clamp. Same spring the idle retract uses, so a notch that
   * leaves because the thumb lifted and one that leaves because the rail
   * went idle leave the same way.
   */
  const lumpOpen = useDerivedValue(() => (
    dragging.value === 1
      ? withSpring(LUMP_OPEN_S - 1, LUMP_SPRING)
      : withSpring(0, LUMP_CLOSE_SPRING)
  ));
  // The agenda's multipliers, divided down into the box the profile was
  // solved in — which is why this reads as `REST_S × (1 + …)` rather than
  // the agenda's bare `1 + …`. See LUMP_MAX.
  /**
   * …and the swerve is not there at all until you touch it.
   *
   * Mark, 2026-12-18: "only bring out the notch on thumb drag move,
   * otherwise keep it as a dot." The slab could afford a swerve that is
   * always lightly cut — that is the agenda's whole character and what
   * "move fluidly" meant. A hairline cannot: a permanent bulge on one
   * physical pixel of line is not a breath, it is the only thing on the
   * rail, and the thumb on the track is doing that job better.
   *
   * It is the whole rail's behaviour now rather than one dress's (Mark,
   * 2026-12-27: the alphabet ruler matches the recent one exactly), so the
   * resting cut the slab used to wear has gone with the slab.
   *
   * It runs 0 → the drag reach, and the BITE goes with it — multiplied by
   * the same progress, because a nip out of a swerve that is not there is a
   * lobe popping out of a line every time you scroll past a letter.
   *
   * `awake` is the retract (see RETRACT_AFTER_DRAG_MS). It multiplies the
   * whole reach rather than being another term in it, so there is nothing
   * to arbitrate: at 0 the swerve is exactly flush. Under a thumb it is
   * pinned at 1 (the pan's onBegin), so the drag's own spring is never
   * scaled by a retract that is still running.
   */
  const lumpGrow = useDerivedValue(() => {
    const out = Math.max(0, Math.min(1, lumpOpen.value / (LUMP_OPEN_S - 1)));
    return awake.value * out * (LUMP_DRAG_S + lumpKick.value * LUMP_BITE_S);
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
  // The hand's from the moment it lands until the release has settled: the
  // list has arrived where the finger left it and the grip has shrunk back to
  // the dot, so the two marks are the same picture when they change places.
  const held = useDerivedValue(() => (
    !rides
    || dragging.value === 1
    || settling.value > 0.5
    || handleScale.value > HANDLE_REST_S + 0.01
  ));
  const slotY = useDerivedValue(() => (
    held.value ? withSpring(slotPos.value, SLOT_SPRING) : slotPos.value
  ));
  // The one position the three marks below read. Still while the list has the
  // mark, so not one of them runs on a scroll frame then.
  const markY = useDerivedValue(() => (
    held.value ? snapPixel(slotTop + slotY.value * slotStep, PIXELS) : 0
  ));
  // A value waiting under `withDelay` is written on every frame it waits.
  const flash = useDerivedValue(() => Math.round(markFlash.value * 50) / 50);
  const restStyle = useAnimatedStyle(() => ({ opacity: held.value ? 0 : 1 }));
  /** The month a scroll crosses, said by the mark the list is moving. */
  const restCalloutStyle = useAnimatedStyle(() => ({
    opacity: held.value ? 0 : flash.value,
    transform: [{ translateX: (1 - flash.value) * CALLOUT_TRAVEL }],
  }));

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
      { translateY: markY.value - LUMP.span / 2 },
      { translateX: notchAnchor(LUMP.edgeX, LUMP.svgW, lumpGrow.value) },
      { scaleX: lumpGrow.value },
    ],
  }));

  /**
   * The callout. Rides the same slot as everything else, and comes out on
   * the drag spring — so it arrives in step with the swerve deepening
   * rather than on a clock of its own.
   *
   * A fade and a short travel, both off the one normalised value. It was
   * briefly an unveil out of a clip at the join, which was the right answer
   * while the two touched — a panel flying in over a truncated tail would
   * print the 0.92-on-0.92 seam on every frame of it. Standing off on its
   * own there is nothing to lap, so the clip and the second animated style
   * go with the join.
   *
   * `lumpOpen` runs 0 → LUMP_OPEN_S − 1; normalised here so the travel and
   * the fade read as one gesture and stay right if those constants move.
   */
  const calloutStyle = useAnimatedStyle(() => {
    // Whichever is further out: the drag, or a month crossing saying
    // itself. They cannot both be mid-way — the flash only fires with no
    // finger down — so a max is the whole arbitration.
    const out = Math.max(
      Math.max(0, Math.min(1, lumpOpen.value / (LUMP_OPEN_S - 1))),
      flash.value,
    );
    return {
      opacity: held.value ? out : 0,
      transform: [
        { translateY: markY.value - CALLOUT_H / 2 },
        { translateX: (1 - out) * CALLOUT_TRAVEL },
      ],
    };
  });

  // The PHOTO rail's dot, and only that one: the index's own mark is the
  // thumb on the track (`handleStyle`), which rides the slot the letters are
  // printed on. There is no lens any more — see the JSX.
  //
  // ── WHAT THESE TWO STYLES MAY READ ─────────────────────────────────────
  //
  // Only the three values below, and the springs. A style with a `transform`
  // list is sent to the view tree every time it RUNS, equal or not (the list
  // is compared by reference), and each send is a commit of the whole tree
  // on the main thread. `visible` is written on every frame of the 1.4 s it
  // waits to fade, and `frac` on every frame of a scroll, so a style reading
  // either was sixty commits a second for as long as the rail was showing: a
  // third of the main thread, on iOS's own count. A derived value stops at an
  // equal number, so these wake a style only when a pixel really changes.
  const railShown = useDerivedValue(() => Math.round(visible.value * 100) / 100);
  const thumbY = useDerivedValue(() => {
    const vf = inverted ? 1 - frac.value : frac.value;
    return snapPixel(vf * Math.max(0, trackH.value - THUMB), PIXELS);
  });
  const bubbleY = useDerivedValue(() => {
    const vf = inverted ? 1 - frac.value : frac.value;
    const y = vf * Math.max(0, trackH.value - THUMB) + THUMB / 2;
    return snapPixel(Math.min(Math.max(y, 26), Math.max(26, trackH.value - 26)), PIXELS);
  });

  const thumbStyle = useAnimatedStyle(() => ({
    transform: [
      { translateY: thumbY.value },
      { scale: thumbScale.value },
    ],
  }));

  /**
   * The handle rides the SAME point the notch does — `slotTop + slotPos *
   * slotStep`, the bare dress's whole-travel position — so the two move as
   * one object either side of the row rather than as two marks that drift.
   * Centred on its own height, which is the only thing that differs.
   */
  const handleStyle = useAnimatedStyle(() => ({
    opacity: held.value ? 1 : 0,
    transform: [
      { translateY: markY.value - HANDLE_D / 2 },
      // scaleY, not scale: the width is the TRACK's and must not move with
      // the grip. A drag makes the thumb longer, not fatter.
      { scaleY: handleScale.value },
    ],
  }));

  const bubbleStyle = useAnimatedStyle(() => ({
    opacity: railShown.value,
    transform: [
      { translateY: bubbleY.value },
      { scale: bubbleScale.value },
    ],
  }));

  // Count line grows in only while dragging — the compact pill stays terse.
  const countStyle = useAnimatedStyle(() => ({
    opacity: withTiming(dragging.value === 1 ? 1 : 0, { duration: 140 }),
    height: withTiming(dragging.value === 1 ? 14 : 0, { duration: 140 }),
  }));

  const labelProps = useAnimatedProps(() => ({ text: labelText.value }));
  const restLabelProps = useAnimatedProps(() => ({ text: labelText.value }));
  const countProps = useAnimatedProps(() => ({ text: countText.value }));

  // A glyph's box or a word's. Declared, never measured — see CALLOUT_W_DATE.
  const readoutW = dateReadout ? CALLOUT_W_DATE : CALLOUT_W;
  const readoutFont = dateReadout ? CALLOUT_FONT_DATE : CALLOUT_FONT;

  const chrome = dark ? '#000' : '#fff';
  // See the handle's JSX: a control, so it contrasts with the page rather
  // than settling into it. Carries the bar's own near-black in light mode so
  // the two read as one object; goes pale on a dark page for the same reason.
  //
  // Opaque enough to be found at TWO POINTS WIDE, which is the whole of the
  // difference from the frosted chip this replaced: the thumb is now the
  // track's width, so it can only be told from the track by how dark it is.
  // 0.55 against the track's 0.12 — a clear four-to-one either way round.
  const handleInk = dark ? 'rgba(255,255,255,0.55)' : 'rgba(12,12,13,0.55)';
  // The track it runs on: present enough to show the travel, quiet enough
  // that a still list is not striped. Matches the hairline rail's weight.
  const handleTrack = dark ? 'rgba(255,255,255,0.16)' : 'rgba(0,0,0,0.12)';
  // …and the same colour at nothing, for the taper. A gradient out of a
  // translucent fill has to end on the SAME rgb at zero alpha: ramp it to a
  // bare `transparent` and the midpoints composite through grey, which on a
  // 2pt line is a visible dirty smudge where it should be thinning away.
  const handleTrackOut = dark ? 'rgba(255,255,255,0)' : 'rgba(0,0,0,0)';
  const tickColor = dark ? 'rgba(255,255,255,0.45)' : 'rgba(0,0,0,0.40)';
  /**
   * THE ALPHABET'S INK, and it is the PAGE'S now.
   *
   * It was rgba(255,255,255,0.88) because it was printed on a slab of
   * near-black — the backdrop was what the light type needed, not something
   * the design wanted. Standing beside the ruler there is nothing behind
   * the letters but the list, so they take the page's ink like every other
   * quiet label on it, and the one thing that must not happen is white
   * letters on a cream page.
   *
   * Heavier than the track (0.12) and the same family as the thumb (0.55),
   * a shade up from it because a 9.5pt Light glyph needs more ink than a
   * 2pt block to read at the same weight.
   */
  const letterInk = dark ? 'rgba(255,255,255,0.72)' : 'rgba(12,12,13,0.62)';

  return (
    // box-none: the strip itself is NOT touchable, so taps/drags over empty rail
    // fall through to the photo grid underneath. Only the thumb (below) grabs.
    <View
      testID="timeline-scrubber"
      pointerEvents="box-none"
      onLayout={(e) => {
        const h = e.nativeEvent.layout.height;
        // The TRAVEL, not the box: the tail at the foot is drawn rail that
        // the thumb never reaches. See railRun.
        trackH.value = Math.max(1, h - bottomTail);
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
      /**
       * …AND IT IS LAID OUT PAST ITS OWN TRAVEL AT THE FOOT. The caller
       * gives the bound it SCRUBS to (`bottomInset`) and how far the line
       * is drawn beyond it (`bottomTail`), so the box reaches under the
       * dock while every mark on it still stops above one. See railRun.
       */
      style={[
        styles.strip,
        // …and its HEAD is in here for the lettered dress, because that
        // one shortens the band itself rather than the bar drawn in it.
        { top: topInset + headLayout, bottom: bottomInset - bottomTail },
        indexBar && { width: INDEX_STRIP_W },
      ]}
    >
    <Reanimated.View pointerEvents="box-none" style={[styles.travel, railStyle]}>
      {/* THE LINE ITSELF, on the bezel, in every order.

          It was a 21pt slab of near-black whenever the list was sorted A→Z,
          with the alphabet printed on it and a lens riding inside it. Mark,
          2026-12-27: "match exactly the design for the alphabet index ruler
          to match exactly the design style of the recent index bar." So the
          backdrop is the hairline and nothing else — what the letters needed
          was a surface to be legible on, and off the bar they do not need
          one. See LETTER_LANE. */}
      {indexBar ? (
        <RNAnimated.View
          pointerEvents="none"
          style={[
            styles.indexBackdrop,
            { right: INDEX_LINE_RIGHT, width: BAR_LINE_W, bottom: bottomTail },
            // Square at either end the ramp carries on past, or the bar
            // ends in a cap and the fade hangs off it as a second object.
            // With no ramp the cap is the end and stays rounded.
            bottomTail > 0 ? styles.barFootSquare : null,
            styles.barHeadSquare,
            headShift,
          ]}
        />
      ) : (
        <View pointerEvents="none" style={[styles.rail, { backgroundColor: dark ? 'rgba(255,255,255,0.18)' : 'rgba(0,0,0,0.14)' }]} />
      )}
      {/* …and the ramp it begins on, on the same edge.

          It rides `headRamp` down to wherever the head currently is. In the
          lettered order there is no such node — that band shortens by a
          stepped LAYOUT instead (HEAD_LAYOUT_STEP), and a soft edge is what
          makes a 24pt step read as a bar growing rather than a bar jumping.
          Mark, 2026-12-27: "just putting a gradient on the top." */}
      {indexBar ? (
        <RailHead
          colors={[LINE_FILL_OUT, LINE_FILL]}
          right={INDEX_LINE_RIGHT}
          width={BAR_LINE_W}
          style={headRamp}
        />
      ) : null}

      {/* THE TAPER, where the rail goes under the dock. Mark, 2026-12-27:
          "on scroll down let the index scroll rail stretch out in the
          height direction all the way down to the bottom."

          It is a gradient and NOT a page-coloured veil over the rail —
          the rows scroll past behind this, so a veil would be a band of
          background sliding over somebody's track titles. */}
      {indexBar && bottomTail > 0 ? (
        <LinearGradient
          pointerEvents="none"
          colors={[LINE_FILL, LINE_FILL_OUT]}
          style={[styles.tail, { right: INDEX_LINE_RIGHT, width: BAR_LINE_W, height: bottomTail }]}
        />
      ) : null}

      {/* Year milestones — the hairline rail's form. The index bar prints its
          marks after the thumb instead; see below. */}
      {!indexBar && marks.map((m) => (
        <View key={m.year} pointerEvents="none" style={[styles.tickRow, { top: `${m.frac * 100}%` }]}>
          <Text style={[styles.tickText, { color: tickColor }]}>{m.year}</Text>
          <View style={[styles.tickDash, { backgroundColor: tickColor }]} />
        </View>
      ))}

      {/* THE LUMP — the rail's mark, swelling out of the line's side at the
          letter (or the month) you are on. Same fill as the line: the two
          merge into one silhouette.

          Its sibling text follows: scaling the shape would smear any letter
          inside it. */}
      {indexBar ? (
        <>
          {/* The swerve. Its box sits with the profile's own edge ON the
              bar's left edge, and the bay is carried `pad` past it so the
              two fills overlap and leave no hairline seam. Filled in the
              bar's colour: the agenda fills the same path with the page's
              and gets a cut — the inverse, which is what was asked for. */}
          {/* THE BACKSTOP, and nothing is supposed to touch it.
              It reaches LUMP_FRONT past the bar — the deepest the swerve
              ever goes, plus slack — because the one thing this clip must
              not do is take the nose off: Mark, 2026-12-18, "don't let its
              end taper cut off", which is what it did while the swerve was
              being truncated on the panel's edge.
              Top and bottom it clips to the bar's run, and that too is only
              a backstop: INDEX_PAD_V gives the swerve a full shoulder of
              room at 'A' and 'Z', so there is nothing left to cut off the
              end unless the rail is shorter than the whole alphabet needs.
              Clamping its position instead would decouple it from the
              letter, which is the mismatch this all started with.
              ONE SIDE, and it is the left. Mark, 2026-12-18: "make the
              notch on one side (left side)." It had a mirrored lobe on the
              bezel side for a few hours, from "on both sides when there's
              no thumb covering it"; a swell that only ever reads as the bar
              thickening is not worth a second SVG and a second style, and
              there is nothing cut at rest to mirror anyway. */}
          <View
            pointerEvents="none"
            style={[
              styles.lumpClip,
              { right: INDEX_LINE_RIGHT, width: BAR_LINE_W + LUMP_FRONT, borderRadius: BAR_LINE_W / 2 },
            ]}
          >
            <Reanimated.View
              pointerEvents="none"
              style={[styles.lump, { right: BAR_LINE_W - LUMP.pad }, lumpStyle]}
            >
              <Svg width={LUMP.svgW} height={LUMP.span}>
                {/* A SLIGHT GRADIENT along its depth. Mark, 2026-12-18:
                  "see if you can give it a slight gradient."

                  Right to left — the bar's own colour exactly where the two
                  meet, lifting toward the tip. That direction is the only
                  one available: the join to the bar is an abutment of two
                  fills, so the stop AT the edge has to be the bar's colour
                  or the gradient prints the seam it took three passes to
                  get rid of. Lifting rather than deepening because a tip
                  that darkens reads as a shadow under the bar, and this is
                  the part standing out of it.

                  In userSpaceOnUse, so it is in the path's own coordinates
                  and the scaleX that opens the swerve carries it along. */}
                <Defs>
                  <SvgGradient
                    id="lumpFade"
                    x1={LUMP.edgeX}
                    y1="0"
                    x2={LUMP.pad}
                    y2="0"
                    gradientUnits="userSpaceOnUse"
                  >
                    <Stop offset="0" stopColor={LINE_FILL} />
                    <Stop offset="1" stopColor={LUMP_TIP} />
                  </SvgGradient>
                </Defs>
                {/* Closed ON the edge, with no overset into the line. The
                  agenda laps its bay a point past its band; this one has
                  nothing to lap — the box is placed so its edgeX lands on
                  the line's own edge, and both fills are the one opaque
                  colour, so the two abut with no seam either way. */}
                <Path d={LUMP.bayD(LUMP.edgeX)} fill="url(#lumpFade)" />
              </Svg>
            </Reanimated.View>
          </View>
          {/* THE CALLOUT — the reading thrown clear of the hand, which is
              the grab strip and not the hairline the swerve comes out of.
              See CALLOUT_LINE_RIGHT. */}
          <Reanimated.View
            pointerEvents="none"
            style={[
              styles.callout,
              { right: CALLOUT_LINE_RIGHT, width: readoutW },
              calloutStyle,
            ]}
          >
            <AnimatedTextInput
              editable={false}
              defaultValue=""
              animatedProps={labelProps}
              style={[styles.calloutLetter, { width: readoutW, fontSize: readoutFont }]}
              underlineColorAndroid="transparent"
            />
          </Reanimated.View>
          {/* The same reading while the list is moving the mark. */}
          {ride ? (
            <RNAnimated.View pointerEvents="none" style={[StyleSheet.absoluteFill, ride]}>
              <Reanimated.View
                pointerEvents="none"
                style={[
                  styles.callout,
                  styles.restCallout,
                  { right: CALLOUT_LINE_RIGHT, width: readoutW },
                  restCalloutStyle,
                ]}
              >
                <AnimatedTextInput
                  editable={false}
                  defaultValue=""
                  animatedProps={restLabelProps}
                  style={[styles.calloutLetter, { width: readoutW, fontSize: readoutFont }]}
                  underlineColorAndroid="transparent"
                />
              </Reanimated.View>
            </RNAnimated.View>
          ) : null}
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
      {/* ── WHAT YOU ACTUALLY TOUCH ─────────────────────────────────────
          A REAL VIEW, and that is the whole point of it.

          Mark, 2026-12-18, twice: "the hitbox is hard to come by", then
          "does not even register". It was not the numbers. The grab area
          was a `.hitSlop()` on the gesture, and RNGH says in its own
          source (apple/RNGestureHandler.mm, gestureRecognizer:
          shouldReceiveTouch:) that this "only works for NEGATIVE values …
          as this method won't be triggered unless touch starts in the
          bounds of the attached view. To achieve similar effect with
          positive values of hitSlop one should set hitSlop for the
          underlying view."

          So on iOS the generous 72 × 130 zone never existed. The target
          was the attached view, which on the index bar is the LENS: 19 × 18
          with letters on it and 5 × 18 without. A 5pt-wide target is not a
          target, and no amount of moving it off the bezel was going to
          help. It is a view now, as wide as a thumb and as tall as the
          rail — and because it is the whole rail, the index is touched
          ABSOLUTELY, which is what an index is for.

          `railActive` still gates it: an invisible 44pt strip down the
          edge of an idle page would swallow whatever is under it. */}
      {indexBar ? (
        <>
          <GestureDetector gesture={pan}>
            <View
              testID="scrubber-grab"
              pointerEvents={railActive ? 'auto' : 'none'}
              accessible
              accessibilityRole="adjustable"
              accessibilityLabel="Scrub the list"
              accessibilityActions={A11Y_ACTIONS}
              onAccessibilityAction={onA11yAction}
              // Stops where the TRAVEL stops, not where the strip does: the
              // tail is under the floating dock, and a 48pt invisible strip
              // over the dock's own corner would swallow a tab press.
              style={[styles.grab, { bottom: bottomTail }]}
            />
          </GestureDetector>
          {/* WHERE YOU ARE: the thumb on its track, and nothing printed on
              the line itself.

              There WAS a lens in the lettered order — a translucent capsule
              inset a point inside the slab, with the letter reading through
              it. It went with the slab (Mark, 2026-12-27: the alphabet
              ruler matches the recent one exactly), and the thumb does the
              job it did: it rides the same slot the letters are printed on,
              so the letter beside it IS the reading.

              `pointerEvents="none"` on all of it because the strip
              underneath is the real target — these only have to say where
              they are. They are later siblings than the grab, so they paint
              over it without taking anything from it. */}
          {/* The track, under the thumb and centred on it, so the thumb
              sits ON a line rather than beside one. Inside the travelling
              layer like everything else here, so it arrives and leaves with
              the rail and needs no fade of its own. */}
          {indexBar ? (
            <RNAnimated.View
              pointerEvents="none"
              style={[
                styles.handleRail,
                {
                  right: HANDLE_LANE,
                  bottom: bottomTail,
                  backgroundColor: handleTrack,
                },
                headShift,
              ]}
            />
          ) : null}
          {/* …and its head ramps in with the hairline's, or the two lanes
              start at different rows. This is the lane that reads as "the
              line" on the library — the hairline at the bezel is a hair. */}
          {indexBar ? (
            <RailHead
              colors={[handleTrackOut, handleTrack]}
              right={HANDLE_LANE}
              width={HANDLE_RAIL_W}
              style={headRamp}
            />
          ) : null}
          {/* …and the track tapers with the line it runs beside, or the
              two disagree about where the rail ends. */}
          {indexBar && bottomTail > 0 ? (
            <LinearGradient
              pointerEvents="none"
              colors={[handleTrack, handleTrackOut]}
              style={[
                styles.tail,
                {
                  right: HANDLE_LANE,
                  width: HANDLE_RAIL_W,
                  height: bottomTail,
                },
              ]}
            />
          ) : null}
          {/* The thumb waits for the line to reach it. Its own travel
              starts at the top of the STRIP, which while the header is up
              is a screenful above the first track it could be pointing at
              — so until the head has climbed, there is nothing to point
              with. An RN Animated wrapper, not a prop on the thumb: the
              thumb's own transform is Reanimated's and one node cannot
              take both. (Null in the lettered order, where the band
              shortens by layout instead and there is no node to ride.) */}
          {indexBar ? (
            <RNAnimated.View pointerEvents="none" style={[StyleSheet.absoluteFill, headDot]}>
            {/* A SOLID stretch of the line, not a frosted chip. The frost
                was for a 26pt disc that had to be found over a row of
                titles; 2pt of it would have been a smudge, and a blur
                re-sampled every frame of a scroll for two points of width
                is the mood-gradient bet taken for nothing. Contrast does
                the whole job here: the track is 12% ink, this is 55%. */}
            <Reanimated.View
              pointerEvents="none"
              style={[styles.handle, { right: HANDLE_LANE, backgroundColor: handleInk }, handleStyle]}
            />
            {/* The dot at rest, moved by the list itself. See rideOffset. */}
            {ride ? (
              <Reanimated.View pointerEvents="none" style={[StyleSheet.absoluteFill, restStyle]}>
                <RNAnimated.View pointerEvents="none" style={[StyleSheet.absoluteFill, ride]}>
                  <View style={[styles.handle, styles.restHandle, { right: HANDLE_LANE, backgroundColor: handleInk }]} />
                </RNAnimated.View>
              </Reanimated.View>
            ) : null}
            </RNAnimated.View>
          ) : null}
        </>
      ) : (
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
          style={[styles.thumb, { backgroundColor: accent, borderColor: chrome }, thumbStyle]}
        />
      </GestureDetector>
      )}

      {/* ── THE ALPHABET, BESIDE THE RULER ──────────────────────────────────
          Mark, 2026-12-27: "place the reference letters next to the ruler
          with the alphabet letters."

          A bare column on the page — no fill, no backdrop, nothing but
          type. It used to BE the bar: the letters laid out inside the black
          slab, which is what the slab was for. Off it they are a scale read
          against the thumb sliding on the track two points to their right,
          and the one thing that stays is the arithmetic — `space-between`
          over the same band the thumb travels, so the letter level with the
          thumb is the letter you are on.

          `space-between` is also Mark's first note about this column:
          evenly spaced letters CANNOT collide. The proportional placement
          it replaced put each letter where its tracks began, which reads
          well on an even library and piles J through S into nine points on
          a real one.

          LAST in the tree and `pointerEvents="none"`, so the grab strip
          underneath — which covers this lane — still takes the drag. */}
      {indexBar ? (
        <View
          pointerEvents="none"
          // `bottom` with the tail, or every slot is a letter out.
          style={[styles.indexColumn, { bottom: bottomTail, minWidth: BAR_MIN_W }]}
        >
          {marks.map((m) => (
            // One line, always: a wrapped letter would shunt every letter
            // below it off the slot that is its whole meaning.
            <Text
              key={m.year}
              testID="scrubber-index-letter"
              numberOfLines={1}
              style={[styles.indexLetter, { color: letterInk }]}
            >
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
  // The line's last stretch, under the dock. Pinned to the foot of the
  // strip — which is the foot of the SCREEN, not of the travel — with its
  // height and lane set per render from `bottomTail`. See HEAD_FADE.
  tail: {
    position: 'absolute',
    bottom: 0,
  },
  // …and the caps it loses where one runs past. See the tail's JSX.
  barFootSquare: {
    borderBottomLeftRadius: 0,
    borderBottomRightRadius: 0,
  },
  barHeadSquare: {
    borderTopLeftRadius: 0,
    borderTopRightRadius: 0,
  },
  // The line's FIRST stretch, the mirror of `tail`: pinned to the head of
  // the strip and translated down to wherever the line currently begins.
  // Lane and fill are set per render, like the tail's. See RailHead.
  railHead: {
    position: 'absolute',
    top: 0,
    height: HEAD_FADE,
  },
  // The line itself. One hairline on the bezel, and its fill is shared with
  // the lump, which is what lets the swell merge into it. `right` and width
  // are set per render so the one silhouette is described in one place.
  indexBackdrop: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    borderRadius: 999,
    backgroundColor: LINE_FILL,
  },
  // The letters. No width and no fill: with only `right` set it takes its
  // content's width, which is the auto-sizing, and there is nothing behind
  // them but the page. See LETTER_LANE.
  indexColumn: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    right: LETTER_LANE,
    // A floor, not a size, so the lane the rows keep clear does not breathe
    // with the glyph. See BAR_MIN_W.
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: INDEX_PAD_V,
    paddingHorizontal: INDEX_PAD_H,
  },
  indexLetter: {
    // A FIXED line box, because the slot travel is computed from it (see
    // slotStep). Letting the font decide would drift the thumb off the
    // letters by a point per slot, which compounds all the way down.
    height: LETTER_H,
    lineHeight: LETTER_H,
    textAlign: 'center',
    fontSize: 9.5,
    // THIN, as asked — and it genuinely is: utils/fonts maps 300 to
    // Figtree_300Light, which is loaded. fontWeight alone would have drawn
    // regular and looked like the ask was ignored.
    fontWeight: '300',
    letterSpacing: 0.2,
    // Colour is per render: it is the PAGE's ink now, not white on a slab.
    // See `letterInk`.
  },
  // Spans the rail's run exactly and reaches LUMP_FRONT past the line, so
  // the swerve has room to open without the clip taking its nose off.
  // `right`, width and radius are all set per render; see the JSX.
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
  // The callout: its own piece, in the line's colour so the two read as the
  // same control even though they are not one shape. White on black, which
  // is the one place this rail still is — a reading held clear of a hand
  // has to be found at a glance.
  // Width is set per render — a letter and a date are not the same box.
  callout: {
    position: 'absolute',
    top: 0,
    height: CALLOUT_H,
    borderRadius: CALLOUT_R,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: LINE_FILL,
  },
  // Size and width per render too: "so it can be well seen and read" set 22
  // for a single glyph at arm's length, which is far too loud for a date.
  calloutLetter: {
    color: '#FFFFFF',
    // THIN, like the alphabet it is reading off. At 700 it was the heaviest
    // thing on the page beside a bar of 300-weight letters — the one place
    // the index stopped looking like itself. utils/fonts maps this to
    // Figtree_300Light, so it is a genuinely lighter face and not a synthetic
    // weight iOS would refuse to make.
    fontWeight: '300',
    padding: 0,
    margin: 0,
    textAlign: 'center',
  },
  /**
   * The grab strip: the rail's REAL touch target.
   *
   * Full height of the rail and INDEX_GRAB_W across, anchored OUTBOARD of
   * the ruler (INDEX_GRAB_RIGHT) rather than to the screen's edge, so it
   * covers the track and the alphabet beside it and spends the rest of its
   * width on the thumb's side. Paints nothing. It exists because a
   * gesture's `hitSlop` cannot enlarge a target on iOS — see the note by it
   * in the JSX.
   *
   * The band it leaves bare at the bezel is deliberate: that is where the
   * music rows' ⋯ lives (Mark, 2026-12-26), and it is also where the
   * system's own back-swipe is watching.
   */
  grab: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    right: INDEX_GRAB_RIGHT,
    width: INDEX_GRAB_W,
  },
  // The track the thumb runs on, inboard of the line and outboard of the
  // letters. See HANDLE_D.
  handleRail: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    width: HANDLE_RAIL_W,
    borderRadius: HANDLE_RAIL_W / 2,
  },
  handle: {
    position: 'absolute',
    top: 0,
    // The track's width, and the track's lane: a darker stretch OF the
    // line rather than a thing resting on it. See HANDLE_D.
    width: HANDLE_W,
    // The DRAGGING length. It rests at HANDLE_DOT by scaling down — see
    // HANDLE_REST_S.
    height: HANDLE_D,
    // Capsule ends, so it is the same shape at every length.
    borderRadius: HANDLE_W / 2,
  },
  // Centred on the ridden point by layout, so the native transform is the
  // position and nothing else.
  restHandle: { top: -HANDLE_D / 2, transform: [{ scaleY: HANDLE_REST_S }] },
  restCallout: { top: -CALLOUT_H / 2 },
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
