/**
 * FOLDERS SOMEBODY SHARED WITH ME, on the phone.
 *
 * Mark, 2026-11-19: "for files, shared with you for files and folders doesn't
 * show in the mobile app." It never had: the app could give a folder away and
 * nothing in it read `/api/shared-folders` at all.
 *
 * What these pin is the part that is not "it renders": the ACCESS SHAPE. A
 * share is addressed by share id, its breadcrumb stops at the shared root,
 * and none of the owner-only actions are reachable from inside it.
 */
import React from 'react';
import { fireEvent, render, waitFor } from '@testing-library/react-native';

jest.mock('react-native-vector-icons/MaterialCommunityIcons', () => 'Icon');
jest.mock('expo-image', () => ({ Image: 'ExpoImage' }));
jest.mock('expo-blur', () => ({ BlurView: 'BlurView' }));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('../../../../../utils/haptics', () => ({ tapHaptic: jest.fn(), impactHaptic: jest.fn(), notifyHaptic: jest.fn() }));
jest.mock('@react-native-async-storage/async-storage', () => ({ getItem: jest.fn(() => Promise.resolve(null)), setItem: jest.fn(() => Promise.resolve()) }));
const mockApi = { get: jest.fn(), post: jest.fn(), patch: jest.fn(), delete: jest.fn() };
jest.mock('../../../../../context/ServerContext', () => ({
  useServer: () => ({ api: mockApi, getBaseUrl: () => 'http://pond/api' }),
  getApiAuthToken: () => 'tok',
}));
jest.mock('../documentOpen', () => ({ openDocument: jest.fn(() => Promise.resolve({ uri: 'x', cached: true })) }));
jest.mock('../../EdgeSwipePage', () => ({ visible, children }) => (visible ? children : null));
// The video player is native; what matters here is WHAT it was pointed at.
const mockVideoPlayer = jest.fn();
jest.mock('expo-video', () => ({
  useVideoPlayer: (source) => { mockVideoPlayer(source); return { loop: false, play: jest.fn() }; },
  VideoView: 'VideoView',
}));

import SharedFolderPage, { readSharedFolder } from '../SharedFolderPage';

const theme = {
  mode: 'dark',
  colors: {
    background: '#000', surface: '#0a0a0a', surfaceElevated: '#111',
    textPrimary: '#fff', textSecondary: '#aaa', textTertiary: '#888', textMuted: '#666',
    primary: '#fff', border: '#222', accentError: '#f55', accent: '#fc0', accentInk: '#fc0',
  },
};

const share = {
  shareId: 'share_1',
  folderId: 'fld_root',
  name: 'Shop Drawings',
  ownerUserId: 'user_alif',
  ownerName: 'Alif',
  permission: 'view',
  canEdit: false,
  itemCount: 13,
  folderCount: 1,
  covers: [],
};

/** What the browsing mode answers with, cut at the shared root. */
const atRoot = {
  success: true,
  folderId: 'fld_root',
  name: 'Shop Drawings',
  ownerUserId: 'user_alif',
  permission: 'view',
  canEdit: false,
  folder: 'fld_root',
  folders: [{ id: 'fld_steel', name: 'Steel', itemCount: 13, folderCount: 0 }],
  crumbs: [{ id: 'fld_root', name: 'Shop Drawings' }],
  shareTotal: 13,
  page: 1,
  limit: 200,
  total: 2,
  hasMore: false,
  items: [
    { id: 'd1', type: 'document', mimeType: 'application/pdf', originalName: 'spec.pdf', uploadDate: 1, rawUrl: '/r/1', thumbnailUrl: null },
    { id: 'm1', type: 'image', mimeType: 'image/png', originalName: 'plan.png', uploadDate: 2, rawUrl: '/r/2', thumbnailUrl: '/t/2.webp' },
  ],
};

const atSteel = {
  ...atRoot,
  folder: 'fld_steel',
  folders: [],
  crumbs: [{ id: 'fld_root', name: 'Shop Drawings' }, { id: 'fld_steel', name: 'Steel' }],
  items: [{ id: 'v1', type: 'video', mimeType: 'video/mp4', originalName: 'weld.mp4', uploadDate: 3, rawUrl: '/r/3', thumbnailUrl: '/t/3.webp' }],
};

beforeEach(() => {
  jest.clearAllMocks();
  mockApi.get.mockImplementation((p) => Promise.resolve(p.includes('fld_steel') ? atSteel : atRoot));
});

