import React, { createContext, useContext, useState, useCallback, useMemo } from 'react';

/**
 * OpenTarget — a one-slot, TYPED channel for "open this thing on its own
 * screen" from anywhere (the global search page, a notification, a link).
 * The sibling of CommandBusContext (which carries slash-command strings into
 * the chat). A producer calls `open({ kind, id, item })` and navigates to the
 * owning tab; the screen that owns that kind consumes `pending` in an effect,
 * clears it, and opens the item through its own existing open path — so a
 * search hit opens exactly as a tap in that screen would.
 *
 *   kind: 'task' | 'note' | 'media' | 'board' | 'folder' | 'document'
 *         | 'sharedBoard' | 'sharedPlaylist' | 'sharedTrack' | 'sharedFolder'
 *         | 'sharedCanvas'
 *   id:   the item's id (board: its name)
 *   item: the object the producer holds (a search hit) — enough to open with
 *         when the owning screen has not loaded that row itself.
 *
 * `item` is OPTIONAL on a 'media' target, and that is the difference between a
 * search hit and a notification: a hit is holding the row it drew, while a
 * notice was written when the download landed and is read whenever you get to
 * it, so it carries the id alone and the vault fetches the row
 * (MediaGallery.openMediaById). An id-only target of any other kind still has
 * to be understood by its own screen.
 *
 * The `shared*` kinds are a notification tapped (Profile → the bell): somebody
 * gave you a thing and you want to see it. They carry `ownerId` instead of an
 * `item`, because a share is addressed by (owner, subject) — a board is a NAME
 * and two members can both have shared a "Trip" with you — and the consuming
 * screen looks the share row up for itself. They are also the only kinds whose
 * target may be consumed by a screen NESTED in the one the tab renders (the
 * vault's music panel, its canvases page), so a consumer that is not the right
 * one must leave `pending` alone rather than clearing it.
 */
const OpenTargetContext = createContext({
  pending: null,
  open: () => {},
  clear: () => {},
});

export const OpenTargetProvider = ({ children }) => {
  const [pending, setPending] = useState(null);
  const open = useCallback((target) => setPending(target && target.kind ? target : null), []);
  const clear = useCallback(() => setPending(null), []);
  const value = useMemo(() => ({ pending, open, clear }), [pending, open, clear]);
  return (
    <OpenTargetContext.Provider value={value}>
      {children}
    </OpenTargetContext.Provider>
  );
};

export const useOpenTarget = () => useContext(OpenTargetContext);
