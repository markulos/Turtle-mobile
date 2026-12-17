import {
  DAYS_AHEAD, DAYS_BEHIND, MAX_DAYS_PER_EVENT, hexColor, importWindow, importedFromWords, importedSourceLine, importedToItems, importedWhen,
  isImported, localDate,
} from '../importedEvents';

/**
 * Outside events as calendar rows. The calendar draws task-shaped rows on one
 * date each, so everything an outside calendar can hold that a Turtle event
 * cannot (several days, a day that is not a moment) is settled here, and so
 * is the mark that keeps such a row out of every path that changes a task.
 */
const WORK = { id: 'cs_work', kind: 'device', name: 'Work', account: 'Exchange', color: '#1E88E5FF', deviceName: "Ana's iPhone" };
const HOME = { id: 'cs_home', kind: 'device', name: 'Home', account: 'Home', color: 'tomato' };
const at = (y, m, d, hh = 0, mm = 0) => new Date(y, m - 1, d, hh, mm).getTime();   // LOCAL, like the phone

describe('importedToItems', () => {
  it('draws a timed event on its day, with its start and length, marked as not ours to change', () => {
    const [row, ...rest] = importedToItems([
      { id: 'ie_1', sourceId: 'cs_work', title: 'Stand-up', location: 'Room 4', notes: 'Bring numbers', url: 'https://meet.example.com/x', status: 'confirmed', allDay: false, start: at(2026, 12, 14, 9, 5), end: at(2026, 12, 14, 9, 35) },
    ], [WORK]);
    expect(rest).toEqual([]);
    expect(row).toMatchObject({
      id: 'imported:ie_1:2026-12-14', imported: true, itemType: 'event', title: 'Stand-up',
      dueDate: '2026-12-14', time: '09:05', duration: 30, completed: false, project: '', tags: [], subtasks: [],
    });
    expect(row.meta.color).toBe('#1e88e5');
    expect(row.meta.imported).toMatchObject({ calendar: 'Work', account: 'Exchange', kind: 'device', deviceName: "Ana's iPhone", location: 'Room 4', notes: 'Bring numbers', url: 'https://meet.example.com/x', allDay: false, days: 1 });
    expect(isImported(row)).toBe(true);
    expect(row.userId).toBeUndefined();
  });

  it('draws an all-day event on every day it covers, without a time', () => {
    const rows = importedToItems([{ id: 'ie_2', sourceId: 'cs_work', title: 'Offsite', allDay: true, startDate: '2026-12-30', endDate: '2027-01-02' }], [WORK]);
    expect(rows.map((r) => [r.dueDate, r.time, r.duration])).toEqual([
      ['2026-12-30', '', null], ['2026-12-31', '', null], ['2027-01-01', '', null], ['2027-01-02', '', null],
    ]);
    expect(new Set(rows.map((r) => r.id)).size).toBe(4);
    expect(rows[0].meta.imported).toMatchObject({ allDay: true, startDate: '2026-12-30', endDate: '2027-01-02', days: 4 });
  });

  it('draws a timed event that runs past midnight on each day it touches: the first with its time, the rest all day', () => {
    const rows = importedToItems([{ id: 'ie_3', sourceId: 'cs_work', title: 'Conference', allDay: false, start: at(2026, 12, 14, 22, 0), end: at(2026, 12, 16, 12, 0) }], [WORK]);
    expect(rows.map((r) => [r.dueDate, r.time, r.duration])).toEqual([
      ['2026-12-14', '22:00', 120], ['2026-12-15', '', null], ['2026-12-16', '', null],
    ]);
  });

  it('does not put an event that ends at midnight on the day that starts then', () => {
    const rows = importedToItems([{ id: 'ie_4', sourceId: 'cs_work', title: 'Late shift', allDay: false, start: at(2026, 12, 14, 20, 0), end: at(2026, 12, 15, 0, 0) }], [WORK]);
    expect(rows.map((r) => [r.dueDate, r.time, r.duration])).toEqual([['2026-12-14', '20:00', 240]]);
  });

  it('keeps a zero-length or backwards event as a point in time, not nothing', () => {
    const rows = importedToItems([
      { id: 'a', sourceId: 'cs_work', title: 'Reminder', allDay: false, start: at(2026, 12, 14, 8, 0), end: at(2026, 12, 14, 8, 0) },
      { id: 'b', sourceId: 'cs_work', title: 'Backwards', allDay: false, start: at(2026, 12, 14, 8, 0), end: at(2026, 12, 13, 8, 0) },
    ], [WORK]);
    expect(rows.map((r) => [r.dueDate, r.time, r.duration])).toEqual([['2026-12-14', '08:00', null], ['2026-12-14', '08:00', null]]);
  });

  it('draws nothing for a cancelled event, one without a time, or one whose calendar is not shown', () => {
    expect(importedToItems([
      { id: 'c', sourceId: 'cs_work', title: 'Cancelled', status: 'cancelled', allDay: false, start: at(2026, 12, 14), end: at(2026, 12, 14, 1) },
      { id: 'd', sourceId: 'cs_work', title: 'No time', allDay: false },
      { id: 'e', sourceId: 'cs_gone', title: 'Hidden calendar', allDay: true, startDate: '2026-12-14', endDate: '2026-12-14' },
      { id: 'f', sourceId: 'cs_work', title: 'Bad date', allDay: true, startDate: 'soon' },
      null,
    ], [WORK])).toEqual([]);
    expect(importedToItems(null, null)).toEqual([]);
  });

  it('caps one event at a bounded number of days', () => {
    const rows = importedToItems([{ id: 'g', sourceId: 'cs_work', title: 'Forever', allDay: true, startDate: '2026-01-01', endDate: '2099-01-01' }], [WORK]);
    expect(rows.length).toBe(MAX_DAYS_PER_EVENT);
  });

  it('gives an untitled event a title, and leaves the colour out when the calendar has none it can read', () => {
    const [row] = importedToItems([{ id: 'h', sourceId: 'cs_home', title: '', allDay: true, startDate: '2026-12-14', endDate: '2026-12-14' }], [HOME]);
    expect(row.title).toBe('(No title)');
    expect('color' in row.meta).toBe(false);
    expect(importedSourceLine(row)).toBe('Home');
    expect(importedSourceLine(importedToItems([{ id: 'i', sourceId: 'cs_work', allDay: true, startDate: '2026-12-14' }], [WORK])[0])).toBe('Work · Exchange');
    expect(importedSourceLine({ id: 'a task' })).toBe('');
  });
});

