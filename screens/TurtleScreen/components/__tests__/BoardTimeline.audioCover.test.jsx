/**
 * BoardTimeline, the picture on a media row.
 *
 * A photo with no thumbnail falls back to its raw file. For audio the raw file
 * is the song, and handing that to an Image drew an empty tile. A track with
 * no cover shows the music placeholder, and still opens when tapped.
 */
jest.mock('../../../../utils/haptics', () => ({ tapHaptic: jest.fn() }));
jest.mock('../../../../utils/keyboardMotion', () => ({
  useKeyboardFrame: () => ({ height: { value: 0 } }),
}));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('../../../../services/offlineQueue', () => ({ sendOrQueue: jest.fn() }));
jest.mock('../../../TasksScreen/components/TaskForm', () => ({ TaskForm: () => null }));
jest.mock('../../../../components/ChatComposer', () => ({
  __esModule: true, default: () => null, ComposerAction: () => null,
}));
jest.mock('../EdgeSwipePage', () => {
  const React = require('react');
  const { View } = require('react-native');
  return ({ visible, children }) => (visible ? React.createElement(View, null, children) : null);
});
jest.mock('../../../../components/MediaLightbox', () => {
  const React = require('react');
  const { View } = require('react-native');
  return ({ visible, uri, isVideo }) => (visible
    ? React.createElement(View, { testID: 'lightbox', uri, isVideo }) : null);
});
jest.mock('../../../../context/ThemeContext', () => {
  const theme = {
    mode: 'dark',
    colors: {
      background: '#000', surface: '#111', surfaceElevated: '#1a1a1a', border: '#333',
      primary: '#fff', accentInk: '#fff', accentInfo: '#4af',
      textPrimary: '#fff', textSecondary: '#bbb', textTertiary: '#999',
    },
  };
  return { useTheme: () => ({ theme }) };
});
const mockApi = { get: jest.fn(), post: jest.fn() };
jest.mock('../../../../context/ServerContext', () => ({
  useServer: () => ({
    api: mockApi,
    getBaseUrl: () => 'https://pond/api',
    getMediaBaseUrl: () => 'https://pond/api',
  }),
}));

// A picture the tests can find: expo-image's native view has no public query.
jest.mock('expo-image', () => {
  const React = require('react');
  const { View } = require('react-native');
  return { Image: ({ source }) => React.createElement(View, { testID: 'picture', uri: source?.uri }) };
});

import React from 'react';
import { render, fireEvent, waitFor } from '@testing-library/react-native';
import BoardTimeline from '../BoardTimeline';

// The shape GET /boards/:name/timeline sends. It carries no blurhash.
const row = (over = {}) => ({
  id: 'm1', kind: 'media', ts: 1, title: 'Song.mp3', subtitle: 'audio',
  mediaType: 'audio', thumbnailUrl: null, rawUrl: '/api/media/raw/m1.mp3', ...over,
});

const open = async (item) => {
  mockApi.get.mockImplementation(async (path) => (
    path.includes('/timeline') ? { items: [item], nextBefore: null } : []));
  const view = await render(<BoardTimeline visible board="Trip" onClose={() => {}} />);
  await waitFor(() => expect(view.getByText(item.title)).toBeTruthy());
  return view;
};
const pictures = (view) => view.queryAllByTestId('picture').map((n) => n.props.uri);

describe('BoardTimeline media rows', () => {
  test.each([['empty', ''], ['null', null]])(
    'audio with thumbnail = %s draws the music placeholder, not the song',
    async (_, thumbnailUrl) => {
      const view = await open(row({ thumbnailUrl }));
      expect(pictures(view)).toEqual([]);
      expect(view.getByTestId('timeline-no-cover-m1')).toBeTruthy();
    },
  );

  test('a track with no cover still opens', async () => {
    const view = await open(row());
    await fireEvent.press(view.getByTestId('timeline-media-m1'));
    const box = await waitFor(() => view.getByTestId('lightbox'));
    expect(box.props.uri).toBe('https://pond/api/media/raw/m1.mp3');
    expect(box.props.isVideo).toBe(true);
  });

  test('audio with a thumbnail still shows it', async () => {
    const view = await open(row({ thumbnailUrl: '/api/media/thumbnails/m1.webp' }));
    expect(pictures(view)).toEqual(['https://pond/api/media/thumbnails/m1.webp']);
    expect(view.queryByTestId('timeline-no-cover-m1')).toBeNull();
  });

  test.each(['image', 'video'])('%s keeps falling back to the raw file', async (mediaType) => {
    const view = await open(row({ mediaType, rawUrl: '/api/media/raw/m1.jpg' }));
    expect(pictures(view)).toEqual(['https://pond/api/media/raw/m1.jpg']);
    expect(view.queryByTestId('timeline-no-cover-m1')).toBeNull();
  });
});
