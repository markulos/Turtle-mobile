/**
 * Is the signed-in person this pond's owner?
 *
 * A port of the web app's `hooks/useIsOwner.ts`, and used for the same job:
 * deciding whether a whole TAB exists. Settings → Analytics carries the
 * addresses and masked numbers of everyone who has knocked, so it is gated
 * on the role rather than on the panel coming back empty — a tab a member can
 * open and find nothing in is worse than no tab at all.
 *
 * THREE states, not two. `null` is "not answered yet", and the tab stays out
 * until it is: a tab that appears a moment late shifts the rail under a
 * thumb that was already moving.
 *
 * A FAILED probe leaves it null rather than false. A flaky poll is not
 * evidence of being a member, and hiding the owner's own tab because one
 * request timed out is the kind of thing that reads as the feature breaking.
 *
 * Reads the role off `/me` rather than probing an owner-only endpoint for a
 * 403, which is what the Turtle tab's invite desk does. Same answer, but
 * this one does not rely on a route's permission as a side effect, and it
 * costs a request Settings is going to make anyway.
 */
import { useEffect, useState } from 'react';
import { useServer } from '../context/ServerContext';

export function useIsOwner() {
  const { api, isConnected } = useServer();
  const [isOwner, setIsOwner] = useState(null);

  useEffect(() => {
    if (!isConnected) return undefined;
    let live = true;
    (async () => {
      try {
        const me = await api.get('/me');
        if (live) setIsOwner(me?.user?.role === 'owner');
      } catch {
        if (live) setIsOwner(null);
      }
    })();
    return () => { live = false; };
  }, [api, isConnected]);

  return isOwner;
}

export default useIsOwner;
