import React, { useRef } from 'react';
import { useIsFocused } from '@react-navigation/native';
import { SafeAreaInsetsContext, useSafeAreaInsets } from 'react-native-safe-area-context';

/**
 * A tab's page reads the top of the screen only while it is in front.
 *
 * FocusChrome moves every page by changing that one number, and the five tabs
 * are all mounted: the slide of a bar laid out and drew four pages nobody could
 * see, on every one of its frames. A page behind keeps the number it had and
 * takes the new one in the same update that brings it to the front.
 */
export default function TabInsets({ children }) {
  const now = useSafeAreaInsets();
  const front = useIsFocused();
  const held = useRef(now);
  if (front) held.current = now;
  return <SafeAreaInsetsContext.Provider value={held.current}>{children}</SafeAreaInsetsContext.Provider>;
}

/** For the navigator's `screenLayout`. */
export const tabInsets = ({ children }) => <TabInsets>{children}</TabInsets>;