describe('helpers', () => {
  it('reads the colour forms a calendar hands over', () => {
    expect([hexColor('#1E88E5'), hexColor('#1E88E5CC'), hexColor('#abc'), hexColor(' #ABCDEF ')]).toEqual(['#1e88e5', '#1e88e5', '#aabbcc', '#abcdef']);
    expect([hexColor('red'), hexColor(''), hexColor(null), hexColor('#12345')]).toEqual(['', '', '', '']);
  });

  it('reads whole local days around today, so the stretch only moves once a day', () => {
    const morning = importWindow(at(2026, 12, 14, 7, 30));
    const evening = importWindow(at(2026, 12, 14, 23, 59));
    expect(morning).toEqual(evening);
    expect(localDate(new Date(morning.start))).toBe(localDate(new Date(2026, 11, 14 - DAYS_BEHIND)));
    expect(localDate(new Date(morning.end))).toBe(localDate(new Date(2026, 11, 14 + DAYS_AHEAD)));
    expect(new Date(morning.start).getHours()).toBe(0);
    expect(importWindow(at(2026, 12, 15, 0, 1))).not.toEqual(morning);
  });

  it('only calls a row imported when it is marked so', () => {
    expect([isImported({ imported: true }), isImported({ id: 'imported:x' }), isImported({ itemType: 'event' }), isImported(null)]).toEqual([true, false, false, false]);
  });
});

describe('an outside event in words', () => {
  const one = (event, source = WORK) => importedToItems([{ id: 'w', sourceId: source.id, title: 'T', ...event }], [source])[0];

  it('says when it is: one day, across days, all day, and a point in time', () => {
    expect(importedWhen(one({ allDay: false, start: at(2026, 12, 14, 9, 5), end: at(2026, 12, 14, 9, 35) }))).toBe('Mon 14 Dec · 9:05 AM to 9:35 AM');
    expect(importedWhen(one({ allDay: false, start: at(2026, 12, 14, 9, 5), end: at(2026, 12, 14, 13, 0) }), true)).toBe('Mon 14 Dec · 09:05 to 13:00');
    expect(importedWhen(one({ allDay: false, start: at(2026, 12, 14, 22, 0), end: at(2026, 12, 16, 12, 0) }))).toBe('Mon 14 Dec, 10:00 PM to Wed 16 Dec, 12:00 PM');
    expect(importedWhen(one({ allDay: false, start: at(2026, 12, 14, 0, 0), end: at(2026, 12, 14, 0, 0) }))).toBe('Mon 14 Dec · 12:00 AM');
    expect(importedWhen(one({ allDay: true, startDate: '2026-12-16', endDate: '2026-12-16' }))).toBe('Wed 16 Dec · All day');
    expect(importedWhen(one({ allDay: true, startDate: '2026-12-30', endDate: '2027-01-02' }))).toBe('Wed 30 Dec to Sat 2 Jan · All day');
    expect(importedWhen({ id: 'a task' })).toBe('');
  });

  it('says where it came from', () => {
    expect(importedFromWords(one({ allDay: true, startDate: '2026-12-16' }))).toBe("From Work (Exchange), on Ana's iPhone.");
    expect(importedFromWords(one({ allDay: true, startDate: '2026-12-16' }, { id: 'cs_ics', kind: 'ics', name: 'Team', account: '' }))).toBe('From Team.');
    expect(importedFromWords(one({ allDay: true, startDate: '2026-12-16' }, { id: 'cs_d', kind: 'device', name: 'Home', account: 'Home' }))).toBe('From Home, on a phone.');
  });
});

