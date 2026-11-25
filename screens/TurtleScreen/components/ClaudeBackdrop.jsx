/**
 * ClaudeBackdrop — the session's scrim, drawn for the WHOLE page.
 *
 * It began inside ClaudeConsole, as layers behind the log. That made it the
 * log's own background, which meant it stopped exactly where the log did:
 * at the top of the composer. Mark, 2026-11-25: "make the backdrop for the
 * claude log go behind the orchestrator message box and be full height … just
 * make the backdrop be full height."
 *
 * So the scrim is its own layer now, and the split is the point:
 *
 *   · THIS covers everything from under the chat header to the bottom edge,
 *     composer and dock included, and is drawn BEFORE them — so the composer
 *     and the log both sit ON it rather than beside it. That is what makes a
 *     session read as a mode the whole page is in.
 *   · the LOG still lives in the dock (ClaudeConsole), which is a later
 *     sibling and therefore painted over this. Unchanged, deliberately: it
 *     only ever needed the backdrop to be behind it, not to carry it.
 *
 * Painted order, not z-index: the dock is an absolute overlay rendered after
 * this one, and RN paints siblings in tree order. No elevation here for the
 * same reason — on Android an elevation would lift this above the composer
 * and undo the whole arrangement.
 *
 * It fades on the session's own timing (CONSOLE_FADE_MS), from the same
 * `visible` the console takes, so the two halves of one surface can never
 * arrive or leave separately.
 */
import React, { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { BlurView } from 'expo-blur';
import { blurProps } from '../../../utils/frostedChat';
import { CONSOLE_FADE_MS, RESIZE_EASING } from './ClaudeConsole';

/**
 * The scrim's colour. Deeper than the composer's frost (utils/frostedChat's
 * ~0.4/0.5) because the two surfaces do different jobs: the composer is a bar
 * you read THROUGH to the chat sliding under it, and this is a page you read
 * ON while a session runs. The blur stays underneath it — a scrim alone over a
 * busy chat leaves ghost text crawling behind monospace lines, which is the
 * one thing a log must not have.
 */
export const backdropColor = (theme) =>
  (theme.mode === 'dark' ? 'rgba(12,12,14,0.72)' : 'rgba(248,248,250,0.82)');

export default function ClaudeBackdrop({ visible, top = 0, theme }) {
  const appear = useSharedValue(0);
  useEffect(() => {
    appear.value = withTiming(visible ? 1 : 0, {
      duration: CONSOLE_FADE_MS,
      easing: RESIZE_EASING,
    });
  }, [visible, appear]);

  const fade = useAnimatedStyle(() => ({ opacity: appear.value }));

  return (
    <Animated.View
      // Never a touch target. The chat underneath is covered, not disabled —
      // and the composer over it has to keep every tap it would have had.
      pointerEvents="none"
      style={[styles.fill, { top }, fade]}
      testID="claude-backdrop"
    >
      <BlurView style={StyleSheet.absoluteFill} {...blurProps(theme)} />
      <View style={[StyleSheet.absoluteFill, { backgroundColor: backdropColor(theme) }]} />
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  // `top` is the chat header's measured bottom — the one edge this does not
  // cross, because the header is the page's own chrome and stays legible.
  fill: { position: 'absolute', left: 0, right: 0, bottom: 0 },
});
