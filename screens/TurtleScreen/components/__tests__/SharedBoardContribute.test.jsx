/**
 * SharedBoardPage — contributing to a board from THE PHONE'S OWN PHOTOS.
 *
 * Mark, 2026-12-27: "on sharing to shared board from turtle app, allow to
 * share from phone photos too." The vault was the only source, which is the
 * wrong library for the photo you just took. These pin the extra two steps a
 * phone photo goes through — upload, THEN contribute — and, mostly, what the
 * page says when only the first of them worked.
 *
 * A FILE OF ITS OWN, not a describe in SharedBoardPage.test.jsx. That one is
 * past the number of mounts this harness will do in one worker: adding these
 * to it did not fail them, it stopped every mount after the first from
 * rendering anything at all, in both files' tests alike. Timeouts here are
 * generous for the same reason — a mount of this page costs the better part
 * of a second, and a merely-slow test fails looking exactly like a broken one.
 */
// The page can play a shared video; the native player has no place in a test of adding photos.
jest.mock('expo-video', () => ({ useVideoPlayer: () => ({ play() {}, pause() {} }), VideoView: 'VideoView' }));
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
// The other source, mocked down to a mark: here it only has to be REACHABLE.
jest.mock('../AddToBoardPage', () => {
  const React = require('react');
  const { View } = require('react-native');
  return { __esModule: true, default: () => React.createElement(View, { testID: 'turtle-picker' }), BoardPills: () => null };
});
jest.mock('../CanvasBoardView', () => () => null);
jest.mock('../../../../components/MediaLightbox', () => () => null);
jest.mock('../FilesVault/documentOpen', () => ({ shareDocument: jest.fn() }));
jest.mock('../../../../context/DownloadsContext', () => ({ useSharedBoardsVersion: () => 0 }));
// The phone source. Both steps are mocked — the real ones are the system
// picker and a native streaming upload, neither of which exists in jest —
// because what these tests are about is what the page DOES with what they
// hand back. `mock`-prefixed, the one name a jest.mock factory may reach for.
const mockPickPhotos = jest.fn();
const mockUploadPickedAsset = jest.fn();
jest.mock('../../../../services/vaultAttach', () => ({
  pickPhotos: (...a) => mockPickPhotos(...a),
  uploadPickedAsset: (...a) => mockUploadPickedAsset(...a),
  uploadErrorMessage: (e) => `Reason: ${e?.message || 'unknown'}`,
  uploadedName: (uri) => String(uri).split('/').pop(),
}));
// A module-level getter in the real thing too, so there is no provider to
// stand up — but mocking it keeps the whole ServerContext out of this file.
jest.mock('../../../../context/ServerContext', () => ({ getApiAuthToken: () => 'tok' }));
jest.mock('expo-image', () => {
  const React = require('react');
  const { View } = require('react-native');
  return { Image: ({ source }) => React.createElement(View, { testID: 'picture' }) };
});

import React from 'react';
import { Alert } from 'react-native';
import { render, fireEvent, waitFor } from '@testing-library/react-native';
import SharedBoardPage from '../SharedBoardPage';

jest.setTimeout(60000);
const SLOW = { timeout: 15000 };

const theme = {
  colors: {
    background: '#000', surfaceHighlight: '#222',
    textPrimary: '#fff', textSecondary: '#bbb', textTertiary: '#999', textMuted: '#777',
  },
};

const BOARD = {
  kind: 'album', shareId: 'share_1', album: 'Trip', ownerUserId: 'u_bea', ownerName: 'Bea',
  canAdd: true, people: [{ userId: 'u_bea', name: 'Bea' }, { userId: 'u_me', name: 'Mark', me: true }], counts: {}, covers: [],
};

/** What the pond is asked for when these go on the board. */
const onto = (...ids) => ({
  kind: 'album', owner: 'u_bea', board: 'Trip', items: ids.map((id) => ({ type: 'media', id })),
});

const item = (id) => ({
  id, type: 'image', originalName: `${id}.jpg`,
  thumbnailUrl: `/api/media/thumbnails/${id}.jpg`,
  rawUrl: `/api/media/raw/${id}.jpg`,
});

