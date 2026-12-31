import { useContext, useEffect, useMemo, useRef } from 'react';
import { Animated, Easing } from 'react-native';
import { NavigationContext } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useChromeRoom } from './focusChromeShare';
import { frontHeader } from './frontHeader';
import { SCREEN_HEADER_H } from './headerType';
import { chatChromeNode, chromeOffsetNode, pagedChromeNode } from './scrollChrome';

/**
 * THE HEADER GOES UP WITH THE PAGE.
 *
 * Library did this first (utils/scrollChrome): scroll a page up and its title
 * and tabs go up with it, one point for one point, until only the strip under
 * the clock is left; scroll back and they come down at the same rate. Mark,
 * 2026-12-31: the same on Notes, Planner, Messages and the chats, and for the
 * music bar when it is at the top. This is that rule as something a page can
 * have in three lines, so no page writes the sums again.
 *
 *   const slide = useSlidingHeader({ pages: 3, scrollX, pageWidth });
 *   <SlidingHeader slide={slide}><ScreenHeader … /></SlidingHeader>
 *   <FlatList ref={slide.list(0)} contentContainerStyle={{ paddingTop: slide.height }} />
 *
 * The header then lies OVER the list, so the list has to start `slide.height`
 * down by its own padding, and nothing is laid out again while it moves.
 *
 * ── Why the list is linked natively and not through its onScroll ──────────
 * The header has to be on the frame of the list. A position worked out in
 * JavaScript arrives two hops late, and late by more whenever a row is being
 * built, which is what the jitter was in Library before it was a node.
 * `Animated.attachNativeEvent` ties the scroller's own native event to a value
 * and leaves the page's `onScroll` alone, so it works on a FlatList, a
 * FlashList (which calls `onScroll` as a plain function and so cannot be given
 * an `Animated.event`) and a ScrollView alike.
 */

/** The native view a list, a ScrollView or a FlashList scrolls with. */
const scrollerOf = (list) => {
  try {
    return typeof list?.getScrollableNode === 'function' ? (list.getScrollableNode() ?? list) : list;
  } catch {
    // FlashList asks its own scroller, which is not there while it unmounts.
    return null;
  }
};

/**
 * A ref for a scroller that keeps `values` on its scroll, on the UI thread.
 * `values` is any of { y, content, view }.
 *
 * They go back to 0 when the scroller is really gone: the next one mounts at
 * its top and says nothing until it is moved, and a header left where the old
 * list had it would be missing from a page that is at its beginning. A ref is
 * also taken away and given back for the SAME scroller (FlashList does it when
 * its own methods are made again), and that must not touch a header that is up.
 */
export function linkScroller({ y, content, view }) {
  let link = null;
  let last = null;
  const reset = () => { [y, content, view].forEach((v) => v?.setValue(0)); };
  return (list) => {
    if (link) { link.detach(); link = null; }
    const node = list ? scrollerOf(list) : null;
    if (node == null) {
      Promise.resolve().then(() => { if (!link && last != null) { last = null; reset(); } });
      return;
    }
    if (last != null && last !== node) reset();
    last = node;
    link = Animated.attachNativeEvent(node, 'onScroll', [{
      nativeEvent: {
        contentOffset: { y },
        ...(content ? { contentSize: { height: content } } : null),
        ...(view ? { layoutMeasurement: { height: view } } : null),
      },
    }]);
  };
}

/** Both of these, on one element. */
export function bothRefs(link, own) {
  return (instance) => {
    if (typeof own === 'function') own(instance);
    else if (own) own.current = instance;
    link(instance);
  };
}

const scrollValue = () => new Animated.Value(0, { useNativeDriver: true });

const PIN_MS = 200;
/** 1 while the header follows the list, 0 while it is held in place. */
export function usePin(pinned) {
  const loose = useRef(null);
  if (loose.current === null) loose.current = new Animated.Value(pinned ? 0 : 1, { useNativeDriver: true });
  const first = useRef(true);
  useEffect(() => {
    if (first.current) { first.current = false; return undefined; }
    const anim = Animated.timing(loose.current, {
      toValue: pinned ? 0 : 1, duration: PIN_MS, easing: Easing.out(Easing.cubic), useNativeDriver: true,
    });
    anim.start();
    return () => anim.stop();
  }, [pinned]);
  return loose.current;
}

