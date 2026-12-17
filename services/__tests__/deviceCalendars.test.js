const mockStore = new Map();
const mockPhone = {
  status: 'granted', canAskAgain: true,
  calendars: [], events: {}, asked: 0, read: [],
};

jest.mock('@react-native-async-storage/async-storage', () => ({
  __esModule: true,
  default: {
    getItem: async (k) => (mockStore.has(k) ? mockStore.get(k) : null),
    setItem: async (k, v) => { mockStore.set(k, v); },
  },
}));
// virtual: the module is added by the next native build; these tests do not need it installed.
jest.mock('expo-calendar', () => ({
  EntityTypes: { EVENT: 'event', REMINDER: 'reminder' },
  getCalendarPermissionsAsync: async () => ({ status: mockPhone.status, canAskAgain: mockPhone.canAskAgain }),
  requestCalendarPermissionsAsync: async () => { mockPhone.asked += 1; return { status: mockPhone.status, canAskAgain: mockPhone.canAskAgain }; },
  getCalendarsAsync: async () => mockPhone.calendars,
  getEventsAsync: async (ids, start, end) => { mockPhone.read.push({ ids, start, end }); return mockPhone.events[ids[0]] || []; },
}), { virtual: true });

const load = () => { jest.resetModules(); return require('../deviceCalendars'); };

/**
 * The phone's own calendars, sent to the pond.
 *
 * Mark, 2026-12-16: "Go with B" (import the calendars the phone already
 * has). What can go wrong silently is all here: a day that moves because the
 * two systems mean different things by an all-day time, a calendar that keeps
 * being sent when nothing changed, one that stays on the pond after it was
 * unchosen, and a permission asked without a tap.
 */
const WORK = { id: 'cal-work', title: 'Work', color: '#1E88E5', entityType: 'event', source: { name: 'Exchange' } };
const HOME = { id: 'cal-home', title: 'Home', color: '#43A047', entityType: 'event', source: { name: 'iCloud' } };
const TODO = { id: 'cal-rem', title: 'Reminders', entityType: 'reminder', source: { name: 'iCloud' } };
const NOW = new Date(2026, 11, 14, 10, 0).getTime();
const standup = { id: 'e1', title: 'Stand-up', startDate: new Date(2026, 11, 14, 9, 0).toISOString(), endDate: new Date(2026, 11, 14, 9, 30).toISOString(), allDay: false, location: 'Room 4', notes: '', status: 'confirmed' };

/** A pond that remembers what it was sent, and answers with each calendar's last hash like the real one. */
function makeApi() {
  const calls = [];
  const hashes = new Map();
  let fail = null;
  return {
    calls,
    failWith: (e) => { fail = e; },
    put: async (path, body) => {
      calls.push({ path, body });
      if (fail) throw fail;
      const events = /\/calendars\/([^/]+)\/events$/.exec(path);
      if (events) { hashes.set(decodeURIComponent(events[1]), body.hash); return { success: true, kept: body.events.length }; }
      return { success: true, sources: body.calendars.map((c) => ({ externalId: c.id, hash: hashes.get(c.id) || '' })) };
    },
  };
}

beforeEach(() => {
  mockStore.clear();
  Object.assign(mockPhone, { status: 'granted', canAskAgain: true, calendars: [WORK, HOME, TODO], events: { 'cal-work': [standup] }, asked: 0, read: [] });
});

describe('what the phone has', () => {
  it('lists event calendars by account then name, never the reminder lists', async () => {
    const { listDeviceCalendars } = load();
    expect(await listDeviceCalendars()).toEqual([
      { id: 'cal-work', name: 'Work', account: 'Exchange', color: '#1E88E5' },
      { id: 'cal-home', name: 'Home', account: 'iCloud', color: '#43A047' },
    ]);
  });

  it('reports the permission without asking; asking happens only when told to', async () => {
    const { calendarAccess, askCalendarAccess } = load();
    mockPhone.status = 'undetermined';
    expect(await calendarAccess()).toEqual({ status: 'undetermined', canAskAgain: true });
    expect(mockPhone.asked).toBe(0);
    mockPhone.status = 'granted';
    expect((await askCalendarAccess()).status).toBe('granted');
    expect(mockPhone.asked).toBe(1);
  });
});

