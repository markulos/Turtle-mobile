import React from 'react';
import { render, fireEvent } from '@testing-library/react-native';

jest.mock('react-native-vector-icons/MaterialCommunityIcons', () => 'Icon');
jest.mock('expo-image', () => ({ Image: 'Image' }));
jest.mock('../../utils/haptics', () => ({ tapHaptic: jest.fn() }));

// eslint-disable-next-line import/first
import MessageTrackCard, { UNTITLED_TRACK } from '../MessageTrackCard';

/**
 * A song in a conversation (Mark, 2026-12-23: "when sharing a track from
 * music to another user in pond share it in messages too").
 *
 * What is pinned is what the card must never do: print a media id as a title,
 * invent a cover, or sit there inert. The look is not.
 */
const theme = {
  colors: {
    textPrimary: '#111', textSecondary: '#666', border: '#ddd',
    surfaceElevated: '#eee', bubbleInk: '#fff',
  },
};
const card = (props) => render(
  <MessageTrackCard mediaId="m5" theme={theme} {...props} />,
);

describe('MessageTrackCard', () => {
  test('draws the track with its name', async () => {
    const view = await card({ track: { id: 'm5', name: 'Caribbean Blue' } });
    expect(view.getByText('Caribbean Blue')).toBeTruthy();
    expect(view.getByText('Track')).toBeTruthy();
  });

  test('says nothing rather than printing the id while the row is in flight', async () => {
    // The media id is `media_1794518356672_9l5iakewv`. The music vault learned
    // the hard way that putting that on screen reads as the app breaking —
    // musicTrackMapper's STORAGE_NAME exists for the same reason.
    const view = await card({ track: null });
    expect(view.queryByText(/m5/)).toBeNull();
    expect(view.getByText('…')).toBeTruthy();
  });

  test('…and names a row that really has no name once it HAS answered', async () => {
    const view = await card({ track: { id: 'm5', name: '' } });
    expect(view.getByText(UNTITLED_TRACK)).toBeTruthy();
  });

  test('shows a cover when there is one, and never invents one', async () => {
    const withArt = await card({ track: { id: 'm5', name: 'A' }, coverUri: 'http://pond/t/m5.webp' });
    expect(withArt.getByTestId('message-track-cover-m5').props.source).toEqual({ uri: 'http://pond/t/m5.webp' });

    // No uri → the disc on its well. A black square would be worse than a
    // glyph, which is the whole lesson of trackCover.js.
    const bare = await card({ track: { id: 'm5', name: 'A' }, coverUri: null });
    expect(bare.queryByTestId('message-track-cover-m5')).toBeNull();
  });

  test('reports the press with its id, so the page can decide how to play it', async () => {
    const onPress = jest.fn();
    const view = await card({ track: { id: 'm5', name: 'A' }, onPress });
    await fireEvent.press(view.getByTestId('message-track-m5'));
    expect(onPress).toHaveBeenCalledWith('m5');
  });

  test('says when it is the one playing', async () => {
    const view = await card({ track: { id: 'm5', name: 'A' }, playing: true });
    expect(view.getByText('Playing')).toBeTruthy();
  });

  test('is reachable without sight', async () => {
    const view = await card({ track: { id: 'm5', name: 'Caribbean Blue' } });
    expect(view.getByTestId('message-track-m5').props.accessibilityLabel).toBe('Play Caribbean Blue');
  });
});
