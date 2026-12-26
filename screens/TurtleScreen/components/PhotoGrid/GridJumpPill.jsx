/**
 * The "Latest" pill over the photo grid: jump back to the newest photo.
 *
 * Moved out of MediaGallery, drawn exactly as it was. What changed is who
 * renders when it shows or hides. Whether it is WANTED flips as the scroll
 * changes direction, and that used to be a piece of the gallery's own state,
 * so every flip rendered the whole gallery again, mid-fling (measured on the
 * phone: about a quarter of a second of JS, once per fling). Now the scroll
 * handler writes a live value and this component, alone, reads it.
 *
 * `covered` is everything else that hides it (the viewer, select mode, the
 * upload sheet): those are the gallery's states and arrive as a prop.
 */
import React, { useEffect, useRef } from 'react';
import { Animated, Text, TouchableOpacity } from 'react-native';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import { useLiveValue } from '../../../../utils/liveValue';

export default function GridJumpPill({ wanted, covered, bottom, theme, onPress }) {
  const want = useLiveValue(wanted);
  const visible = !!want && !covered;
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
      // A faded-out pill is never tappable.
      pointerEvents={visible ? 'auto' : 'none'}
      style={{
        position: 'absolute',
        // Clears the floating tab bar: a pinned control under it can't be
        // tapped and can't be scrolled away from.
        bottom,
        alignSelf: 'center',
        opacity: fade,
        transform: [{ scale: fade.interpolate({ inputRange: [0, 1], outputRange: [0.8, 1] }) }],
        zIndex: 60,
      }}
    >
      <TouchableOpacity
        activeOpacity={0.85}
        onPress={onPress}
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: 6,
          paddingVertical: 9,
          paddingHorizontal: 16,
          borderRadius: 22,
          backgroundColor: theme.colors.primary,
          shadowColor: '#000',
          shadowOpacity: 0.3,
          shadowRadius: 8,
          shadowOffset: { width: 0, height: 3 },
          elevation: 6,
        }}
      >
        <Icon name="chevron-double-down" size={18} color={theme.colors.background} />
        <Text style={{ color: theme.colors.background, fontSize: 13, fontWeight: '700' }}>Latest</Text>
      </TouchableOpacity>
    </Animated.View>
  );
}
