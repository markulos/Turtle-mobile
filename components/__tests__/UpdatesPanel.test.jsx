/**
 * The update LOG: every update the pond has built, newest first, each with the
 * publish message under it saying what was updated — collapsed to the last few
 * behind a More info key.
 *
 * The message only exists on the pond (the Expo manifest carries the protocol
 * fields and the app config, never the note), so the log is fed by
 * GET /mobile-updates/status, not by the native module.
 */
import React from 'react';
import { Alert } from 'react-native';
import { render, fireEvent, within, waitFor } from '@testing-library/react-native';
import UpdatesPanel from '../UpdatesPanel';

jest.mock('react-native-vector-icons/MaterialCommunityIcons', () => 'Icon');
jest.mock('expo-constants', () => ({ expoConfig: { version: '1.0.0' } }));
jest.mock('../../utils/haptics', () => ({ tapHaptic: jest.fn() }));
jest.mock('expo-updates', () => ({
  isEnabled: true,
  isEmbeddedLaunch: false,
  updateId: 'DA6F6A56-C0CF-4836-BD93-5D6A4736C6FE',
  createdAt: new Date('2026-09-16T14:02:00Z'),
  channel: 'preview',
  runtimeVersion: '057c3e34830ffbe48f29d13228b1201a6bf32f0d',
  checkForUpdateAsync: jest.fn(() => Promise.resolve({ isAvailable: false })),
  getExtraParamsAsync: jest.fn(() => Promise.resolve({ 'turtle-channel': 'preview' })),
}));
jest.mock('../../context/ThemeContext', () => ({
  useTheme: () => ({
    theme: {
      mode: 'light',
      colors: {
        background: '#fff', surface: '#F5F5F5', surfaceElevated: '#EEE',
        textPrimary: '#000', textSecondary: '#555', textTertiary: '#888',
        border: '#DDD', accentSuccess: '#22C55E', accentInfo: '#3B82F6', accentWarning: '#F59E0B',
      },
    },
  }),
}));

const UPDATES = [
  { id: '4ca5956c-1918-4512-a3fa-53c2cd5fdf30', createdAt: '2026-09-17T09:00:00Z', provenance: { message: 'Light mode gets depth' } },
  { id: 'bce74a27-97e8-49ee-8027-dbe0848ec33d', createdAt: '2026-09-17T08:00:00Z', provenance: { message: 'Every placeholder is Figtree now' } },
  { id: '04129341-08f3-4f3c-baf4-f5dfb1abbf4e', createdAt: '2026-09-16T23:00:00Z', provenance: { message: 'Task finder matches the board search' } },
  { id: 'da6f6a56-c0cf-4836-bd93-5d6a4736c6fe', createdAt: '2026-09-16T14:02:00Z', provenance: { message: 'Task detail on the sheet shell' } },
  { id: '1a464e4d-1111-2222-3333-444444444444', createdAt: '2026-09-15T10:00:00Z', provenance: {} },
];
const STATUS = {
  success: true,
  signing: true,
  channels: {
    preview: { current: '4ca5956c-1918-4512-a3fa-53c2cd5fdf30', history: ['a', 'b'] },
    production: { current: '04129341-08f3-4f3c-baf4-f5dfb1abbf4e', history: ['a', 'b'] },
  },
  updates: UPDATES,
};
const mockApi = { get: jest.fn(() => Promise.resolve(STATUS)), post: jest.fn() };
jest.mock('../../context/ServerContext', () => ({
  useServer: () => ({ api: mockApi, isConnected: true }),
}));

// Under jest `__DEV__` is true, which the panel reads as a development client
// — the one build where updates do not apply and it offers nothing at all.
// This suite is about a real build.
const realDev = global.__DEV__;
beforeAll(() => { global.__DEV__ = false; });
afterAll(() => { global.__DEV__ = realDev; });

const open = async () => {
  const view = await render(<UpdatesPanel />);
  // Let the status fetch land.
  await view.findByTestId('updates-log');
  return view;
};

