import React from 'react';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import ShareTargetScreen from '../ShareTargetScreen';
import { musicPlaylists } from '../../utils/musicBoards';

/**
 * ── A TRACK GOES IN A PLAYLIST, NOT ON A BOARD ─────────────────────────
 *
 * Mark, 2026-12-24: "on sharing something to the app, if music vault is
 * chosen, let the choice of picks on where to store be the music playlists."
 *
 * Answering "Just the sound" and then being offered `Egypt 2022`, `Recipes`
 * and every other board is the right question against the wrong list. A
 * playlist IS a board — the same tag — so only the SET has to narrow.
 *
 * The derivation cannot come from `MusicPlayerContext`, which is where the
 * rest of the app gets it: this screen is mounted ABOVE that provider in
 * App.js, because the share sheet renders INSTEAD of the tab navigator. So
 * it reads the audio library itself, and these pin both halves — that it
 * reads it only when it has to, and that what comes back is the playlists.
 */

const mockApiGet = jest.fn();
const mockApiPost = jest.fn();

/** ONE object, hoisted — a fresh identity per render HANGS this screen. */
const mockServer = {
  api: { get: (...a) => mockApiGet(...a), post: (...a) => mockApiPost(...a) },
  serverIP: 'https://pond.example',
  isConnected: true,
  getBaseUrl: () => 'https://pond.example/api',
};
const mockShareUpload = {
  enqueueShare: jest.fn(),
  enqueueAudioShare: jest.fn(),
  enqueueFileShare: jest.fn(),
};
jest.mock('../../context/ServerContext', () => ({
  useServer: () => mockServer,
  getApiAuthToken: () => 'token-7',
}));
jest.mock('../../context/ShareUploadContext', () => ({
  useShareUpload: () => mockShareUpload,
}));
jest.mock('@react-native-async-storage/async-storage', () => ({
  getItem: jest.fn().mockResolvedValue(null),
  setItem: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: ({ children }) => children,
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('react-native-vector-icons/MaterialCommunityIcons', () => 'Icon');
jest.mock('expo-linear-gradient', () => ({ LinearGradient: 'LinearGradient' }));

const BOARDS = [
  { kind: 'tag', name: 'Reading', isPinned: true },
  { kind: 'album', name: 'Egypt 2022', isPinned: false },
  { kind: 'album', name: 'Coca Cola', isPinned: false },
];

/** Two playlists, one of which is also a registered board. */
const AUDIO_ROWS = [
  { id: 'a1', type: 'audio', tags: '["Coca Cola"]' },
  { id: 'a2', type: 'audio', tags: '["Coca Cola","Deep Work"]' },
  { id: 'a3', type: 'audio', tags: '["Voice recordings"]' },
];

function route({ audio = AUDIO_ROWS } = {}) {
  mockApiGet.mockImplementation(async (path) => {
    const p = String(path);
    if (p.startsWith('/share/link-preview')) return { preview: null };
    if (p.startsWith('/boards')) return { boards: BOARDS };
    if (p.includes('kind=audio')) return { items: audio };
    return {};
  });
  mockApiPost.mockResolvedValue({ preview: null });
}

/** Render a LINK share and answer the chooser with `choice`. */
async function show(choice) {
  const view = await render(
    <ShareTargetScreen shareIntent={{ webUrl: 'https://youtu.be/abc123' }} onDismiss={jest.fn()} />,
  );
  const key = choice === 'audio' ? 'share-choose-audio' : 'share-choice-cancel';
  const node = view.queryByTestId(key);
  if (node) await act(async () => { fireEvent.press(node); });
  return view;
}

const audioCalls = () => mockApiGet.mock.calls.filter(([p]) => String(p).includes('kind=audio'));

beforeEach(() => jest.clearAllMocks());

// ── the rule itself ────────────────────────────────────────────────────

describe('which tags are playlists', () => {
  it('is every tag the audio library carries, counted', () => {
    expect(musicPlaylists(AUDIO_ROWS)).toEqual([
      { name: 'Coca Cola', trackCount: 2 },
      { name: 'Deep Work', trackCount: 1 },
    ]);
  });

  it('keeps the spelling its owner typed, and matches case-insensitively', () => {
    const rows = [{ tags: '["Deep Work"]' }, { tags: '["deep work"]' }];
    expect(musicPlaylists(rows)).toEqual([{ name: 'Deep Work', trackCount: 2 }]);
  });

  it('leaves Voice recordings out — it is audio, but it is not a playlist', () => {
    const names = musicPlaylists(AUDIO_ROWS).map((p) => p.name);
    expect(names).not.toContain('Voice recordings');
  });

  /**
   * NOT the all-or-nothing test `musicBoardFacts` applies. That one decides
   * whether a tap hijacks you to the player, where being wrong costs a
   * screen you cannot get back from. This one decides what to OFFER, and a
   * holiday board with one song in it is a fine place to put a second.
   */
  it('offers a mostly-photo board that already holds a track', () => {
    const rows = [{ tags: '["Egypt 2022"]' }];
    expect(musicPlaylists(rows).map((p) => p.name)).toEqual(['Egypt 2022']);
  });
});

// ── and what the sheet does with it ────────────────────────────────────

describe('the share sheet, filing audio', () => {
  it('does NOT read the audio library unless the Music Vault is chosen', async () => {
    route();
    await show('cancel');
    await waitFor(() => expect(mockApiGet).toHaveBeenCalled());
    // ~300 media rows is not a thing to fetch for the shares that are not
    // audio, which is nearly all of them.
    expect(audioCalls()).toHaveLength(0);
  });

  it('reads it once the Music Vault is chosen, and offers the playlists', async () => {
    route();
    const view = await show('audio');
    await waitFor(() => expect(audioCalls().length).toBe(1));

    await waitFor(() => view.getByText('Coca Cola'));
    expect(view.getByText('Deep Work')).toBeTruthy();
    // …and the boards that are not playlists are gone.
    expect(view.queryByText('Egypt 2022')).toBeNull();
    expect(view.queryByText('Reading')).toBeNull();
  });

  it('says so in the heading and the field', async () => {
    route();
    const view = await show('audio');
    await waitFor(() => view.getByText('Add to a playlist'));
    expect(view.getByLabelText('Search playlists, or name a new one')).toBeTruthy();
  });

  /**
   * A pond with no playlists yet, or a library that could not be read, must
   * not leave the sheet empty — "Audio" is a board too, so the share still
   * has somewhere to go.
   */
  it('falls back to every board when there are no playlists to offer', async () => {
    route({ audio: [] });
    const view = await show('audio');
    await waitFor(() => expect(audioCalls().length).toBe(1));
    await waitFor(() => view.getByText('Egypt 2022'));
    expect(view.getByText('Reading')).toBeTruthy();
  });

  it('survives the library read failing, on the same fallback', async () => {
    mockApiGet.mockImplementation(async (path) => {
      const p = String(path);
      if (p.startsWith('/boards')) return { boards: BOARDS };
      if (p.includes('kind=audio')) throw new Error('offline');
      return {};
    });
    mockApiPost.mockResolvedValue({ preview: null });
    const view = await show('audio');
    await waitFor(() => view.getByText('Egypt 2022'));
  });

  /**
   * A new playlist has to be an ALBUM. The vault's registry is what the
   * music tab reads back, so one made as a 'tag' would hold the song and
   * appear in no playlist list — the photo-board bug with the screens
   * swapped (see newBoardKind).
   */
  it('creates a new playlist as an album, not a tag', async () => {
    route();
    const view = await show('audio');
    await waitFor(() => view.getByText('Coca Cola'));

    const field = view.getByLabelText('Search playlists, or name a new one');
    await act(async () => { fireEvent.changeText(field, 'Christmas 2026'); });
    const create = await waitFor(() => view.getByTestId('share-create-board'));
    await act(async () => { fireEvent.press(create); });

    expect(mockShareUpload.enqueueShare).toHaveBeenCalledTimes(1);
    const sent = mockShareUpload.enqueueShare.mock.calls[0][0];
    expect(sent.board).toMatchObject({ kind: 'album', name: 'Christmas 2026', create: true });
    // The action still rides with the destination.
    expect(sent.outputKind).toBe('audio');
  });

  it('files onto the playlist that was tapped, as audio', async () => {
    route();
    const view = await show('audio');
    await waitFor(() => view.getByText('Deep Work'));
    await act(async () => { fireEvent.press(view.getByText('Deep Work')); });

    const sent = mockShareUpload.enqueueShare.mock.calls[0][0];
    expect(sent.board.name).toBe('Deep Work');
    expect(sent.outputKind).toBe('audio');
  });
});
