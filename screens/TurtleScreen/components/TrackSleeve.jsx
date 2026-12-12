/**
 * TrackSleeve — the album art on a track row, and the glyph when there is none.
 *
 * Mark, 2026-12-11: "why on search for music the thumbnails dont show".
 *
 * Because the covers were written into the LIBRARY row and the SEARCH row is
 * a different renderer. `renderTrack` grew the sleeve on 2026-12-10;
 * `renderSearchRow` draws the vault's shared result row and handed its
 * leading slot a bare `music-note`, which it had done since before covers
 * existed. Nothing was broken — the second list was simply never told.
 *
 * So the inside of the sleeve lives here now, in one place, and both rows
 * mount it. The BOX stays with each caller, because they genuinely differ:
 * the library's is a 44pt square it draws itself, the search row's is
 * VaultResultRow's 46pt `rowCover` slot, which already clips and rounds.
 * What had to stop being duplicated is the part with the rules in it —
 * when the glyph stands down, when it needs a scrim, and what colour it
 * goes over somebody else's artwork.
 *
 * Whether a row HAS a cover is not this component's question: `trackCover`
 * answers it, and at length, because the pond writes a thumbnail URL onto
 * every audio row whether or not it ever made a picture. Pass the resolved
 * uri or null.
 */
import React from 'react';
import { StyleSheet, View } from 'react-native';
import { Image } from 'expo-image';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';

/** Dark enough that one white glyph reads over a white sleeve, light enough
 *  that the cover is still obviously the cover. */
const SCRIM = 'rgba(0,0,0,0.45)';

export default function TrackSleeve({
  cover,
  active = false,
  isPlaying = false,
  size = 20,
  /** The glyph's colour on the playing row's accent tile, with no cover. */
  activeInk,
  /** …and on a resting row with no cover. */
  idleInk,
  testID,
}) {
  return (
    <>
      {cover ? (
        <Image
          source={{ uri: cover }}
          style={[StyleSheet.absoluteFill, styles.image]}
          contentFit="cover"
          transition={140}
          testID={testID}
        />
      ) : null}
      {/* The glyph stands down once there is a cover — EXCEPT on the row that
          is playing, where it is the pause button and the only thing on the
          row that says "tap me to stop". */}
      {cover && !active ? null : (
        <>
          {cover ? (
            <View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.scrim]} />
          ) : null}
          <Icon
            name={active && isPlaying ? 'pause' : 'music-note'}
            size={size}
            // The accent-tile ink is for the ACCENT TILE, and a sleeve is not
            // that tile — it is somebody's album art and can be any colour at
            // all. Over the scrim, white.
            color={cover ? '#FFFFFF' : (active ? activeInk : idleInk)}
          />
        </>
      )}
    </>
  );
}

const styles = StyleSheet.create({
  // Rounded on the picture itself rather than by clipping the box: the
  // library's tile is shared with the Voice recordings / Playlists / Shared
  // rows, and giving all of them overflow:'hidden' to clip one is how an
  // unrelated row loses a shadow later. Harmless in the search row's slot,
  // which clips anyway.
  image: { borderRadius: 10 },
  scrim: { backgroundColor: SCRIM, borderRadius: 10 },
});
