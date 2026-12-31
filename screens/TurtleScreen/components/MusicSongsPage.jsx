/**
 * EVERY SONG, AND THE INDEX BESIDE THEM. The page behind "Songs" on the Music tab.
 *
 * Asked for 2026-12-31: "the index scroll bar for the music doesn't have a
 * proper height ... have the page be all the songs and not have index height
 * expand and contract, it would just be full height."
 *
 * The library used to share one scroller with the tab's destinations (Voice
 * recordings, Playlists, Shared with you, Transcribe), so its index could only
 * begin where the first track began, and that place moved with every scroll:
 * the bar grew and shrank under the thumb by design. Here nothing but songs is
 * in the list and the title is pinned over it, so the bar runs from the foot
 * of the title to the dock and stays that length. Apple Music and Spotify are
 * built the same way: a page of places first, and all songs one press in.
 *
 * What else follows from "nothing but songs": every row has one known height,
 * so the list knows its whole length before it has drawn it (`getItemLayout`).
 * Without that the content grows as it is scrolled, and a bar that measures
 * the content moves while nobody touches it.
 */
import React, { memo, useCallback, useMemo, useRef } from 'react';
import { Animated, StyleSheet, Text, TouchableOpacity, View, useWindowDimensions } from 'react-native';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import { useSharedValue } from 'react-native-reanimated';
import TimelineScrubber from './TimelineScrubber';
import { SCROLL_INDICATOR } from '../../../utils/scrollIndicator';
import { TAP_ONLY } from '../../../utils/pressBehavior';
import { andBarScroll } from '../../../utils/dockBar';
import { tapHaptic } from '../../../utils/haptics';
import { titleOf } from '../../../services/musicTrackMapper';
import { songIndex } from '../../../utils/songIndex';

/** An index over a handful of songs is noise. The Boards page uses the same number. */
export const INDEX_FROM = 20;
const SLEEVE = 44;
const ROW_PAD_V = 10;
const SEP = StyleSheet.hairlineWidth;
/** Gap between the title and the first point of the index. */
const RAIL_TOP = 4;

/** One height for every row, whatever size of text the phone is set to. */
export const songRowHeight = (fontScale = 1) => Math.max(SLEEVE, Math.ceil(36 * fontScale)) + ROW_PAD_V * 2;

const keyOf = (t) => String(t.id);

