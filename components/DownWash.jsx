import React from 'react';
import { StyleSheet, useWindowDimensions } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';

/**
 * A wash that runs straight DOWN its box: painted 4 points wide, shown full width.
 *
 * expo-linear-gradient paints on the processor, a bitmap the size of the view,
 * and paints it again each time the view changes size. A full screen of it is
 * one frame of about 80 ms, so the player opening, the calendar's sheet and
 * every header stuttered when the music bar moved the page (measured on the
 * test phone, 2026-12-31). Every row of such a wash is one colour, so a strip
 * of it stretched sideways is the same picture for a hundredth of the pixels.
 *
 * It fills its parent; `style` may give it a height instead. It is as wide as
 * the window, so a narrower box has to clip (the player's glass does). For a
 * wash that runs at an angle, see MoodWash.
 */
export const STRIP = 4;

export default function DownWash({ style, ...paint }) {
  const { width } = useWindowDimensions();
  return (
    <LinearGradient
      pointerEvents="none"
      {...paint}
      style={[styles.strip, style, { transform: [{ scaleX: width / STRIP }] }]}
    />
  );
}

const styles = StyleSheet.create({
  strip: {
    position: 'absolute', top: 0, bottom: 0, left: 0, width: STRIP, transformOrigin: 'top left',
  },
});
