/**
 * IS THE SUN DOWN WHERE THIS PHONE IS, and until when.
 *
 * Automatic light and dark needs it on every build that cannot hear the phone's
 * own light or dark setting (utils/autoDark says which those are). No sensor and
 * no location permission: a phone's TIME ZONE names a city, and a city is close
 * enough to know its sunset. Somebody at the far edge of a wide zone sees the
 * change half an hour off, which is still dusk.
 *
 * It asks how HIGH the sun is rather than working out "today's sunset", so
 * there is no midnight, no date line and no summer time to get wrong, and a
 * place where the sun does not set tonight simply has no next change.
 */
import { ZONE_PLACES } from './zonePlaces';

const RAD = Math.PI / 180;
const MINUTE = 60000;
const DAY = 24 * 60 * MINUTE;
/** The sun's upper edge on the horizon, bent light included: what "sunset" means. */
const HORIZON = -0.833;

/** Degrees above the horizon. The Astronomical Almanac's short formula, good to 0.01 degree. */
export function sunHeight(ms, { lat, lon }) {
  const n = ms / DAY + 2440587.5 - 2451545;
  const g = (357.528 + 0.9856003 * n) * RAD;
  const along = (280.46 + 0.9856474 * n + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * RAD;
  const tilt = 23.439 * RAD;
  const ascension = Math.atan2(Math.cos(tilt) * Math.sin(along), Math.cos(along));
  const declination = Math.asin(Math.sin(tilt) * Math.sin(along));
  const hour = (280.46062 + 360.98564737 * n + lon) * RAD - ascension;
  return Math.asin(
    Math.sin(lat * RAD) * Math.sin(declination)
    + Math.cos(lat * RAD) * Math.cos(declination) * Math.cos(hour),
  ) / RAD;
}

/** Where a named zone is, or null for a name the table does not have. */
export function placeOfZone(name) {
  const at = name ? ZONE_PLACES.indexOf(`|${name},`) : -1;
  if (at < 0) return null;
  const [, lat, lon] = ZONE_PLACES.slice(at + 1, ZONE_PLACES.indexOf('|', at + 1)).split(',');
  return { lat: Number(lat), lon: Number(lon) };
}

/**
 * The same from the clock alone, for a phone that names no zone: 15 degrees an
 * hour from Greenwich, and which half of the world by WHEN its summer time is.
 * The offsets are getTimezoneOffset's: minutes BEHIND, so Toronto is +300.
 */
export function placeOfOffsets(january, july) {
  const lat = january > july ? 42 : january < july ? -35 : 15;
  return { lat, lon: -Math.max(january, july) / 4 };
}

/** Where this phone is, as well as its clock can tell. Asked again each time: people travel. */
export function placeOfPhone(now = Date.now()) {
  let zone = null;
  try { zone = Intl.DateTimeFormat().resolvedOptions().timeZone; } catch { /* no Intl here */ }
  const year = new Date(now).getFullYear();
  return placeOfZone(zone) || placeOfOffsets(
    new Date(year, 0, 1).getTimezoneOffset(), new Date(year, 6, 1).getTimezoneOffset(),
  );
}

/** `{ dark, until }`: `until` is when that changes, null when it will not within a day. */
export function nightAt(now = Date.now(), place = placeOfPhone(now)) {
  const downAt = (ms) => sunHeight(ms, place) < HORIZON;
  const dark = downAt(now);
  let before = now;
  let after = now;
  do {
    before = after;
    after += 10 * MINUTE;
    if (after > now + DAY) return { dark, until: null };
  } while (downAt(after) === dark);
  while (after - before > 1000) {
    const middle = (before + after) / 2;
    if (downAt(middle) === dark) before = middle; else after = middle;
  }
  return { dark, until: Math.ceil(after) };
}