describe('normalizeEvent', () => {
  it('sends a timed event as two moments, and names an occurrence by its id and its start', () => {
    const { normalizeEvent } = load();
    const e = normalizeEvent(standup, 'ios');
    expect(e).toEqual({ uid: `e1@${standup.startDate}`, title: 'Stand-up', location: 'Room 4', notes: '', url: '', status: 'confirmed', allDay: false, start: new Date(standup.startDate).getTime(), end: new Date(standup.endDate).getTime() });
    const next = normalizeEvent({ ...standup, startDate: new Date(2026, 11, 15, 9, 0).toISOString(), endDate: new Date(2026, 11, 15, 9, 30).toISOString() }, 'ios');
    expect(next.uid).not.toBe(e.uid);
  });

  it('sends an all-day event as dates: iOS means local days, ending at the last second of the last one', () => {
    const { normalizeEvent } = load();
    const e = normalizeEvent({ id: 'd1', title: 'Offsite', allDay: true, startDate: new Date(2026, 11, 16, 0, 0, 0), endDate: new Date(2026, 11, 17, 23, 59, 59) }, 'ios');
    expect([e.allDay, e.startDate, e.endDate, 'start' in e]).toEqual([true, '2026-12-16', '2026-12-17', false]);
  });

  it('sends an all-day event as dates: Android means UTC days, ending at the midnight after', () => {
    const { normalizeEvent } = load();
    const e = normalizeEvent({ id: 'd2', title: 'Birthday', allDay: true, startDate: '2026-12-16T00:00:00.000Z', endDate: '2026-12-17T00:00:00.000Z' }, 'android');
    expect([e.startDate, e.endDate]).toEqual(['2026-12-16', '2026-12-16']);
    const two = normalizeEvent({ id: 'd3', allDay: true, startDate: '2026-12-31T00:00:00.000Z', endDate: '2027-01-02T00:00:00.000Z' }, 'android');
    expect([two.startDate, two.endDate]).toEqual(['2026-12-31', '2027-01-01']);
  });

  it('drops what has no usable time, and repairs an end before the start', () => {
    const { normalizeEvent } = load();
    expect(normalizeEvent(null)).toBeNull();
    expect(normalizeEvent({ title: 'no id', startDate: standup.startDate })).toBeNull();
    expect(normalizeEvent({ id: 'x', startDate: 'whenever' })).toBeNull();
    const e = normalizeEvent({ id: 'x', startDate: standup.endDate, endDate: standup.startDate, status: 'canceled' }, 'ios');
    expect([e.end, e.status]).toEqual([e.start, 'cancelled']);
  });
});

describe('hashOf', () => {
  it('is the same for the same events and different for a changed one', () => {
    const { hashOf } = load();
    const a = hashOf({ list: [{ uid: 'a', title: 'One' }] });
    expect(a).toMatch(/^[0-9a-f]{32}$/);
    expect(hashOf({ list: [{ uid: 'a', title: 'One' }] })).toBe(a);
    expect(hashOf({ list: [{ uid: 'a', title: 'Two' }] })).not.toBe(a);
    expect(hashOf({ list: [] })).not.toBe(a);
  });
});

