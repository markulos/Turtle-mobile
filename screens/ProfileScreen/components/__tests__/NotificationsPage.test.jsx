import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 59, right: 0, bottom: 34, left: 0 }),
}));
jest.mock('react-native-vector-icons/MaterialCommunityIcons', () => 'Icon');
jest.mock('../../../../utils/haptics', () => ({ tapHaptic: jest.fn() }));
jest.mock('../../../../components/AnimalAvatar', () => 'AnimalAvatar');
// A picture the tests can find: expo-image's native view has no public query.
jest.mock('expo-image', () => {
  const React = require('react');
  const { View } = require('react-native');
  return { Image: ({ source, testID }) => React.createElement(View, { testID, uri: source?.uri }) };
});
jest.mock('../../../TurtleScreen/components/EdgeSwipePage', () => {
  const { View } = require('react-native');
  return ({ visible, children }) => (visible ? <View>{children}</View> : null);
});

const mockApi = { get: jest.fn(), post: jest.fn() };
// getBaseUrl is what turns a row's server-relative thumbnailUrl into
// something an <Image> can load.
jest.mock('../../../../context/ServerContext', () => ({
  useServer: () => ({ api: mockApi, getBaseUrl: () => 'https://pond.test/api' }),
}));

import NotificationsPage from '../NotificationsPage';
import {
  __resetAttention, getAttention, registerAttentionRefresh, setAttention,
} from '../../../../utils/attention';

/**
 * The page behind the Profile tab's "new notification" count.
 *
 * The contract worth pinning is the one between opening the page and the dot:
 * looking at the list IS reading it, so the count clears the moment the list
 * arrives — and comes back if the pond never heard about it.
 */

const theme = {
  colors: {
    background: '#000', textPrimary: '#fff', textSecondary: '#ccc', textTertiary: '#999',
    textMuted: '#777', accent: '#1F8A9B', border: '#222',
  },
};
const insets = { top: 59, bottom: 34, left: 0, right: 0 };

const note = (over = {}) => ({
  id: 'ntf-1', taskId: 't9', type: 'comment', actorId: 'u2', actorName: 'Ana',
  taskTitle: 'Order the tiles', taskItemType: 'task', taskExists: true,
  preview: 'Which grey?', createdAt: Date.now() - 60_000, readAt: null, ...over,
});

const mount = (props = {}) => render(
  <NotificationsPage visible onClose={jest.fn()} onOpenTask={jest.fn()} theme={theme} insets={insets} {...props} />,
);

beforeEach(() => {
  __resetAttention();
  mockApi.get.mockReset();
  mockApi.post.mockReset();
  mockApi.post.mockResolvedValue({ success: true });
});

test('closed, it asks the pond for nothing', async () => {
  await mount({ visible: false });
  expect(mockApi.get).not.toHaveBeenCalled();
});

test('opening it shows what happened, and marks it read', async () => {
  mockApi.get.mockResolvedValue({ success: true, unread: 1, notifications: [note()] });
  setAttention({ notifications: 1 });
  await mount();

  await waitFor(() => expect(screen.getByText('Ana commented on your task')).toBeTruthy());
  expect(screen.getByText('Order the tiles')).toBeTruthy();
  expect(screen.getByText('Which grey?')).toBeTruthy();

  // Everything of mine, in one call — no ids.
  await waitFor(() => expect(mockApi.post).toHaveBeenCalledWith('/notifications/read', {}));
  // The tab's dot went out at once…
  expect(getAttention().notifications).toBe(0);
  // …but the row that WAS new still shows as new for this visit.
  expect(screen.getByTestId('notification-unread-ntf-1')).toBeTruthy();
});

test('nothing unread: nothing is written to the pond', async () => {
  mockApi.get.mockResolvedValue({ success: true, unread: 0, notifications: [note({ readAt: 123 })] });
  await mount();
  await waitFor(() => expect(screen.getByText('Order the tiles')).toBeTruthy());
  expect(mockApi.post).not.toHaveBeenCalled();
});

test('a mark-read that fails asks for the truth, so the dot is not left lying', async () => {
  mockApi.get.mockResolvedValue({ success: true, unread: 1, notifications: [note()] });
  mockApi.post.mockRejectedValue(new Error('offline'));
  const refresh = jest.fn();
  registerAttentionRefresh(refresh);
  await mount();
  await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
});

