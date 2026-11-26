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
      style={[StyleSheet.absoluteFill, radius ? { borderRadius: radius } : null]}
      colors={colors}
      start={start}
      end={end}
    />
  );
}

export default React.memo(MoodWash);
