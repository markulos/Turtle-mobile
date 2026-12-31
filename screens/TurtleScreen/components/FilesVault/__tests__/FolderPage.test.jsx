import React from 'react';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import { Dimensions, StyleSheet } from 'react-native';

jest.mock('react-native-vector-icons/MaterialCommunityIcons', () => 'Icon');
jest.mock('expo-image', () => ({ Image: 'ExpoImage' }));
jest.mock('expo-blur', () => ({ BlurView: 'BlurView' }));
// FolderPage reads insets via react-native-safe-area-context itself, and so
// does ViewerSheet (mounted by the sheets this page opens); there is no
// SafeAreaProvider under jest, so the hook needs a mock — same shape as
// FolderSheets.test.jsx uses for the same reason.
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('../../../../../utils/haptics', () => ({ tapHaptic: jest.fn(), impactHaptic: jest.fn(), notifyHaptic: jest.fn() }));
jest.mock('@react-native-async-storage/async-storage', () => ({ getItem: jest.fn(() => Promise.resolve(null)), setItem: jest.fn(() => Promise.resolve()) }));
// Named `mockApi` / `mockSendOrQueue` / `mockOpenDocument` (not `api` /
// `sendOrQueue` / `openDocument`): babel-plugin-jest-hoist moves jest.mock()
// calls above this file's own const declarations, and only allows a factory
// to close over an outer variable whose name starts with "mock" — the same
// convention FolderSheets.test.jsx / useFolderData.test.js use for the
// identical ServerContext / offlineQueue mocks.
const mockApi = { get: jest.fn(), post: jest.fn(), patch: jest.fn(), delete: jest.fn() };
jest.mock('../../../../../context/ServerContext', () => ({ useServer: () => ({ api: mockApi }), getApiAuthToken: () => 't' }));
const mockSendOrQueue = jest.fn(() => Promise.resolve({ queued: false, result: { success: true, moved: 1 } }));
jest.mock('../../../../../services/offlineQueue', () => ({ sendOrQueue: (...a) => mockSendOrQueue(...a) }));
const mockOpenDocument = jest.fn(() => Promise.resolve({ uri: 'x', cached: true }));
jest.mock('../documentOpen', () => ({
  openDocument: (...a) => mockOpenDocument(...a),
  shareDocument: (...a) => mockOpenDocument(...a),
  ensureLocalCopy: jest.fn(() => Promise.resolve({ uri: 'file:///x.pdf', cached: true })),
}));
jest.mock('../../EdgeSwipePage', () => ({ visible, children }) => (visible ? children : null));
// The reader is stubbed here so this file tests FolderPage's ROUTING decision
// (in-app vs share sheet) rather than react-native-pdf; PdfViewer.test.jsx
// covers the viewer itself. `mockCanRenderPdf` is flipped by the test that
// checks the no-renderer fallback.
let mockCanRenderPdf = true;
jest.mock('../DocxViewer', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return { __esModule: true, default: ({ item }) => React.createElement(Text, null, `READING ${item?.originalName}`) };
});
jest.mock('../PdfViewer', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return {
    __esModule: true,
    canRenderPdf: () => mockCanRenderPdf,
    default: ({ item }) => React.createElement(Text, null, `VIEWING ${item?.originalName}`),
  };
});

import FolderPage from '../FolderPage';
import { gridCellSize } from '../filesUtils';

const theme = { mode: 'dark', colors: { background: '#000', surface: '#0a0a0a', surfaceElevated: '#111', textPrimary: '#fff', textSecondary: '#aaa', textMuted: '#666', primary: '#fff', border: '#222', accentError: '#f55', accentInfo: '#4af' } };
const listing = {
  success: true,
  folder: { id: 'fld_bbbbbbbbbbbb', name: 'Taxes' },
  path: [{ id: 'fld_aaaaaaaaaaaa', name: 'Scans' }, { id: 'fld_bbbbbbbbbbbb', name: 'Taxes' }],
  folders: [{ id: 'fld_cccccccccccc', name: '2025', itemCount: 2, folderCount: 0, covers: [] }],
  items: [
    // Three thumbnail shapes on purpose: a row with both variants (the peek
    // must prefer the large one), a row with only the small one (older rows,
    // pre-lg), and a row with none at all.
    { id: 'doc-1', type: 'document', originalName: 'lease.pdf', size: 5, uploadDate: 100, rawUrl: '/r/1', thumbnailUrl: '/t/1', thumbnailLgUrl: '/t/1-lg', blurhash: 'L5H2EC' },
    { id: 'doc-2', type: 'document', originalName: 'minutes.docx', size: 7, uploadDate: 200, rawUrl: '/r/3' },
    { id: 'doc-3', type: 'document', originalName: 'old-scan.pdf', size: 9, uploadDate: 150, rawUrl: '/r/4', thumbnailUrl: '/t/4', blurhash: 'L5H2EC' },
    { id: 'doc-4', type: 'document', originalName: 'archive.doc', size: 4, uploadDate: 120, rawUrl: '/r/5' },
    { id: 'img-1', type: 'image', originalName: 'a.jpg', size: 50, uploadDate: 300, rawUrl: '/r/2', thumbnailUrl: '/t/2' },
  ],
  pagination: { total: 4, limit: 200, offset: 0, hasMore: false },
};
const root = { success: true, folder: null, path: [], folders: [{ id: 'fld_aaaaaaaaaaaa', name: 'Scans', itemCount: 0, folderCount: 1, covers: [] }], items: [], unfiled: { count: 0 } };