test('a row opens the task it is about', async () => {
  mockApi.get.mockResolvedValue({ success: true, unread: 0, notifications: [note({ readAt: 1 })] });
  const onOpenTask = jest.fn();
  await mount({ onOpenTask });
  const row = await waitFor(() => screen.getByTestId('notification-row-ntf-1'));
  await act(async () => { fireEvent.press(row); });
  expect(onOpenTask).toHaveBeenCalledWith({ id: 't9', title: 'Order the tiles' });
});

test('a row about a DELETED task goes nowhere', async () => {
  mockApi.get.mockResolvedValue({
    success: true, unread: 0,
    notifications: [note({ taskExists: false, taskTitle: '(deleted)', readAt: 1 })],
  });
  const onOpenTask = jest.fn();
  await mount({ onOpenTask });
  const row = await waitFor(() => screen.getByTestId('notification-row-ntf-1'));
  await act(async () => { fireEvent.press(row); });
  expect(onOpenTask).not.toHaveBeenCalled();
});

test('an empty list says what the page is for; a failed load says to try again', async () => {
  mockApi.get.mockResolvedValue({ success: true, unread: 0, notifications: [] });
  const first = await mount();
  await waitFor(() => expect(screen.getByText('Nothing new')).toBeTruthy());
  await first.unmount();

  mockApi.get.mockRejectedValue(new Error('offline'));
  await mount();
  await waitFor(() => expect(screen.getByText('Could not load your notifications')).toBeTruthy());
  expect(screen.getByText('Pull down to try again.')).toBeTruthy();
});

test('it loads again EVERY time it is opened', async () => {
  // A page that loaded once would show yesterday's list for the whole session.
  mockApi.get.mockResolvedValue({ success: true, unread: 0, notifications: [] });
  const view = await mount();
  await waitFor(() => expect(mockApi.get).toHaveBeenCalledTimes(1));
  const props = { onClose: jest.fn(), onOpenTask: jest.fn(), theme, insets };
  await view.rerender(<NotificationsPage visible={false} {...props} />);
  await view.rerender(<NotificationsPage visible {...props} />);
  await waitFor(() => expect(mockApi.get).toHaveBeenCalledTimes(2));
});

// ── Shares ──────────────────────────────────────────────────────────────────
// Somebody in the pond gave you something. Until 2026-11-21 that was silent:
// the board, playlist, song or folder just appeared in your vault.

/** A share as the pond sends it — subject fields set, task fields EMPTY. */
const shared = (over = {}) => ({
  id: 'ntf-9', type: 'share', taskId: null, taskTitle: '', taskItemType: '', taskExists: false,
  actorId: 'u3', actorName: 'Bea',
  subjectType: 'playlist', subjectId: 'Roadtrip', subjectLabel: 'Roadtrip',
  preview: '', createdAt: Date.now() - 30_000, readAt: null, ...over,
});

test('a share says who gave you what, and names it', async () => {
  mockApi.get.mockResolvedValue({ success: true, unread: 1, notifications: [shared()] });
  await mount();

  await waitFor(() => expect(screen.getByText('Bea shared a playlist with you')).toBeTruthy());
  // The name of the thing is the row's second line…
  expect(screen.getByText('Roadtrip')).toBeTruthy();
  // …with a glyph for what kind of thing it is.
  expect(screen.getByTestId('notification-glyph-ntf-9')).toBeTruthy();
  expect(screen.getByTestId('notification-unread-ntf-9')).toBeTruthy();
});

test('a share is never struck through as a deleted task', async () => {
  // It carries no task, so the "(deleted)" path must not catch it — that would
  // cross out a board that is perfectly fine. The absence of a task is the
  // normal state of a share row, not a loss.
  mockApi.get.mockResolvedValue({ success: true, unread: 0, notifications: [shared({ readAt: 1 })] });
  const onOpenTask = jest.fn();
  await mount({ onOpenTask });

  const row = await waitFor(() => screen.getByTestId('notification-row-ntf-9'));
  expect(screen.queryByText('(deleted)')).toBeNull();
  // And it never goes looking for a task: what it opens is a share (see the
  // tap-through test below), never onOpenTask with a null id.
  await act(async () => { fireEvent.press(row); });
  expect(onOpenTask).not.toHaveBeenCalled();
});

