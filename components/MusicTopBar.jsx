import React, { memo } from 'react';
import { Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';

import { useTheme } from '../context/ThemeContext';
import useOpenPlayer from '../utils/useOpenPlayer';
import { Cover, Key, MINI_MAX_SCALE, Rail, useMiniPlayer, useSongAt } from './miniPlayerParts';

/**
 * THE SONG, AT THE TOP OF EVERY PAGE.
 *
 * Mark, 2026-12-31: "make it a bar on the top similar to focus bar on the top
 * with pause, next, and previous on it and a small thumbnail showing what is
 * currently playing all throughout the app".
 *
 * One row, edge to edge, on the page's own ground, with how far the song is
 * along its foot: the same shape as the focus bar (FocusTopBar), and they stand
 * one under the other when both are up. `components/FocusChrome` mounts it, makes
 * the room and moves it up with the page's header; when it is there at all is
 * `utils/musicBarUp`. It is a choice in Settings since 2026-12-31: the bar over
 * the dock (MusicDockBar) is what a phone has until somebody chooses.
 *
 * Touch the picture or the name and the player opens. The three keys are 44 tall
 * and stay where they are whatever else changes: while the music is paused a ×
 * appears to put the bar away, and it is the NAME that gives way to it, so the
 * key under the finger is never another key a moment later.
 */

/** The bar's height, a constant for the same reason as FOCUS_BAR_HEIGHT. */
export const MUSIC_BAR_HEIGHT = 44;
const COVER = 30;

/** Its own component, so that the clock is asked only while there is a bar. */
const Foot = memo(function Foot({ fill }) {
  const { width } = useWindowDimensions();
  return <Rail at={useSongAt()} fill={fill} width={width} style={styles.rail} testID="music-top-bar-rail" />;
});

/**
 * @param canOpen false on a page in a window of its own (a Modal): the player
 *                would open underneath it. There the keys work and the name is
 *                only a name.
 */
function MusicTopBar({ canOpen = true }) {
  const { theme } = useTheme();
  const c = theme.colors;
  const song = useMiniPlayer();
  const open = useOpenPlayer();
  if (!song) return null;
  const { title, from, resting, isPlaying, preparing } = song;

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
          <Cover uri={song.cover} size={COVER} radius={6} testID="music-top-bar-cover" />
          <View style={styles.words}>
            <Text style={[styles.title, { color: c.textPrimary }]} numberOfLines={1} maxFontSizeMultiplier={MINI_MAX_SCALE}>
              {title}
            </Text>
            <Text style={[styles.from, { color: c.textSecondary }]} numberOfLines={1} maxFontSizeMultiplier={MINI_MAX_SCALE}>
              {from}
            </Text>
          </View>
        </Pressable>
        {resting && (
          <Key
            style={styles.key} icon="close" size={16} color={c.textSecondary}
            label="Put the player away" onPress={song.putAway} testID="music-top-bar-close"
          />
        )}
        <Key
          style={styles.key} icon="skip-previous" size={22} color={c.textPrimary}
          label="Previous track" onPress={song.previous} testID="music-top-bar-previous"
        />
        <Key
          style={styles.key} icon={isPlaying ? 'pause' : 'play'} size={26} color={c.textPrimary} busy={preparing}
          label={isPlaying ? 'Pause' : preparing ? 'Loading' : 'Play'} onPress={song.onToggle}
          testID="music-top-bar-toggle"
        />
        <Key
          style={styles.key} icon="skip-next" size={22} color={c.textPrimary}
          label="Next track" onPress={song.next} testID="music-top-bar-next"
        />
      </View>
      <Foot fill={song.fill} />
    </View>
  );
}

const styles = StyleSheet.create({
  band: { height: MUSIC_BAR_HEIGHT, overflow: 'hidden' },
  // 16 on the left, where every page's own title starts. The keys carry their
  // own air, so 6 on the right puts the last glyph on the same 16.
  row: { height: MUSIC_BAR_HEIGHT, flexDirection: 'row', alignItems: 'center', paddingLeft: 16, paddingRight: 6 },
  name: { flex: 1, minWidth: 0, height: MUSIC_BAR_HEIGHT, flexDirection: 'row', alignItems: 'center', gap: 10 },
  words: { flex: 1, minWidth: 0 },
  title: { fontSize: 13, lineHeight: 17, fontWeight: '600' },
  from: { fontSize: 11, lineHeight: 14 },
  key: { width: 42, height: MUSIC_BAR_HEIGHT },
  rail: { position: 'absolute', left: 0, bottom: 0 },
});

export default memo(MusicTopBar);
