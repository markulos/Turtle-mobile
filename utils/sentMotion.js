/**
 * THE APP ANSWERS A PRESS BY MOVING, ONCE.
 *
 * Three short moves for things a person just did: what they sent RISES out of
 * the composer, the arrow on the send key FLIES off, a mark they made POPS.
 * Each is one native run of a fifth to a quarter of a second, started by the
 * press and never repeated, so nothing here runs while the app is at rest
 * (utils/nativeLoop says what repeating costs).
 *
 * With Reduce Motion on, nothing moves: the haptic and the changed glyph
 * already say it.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { AccessibilityInfo, Animated, Easing } from 'react-native';

let still = false;
try {
  AccessibilityInfo.isReduceMotionEnabled?.()?.then?.((on) => { still = !!on; })?.catch?.(() => {});
  AccessibilityInfo.addEventListener?.('reduceMotionChanged', (on) => { still = !!on; });
} catch { /* no such setting here: things move */ }

/** For tests, and for whoever needs to know. */
export const motionIsStill = () => still;

/** How long after it was made a message still counts as just sent. */
export const FRESH_MS = 900;

/** Was this made a moment ago? A list that mounts old rows must not move them. */
export function justMade(at, now = Date.now()) {
  const t = typeof at === 'number' ? at : Date.parse(at);
  return Number.isFinite(t) && now - t < FRESH_MS && now - t > -FRESH_MS;
}

const run = (value, ms, easing) => {
  value.setValue(0);
  Animated.timing(value, { toValue: 1, duration: ms, easing, useNativeDriver: true }).start();
};

/**
 * What was just sent comes up from the composer into its place.
 * `id` is the row's own: a list reuses its cells, so the cell alone cannot say
 * whether this message was already shown. `dim` is how strong it is drawn when
 * it is up: one still on its way is held back a little.
 */
export function useRise(id, fresh, dim = 1) {
  const value = useRef(null);
  const shown = useRef(null);
  if (!value.current) value.current = new Animated.Value(fresh && !still ? 0 : 1, { useNativeDriver: true });
  // Before the frame is drawn: a reused cell would show the message in its place
  // for one frame and then drop it down again.
  useLayoutEffect(() => {
    if (shown.current === id) return;
    shown.current = id;
    if (fresh && !still) run(value.current, 240, Easing.bezier(0.2, 0.9, 0.25, 1));
  }, [id, fresh]);
  return useMemo(() => ({
    opacity: value.current.interpolate({ inputRange: [0, 0.6, 1], outputRange: [0, dim, dim] }),
    transform: [
      { translateY: value.current.interpolate({ inputRange: [0, 1], outputRange: [22, 0] }) },
      { scale: value.current.interpolate({ inputRange: [0, 1], outputRange: [0.94, 1] }) },
    ],
  }), [dim]);
}

/** The arrow leaves through the top of its key and a new one comes up from below. */
export function useFlyOff(distance = 24) {
  const value = useRef(null);
  if (!value.current) value.current = new Animated.Value(1, { useNativeDriver: true });
  const fly = useCallback(() => { if (!still) run(value.current, 320, Easing.inOut(Easing.quad)); }, []);
  const style = useMemo(() => ({
    transform: [{
      translateY: value.current.interpolate({
        inputRange: [0, 0.5, 0.501, 1], outputRange: [0, -distance, distance, 0],
      }),
    }],
  }), [distance]);
  return [style, fly];
}

/**
 * A mark that was just made: up a little and back. `of` is what it is a mark
 * ON: going from an unmarked photo to a marked one is not marking it.
 */
export function usePop(on, of = null) {
  const value = useRef(null);
  const was = useRef({ on, of });
  if (!value.current) value.current = new Animated.Value(1, { useNativeDriver: true });
  useEffect(() => {
    if (on && !was.current.on && was.current.of === of && !still) run(value.current, 280, Easing.out(Easing.quad));
    was.current = { on, of };
  }, [on, of]);
  return useMemo(() => ({
    transform: [{
      scale: value.current.interpolate({ inputRange: [0, 0.35, 0.7, 1], outputRange: [0.8, 1.32, 0.95, 1] }),
    }],
  }), []);
}
