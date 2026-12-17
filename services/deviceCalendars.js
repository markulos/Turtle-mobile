/**
 * The phone's own calendars, brought into Turtle.
 *
 * iOS and Android already hold every calendar the person has signed this
 * phone into (iCloud, Google, a work Exchange account that could never be
 * published as a link). With one permission this reads the ones they CHOSE
 * and sends a copy to their pond, which is what puts them on the planner on
 * every device, not only this one.
 *
 * What is sent, and how:
 *   1. the chosen calendars, by name (PUT /calendars/device/<this phone>): the
 *      pond then holds exactly those, so unchoosing one here removes it there;
 *   2. each calendar's events for the stretch the planner shows
 *      (PUT …/calendars/<id>/events), which REPLACE what the pond held.
 * A calendar whose events did not change is not sent again: the pond keeps
 * the hash it was last given, and the hash is worked out here first.
 *
 * It is one-way and read-only. Nothing is ever written to the phone's
 * calendars (the app does not ask for that, and Android's write permission is
 * blocked in app.json), and an event cannot be changed in Turtle.
 *
 * Nothing here runs unless a calendar is chosen, and the permission is asked
 * only from the settings page, by a tap.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';
import { importWindow, localDate } from '../utils/importedEvents';

const PREFS_KEY = 'turtle.deviceCalendars.v1';
/** The pond takes at most this many from one phone (routes/calendars.js). */
export const MAX_CHOSEN = 40;
/** …and at most this many events in one calendar. */
export const MAX_EVENTS = 3000;

// Required lazily and guarded: a build of the app from before the calendar
// module was added does not have it, and must simply say so.
function calendarModule() {
  try {
    // eslint-disable-next-line global-require
    const mod = require('expo-calendar');
    return mod && typeof mod.getCalendarsAsync === 'function' ? mod : null;
  } catch (_e) {
    return null;
  }
}

// ── permission ──────────────────────────────────────────────────────────────

/** 'granted' | 'denied' | 'undetermined' | 'unavailable' (this build cannot read calendars). */
export async function calendarAccess() {
  const Calendar = calendarModule();
  if (!Calendar) return { status: 'unavailable', canAskAgain: false };
  try {
    const p = await Calendar.getCalendarPermissionsAsync();
    return { status: p.status === 'granted' ? 'granted' : (p.status === 'denied' ? 'denied' : 'undetermined'), canAskAgain: p.canAskAgain !== false };
  } catch (_e) {
    return { status: 'unavailable', canAskAgain: false };
  }
}

/** Shows the system's question. Only ever called from a tap on the settings page. */
export async function askCalendarAccess() {
  const Calendar = calendarModule();
  if (!Calendar) return { status: 'unavailable', canAskAgain: false };
  try {
    const p = await Calendar.requestCalendarPermissionsAsync();
    return { status: p.status === 'granted' ? 'granted' : 'denied', canAskAgain: p.canAskAgain !== false };
  } catch (_e) {
    return { status: 'denied', canAskAgain: false };
  }
}

// ── what the phone has ──────────────────────────────────────────────────────

/** The phone's event calendars as [{ id, name, account, color }], by account then name. */
export async function listDeviceCalendars() {
  const Calendar = calendarModule();
  if (!Calendar) return [];
  const all = await Calendar.getCalendarsAsync(Calendar.EntityTypes ? Calendar.EntityTypes.EVENT : 'event');
  return (Array.isArray(all) ? all : [])
    .filter((c) => c && c.id != null && (!c.entityType || c.entityType === 'event'))
    .map((c) => ({
      id: String(c.id),
      name: String(c.title || c.name || 'Calendar'),
      account: String((c.source && c.source.name) || c.ownerAccount || ''),
      color: typeof c.color === 'string' ? c.color : '',
    }))
    .sort((a, b) => a.account.localeCompare(b.account) || a.name.localeCompare(b.name));
}

const pad = (n) => (n < 10 ? `0${n}` : `${n}`);
const utcDate = (d) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;

