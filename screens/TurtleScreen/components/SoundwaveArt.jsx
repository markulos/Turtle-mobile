/**
 * SoundwaveArt — the spectrum analyser an MP3 player used to have.
 *
 * Mark, 2026-11-25: "add a settings for having some kind of soundwave art like
 * old mp3 players used to have."
 *
 * ── WHAT IT IS NOT, said plainly ───────────────────────────────────────────
 *
 * It is NOT listening. The player this vault uses hands out position, duration
 * and a play flag, and nothing else — no FFT, no amplitude, no sample buffer —
 * so there is no honest way to make these bars the music. They are a DECORATED
 * PLAY STATE: they move while a track is playing, they settle when it is
 * paused, and that is the whole of the claim.
 *
 * Which is still the thing being asked for. What those old players actually
 * gave you, nine times out of ten, was the FEELING that the device was doing
 * something — and a fake that is honest in the code and pleasant on the glass
 * is better than a real analyser that cannot be built here.
 *
 * ── How it moves ──────────────────────────────────────────────────────────
 *
 * ONE shared value, a clock, repeating forever on the UI thread. Every bar
 * derives its own height from it with a different speed and phase, so the row
 * never repeats visibly while costing one animation rather than twenty-eight.
 * No re-render per frame, and nothing for the JS thread to miss while the
 * progress poll is running underneath.
 *
 * `energy` is the second value and is what makes pause read as pause: the bars
 * fall to their floor over a beat rather than freezing mid-bounce, which is
 * the thing that looks broken.
 */
import React, { useEffect, useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import Reanimated, {
  Easing, useAnimatedStyle, useSharedValue, withRepeat, withTiming,
} from 'react-native-reanimated';

/** How many bars. Enough to read as a spectrum, few enough to stay chunky. */
export const BAR_COUNT = 28;
/** One full cycle of the slowest bar. */
const CLOCK_MS = 2400;
/** How long the bars take to rise on play and fall on pause. */
const SETTLE_MS = 420;

/**
 * Each bar's own speed and phase, and the shape of the row.
 *
 * Pure, exported and tested: this is the only part of a visualiser that can be
 * wrong in a way worth catching. The CENTRE bars are taller — a flat row of
 * equal bars reads as a loading indicator, and every analyser ever built
 * leaned on the low end being louder.
 */
export function barProfile(i, count = BAR_COUNT) {
  const n = Math.max(1, count - 1);
  const t = i / n;                       // 0…1 across the row
  // A soft arch, fullest in the middle, never quite zero at the ends.
  const arch = 0.45 + 0.55 * Math.sin(Math.PI * t);
  return {
    // Primes-ish multipliers so the bars drift out of step and the row does
    // not visibly loop on the clock's period.
    speed: 0.6 + ((i * 7) % 11) / 11,
    phase: ((i * 5) % 13) / 13,
    arch,
  };
}

function Bar({ index, clock, energy, colour, count }) {
  const { speed, phase, arch } = useMemo(() => barProfile(index, count), [index, count]);
  const style = useAnimatedStyle(() => {
    'worklet';
    const wave = 0.5 + 0.5 * Math.sin(2 * Math.PI * (clock.value * speed + phase));
    // Floor + what the music is "doing". At rest (energy 0) every bar is the
    // floor, which is a quiet even row rather than a frozen waveform.
    const h = 0.16 + 0.84 * arch * wave * energy.value;
    return { height: `${Math.round(h * 100)}%` };
  });
  return <Reanimated.View style={[styles.bar, { backgroundColor: colour }, style]} />;
}

export default function SoundwaveArt({ playing, colour, count = BAR_COUNT, testID = 'soundwave-art' }) {
  const clock = useSharedValue(0);
  const energy = useSharedValue(0);

  useEffect(() => {
    // The clock runs for the life of the view, not of the playback: starting
    // and stopping it would make the bars jump to a new phase every time the
    // music is paused, where `energy` lets them rise and fall from where they
    // already are.
    clock.value = 0;
    clock.value = withRepeat(withTiming(1, { duration: CLOCK_MS, easing: Easing.linear }), -1, false);
  }, [clock]);

  useEffect(() => {
    energy.value = withTiming(playing ? 1 : 0, {
      duration: SETTLE_MS,
      easing: Easing.out(Easing.cubic),
    });
  }, [playing, energy]);

  const bars = useMemo(() => Array.from({ length: count }, (_, i) => i), [count]);

  return (
    <View style={styles.row} pointerEvents="none" testID={testID}>
      {bars.map((i) => (
        <Bar key={i} index={i} clock={clock} energy={energy} colour={colour} count={count} />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  // Bars grow from the FLOOR: the row is bottom-aligned and each bar is a
  // percentage of it, so one animated property per bar and no layout.
  row: {
    ...StyleSheet.absoluteFillObject,
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'space-between',
    paddingHorizontal: 10,
    paddingBottom: 10,
  },
  bar: { flex: 1, marginHorizontal: 1, borderRadius: 2, minHeight: 2 },
});
