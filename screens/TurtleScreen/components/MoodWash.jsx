/**
 * MoodWash — the light in the room the now-playing card is in.
 *
 * Mark, 2026-11-26: "let the backdrop have a gradient and light tint
 * depending on the mood of the song … keep it simple and subtle — can even
 * make it change a bit depending on the current soundwave so the gradient is
 * ambient aware". Then, a release later: "since the last update for gradient
 * the app is super laggy can you make it lightweight?"
 *
 * ── WHY IT WAS LAGGY, so nobody builds it that way again ─────────────────
 *
 * The first version was two full-screen gradients, each with its own
 * animated opacity, on a clock repeating forever on the UI thread. Every one
 * of those words is a cost, and together they were a bad one:
 *
 *   · the wash sits ABOVE a full-screen BlurView, and anything that changes
 *     above a blur makes the system blur that region AGAIN. Two layers
 *     changing sixty times a second meant re-blurring the whole screen sixty
 *     times a second.
 *   · the clock ran for the life of the card — which is the life of the
 *     TRACK — so it was doing that while the card was a strip at the bottom
 *     of the screen with the wash barely visible, and while the music was
 *     paused, and while you were somewhere else in the app entirely.
 *
 * ── What it is now ───────────────────────────────────────────────────────
 *
 * ONE gradient. No animated component, no shared value, no clock, nothing
 * on the UI thread at all. The drift rides the thing that is ALREADY moving:
 * how far through the track you are. The card re-renders twice a second for
 * the progress bar regardless, and the wash's angle is a pure function of
 * that — so the ambience is free, and it is more honestly "aware" than a
 * decorative clock ever was, because it really is the music moving it.
 *
 * `React.memo` with a BUCKETED progress is the last of it: a render twice a
 * second would still invalidate the blur twice a second, so the component is
 * only given a new angle every few seconds. Over a whole song the light
 * crosses a third of the card, which at that step size is far too small a
 * move to see as a step — you only notice, looking back, that it is not
 * where it was.
 */
import React, { useMemo } from 'react';
import { StyleSheet } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { moodOf, moodWash, washAngle } from '../../../utils/trackMood';

/**
 * How often the light is allowed to move, in seconds of playback.
 *
 * The one knob between "free" and "visibly stepping". At four seconds a
 * three-minute song gets forty-five updates and moves a third of the card,
 * so each step is under a percent of the width.
 */
export const WASH_STEP_S = 4;

/**
 * ── PAINTED SMALL, SHOWN FULL SIZE ───────────────────────────────────────
 *
 * expo-linear-gradient paints on the CPU: each time a stop moves it fills a
 * bitmap the size of the view, on the main thread. The player's glass is the
 * size of the window, so every step of the wash was a full screen of pixels
 * and one frame of 45 to 65 ms, every four seconds that music played, over
 * whatever was being scrolled (measured on the test phone, 2026-12-30).
 *
 * A gradient has no detail to lose. It is painted at an eighth of the size
 * and scaled up by the compositor, a sixty-fourth of the pixels for the same
 * picture; its stops are fractions of its box, so the angle is the same one.
 *
 * WASH_COVER is a little more than eight, because an eighth of the width is
 * rounded to a pixel and eight times the rounding can fall short of the edge.
 * What runs over is clipped by the pane, which clips everything in it.
 */
export const WASH_SHRINK = 8;
export const WASH_COVER = WASH_SHRINK * 1.08;

/** The progress the wash actually sees — quantised, so it re-renders rarely. */
export function washStep(position, duration) {
  const d = Number(duration) || 0;
  if (!(d > 0)) return 0;
  const p = Math.min(d, Math.max(0, Number(position) || 0));
  return Math.round(p / WASH_STEP_S) * WASH_STEP_S / d;
}

function MoodWash({ trackKey, progress = 0, radius = 0 }) {
  const mood = useMemo(() => moodOf(trackKey), [trackKey]);
  const colors = useMemo(() => moodWash(mood), [mood]);
  const { start, end } = useMemo(() => washAngle(progress, mood.drift), [progress, mood.drift]);

  return (
    <LinearGradient
      pointerEvents="none"
      testID="mood-wash"
      style={[styles.wash, radius ? { borderRadius: radius / WASH_SHRINK } : null]}
      colors={colors}
      start={start}
      end={end}
    />
  );
}

const styles = StyleSheet.create({
  wash: {
    position: 'absolute',
    left: 0,
    top: 0,
    width: `${100 / WASH_SHRINK}%`,
    height: `${100 / WASH_SHRINK}%`,
    transformOrigin: 'top left',
    transform: [{ scale: WASH_COVER }],
  },
});

export default React.memo(MoodWash);