test('a shared CALENDAR is the headline alone — there is nothing to name', async () => {
  mockApi.get.mockResolvedValue({
    success: true, unread: 0,
    notifications: [shared({ subjectType: 'all-tasks', subjectId: '*', subjectLabel: '', readAt: 1 })],
  });
  await mount();
  await waitFor(() => expect(screen.getByText('Bea shared their calendar with you')).toBeTruthy());
  // No empty second line, and no glyph row left hanging on its own.
  expect(screen.queryByTestId('notification-glyph-ntf-9')).toBeNull();
});

test('shares and comments read as one list, newest first', async () => {
  mockApi.get.mockResolvedValue({
    success: true, unread: 2,
    notifications: [shared(), note({ id: 'ntf-1', createdAt: Date.now() - 90_000 })],
  });
  await mount();
  await waitFor(() => expect(screen.getByText('Bea shared a playlist with you')).toBeTruthy());
  expect(screen.getByText('Ana commented on your task')).toBeTruthy();
  // One mark-read covers both kinds — they are rows in the same table.
  await waitFor(() => expect(mockApi.post).toHaveBeenCalledWith('/notifications/read', {}));
});

test('a share row OPENS the thing it names, on the tab that owns it', async () => {
  mockApi.get.mockResolvedValue({ success: true, unread: 0, notifications: [shared({ readAt: 1 })] });
  const onOpenShare = jest.fn();
  const onOpenTask = jest.fn();
  await mount({ onOpenShare, onOpenTask });

  const row = await waitFor(() => screen.getByTestId('notification-row-ntf-9'));
  await act(async () => { fireEvent.press(row); });

  // The OWNER travels with it: a playlist is a name, and two members can both
  // have shared a "Roadtrip" with you.
  expect(onOpenShare).toHaveBeenCalledWith({
    kind: 'sharedPlaylist', id: 'Roadtrip', ownerId: 'u3', tab: 'Photos', label: 'Roadtrip',
  });
  expect(onOpenTask).not.toHaveBeenCalled();
});

test('a shared calendar goes to the planner, with nothing to open', async () => {
  mockApi.get.mockResolvedValue({
    success: true, unread: 0,
    notifications: [shared({ subjectType: 'all-tasks', subjectId: '*', subjectLabel: '', readAt: 1 })],
  });
  const onOpenShare = jest.fn();
  await mount({ onOpenShare });
  await act(async () => { fireEvent.press(screen.getByTestId('notification-row-ntf-9')); });
  expect(onOpenShare).toHaveBeenCalledWith(
    expect.objectContaining({ kind: null, tab: 'Tasks' }),
  );
});

// ── A finished download ─────────────────────────────────────────────────────
//
// Mark, 2026-12-27: "on notification of download finished, let the
// notifications show the thumbnail of what was downloaded and on click
// redirect to that notification element." Both halves are the media id the
// pond puts on the notice; what is pinned here is that the page asks about
// nothing else, and that a notice without an id is the row as it was.

/** A finished download as the pond sends it: no actor, and the media id. */
const fetched = (over = {}) => ({
  id: 'ntf-7', type: 'download', taskId: null, taskTitle: '', taskItemType: '', taskExists: false,
  actorId: null, actorName: '',
  subjectType: 'download', subjectId: 'm_blue', subjectLabel: 'Caribbean Blue',
  preview: '', createdAt: Date.now() - 10_000, readAt: 1, ...over,
});

/** The pond's answers: the list, then the vault lookup for the pictures. */
const serve = (notifications, items = []) => {
  mockApi.get.mockImplementation(async (path) => {
    if (path.startsWith('/media/by-ids')) return { success: true, items };
    return { success: true, unread: 0, notifications };
  });
};

