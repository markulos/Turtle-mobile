/**
 * TypingIndicator — "Turtle is typing" as a small live bubble instead of an
 * italic line: the turtle icon bobs gently and three dots pulse in sequence,
 * the way every messenger signals a reply on its way. Sits where the next
 * assistant bubble will land (left-aligned, same radius as messageBubble).
 *
 * All motion is on the native driver (utils/useBreath), so it keeps ticking
 * while the JS thread is busy with the reply itself.
 */
import React from 'react';
import { Animated, Easing, StyleSheet, View } from 'react-native';
import { Image } from 'expo-image';
import { across, useBreath } from '../utils/useBreath';

const turtleIcon = require('../assets/turtle-icon.png');

const DOT = 7;
const DOT_MS = 380;
const DOT_STAGGER_MS = 140;
const BOB_MS = 900;

function Dot({ color, delay }) {
  const v = useBreath({ halfMs: DOT_MS, delay });
  const style = {
    opacity: across(v, 0.35, 1),
    transform: [{ translateY: across(v, 0, -3) }, { scale: across(v, 0.85, 1.1) }],
  };
  return <Animated.View style={[styles.dot, { backgroundColor: color }, style]} />;
}

export default function TypingIndicator({ theme, testID = 'typing-indicator' }) {
  const c = theme?.colors || {};
  const bob = useBreath({ halfMs: BOB_MS, easing: Easing.inOut(Easing.sin) });
  const bobStyle = {
    transform: [{ translateY: across(bob, 0, -2) }, { rotate: across(bob, '-4deg', '4deg') }],
  };

  return (
    <View
      style={[styles.bubble, { backgroundColor: c.surfaceElevated || c.surface || '#1c1c1e', borderColor: c.border || 'rgba(127,127,127,0.25)' }]}
      accessibilityLabel="Turtle is typing"
      accessibilityLiveRegion="polite"
      testID={testID}
    >
      <Animated.View style={bobStyle}>
        <Image source={turtleIcon} style={styles.icon} contentFit="contain" />
      </Animated.View>
      <View style={styles.dots}>
        {[0, 1, 2].map((i) => (
          <Dot key={i} color={c.textMuted || c.textSecondary || '#9BA1A6'} delay={i * DOT_STAGGER_MS} />
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  bubble: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    marginBottom: 8,
    minHeight: 36,
  },
  icon: {
    width: 20,
    height: 20,
  },
  dots: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    height: DOT + 6,
  },
  dot: {
    width: DOT,
    height: DOT,
    borderRadius: DOT / 2,
  },
});