/**
 * One event as the phone gave it, in the form the pond takes; null when it
 * has no usable time.
 *
 * A repeating event comes back once per occurrence, all under ONE id, so the
 * start is part of what names it.
 *
 * An all-day event is sent as calendar DATES, never moments. The two systems
 * disagree about what its times mean: iOS gives local midnights (ending at
 * the last second of the last day), Android gives UTC midnights (ending at
 * the midnight after). Read with the wrong clock, a birthday moves a day.
 */
export function normalizeEvent(raw, os = Platform.OS) {
  if (!raw || raw.id == null) return null;
  const start = new Date(raw.startDate);
  if (Number.isNaN(start.getTime())) return null;
  let end = new Date(raw.endDate);
  if (Number.isNaN(end.getTime()) || end < start) end = start;
  const status = ['confirmed', 'tentative'].includes(raw.status) ? raw.status : (raw.status === 'canceled' || raw.status === 'cancelled' ? 'cancelled' : '');
  const base = {
    uid: `${raw.id}@${start.toISOString()}`,
    title: typeof raw.title === 'string' ? raw.title : '',
    location: typeof raw.location === 'string' ? raw.location : '',
    notes: typeof raw.notes === 'string' ? raw.notes.slice(0, 2000) : '',
    url: typeof raw.url === 'string' ? raw.url : '',
    status,
  };
  if (raw.allDay) {
    const lastMoment = end > start ? new Date(end.getTime() - 1) : start;
    const day = os === 'android' ? utcDate : localDate;
    return { ...base, allDay: true, startDate: day(start), endDate: day(lastMoment) };
  }
  return { ...base, allDay: false, start: start.getTime(), end: end.getTime() };
}

/** One calendar's events inside the stretch, normalized, in a steady order. */
export async function readCalendarEvents(calendarId, window) {
  const Calendar = calendarModule();
  if (!Calendar) return [];
  const raw = await Calendar.getEventsAsync([String(calendarId)], new Date(window.start), new Date(window.end));
  const seen = new Map();
  for (const one of Array.isArray(raw) ? raw : []) {
    const event = normalizeEvent(one);
    if (event) seen.set(event.uid, event);
  }
  return [...seen.values()]
    .sort((a, b) => (a.uid < b.uid ? -1 : a.uid > b.uid ? 1 : 0))
    .slice(0, MAX_EVENTS);
}

/**
 * A short fingerprint of what would be sent (32 hex digits). Not a secret
 * and not security: it only answers "is this the same as last time".
 */
export function hashOf(value) {
  const s = JSON.stringify(value);
  const seeds = [0x811c9dc5, 0x01000193, 0x9e3779b9, 0x85ebca6b];
  return seeds.map((seed) => {
    let h = seed >>> 0;
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619) >>> 0;
      h = (h ^ (h >>> 13)) >>> 0;
    }
    return h.toString(16).padStart(8, '0');
  }).join('');
}

// ── what was chosen ─────────────────────────────────────────────────────────

const newDeviceId = () => {
  let s = 'ph-';
  for (let i = 0; i < 20; i++) s += Math.floor(Math.random() * 16).toString(16);
  return s;
};

/**
 * { deviceId, chosen: [calendar ids], declared, lastSyncAt, lastError }.
 * `deviceId` names this installation to the pond: made once, kept. `declared`
 * is whether the pond has been told about a choice from this phone, which is
 * what lets "nothing chosen any more" still be sent once, to clear it there.
 */
