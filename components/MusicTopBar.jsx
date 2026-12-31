import React, { memo, useCallback, useEffect, useRef } from 'react';
import {
  ActivityIndicator, Animated, Pressable, StyleSheet, Text, View, useWindowDimensions,
} from 'react-native';
import { Image } from 'expo-image';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';

import { useTheme } from '../context/ThemeContext';
import { useMusicBall } from '../context/MusicBallContext';
import { useMusicClock, useMusicPlayer } from '../context/MusicPlayerContext';
import { playingTitle, sourceOf } from '../services/musicTrackMapper';
import { barUp } from '../utils/musicBarUp';
import useOpenPlayer from '../utils/useOpenPlayer';
import { tapHaptic } from '../utils/haptics';

/**
 * THE SONG, AT THE TOP OF EVERY PAGE.
 *
 * Mark, 2026-12-31: "make it a bar on the top similar to focus bar on the top
 * with pause, next, and previous on it and a small thumbnail showing what is
 * currently playing all throughout the app".
 *
 * One row, edge to edge, on the page's own ground, with how far the song is
 * along its foot: the same shape as the focus bar (FocusTopBar), and they stand
 * one under the other when both are up. `components/FocusChrome` mounts it and
 * makes the room; when it is there at all is `utils/musicBarUp`.
 *
 * Touch the picture or the name and the player opens. The three keys are 44 tall
 * and stay where they are whatever else changes: while the music is paused a ×
 * appears to put the bar away, and it is the NAME that gives way to it, so the
 * key under the finger is never another key a moment later.
 */

/** The bar's height, a constant for the same reason as FOCUS_BAR_HEIGHT. */
export const MUSIC_BAR_HEIGHT = 44;
const RAIL_HEIGHT = 2;
const COVER = 30;
const MAX_SCALE = 1.2;

/**
 * How far the song is. It moves twice a second for as long as music plays, over
 * every page, so it is told by the clock directly and sets its value natively:
 * no render, and no update of the rest of the app.
 */
const Rail = memo(function Rail({ fill }) {
  const clock = useMusicClock();
  const { width } = useWindowDimensions();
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
  return (
    <View style={[styles.rail, { backgroundColor: `${fill}26` }]} pointerEvents="none">
      <Animated.View
        testID="music-top-bar-rail"
        style={{
          width,
          height: '100%',
          backgroundColor: fill,
          transform: [{
            translateX: at.current.interpolate({ inputRange: [0, 1], outputRange: [-width, 0] }),
          }],
        }}
      />
    </View>
  );
});

function Key({ icon, size, label, onPress, color, disabled = false, busy = false, testID }) {
  return (
    <Pressable
      onPressIn={() => tapHaptic()}
      onPress={onPress}
      disabled={disabled}
      style={({ pressed }) => [styles.key, { opacity: disabled ? 0.35 : pressed ? 0.6 : 1 }]}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled, busy }}
      testID={testID}
    >
      {busy ? <ActivityIndicator size="small" color={color} /> : <Icon name={icon} size={size} color={color} />}
    </Pressable>
  );
}

/**
 * @param canOpen false on a page in a window of its own (a Modal): the player
 *                would open underneath it. There the keys work and the name is
 *                only a name.
 */