const draw = (props = {}) => render(
  <SharedFolderPage
    visible
    share={share}
    folderId={share.folderId}
    onClose={jest.fn()}
    onOpenFolder={jest.fn()}
    getFullUrl={(p) => `http://pond${p}`}
    base="http://pond"
    theme={theme}
    {...props}
  />,
);

describe('a folder somebody shared with me', () => {
  it('is read by SHARE id, in browsing mode', async () => {
    await draw();
    await waitFor(() => expect(mockApi.get).toHaveBeenCalled());
    const path = String(mockApi.get.mock.calls[0][0]);
    // The share id is the handle — never the folder id on its own. The server
    // reads the OWNER off the share row, which is what stops a folder you
    // were not given being nameable at all.
    expect(path).toContain('/shared-folders/share_1/items');
    // `folder=` always sent: that is the mode that answers with the child
    // folders and the breadcrumb.
    expect(path).toContain('folder=fld_root');
  });

  it('says whose it is, and that it is view-only', async () => {
    const { getByText } = await draw();
    await waitFor(() => getByText('Shared by Alif'));
    expect(getByText('View only')).toBeTruthy();
  });

  it('does not say "view only" on a share that carries edit', async () => {
    const { queryByText, getByText } = await draw({ share: { ...share, canEdit: true, permission: 'edit' } });
    await waitFor(() => getByText('Shared by Alif'));
    expect(queryByText('View only')).toBeNull();
  });

  it('draws the folders, the documents and the media it was given', async () => {
    const { getByText, getByTestId } = await draw();
    await waitFor(() => getByText('spec.pdf'));
    expect(getByText('Steel')).toBeTruthy();
    expect(getByTestId('shared-media-m1')).toBeTruthy();
  });

  it('breadcrumbs stop at the shared root — not the owner’s tree', async () => {
    const onOpenFolder = jest.fn();
    const { getByText, queryByText } = await draw({ folderId: 'fld_steel', onOpenFolder });
    await waitFor(() => getByText('Steel'));
    // "Shared", then the trail the server cut. Being given one folder is not
    // being told where it sits in somebody else's tree.
    expect(getByText('Shared')).toBeTruthy();
    expect(getByText('Shop Drawings')).toBeTruthy();
    // The owner's own root is never named.
    expect(queryByText('Files')).toBeNull();
  });

  it('a photo opens through the display tier, by id', async () => {
    const { getByTestId, getByText } = await draw();
    await waitFor(() => getByText('spec.pdf'));
    await fireEvent.press(getByTestId('shared-media-m1'));
    // NOT the row's rawUrl and NOT the vault's own viewer: display/:id
    // resolves from the id with no owner check, which is the only thing that
    // works for media you do not own.
    await waitFor(() => getByTestId('attachment-image-m1'));
  });

  it('a video plays from /api/media/video/:id, with the token the gate wants', async () => {
    const { getByTestId, getByText } = await draw({ folderId: 'fld_steel' });
    await waitFor(() => getByText('Steel'));
    await fireEvent.press(getByTestId('shared-media-v1'));
    await waitFor(() => expect(mockVideoPlayer).toHaveBeenCalled());
    expect(mockVideoPlayer).toHaveBeenCalledWith({
      uri: 'http://pond/api/media/video/v1',
      headers: { Authorization: 'Bearer tok' },
    });
  });

  it('offers none of the owner-only actions', async () => {
    const { getByText, queryByLabelText, queryByText } = await draw();
    await waitFor(() => getByText('spec.pdf'));
    // No ⋯ menu, so no New folder / Add photos / Share / Select — and no
    // select mode, so no Move · Tag · Delete bar. An editor is a
    // contributor, not a second owner, and a view share is neither.
    expect(queryByLabelText('More actions')).toBeNull();
    for (const label of ['New folder', 'Move', 'Tag', 'Delete', 'Share this folder']) {
      expect(queryByText(label)).toBeNull();
    }
  });

  it('says plainly when the grant has gone, rather than showing an empty folder', async () => {
    mockApi.get.mockRejectedValue(Object.assign(new Error('not found'), { status: 404 }));
    const { getByText } = await draw();
    await waitFor(() => getByText('This folder is no longer shared with you.'));
  });
});

describe('readSharedFolder', () => {
  it('asks for the server’s own page size and reports a failure as one', async () => {
    const api = { get: jest.fn(() => Promise.resolve({ success: false, error: 'nope' })) };
    await expect(readSharedFolder(api, 's1', 'f1')).rejects.toThrow('nope');
    expect(String(api.get.mock.calls[0][0])).toContain('limit=200');
  });
});
