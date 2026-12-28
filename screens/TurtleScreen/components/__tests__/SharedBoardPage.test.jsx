/**
 * SharedBoardPage — a board somebody else gave you, opened.
 *
 * The load-bearing claim: the page asks for a SHARE ID and nothing else. The
 * server pins the query to the owner recorded on that row, so a request that
 * also carried an album name or a user id would be offering the client a say in
 * whose media comes back. These tests pin the request shape as much as the UI.
 */
jest.mock('@react-native-async-storage/async-storage', () => ({
  getItem: jest.fn(() => Promise.resolve(null)),
  setItem: jest.fn(() => Promise.resolve()),
  removeItem: jest.fn(() => Promise.resolve()),
}));
jest.mock('../../../../utils/haptics', () => ({
  impactHaptic: jest.fn(), notifyHaptic: jest.fn(), tapHaptic: jest.fn(),
}));
// The slide-in is not what these tests are about — render the contents.
jest.mock('../EdgeSwipePage', () => {
  const React = require('react');
  const { View } = require('react-native');
  return ({ visible, children }) => (visible ? React.createElement(View, null, children) : null);
});

// The contributor's source. Mocked down to one button that hands back a
// fixed pick: the real one reads the safe area and fetches a vault, and what
// these tests are about is what the page DOES with a pick.
// `mock`-prefixed, which is the one name a jest.mock factory may reach for.
let mockPick = [{ id: 'mine1' }, { id: 'mine2' }];
jest.mock('../VaultImagePicker', () => {
  const React = require('react');
  const { Pressable, Text } = require('react-native');
  return ({ visible, onPick }) => (visible ? React.createElement(
    Pressable,
    { testID: 'vault-picker-pick', onPress: () => onPick(mockPick) },
    React.createElement(Text, null, 'pick'),
  ) : null);
});

// The page's OTHER source is the phone, whose two steps are the system picker
// and a native streaming upload. Stubbed out rather than driven — what this
// file is about is the vault half; SharedBoardContribute.test.jsx owns the
// phone half, and stubbing keeps expo-image-picker and expo-file-system out.
jest.mock('../../../../services/vaultAttach', () => ({
  pickPhotos: jest.fn(async () => ({ status: 'canceled', assets: [] })),
  uploadPickedAsset: jest.fn(),
  uploadErrorMessage: (e) => String(e?.message || ''),
  uploadedName: (uri) => String(uri).split('/').pop(),
}));
// A module-level getter in the real thing too, so there is no provider to
// stand up — but mocking it keeps the whole ServerContext out of this file.
jest.mock('../../../../context/ServerContext', () => ({ getApiAuthToken: () => 'tok' }));

// The video player. The real one is a native decoder; what these tests are
// about is that there IS one, pointed at the clip, and that it is told to play.
const mockPlayer = { play: jest.fn(), pause: jest.fn(), addListener: jest.fn(() => ({ remove: jest.fn() })), muted: true };
const mockVideoSources = [];
jest.mock('expo-video', () => {
  const React = require('react');
  const { View } = require('react-native');
  return {
    useVideoPlayer: (source, setup) => { mockVideoSources.push(source); if (setup) setup(mockPlayer); return mockPlayer; },
    VideoView: ({ testID, nativeControls }) => React.createElement(View, { testID, nativeControls }),
  };
});

// A picture the tests can find: expo-image's native view has no public query.
jest.mock('expo-image', () => {
  const React = require('react');
  const { View } = require('react-native');
  return { Image: ({ source }) => React.createElement(View, { testID: 'picture', uri: source?.uri }) };
});

import React from 'react';
import { Alert } from 'react-native';
import { act, render, fireEvent, waitFor } from '@testing-library/react-native';
import SharedBoardPage from '../SharedBoardPage';

// A mount of this page costs the best part of a second in this harness, and
// there are twenty of them here. Jest's 5s default fails a merely-slow test
// looking exactly like one that rendered nothing.
jest.setTimeout(60000);

