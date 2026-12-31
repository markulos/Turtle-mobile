import { Animated } from 'react-native';

/**
 * chromeOffsetNode — how far the chrome is currently pushed off the top.
 *
 * The chrome behaves like the thing it looks like: content sitting at the top
 * of the page. Scroll down and it goes up with everything else, one point for
 * one point, until it is gone. It is back when you are back at the top. That is
 * the whole rule — `min(scrollY, maxTravel)`.
 *
 * ── Why this is a node and not arithmetic in a scroll callback ────────────
 * It used to be computed in the list's `onScroll` and pushed into an
 * Animated.Value with setValue. The maths were right and the motion still
 * stuttered, because of where it ran: native scroll → bridge → JS handler →
 * setValue → bridge → next frame. Two hops of latency on a good frame, and on a
 * bad one — a board cover decoding, a page landing, a re-render — no update at
 * all, so the chrome sat still while the list moved and then jumped to catch
 * up. No smoothing fixes that; the samples themselves arrive late and unevenly.
 *
 * An interpolation node fed by a `useNativeDriver: true` scroll event is
 * evaluated on the UI thread, on the same frame as the scroll it tracks. The JS
 * thread is never consulted and therefore cannot fall behind.
 *
 * ── Why there is no reveal-on-scroll-up ───────────────────────────────────
 * There was, briefly: an accumulator (diffClamp) that brought the chrome back
 * the moment you moved up, Pinterest-style. It needed a rebuild to reset, a
 * rebase to know where "home" was, and it made the chrome's position depend on
 * the PATH you took rather than on where you are. A position that is a pure
 * function of the scroll offset has none of that: nothing to reset, nothing to
 * strand, and it is obvious on screen — the search field is exactly where the
 * page says it is. Coming back from deep down is the
 * [`backToTopIntent`] button's job instead.
 *
 * Returns an Animated node in POINTS hidden, within [0, maxTravel].
 */
export function chromeOffsetNode(scrollY, maxTravel) {
  const max = Math.max(0, Number(maxTravel) || 0);
  // Nothing measured yet, or nothing to hide. Still a node, so callers can
  // style off the result unconditionally.
  if (!scrollY || max <= 0) return new Animated.Value(0);

  return scrollY.interpolate({
    inputRange: [0, max],
    outputRange: [0, max],
    // Both ends: rubber-band above the top must not push the chrome DOWN, and
    // past `max` there is nothing left to hide.
    extrapolate: 'clamp',
  });
}

/**
 * pagedChromeNode — one header over several pages side by side.
 *
 * Each page hides the header by its own scroll, and the pages are blended by
 * where the pager is rather than switched when it lands: a page's say fades to
 * nothing as it leaves, so the header grows back as PART of the swipe and
 * nothing snaps into place at the end of it. A page given as null never moves
 * the header, so it comes back in full as that page arrives.
 */
export function pagedChromeNode(offsets, scrollX, pageWidth) {
  const still = () => new Animated.Value(0, { useNativeDriver: true });
  if (offsets.length === 1) return offsets[0] || still();
  if (!scrollX || !(pageWidth > 0)) return offsets.find(Boolean) || still();
  return offsets
    .map((offset, i) => offset && Animated.multiply(offset, scrollX.interpolate({
      inputRange: [(i - 1) * pageWidth, i * pageWidth, (i + 1) * pageWidth],
      outputRange: [0, 1, 0],
      extrapolate: 'clamp',
    })))
    .filter(Boolean)
    .reduce((a, b) => Animated.add(a, b), still());
}

/** How much of the end of a conversation always has its header. */
export const CHAT_REST = 300;

