/**
 * Mounted once at the app root. Draws nothing and holds no state: it gives
 * services/usageReport a way to send, and tells it when the app is in front.
 */
import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';
import { useServer } from '../context/ServerContext';
import { useAuth } from '../context/AuthContext';
import { EVERY_MS, usageReport } from '../services/usageReport';

export default function UsageSync() {
  const { getBaseUrl, isConnected } = useServer();
  const { isAuthenticated } = useAuth();
  const base = useRef(getBaseUrl);
  useEffect(() => { base.current = getBaseUrl; }, [getBaseUrl]);
  const ready = !!isAuthenticated && !!isConnected;

  useEffect(() => {
    if (!ready) return undefined;
    usageReport.connect(async (body) => {
      // The sign-in is added by the app's own fetch wrapper (ServerContext).
      const res = await fetch(`${base.current()}/usage/report`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      });
      if (res.status === 401 || res.status >= 500) throw new Error(String(res.status));
      return res.status !== 404;
    });
    return () => usageReport.connect(null);
  }, [ready]);

  useEffect(() => {
    let every = null;
    const follow = (state) => {
      if (state === 'active') {
        usageReport.here();
        if (!every) every = setInterval(() => { usageReport.flush(); }, EVERY_MS);
      } else if (state === 'background') {
        clearInterval(every);
        every = null;
        usageReport.away();
      }
    };
    follow(AppState.currentState || 'active');
    const sub = AppState.addEventListener('change', follow);
    return () => { sub.remove(); clearInterval(every); };
  }, []);

  return null;
}
