/**
 * The key that goes back to the newest message, floating over the composer.
 *
 * It reads `wanted` as a live value, exactly as the photo grid's pill does
 * (PhotoGrid/GridJumpPill, which has the full story): whether it is wanted
 * flips as the scroll changes direction, and as state of the chat screen every
 * flip rendered all of it in the middle of a scroll.
 *
 * It stays mounted, untouchable, while it fades, so "no scroll, no key" reads
 * as a gentle fade and not a pop.
 */
import React, { useEffect, useRef } from 'react';
import { Animated, StyleSheet, TouchableOpacity } from 'react-native';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import { useLiveValue } from '../../../utils/liveValue';

export default function ChatJumpKey({ wanted, bottom, theme, onPress }) {
  const visible = !!useLiveValue(wanted);
  const fade = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.timing(fade, {
      toValue: visible ? 1 : 0,
      duration: visible ? 200 : 160,
      useNativeDriver: true,
    }).start();
  }, [visible, fade]);

  return (
    <Animated.View
      pointerEvents={visible ? 'auto' : 'none'}
      accessibilityElementsHidden={!visible}
      importantForAccessibility={visible ? 'auto' : 'no-hide-descendants'}
      style={{
        position: 'absolute',
        bottom,
        right: 16,
        opacity: fade,
        transform: [{ scale: fade.interpolate({ inputRange: [0, 1], outputRange: [0.8, 1] }) }],
        zIndex: 40,
      }}
    >
      <TouchableOpacity
        testID="chat-jump"
        activeOpacity={0.85}
        onPress={onPress}
        // 40 to look at, 48 to touch.
        hitSlop={4}
        accessibilityRole="button"
        accessibilityLabel="Go to the newest message"
        style={{
          width: 40,
          height: 40,
          borderRadius: 20,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: theme.colors.surfaceElevated,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: theme.colors.border,
          shadowColor: '#000',
          shadowOpacity: 0.25,
          shadowRadius: 6,
          shadowOffset: { width: 0, height: 2 },
          elevation: 6,
        }}
      >
        <Icon name="chevron-double-down" size={22} color={theme.colors.textPrimary} />
      </TouchableOpacity>
    </Animated.View>
  );
}