const props = () => ({ visible: true, parent: 'fld_bbbbbbbbbbbb', onClose: jest.fn(), onOpenFolder: jest.fn(), onOpenMedia: jest.fn(), onBulkTag: jest.fn(), onUploadHere: jest.fn(), onAddFromStorage: jest.fn(), getFullUrl: (p) => `http://pond${p}`, base: 'http://pond', theme, topInset: 0, bottomInset: 0 });

beforeEach(() => { jest.clearAllMocks(); mockCanRenderPdf = true; mockApi.get.mockImplementation((p) => Promise.resolve(p.includes('parent=root') ? root : listing)); });

// NOTE: @testing-library/react-native 14.0.1's render/rerender/fireEvent/waitFor
// are all `async function`s in this repo's installed version (confirmed by
// FolderTile.test.jsx / FolderSheets.test.jsx) — every call is awaited here.
describe('FolderPage', () => {
  it('renders crumbs, subfolders, document rows and media thumbs; taps route to the right opener', async () => {
    const p = props();
    const { getByText, getByLabelText } = await render(<FolderPage {...p} />);
    await waitFor(() => getByText('lease.pdf'));
    expect(getByText('Scans')).toBeTruthy();
    expect(getByText('Taxes')).toBeTruthy();
    await fireEvent.press(getByLabelText('Open folder 2025'));
    expect(p.onOpenFolder).toHaveBeenCalledWith(expect.objectContaining({ id: 'fld_cccccccccccc' }));
    await fireEvent.press(getByLabelText('Open archive.doc'));
    await waitFor(() => expect(mockOpenDocument).toHaveBeenCalledWith(expect.objectContaining({ id: 'doc-4' }), expect.any(Object)));
    await fireEvent.press(getByLabelText('Open photo a.jpg'));
    expect(p.onOpenMedia).toHaveBeenCalledWith([expect.objectContaining({ id: 'img-1' })], expect.objectContaining({ id: 'img-1' }));
  });

  // The grid showed TWO columns, not three, on every phone: each tile carried
  // a marginRight that the cell width had not budgeted for, so a row of three
  // overran its container by the width of one gap and the third tile wrapped,
  // leaving a tile-sized hole on the right. The fix is that tiles carry no
  // horizontal margin at all — the container's `gap` does the spacing, which
  // is the only thing gridCellSize's arithmetic assumes. Asserted on the
  // rendered style, because the arithmetic was never the half that was wrong.
  it('lays media tiles out with no margin of their own, so three fit across', async () => {
    const { getByLabelText, getByText } = await render(<FolderPage {...props()} />);
    await waitFor(() => getByText('lease.pdf'));

    const tile = getByLabelText('Open photo a.jpg');
    const style = StyleSheet.flatten(
      typeof tile.props.style === 'function' ? tile.props.style({ pressed: false }) : tile.props.style,
    );
    // useWindowDimensions under jest reports the default RN window; the cell
    // is read from the same helper the page uses rather than a literal, so
    // this pins "the tile is the shared arithmetic" and not one screen size.
    const { width } = Dimensions.get('window');
    expect(style.width).toBe(gridCellSize(width, { cols: 3, gap: 2, padding: 16 }));
    expect(style.height).toBe(style.width);
    expect(style.marginRight ?? 0).toBe(0);
    expect(style.marginLeft ?? 0).toBe(0);
    expect(style.marginHorizontal ?? 0).toBe(0);
  });

  /**
   * The whole point of the readers: a PDF and a Word document must NOT leave
   * the app (Mark, 2026-11-17). Everything else still does — including a
   * legacy .DOC, which is a compound file of undocumented records rather
   * than a zip of XML, and pretending to read it would be worse than
   * handing it to something that can.
   */
  it('a PDF and a .docx open in the app; a .doc and the rest go to the share sheet', async () => {
    const { getByText, getByLabelText, queryByText } = await render(<FolderPage {...props()} />);
    await waitFor(() => getByText('lease.pdf'));
    await fireEvent.press(getByLabelText('Open lease.pdf'));
    await waitFor(() => getByText('VIEWING lease.pdf'));
    expect(mockOpenDocument).not.toHaveBeenCalled();

    await fireEvent.press(getByLabelText('Open minutes.docx'));
    await waitFor(() => getByText('READING minutes.docx'));
    expect(mockOpenDocument).not.toHaveBeenCalled();

    await fireEvent.press(getByLabelText('Open archive.doc'));
    await waitFor(() => expect(mockOpenDocument).toHaveBeenCalledWith(expect.objectContaining({ id: 'doc-4' }), expect.any(Object)));
    expect(queryByText('READING archive.doc')).toBeNull();
  });

  // An OTA update can land on a binary built before react-native-pdf was
  // added. The tap must still open the document, the old way.
  it('falls back to the share sheet for a PDF when the binary has no renderer', async () => {
    mockCanRenderPdf = false;
    const { getByText, getByLabelText, queryByText } = await render(<FolderPage {...props()} />);
    await waitFor(() => getByText('lease.pdf'));
    await fireEvent.press(getByLabelText('Open lease.pdf'));
    await waitFor(() => expect(mockOpenDocument).toHaveBeenCalledWith(expect.objectContaining({ id: 'doc-1' }), expect.any(Object)));
    expect(queryByText('VIEWING lease.pdf')).toBeNull();
  });

  it('peek → Select enters select mode; Move sends one bulk request and the rows leave at once', async () => {
    const p = props();
    const { getByText, getByLabelText, queryByText } = await render(<FolderPage {...p} />);
    await waitFor(() => getByText('lease.pdf'));
    // Long-press peeks now; Select inside the peek is the way into select mode.
    await fireEvent(getByLabelText('Open lease.pdf'), 'longPress');
    await fireEvent.press(getByLabelText('Select'));
    expect(getByText('1 selected')).toBeTruthy();
    await fireEvent.press(getByLabelText('Move selection'));
    await waitFor(() => getByLabelText('Choose Unfiled'));
    await act(async () => { await fireEvent.press(getByLabelText('Choose Unfiled')); });
    expect(mockSendOrQueue).toHaveBeenCalledWith(mockApi, expect.objectContaining({ method: 'post', path: '/media/move', body: { ids: ['doc-1'], folderId: null } }));
    expect(queryByText('lease.pdf')).toBeNull();
    expect(queryByText('1 selected')).toBeNull();
  });

  it('the ⋯ menu offers New folder and both add sources', async () => {
    const p = props();
    const { getByLabelText, getByText } = await render(<FolderPage {...p} />);
    await waitFor(() => getByText('lease.pdf'));
    await fireEvent.press(getByLabelText('More actions'));
    expect(getByLabelText('New folder')).toBeTruthy();
    await fireEvent.press(getByLabelText('Add photos & videos'));
    expect(p.onUploadHere).toHaveBeenCalledWith('fld_bbbbbbbbbbbb');
  });

  // The photo picker cannot see a PDF, so the storage row is the only in-app
  // way to put a document in a folder. It carries the folder's NAME as well as
  // its id, because that is what the share toast says the batch was filed in.
  it('the ⋯ menu offers phone storage as a second source, with the folder it files into', async () => {
    const p = props();
    const { getByLabelText, getByText } = await render(<FolderPage {...p} />);
    await waitFor(() => getByText('lease.pdf'));
    await fireEvent.press(getByLabelText('More actions'));
    await fireEvent.press(getByLabelText('Add from phone storage'));
    expect(p.onAddFromStorage).toHaveBeenCalledWith({ id: 'fld_bbbbbbbbbbbb', name: 'Taxes' });
  });

  // The row's 44pt tile is enough to tell a cover from a placeholder and no
  // more. Long-press shows the same picture at a readable size.
  it('long-press peeks at the document with its large cover, not select mode', async () => {
    const { getByText, getByLabelText, getByTestId, queryByText } = await render(<FolderPage {...props()} />);
    await waitFor(() => getByText('lease.pdf'));
    await fireEvent(getByLabelText('Open lease.pdf'), 'longPress');

    expect(getByTestId('peek-image').props.source).toEqual({ uri: 'http://pond/t/1-lg' });
    expect(queryByText('1 selected')).toBeNull();
    expect(mockOpenDocument).not.toHaveBeenCalled();
  });

  it('peeks an older row on its small cover when there is no large one', async () => {
    const { getByText, getByLabelText, getByTestId } = await render(<FolderPage {...props()} />);
    await waitFor(() => getByText('old-scan.pdf'));
    await fireEvent(getByLabelText('Open old-scan.pdf'), 'longPress');
    expect(getByTestId('peek-image').props.source).toEqual({ uri: 'http://pond/t/4' });
  });

  it('a document with no cover peeks with its typed icon rather than a blank card', async () => {
    const { getByText, getByLabelText, getByTestId } = await render(<FolderPage {...props()} />);
    await waitFor(() => getByText('minutes.docx'));
    await fireEvent(getByLabelText('Open minutes.docx'), 'longPress');
    expect(getByTestId('peek-no-preview')).toBeTruthy();
  });

  it('peek Open routes a PDF to the reader, and Share always goes out to the OS', async () => {
    const { getByText, getByLabelText, queryByTestId } = await render(<FolderPage {...props()} />);
    await waitFor(() => getByText('lease.pdf'));

    await fireEvent(getByLabelText('Open lease.pdf'), 'longPress');
    await fireEvent.press(getByLabelText('Open'));
    await waitFor(() => getByText('VIEWING lease.pdf'));
    expect(queryByTestId('peek-image')).toBeNull();
    expect(mockOpenDocument).not.toHaveBeenCalled();
  });

  it('peek Share hands even a PDF to the system sheet', async () => {
    const { getByText, getByLabelText } = await render(<FolderPage {...props()} />);
    await waitFor(() => getByText('lease.pdf'));
    await fireEvent(getByLabelText('Open lease.pdf'), 'longPress');
    await fireEvent.press(getByLabelText('Share'));
    await waitFor(() => expect(mockOpenDocument).toHaveBeenCalledWith(expect.objectContaining({ id: 'doc-1' }), expect.any(Object)));
  });

  // Once you ARE selecting, a long-press can only sensibly mean "toggle this".
  it('long-press still toggles selection while select mode is on', async () => {
    const { getByText, getByLabelText, queryByText } = await render(<FolderPage {...props()} />);
    await waitFor(() => getByText('lease.pdf'));
    await fireEvent(getByLabelText('Open lease.pdf'), 'longPress');
    await fireEvent.press(getByLabelText('Select'));
    expect(getByText('1 selected')).toBeTruthy();

    await fireEvent(getByLabelText('Select minutes.docx'), 'longPress');
    expect(getByText('2 selected')).toBeTruthy();
    await fireEvent(getByLabelText('Deselect minutes.docx'), 'longPress');
    expect(queryByText('2 selected')).toBeNull();
  });

  // M3: the header Back chevron used to call the raw onClose even in select
  // mode (inconsistent with the left-edge swipe, which cleared the selection
  // instead). Back must clear-and-stay once, then actually close.
  it('Back clears the selection in select mode, and only closes the page once selection is empty', async () => {
    const p = props();
    const { getByText, getByLabelText, queryByText } = await render(<FolderPage {...p} />);
    await waitFor(() => getByText('lease.pdf'));
    await fireEvent(getByLabelText('Open lease.pdf'), 'longPress');
    await fireEvent.press(getByLabelText('Select'));
    expect(getByText('1 selected')).toBeTruthy();
    await fireEvent.press(getByLabelText('Back'));
    expect(queryByText('1 selected')).toBeNull();
    expect(p.onClose).not.toHaveBeenCalled();
    await fireEvent.press(getByLabelText('Back'));
    expect(p.onClose).toHaveBeenCalledTimes(1);
  });

  /**
   * ── THE REST OF THE FOLDER IS REACHABLE ───────────────────────────────
   *
   * Mark, 2026-12-09, on a folder of 543: "showing more than the first 200
   * photos by requesting fetch for more is deployed on the web/desktop app
   * for media inside of folders. Can you fix it for scroll in mobile as
   * well?"
   *
   * The page used to print "Showing the first 200 of 543" and stop. There was
   * no scroll trigger and no button — those 343 rows could not be reached
   * from the phone at all. What is pinned here is the way out: a visible key,
   * and the automatic loader behind it.
   */
  describe('a folder with more in it than one chunk', () => {
    /** The first chunk of a longer folder: one document, one photo, 250 total. */
    const firstChunk = {
      ...listing,
      items: [listing.items[0], { id: 'pic-1', type: 'image', originalName: '1.jpg', thumbnailUrl: '/t/p1' }],
      pagination: { total: 250, limit: 100, offset: 0, hasMore: true },
    };
    const secondChunk = {
      ...listing,
      items: [{ id: 'pic-2', type: 'image', originalName: '2.jpg', thumbnailUrl: '/t/p2' }],
      pagination: { total: 250, limit: 100, offset: 2, hasMore: false },
    };

    it('offers a way on instead of a dead end, and taking it asks for the next chunk', async () => {
      mockApi.get.mockImplementation((path) => {
        if (!path.startsWith('/folders?') || path.includes('parent=root')) return Promise.resolve(root);
        return Promise.resolve(path.includes('offset=0') ? firstChunk : secondChunk);
      });
      const { getByText, getByTestId, queryByTestId } = await render(<FolderPage {...props()} />);
      await waitFor(() => getByTestId('media-pic-1'));
      // Where you are, not a cap you cannot pass.
      getByText('2 of 250');
      await act(async () => { fireEvent.press(getByTestId('folder-show-more')); });
      await waitFor(() => getByTestId('media-pic-2'));
      // Nothing left to ask for: the key goes.
      expect(queryByTestId('folder-show-more')).toBeNull();
    });

    /**
     * A scroll near the end asks on its own — this is the thing the complaint
     * was actually about. jsdom-style zero-height layout means the list
     * reports the end as reached as soon as it has content, which is the real
     * case of a chunk that does not fill the window.
     */
    it('coming near the end asks for the next chunk without being told', async () => {
      const asked = [];
      mockApi.get.mockImplementation((path) => {
        if (!path.startsWith('/folders?') || path.includes('parent=root')) return Promise.resolve(root);
        asked.push(path);
        return Promise.resolve(path.includes('offset=0') ? firstChunk : secondChunk);
      });
      const { getByTestId } = await render(<FolderPage {...props()} />);
      await waitFor(() => getByTestId('media-pic-1'));
      const list = getByTestId('folder-list');
      await act(async () => { list.props.onEndReached(); });
      await waitFor(() => getByTestId('media-pic-2'));
      expect(asked.some((p) => p.includes('offset=2'))).toBe(true);
    });

    /**
     * THE BUDGET. Unprompted, the loader would walk a folder of twenty
     * thousand on its own — every chunk filtered away by a search leaves the
     * end of the list in view, so the trigger never stops being true. Five
     * chunks, then it waits to be asked.
     */
    it('the unprompted chain is budgeted, and a real scroll refills it', async () => {
      let served = 0;
      mockApi.get.mockImplementation((path) => {
        if (!path.startsWith('/folders?') || path.includes('parent=root')) return Promise.resolve(root);
        served += 1;
        return Promise.resolve({
          ...listing,
          items: [{ id: `p-${served}`, type: 'image', originalName: `${served}.jpg`, thumbnailUrl: '/t/x' }],
          pagination: { total: 9999, limit: 100, offset: served, hasMore: true },
        });
      });
      const { getByTestId } = await render(<FolderPage {...props()} />);
      await waitFor(() => getByTestId('media-p-1'));
      const list = getByTestId('folder-list');

      for (let i = 0; i < 12; i++) {
        await act(async () => { list.props.onEndReached(); });
      }
      // One for the first paint, then five the chain was allowed.
      await waitFor(() => expect(served).toBe(6));

      // Somebody is reading: the budget starts again from here.
      await act(async () => { list.props.onScrollBeginDrag(); });
      await act(async () => { list.props.onEndReached(); });
      await waitFor(() => expect(served).toBe(7));
    });

    /**
     * A failing chunk must not be retried by the scroll: an auto-loader wired
     * to a request that is saying no is a request per frame. It stops, says
     * why, and offers the retry as a key.
     */
    it('a failed chunk stops the loader and leaves a Try again', async () => {
      let asks = 0;
      mockApi.get.mockImplementation((path) => {
        if (!path.startsWith('/folders?') || path.includes('parent=root')) return Promise.resolve(root);
        if (path.includes('offset=0')) return Promise.resolve(firstChunk);
        asks += 1;
        return Promise.reject(new Error('Network down'));
      });
      const { getByText, getByTestId } = await render(<FolderPage {...props()} />);
      await waitFor(() => getByTestId('media-pic-1'));
      const list = getByTestId('folder-list');
      await act(async () => { list.props.onEndReached(); });
      await waitFor(() => getByTestId('folder-more-retry'));
      getByText('Network down');
      // The folder on screen is untouched, and more scrolling asks for nothing.
      getByTestId('media-pic-1');
      await act(async () => { list.props.onEndReached(); });
      expect(asks).toBe(1);
    });
  });
});
