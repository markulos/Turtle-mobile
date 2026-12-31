import React, { memo, useEffect, useMemo, useRef } from 'react';
import { Animated, Easing, Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { runOnJS } from 'react-native-reanimated';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useChrome } from '../context/ChromeContext';
import { useTheme } from '../context/ThemeContext';
import {
  barTucked, bringBarOut, DOCK_BAR_GAP, DOCK_BAR_H, DOCK_BAR_LIP,
} from '../utils/dockBar';
import { useChromeRoom } from '../utils/focusChromeShare';
import { tapHaptic } from '../utils/haptics';
import { useLiveValue } from '../utils/liveValue';
import { motionIsStill } from '../utils/sentMotion';
import { depth } from '../utils/surfaceDepth';
import useOpenPlayer from '../utils/useOpenPlayer';
import useReveal from '../utils/useReveal';
import { Cover, Key, MINI_MAX_SCALE, Rail, useMiniPlayer, useSongAt } from './miniPlayerParts';
import { CARD_MARGIN_H, dockOccupied } from './tabBarLayout';

/**
 * WHAT IS PLAYING, OVER THE DOCK, ON EVERY PAGE.
 *
 * Mark, 2026-12-31: "make currently playing by default a bottom bar for music
 * that sits right above the dock navbar and collapses on scroll up", and "best
 * design practices for music playing and access of now playing (think
 * spotify/apple music)".
 *
 * A pill of the dock's own width: the picture, the name, previous, pause, next.
 * Touch it or flick it up and the player opens over the page (useOpenPlayer),
 * and closes back into it. Going into a page it shrinks to a small pill with
 * the song's name and how far it is, and the first move back brings it out
 * (utils/dockBar has the rule; every list gives it its scroll). Nothing is laid
 * out again when it does: the room stays, and two layers fade and move on the
 * UI thread.
 *
 * Whether there is one is decided once, in FocusChrome, and arrives here as the
 * room it made, so the bar and the space for it come and go in one commit. It is
 * the dock's neighbour in App.js, under it in paint order, so a press on the dock
 * is never the bar's.
 */

const COVER = 36;
const COLLAPSE_MS = 220;
/** How far the bar sinks towards the dock while it fades. */
const SINK = 26;
/** A flick: this far, or this fast. */
const FLICK = 22;
const FLICK_SPEED = 450;
/** The small pill is 24 tall; the rest of its 44 is air above it. */
const LIP_SLOP = { top: 16, bottom: DOCK_BAR_GAP / 2, left: 24, right: 24 };
const LIP_RAIL = 40;
/** The bar's ends are round: the line stays on the straight part. */
const RAIL_INSET = 26;

const putSmall = () => barTucked.set(true);

function MusicDockBar({ tab }) {
  const { below } = useChromeRoom();
  const { dockHidden } = useChrome();
  const { mounted, reveal } = useReveal(below > 0);

  // Another tab: its page starts with the bar out.
  useEffect(() => { bringBarOut(); }, [tab]);

  if (!mounted) return null;
  return <Bar reveal={reveal} hidden={dockHidden} />;
}

