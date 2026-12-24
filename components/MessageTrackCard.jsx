/**
 * MessageTrackCard — a song in a conversation.
 *
 * ── Why a card and not a tile ──────────────────────────────────────────────
 *
 * Mark, 2026-12-23: "when sharing a track from music to another user in pond
 * share it in messages too." The pond now posts the track into the thread as
 * an ordinary media attachment (server: routes/albumAccess.js), which is the
 * right wire shape — a track IS a vault row, so it needs no new attachment
 * kind and rides the read path the photos already use.
 *
 * What it cannot do is draw as a frame. A photo and a video are both a
 * picture until you press them; a song's display tier answers with its cover
 * or with nothing, so without this a shared track arrived as a black square
 * that opened a black square. A card says what it is, and plays it.
 *
 * ── Presentational ─────────────────────────────────────────────────────────
 *
 * Same split as SendInTurtleSheet: the page owns the api and the player, this
 * owns the look. It is given a name and a cover and reports a press — it does
 * not know whether the track is the viewer's own or one they were handed,
 * which is exactly the distinction that decides HOW it plays (FriendChatPage).
 *
 * Shaped after MessageLinkCard, deliberately: the two sit in the same bubble
 * and a second card style in one place reads as two different apps.
 */
import React from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { Image as ExpoImage } from 'expo-image';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import { tapHaptic } from '../utils/haptics';

/** What a track with no name is called — the music vault's own word for it. */
export const UNTITLED_TRACK = 'Unknown track';

export default function MessageTrackCard({
  /** The vault id. Present from the first frame; the rest arrives later. */
  mediaId,
  /** The row from /media/by-ids, once it lands. Null until then. */
  track = null,
  /** Absolute url for the cover, or null — the page resolves the origin. */
  coverUri = null,
  /** Ink for a bubble of mine vs theirs, as MessageLinkCard takes it. */
  mine = false,
  theme,
  /** True while this card's track is the one being prepared or played. */
  playing = false,
  busy = false,
  onPress,
  onLongPress,
  testID,
}) {
  const c = theme?.colors || {};
  // On MY bubble the ink is the bubble's own; on theirs it is the page's.
  // Taken from the same two tokens MessageLinkCard reads, so a thread with a
  // link and a track in it does not show two different greys.
  const fg = mine ? (c.bubbleInk || '#fff') : (c.textPrimary || '#111');
  const dim = mine ? 'rgba(255,255,255,0.72)' : (c.textSecondary || '#666');
  const well = mine ? 'rgba(255,255,255,0.14)' : (c.surfaceElevated || 'rgba(0,0,0,0.05)');
  const edge = mine ? 'rgba(255,255,255,0.18)' : (c.border || 'rgba(0,0,0,0.08)');

  // The id is NOT a fallback title. A row that has not answered yet says
  // nothing rather than printing `media_1794…`, which is what the music
  // vault learned the hard way (musicTrackMapper's STORAGE_NAME).
  const title = String(track?.name || '').trim() || (track ? UNTITLED_TRACK : '');

  return (
    <Pressable
      testID={testID || `message-track-${mediaId}`}
      onPressIn={() => tapHaptic()}
      onPress={() => onPress?.(mediaId)}
      onLongPress={onLongPress}
      delayLongPress={400}
      accessibilityRole="button"
      accessibilityLabel={title ? `Play ${title}` : 'Play the shared track'}
      style={[styles.card, { backgroundColor: well, borderColor: edge }]}
    >
      <View style={[styles.cover, { backgroundColor: mine ? 'rgba(0,0,0,0.18)' : 'rgba(0,0,0,0.06)' }]}>
        {coverUri ? (
          <ExpoImage
            testID={`message-track-cover-${mediaId}`}
            source={{ uri: coverUri }}
            style={StyleSheet.absoluteFill}
            contentFit="cover"
            transition={140}
            cachePolicy="memory-disk"
          />
        ) : null}
        {/* The disc sits OVER the cover rather than instead of it: the cover
            is what you recognise and the disc is what it does. A track with
            no cover shows the disc on the well, which is still a record. */}
        <View style={styles.discWrap}>
          {busy
            ? <ActivityIndicator size="small" color="#fff" />
            : <Icon name={playing ? 'pause' : 'play'} size={20} color="#fff" />}
        </View>
      </View>

      <View style={styles.body}>
        {/* numberOfLines + flexShrink, or a long track name lays out past the
            bubble's edge instead of ellipsizing — RN's flexShrink is 0. */}
        <Text numberOfLines={2} style={[styles.title, { color: fg }]}>
          {title || '…'}
        </Text>
        <Text numberOfLines={1} style={[styles.kind, { color: dim }]}>
          {playing ? 'Playing' : 'Track'}
        </Text>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    padding: 6,
    marginBottom: 6,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
  },
  cover: {
    width: 52,
    height: 52,
    borderRadius: 8,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  discWrap: {
    ...StyleSheet.absoluteFillObject,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(0,0,0,0.34)',
  },
  body: { flex: 1, flexShrink: 1, minWidth: 0 },
  title: { fontSize: 12.5, fontWeight: '700', lineHeight: 16 },
  kind: { fontSize: 10, marginTop: 2, letterSpacing: 0.2 },
});