const theme = {
  colors: {
    background: '#000', surfaceHighlight: '#222',
    textPrimary: '#fff', textSecondary: '#bbb', textTertiary: '#999', textMuted: '#777',
  },
};

const BOARD = {
  shareId: 'share_1',
  album: 'Trip',
  ownerUserId: 'u_bea',
  ownerName: 'Bea',
  permission: 'view',
  count: 2,
  covers: [],
};

const item = (id, over = {}) => ({
  id, type: 'image', originalName: `${id}.jpg`,
  thumbnailUrl: `/api/media/thumbnails/${id}.jpg`,
  rawUrl: `/api/media/raw/${id}.jpg`,
  ...over,
});

const draw = async (api, props = {}) => render(
  <SharedBoardPage
    visible
    board={BOARD}
    api={api}
    theme={theme}
    getFullUrl={(u) => `https://pond${u}`}
    onClose={() => {}}
    {...props}
  />,
);

const okApi = (items, over = {}) => ({
  get: jest.fn(async () => ({ success: true, album: 'Trip', items, total: items.length, hasMore: false })),
  delete: jest.fn(async () => ({ success: true, removed: true })),
  ...over,
});

describe('SharedBoardPage', () => {
  test('reads the board by SHARE ID alone', async () => {
    const api = okApi([item('m1')]);
    await draw(api);
    await waitFor(() => expect(api.get).toHaveBeenCalled());
    const path = api.get.mock.calls[0][0];
    expect(path).toMatch(/^\/shared-albums\/share_1\/items\?/);
    // Nothing in the request names the album or its owner — the server decides
    // both from the row, and a client-supplied one could only widen it.
    expect(path).not.toMatch(/album=|user|owner/i);
  });

  test('names the board and who it came from', async () => {
    const api = okApi([item('m1'), item('m2')]);
    const view = await draw(api);
    await waitFor(() => expect(view.getByText('Trip')).toBeTruthy());
    expect(view.getByText('From Bea · 2 items')).toBeTruthy();
  });

  test('draws a cell per item, and opens one', async () => {
    const api = okApi([item('m1'), item('m2')]);
    const view = await draw(api);
    await waitFor(() => expect(view.getByTestId('shared-item-m1')).toBeTruthy());
    expect(view.getByTestId('shared-item-m2')).toBeTruthy();

    fireEvent.press(view.getByTestId('shared-item-m1'));
    await waitFor(() => expect(view.getByText('1 of 2')).toBeTruthy());
  });

  test('a revoked board says so rather than showing an error code', async () => {
    const api = okApi([], { get: jest.fn(async () => { throw new Error('not found'); }) });
    const view = await draw(api);
    await waitFor(() => expect(view.getByText('This board is no longer shared with you.')).toBeTruthy());
  });

  test('an empty board is a sentence, not a blank page', async () => {
    const api = okApi([]);
    const view = await draw(api);
    await waitFor(() => expect(view.getByText('Bea hasn’t put anything in this board yet.')).toBeTruthy());
  });

  test('leaving confirms, deletes the share, and tells the caller', async () => {
    const spy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    const onLeft = jest.fn();
    const onClose = jest.fn();
    const api = okApi([item('m1')]);
    const view = await draw(api, { onLeft, onClose });
    await waitFor(() => expect(view.getByTestId('shared-board-leave')).toBeTruthy());

    fireEvent.press(view.getByTestId('shared-board-leave'));
    expect(api.delete).not.toHaveBeenCalled();

    const leave = spy.mock.calls[0][2].find((b) => b.style === 'destructive');
    await leave.onPress();
    // The recipient's half of DELETE /api/album-access/:id — same endpoint the
    // owner revokes with, same id.
    expect(api.delete).toHaveBeenCalledWith('/album-access/share_1');
    expect(onLeft).toHaveBeenCalledWith('share_1');
    expect(onClose).toHaveBeenCalled();
    spy.mockRestore();
  });

  test('a track is marked rather than shown as a dead still', async () => {
    const api = okApi([item('m2', { type: 'audio' })]);
    const view = await draw(api);
    await waitFor(() => expect(view.getByTestId('shared-item-m2')).toBeTruthy());
    fireEvent.press(view.getByTestId('shared-item-m2'));
    await waitFor(() => expect(view.getByText('m2.jpg')).toBeTruthy());
  });

  /**
   * Mark, 2026-12-27: "the .mov videos and the one in particular was in the
   * harry potter shared board that closes the board on play of video".
   *
   * The lightbox drew a large Play glyph for a video and had no player behind
   * it: the whole page was one "tap to close" area, so pressing Play put the
   * person back on the grid. A video in a board you were given could not be
   * watched at all.
   */
  test('a video in a board you were given plays, from its own file', async () => {
    mockPlayer.play.mockClear();
    mockVideoSources.length = 0;
    const api = okApi([item('v1', { type: 'video', originalName: 'IMG_5814.mov', rawUrl: '/api/media/raw/v1.mov' }), item('m2')]);
    const view = await draw(api);
    await waitFor(() => expect(view.getByTestId('shared-item-v1')).toBeTruthy());
    fireEvent.press(view.getByTestId('shared-item-v1'));
    const video = await waitFor(() => view.getByTestId('shared-video-v1'));
    expect(video.props.nativeControls).toBe(true);
    expect(mockVideoSources.at(-1)).toEqual({ uri: 'https://pond/api/media/raw/v1.mov', headers: { Authorization: 'Bearer tok' } });
    expect(mockPlayer.play).toHaveBeenCalled();
  });

  test('a touch on the video is the player\'s, and does not close it', async () => {
    const api = okApi([item('v1', { type: 'video', rawUrl: '/api/media/raw/v1.mov' }), item('m2')]);
    const view = await draw(api);
    await waitFor(() => expect(view.getByTestId('shared-item-v1')).toBeTruthy());
    fireEvent.press(view.getByTestId('shared-item-v1'));
    await waitFor(() => view.getByTestId('shared-video-v1'));
    fireEvent.press(view.getByTestId('shared-video-page-v1'));
    expect(view.getByText('1 of 2')).toBeTruthy();
    // The way out is the close key.
    fireEvent.press(view.getByLabelText('Close video'));
    await waitFor(() => expect(view.queryByText('1 of 2')).toBeNull());
  });

  test('only the video being looked at holds a player', async () => {
    mockVideoSources.length = 0;
    const api = okApi([
      item('v1', { type: 'video', rawUrl: '/api/media/raw/v1.mov' }),
      item('v2', { type: 'video', rawUrl: '/api/media/raw/v2.mov' }),
    ]);
    const view = await draw(api);
    await waitFor(() => expect(view.getByTestId('shared-item-v1')).toBeTruthy());
    fireEvent.press(view.getByTestId('shared-item-v1'));
    await waitFor(() => view.getByTestId('shared-video-v1'));
    expect(view.queryByTestId('shared-video-v2')).toBeNull();
    expect(new Set(mockVideoSources.map((x) => x.uri))).toEqual(new Set(['https://pond/api/media/raw/v1.mov']));
  });

  test('a photo still closes on a tap', async () => {
    const api = okApi([item('m1'), item('m2')]);
    const view = await draw(api);
    await waitFor(() => expect(view.getByTestId('shared-item-m1')).toBeTruthy());
    fireEvent.press(view.getByTestId('shared-item-m1'));
    await waitFor(() => expect(view.getByText('1 of 2')).toBeTruthy());
    fireEvent.press(view.getByTestId('shared-photo-page-m1'));
    await waitFor(() => expect(view.queryByText('1 of 2')).toBeNull());
  });

  test('a second page is appended without duplicating a shifted row', async () => {
    // The owner adding a photo between two page reads slides the window, so the
    // same id can come back twice — and a duplicate key takes the list down.
    const api = {
      get: jest.fn()
        .mockResolvedValueOnce({ success: true, items: [item('m1'), item('m2')], total: 4, hasMore: true })
        .mockResolvedValueOnce({ success: true, items: [item('m2'), item('m3')], total: 4, hasMore: false }),
      delete: jest.fn(),
    };
    const view = await draw(api);
    await waitFor(() => expect(view.getByTestId('shared-item-m2')).toBeTruthy());

    fireEvent(view.getByTestId('shared-item-m1').parent, 'onEndReached');
    await waitFor(() => expect(api.get).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(view.getByTestId('shared-item-m3')).toBeTruthy());
    // m2 arrived in both pages and must appear once.
    expect(view.getAllByTestId('shared-item-m2')).toHaveLength(1);
  });

  describe('a cell with no thumbnail', () => {
    // What the pond's /shared-albums/:id/items sends for a track with no cover.
    const track = (over = {}) => item('t1', {
      type: 'audio', originalName: 'Song.mp3', rawUrl: '/api/media/raw/t1.mp3',
      compressedUrl: null, thumbnailLgUrl: null, blurhash: null, ...over,
    });
    const pictures = (view) => view.queryAllByTestId('picture').map((n) => n.props.uri);
    const open = async (row) => {
      const view = await draw(okApi([row]));
      await waitFor(() => expect(view.getByTestId(`shared-item-${row.id}`)).toBeTruthy());
      return view;
    };

    test.each([['empty', ''], ['null', null]])(
      'audio with thumbnail = %s draws the music placeholder, not the song',
      async (_, thumbnailUrl) => {
        const view = await open(track({ thumbnailUrl }));
        expect(pictures(view)).toEqual([]);
        expect(view.getByTestId('shared-item-no-cover-t1')).toBeTruthy();
      },
    );

    test('audio with a real cover still shows it', async () => {
      const view = await open(track({ blurhash: 'U57msPx?04900zV]}stiNMX7xnr?,?oLE#WV' }));
      expect(pictures(view)).toEqual(['https://pond/api/media/thumbnails/t1.jpg']);
      expect(view.queryByTestId('shared-item-no-cover-t1')).toBeNull();
    });

    test.each(['image', 'video'])('%s keeps falling back to the raw file', async (type) => {
      const view = await open(item('m1', { type, thumbnailUrl: '' }));
      expect(pictures(view)).toEqual(['https://pond/api/media/raw/m1.jpg']);
      expect(view.queryByTestId('shared-item-no-cover-m1')).toBeNull();
    });
  });
});