test('a download row shows the picture of what it fetched, in one lookup', async () => {
  serve(
    [fetched(), fetched({ id: 'ntf-8', subjectId: 'm_flow', subjectLabel: 'Orinoco Flow' })],
    [
      { id: 'm_blue', type: 'audio', thumbnailUrl: '/api/media/thumbnails/m_blue.webp' },
      { id: 'm_flow', type: 'video', thumbnailLgUrl: '/api/media/thumbnails/m_flow-lg.webp' },
    ],
  );
  await mount();

  await waitFor(() => expect(screen.getByTestId('notification-thumb-ntf-7')).toBeTruthy());
  // Absolute, off the media origin: a thumbnailUrl starts with /api.
  expect(screen.getByTestId('notification-thumb-ntf-7').props.uri)
    .toBe('https://pond.test/api/media/thumbnails/m_blue.webp');
  // The big thumbnail when there is one — the same rule the notes timeline
  // and the message strip follow.
  expect(screen.getByTestId('notification-thumb-ntf-8').props.uri)
    .toBe('https://pond.test/api/media/thumbnails/m_flow-lg.webp');
  // BOTH ids in one request, and only the ids that are media.
  const lookups = mockApi.get.mock.calls.map((c) => c[0]).filter((p) => p.startsWith('/media/by-ids'));
  expect(lookups).toHaveLength(1);
  expect(lookups[0]).toContain(encodeURIComponent('m_blue,m_flow'));
});

test('a download row with no picture keeps the avatar and still opens', async () => {
  // The pond answered, with no thumbnail of its own.
  serve([fetched()], [{ id: 'm_blue', type: 'video', thumbnailUrl: null }]);
  const onOpenShare = jest.fn();
  await mount({ onOpenShare });

  await waitFor(() => expect(screen.getByText('Download finished')).toBeTruthy());
  expect(screen.queryByTestId('notification-thumb-ntf-7')).toBeNull();
  await act(async () => { fireEvent.press(screen.getByTestId('notification-row-ntf-7')); });
  expect(onOpenShare).toHaveBeenCalled();
});

test('tapping it hands the vault the item, by id, with no owner', async () => {
  serve([fetched()], [{ id: 'm_blue', type: 'video', thumbnailUrl: '/api/media/thumbnails/m_blue.webp' }]);
  const onOpenShare = jest.fn();
  const onOpenTask = jest.fn();
  await mount({ onOpenShare, onOpenTask });

  await act(async () => { fireEvent.press(await waitFor(() => screen.getByTestId('notification-row-ntf-7'))); });
  // The vault resolves the id and opens the item on its board. No owner: a
  // downloaded row is your own, and the id is the whole address.
  expect(onOpenShare).toHaveBeenCalledWith({
    kind: 'media', id: 'm_blue', ownerId: '', tab: 'Photos', label: 'Caribbean Blue',
  });
  // It is not a task, and must never be looked up as one.
  expect(onOpenTask).not.toHaveBeenCalled();
});

test('without an id it is the row it always was: no lookup, no tap', async () => {
  // The phone ships ahead of the pond. A notice from a server that has not
  // been deployed yet carries no media id at all — and neither does a
  // download that FAILED, which never became a row to show or open.
  serve([fetched({ subjectId: null }), fetched({ id: 'ntf-6', subjectType: 'download-failed', subjectId: null })]);
  const onOpenShare = jest.fn();
  await mount({ onOpenShare });

  await waitFor(() => expect(screen.getByText('Download failed')).toBeTruthy());
  expect(mockApi.get.mock.calls.map((c) => c[0]).some((p) => p.startsWith('/media/by-ids'))).toBe(false);
  expect(screen.queryByTestId('notification-thumb-ntf-7')).toBeNull();
  await act(async () => { fireEvent.press(screen.getByTestId('notification-row-ntf-7')); });
  expect(onOpenShare).not.toHaveBeenCalled();
});

test('a kind this build has never heard of is a row that only tells you', async () => {
  // The pond ships ahead of the phone. The sentence still reads; the tap does
  // nothing rather than landing somewhere wrong.
  mockApi.get.mockResolvedValue({
    success: true, unread: 0,
    notifications: [shared({ subjectType: 'wormhole', subjectLabel: 'X', readAt: 1 })],
  });
  const onOpenShare = jest.fn();
  await mount({ onOpenShare });
  await waitFor(() => expect(screen.getByText('Bea shared an item with you')).toBeTruthy());
  await act(async () => { fireEvent.press(screen.getByTestId('notification-row-ntf-9')); });
  expect(onOpenShare).not.toHaveBeenCalled();
});
