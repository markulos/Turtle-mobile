/**
 * The PINNED shelf at the top of the Files tab.
 *
 * `utils/__tests__/pinnedFiles.test.js` decides what the stored list means.
 * This pins the wiring that file cannot see:
 *
 *   · the shelf is drawn from the stored ids and names ALONE, so a phone's
 *     Files root costs no extra requests to paint — what a pinned row costs
 *     is paid on the tap;
 *   · a long press on a folder row reaches the pin (it used to push the
 *     folder, which is what a tap already did);
 *   · a pinned FILE resolves its row on the tap, because a pin holds a name
 *     and the viewers need a rawUrl;
 *   · a pin whose file is gone is OFFERED up, never dropped behind your back
 *     — the list is shared with the desktop, and a 404 is also what a pond
 *     that has just gone away answers.
 */
import React from 'react';
import { Alert } from 'react-native';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';

jest.mock('react-native-vector-icons/MaterialCommunityIcons', () => 'Icon');
jest.mock('expo-image', () => ({ Image: 'ExpoImage' }));
jest.mock('expo-blur', () => ({ BlurView: 'BlurView' }));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('../../../../../utils/haptics', () => ({ tapHaptic: jest.fn(), impactHaptic: jest.fn(), notifyHaptic: jest.fn() }));
jest.mock('@react-native-async-storage/async-storage', () => ({
  getItem: jest.fn(() => Promise.resolve(null)),
  setItem: jest.fn(() => Promise.resolve()),
}));
// "mock"-prefixed so babel-plugin-jest-hoist lets the factory close over it —
// the same convention every other suite in here uses.
const mockApi = { get: jest.fn(), post: jest.fn(), patch: jest.fn(), delete: jest.fn() };
jest.mock('../../../../../context/ServerContext', () => ({ useServer: () => ({ api: mockApi }), getApiAuthToken: () => 't' }));
jest.mock('../../../../../services/offlineQueue', () => ({ sendOrQueue: jest.fn(() => Promise.resolve({ queued: false, result: { success: true } })) }));
jest.mock('../documentOpen', () => ({ openDocument: jest.fn(() => Promise.resolve({ uri: 'x', cached: true })) }));
jest.mock('../../EdgeSwipePage', () => ({ visible, children }) => (visible ? children : null));

import FilesVault from '../FilesVault';
import { openDocument } from '../documentOpen';
import { SETTINGS_KEY, toggleFilePin, toggleFolderPin, isFilePinned, __resetPinnedFiles } from '../../../../../utils/pinnedFiles';

const theme = { mode: 'dark', colors: { background: '#000', surface: '#0a0a0a', surfaceElevated: '#111', textPrimary: '#fff', textSecondary: '#aaa', textMuted: '#666', textTertiary: '#888', primary: '#fff', border: '#222', accentError: '#f55', accentInk: '#8cf' } };

const ROOT = {
  success: true,
  folder: null,
  path: [],
  folders: [{ id: 'fld_aaaaaaaaaaaa', name: 'Scans', itemCount: 3, folderCount: 1, covers: [] }],
  items: [],
  unfiled: { count: 2 },
  pagination: { total: 0, limit: 200, offset: 0, hasMore: false },
};
/** A folder nothing at the root level knows about — the case a pin exists for. */
const DEEP = {
  success: true,
  folder: { id: 'fld_cccccccccccc', name: '2025' },
  path: [{ id: 'fld_bbbbbbbbbbbb', name: 'Taxes' }, { id: 'fld_cccccccccccc', name: '2025' }],
  folders: [],
  items: [],
  pagination: { total: 0, limit: 200, offset: 0, hasMore: false },
};
// A document with no in-app renderer, so the open path ends somewhere this
// suite can see: the system opener. A PDF would route to PdfViewer instead,
// which is FolderPage.test.jsx's ground.
const ARCHIVE = {
  id: '99', type: 'document', mimeType: 'application/zip',
  originalName: 'returns.zip', filename: 'returns.zip', size: 2048, uploadDate: 1,
  rawUrl: '/api/media/raw/99.zip', thumbnailUrl: null,
};
/** A pinned PHOTO, which opens in the gallery rather than as a document. */
const PHOTO = {
  id: '42', type: 'image', mimeType: 'image/jpeg',
  originalName: 'boat.jpg', filename: 'boat.jpg', size: 900, uploadDate: 1,
  rawUrl: '/api/media/raw/42.jpg', thumbnailUrl: '/api/media/thumbnails/42.webp',
};

