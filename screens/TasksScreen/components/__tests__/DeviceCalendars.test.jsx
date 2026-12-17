import React from 'react';
import { Linking } from 'react-native';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';

jest.mock('../../../../utils/haptics', () => ({ tapHaptic: jest.fn() }));
jest.mock('expo-constants', () => ({ __esModule: true, default: { deviceName: "Ana's iPhone" } }));
const mockTheme = { colors: { accent: '#1F8A9B', textPrimary: '#fff', textSecondary: '#ccc', textTertiary: '#999', textMuted: '#777', surfaceElevated: '#222', border: '#333' } };
jest.mock('../../../../context/ThemeContext', () => ({ useTheme: () => ({ theme: mockTheme }) }));
const mockApi = { put: jest.fn() };
let mockConnected = true;
jest.mock('../../../../context/ServerContext', () => ({ useServer: () => ({ api: mockApi, isConnected: mockConnected }) }));

const mockPhone = { status: 'granted', chosen: [], calendars: [], asked: 0, sync: null, syncs: [] };
jest.mock('../../../../services/deviceCalendars', () => ({
  MAX_CHOSEN: 40,
  calendarAccess: async () => ({ status: mockPhone.status, canAskAgain: true }),
  askCalendarAccess: async () => { mockPhone.asked += 1; mockPhone.status = 'granted'; return { status: 'granted', canAskAgain: true }; },
  listDeviceCalendars: async () => mockPhone.calendars,
  loadDeviceCalendarPrefs: async () => ({ deviceId: 'ph-1', chosen: mockPhone.chosen, declared: false, lastSyncAt: null, lastError: '' }),
  chooseDeviceCalendars: async (ids) => { mockPhone.chosen = ids; return { chosen: ids }; },
  syncDeviceCalendars: (api, opts) => { mockPhone.syncs.push(opts); return mockPhone.sync ? mockPhone.sync() : Promise.resolve({ ok: true, calendars: mockPhone.chosen.length, sent: 1, skipped: 0, events: 12 }); },
}));

import DeviceCalendars, { syncLine } from '../DeviceCalendars';

/**
 * Settings, Calendar, "Calendars from this phone".
 *
 * Mark, 2026-12-16. The rules that fail silently: the system's question is
 * asked only by a tap here, a choice is kept at once and sent behind it, and
 * a build that cannot read calendars shows no row at all.
 */
const WORK = { id: 'cal-work', name: 'Work', account: 'Exchange', color: '#1E88E5' };
const HOME = { id: 'cal-home', name: 'Home', account: 'iCloud', color: '#43A047' };
const status = () => screen.getByTestId('device-calendars-status').props.children;

beforeEach(() => {
  Object.assign(mockPhone, { status: 'granted', chosen: [], calendars: [WORK, HOME], asked: 0, sync: null, syncs: [] });
  mockConnected = true;
});
afterEach(() => jest.restoreAllMocks());

test('draws nothing at all on a build that cannot read calendars', async () => {
  mockPhone.status = 'unavailable';
  await render(<DeviceCalendars />);
  await act(async () => {});
  expect(screen.queryByText('Calendars from this phone')).toBeNull();
});

test('before the permission: one key, and the system is asked only when it is pressed', async () => {
  mockPhone.status = 'undetermined';
  await render(<DeviceCalendars />);
  await waitFor(() => expect(screen.getByTestId('device-calendars-allow')).toBeTruthy());
  expect(mockPhone.asked).toBe(0);
  expect(screen.queryByTestId('device-calendar-cal-work')).toBeNull();
  await fireEvent.press(screen.getByTestId('device-calendars-allow'));
  await waitFor(() => expect(screen.getByTestId('device-calendar-cal-work')).toBeTruthy());
  expect(mockPhone.asked).toBe(1);
  expect(mockPhone.syncs).toEqual([]);                  // allowing sends nothing: nothing is chosen yet
});

test('refused: says so and offers the phone\'s Settings, with no switches', async () => {
  mockPhone.status = 'denied';
  const open = jest.spyOn(Linking, 'openSettings').mockResolvedValue();
  await render(<DeviceCalendars />);
  await waitFor(() => expect(screen.getByTestId('device-calendars-settings')).toBeTruthy());
  expect(screen.queryByTestId('device-calendar-cal-work')).toBeNull();
  await fireEvent.press(screen.getByTestId('device-calendars-settings'));
  expect(open).toHaveBeenCalled();
});

