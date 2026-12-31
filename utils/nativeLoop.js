import { useEffect, useMemo, useRef } from 'react';
import { Animated, Easing } from 'react-native';

/**
 * MOTION THAT REPEATS, FOR NOTHING.
 *
 * `Animated.loop(Animated.sequence([up, down]))` looks native and is not. React
 * Native cannot loop a sequence on the native side, so JavaScript starts every
 * step; and each time a native animation ENDS, every view on that value renders
 * again and the whole app gets an update. On an iPhone 13 that is 35 ms of
 * JavaScript a step, on whatever page you are, seen or not: the four bars of the
 * music ball alone did it eight times a second (measured 2026-12-31).
 *
 * So one round is ONE straight run from 0 to 1, repeated by the native side, and
 * the shape is in the curve the views read. It never ends, so it never wakes
 * JavaScript. Reanimated is no way out: its transforms update the whole app on
 * every frame (see SwipeHints).
 */

const POINTS = 8;

/**
 * One round as a curve. `steps` is a list of `[ms, to, easing]`, starting at
 * `from`; a step to where it already is, is a pause.
 */
export function pathOf(steps, from = 0) {
  const ms = steps.reduce((sum, [t]) => sum + t, 0);
  const at = [0];
  const y = [from];
  let t0 = 0;
  let y0 = from;
  steps.forEach(([t, to, easing = Easing.linear]) => {
    if (!(t > 0)) return;
    const n = to === y0 ? 1 : POINTS;
    for (let i = 1; i <= n; i += 1) {
      at.push((t0 + (t * i) / n) / ms);
      y.push(i === n ? to : y0 + (to - y0) * easing(i / n));
    }
    t0 += t;
    y0 = to;
  });
  at[at.length - 1] = 1;
  return { ms, at, y };
}

/** Up and down again, eased both ways. */
export const breathPath = (halfMs, easing = Easing.inOut(Easing.quad)) => pathOf([[halfMs, 1, easing], [halfMs, 0, easing]]);

/** The curve as a style value: where it says 0 this is `from`, where 1, `to`. */
export const along = (value, path, from = 0, to = 1, unit = '') => value.interpolate({
  inputRange: path.at,
  outputRange: path.y.map((v) => { const out = from + (to - from) * v; return unit ? `${out}${unit}` : out; }),
});

/** Round after round, for ever or `iterations` times. Start it from 0. */
export const repeat = (value, path, iterations = -1) => Animated.timing(value, {
  toValue: 1, duration: path.ms, easing: Easing.linear, iterations, useNativeDriver: true,
});

/**
 * A breath for as long as the view is there: a live dot, three typing dots.
 * Returns `(from, to, unit)`, the style value between the two.
 */
export function useBreath({ halfMs, delay = 0, easing }) {
  const value = useRef(new Animated.Value(0)).current;
  // The shape is chosen once: an easing written in place is new every render.
  const path = useRef(null);
  if (path.current === null) path.current = breathPath(halfMs, easing);
  useEffect(() => {
    const run = repeat(value, path.current);
    const later = setTimeout(() => run.start(), delay);
    return () => { clearTimeout(later); run.stop(); };
  }, [value, delay]);
  return useMemo(() => (from, to, unit) => along(value, path.current, from, to, unit), [value]);
}