/**
 * The header of a page, or of a pager's pages side by side.
 *
 *   rows       how tall the header is under the safe area. A page with rows
 *              that come and go (a search field, chips) passes what it measured.
 *   pages      how many pages share it, with `scrollX` and `pageWidth`
 *   stays      pages it never leaves: the calendar, which is one fixed screen
 *   home       { [page]: Animated.Value } for a page whose beginning is not
 *              offset 0 (the agenda, with the past above it)
 *   pinned     true while something under the header needs it: it comes back
 *              and stays, wherever the list is
 */
export function useSlidingHeader({
  rows = SCREEN_HEADER_H, pages = 1, scrollX = null, pageWidth = 0, stays = null, home = null,
  pinned = false,
} = {}) {
  const insets = useSafeAreaInsets();
  const { rise } = useChromeRoom();
  const held = useRef(null);
  if (held.current === null) {
    const values = Array.from({ length: pages }, scrollValue);
    const links = values.map((y) => linkScroller({ y }));
    held.current = { values, list: (i = 0) => links[i] };
  }
  const { values, list } = held.current;
  const loose = usePin(pinned);
  const height = insets.top + rows;
  const hood = Math.max(0, insets.top - rise);
  const travel = Math.max(0, height - hood);

  const offsets = useMemo(() => values.map((y, i) => (stays?.includes(i)
    ? null
    : chromeOffsetNode(home?.[i] ? Animated.subtract(y, home[i]) : y, travel)
  // `stays` and `home` are written once by the page and never change.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  )), [values, travel]);
  const hidden = useMemo(
    () => Animated.multiply(pagedChromeNode(offsets, scrollX, pageWidth), loose),
    [offsets, scrollX, pageWidth, loose],
  );
  return useMemo(
    () => ({ hidden, offsets, list, values, height, hood, travel, top: insets.top }),
    [hidden, offsets, list, values, height, hood, travel, insets.top],
  );
}

/**
 * The same for a conversation, which begins at its end (chatChromeNode). One
 * list: `list` is its ref. `rows` and `pinned` as above; a Claude session holds
 * the header in place, because its console hangs from it.
 */
export function useSlidingChatHeader({ rows, pinned = false }) {
  const insets = useSafeAreaInsets();
  const { rise } = useChromeRoom();
  const held = useRef(null);
  if (held.current === null) {
    const values = { y: scrollValue(), content: scrollValue(), view: scrollValue() };
    held.current = { values, list: linkScroller(values) };
  }
  const { values, list } = held.current;
  const loose = usePin(pinned);
  const height = insets.top + rows;
  const hood = Math.max(0, insets.top - rise);
  const travel = Math.max(0, height - hood);
  const hidden = useMemo(
    () => Animated.multiply(chatChromeNode(values, travel), loose),
    [values, travel, loose],
  );
  return useMemo(
    () => ({ hidden, list, values, height, hood, travel, top: insets.top }),
    [hidden, list, values, height, hood, travel, insets.top],
  );
}

/**
 * Tell the app which header is in front, for as long as this page is.
 *
 * The music bar at the top is drawn once, over every page (FocusChrome), and
 * goes up with whichever header is in front. `over` marks a page that lies on
 * top of a tab (EdgeSwipePage); `hidden` null is a page whose header stays.
 */
export function useFrontHeader(hidden, { over = false, active = true } = {}) {
  // From the context, not useNavigation: that one throws outside a navigator,
  // and Library is also mounted by the share target.
  const navigation = useContext(NavigationContext);
  const who = useRef({}).current;
  useEffect(() => {
    if (!active) return undefined;
    if (over) return frontHeader.cover(hidden);
    let leave = null;
    const enter = () => { leave?.(); leave = frontHeader.enter(who, hidden); };
    const exit = () => { leave?.(); leave = null; };
    if (!navigation?.addListener) { enter(); return exit; }
    if (navigation.isFocused?.() !== false) enter();
    const offs = [navigation.addListener('focus', enter), navigation.addListener('blur', exit)];
    return () => { offs.forEach((off) => off?.()); exit(); };
  }, [navigation, who, hidden, over, active]);
}
