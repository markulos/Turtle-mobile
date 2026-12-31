import { useEffect } from 'react';
import { Animated, Easing } from 'react-native';
import { along, breathPath, repeat } from '../../../utils/nativeLoop';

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
const BREATH = breathPath(620, Easing.inOut(Easing.ease));

const value = new Animated.Value(0);
const opacity = along(value, BREATH, REST, 1);
let users = 0;
let loop = null;
let another = false;

function run() {
  another = false;
  value.setValue(0);
  const mine = repeat(value, BREATH, PULSE_BREATHS);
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
      value.setValue(0);
    };
  }, []);
  useEffect(() => {
    if (loop) another = true;
    else run();
  }, [rowKey]);
  return opacity;
}
