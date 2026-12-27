/**
 * SharedWithYouStrip — the boards you are on with other people.
 *
 * The ones you were given and the ones of yours you share, photo and planner
 * boards alike: everyone on a board can add to it, so this is where the owner
 * finds what the others put there too.
 *
 * Pinned in the boards grid header, under All Photos and above your own. A
 * horizontal strip rather than more two-column cards, for the same reason All
 * Photos is full width: what is on these is not only yours and folding them
 * into the same grid would say it is. The strip also can't push your own content off
 * the first screen when somebody shares ten albums at once.
 *
 * Each card carries everything GET /api/shared-boards already returns — the
 * owner, the count and up to four covers — so the strip costs ONE request for
 * the whole row and never a follow-up per card.
 *
 * Renders NOTHING when nobody has shared anything, including while the first
 * read is in flight: an empty "Shared boards" heading on a vault where this
 * has never happened is a promise of a feature rather than a view of your
 * things. It appears the moment there is something in it.
 */
import React, { memo } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Image } from 'expo-image';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import PersonAvatar from '../../../components/PersonAvatar';
import { insetRule } from '../../../utils/surfaceDepth';
import { boardKey, peopleLine } from '../../../utils/sharedBoards';

export const CARD_W = 132;
const COVER_H = 96;

/**
 * The cover mosaic: one image filling the tile, or a 2×2 when there are four.
 * Same shape as a board card's so a shared board reads as the same kind of
 * object, just smaller.
 */
function Covers({ covers, resolveCoverUrl, theme, isMusic, kind }) {
  const list = (covers || []).filter(Boolean).slice(0, 4);
  if (!list.length) {
    return (
      <View style={[styles.cover, styles.coverEmpty, { backgroundColor: theme.colors.surfaceHighlight }]}>
        {/* A playlist the pond has made no sleeves for still says which kind
            of empty it is. */}
        <MaterialCommunityIcons
          name={isMusic ? 'music-note-outline' : kind === 'project' ? 'clipboard-text-outline' : 'image-outline'}
          size={20}
          color={theme.colors.textMuted}
        />
      </View>
    );
  }
  if (list.length < 4) {
    return (
      <Image
        source={{ uri: resolveCoverUrl(list[0]) }}
        style={styles.cover}
        contentFit="cover"
        transition={120}
        recyclingKey={`shared-cover:${list[0]}`}
      />
    );
  }
  return (
    <View style={[styles.cover, styles.mosaic]}>
      {list.map((url, i) => (
        <Image
          key={`${url}:${i}`}
          source={{ uri: resolveCoverUrl(url) }}
          style={styles.mosaicCell}
          contentFit="cover"
          transition={120}
          recyclingKey={`shared-cover:${url}`}
        />
      ))}
    </View>
  );
}

/**
 * THE PLAY KEY on a shared board that is entirely music.
 *
 * Mark, 2026-12-17: "also make shared with me music albums redirect to music
 * to be viewed and played". A playlist and a photo board are the same object
 * in the pond, so Michelle's playlists arrive in this strip wearing four
 * album sleeves and nothing told them apart from a holiday album.
 *
 * The same key the Boards grid puts on your own music, deliberately
 * identical: somebody else's playlist is a playlist, and the one difference —
 * that opening it crosses to the Music tab rather than showing a photo grid —
 * is the thing the key is here to promise. The glyph IS the state, so the
 * board that is playing shows a pause bar and the press pauses it.
 */
const MusicKey = memo(function MusicKey({ album, trackCount, playing, onPress }) {
  return (
    <Pressable
      testID="shared-board-music-key"
      accessibilityRole="button"
      accessibilityState={{ selected: !!playing }}
      accessibilityLabel={
        playing
          ? `Pause ${album}`
          : `Play ${album}, ${trackCount} track${trackCount === 1 ? '' : 's'}`
      }
      onPress={(event) => { event?.stopPropagation?.(); onPress?.(); }}
      // The pill is 26pt; the target is not (§3).
      hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
      style={({ pressed }) => [
        styles.musicKey,
        // Its own scrim rather than a theme surface: it sits on album art,
        // which can be any colour at all.
        { backgroundColor: pressed ? 'rgba(0,0,0,0.78)' : 'rgba(0,0,0,0.58)' },
      ]}
    >
      {/* WHITE, not the theme's ink: this glyph never sits on a theme
          surface. It sits on the scrim above, which is near-black in both
          modes, so an ink chosen for a light page would vanish on it. */}
      <MaterialCommunityIcons name={playing ? 'pause' : 'play'} size={13} color="#FFFFFF" />
    </Pressable>
  );
});

