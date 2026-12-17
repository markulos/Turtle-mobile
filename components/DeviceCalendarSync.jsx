/**
 * DeviceCalendarSync: keeps the pond's copy of this phone's chosen calendars
 * fresh, from outside any tab.
 *
 * It lives at the app's root because the tabs are lazy: a sync mounted in
 * Settings or in the planner would not run until that page was opened. It
 * runs when the person is signed in and the pond is reached, and again when
 * the app comes back to the front, at most once every ten minutes. The
 * settings block runs it too, straight after a choice.
 *
 * Until a calendar is chosen this does nothing at all: no question from the
 * system, no reading, no request (services/deviceCalendars).
 */
import { useCallback, useEffect, useRef } from 'react';
import { AppState } from 'react-native';
import Constants from 'expo-constants';
import { useServer } from '../context/ServerContext';
import { useAuth } from '../context/AuthContext';
import { syncDeviceCalendars } from '../services/deviceCalendars';

export const RESYNC_AFTER_MS = 10 * 60 * 1000;

export default function DeviceCalendarSync() {
  const { api, isConnected } = useServer();
  const { isAuthenticated } = useAuth();
  const ready = !!isAuthenticated && !!isConnected;
  const lastAt = useRef(0);

  const run = useCallback(() => {
    if (!ready) return;
    const startedAt = Date.now();
    if (startedAt - lastAt.current < RESYNC_AFTER_MS) return;
    lastAt.current = startedAt;
    syncDeviceCalendars(api, { deviceName: Constants.deviceName || '' }).then((done) => {
      // A run that could not reach the pond does not count: the next chance tries again.
      if (done && done.reason === 'failed' && lastAt.current === startedAt) lastAt.current = 0;
    });
  }, [api, ready]);

  // Signed in, reached, or reached again.
  useEffect(() => { run(); }, [run]);

  // Back at the front: the phone's calendars may have changed while the app slept.
  const runRef = useRef(run);
  runRef.current = run;
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => { if (s === 'active') runRef.current(); });
    return () => sub?.remove?.();
  }, []);

  return null;
}