function MusicTopBar({ canOpen = true }) {
  const { theme } = useTheme();
  const c = theme.colors;
  const ball = useMusicBall();
  const {
    activeTrack, isPlaying, preparing, interrupted, resumeInterrupted,
    togglePlayback, previous, next,
  } = useMusicPlayer();
  const open = useOpenPlayer();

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
  const title = playingTitle(activeTrack, known?.title);
  // Always a second line, and the same one on every page. The Music page tells
  // the bar what it knows only while it is in front, so whatever is taken from it
  // needs an answer for when it is not. That is also why its canPrev and canNext
  // are not used: they are about the list on that page. Previous is never a dead
  // key anyway (the player starts the song again, or steps back).
  const from = known?.subtitle || (activeTrack.artist === 'Turtle Music' ? '' : activeTrack.artist)
    || sourceOf(activeTrack) || 'Audio';
  const cover = known?.artworkUri || activeTrack.artworkUrl || null;
  const railFill = c.accent || c.accentInfo || c.primary;
  const resting = !isPlaying && !preparing;

  return (
    <View
      style={[styles.band, { backgroundColor: c.background }]}
      testID="music-top-bar"
    >
      <View style={styles.row}>
        <Pressable
          onPress={canOpen ? open : undefined}
          disabled={!canOpen}
          style={({ pressed }) => [styles.name, { opacity: pressed ? 0.6 : 1 }]}
          accessibilityRole={canOpen ? 'button' : 'text'}
          accessibilityLabel={`${resting ? 'Paused' : 'Playing'}: ${title}${canOpen ? '. Open the player' : ''}`}
          testID="music-top-bar-open"
        >
          <View style={[styles.cover, { backgroundColor: c.surfaceElevated }]}>
            {cover ? (
              <Image
                source={{ uri: cover }}
                style={StyleSheet.absoluteFill}
                contentFit="cover"
                transition={120}
                recyclingKey={cover}
                cachePolicy="memory-disk"
                testID="music-top-bar-cover"
              />
            ) : (
              <Icon name="music-note" size={16} color={c.textSecondary} />
            )}
          </View>
          <View style={styles.words}>
            <Text style={[styles.title, { color: c.textPrimary }]} numberOfLines={1} maxFontSizeMultiplier={MAX_SCALE}>
              {title}
            </Text>
            {!!from && (
              <Text style={[styles.from, { color: c.textSecondary }]} numberOfLines={1} maxFontSizeMultiplier={MAX_SCALE}>
                {from}
              </Text>
            )}
          </View>
        </Pressable>
        {resting && (
          <Key
            icon="close" size={16} color={c.textSecondary}
            label="Put the player away" onPress={putAway} testID="music-top-bar-close"
          />
        )}
        <Key
          icon="skip-previous" size={22} color={c.textPrimary}
          label="Previous track" onPress={previous} testID="music-top-bar-previous"
        />
        <Key
          icon={isPlaying ? 'pause' : 'play'} size={26} color={c.textPrimary} busy={preparing}
          label={isPlaying ? 'Pause' : preparing ? 'Loading' : 'Play'} onPress={onToggle}
          testID="music-top-bar-toggle"
        />
        <Key
          icon="skip-next" size={22} color={c.textPrimary}
          label="Next track" onPress={next} testID="music-top-bar-next"
        />
      </View>
      <Rail fill={railFill} />
    </View>
  );
}

const styles = StyleSheet.create({
  band: { height: MUSIC_BAR_HEIGHT, overflow: 'hidden' },
  // 16 on the left, where every page's own title starts. The keys carry their
  // own air, so 6 on the right puts the last glyph on the same 16.
  row: { height: MUSIC_BAR_HEIGHT, flexDirection: 'row', alignItems: 'center', paddingLeft: 16, paddingRight: 6 },
  name: { flex: 1, minWidth: 0, height: MUSIC_BAR_HEIGHT, flexDirection: 'row', alignItems: 'center', gap: 10 },
  cover: {
    width: COVER, height: COVER, borderRadius: 6, overflow: 'hidden', alignItems: 'center', justifyContent: 'center',
  },
  words: { flex: 1, minWidth: 0 },
  title: { fontSize: 13, lineHeight: 17, fontWeight: '600' },
  from: { fontSize: 11, lineHeight: 14 },
  key: { width: 42, height: MUSIC_BAR_HEIGHT, alignItems: 'center', justifyContent: 'center' },
  rail: { position: 'absolute', left: 0, right: 0, bottom: 0, height: RAIL_HEIGHT, overflow: 'hidden' },
});

export default memo(MusicTopBar);
