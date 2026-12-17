// Events from other calendars, read from the pond for the planner.
//
// What is pinned: it is never blank until a refresh (it re-reads on reach, on
// a ping, on coming back to the front), it shows the last answer while
// offline, an old pond that has no such route costs nothing, and one person's
// kept answer is never shown to another.
import { renderHook, act } from '@testing-library/react-native';
import { AppState } from 'react-native';

const mockStore = new Map();
let mockToken = 'tok-ana';
let mockVersion = 0;
jest.mock('@react-native-async-storage/async-storage', () => ({
  getItem: jest.fn((k) => Promise.resolve(mockStore.has(k) ? mockStore.get(k) : null)),
  setItem: jest.fn((k, v) => { mockStore.set(k, v); return Promise.resolve(); }),
}));
jest.mock('../../../../context/ServerContext', () => ({ getApiAuthToken: () => mockToken }));
jest.mock('../../../../context/DownloadsContext', () => ({ useSyncSignals: () => ({ calendarsVersion: mockVersion }) }));

import useImportedEvents from '../useImportedEvents';

const WORK = { id: 'cs_work', kind: 'device', name: 'Work', account: 'Exchange', color: '#1e88e5' };
const day = new Date();
const today = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`;
const answer = (titles) => ({
  success: true, sources: [WORK], more: false,
  events: titles.map((title, i) => ({ id: `ie_${i}`, sourceId: 'cs_work', title, allDay: true, startDate: today, endDate: today })),
});
const makeApi = (first = answer(['Offsite'])) => {
  let next = first;
  const api = { get: jest.fn(async () => { if (next instanceof Error) throw next; return next; }) };
  api.answers = (value) => { next = value; };
  return api;
};
const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
let appStateListener = null;

beforeEach(() => {
  mockStore.clear();
  mockToken = 'tok-ana';
  mockVersion = 0;
  appStateListener = null;
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_e, fn) => { appStateListener = fn; return { remove: jest.fn() }; });
});
afterEach(() => jest.restoreAllMocks());

test('reads the planner\'s stretch from the pond and hands back calendar rows', async () => {
  const api = makeApi();
  const hook = await renderHook(() => useImportedEvents(api, true));
  await flush();
  expect(api.get).toHaveBeenCalledTimes(1);
  expect(api.get.mock.calls[0][0]).toMatch(/^\/calendars\/events\?start=\d+&end=\d+$/);
  expect(hook.result.current.items.map((i) => [i.title, i.dueDate, i.imported, i.itemType])).toEqual([['Offsite', today, true, 'event']]);
  expect(hook.result.current.sources).toEqual([WORK]);
});

test('asks for nothing while the pond is not reached, and reads when it is', async () => {
  const api = makeApi();
  const hook = await renderHook(({ on }) => useImportedEvents(api, on), { initialProps: { on: false } });
  await flush();
  expect(api.get).not.toHaveBeenCalled();
  await hook.rerender({ on: true });
  await flush();
  expect(api.get).toHaveBeenCalledTimes(1);
  expect(hook.result.current.items.length).toBe(1);
});

test('re-reads when the pond says a calendar changed', async () => {
  const api = makeApi();
  const hook = await renderHook(() => useImportedEvents(api, true));
  await flush();
  api.answers(answer(['Offsite', 'Review']));
  mockVersion = 1;
  await hook.rerender();
  await flush();
  expect(api.get).toHaveBeenCalledTimes(2);
  expect(hook.result.current.items.map((i) => i.title)).toEqual(['Offsite', 'Review']);
});

test('coming back to the front asks again, but not twice in a breath', async () => {
  const api = makeApi();
  await renderHook(() => useImportedEvents(api, true));
  await flush();
  await act(async () => { appStateListener('active'); });
  await flush();
  expect(api.get).toHaveBeenCalledTimes(1);          // just read: folded
  const realNow = Date.now;
  jest.spyOn(Date, 'now').mockImplementation(() => realNow() + 60000);
  await act(async () => { appStateListener('background'); appStateListener('active'); });
  await flush();
  expect(api.get).toHaveBeenCalledTimes(2);
});

test('shows the last answer while the pond cannot be reached, and keeps it when a read fails', async () => {
  const api = makeApi();
  const first = await renderHook(() => useImportedEvents(api, true));
  await flush();
  await first.unmount();

  // Next launch, offline: what was kept is drawn.
  const offline = await renderHook(() => useImportedEvents(makeApi(), false));
  await flush();
  expect(offline.result.current.items.map((i) => i.title)).toEqual(['Offsite']);
  await offline.unmount();

  // A pond from before this route existed: the read fails, nothing is lost and nothing throws.
  const old = makeApi(new Error('API Error 404: Cannot GET /api/calendars/events'));
  const hook = await renderHook(() => useImportedEvents(old, true));
  await flush();
  expect(old.get).toHaveBeenCalledTimes(1);
  expect(hook.result.current.items.map((i) => i.title)).toEqual(['Offsite']);
});

test('one person\'s kept calendar is never shown to another', async () => {
  const api = makeApi();
  const ana = await renderHook(() => useImportedEvents(api, true));
  await flush();
  await ana.unmount();
  mockToken = 'tok-ben';
  const ben = await renderHook(() => useImportedEvents(makeApi(), false));
  await flush();
  expect(ben.result.current.items).toEqual([]);
});
