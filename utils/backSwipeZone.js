/**
 * THE BACK-SWIPE ZONE — "the left panel belongs to the PAGE".
 *
 * Every pushed page in the app closes on a rightward drag from the left (see
 * EdgeSwipePage), and its grab zone is the whole LEFT PANEL — 40% of the
 * screen — because hunting for a 44pt bezel is worse. A horizontal PAGER
 * inside such a page (the Settings tabs, any segmented pager) overlaps that
 * zone completely, and the two gestures are the same finger movement: start on
 * the left, drag right.
 *
 * Both then answer it. iOS's native scroll view runs its own pan recogniser
 * that never passes through the JS responder system, so the page's
 * PanResponder also sees the move: the page slides out to be closed AND the
 * pager pages back a tab underneath it. The tab you were reading is not the
 * one you left, which is the bug this module exists to stop.
 *
 * ONE DRAG HAS ONE OWNER, and in the grab zone the owner is the page. A pager
 * asks who owns the drag before it takes it:
 *
 *   <BackSwipePager ref={pagerRef} onScroll={...}>{pages}</BackSwipePager>
 *
 * Prefer that component over the hook. Deciding on finger-down means a state
 * change per touch, and a screen that owns the state re-renders itself — all
 * of it, on every tap that lands in the left panel, which in Settings is a few
 * hundred elements for a toggle. Holding the state in the pager instead leaves
 * the `children` element identical, which React skips re-rendering. The hook
 * is there for a pager that cannot be swapped for this (a FlatList, a
 * FlashList) — give it a wrapper of its own rather than a screen's state.
 *
 * The decision is made on finger-DOWN, by where the touch landed — not after
 * it has moved. By the time a direction is known the native recogniser has
 * already begun scrolling, and anything we do then is the tab sliding and
 * snapping back, which is the thing being complained about.
 *
 * The cost, accepted deliberately: a page-FORWARD swipe can no longer start in
 * the left panel. It barely wants to — a leftward drag naturally starts on the
 * right — and the tab bar is still one tap away for any page.
 *
 * It costs nothing where there is no page to close: the zone comes from
 * context, so a pager with no swipe-closable host above it (Settings in
 * TurtleScreen's pageSheet) is told the zone is 0 and keeps every drag.
 *
 * The INVERSE case is `utils/edgeSwipeGuard` — a control that owns a
 * horizontal drag of its own (a colour slider, the dock's chip) and needs the
 * PAGE to keep off. Read both before touching either: they resolve the same
 * collision in opposite directions, and which one applies is the question to
 * answer first.
 */
import React, { createContext, forwardRef, useCallback, useContext, useState } from 'react';
import { Animated, Dimensions } from 'react-native';

const { width: SCREEN_W } = Dimensions.get('window');

/**
 * How far in from the left edge a back-swipe may start — the app-wide default
 * for every pushed page. Lives here rather than in EdgeSwipePage so a pager
 * deep inside a page can reason about the same number without importing a
 * screen component.
 */
export const BACK_SWIPE_ZONE_PX = Math.round(SCREEN_W * 0.4);

// How many px of the left panel a page above is currently claiming. 0 means
// nothing up there closes on a horizontal drag, so a pager may keep them all.
const BackSwipeZoneContext = createContext(0);

/** Published by EdgeSwipePage around its content. */
export const BackSwipeZoneProvider = BackSwipeZoneContext.Provider;

/** The px of left panel owned by the nearest swipe-closable page, or 0. */
export function useBackSwipeZone() {
  return useContext(BackSwipeZoneContext);
}

/**
 * Props for a horizontal pager that must yield the back-swipe zone.
 *
 * @param enabled the pager's own scrollEnabled (it keeps its other reasons to
 *                be locked — Settings holds one page while searching).
 * @returns { scrollEnabled, onTouchStart, onTouchEnd, onTouchCancel } to spread.
 */
export function useBackSwipePager(enabled = true) {
  const zone = useBackSwipeZone();
  // Whether the touch in flight landed where the page's back-swipe starts.
  const [pageOwnsDrag, setPageOwnsDrag] = useState(false);

  const onTouchStart = useCallback(
    (e) => {
      const t = e?.nativeEvent;
      if (!t) return;
      // A SECOND finger never re-decides. Re-enabling mid-drag hands the
      // half-finished pan back to the scroll view and the tab jumps.
      if (t.touches && t.touches.length > 1) return;
      setPageOwnsDrag(t.pageX < zone);
    },
    [zone],
  );

  // Always release, on a lift AND on a cancel: a cancelled touch that never
  // released would leave the pager locked for the life of the screen.
  const release = useCallback(() => setPageOwnsDrag(false), []);

  return {
    scrollEnabled: enabled && !(zone > 0 && pageOwnsDrag),
    onTouchStart,
    onTouchEnd: release,
    onTouchCancel: release,
  };
}

/**
 * A horizontal paging ScrollView that yields its host page's back-swipe zone.
 *
 * Everything else is passed straight through, and the ref is the ScrollView's
 * own (so `scrollTo` still works). `scrollEnabled` is the pager's own reason to
 * be locked — Settings holds one page while searching — and is honoured as well
 * as the zone, never instead of it.
 *
 * The touch handlers are the guard's, so a caller passing its own `onTouchStart`
 * / `onTouchEnd` would have it silently replaced. Nothing does; compose them
 * here rather than at a call site if something ever needs both.
 */
export const BackSwipePager = forwardRef(function BackSwipePager(
  { scrollEnabled = true, children, ...rest },
  ref,
) {
  const guard = useBackSwipePager(scrollEnabled);
  return (
    <Animated.ScrollView ref={ref} horizontal pagingEnabled {...rest} {...guard}>
      {children}
    </Animated.ScrollView>
  );
});
