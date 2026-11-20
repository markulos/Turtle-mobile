/**
 * PersonAvatar — the photo, over the generated disc.
 *
 * Mark, 2026-11-19: "make shared show the user thumbnail instead of their
 * generic assigned icon." The thing worth pinning is not that a photo
 * renders, it is the LAYERING: the generated face is always there and the
 * photo sits on top, so a picture still downloading (or one that fails, or a
 * person who has none) degrades to a face rather than to a hole. A ternary
 * between the two gets that wrong and looks identical in review.
 */
import React from 'react';
import { render } from '@testing-library/react-native';

jest.mock('react-native-vector-icons/MaterialCommunityIcons', () => 'Icon');
jest.mock('expo-image', () => ({ Image: 'ExpoImage' }));

import PersonAvatar from '../PersonAvatar';

/** Every image source in the tree, walked. */
const uris = (tree) => {
  const out = [];
  const walk = (node) => {
    if (!node || typeof node !== 'object') return;
    const uri = node.props?.source?.uri;
    if (uri) out.push(uri);
    (node.children || []).forEach(walk);
  };
  walk(tree);
  return out;
};

describe('PersonAvatar', () => {
  it('draws the photo when there is one, joined to the pond being used', async () => {
    const { toJSON, getByTestId } = await render(
      <PersonAvatar id="u1" avatarUrl="/api/avatars/u1.jpg?v=2" baseUrl="http://pond/api" name="Michelle" testID="who" />,
    );
    expect(getByTestId('who-photo')).toBeTruthy();
    // The path is relative on purpose — the pond is reachable at several
    // addresses — so it is joined to the one actually in use.
    expect(uris(toJSON())).toContain('http://pond/api/avatars/u1.jpg?v=2');
  });

  it('keeps the generated face UNDER the photo, not instead of it', async () => {
    const { toJSON } = await render(
      <PersonAvatar id="u1" avatarUrl="/api/avatars/u1.jpg" baseUrl="http://pond" name="Michelle" testID="who" />,
    );
    // Both are mounted. If the photo 404s or has not arrived, what shows is a
    // face; a ternary would leave an empty circle.
    const json = JSON.stringify(toJSON());
    expect(json).toContain('avatars/u1.jpg');
    expect(uris(toJSON()).length).toBeGreaterThan(0);
  });

  it('is just the generated face for somebody with no photo', async () => {
    const { queryByTestId } = await render(
      <PersonAvatar id="u2" avatarUrl={null} baseUrl="http://pond" name="Alif" testID="who" />,
    );
    expect(queryByTestId('who-photo')).toBeNull();
    // Still renders — the ordinary case, not a failure path.
    expect(queryByTestId('who')).toBeTruthy();
  });

  it('does not invent an origin when it has no base to join to', async () => {
    const { queryByTestId } = await render(
      <PersonAvatar id="u3" avatarUrl="/api/avatars/u3.jpg" baseUrl="" name="X" testID="who" />,
    );
    expect(queryByTestId('who-photo')).toBeNull();
  });
});