function SharedWithYouStrip({
  boards, theme, resolveCoverUrl, baseUrl, onOpen, width,
  /** (shareId) => void — play (or pause) a shared board that is all music.
   *  Absent on a host with no player, which costs the key and not the mark. */
  onPlay,
  /** The shareId the player is on, while it is actually running. */
  playingShareId = null,
}) {
  if (!boards || boards.length === 0) return null;
  const c = theme.colors;

  return (
    <View style={styles.wrap} testID="shared-with-you">
      <View style={styles.head}>
        <MaterialCommunityIcons name="account-multiple-outline" size={13} color={c.textSecondary} />
        <Text style={[styles.headText, { color: c.textSecondary }]}>SHARED BOARDS</Text>
        {/* The rule runs on from the label to the edge of the page. The strip
            is a REGION — somebody else's boards, in among your own — and §8's
            region rule is a full-bleed line; here it starts after the heading
            instead of above it, so the heading reads as the line's label
            rather than as another row of the grid. */}
        <View pointerEvents="none" testID="shared-with-you-rule" style={[styles.headRule, insetRule(theme)]} />
      </View>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.row}
        // The strip lives inside a vertical FlatList header; without this a
        // horizontal drag that starts slightly off-axis is stolen by the list.
        directionalLockEnabled
      >
        {boards.map((board) => {
          const key = boardKey(board);
          // On my own, who else is on it says more than that it is mine.
          const by = board.mine ? peopleLine(board.people) : board.ownerName;
          const owner = { userId: board.ownerUserId, name: board.ownerName, avatarUrl: board.ownerAvatarUrl };
          // A playlist says what it IS, and counts itself in tracks: a count
          // of "items" on four album sleeves is the misreading this fixes.
          const what = board.isMusic
            ? `playlist, ${board.trackCount} ${board.trackCount === 1 ? 'track' : 'tracks'}`
            : `${board.count} ${board.count === 1 ? 'item' : 'items'}`;
          return (
            <Pressable
              key={key}
              testID={`shared-board-${key}`}
              onPress={() => onOpen?.(board)}
              accessibilityRole="button"
              accessibilityLabel={board.mine ? `${board.album}, your board, ${by}, ${what}` : `${board.album}, shared by ${board.ownerName}, ${what}`}
              style={({ pressed }) => [styles.card, { width: width || CARD_W }, pressed && { opacity: 0.75 }]}
            >
              <View style={styles.coverWrap}>
                <Covers
                  covers={board.covers}
                  resolveCoverUrl={resolveCoverUrl}
                  theme={theme}
                  isMusic={board.isMusic}
                  kind={board.kind}
                />
                {board.isMusic && onPlay ? (
                  <MusicKey
                    album={board.album}
                    trackCount={board.trackCount}
                    playing={String(playingShareId || '') === String(board.shareId)}
                    onPress={() => onPlay(board.shareId)}
                  />
                ) : null}
              </View>
              <Text style={[styles.name, { color: c.textPrimary }]} numberOfLines={1}>{board.album}</Text>
              <View style={styles.byline}>
                <PersonAvatar
                  id={owner.userId}
                  avatarUrl={board.ownerAvatarUrl}
                  baseUrl={baseUrl}
                  name={owner.name}
                  size={14}
                />
                <Text style={[styles.byText, { color: c.textTertiary || c.textSecondary }]} numberOfLines={1}>
                  {by}
                </Text>
              </View>
            </Pressable>
          );
        })}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  // A clear gutter under the strip. At 18 somebody else's albums and your own
  // ran together — the first row of the grid read as part of the shared
  // region, which is the one thing this strip exists to prevent.
  // And air above it, so the heading does not sit on the rule that closes the
  // New album / Canvases group immediately above.
  wrap: { marginTop: 16, marginBottom: 30 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 8 },
  // Takes whatever is left of the row after the glyph and the label.
  headRule: { flex: 1, marginLeft: 4 },
  headText: { fontSize: 10.5, fontWeight: '700', letterSpacing: 0.9 },
  row: { gap: 10, paddingRight: 8 },
  card: {},
  // Holds the collage and anything that sits ON it. Not `overflow: hidden` —
  // that belongs to the cover itself, and clipping here would take the key's
  // hitSlop with it.
  coverWrap: { position: 'relative' },
  cover: { width: '100%', height: COVER_H, borderRadius: 10, overflow: 'hidden' },
  // Bottom-left, the same corner the grid's own music key uses, so the two
  // kinds of playlist wear the mark in the same place.
  //
  // 22, where the grid's is 26. Not an inconsistency: these cards are 132pt
  // wide against the grid's ~190, and the same circle rendered at 3× here
  // read as a button stuck on a thumbnail rather than a mark on a sleeve.
  // Matching the PROPORTION is what makes the two read as one control; the
  // hitSlop above keeps the target the same size either way.
  musicKey: {
    position: 'absolute',
    left: 6,
    bottom: 6,
    width: 22,
    height: 22,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
    // A hairline of light holds the circle on near-black album art, where
    // the dark scrim would otherwise merge into the sleeve; invisible on a
    // pale one.
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.35)',
  },
  coverEmpty: { alignItems: 'center', justifyContent: 'center' },
  mosaic: { flexDirection: 'row', flexWrap: 'wrap' },
  mosaicCell: { width: '50%', height: '50%' },
  name: { fontSize: 13, fontWeight: '600', marginTop: 6 },
  byline: { flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: 2 },
  byText: { fontSize: 11, flex: 1, minWidth: 0 },
});

export default memo(SharedWithYouStrip);