/**
 * ── A BOARD YOU WERE GIVEN EDIT ON ─────────────────────────────────────────
 *
 * Mark, 2026-12-27: "if type is edit they can also add to the board from
 * their app." Two writes and no more, and the pins below are mostly about
 * what the page must NOT offer: the ⁺ on a view-only share, a long-press
 * on somebody else's photo, or any write at all against a pond whose server
 * has not learnt the routes yet.
 */
describe('SharedBoardPage, with edit', () => {
  // Restored per test rather than once for the file: a spy left on the
  // prototype outlives the test that made it (and its call count with it).
  beforeEach(() => {
    mockPick = [{ id: 'mine1' }, { id: 'mine2' }];
    jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  });
  afterEach(() => { Alert.alert.mockRestore?.(); });

  const editApi = (items, over = {}) => ({
    get: jest.fn(async () => ({
      success: true, album: 'Trip', items, total: items.length, hasMore: false, canEdit: true,
    })),
    post: jest.fn(async () => ({ success: true, added: 1, skipped: 0, total: items.length + 1 })),
    patch: jest.fn(async () => ({ success: true })),
    delete: jest.fn(async () => ({ success: true, removed: 1 })),
    ...over,
  });

  test('a view-only board offers no way to add', async () => {
    // The card may say edit and the server disagree a moment later — what is
    // drawn follows the ANSWER, not the card that opened the page.
    const api = okApi([item('m1')]);
    const view = await draw(api, { board: { ...BOARD, canEdit: true } });
    await waitFor(() => expect(view.getByTestId('shared-item-m1')).toBeTruthy());
    expect(view.queryByTestId('shared-board-add')).toBeNull();
  });

  test('with no upload host the + goes straight to the vault, asking nothing', async () => {
    // No getBaseUrl means there is nowhere to send a phone photo's bytes, so
    // the source question would have one answer — and a sheet with one answer
    // is a tap somebody has to make for nothing.
    const api = editApi([item('m1')]);
    const view = await draw(api, { board: { ...BOARD, canEdit: true } });
    await waitFor(() => expect(view.getByTestId('shared-board-add')).toBeTruthy());
    // Not mounted while shut: it reads the safe area on every render.
    expect(view.queryByTestId('vault-picker-pick')).toBeNull();
    fireEvent.press(view.getByTestId('shared-board-add'));
    await waitFor(() => expect(view.getByTestId('vault-picker-pick')).toBeTruthy());
  });

  test('adding posts ids to the SHARE and re-reads the board', async () => {
    const api = editApi([item('m1')]);
    const view = await draw(api, { board: { ...BOARD, canEdit: true } });
    await waitFor(() => expect(view.getByTestId('shared-board-add')).toBeTruthy());
    const reads = api.get.mock.calls.length;

    fireEvent.press(view.getByTestId('shared-board-add'));
    await waitFor(() => expect(view.getByTestId('vault-picker-pick')).toBeTruthy());
    await act(async () => { fireEvent.press(view.getByTestId('vault-picker-pick')); });

    // The SHARE id and the ids, and nothing that names the board or its
    // owner — the server decides both from the row.
    expect(api.post).toHaveBeenCalledWith('/shared-albums/share_1/items', { ids: ['mine1', 'mine2'] });
    // …and the board is re-read rather than spliced: a contribution lands
    // wherever its own date puts it, which is usually not the end.
    await waitFor(() => expect(api.get.mock.calls.length).toBeGreaterThan(reads));

    // …AND A PICK THAT ADDS NOTHING SAYS SO. Everything already in the board
    // is skipped rather than failed, so the honest answer to "I added two
    // photos that were both already here" is a sentence, not a silent redraw
    // that looks like the button did nothing. Same mounted page on purpose:
    // this file is already near the point where another mount stops
    // rendering at all.
    api.post.mockResolvedValueOnce({ success: true, added: 0, skipped: 2 });
    fireEvent.press(view.getByTestId('shared-board-add'));
    await waitFor(() => expect(view.getByTestId('vault-picker-pick')).toBeTruthy());
    await act(async () => { fireEvent.press(view.getByTestId('vault-picker-pick')); });
    expect(Alert.alert.mock.calls.at(-1)[0]).toBe('Nothing to add');
  });

  test('a long-press takes out MY contribution, and is not offered on theirs', async () => {
    const api = editApi([item('m1'), item('mine1', { mine: true })]);
    const view = await draw(api, { board: { ...BOARD, canEdit: true } });
    await waitFor(() => expect(view.getByTestId('shared-item-mine1')).toBeTruthy());

    // The owner's photo is not an editor's to remove.
    expect(view.getByTestId('shared-item-m1').props.onLongPress).toBeUndefined();

    fireEvent(view.getByTestId('shared-item-mine1'), 'longPress');
    const [title, body, buttons] = Alert.alert.mock.calls.at(-1);
    expect(title).toContain('Take this out');
    expect(body).toContain('stays in your own vault');
    await act(async () => { await buttons.find((b) => b.text === 'Take out').onPress(); });
    expect(api.delete).toHaveBeenCalledWith('/shared-albums/share_1/items?ids=mine1');
  });
});
