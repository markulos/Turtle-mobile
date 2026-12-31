import { useEffect } from 'react';
import { Animated } from 'react-native';

/**
 * ONE soft pulse for every placeholder row of the Planner, so a list of them
 * costs one animation and they breathe together.
 *
 * It ends. A placeholder is often drawn and not looked at: the Agenda opens on
 * today with the past above it, a screen of rows that load when somebody
 * scrolls there, and their pulse ran behind every tab for as long as the app
 * was open (2026-12-31). So the pulse breathes for some seconds after the last
 * placeholder came up, then rests on a still grey card, which says "not here
 * yet" just as well. The next one to scroll in wakes it again.
 */
export const PULSE_BREATHS = 8;
const REST = 0.45;
const HALF_MS = 620;

const value = new Animated.Value(REST);
let users = 0;
let loop = null;
let another = false;

const half = (toValue) => Animated.timing(value, { toValue, duration: HALF_MS, useNativeDriver: true });

function run() {
  another = false;
  const mine = Animated.loop(Animated.sequence([half(1), half(REST)]), { iterations: PULSE_BREATHS });
  loop = mine;
  mine.start(({ finished }) => {
    if (loop !== mine) return;
    loop = null;
    if (finished && another && users > 0) run();
  });
}

/** `rowKey`: whose place the row holds. A recycled row is a new placeholder. */
export function useSharedPulse(rowKey) {
  useEffect(() => {
    users += 1;
    return () => {
      users = Math.max(0, users - 1);
      if (users > 0 || !loop) return;
      const last = loop;
      loop = null;
      last.stop();
      value.setValue(REST);
    };
  }, []);
  useEffect(() => {
    if (loop) another = true;
    else run();
  }, [rowKey]);
  return value;
}
