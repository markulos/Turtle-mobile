import React, { useEffect, useRef } from 'react';
import { Animated } from 'react-native';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import { along, breathPath, repeat } from '../../../utils/nativeLoop';
import { useScreenFocusRef } from '../../../utils/useScreenFocusRef';

/** A hint is read once. Three breaths, then the arrows rest where they are. */
export const HINT_BREATHS = 3;
const BREATH = breathPath(1500);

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
 * Now they move only while the calendar is the page in front, as a native loop
 * (utils/nativeLoop), which touches these two views and nothing else, and stop.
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
    running.current = repeat(breath, BREATH, HINT_BREATHS);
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

  const opacity = along(breath, BREATH, 0.12, 0.32);
  const drift = (to) => ({
    opacity,
    transform: [{ translateY: along(breath, BREATH, 0, to) }],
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
