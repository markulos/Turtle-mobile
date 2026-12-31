import React, { useCallback, useEffect, useRef } from 'react';
import { ActivityIndicator, Animated, Pressable, StyleSheet, View } from 'react-native';
import { Image } from 'expo-image';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';

import { useTheme } from '../context/ThemeContext';
import { useMusicBall } from '../context/MusicBallContext';
import { useMusicClock, useMusicPlayer } from '../context/MusicPlayerContext';
import { playingTitle, sourceOf } from '../services/musicTrackMapper';
import { barUp } from '../utils/musicBarUp';
import { tapHaptic } from '../utils/haptics';

/**
 * WHAT THE TWO SMALL PLAYERS HAVE IN COMMON: the bar over the dock
 * (MusicDockBar) and the bar at the top (MusicTopBar). The same song, the same
 * words for it, the same keys, so one cannot say something the other does not.
 */

/** Large text on a bar of a fixed height: this much and no more. */
export const MINI_MAX_SCALE = 1.2;

/** The song, in the words the bars use, and what the keys do. Null with none. */
export function useMiniPlayer() {
  const { theme } = useTheme();
  const c = theme.colors;
  const ball = useMusicBall();
  const {
    activeTrack, isPlaying, preparing, interrupted, resumeInterrupted,
    togglePlayback, previous, next,
  } = useMusicPlayer();

  const onToggle = useCallback(() => {
    // A track that stopped by itself has to be prepared again; play() alone
    // does nothing (the same rule as the player's own key).
    if (interrupted && resumeInterrupted) resumeInterrupted();
    else togglePlayback?.();
  }, [interrupted, resumeInterrupted, togglePlayback]);

  // Put away: the player goes home, to the Music page, where it is waiting.
  const setBalled = ball?.setBalled;
  const putAway = useCallback(() => {
    barUp.set(false);
    setBalled?.(false);
  }, [setBalled]);

  if (!activeTrack) return null;
  const known = ball?.nowPlaying || null;
  return {
    title: playingTitle(activeTrack, known?.title),
    // Always a second line, and the same one on every page. The Music page tells
    // the bars what it knows only while it is in front, so whatever is taken from
    // it needs an answer for when it is not. That is also why its canPrev and
    // canNext are not used: they are about the list on that page. Previous is
    // never a dead key anyway (the player starts the song again, or steps back).
    from: known?.subtitle || (activeTrack.artist === 'Turtle Music' ? '' : activeTrack.artist)
      || sourceOf(activeTrack) || 'Audio',
    cover: known?.artworkUri || activeTrack.artworkUrl || null,
    fill: c.accent || c.accentInfo || c.primary,
    isPlaying,
    preparing: !!preparing,
    resting: !isPlaying && !preparing,
    // The Music page keeps its player whatever was put away elsewhere.
    onMusicPage: !!known,
    onToggle,
    putAway,
    previous,
    next,
  };
}

/**
 * How far the song is, 0 to 1. It moves twice a second for as long as music
 * plays, over every page, so it is told by the clock directly and set natively:
 * no render, and no update of the rest of the app.
 */
export function useSongAt() {
  const clock = useMusicClock();
  const at = useRef(null);
  if (at.current === null) at.current = new Animated.Value(0, { useNativeDriver: true });
  useEffect(() => {
    const show = () => {
      const { position, duration } = clock.get();
      at.current.setValue(duration > 0 ? Math.min(1, Math.max(0, position / duration)) : 0);
    };
    show();
    return clock.subscribe(show);
  }, [clock]);
  return at.current;
}

/** The line that shows it. `width` is the line's own, `style` its place. */
export function Rail({ at, fill, width, style, testID }) {
  return (
    <View style={[styles.rail, { width, backgroundColor: `${fill}26` }, style]} pointerEvents="none">
      <Animated.View
        testID={testID}
        style={{
          width,
          height: '100%',
          backgroundColor: fill,
          transform: [{
            translateX: at.interpolate({ inputRange: [0, 1], outputRange: [-width, 0] }),
          }],
        }}
      />
    </View>
  );
}

export function Key({ icon, size, label, onPress, color, style, disabled = false, busy = false, testID }) {
  return (
    <Pressable
      onPressIn={() => tapHaptic()}
      onPress={onPress}
      disabled={disabled}
      style={({ pressed }) => [styles.key, style, { opacity: disabled ? 0.35 : pressed ? 0.6 : 1 }]}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled, busy }}
      testID={testID}
    >
      {busy ? <ActivityIndicator size="small" color={color} /> : <Icon name={icon} size={size} color={color} />}
    </Pressable>
  );
}

/** The song's picture, or a note where it has none. */
export function Cover({ uri, size, radius, testID }) {
  const { theme } = useTheme();
  const c = theme.colors;
  return (
    <View
      style={[styles.cover, { width: size, height: size, borderRadius: radius, backgroundColor: c.surfaceElevated }]}
    >
      {uri ? (
        <Image
          source={{ uri }}
          style={StyleSheet.absoluteFill}
          contentFit="cover"
          transition={120}
          recyclingKey={uri}
          cachePolicy="memory-disk"
          testID={testID}
        />
      ) : (
        <Icon name="music-note" size={Math.round(size * 0.53)} color={c.textSecondary} />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  rail: { height: 2, overflow: 'hidden' },
  key: { alignItems: 'center', justifyContent: 'center' },
  cover: { overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
});
