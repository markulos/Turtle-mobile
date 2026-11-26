/**
 * MoodWash — the light in the room the now-playing card is in.
 *
 * Mark, 2026-11-26: "let the backdrop have a gradient and light tint
 * depending on the mood of the song … keep it simple and subtle — can even
 * make it change a bit depending on the current soundwave so the gradient is
 * ambient aware".
 *
 * Two gradients, crossed: one leaning in from the top-left in the track's own
 * hue, one from the bottom-right in its neighbour (utils/trackMood says where
 * those come from, and is honest that they are derived from the track's NAME
 * rather than from its audio — the player hands out no samples to read).
 *
 * ── The ambience ─────────────────────────────────────────────────────────
 *
 * The same deal SoundwaveArt strikes, and for the same reason: it is not
 * listening, so what it has to work with is the play state. ONE clock on the
 * UI thread, two slow counter-phase oscillations off it, and an `energy`
 * value that fades the movement in on play and out on pause. The wash still
 * SHOWS when paused — a card that lost its colour the moment you stopped the
 * music would read as a bug — it simply stops moving.
 *
 * Deliberately slower than anything else on this card by an order of
 * magnitude. At eleven seconds a cycle you cannot catch it moving; you only
 * notice, if you look away and back, that the light is not where it was.
 * Anything quicker is a lava lamp behind somebody's album art.
 */
import React, { useEffect, useMemo } from 'react';
import { StyleSheet } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import Reanimated, {
  Easing, useAnimatedStyle, useSharedValue, withRepeat, withTiming,
} from 'react-native-reanimated';
import { moodOf, moodWash } from '../../../utils/trackMood';

const AnimatedGradient = Reanimated.createAnimatedComponent(LinearGradient);

/** One full cycle of the drift. Long on purpose — see the note above. */
export const DRIFT_MS = 11000;
/** How long the movement takes to arrive on play and leave on pause. */
const SETTLE_MS = 900;

/**
 * Where one of the two washes is in its cycle, 0…1 → an opacity multiplier.
 *
 * Pure and exported because "subtle" is a number and this is the number. The
 * floor matters as much as the ceiling: a wash that faded to nothing would
 * blink the card's colour out twice a cycle.
 */
export function breath(phase, energy) {
  'worklet';
  const wave = 0.5 + 0.5 * Math.sin(2 * Math.PI * phase);
  // 0.62 at rest, up to 1.0 at the top of the swing while playing.
  return 0.62 + 0.38 * wave * energy;
}

function MoodWash({ trackKey, playing = false, radius = 0 }) {
  const mood = useMemo(() => moodOf(trackKey), [trackKey]);
  const wash = useMemo(() => moodWash(mood), [mood]);

  const clock = useSharedValue(0);
  const energy = useSharedValue(0);

  useEffect(() => {
    // Runs for the life of the view rather than of the playback, so a pause
    // settles the movement out from where it is instead of freezing it and
    // then jumping on resume. Same shape as SoundwaveArt's.
    clock.value = 0;
    clock.value = withRepeat(
      withTiming(1, { duration: Math.round(DRIFT_MS / mood.drift), easing: Easing.linear }),
      -1,
      false,
    );
  }, [clock, mood.drift]);

  useEffect(() => {
    energy.value = withTiming(playing ? 1 : 0, {
      duration: SETTLE_MS,
      easing: Easing.inOut(Easing.quad),
    });
  }, [playing, energy]);

  // Counter-phase, so one corner is coming up as the other is going down and
  // the light appears to move across the card rather than to pulse.
  const warmStyle = useAnimatedStyle(() => ({ opacity: breath(clock.value, energy.value) }));
  const coolStyle = useAnimatedStyle(() => ({ opacity: breath(clock.value + 0.5, energy.value) }));

  return (
    <Reanimated.View
      pointerEvents="none"
      testID="mood-wash"
      style={[StyleSheet.absoluteFill, { borderRadius: radius, overflow: 'hidden' }]}
    >
      <AnimatedGradient
        pointerEvents="none"
        style={[StyleSheet.absoluteFill, warmStyle]}
        colors={wash.warm}
        start={{ x: 0, y: 0 }}
        end={{ x: 0.9, y: 1 }}
      />
      <AnimatedGradient
        pointerEvents="none"
        style={[StyleSheet.absoluteFill, coolStyle]}
        colors={wash.cool}
        start={{ x: 1, y: 0.1 }}
        end={{ x: 0.1, y: 1 }}
      />
    </Reanimated.View>
  );
}

export default React.memo(MoodWash);