/** The pond, with `/me` and `/media/:id/meta` answered as the real one does. */
const pond = ({ metaFails = false } = {}) => (p) => {
  if (p === '/me') return Promise.resolve({ user: { settings: {} } });
  if (/^\/media\/.+\/meta$/.test(p)) {
    if (metaFails) return Promise.reject(new Error('404 Not found'));
    return Promise.resolve({ success: true, mine: true, media: p.includes('/42/') ? PHOTO : ARCHIVE });
  }
  if (p.includes('parent=root')) return Promise.resolve(ROOT);
  if (p.includes('fld_cccccccccccc')) return Promise.resolve(DEEP);
  return Promise.resolve({ ...ROOT, folder: { id: 'x', name: 'x' }, folders: [] });
};

const mount = (over = {}) => render(
  <FilesVault
    theme={theme}
    getFullUrl={(x) => `http://pond${x}`}
    base="http://pond"
    onOpenMedia={jest.fn()}
    onBulkTag={jest.fn()}
    onUploadHere={jest.fn()}
    stack={[]}
    onStackChange={jest.fn()}
    {...over}
  />,
);

beforeEach(() => {
  jest.clearAllMocks();
  __resetPinnedFiles();
  mockApi.get.mockImplementation(pond());
  jest.spyOn(Alert, 'alert').mockImplementation(() => {});
});

afterEach(() => { Alert.alert.mockRestore(); });