/**
 * chatChromeNode — the same header over a conversation, which begins at its END.
 *
 * A chat opens on its newest message with everything older above it, so "how
 * far from the top" says nothing: the header has to answer to the way the
 * messages MOVE. Messages going up take it with them, messages coming down
 * bring it back, both at the page's own rate; and it is always there at the
 * newest message, because that is where a chat is at rest.
 *
 * Everything is measured from the end (`content - view - y`), which does not
 * change when older messages are added above. Measured from the top, each page
 * of history would have been one long scroll and thrown the header away.
 *
 *   walked  how far it would be gone by movement alone, within the travel
 *   left    what is still to come before the last `rest` points
 *
 * and it is the smaller of the two, so it is back before the end arrives and
 * stays. `rest` is there for sending: a new message makes the page longer and
 * the list then glides to the new end, which is movement like any other, and
 * the header would have dipped and come back at every message.
 */
export function chatChromeNode({ y, content, view }, maxTravel, rest = CHAT_REST) {
  const max = Math.max(0, Number(maxTravel) || 0);
  if (max <= 0) return new Animated.Value(0, { useNativeDriver: true });
  const within = { inputRange: [0, max], outputRange: [0, max], extrapolate: 'clamp' };
  // Pulled past the oldest message and let go, the list comes back UP on its
  // own. That is not somebody scrolling, so nothing above 0 counts.
  const from = y.interpolate({
    inputRange: [0, 1], outputRange: [0, 1], extrapolateLeft: 'clamp', extrapolateRight: 'extend',
  });
  const toEnd = Animated.subtract(Animated.subtract(content, view), from);
  const walked = Animated.diffClamp(Animated.multiply(toEnd, -1), 0, max);
  const left = toEnd.interpolate({ ...within, inputRange: [rest, rest + max] });
  const over = Animated.subtract(walked, left).interpolate(within);
  return Animated.subtract(walked, over).interpolate(within);
}

/**
 * backToTopIntent — should the "back to top" button be offered?
 *
 * The chrome only comes back at the top, so a long way down the list the way
 * home is a lot of flicking. A fast upward flick is the user already trying to
 * do that; the button is the shortcut, offered exactly then and not as
 * permanent furniture.
 *
 * Speed is measured between scroll samples rather than read from a gesture,
 * because it has to work the same during momentum — the flick is usually over
 * by the time the page is really moving.
 *
 * Thresholds are in VIEWPORTS, not points: "two screens down" means the same
 * thing on a phone and a tablet, where "1200pt" does not. The show and hide
 * distances differ on purpose — one threshold would flicker the button on and
 * off around it while a fling coasted past.
 *
 * `anchor` is caller-owned mutable state (a ref). Returns 'show', 'hide', or
 * null for "no opinion, leave it as it is".
 */

/** An upward flick of at least this many points per millisecond asks for home. */
export const FLING_UP_SPEED = 1.1;
/** Only offered from this far down, in viewports. */
export const BACK_TO_TOP_FROM = 2;
/** Withdrawn once this close to the top, in viewports. */
export const BACK_TO_TOP_HOME = 0.75;

/** A fresh anchor. `y: null` means "first sample, just take a reading". */
export const newFlingAnchor = () => ({ y: null, t: 0 });

export function backToTopIntent(y, t, anchor, viewportH) {
  const view = Number(viewportH) > 0 ? Number(viewportH) : 600;
  const offset = Number.isFinite(y) ? y : 0;
  const prevY = anchor.y;
  const prevT = anchor.t;
  anchor.y = offset;
  anchor.t = t;

  // Close enough to the top that flicking there is no chore.
  if (offset <= view * BACK_TO_TOP_HOME) return 'hide';
  if (prevY == null) return null;

  const dt = t - prevT;
  if (!(dt > 0)) return null;
  const speed = (prevY - offset) / dt;   // positive = travelling up

  if (speed >= FLING_UP_SPEED && offset >= view * BACK_TO_TOP_FROM) return 'show';
  // Heading back down at a lick: whatever the button was for, it isn't that.
  if (speed <= -FLING_UP_SPEED) return 'hide';
  return null;
}

export default chromeOffsetNode;
