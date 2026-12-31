import React from 'react';
import { Animated, StyleSheet, View } from 'react-native';

import { useTheme } from '../context/ThemeContext';
import { HeaderTint } from './ScreenHeader';

/**
 * The header of a page, drawn over the page and going up with it.
 *
 * Two layers. The header itself, opaque, because the list passes under it; and
 * the strip under the clock, which stays when the header has gone, so nothing
 * is ever read through the time and the battery.
 *
 * `slide` comes from `useSlidingHeader`, which is also what the page starts its
 * list from (`slide.height`). `onRows` reports how tall the rows are, for a
 * page whose header has rows that come and go. `wash` is what the page's own
 * ground has painted behind the header, for a page that is not one flat colour,
 * and `tint` is the wash of the tabbed pages: a pushed page goes without.
 *
 * The two sit just over the page (zIndex 1 and 2), so any sheet the page opens
 * over itself needs more than that to cover the header.
 */
export default function SlidingHeader({
  slide, children, wash = null, tint = true, onRows, testID,
}) {
  const { theme } = useTheme();
  const ground = { backgroundColor: theme.colors.background };
  return (
    <>
      <Animated.View
        pointerEvents="box-none"
        testID={testID}
        style={[
          styles.header,
          ground,
          { paddingTop: slide.top, transform: [{ translateY: Animated.multiply(slide.hidden, -1) }] },
        ]}
      >
        <View pointerEvents="none" style={styles.tint}>{wash}{tint && <HeaderTint />}</View>
        <View
          onLayout={onRows ? (e) => onRows(Math.round(e.nativeEvent.layout.height)) : undefined}
        >
          {children}
        </View>
      </Animated.View>
      <View pointerEvents="none" style={[styles.hood, ground, { height: slide.hood }]}>
        {wash}
        {tint && <HeaderTint />}
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  header: { position: 'absolute', top: 0, left: 0, right: 0, zIndex: 1 },
  tint: { ...StyleSheet.absoluteFillObject, overflow: 'hidden' },
  hood: { position: 'absolute', top: 0, left: 0, right: 0, zIndex: 2, overflow: 'hidden' },
});
