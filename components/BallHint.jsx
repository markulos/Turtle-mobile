import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Animated, Pressable, StyleSheet, Text, View } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';

import { useTheme } from '../context/ThemeContext';
import { inkOn } from '../utils/accentColor';
import { tapHaptic } from '../utils/haptics';

/**
 * HOW THE BALL WORKS, ONCE.
 *
 * Mark, 2026-12-31: "on first time use have a small simple overlay showing user
 * how and where to pause with the ball".
 *
 * The ball has no keys on it, so nothing about it says that it can be pressed,
 * held or moved. The first time it is on screen the page dims, the ball does not
 * (it is drawn after this, by the same host), and three lines above it say what
 * it answers to. One key closes it, and it never comes back on this phone.
 */
export const BALL_HINT_KEY = '@connected_pass_ball_hint_seen';
/** The ball lands first; then the page dims around it. */
export const BALL_HINT_DELAY_MS = 700;

const LINES = [
  { icon: 'gesture-tap', does: 'Tap', what: 'opens the player, with pause and next' },
  { icon: 'gesture-tap-hold', does: 'Hold', what: 'pauses the music, or plays it again' },
  { icon: 'gesture-swipe', does: 'Drag', what: 'moves the ball anywhere you like' },
];

/** `[show, close]`: true from a moment after the first ball, until it is closed. */
export function useBallHint(ballShown) {
  const [show, setShow] = useState(false);
  const seen = useRef(null);
  useEffect(() => {
    if (!ballShown || seen.current === true) return undefined;
    let id = null;
    let gone = false;
    AsyncStorage.getItem(BALL_HINT_KEY).then((value) => {
      seen.current = value === 'true';
      if (!gone && !seen.current) id = setTimeout(() => setShow(true), BALL_HINT_DELAY_MS);
    }).catch(() => {});
    return () => { gone = true; clearTimeout(id); setShow(false); };
  }, [ballShown]);
  const close = useCallback(() => {
    seen.current = true;
    setShow(false);
    AsyncStorage.setItem(BALL_HINT_KEY, 'true').catch(() => {});
  }, []);
  return [show, close];
}

export default function BallHint({ onClose, bottom }) {
  const { theme } = useTheme();
  const c = theme.colors;
  const shown = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.timing(shown, { toValue: 1, duration: 220, useNativeDriver: true }).start();
  }, [shown]);

  return (
    <Animated.View style={[StyleSheet.absoluteFill, styles.dim, { opacity: shown }]} testID="ball-hint">
      <Pressable
        style={StyleSheet.absoluteFill}
        onPress={onClose}
        accessible={false}
        testID="ball-hint-outside"
      />
      <View
        style={[styles.card, { bottom, backgroundColor: c.surfaceElevated, borderColor: c.border }]}
        accessibilityViewIsModal
      >
        <Text style={[styles.title, { color: c.textPrimary }]}>The music ball</Text>
        {LINES.map(({ icon, does, what }) => (
          <View key={does} style={styles.line}>
            <Icon name={icon} size={22} color={c.textPrimary} />
            <Text style={[styles.what, { color: c.textSecondary }]}>
              <Text style={[styles.does, { color: c.textPrimary }]}>{does}</Text>
              {` ${what}`}
            </Text>
          </View>
        ))}
        <Pressable
          onPressIn={() => tapHaptic()}
          onPress={onClose}
          style={({ pressed }) => [styles.ok, { backgroundColor: c.accent, opacity: pressed ? 0.6 : 1 }]}
          accessibilityRole="button"
          accessibilityLabel="Got it"
          testID="ball-hint-ok"
        >
          <Text style={[styles.okText, { color: inkOn(c.accent) }]}>Got it</Text>
        </Pressable>
        <Text style={[styles.foot, { color: c.textSecondary }]}>
          Prefer a bar at the top? Settings, Music.
        </Text>
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  dim: { backgroundColor: 'rgba(0,0,0,0.55)' },
  card: {
    position: 'absolute', left: 24, right: 24, padding: 20, gap: 14, borderRadius: 20, borderWidth: StyleSheet.hairlineWidth,
  },
  title: { fontSize: 17, fontWeight: '700' },
  line: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  what: { flex: 1, fontSize: 14, lineHeight: 19 },
  does: { fontWeight: '700' },
  ok: { height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', marginTop: 4 },
  okText: { fontSize: 15, fontWeight: '700' },
  foot: { fontSize: 12, textAlign: 'center' },
});