describe('the update log', () => {
  test('shows the last three, each with what it changed', async () => {
    const view = await open();
    expect(view.getByText('Light mode gets depth')).toBeTruthy();
    expect(view.getByText('Every placeholder is Figtree now')).toBeTruthy();
    expect(view.getByText('Task finder matches the board search')).toBeTruthy();
    // The fourth is behind More info.
    expect(view.queryByText('Task detail on the sheet shell')).toBeNull();
  });

  test('More info opens the rest, and says how many that is', async () => {
    const view = await open();
    const more = view.getByTestId('updates-log-more');
    expect(more).toBeTruthy();
    expect(view.getByText('More info · 2 more')).toBeTruthy();
    await fireEvent.press(more);
    expect(view.getByText('Task detail on the sheet shell')).toBeTruthy();
    expect(view.getByText('Show less')).toBeTruthy();
  });

  test('an update with no publish message still says something', async () => {
    const view = await open();
    await fireEvent.press(view.getByTestId('updates-log-more'));
    expect(view.getByText('No description given.')).toBeTruthy();
  });

  test('marks the one this phone is RUNNING, and each channel head', async () => {
    const view = await open();
    await fireEvent.press(view.getByTestId('updates-log-more'));
    // Asserted INSIDE each row: "preview" also names a channel in the releases
    // block above and in the facts line, so a bare text query is ambiguous.
    // iOS reports updateId upper-cased while the pond stores it lower — the
    // tag still has to land on the right row.
    expect(within(view.getByTestId('updates-log-da6f6a56')).getByText('running')).toBeTruthy();
    expect(within(view.getByTestId('updates-log-4ca5956c')).getByText('preview')).toBeTruthy();
    expect(within(view.getByTestId('updates-log-04129341')).getByText('production')).toBeTruthy();
    // And not on the wrong one.
    expect(within(view.getByTestId('updates-log-bce74a27')).queryByText('running')).toBeNull();
  });
});

/**
 * Going back to an older version: tap a row, "Use this version", say who gets
 * it. The pond re-issues the old update as a new one — a phone refuses
 * anything older than what it runs — so the request is POST /reissue, never a
 * pointer move onto the old id.
 */
