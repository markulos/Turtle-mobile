import React, { useEffect, useRef } from 'react';
import { Animated, Easing } from 'react-native';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import { useScreenFocusRef } from '../../../utils/useScreenFocusRef';

/** A hint is read once. Three breaths, then the arrows rest where they are. */
export const HINT_BREATHS = 3;
const HALF_BREATH_MS = 1500;

/**
 * The calendar's two faint arrows: up for the month before, down for the next.
 *
 * They used to breathe for as long as the Planner was open, on a Reanimated
 * value, and Reanimated answers each frame of a moving transform with an update
 * of the WHOLE app's tree. So the phone did 60 of those a second with nobody
 * touching it, on the Agenda, the Inbox and Focus too, where the arrows cannot
 * be seen, and every scroll had to share the frame with them (iPhone 13,
 * 2026-12-31: a third of the main thread, at rest).
 *
 * Now they move only while the calendar is the page in front, on the native
 * driver, which touches these two views and nothing else, and they stop.
 */
export default function SwipeHints({ active = true, bottom, color, topStyle, bottomStyle }) {
  const breath = useRef(new Animated.Value(0)).current;
  const running = useRef(null);
  const activeRef = useRef(active);
  activeRef.current = active;

  const stop = () => {
    running.current?.stop();
    running.current = null;
    breath.setValue(0);
  };
  const start = () => {
    stop();
    const half = (toValue) => Animated.timing(breath, {
      toValue, duration: HALF_BREATH_MS, easing: Easing.inOut(Easing.quad), useNativeDriver: true,
    });
    running.current = Animated.loop(Animated.sequence([half(1), half(0)]), { iterations: HINT_BREATHS });
    running.current.start();
  };

  const screenFocused = useScreenFocusRef({
    onFocus: () => { if (activeRef.current) start(); },
    onBlur: stop,
  });
  useEffect(() => {
    if (active && screenFocused.current) start();
    return stop;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);

  const opacity = breath.interpolate({ inputRange: [0, 1], outputRange: [0.12, 0.32] });
  const drift = (to) => ({
    opacity,
    transform: [{ translateY: breath.interpolate({ inputRange: [0, 1], outputRange: [0, to] }) }],
  });
  return (
    <>
      <Animated.View pointerEvents="none" testID="calendar-hint-up" style={[topStyle, drift(-4)]}>
        <Icon name="chevron-up" size={28} color={color} />
      </Animated.View>
      <Animated.View pointerEvents="none" testID="calendar-hint-down" style={[bottomStyle, { bottom }, drift(4)]}>
        <Icon name="chevron-down" size={28} color={color} />
      </Animated.View>
    </>
  );
}