describe('the pinned shelf', () => {
  it('is absent entirely until something is pinned', async () => {
    const { getByText, queryByText } = await mount();
    await waitFor(() => getByText('Scans'));
    expect(queryByText(/PINNED/)).toBeNull();
  });

  /**
   * Drawn from the pin alone — no request of its own. "2025" is in no listing
   * this page fetched, which is the whole reason a pin exists, and it is on
   * screen anyway.
   */
  it('draws a folder nothing at this level knows about, with no extra request', async () => {
    await toggleFolderPin({ id: 'fld_cccccccccccc', name: '2025' }, null);
    const { getByText, getByLabelText } = await mount();
    await waitFor(() => getByText('PINNED · 1'));
    expect(getByLabelText(/^Open 2025/)).toBeTruthy();
    // Only the root listing and the account read — nothing per pin.
    const paths = mockApi.get.mock.calls.map(([p]) => p);
    expect(paths.filter((p) => p.includes('fld_cccccccccccc'))).toHaveLength(0);
  });

  it('opens the folder a pinned row names', async () => {
    await toggleFolderPin({ id: 'fld_cccccccccccc', name: '2025' }, null);
    const onStackChange = jest.fn();
    const { getByText, getByLabelText } = await mount({ onStackChange });
    await waitFor(() => getByText('PINNED · 1'));
    await fireEvent.press(getByLabelText(/^Open 2025/));
    expect(onStackChange).toHaveBeenCalledWith([{ parent: 'fld_cccccccccccc' }]);
  });

  /**
   * The long press used to push the folder — the same thing a tap does, so the
   * gesture was spare. It is the way in to pinning at this level now.
   */
  it('reaches the pin from a long press on a folder row', async () => {
    const { getByText, getByLabelText } = await mount();
    await waitFor(() => getByText('Scans'));
    await fireEvent(getByLabelText(/^Open folder Scans/), 'longPress');
    await waitFor(() => getByText('Pin to Files'));

    await fireEvent.press(getByText('Pin to Files'));
    await waitFor(() => getByText('PINNED · 1'));
    // Both lists, every time: the settings merge is top-level.
    const [path, body] = mockApi.patch.mock.calls.at(-1);
    expect(path).toBe('/me/settings');
    expect(body[SETTINGS_KEY]).toEqual({
      folders: [{ id: 'fld_aaaaaaaaaaaa', name: 'Scans' }],
      files: [],
    });

    // And the sheet now offers the way back out.
    await fireEvent(getByLabelText(/^Open folder Scans/), 'longPress');
    await waitFor(() => getByText('Unpin from Files'));
  });

  /**
   * A pin holds an id and a NAME. Every viewer needs the row — its rawUrl
   * above all — so the row is fetched when the pin is tapped and not before.
   */
  it('resolves a pinned document on the tap, and opens it', async () => {
    await toggleFilePin({ id: '99', name: 'returns.zip' }, null);
    const { getByText, getByLabelText } = await mount();
    await waitFor(() => getByText('PINNED · 1'));
    expect(mockApi.get.mock.calls.map(([p]) => p)).not.toContain('/media/99/meta');

    await fireEvent.press(getByLabelText(/^Open returns\.zip/));
    await waitFor(() => expect(mockApi.get).toHaveBeenCalledWith('/media/99/meta'));
    // Nothing in the app renders a .zip, so it goes out to the system opener —
    // the same fallback the folder page takes.
    await waitFor(() => expect(openDocument).toHaveBeenCalled());
    expect(openDocument.mock.calls[0][0].rawUrl).toBe('/api/media/raw/99.zip');
  });

  /** The other half of "a file": a photo belongs in the gallery viewer, not
   *  in a document opener. */
  it('opens a pinned photo in the gallery', async () => {
    await toggleFilePin({ id: '42', name: 'boat.jpg' }, null);
    const onOpenMedia = jest.fn();
    const { getByText, getByLabelText } = await mount({ onOpenMedia });
    await waitFor(() => getByText('PINNED · 1'));
    await fireEvent.press(getByLabelText(/^Open boat\.jpg/));
    await waitFor(() => expect(onOpenMedia).toHaveBeenCalled());
    expect(onOpenMedia.mock.calls[0][1].id).toBe('42');
    expect(openDocument).not.toHaveBeenCalled();
  });

  /**
   * Never dropped behind your back: the same 404 comes back from a pond that
   * has just gone away, and this list is the desktop's too.
   */
  it('offers to unpin a file that is gone rather than unpinning it', async () => {
    await toggleFilePin({ id: '99', name: 'returns.zip' }, null);
    mockApi.get.mockImplementation(pond({ metaFails: true }));
    const { getByText, getByLabelText } = await mount();
    await waitFor(() => getByText('PINNED · 1'));
    await fireEvent.press(getByLabelText(/^Open returns\.zip/));

    await waitFor(() => expect(Alert.alert).toHaveBeenCalled());
    const [title, , buttons] = Alert.alert.mock.calls.at(-1);
    expect(title).toMatch(/no longer here/);
    expect(buttons.map((b) => b.text)).toEqual(['Keep it', 'Unpin']);
    // Still pinned until that button is actually pressed.
    expect(isFilePinned('99')).toBe(true);

    await act(async () => { await buttons[1].onPress(); });
    expect(isFilePinned('99')).toBe(false);
  });

  /** A folder listed at this level is the one place a fresher name is free. */
  it('takes the live name for a pin captioned with a stale one', async () => {
    await toggleFolderPin({ id: 'fld_aaaaaaaaaaaa', name: 'Old name' }, null);
    const { getByLabelText } = await mount();
    await waitFor(() => getByLabelText(/^Open Scans/));
    await waitFor(() => expect(mockApi.patch).toHaveBeenCalled());
    const body = mockApi.patch.mock.calls.at(-1)[1];
    expect(body[SETTINGS_KEY].folders[0].name).toBe('Scans');
  });
});
