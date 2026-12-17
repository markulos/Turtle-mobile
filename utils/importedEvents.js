/**
 * Events brought in from another calendar, as the Tasks calendar draws them.
 *
 * The pond keeps them apart from tasks (server routes/calendars.js says why),
 * and so does the phone: they are fetched on their own, never enter the task
 * list, the task cache or a save, and are joined to the calendar's items only
 * at the point of drawing. To be drawn by the calendar that already exists,
 * each one is given the SHAPE of an event row (`itemType: 'event'`, a date, a
 * time), marked `imported: true`, and carries what it really is in
 * `meta.imported`. Nothing that changes a task may be offered for such a row:
 * the calendar it came from is the truth, and it is read-only here.
 *
 * The calendar places an event on ONE date. An outside event can cover
 * several, so it becomes one row per day it touches: the first day carries
 * its start time, the days after read "All day".
 */

export const IMPORTED_PREFIX = 'imported:';

/** True for a row that came from another calendar. */
export const isImported = (item) => !!(item && item.imported === true);

/** How far back and ahead outside events are read: 60 days behind today, 330 ahead (the pond gives at most 400 at once). */
export const DAYS_BEHIND = 60;
export const DAYS_AHEAD = 330;
/** A single event is drawn on at most this many days: a broken "ends in 2099" must not make 30,000 rows. */
export const MAX_DAYS_PER_EVENT = 62;

const pad = (n) => (n < 10 ? `0${n}` : `${n}`);
/** The local calendar date of a moment, 'YYYY-MM-DD'. */
export const localDate = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const localTime = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
const dayAfter = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1);
const fromDateStr = (s) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || '');
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null;
};

/** The stretch of time to read, whole local days so it only changes once a day. */
export function importWindow(now = Date.now()) {
  const today = new Date(now);
  const start = new Date(today.getFullYear(), today.getMonth(), today.getDate() - DAYS_BEHIND);
  const end = new Date(today.getFullYear(), today.getMonth(), today.getDate() + DAYS_AHEAD);
  return { start: start.getTime(), end: end.getTime() };
}

/**
 * '#rrggbb' from the forms a calendar's colour comes in ('#RGB', '#RRGGBB',
 * '#RRGGBBAA'), or '' for anything else. The calendar's tint helpers only
 * take six digits, and an unreadable colour must fall back, not crash.
 */
export function hexColor(value) {
  const s = typeof value === 'string' ? value.trim() : '';
  let m = /^#([0-9a-fA-F]{6})([0-9a-fA-F]{2})?$/.exec(s);
  if (m) return `#${m[1].toLowerCase()}`;
  m = /^#([0-9a-fA-F])([0-9a-fA-F])([0-9a-fA-F])$/.exec(s);
  if (m) return `#${m[1]}${m[1]}${m[2]}${m[2]}${m[3]}${m[3]}`.toLowerCase();
  return '';
}

/** The days one event touches, as [{ date, first }], in order. */
function daysOf(event) {
  let first;
  let last;
  if (event.allDay) {
    first = fromDateStr(event.startDate);
    last = fromDateStr(event.endDate) || first;
  } else {
    if (!Number.isFinite(event.start)) return [];
    first = new Date(event.start);
    // An event that ends exactly at midnight does not touch the day that starts then.
    const end = Number.isFinite(event.end) && event.end > event.start ? event.end - 1 : event.start;
    last = new Date(end);
  }
  if (!first || Number.isNaN(first.getTime())) return [];
  if (!last || last < first) last = first;
  const days = [];
  let day = new Date(first.getFullYear(), first.getMonth(), first.getDate());
  const lastDay = new Date(last.getFullYear(), last.getMonth(), last.getDate());
  while (day <= lastDay && days.length < MAX_DAYS_PER_EVENT) {
    days.push({ date: localDate(day), first: days.length === 0 });
    day = dayAfter(day);
  }
  return days;
}

/**
 * The calendar rows for a set of outside events.
 *   events   what GET /calendars/events answered
 *   sources  the calendars they belong to, from the same answer
 * A cancelled event, and one whose calendar is not in `sources`, draws nothing.
 */
