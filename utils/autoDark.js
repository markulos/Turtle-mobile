/**
 * AUTOMATIC LIGHT AND DARK: what "Automatic" in Settings answers.
 *
 * Mark, 2026-12-31: "fix the dark/light mode automatic to work based on ambient
 * light or time of day (what you recommend as best practice to match the mood)".
 * It had never worked: the installed app is built with `userInterfaceStyle:
 * "light"`, and with that iOS tells the app "light" at midnight too.
 *
 * Best practice, and what this does, in this order:
 *
 *   1. FOLLOW THE PHONE, where the build can hear it. The phone knows the real
 *      sunset and its owner's own hours, and every other app changes with it.
 *   2. SUNSET TO SUNRISE where it cannot (utils/nightTime). Same evening, same
 *      rule as the phone's own "Automatic", worked out here.
 *
 * NOT the light in the room: iOS gives no app its light sensor, and a page that
 * turns black because a hand's shadow crossed the phone is a fault, not a mood.
 *
 * Which of the two is not guessed. An update runs only on a build with the same
 * fingerprint, and the app config is part of that fingerprint, so the config the
 * update carries is the one the phone was built with. The day app.json says
 * "automatic" (a new native build), rule 1 takes over by itself.
 *
 * WHEN IT MAY CHANGE. At once when somebody comes back to the app or chooses
 * Automatic. With the app open in a hand it waits until nobody has touched it for
 * a minute and nobody is typing: the whole app is painted again, and a page
 * must not turn over under a finger.
 */
import { useEffect, useState } from 'react';
import { Appearance, AppState, Keyboard } from 'react-native';
import Constants from 'expo-constants';
import { nightAt } from './nightTime';

export const QUIET_MS = 60000;

/** Can this build hear the phone's own light or dark? */
export const hearsPhone = () => Constants.expoConfig?.userInterfaceStyle === 'automatic';

let touchedAt = 0;
/** Called for every finger that lands anywhere in the app (App.js). One assignment. */
export function noteTouch() { touchedAt = Date.now(); }

const quietIn = (now) => (Keyboard.isVisible() ? QUIET_MS : Math.max(0, touchedAt + QUIET_MS - now));

/** Now: `{ dark, until }`. `until` is null when the phone will say, or nothing will change today. */
function answer(now) {
  if (!hearsPhone()) return nightAt(now);
  // A phone that says nothing (an old Android) stays dark, the app's own default.
  return { dark: Appearance.getColorScheme() !== 'light', until: null };
}

/** Dark, by itself, while `on`. Holds its last answer while off. */
export default function useAutoDark(on) {
  const [dark, setDark] = useState(() => answer(Date.now()).dark);
  useEffect(() => {
    if (!on) return undefined;
    let timer = null;
    const look = (mayWait) => {
      clearTimeout(timer);
      const now = Date.now();
      const wait = mayWait === true ? quietIn(now) : 0;
      if (wait > 0) { timer = setTimeout(look, wait, true); return; }
      const next = answer(now);
      setDark(next.dark);
      // A second late, so the sun is surely past the line when it looks again.
      if (next.until) timer = setTimeout(look, next.until - now + 1000, true);
    };
    look();
    const front = AppState.addEventListener('change', (s) => { if (s === 'active') look(); });
    // iOS photographs a leaving app in BOTH modes and says so each time. Those are not
    // the person's choice, so only what is said to an open app counts.
    const phone = hearsPhone()
      ? Appearance.addChangeListener(() => { if (AppState.currentState === 'active') look(); })
      : null;
    return () => { clearTimeout(timer); front.remove(); phone?.remove(); };
  }, [on]);
  return dark;
}

/**
 * Tell iOS which of the two the app is in, so what iOS draws itself matches: the
 * keyboard, alerts, menus, the share sheet, the text cursor's handles. Until this
 * they were all light on a black page. `null` hands it back to the phone, which a
 * build that hears the phone needs: a window that is told "dark" says "dark".
 */
export function matchSystemParts(dark, following) {
  Appearance.setColorScheme(following && hearsPhone() ? null : dark ? 'dark' : 'light');
}

/** The line under Appearance in Settings. `clock` writes a time the way this person reads one. */
export function appearanceText(mode, dark, clock) {
  if (mode !== 'system') return `Always ${mode}. Automatic changes by itself.`;
  const now = dark ? 'Dark' : 'Light';
  if (hearsPhone()) return `Changes with your phone. ${now} now.`;
  const { until } = nightAt();
  const next = until ? `${now} until ${clock(until)}.` : `${now} all day today.`;
  return `Light by day, dark from sunset to sunrise. ${next}`;
}
