/**
 * SharedBoardPage — a board you are on with other people, opened.
 *
 * Two shapes of row reach it. One with a `kind` is a board whoever the pond
 * says may add can add to. One without came from a pond that has not learned that yet, and opens
 * the older way: by its SHARE ID and nothing else, to look at. The first half
 * pins the older request as much as the UI.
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

// A picture the tests can find: expo-image's native view has no public query.
jest.mock('expo-image', () => {
  const React = require('react');
  const { View } = require('react-native');
  return { Image: ({ source }) => React.createElement(View, { testID: 'picture', uri: source?.uri }) };
});

// Native players, gestures and the live socket: none of them is under test.
jest.mock('../../../../components/MediaLightbox', () => {
  const React = require('react');
  const { View } = require('react-native');
  return ({ visible, uri, headers }) => (visible ? React.createElement(View, { testID: 'player', uri, headers }) : null);
});
jest.mock('../CanvasBoardView', () => {
  const React = require('react');
  const { View } = require('react-native');
  return ({ board }) => React.createElement(View, { testID: 'canvas', board });
});
jest.mock('../FilesVault/documentOpen', () => ({ shareDocument: jest.fn(async () => {}) }));
let mockVersion = 0;
jest.mock('../../../../context/DownloadsContext', () => ({ useSharedBoardsVersion: () => mockVersion }));
jest.mock('../../../../context/ServerContext', () => ({ getApiAuthToken: () => 'tok' }));
jest.mock('../../../../context/ChromeContext', () => ({ useHideDock: () => {} }));

// The phone's own photos: SharedBoardContribute.test.jsx owns that half.
jest.mock('../../../../services/vaultAttach', () => ({
  pickPhotos: jest.fn(), uploadPickedAsset: jest.fn(), uploadErrorMessage: (e) => String(e?.message || ''), uploadedName: (u) => String(u),
}));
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

import React from 'react';
import { Alert } from 'react-native';
import { render, fireEvent, waitFor } from '@testing-library/react-native';
import SharedBoardPage from '../SharedBoardPage';

// A mount of this page costs the best part of a second in this harness.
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
    expect(onLeft).toHaveBeenCalledWith(expect.objectContaining({ shareId: 'share_1' }));
    expect(onClose).toHaveBeenCalled();
    spy.mockRestore();
  });

  test('a track is marked rather than shown as a dead still', async () => {
    const view = await draw(okApi([item('m2', { type: 'audio' })]));
    await waitFor(() => expect(view.getByTestId('shared-item-m2')).toBeTruthy());
    await fireEvent.press(view.getByTestId('shared-item-m2'));
    await waitFor(() => expect(view.getByText('m2.jpg')).toBeTruthy());
  });

  /**
   * Mark, 2026-12-27: "the .mov videos and the one in particular was in the
   * harry potter shared board that closes the board on play of video". The
   * whole page was one "tap to close" area with no player behind its Play key.
   */
  test('a video plays from its own file, a touch on it does not close it, and only one player is held', async () => {
    mockPlayer.play.mockClear();
    mockVideoSources.length = 0;
    const view = await draw(okApi([
      item('v1', { type: 'video', rawUrl: '/api/media/raw/v1.mov' }),
      item('v2', { type: 'video', rawUrl: '/api/media/raw/v2.mov' }),
    ]));
    await waitFor(() => expect(view.getByTestId('shared-item-v1')).toBeTruthy());
    await fireEvent.press(view.getByTestId('shared-item-v1'));
    const video = await view.findByTestId('shared-video-v1');
    expect(video.props.nativeControls).toBe(true);
    expect(mockVideoSources.at(-1)).toEqual({ uri: 'https://pond/api/media/raw/v1.mov', headers: { Authorization: 'Bearer tok' } });
    expect(mockPlayer.play).toHaveBeenCalled();
    expect(view.queryByTestId('shared-video-v2')).toBeNull();

    await fireEvent.press(view.getByTestId('shared-video-page-v1'));
    expect(view.getByText('1 of 2')).toBeTruthy();
    await fireEvent.press(view.getByLabelText('Close video'));
    await waitFor(() => expect(view.queryByText('1 of 2')).toBeNull());
  });

  test('a photo still closes on a tap', async () => {
    const view = await draw(okApi([item('m1'), item('m2')]));
    await waitFor(() => expect(view.getByTestId('shared-item-m1')).toBeTruthy());
    await fireEvent.press(view.getByTestId('shared-item-m1'));
    await waitFor(() => expect(view.getByText('1 of 2')).toBeTruthy());
    await fireEvent.press(view.getByTestId('shared-photo-page-m1'));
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

describe('a board I may add to', () => {
  const me = { userId: 'u_me', name: 'Mark', me: true };
  const bea = { userId: 'u_bea', name: 'Bea', me: false };
  const SHARED = {
    kind: 'album', album: 'Trip / 2026', ownerUserId: 'u_bea', ownerName: 'Bea', mine: false, canAdd: true,
    shareId: 'share_1', people: [bea, me], counts: { media: 2, note: 1, canvas: 1 }, covers: [],
  };
  const theirs = item('v1', { type: 'video', originalName: 'Beach.mov', entryId: 'e_v1', addedBy: bea, mine: false, canRemove: false });
  const mine = item('p1', { entryId: 'e_p1', addedBy: me, mine: true, canRemove: true });
  const note = { id: 'n1', content: 'Packing list', mediaIds: [], entryId: 'e_n1', addedBy: bea, mine: false, canRemove: false };
  const canvas = { id: 'c1', name: 'Route', itemCount: 3, mediaIds: [], entryId: 'e_c1', addedBy: bea, mine: false, canRemove: false };

  const pond = (over = {}) => {
    const on = { media: [theirs, mine], note: [note], canvas: [canvas] };
    return {
      get: jest.fn(async (path) => {
        if (path.startsWith('/shared-boards/items')) {
          const items = on[/type=(\w+)/.exec(path)[1]];
          return { canAdd: true, people: [bea, me], items, total: items.length, hasMore: false };
        }
        if (path.startsWith('/media/gallery')) return { items: [item('mine9', { type: 'video', originalName: 'Surf.mov' })] };
        if (path === '/canvases/c1') return { canvas: { id: 'c1', name: 'Route', items: [] } };
        return {};
      }),
      post: jest.fn(async () => ({ added: [{}], skipped: [] })),
      delete: jest.fn(async () => ({ success: true, removed: true })),
      ...over,
    };
  };
  const open = async (api, props) => {
    const view = await draw(api, { board: SHARED, ...props });
    await waitFor(() => expect(view.getByTestId('shared-item-p1')).toBeTruthy());
    return view;
  };

  test('is asked for by its kind, its owner and its name, and says who is on it', async () => {
    const api = pond();
    const view = await open(api);
    expect(api.get.mock.calls[0][0])
      .toBe('/shared-boards/items?kind=album&owner=u_bea&board=Trip%20%2F%202026&type=media&page=1&limit=200');
    expect(view.getByText('You and Bea')).toBeTruthy();
    expect(view.getByLabelText('Beach.mov, added by bea')).toBeTruthy();
  });

  test('offers no way to add once the pond says I may only look', async () => {
    // The card said yes a moment ago; the answer about the board itself wins.
    const view = await draw(pond({ get: jest.fn(async () => ({ canAdd: false, people: [bea, me], items: [], total: 0, hasMore: false })) }), { board: SHARED });
    await waitFor(() => expect(view.getByText(/Its owner can let you add to it/)).toBeTruthy());
    expect(view.queryByTestId('shared-board-add')).toBeNull();
    // Its notes and canvases are still there to look at.
    expect(view.getByTestId('board-pill-note')).toBeTruthy();
  });

  test('offers to take off only what the pond says I may, and does it at once', async () => {
    const api = pond();
    const view = await open(api);
    await fireEvent.press(view.getByTestId('shared-item-v1'));
    await view.findByText('Added by Bea');
    expect(view.queryByTestId('shared-item-remove')).toBeNull();
    await fireEvent.press(view.getByLabelText('Close video'));

    await fireEvent.press(view.getByTestId('shared-item-p1'));
    await fireEvent.press(await view.findByTestId('shared-item-remove'));
    expect(api.delete).toHaveBeenCalledWith('/shared-boards/items/e_p1');
    await waitFor(() => expect(view.queryByTestId('shared-item-p1')).toBeNull());
  });

  test('puts it back, and says so, when the pond refuses', async () => {
    const said = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    const view = await open(pond({ delete: jest.fn(async () => { throw new Error('API Error 500'); }) }));
    await fireEvent.press(view.getByTestId('shared-item-p1'));
    await fireEvent.press(await view.findByTestId('shared-item-remove'));
    await waitFor(() => expect(said).toHaveBeenCalled());
    await waitFor(() => expect(view.getByTestId('shared-item-p1')).toBeTruthy());
    said.mockRestore();
  });

  test('its notes and its canvases open', async () => {
    const view = await open(pond());
    await fireEvent.press(view.getByTestId('board-pill-note'));
    await fireEvent.press(await view.findByTestId('shared-item-n1'));
    await waitFor(() => expect(view.getAllByText('Packing list').length).toBeGreaterThan(1));

    await fireEvent.press(view.getByTestId('board-pill-canvas'));
    await fireEvent.press(await view.findByTestId('shared-item-c1'));
    expect((await view.findByTestId('canvas')).props.board.name).toBe('Route');
  });

  test('adds a video of mine to it', async () => {
    const api = pond();
    const view = await open(api);
    await fireEvent.press(view.getByTestId('shared-board-add'));
    await fireEvent.press(await view.findByTestId('pick-mine9'));
    await fireEvent.press(view.getByTestId('add-to-board-confirm'));
    expect(api.post).toHaveBeenCalledWith('/shared-boards/items', {
      kind: 'album', owner: 'u_bea', board: 'Trip / 2026', items: [{ type: 'media', id: 'mine9' }],
    });
    await waitFor(() => expect(view.queryByTestId('add-to-board')).toBeNull());
  });

  test('keeps the picker open to say what did not go on', async () => {
    const view = await open(pond({ post: jest.fn(async () => ({ added: [], skipped: [{ why: 'already-there' }] })) }));
    await fireEvent.press(view.getByTestId('shared-board-add'));
    await fireEvent.press(await view.findByTestId('pick-mine9'));
    await fireEvent.press(view.getByTestId('add-to-board-confirm'));
    await waitFor(() => expect(view.getByText('1 was already on the board.')).toBeTruthy());
  });

  test('reads again, without a spinner, when somebody else changes it', async () => {
    const api = pond();
    const view = await open(api);
    const before = api.get.mock.calls.length;
    mockVersion += 1;
    await view.rerender(
      <SharedBoardPage visible board={SHARED} api={api} theme={theme} getFullUrl={(u) => `https://pond${u}`} onClose={() => {}} />,
    );
    await waitFor(() => expect(api.get.mock.calls.length).toBeGreaterThan(before));
    expect(view.getByTestId('shared-item-p1')).toBeTruthy();
  });

  test('a board of mine has nobody to leave, and says who is on it instead', async () => {
    const onManagePeople = jest.fn();
    const view = await open(pond(), { board: { ...SHARED, mine: true, shareId: null }, onManagePeople });
    expect(view.queryByTestId('shared-board-leave')).toBeNull();
    await fireEvent.press(view.getByTestId('shared-board-people'));
    expect(onManagePeople).toHaveBeenCalledWith('Trip / 2026');
  });
});