function MusicSongsPage({
  rows, az, onToggleOrder, renderRow, extraData, onRowsVisible, viewabilityConfig, separator,
  onBack, onPlay, onShuffle, ready = true,
  colors: c, dark, accent,
  /** Status bar and whatever bars the app has up there. */
  topInset = 0,
  /** What covers the page's foot: the dock and the song on it, or the player's strip. */
  foot = 0,
  padBottom = 0,
  /** Is this the page on screen: an index nobody can reach is not drawn. */
  active = true,
  windowSize, initialNumToRender, maxToRenderPerBatch,
}) {
  const { fontScale } = useWindowDimensions();
  const rowH = songRowHeight(fontScale);
  const listRef = useRef(null);
  const contentH = useRef(0);
  const viewH = useRef(0);
  const scrollY = useSharedValue(0);
  const maxScroll = useSharedValue(1);
  // The mark on the bar rides the scroll itself, on the native side: it keeps
  // up however busy JavaScript is. (RN Animated, which the scrubber's mark is
  // drawn with; `scrollY` beside it feeds the readout.)
  const ride = useRef(new Animated.Value(0)).current;

  const index = useMemo(() => songIndex(rows, { az, titleOf }), [rows, az]);
  const indexed = active && rows.length >= INDEX_FROM;

  const measured = useCallback(() => {
    const next = Math.max(1, contentH.current - viewH.current);
    if (maxScroll.value !== next) maxScroll.value = next;
  }, [maxScroll]);
  const onScroll = useMemo(() => Animated.event(
    [{ nativeEvent: { contentOffset: { y: ride } } }],
    { useNativeDriver: true, listener: andBarScroll((e) => { scrollY.value = e.nativeEvent.contentOffset.y || 0; }) },
  ), [ride, scrollY]);
  const jump = useCallback((frac) => {
    const offset = Math.min(1, Math.max(0, frac)) * Math.max(1, contentH.current - viewH.current);
    scrollY.value = offset;
    try { listRef.current?.scrollToOffset?.({ offset, animated: false }); } catch { /* mid-layout: the next jump lands */ }
  }, [scrollY]);
  const itemLayout = useCallback((_, i) => ({ length: rowH, offset: (rowH + SEP) * i, index: i }), [rowH]);
  const renderItem = useCallback(
    ({ item }) => <View style={{ height: rowH, justifyContent: 'center' }}>{renderRow({ item })}</View>,
    [renderRow, rowH],
  );

  const count = `${rows.length} song${rows.length === 1 ? '' : 's'}`;
  const none = !ready || rows.length === 0;
  return (
    <View style={[styles.page, { backgroundColor: c.background, paddingTop: topInset + 6 }]} testID="music-songs-page">
      <View style={styles.header}>
        <TouchableOpacity
          accessibilityRole="button"
          accessibilityLabel="Back to music"
          hitSlop={{ top: 6, bottom: 6, left: 10, right: 6 }}
          onPress={() => { tapHaptic(); onBack(); }}
          style={styles.back}
        >
          <Icon name="chevron-left" size={28} color={c.textPrimary} />
        </TouchableOpacity>
        <View style={styles.names}>
          <Text style={[styles.title, { color: c.textPrimary }]} numberOfLines={1} accessibilityRole="header">Songs</Text>
          <Text style={[styles.count, { color: c.textSecondary }]} numberOfLines={1}>{count}</Text>
        </View>
        {/* Says the order the songs are in now; a press gives the other one. */}
        <TouchableOpacity
          {...TAP_ONLY}
          testID="music-sort-toggle"
          accessibilityRole="button"
          accessibilityLabel={az ? 'Sorted A to Z. Switch to newest first' : 'Sorted newest first. Switch to A to Z'}
          hitSlop={{ top: 8, bottom: 8, left: 4, right: 0 }}
          onPress={() => {
            tapHaptic();
            // The other order is another list: it starts at its top.
            listRef.current?.scrollToOffset?.({ offset: 0, animated: false });
            onToggleOrder();
          }}
          style={[styles.order, { borderColor: c.border }]}
        >
          <Icon name={az ? 'sort-alphabetical-ascending' : 'clock-outline'} size={15} color={c.textSecondary} />
          <Text style={[styles.orderText, { color: c.textSecondary }]} maxFontSizeMultiplier={1.3}>{az ? 'A–Z' : 'Recent'}</Text>
        </TouchableOpacity>
        <TouchableOpacity
          {...TAP_ONLY}
          testID="music-songs-shuffle"
          accessibilityRole="button"
          accessibilityLabel="Shuffle all songs"
          disabled={none}
          onPress={() => { tapHaptic(); onShuffle(); }}
          style={[styles.shuffle, none && styles.off]}
        >
          <Icon name="shuffle-variant" size={24} color={c.textPrimary} />
        </TouchableOpacity>
        <TouchableOpacity
          {...TAP_ONLY}
          testID="music-songs-play"
          accessibilityRole="button"
          accessibilityLabel="Play all songs"
          disabled={none}
          onPress={() => { tapHaptic(); onPlay(); }}
          style={[styles.play, { backgroundColor: c.textPrimary }, none && styles.off]}
        >
          <Icon name="play" size={24} color={c.background} />
        </TouchableOpacity>
      </View>

      <View style={styles.listArea}>
        <Animated.FlatList {...SCROLL_INDICATOR}
          // One scroll bar, not two: the index is one, with the letters on it.
          showsVerticalScrollIndicator={!indexed}
          testID="music-songs-list"
          ref={listRef}
          data={rows}
          keyExtractor={keyOf}
          renderItem={renderItem}
          getItemLayout={itemLayout}
          ItemSeparatorComponent={separator}
          extraData={extraData}
          onScroll={onScroll}
          scrollEventThrottle={16}
          onLayout={(e) => { viewH.current = e.nativeEvent.layout.height; measured(); }}
          onContentSizeChange={(_, h) => { contentH.current = h; measured(); }}
          onViewableItemsChanged={onRowsVisible}
          viewabilityConfig={viewabilityConfig}
          contentContainerStyle={{ paddingBottom: padBottom }}
          windowSize={windowSize}
          initialNumToRender={initialNumToRender}
          maxToRenderPerBatch={maxToRenderPerBatch}
          removeClippedSubviews
          ListEmptyComponent={(
            <View style={styles.empty}>
              <Icon name="music-off" size={40} color={c.textTertiary} />
              <Text style={[styles.emptyText, { color: c.textSecondary }]}>
                No music yet. Share a track to Turtle and it lands here.
              </Text>
            </View>
          )}
        />
        {indexed ? (
          <TimelineScrubber
            scrollY={scrollY}
            maxScroll={maxScroll}
            data={index}
            onJump={jump}
            inverted={false}
            topInset={RAIL_TOP}
            bottomInset={foot}
            // Drawn on to the foot of the screen and faded out under the dock:
            // a line that ends in mid-air reads as one that was cut.
            bottomTail={foot}
            // `y` at the top inset: nothing is held back, so the bar is one
            // length from the first song to the last. `offset` carries the mark.
            headStart={{ y: RAIL_TOP, offset: ride }}
            accent={accent}
            dark={dark}
            indexBar
            dateReadout={!az}
          />
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  header: { flexDirection: 'row', alignItems: 'center', paddingLeft: 10, paddingRight: 12, paddingBottom: 10 },
  back: { width: 36, height: 44, alignItems: 'center', justifyContent: 'center' },
  names: { flex: 1, minWidth: 0, marginLeft: 4, marginRight: 8 },
  title: { fontSize: 22, fontWeight: '600' },
  count: { fontSize: 12, marginTop: 1, fontVariant: ['tabular-nums'] },
  order: {
    flexDirection: 'row', alignItems: 'center', gap: 5, height: 32, paddingHorizontal: 11,
    borderRadius: 999, borderWidth: StyleSheet.hairlineWidth,
  },
  orderText: { fontSize: 12.5, fontWeight: '600' },
  shuffle: { width: 46, height: 44, alignItems: 'center', justifyContent: 'center' },
  play: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  off: { opacity: 0.35 },
  // The bar is laid out against this box, so its length is this box's.
  listArea: { flex: 1 },
  empty: { alignItems: 'center', justifyContent: 'center', padding: 32, paddingTop: 80 },
  emptyText: { marginTop: 12, textAlign: 'center' },
});

export default memo(MusicSongsPage);
