/**
 * SoundBars — a little equaliser, for saying "this is playing" in a circle.
 *
 * Mark, 2026-11-26: "let it be a simple animated soundbars icons and not a
 * pause icon".
 *
 * A transport glyph on the chat head was answering the wrong question. The
 * ball is not a button you press to pause — it is the thing that says the
 * music is still there while the bar is put away, and tapping it brings the
 * bar back. Bars that move say that; a pause glyph says "press me to
 * resume", which is not what happens.
 *
 * ── IT IS RN Animated, NOT A WORKLET, AND THAT IS DELIBERATE ─────────────
 *
 * Four transforms, each one native loop (utils/nativeLoop), which is what makes
 * them cost the JS thread nothing at all. They were loops of steps until
 * 2026-12-31, and this note said the same: but every step that ended was an
 * update of the whole app, eight a second, on every page, while music played.
 *
 * It also only runs while something is PLAYING. A looping animation over a
 * translucent surface is the mood wash's old mistake in miniature — see
 * MoodWash's header for what a forever-clock above a blur did to this app —
 * and bars that wave while the music is paused are a lie besides.
 */
import React, { useEffect, useMemo, useRef } from 'react';
import { Animated, Easing, StyleSheet, View } from 'react-native';
import { along, pathOf, repeat } from '../utils/nativeLoop';

/** How tall a bar gets, as a fraction of the box, at each end of its swing. */
export const BAR_MIN = 0.28;
export const BAR_MAX = 1;

/** Where a bar sits when nothing is playing: low, level, and still. */
export const BAR_REST = 0.36;

/**
 * The swing of one bar.
 *
 * Pure and exported because the ONE thing that makes an equaliser read as an
 * equaliser rather than as a row of blinking lights is that the bars do not
 * agree with each other. Two bars sharing a duration and a phase look like
 * one wide bar; all four sharing them look like a shutter. So each gets its
 * own period and its own head start, and the periods are deliberately not
 * multiples of one another — four bars on 420/560/360/640ms drift apart and
 * only re-align every few seconds, which is what makes it look alive.
 */
export const PERIODS = [420, 560, 360, 640];
export const PHASES = [0, 180, 90, 300];

export function barTiming(i) {
  const n = PERIODS.length;
  return { period: PERIODS[i % n], delay: PHASES[i % n] };
}

/** One swing of a bar as a curve: its head start, up to the top, down again. */
const SWINGS = PERIODS.map((_, i) => {
  const { period, delay } = barTiming(i);
  const ease = Easing.inOut(Easing.sin);
  return pathOf([[delay, 0], [period, 1, ease], [period, 0, ease]]);
});
const swingOf = (i) => SWINGS[i % SWINGS.length];

function SoundBars({
  count = 4,
  /** The box the bars fill. */
  width = 22,
  height = 18,
  gap = 3,
  colour = '#FFFFFF',
  playing = true,
  testID = 'sound-bars',
}) {
  // Where each bar is in its swing, and how much of the swing shows: 0 is the
  // resting line, 1 the full wave.
  const clocks = useRef(null);
  if (!clocks.current || clocks.current.length !== count) {
    clocks.current = Array.from({ length: count }, () => new Animated.Value(0));
  }
  const values = clocks.current;
  const lively = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    // Up from the resting line together, and back down to it together, rather
    // than freezing mid-wave: a stopped equaliser caught at random heights
    // reads as broken.
    const settle = Animated.timing(lively, {
      toValue: playing ? 1 : 0, duration: 220, easing: Easing.out(Easing.quad), useNativeDriver: true,
    });
    settle.start();
    return () => settle.stop();
  }, [playing, lively]);

  const stopping = useRef(null);
  useEffect(() => {
    if (!playing) return undefined;
    // Stopping acts on the VALUE, so a late stop from before would end these.
    clearTimeout(stopping.current);
    const loops = values.map((v, i) => { v.setValue(0); return repeat(v, swingOf(i)); });
    loops.forEach((l) => l.start());
    return () => {
      // After they have come down to the line: they are not seen to stop.
      stopping.current = setTimeout(() => loops.forEach((l) => l.stop()), 240);
    };
  }, [playing, values]);

  const heights = useMemo(() => values.map((v, i) => Animated.add(
    BAR_REST,
    Animated.multiply(lively, along(v, swingOf(i), BAR_MIN - BAR_REST, BAR_MAX - BAR_REST)),
  )), [values, lively]);

  const barW = useMemo(
    () => Math.max(1, (width - gap * (count - 1)) / count),
    [width, gap, count],
  );

  return (
    <View
      style={[styles.row, { width, height, gap }]}
      pointerEvents="none"
      testID={testID}
    >
      {values.map((v, i) => (
        <Animated.View
          key={i}
          testID={`${testID}-${i}`}
          style={[
            styles.bar,
            {
              width: barW,
              height,
              borderRadius: barW / 2,
              backgroundColor: colour,
              // scaleY, NOT height: only a transform can go on the native
              // driver, and a height animation would re-lay-out four views
              // sixty times a second on the JS thread.
              transform: [{ scaleY: heights[i] }],
            },
          ]}
        />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  // Bottom-aligned, so a bar that shrinks sinks rather than closing in on
  // its own middle — which is what an equaliser does and a pulse does not.
  row: { flexDirection: 'row', alignItems: 'flex-end' },
  bar: { transformOrigin: 'bottom' },
});

export default React.memo(SoundBars);