test('lists the phone\'s calendars by account, each with a switch that says what it is', async () => {
  mockPhone.chosen = ['cal-home'];
  await render(<DeviceCalendars />);
  await waitFor(() => expect(screen.getByTestId('device-calendar-cal-work')).toBeTruthy());
  expect(screen.getByText('Exchange')).toBeTruthy();
  expect(screen.getByText('iCloud')).toBeTruthy();
  expect(screen.getByTestId('device-calendar-cal-work').props.value).toBe(false);
  expect(screen.getByTestId('device-calendar-cal-home').props.value).toBe(true);
  expect(screen.getByTestId('device-calendar-cal-home').props.accessibilityLabel).toBe('Home, iCloud, shown');
  expect(screen.getByTestId('device-calendar-cal-work').props.accessibilityLabel).toBe('Work, Exchange, not shown');
});

test('choosing a calendar flips its switch at once, keeps the choice, and sends behind it', async () => {
  let finish;
  mockPhone.sync = () => new Promise((resolve) => { finish = resolve; });
  await render(<DeviceCalendars />);
  await waitFor(() => expect(screen.getByTestId('device-calendar-cal-work')).toBeTruthy());
  await fireEvent(screen.getByTestId('device-calendar-cal-work'), 'valueChange', true);
  expect(screen.getByTestId('device-calendar-cal-work').props.value).toBe(true);     // before anything was sent
  await waitFor(() => expect(mockPhone.syncs.length).toBe(1));
  expect(mockPhone.chosen).toEqual(['cal-work']);
  expect(mockPhone.syncs[0]).toEqual({ deviceName: "Ana's iPhone" });
  expect(status()).toBe('Sending to your pond…');
  await act(async () => { finish({ ok: true, calendars: 1, sent: 1, skipped: 0, events: 12 }); });
  await waitFor(() => expect(status()).toBe('12 events on your pond, from 1 calendar.'));

  // Unchoosing it is the same, the other way.
  mockPhone.sync = null;
  await fireEvent(screen.getByTestId('device-calendar-cal-work'), 'valueChange', false);
  await waitFor(() => expect(mockPhone.chosen).toEqual([]));
  await waitFor(() => expect(status()).toBe('Nothing is brought in from this phone.'));
});

test('a choice made while the pond cannot be reached is kept, and says it will be sent later', async () => {
  mockConnected = false;
  await render(<DeviceCalendars />);
  await waitFor(() => expect(screen.getByTestId('device-calendar-cal-home')).toBeTruthy());
  await fireEvent(screen.getByTestId('device-calendar-cal-home'), 'valueChange', true);
  await waitFor(() => expect(mockPhone.chosen).toEqual(['cal-home']));
  expect(mockPhone.syncs).toEqual([]);
  await waitFor(() => expect(status()).toBe('Could not reach your pond. It is sent the next time the app is opened.'));
  expect(screen.getByTestId('device-calendar-cal-home').props.value).toBe(true);
});

test('the line under the list, case by case', () => {
  const now = 1_800_000_000_000;
  expect(syncLine({ busy: true })).toBe('Sending to your pond…');
  expect(syncLine({ result: { ok: false, reason: 'no-access' }, chosenCount: 1 })).toBe('Calendar access is off, so nothing was sent.');
  expect(syncLine({ result: { ok: false, reason: 'failed' }, chosenCount: 1 })).toBe('Could not reach your pond. It is sent the next time the app is opened.');
  expect(syncLine({ chosenCount: 0 })).toBe('Nothing is brought in from this phone.');
  expect(syncLine({ result: { ok: true, events: 1, calendars: 2 }, chosenCount: 2 })).toBe('1 event on your pond, from 2 calendars.');
  expect(syncLine({ prefs: { lastError: 'x' }, chosenCount: 1 })).toBe('The last sending did not reach your pond. It is tried again when the app is opened.');
  expect(syncLine({ prefs: { lastSyncAt: now - 5 * 60000 }, chosenCount: 1, now })).toBe('Sent 5 min ago.');
  expect(syncLine({ prefs: { lastSyncAt: now - 3 * 3600000 }, chosenCount: 1, now })).toBe('Sent 3 h ago.');
  expect(syncLine({ prefs: {}, chosenCount: 1 })).toBe('Not sent yet.');
});
