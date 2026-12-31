import { useEffect } from 'react';

/**
 * A chat of one or two messages opens with the newest one ABOVE the composer.
 *
 * FlashList's `startRenderingFromBottom` puts a gap over a short conversation
 * and then scrolls to the last row's own offset, which does not count that gap.
 * A long chat never shows it: the offset lies past the end and stops there. A
 * chat of one message stopped 130 points short, for good, with that message
 * under the composer (seen on the phone, 2026-12-31).
 *
 * So a short chat is taken to its end once it has rows. Twice, because the list
 * repeats its own first scroll for 100 ms. A longer chat is left alone.
 */
export const SHORT_CHAT = 6;
export const LIST_SETTLES_MS = 120;

/** `count` = rows on screen now, 0 while the chat is closed; `chat` = whose it is. */
export function useRestAtNewest(listRef, count, chat) {
  const hasRows = count > 0;
  useEffect(() => {
    if (!hasRows || count > SHORT_CHAT) return undefined;
    const toEnd = () => {
      try { listRef.current?.scrollToEnd?.({ animated: false }); } catch { /* the list went away */ }
    };
    toEnd();
    const again = setTimeout(toEnd, LIST_SETTLES_MS);
    return () => clearTimeout(again);
    // Once per opening, not per message: the list follows new ones itself.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasRows, chat]);
}