describe('going back to an older version', () => {
  const RUNTIME = '057c3e34830ffbe48f29d13228b1201a6bf32f0d';
  // Production's head here is a RE-ISSUE of 04129341 — the state the pond is in
  // after someone has already gone back once.
  const REISSUE = 'eeee5555-0000-4000-8000-000000000000';
  const CAN = {
    ...STATUS,
    can: { reissue: true },
    channels: {
      preview: { current: '4ca5956c-1918-4512-a3fa-53c2cd5fdf30', history: ['a', 'b'] },
      production: { current: REISSUE, history: ['a', 'b'] },
    },
    updates: [
      { id: REISSUE, createdAt: '2026-09-17T10:00:00Z', runtimeVersion: RUNTIME, platform: 'ios', provenance: { message: 'Back to 04129341: Task finder matches the board search', reissueOf: { id: '04129341-08f3-4f3c-baf4-f5dfb1abbf4e' } } },
      ...UPDATES.slice(0, 4).map((u) => ({ ...u, runtimeVersion: RUNTIME, platform: 'ios' })),
      { ...UPDATES[4], runtimeVersion: 'ffffffffffffffffffffffffffffffffffffffff', platform: 'ios' },
    ],
  };
  let alert;
  beforeEach(() => {
    mockApi.get.mockImplementation(() => Promise.resolve(CAN));
    mockApi.post.mockReset();
    mockApi.post.mockImplementation(() => Promise.resolve({ success: true }));
    alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  });
  afterEach(() => {
    alert.mockRestore();
    mockApi.get.mockImplementation(() => Promise.resolve(STATUS));
  });

  const openAll = async () => {
    const view = await open();
    await fireEvent.press(view.getByTestId('updates-log-more'));
    return view;
  };
  const keys = () => alert.mock.calls[alert.mock.calls.length - 1][2];

  test('a pond that cannot re-issue shows a log, not keys that lead nowhere', async () => {
    mockApi.get.mockImplementation(() => Promise.resolve(STATUS));
    const view = await open();
    expect(view.queryByTestId('updates-log-hint')).toBeNull();
    expect(view.queryByTestId('updates-log-row-4ca5956c')).toBeNull();
    expect(view.getByText('Light mode gets depth')).toBeTruthy();
  });

  test('tapping a version opens its one option, and tapping it again puts it away', async () => {
    const view = await openAll();
    expect(view.getByTestId('updates-log-hint')).toBeTruthy();
    expect(view.queryByText('Use this version')).toBeNull();
    await fireEvent.press(view.getByTestId('updates-log-row-bce74a27'));
    expect(view.getByTestId('updates-log-use-bce74a27')).toBeTruthy();
    // One row at a time.
    await fireEvent.press(view.getByTestId('updates-log-row-da6f6a56'));
    expect(view.queryByTestId('updates-log-use-bce74a27')).toBeNull();
    expect(view.getByTestId('updates-log-use-da6f6a56')).toBeTruthy();
    await fireEvent.press(view.getByTestId('updates-log-row-da6f6a56'));
    expect(view.queryByText('Use this version')).toBeNull();
  });

  test('"Use this version" asks who gets it, then has the pond RE-ISSUE that update', async () => {
    const view = await openAll();
    await fireEvent.press(view.getByTestId('updates-log-row-bce74a27'));
    await fireEvent.press(view.getByTestId('updates-log-use-bce74a27'));

    expect(alert).toHaveBeenCalledTimes(1);
    const [title, message] = alert.mock.calls[0];
    expect(title).toBe('Go back to bce74a27?');
    expect(message).toMatch(/Every placeholder is Figtree now/);
    expect(keys().map((k) => k.text)).toEqual(['Everyone (production)', 'Preview phones only', 'Cancel']);
    // Nothing is sent by asking.
    expect(mockApi.post).not.toHaveBeenCalled();

    const before = mockApi.get.mock.calls.length;
    await keys()[0].onPress();
    expect(mockApi.post).toHaveBeenCalledTimes(1);
    expect(mockApi.post).toHaveBeenCalledWith('/mobile-updates/reissue', {
      updateId: 'bce74a27-97e8-49ee-8027-dbe0848ec33d', channel: 'production',
    });
    // The row closes, and the log is read again so the new head shows.
    await waitFor(() => expect(mockApi.get.mock.calls.length).toBeGreaterThan(before));
    await waitFor(() => expect(view.queryByText('Use this version')).toBeNull());
  });

  test('the preview key sends it to preview only', async () => {
    const view = await openAll();
    await fireEvent.press(view.getByTestId('updates-log-row-bce74a27'));
    await fireEvent.press(view.getByTestId('updates-log-use-bce74a27'));
    await keys()[1].onPress();
    expect(mockApi.post).toHaveBeenCalledWith('/mobile-updates/reissue', {
      updateId: 'bce74a27-97e8-49ee-8027-dbe0848ec33d', channel: 'preview',
    });
  });

  test('a channel already on that build is not offered — even when it got there by a re-issue', async () => {
    const view = await openAll();
    // Production's head is a re-issue OF 04129341: offering it production
    // again would file a second copy of what production already serves.
    await fireEvent.press(view.getByTestId('updates-log-row-04129341'));
    await fireEvent.press(view.getByTestId('updates-log-use-04129341'));
    expect(keys().map((k) => k.text)).toEqual(['Preview phones only', 'Cancel']);
    // And the preview head can only go to production.
    await fireEvent.press(view.getByTestId('updates-log-row-4ca5956c'));
    await fireEvent.press(view.getByTestId('updates-log-use-4ca5956c'));
    expect(keys().map((k) => k.text)).toEqual(['Everyone (production)', 'Cancel']);
  });

  test('an update made for another app build says so instead of offering a key that would do nothing', async () => {
    const view = await openAll();
    await fireEvent.press(view.getByTestId('updates-log-row-1a464e4d'));
    expect(view.queryByTestId('updates-log-use-1a464e4d')).toBeNull();
    expect(view.getByTestId('updates-log-why-1a464e4d').props.children).toMatch(/different app build/);
  });

  test('a refusal from the pond is shown in the pond\'s own words', async () => {
    mockApi.post.mockImplementation(() => Promise.reject(new Error(
      'API Error 409: {"success":false,"error":"OTHER_BUILD","message":"no phone on production could take it"}',
    )));
    const view = await openAll();
    await fireEvent.press(view.getByTestId('updates-log-row-bce74a27'));
    await fireEvent.press(view.getByTestId('updates-log-use-bce74a27'));
    await keys()[0].onPress();
    expect(alert).toHaveBeenLastCalledWith('Could not go back', 'no phone on production could take it');
  });
});