export function importedToItems(events, sources) {
  const byId = new Map((Array.isArray(sources) ? sources : []).map((s) => [s.id, s]));
  const items = [];
  for (const event of Array.isArray(events) ? events : []) {
    if (!event || event.status === 'cancelled') continue;
    const source = byId.get(event.sourceId);
    if (!source) continue;
    const days = daysOf(event);
    if (!days.length) continue;
    const color = hexColor(source.color);
    const about = {
      id: event.id,
      sourceId: source.id,
      calendar: source.name || 'Calendar',
      account: source.account || '',
      kind: source.kind || '',
      deviceName: source.deviceName || '',
      location: event.location || '',
      notes: event.notes || '',
      url: event.url || '',
      status: event.status || '',
      allDay: !!event.allDay,
      start: event.allDay ? null : event.start,
      end: event.allDay ? null : event.end,
      startDate: event.allDay ? event.startDate : days[0].date,
      endDate: event.allDay ? (event.endDate || event.startDate) : days[days.length - 1].date,
      days: days.length,
    };
    for (const day of days) {
      let time = '';
      let duration = null;
      if (!event.allDay && day.first) {
        const start = new Date(event.start);
        time = localTime(start);
        // Up to the end of that day: the rest of a longer event is the next days' rows.
        const stop = Math.min(Number.isFinite(event.end) ? event.end : event.start, dayAfter(start).getTime());
        const minutes = Math.round((stop - event.start) / 60000);
        duration = minutes > 0 ? minutes : null;
      }
      items.push({
        id: `${IMPORTED_PREFIX}${event.id}:${day.date}`,
        imported: true,
        itemType: 'event',
        title: event.title || '(No title)',
        description: '',
        dueDate: day.date,
        time,
        duration,
        completed: false,
        recurring: 'none',
        project: '',
        tags: [],
        subtasks: [],
        // meta.color is what the month pills and the day strip already read.
        meta: { ...(color ? { color } : {}), imported: about },
      });
    }
  }
  return items;
}

/** "Work · Exchange", for the line under an outside event. */
export function importedSourceLine(item) {
  const about = item && item.meta && item.meta.imported;
  if (!about) return '';
  return about.account && about.account !== about.calendar ? `${about.calendar} · ${about.account}` : about.calendar;
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const dayWords = (d) => `${WEEKDAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]}`;
const clockWords = (d, use24h) => {
  if (use24h) return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const h = d.getHours() % 12 || 12;
  return `${h}:${pad(d.getMinutes())} ${d.getHours() < 12 ? 'AM' : 'PM'}`;
};

/**
 * When an outside event is, in words, for its read-only page:
 *   "Mon 14 Dec · 9:05 AM to 9:35 AM"
 *   "Mon 14 Dec, 10:00 PM to Wed 16 Dec, 12:00 PM"
 *   "Wed 16 Dec · All day"      "Wed 30 Dec to Sat 2 Jan · All day"
 */
export function importedWhen(item, use24h = false) {
  const about = item && item.meta && item.meta.imported;
  if (!about) return '';
  if (about.allDay) {
    const first = fromDateStr(about.startDate);
    const last = fromDateStr(about.endDate) || first;
    if (!first) return 'All day';
    return `${first.getTime() === last.getTime() ? dayWords(first) : `${dayWords(first)} to ${dayWords(last)}`} · All day`;
  }
  if (!Number.isFinite(about.start)) return '';
  const start = new Date(about.start);
  const end = new Date(Number.isFinite(about.end) ? about.end : about.start);
  if (end <= start) return `${dayWords(start)} · ${clockWords(start, use24h)}`;
  if (localDate(start) === localDate(end)) return `${dayWords(start)} · ${clockWords(start, use24h)} to ${clockWords(end, use24h)}`;
  return `${dayWords(start)}, ${clockWords(start, use24h)} to ${dayWords(end)}, ${clockWords(end, use24h)}`;
}

/** Where an outside event came from, in words: "From Work (Exchange), on Ana's iPhone." */
export function importedFromWords(item) {
  const about = item && item.meta && item.meta.imported;
  if (!about) return '';
  const calendar = about.account && about.account !== about.calendar ? `${about.calendar} (${about.account})` : about.calendar;
  const where = about.kind === 'device' ? (about.deviceName ? `, on ${about.deviceName}` : ', on a phone') : '';
  return `From ${calendar}${where}.`;
}