export async function loadDeviceCalendarPrefs() {
  let prefs = null;
  try { prefs = JSON.parse((await AsyncStorage.getItem(PREFS_KEY)) || 'null'); } catch (_e) { prefs = null; }
  const safe = {
    deviceId: prefs && /^[A-Za-z0-9._-]{6,80}$/.test(prefs.deviceId || '') ? prefs.deviceId : newDeviceId(),
    chosen: prefs && Array.isArray(prefs.chosen) ? prefs.chosen.map(String).slice(0, MAX_CHOSEN) : [],
    declared: !!(prefs && prefs.declared),
    lastSyncAt: prefs && Number.isFinite(prefs.lastSyncAt) ? prefs.lastSyncAt : null,
    lastError: prefs && typeof prefs.lastError === 'string' ? prefs.lastError : '',
  };
  if (!prefs || prefs.deviceId !== safe.deviceId) {
    try { await AsyncStorage.setItem(PREFS_KEY, JSON.stringify(safe)); } catch (_e) { /* asked again next time */ }
  }
  return safe;
}

async function savePrefs(patch) {
  const next = { ...(await loadDeviceCalendarPrefs()), ...patch };
  try { await AsyncStorage.setItem(PREFS_KEY, JSON.stringify(next)); } catch (_e) { /* kept in memory for this run only */ }
  return next;
}

/** Choose which calendars are brought in. The caller runs the sync after. */
export async function chooseDeviceCalendars(ids) {
  const chosen = [...new Set((Array.isArray(ids) ? ids : []).map(String))].slice(0, MAX_CHOSEN);
  return savePrefs({ chosen });
}

// ── sending ─────────────────────────────────────────────────────────────────

let running = null;

/**
 * Send the chosen calendars to the pond. Safe to call often: one run at a
 * time (a second call joins the first), and an unchanged calendar is not
 * sent. Never throws; answers
 *   { ok, reason?, calendars, sent, skipped, events }
 * where `reason` is 'nothing-chosen' | 'no-access' | 'unavailable' | 'failed'.
 */
export function syncDeviceCalendars(api, { deviceName = '', now = Date.now(), force = false } = {}) {
  if (running) return running;
  running = (async () => {
    try {
      const prefs = await loadDeviceCalendarPrefs();
      if (!prefs.chosen.length && !prefs.declared) return { ok: true, reason: 'nothing-chosen', calendars: 0, sent: 0, skipped: 0, events: 0 };
      if (!calendarModule()) return { ok: false, reason: 'unavailable', calendars: 0, sent: 0, skipped: 0, events: 0 };

      let calendars = [];
      if (prefs.chosen.length) {
        const access = await calendarAccess();
        // Without the permission the phone's calendars cannot be read at all,
        // so there is nothing true to send. What the pond holds is left as it is.
        if (access.status !== 'granted') return { ok: false, reason: 'no-access', calendars: 0, sent: 0, skipped: 0, events: 0 };
        const have = await listDeviceCalendars();
        calendars = have.filter((c) => prefs.chosen.includes(c.id));
      }

      const declared = await api.put(`/calendars/device/${prefs.deviceId}`, { deviceName, calendars });
      const hashes = new Map(((declared && declared.sources) || []).map((s) => [String(s.externalId), s.hash || '']));
      const window = importWindow(now);
      let sent = 0;
      let skipped = 0;
      let events = 0;
      for (const calendar of calendars) {
        const list = await readCalendarEvents(calendar.id, window);
        events += list.length;
        const hash = hashOf({ window, list });
        if (!force && hashes.get(calendar.id) === hash) { skipped += 1; continue; }
        await api.put(`/calendars/device/${prefs.deviceId}/calendars/${encodeURIComponent(calendar.id)}/events`, { window, hash, events: list });
        sent += 1;
      }
      // A chosen calendar the phone does not list right now is not sent (so its
      // copy on the pond goes), but it STAYS chosen: an account that is signed
      // out for an afternoon must not silently lose the person's choice.
      await savePrefs({ declared: calendars.length > 0, lastSyncAt: now, lastError: '' });
      return { ok: true, calendars: calendars.length, sent, skipped, events };
    } catch (e) {
      const message = String((e && e.message) || e).slice(0, 200);
      try { await savePrefs({ lastError: message }); } catch (_e) { /* nothing more to do */ }
      return { ok: false, reason: 'failed', message, calendars: 0, sent: 0, skipped: 0, events: 0 };
    } finally {
      running = null;
    }
  })();
  return running;
}
