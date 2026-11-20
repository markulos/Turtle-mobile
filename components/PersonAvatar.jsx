/**
 * PersonAvatar — somebody's actual face, with the generated one underneath.
 *
 * Mark, 2026-11-19, of the new "Shared with you" rows: "make shared show the
 * user thumbnail instead of their generic assigned icon." They were drawing
 * `AnimalAvatar` alone, so Michelle — who has a photo — came out as a bee.
 *
 * ── Under, not instead of ────────────────────────────────────────────────
 *
 * The generated disc is always rendered and the photo is laid OVER it. That
 * ordering is the whole component and it is not a detail:
 *
 *   · a photo that has not downloaded yet shows a face, not a hole;
 *   · a photo that fails — avatar deleted, pond unreachable on this address
 *     — degrades to the same face rather than to an empty circle;
 *   · somebody with no photo at all (`avatarUrl` null) is the ordinary case,
 *     not a fallback path, so it cannot rot.
 *
 * Swapping with a ternary gets the first two wrong, which is why this exists
 * as a component rather than as a line at each call site — it had already
 * been written twice (FaceStack, SharedWithYouStrip) and was about to be
 * written a third time.
 *
 * `baseUrl` may be the api base or the origin; resolveAvatarUrl strips the
 * trailing /api either way, so callers do not have to think about which they
 * are holding.
 */
import React from 'react';
import { StyleSheet, View } from 'react-native';
import { Image } from 'expo-image';
import AnimalAvatar from './AnimalAvatar';
import { resolveAvatarUrl } from '../utils/avatarUrl';

export default function PersonAvatar({
  /** The person's user id — what the generated animal is derived from. */
  id,
  /** Their stored avatar path, as the server hands it back. May be null. */
  avatarUrl,
  /** Where the pond is being reached right now. */
  baseUrl,
  name,
  size = 26,
  style,
  testID,
}) {
  const uri = resolveAvatarUrl(avatarUrl, baseUrl);
  return (
    <View
      style={[{ width: size, height: size, borderRadius: size / 2, overflow: 'hidden' }, style]}
      testID={testID}
    >
      <AnimalAvatar id={id} size={size} fallbackLabel={name} />
      {uri ? (
        <Image
          source={{ uri }}
          style={StyleSheet.absoluteFillObject}
          contentFit="cover"
          transition={120}
          recyclingKey={`person:${uri}`}
          testID={testID ? `${testID}-photo` : undefined}
        />
      ) : null}
    </View>
  );
}
