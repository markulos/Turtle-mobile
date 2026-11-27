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
 * Four transforms on the native driver, which is the same choice MarqueeText
 * and ClaudeTurtleBuddy's header note explain: no shared value, no frame
 * callback, nothing that needs the UI runtime. Once started these run
 * entirely on the native side and cost the JS thread nothing at all.
 *
 * It also only runs while something is PLAYING. A looping animation over a
 * translucent surface is the mood wash's old mistake in miniature — see
 * MoodWash's header for what a forever-clock above a blur did to this app —
 * and bars that wave while the music is paused are a lie besides.
 */
import React, { useEffect, useMemo, useRef } from 'react';
import { Animated, Easing, StyleSheet, View } from 'react-native';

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
  // One value per bar, 0 → 1 of the box's height.
  const levels = useRef(null);
  if (!levels.current || levels.current.length !== count) {
    levels.current = Array.from({ length: count }, () => new Animated.Value(BAR_REST));
  }
  const values = levels.current;

  useEffect(() => {
    if (!playing) {
      // Down to the resting line together, rather than freezing mid-wave —
      // a stopped equaliser caught at random heights reads as broken.
      const settle = values.map((v) => Animated.timing(v, {
        toValue: BAR_REST, duration: 220, easing: Easing.out(Easing.quad), useNativeDriver: true,
      }));
      const all = Animated.parallel(settle);
      all.start();
      return () => all.stop();
    }

    const loops = values.map((v, i) => {
      const { period, delay } = barTiming(i);
      return Animated.loop(Animated.sequence([
        Animated.delay(delay),
        Animated.timing(v, {
          toValue: BAR_MAX, duration: period, easing: Easing.inOut(Easing.sin), useNativeDriver: true,
        }),
        Animated.timing(v, {
          toValue: BAR_MIN, duration: period, easing: Easing.inOut(Easing.sin), useNativeDriver: true,
        }),
      ]));
    });
    loops.forEach((l) => l.start());
    return () => loops.forEach((l) => l.stop());
  }, [playing, values]);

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
              transform: [{ scaleY: v }],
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