describe('syncDeviceCalendars', () => {
  it('does nothing at all until a calendar is chosen: no question, no reading, no request', async () => {
    const { syncDeviceCalendars } = load();
    const api = makeApi();
    expect(await syncDeviceCalendars(api, { now: NOW })).toMatchObject({ ok: true, reason: 'nothing-chosen' });
    expect([api.calls.length, mockPhone.read.length, mockPhone.asked]).toEqual([0, 0, 0]);
  });

  it('names the chosen calendars to the pond, then sends each one\'s events for the planner\'s stretch', async () => {
    const { chooseDeviceCalendars, syncDeviceCalendars, loadDeviceCalendarPrefs } = load();
    const api = makeApi();
    await chooseDeviceCalendars(['cal-work', 'cal-home']);
    const done = await syncDeviceCalendars(api, { deviceName: "Ana's iPhone", now: NOW });
    expect(done).toEqual({ ok: true, calendars: 2, sent: 2, skipped: 0, events: 1 });
    const prefs = await loadDeviceCalendarPrefs();
    expect(prefs.deviceId).toMatch(/^ph-[0-9a-f]{20}$/);
    expect(api.calls[0]).toEqual({
      path: `/calendars/device/${prefs.deviceId}`,
      body: { deviceName: "Ana's iPhone", calendars: [
        { id: 'cal-work', name: 'Work', account: 'Exchange', color: '#1E88E5' },
        { id: 'cal-home', name: 'Home', account: 'iCloud', color: '#43A047' },
      ] },
    });
    expect(api.calls[1].path).toBe(`/calendars/device/${prefs.deviceId}/calendars/cal-work/events`);
    expect(api.calls[1].body.events.map((e) => e.title)).toEqual(['Stand-up']);
    expect(api.calls[1].body.hash).toMatch(/^[0-9a-f]{32}$/);
    expect(api.calls[2].body.events).toEqual([]);
    // Whole local days around today.
    const { start, end } = api.calls[1].body.window;
    expect([new Date(start).getHours(), Math.round((end - start) / 86400000)]).toEqual([0, 390]);
    expect([prefs.declared, prefs.lastSyncAt, prefs.lastError]).toEqual([true, NOW, '']);
  });

  it('does not send a calendar again when nothing in it changed, and sends it when something did', async () => {
    const { chooseDeviceCalendars, syncDeviceCalendars } = load();
    const api = makeApi();
    await chooseDeviceCalendars(['cal-work']);
    await syncDeviceCalendars(api, { now: NOW });
    const again = await syncDeviceCalendars(api, { now: NOW + 60000 });
    expect([again.sent, again.skipped]).toEqual([0, 1]);
    expect(api.calls.filter((c) => c.path.endsWith('/events')).length).toBe(1);
    mockPhone.events['cal-work'] = [{ ...standup, title: 'Stand-up (moved room)' }];
    const changed = await syncDeviceCalendars(api, { now: NOW + 120000 });
    expect([changed.sent, changed.skipped]).toEqual([1, 0]);
    expect((await syncDeviceCalendars(api, { now: NOW + 180000, force: true })).sent).toBe(1);
  });

  it('tells the pond once when nothing is chosen any more, so the copies there go', async () => {
    const { chooseDeviceCalendars, syncDeviceCalendars } = load();
    const api = makeApi();
    await chooseDeviceCalendars(['cal-work']);
    await syncDeviceCalendars(api, { now: NOW });
    await chooseDeviceCalendars([]);
    api.calls.length = 0;
    expect(await syncDeviceCalendars(api, { now: NOW })).toMatchObject({ ok: true, calendars: 0 });
    expect(api.calls.map((c) => c.body.calendars)).toEqual([[]]);
    api.calls.length = 0;
    expect(await syncDeviceCalendars(api, { now: NOW })).toMatchObject({ reason: 'nothing-chosen' });
    expect(api.calls).toEqual([]);
  });

  it('does not send a chosen calendar the phone no longer lists, but keeps it chosen for when it is back', async () => {
    const { chooseDeviceCalendars, syncDeviceCalendars, loadDeviceCalendarPrefs } = load();
    const api = makeApi();
    await chooseDeviceCalendars(['cal-work', 'cal-home']);
    mockPhone.calendars = [HOME];
    expect((await syncDeviceCalendars(api, { now: NOW })).calendars).toBe(1);
    expect(api.calls[0].body.calendars.map((c) => c.id)).toEqual(['cal-home']);
    expect((await loadDeviceCalendarPrefs()).chosen).toEqual(['cal-work', 'cal-home']);
    // The account comes back: it is sent again without the person choosing it again.
    mockPhone.calendars = [WORK, HOME];
    api.calls.length = 0;
    await syncDeviceCalendars(api, { now: NOW + 60000 });
    expect(api.calls[0].body.calendars.map((c) => c.id)).toEqual(['cal-work', 'cal-home']);
  });

  it('sends nothing without the permission, and leaves what the pond holds alone', async () => {
    const { chooseDeviceCalendars, syncDeviceCalendars } = load();
    const api = makeApi();
    await chooseDeviceCalendars(['cal-work']);
    mockPhone.status = 'denied';
    expect(await syncDeviceCalendars(api, { now: NOW })).toMatchObject({ ok: false, reason: 'no-access' });
    expect([api.calls.length, mockPhone.asked]).toEqual([0, 0]);
  });

  it('never throws: a pond that cannot be reached is a result, and is remembered for the settings page', async () => {
    const { chooseDeviceCalendars, syncDeviceCalendars, loadDeviceCalendarPrefs } = load();
    const api = makeApi();
    await chooseDeviceCalendars(['cal-work']);
    api.failWith(new Error('Network request failed'));
    expect(await syncDeviceCalendars(api, { now: NOW })).toMatchObject({ ok: false, reason: 'failed', message: 'Network request failed' });
    expect((await loadDeviceCalendarPrefs()).lastError).toBe('Network request failed');
  });

  it('runs once at a time: a second call while one is running joins it', async () => {
    const { chooseDeviceCalendars, syncDeviceCalendars } = load();
    const api = makeApi();
    await chooseDeviceCalendars(['cal-work']);
    const [a, b] = await Promise.all([syncDeviceCalendars(api, { now: NOW }), syncDeviceCalendars(api, { now: NOW })]);
    expect(a).toBe(b);
    expect(api.calls.filter((c) => !c.path.endsWith('/events')).length).toBe(1);
  });

  it('keeps a choice without repeats, and one id for this phone across choices', async () => {
    const { chooseDeviceCalendars, loadDeviceCalendarPrefs } = load();
    const first = (await loadDeviceCalendarPrefs()).deviceId;
    expect((await chooseDeviceCalendars(['cal-work', 'cal-work', 'cal-home'])).chosen).toEqual(['cal-work', 'cal-home']);
    await chooseDeviceCalendars([]);
    expect((await loadDeviceCalendarPrefs()).deviceId).toBe(first);
  });
});
