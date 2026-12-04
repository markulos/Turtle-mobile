import { createContext, useContext, useEffect, useRef } from 'react';
import * as Navigation from '@react-navigation/native';

/**
 * ── IS ANYONE LOOKING AT THIS SCREEN? — WITHOUT A RENDER TO FIND OUT ─────
 *
 * Tabs stay MOUNTED when you leave them (the dock needs that — see
 * components/dockNav). So anything a screen starts keeps running behind the
 * tab you are actually on, unless it asks.
 *
 * `useIsFocused()` is the obvious way to ask and the wrong one here: it is
 * state, so every tab change re-renders the screen that owns it, twice, at
 * the exact moment the navigator is spending the JS thread turning the page.
 * The screens that need this are the 6,000-line ones.
 *
 * This returns a REF and calls back, so leaving and arriving cost the
 * callback and nothing else:
 *
 *   const focused = useScreenFocusRef({ onFocus: start, onBlur: stop });
 *   if (!focused.current) { remember that there is work owed; return; }
 *
 * Outside a navigator (a test, a storybook mount) there is nobody to ask, and
 * the answer is "focused": a screen that cannot be left is always on.
 */
const NoNavigator = createContext(undefined);

export function useScreenFocusRef({ onFocus, onBlur } = {}) {
  // The module is mocked down to two hooks in a good many suites; a missing
  // context there must read as "no navigator", not throw.
  const navigation = useContext(Navigation.NavigationContext || NoNavigator);
  const focused = useRef(
    typeof navigation?.isFocused === 'function' ? !!navigation.isFocused() : true,
  );
  // Read at the moment of the event, so the callbacks may be fresh closures
  // every render without re-subscribing every render.
  const handlers = useRef({ onFocus, onBlur });
  handlers.current = { onFocus, onBlur };

  useEffect(() => {
    if (typeof navigation?.addListener !== 'function') return undefined;
    if (typeof navigation.isFocused === 'function') focused.current = !!navigation.isFocused();
    const offFocus = navigation.addListener('focus', () => {
      focused.current = true;
      handlers.current.onFocus?.();
    });
    const offBlur = navigation.addListener('blur', () => {
      focused.current = false;
      handlers.current.onBlur?.();
    });
    return () => {
      if (typeof offFocus === 'function') offFocus();
      if (typeof offBlur === 'function') offBlur();
    };
  }, [navigation]);

  return focused;
}

export default useScreenFocusRef;
