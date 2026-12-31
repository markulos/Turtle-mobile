/**
 * PlaylistSleeve: a playlist's picture, made of the covers of its songs.
 *
 * Mark, 2026-12-31: "add the thumbnails for each playlist thumbnail... also
 * where a thumbnail can be let there be a thumbnail."
 *
 * One cover fills the tile; four different ones share it. Two or three do not:
 * a 2 x 2 with a hole in it reads as a picture that failed to load. With none,
 * the record the player draws for a song without a cover, in the playlist's own
 * colour (trackCover says why an address is no proof of a picture).
 */
import React from 'react';
import { StyleSheet, View } from 'react-native';
import { Image } from 'expo-image';
import AlbumPlaceholder from './AlbumPlaceholder';
import { trackCoverUri } from './trackCover';

/** The covers to draw: none, one, or four, no two the same picture. */
export function playlistCovers(rows, base) {
  const seen = new Set();
  const out = [];
  for (const row of rows || []) {
    const uri = trackCoverUri(row, base);
    // Every song of a CD has a file of its own for the same sleeve, so the
    // address does not say whether two covers are one. The blurhash does.
    const same = row.artworkUrl || row.blurhash;
    if (!uri || seen.has(same)) continue;
    seen.add(same);
    out.push(uri);
    if (out.length === 4) return out;
  }
  return out.slice(0, 1);
}

/** For a row that stands for many playlists: the first cover of each. */
export const coversOfLists = (lists, base) => playlistCovers(
  (lists || []).map((rows) => rows.find((row) => trackCoverUri(row, base))).filter(Boolean),
  base,
);

/**
 * What the record takes its colour from: the name read backwards. The colour is
 * a hash that mixes each letter into all that follow, so names that differ only
 * at the END ("CD1", "CD2") came out one colour. Backwards, they differ first.
 */
export const recordKey = (name) => [...String(name || '')].reverse().join('');

const PlaylistSleeve = React.memo(({ name, covers, size = 44, radius = 10 }) => {
  const box = { width: size, height: size, borderRadius: radius };
  if (!covers || !covers.length) {
    return (
      <View style={[styles.box, styles.bare, box]} testID="playlist-record">
        <AlbumPlaceholder size={size} trackKey={recordKey(name)} />
      </View>
    );
  }
  const part = covers.length === 4 ? size / 2 : size;
  return (
    <View style={[styles.box, styles.wrap, box]} testID="playlist-sleeve">
      {covers.map((uri) => (
        <Image
          key={uri}
          source={{ uri }}
          style={{ width: part, height: part }}
          contentFit="cover"
          transition={140}
        />
      ))}
    </View>
  );
}, (a, b) => (
  a.name === b.name && a.size === b.size && a.radius === b.radius
  && (a.covers || []).join() === (b.covers || []).join()
));
PlaylistSleeve.displayName = 'PlaylistSleeve';
export default PlaylistSleeve;

const styles = StyleSheet.create({
  box: { alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  // The sleeve a record is drawn on is dark on either page, like a real cover.
  bare: { backgroundColor: '#1F2024' },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-start', justifyContent: 'flex-start' },
});