function Bar({ reveal, hidden }) {
  const { theme } = useTheme();
  const c = theme.colors;
  const insets = useSafeAreaInsets();
  const { width: windowW } = useWindowDimensions();
  const song = useMiniPlayer();
  const open = useOpenPlayer();
  const at = useSongAt();
  const tucked = useLiveValue(barTucked);

  const tuck = useRef(null);
  if (tuck.current === null) tuck.current = new Animated.Value(tucked ? 1 : 0, { useNativeDriver: true });
  useEffect(() => {
    const anim = Animated.timing(tuck.current, {
      toValue: tucked ? 1 : 0,
      duration: motionIsStill() ? 1 : COLLAPSE_MS,
      easing: Easing.bezier(0.4, 0, 0.2, 1),
      useNativeDriver: true,
    });
    anim.start();
    return () => anim.stop();
  }, [tucked]);

  const look = useMemo(() => {
    const t = tuck.current;
    const between = (inputRange, outputRange) => t.interpolate({ inputRange, outputRange, extrapolate: 'clamp' });
    return {
      whole: {
        opacity: reveal,
        transform: [{ translateY: reveal.interpolate({ inputRange: [0, 1], outputRange: [DOCK_BAR_H, 0] }) }],
      },
      bar: {
        opacity: between([0, 0.6], [1, 0]),
        transform: [{ translateY: between([0, 1], [0, SINK]) }, { scale: between([0, 1], [1, 0.92]) }],
      },
      lip: {
        opacity: between([0.35, 1], [0, 1]),
        transform: [{ translateY: between([0, 1], [-10, 0]) }, { scale: between([0, 1], [1.12, 1]) }],
      },
    };
  }, [reveal]);

  // Up opens the player, as the bar's own shape says; down puts it small. The
  // buttons keep their presses: this waits for 12 points of travel.
  const flick = useMemo(() => Gesture.Pan()
    .activeOffsetY([-12, 12])
    .failOffsetX([-20, 20])
    .onEnd((e) => {
      if (e.translationY < -FLICK || e.velocityY < -FLICK_SPEED) runOnJS(open)();
      else if (e.translationY > FLICK || e.velocityY > FLICK_SPEED) runOnJS(putSmall)();
    }), [open]);

  if (!song) return null;
  const { title, from, resting, isPlaying, preparing, fill } = song;
  const state = resting ? 'Paused' : 'Playing';
  const ground = { backgroundColor: c.surfaceElevated || c.surface, borderColor: c.borderStrong || c.border };
  const barW = windowW - CARD_MARGIN_H * 2;

  return (
    <Animated.View
      pointerEvents="box-none"
      testID="music-dock-bar"
      style={[
        styles.place,
        { bottom: dockOccupied(insets.bottom) + DOCK_BAR_GAP },
        look.whole,
        hidden && styles.gone,
      ]}
    >
      <GestureDetector gesture={flick}>
        <Animated.View
          collapsable={false}
          pointerEvents={tucked ? 'none' : 'auto'}
          accessibilityElementsHidden={tucked}
          importantForAccessibility={tucked ? 'no-hide-descendants' : 'auto'}
          style={[styles.bar, ground, depth(theme, 'card'), look.bar]}
          testID="music-dock-bar-full"
        >
          <Pressable
            onPressIn={() => tapHaptic()}
            onPress={open}
            style={({ pressed }) => [styles.name, { opacity: pressed ? 0.6 : 1 }]}
            accessibilityRole="button"
            accessibilityLabel={`${state}: ${title}, ${from}. Open the player`}
            testID="music-dock-bar-open"
          >
            <Cover uri={song.cover} size={COVER} radius={9} testID="music-dock-bar-cover" />
            <View style={styles.words}>
              <Text style={[styles.title, { color: c.textPrimary }]} numberOfLines={1} maxFontSizeMultiplier={MINI_MAX_SCALE}>
                {title}
              </Text>
              <Text style={[styles.from, { color: c.textSecondary }]} numberOfLines={1} maxFontSizeMultiplier={MINI_MAX_SCALE}>
                {from}
              </Text>
            </View>
          </Pressable>
          {/* Before the three keys, so none of them moves when it comes: the
              name gives way. Not in Library, where the player stays anyway. */}
          {resting && !song.onMusicPage && (
            <Key
              style={styles.close} icon="close" size={17} color={c.textSecondary}
              label="Put the player away" onPress={song.putAway} testID="music-dock-bar-close"
            />
          )}
          <Key
            style={styles.key} icon="skip-previous" size={24} color={c.textPrimary}
            label="Previous track" onPress={song.previous} testID="music-dock-bar-previous"
          />
          <Key
            style={styles.key} icon={isPlaying ? 'pause' : 'play'} size={29} color={c.textPrimary} busy={preparing}
            label={isPlaying ? 'Pause' : preparing ? 'Loading' : 'Play'} onPress={song.onToggle}
            testID="music-dock-bar-toggle"
          />
          <Key
            style={styles.key} icon="skip-next" size={24} color={c.textPrimary}
            label="Next track" onPress={song.next} testID="music-dock-bar-next"
          />
          <Rail
            at={at} fill={fill} width={barW - RAIL_INSET * 2} style={styles.rail} testID="music-dock-bar-rail"
          />
        </Animated.View>
      </GestureDetector>
      <Animated.View
        pointerEvents={tucked ? 'box-none' : 'none'}
        accessibilityElementsHidden={!tucked}
        importantForAccessibility={tucked ? 'auto' : 'no-hide-descendants'}
        style={[styles.lipRow, look.lip]}
      >
        <Pressable
          onPressIn={() => tapHaptic()}
          onPress={bringBarOut}
          hitSlop={LIP_SLOP}
          style={({ pressed }) => [styles.lip, ground, depth(theme, 'card'), { opacity: pressed ? 0.6 : 1 }]}
          accessibilityRole="button"
          accessibilityLabel={`${state}: ${title}. Show the player's keys`}
          testID="music-dock-bar-lip"
        >
          <Icon name={resting ? 'pause' : 'music-note'} size={12} color={fill} />
          <Text style={[styles.lipTitle, { color: c.textPrimary }]} numberOfLines={1} maxFontSizeMultiplier={1}>
            {title}
          </Text>
          <Rail at={at} fill={fill} width={LIP_RAIL} style={styles.lipRail} />
        </Pressable>
      </Animated.View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  place: {
    position: 'absolute', left: CARD_MARGIN_H, right: CARD_MARGIN_H, height: DOCK_BAR_H,
  },
  gone: { display: 'none' },
  bar: {
    height: DOCK_BAR_H,
    borderRadius: DOCK_BAR_H / 2,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    alignItems: 'center',
    paddingLeft: 13,
    paddingRight: 8,
  },
  name: { flex: 1, minWidth: 0, height: DOCK_BAR_H, flexDirection: 'row', alignItems: 'center', gap: 10 },
  words: { flex: 1, minWidth: 0 },
  title: { fontSize: 14, lineHeight: 18, fontWeight: '600' },
  from: { fontSize: 12, lineHeight: 15 },
  key: { width: 44, height: DOCK_BAR_H },
  close: { width: 36, height: DOCK_BAR_H },
  rail: { position: 'absolute', left: RAIL_INSET, bottom: 2, borderRadius: 1 },
  lipRow: {
    position: 'absolute', left: 0, right: 0, bottom: 0, height: DOCK_BAR_LIP, alignItems: 'center',
  },
  lip: {
    maxWidth: '62%',
    height: DOCK_BAR_LIP,
    borderRadius: DOCK_BAR_LIP / 2,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
  },
  lipTitle: { flexShrink: 1, fontSize: 11.5, lineHeight: 15, fontWeight: '600' },
  lipRail: { flexShrink: 0, borderRadius: 1 },
});

export default memo(MusicDockBar);