describe('SharedBoardPage, contributing from the phone', () => {
  beforeEach(() => {
    mockPickPhotos.mockReset();
    mockUploadPickedAsset.mockReset();
    jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  });
  afterEach(() => { Alert.alert.mockRestore?.(); });

  const editApi = (items, over = {}) => ({
    get: jest.fn(async () => ({
      items, total: items.length, hasMore: false, canAdd: true, people: BOARD.people,
    })),
    post: jest.fn(async () => ({ added: [{}, {}], skipped: [] })),
    patch: jest.fn(async () => ({ success: true })),
    delete: jest.fn(),
    ...over,
  });

  const TWO_PHOTOS = {
    status: 'picked',
    assets: [
      { uri: 'file:///tmp/4A2B-1.jpg', fileName: 'IMG_0001.jpg', mimeType: 'image/jpeg' },
      { uri: 'file:///tmp/4A2B-2.jpg', fileName: 'IMG_0002.jpg', mimeType: 'image/jpeg' },
    ],
  };

  /** An editable board with both sources available, drawn and loaded. */
  const open = async (api, props = {}) => {
    const view = await render(
      <SharedBoardPage
        visible
        board={BOARD}
        api={api}
        theme={theme}
        getFullUrl={(u) => `https://pond${u}`}
        // The pond's API origin: what the phone source's multipart upload
        // needs, and the only thing that decides whether it is offered.
        getBaseUrl={() => 'https://pond/api'}
        onClose={() => {}}
        {...props}
      />,
    );
    await waitFor(() => expect(view.getByTestId('shared-board-add')).toBeTruthy(), SLOW);
    return view;
  };

  /**
   * Press the ＋ and take one of the two sources the sheet offers, handing
   * back the WHOLE write as one promise.
   *
   * AWAIT IT BARE — never inside `await act(async () => …)`. An async act with
   * an awaited promise in it wedges this harness: the test itself passes and
   * then every later mount in the file renders nothing at all, which reads as
   * a broken component rather than a broken test. waitFor already acts.
   */
  const chooseSource = (view, source) => {
    fireEvent.press(view.getByTestId('shared-board-add'));
    const buttons = Alert.alert.mock.calls.at(-1)[2];
    return buttons.find((b) => b.text === source).onPress();
  };
  const addFromPhone = (view) => chooseSource(view, 'Phone photos');

  test('the + asks which library first, and picks neither on its own', async () => {
    const api = editApi([item('m1')]);
    const view = await open(api);
    fireEvent.press(view.getByTestId('shared-board-add'));

    const [title, body, buttons] = Alert.alert.mock.calls.at(-1);
    expect(title).toBe('Add to “Trip”');
    expect(body).toBeUndefined();
    expect(buttons.map((b) => b.text)).toEqual(['From Turtle', 'Phone photos', 'Cancel']);
    // Asking is not choosing: neither library has been opened yet.
    expect(view.queryByTestId('turtle-picker')).toBeNull();
    expect(mockPickPhotos).not.toHaveBeenCalled();

    // …and "From Turtle" opens the picker over my own things.
    await buttons[0].onPress();
    await waitFor(() => expect(view.getByTestId('turtle-picker')).toBeTruthy(), SLOW);
  });

  test('phone photos upload ONE AT A TIME, then go into the board by id', async () => {
    const api = editApi([item('m1')]);
    mockPickPhotos.mockResolvedValue(TWO_PHOTOS);
    // The first upload is held open, so "sequential" is pinned rather than
    // asserted from a call count that two parallel uploads would also satisfy.
    let release;
    mockUploadPickedAsset
      .mockImplementationOnce(() => new Promise((r) => { release = () => r({ id: 'up1' }); }))
      .mockResolvedValueOnce({ id: 'up2' });

    const view = await open(api);
    const reads = api.get.mock.calls.length;
    const write = chooseSource(view, 'Phone photos');

    await waitFor(() => expect(mockUploadPickedAsset).toHaveBeenCalledTimes(1), SLOW);
    // The second has NOT started: one photo's worth of uplink at a time.
    expect(mockUploadPickedAsset).toHaveBeenCalledTimes(1);
    // A minutes-long wait says how far along it is, not just that it is busy.
    expect(view.getByText('Adding 1 of 2…')).toBeTruthy();
    // The pond's own upload endpoint, with the session's token — this one
    // streams a file natively and so cannot go through `api`.
    expect(mockUploadPickedAsset.mock.calls[0][0]).toMatchObject({
      uploadUrl: 'https://pond/api/media/upload',
      token: 'tok',
      asset: TWO_PHOTOS.assets[0],
    });
    // Nothing is in the board until the bytes are on the pond.
    expect(api.post).not.toHaveBeenCalled();

    release();
    await write;
    // Both, in the one add the other source uses.
    expect(api.post).toHaveBeenCalledWith('/shared-boards/items', onto('up1', 'up2'));
    expect(api.get.mock.calls.length).toBeGreaterThan(reads);
    // The vault names a file after the URI's basename, so the name the person
    // actually chose is put back — best effort, and only where it differs.
    expect(api.patch).toHaveBeenCalledWith('/media/up1', { originalName: 'IMG_0001.jpg' });
    // The header goes back to saying who is on it.
    await waitFor(() => expect(view.getByText('You and Bea')).toBeTruthy(), SLOW);
    expect(view.queryByText('Adding 2 of 2…')).toBeNull();
  });

  test('one photo failing does not lose the other, and the shortfall is said', async () => {
    const api = editApi([item('m1')]);
    mockPickPhotos.mockResolvedValue(TWO_PHOTOS);
    mockUploadPickedAsset
      .mockRejectedValueOnce(new Error('HTTP 413: too big'))
      .mockResolvedValueOnce({ id: 'up2' });

    const view = await open(api);
    await addFromPhone(view);

    expect(api.post).toHaveBeenCalledWith('/shared-boards/items', onto('up2'));
    const [title, body] = Alert.alert.mock.calls.at(-1);
    expect(title).toBe('Some photos did not make it');
    expect(body).toContain('1 of 2');
  });

  test('nothing uploading means nothing is contributed, and it says why', async () => {
    const api = editApi([item('m1')]);
    mockPickPhotos.mockResolvedValue(TWO_PHOTOS);
    mockUploadPickedAsset.mockRejectedValue(new Error('stalled'));

    const view = await open(api);
    await addFromPhone(view);

    // An empty id list is a 400 from the pond, not a contribution.
    expect(api.post).not.toHaveBeenCalled();
    const [title, body] = Alert.alert.mock.calls.at(-1);
    expect(title).toBe('Could not upload those photos');
    expect(body).toBe('Reason: stalled');
  });

  test('a board that refuses an UPLOADED photo says where it did get to', async () => {
    // The one wording that matters most: the photo is in my vault from the
    // moment it lands, so "could not add" alone reads as having lost it.
    const api = editApi([item('m1')], {
      post: jest.fn(async () => { throw new Error('VIEW_ONLY'); }),
    });
    mockPickPhotos.mockResolvedValue({ status: 'picked', assets: [TWO_PHOTOS.assets[0]] });
    mockUploadPickedAsset.mockResolvedValue({ id: 'up1' });

    const view = await open(api);
    await addFromPhone(view);

    expect(api.post).toHaveBeenCalled();
    const [title, body] = Alert.alert.mock.calls.at(-1);
    expect(title).toBe('Not added to this board');
    expect(body).toContain('only look at this board now');
    expect(body).toContain('in your own library');
  });

  test('a cancelled pick is not an error and uploads nothing', async () => {
    const api = editApi([item('m1')]);
    mockPickPhotos.mockResolvedValue({ status: 'canceled', assets: [] });

    const view = await open(api);
    const alerts = Alert.alert.mock.calls.length;
    await addFromPhone(view);

    expect(mockUploadPickedAsset).not.toHaveBeenCalled();
    expect(api.post).not.toHaveBeenCalled();
    // The source sheet, and nothing after it: backing out of the system
    // picker is an answer, not a failure to report.
    expect(Alert.alert.mock.calls.length).toBe(alerts + 1);
  });

  test('a picker that will not open says so instead of failing silently', async () => {
    const api = editApi([item('m1')]);
    mockPickPhotos.mockRejectedValue(new Error('No permission'));

    const view = await open(api);
    await addFromPhone(view);

    expect(Alert.alert.mock.calls.at(-1)[0]).toBe('Could not open your photos');
    expect(api.post).not.toHaveBeenCalled();
  });
});
