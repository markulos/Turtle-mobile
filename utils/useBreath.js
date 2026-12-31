import { useEffect, useRef } from 'react';
import { Animated, Easing } from 'react-native';

/**
 * A value that goes 0 to 1 and back for as long as the view is there: a live
 * dot, three typing dots.
 *
 * React Native's own Animated on the native driver, on purpose. It moves the
 * one view it is on. A Reanimated value with a transform updates the whole
 * app's tree on every frame, also behind another tab, and every scroll has to
 * share the frame with it (measured 2026-12-31, see SwipeHints).
 */
export function useBreath({ halfMs, delay = 0, easing = Easing.inOut(Easing.quad) }) {
  const value = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const half = (toValue) => Animated.timing(value, { toValue, duration: halfMs, easing, useNativeDriver: true });
    const loop = Animated.loop(Animated.sequence([half(1), half(0)]));
    const later = setTimeout(() => loop.start(), delay);
    return () => { clearTimeout(later); loop.stop(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, halfMs, delay]);
  return value;
}

/** `value` going 0 to 1, read as `from` to `to`. */
export const across = (value, from, to) => value.interpolate({ inputRange: [0, 1], outputRange: [from, to] });

export default useBreath;
