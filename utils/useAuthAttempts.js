/**
 * The one fetch behind the Analytics tab.
 *
 * Separate from utils/securityLog, which is pure. That file is the model —
 * what counts as a sign-in, what an origin is, what to derive when the pond
 * has not caught up — and it is the half worth testing. Importing a React
 * context into it meant its tests needed a native AsyncStorage mock to assert
 * on arithmetic, which is the tail wagging the dog.
 *
 * `forbidden` is how the tab disappears for a non-owner: requireOwner answers
 * 403, and nothing in Analytics renders without data it is allowed to have.
 * Any OTHER error keeps whatever is on screen — blanking a panel on one flaky
 * poll is worse than showing a slightly stale one.
 */
import { useCallback, useEffect, useState } from 'react';
import { useServer } from '../context/ServerContext';

export function useAuthAttempts(rangeMs, { enabled = true } = {}) {
  const { api } = useServer();
  const [data, setData] = useState(null);
  const [forbidden, setForbidden] = useState(false);
  const [busy, setBusy] = useState(false);
  const [loaded, setLoaded] = useState(false);

  const load = useCallback(async () => {
    if (!enabled) return;
    setBusy(true);
    try {
      const since = Date.now() - rangeMs;
      const r = await api.get(`/auth/attempts?since=${since}&limit=200`);
      setData(r);
      setForbidden(false);
    } catch (e) {
      if (/403/.test((e && e.message) || '')) setForbidden(true);
    } finally {
      setBusy(false);
      setLoaded(true);
    }
  }, [api, rangeMs, enabled]);

  useEffect(() => { load(); }, [load]);

  return { data, forbidden, busy, loaded, reload: load };
}
