/**
 * dragToDismiss — the rules for pulling a full-screen viewer down to close,
 * with no React and no Animated in them.
 *
 * Mark, 2026-11-20: "allow to pull down to close like it is in the photos
 * vault where it closes in size to the source smoothly."
 *
 * The vault's own viewer (PhotoViewer) does this with a tuned Reanimated
 * stage — shared values, worklets, a measured cell. That machine is not
 * liftable into the message and shared-folder viewers: they are in-tree
 * overlays inside an EdgeSwipePage, which drives itself with PanResponder and
 * the legacy Animated API, and every gesture here has to decline politely to
 * a horizontal pager and a pinch-zoom ScrollView underneath it. So the FEEL
 * is copied and the mechanism is the one its neighbours already use.
 *
 * What lives here is the arithmetic, which is the part worth testing: a
 * device cannot be asked whether 0.82 was the right scale, but it can be
 * asked whether a drag of 300 closes and a drag of 40 does not.
 */

/** How far down a drag must get before releasing it means "close". */
export const DISMISS_DISTANCE = 110;

/** …or how fast it must be going. A flick closes without travelling far. */
export const DISMISS_VELOCITY = 0.8;

/** The drag at which the picture has shrunk as far as it will while held. */
export const DRAG_SCALE_SPAN = 420;

/** How small the picture gets at the far end of a drag — held, not released. */
export const DRAG_MIN_SCALE = 0.78;

/** How dark the backdrop stays at the far end of a drag. */
export const DRAG_MIN_BACKDROP = 0.2;

/**
 * Is this gesture OURS?
 *
 * Deliberately strict, because three things want the same finger: a
 * horizontal pager between photos, a pinch-zoom ScrollView inside each page,
 * and this. A drag is only a dismiss when it is clearly vertical AND has
 * travelled far enough to be a drag rather than a tap's wobble — which means
 * a diagonal swipe still pages, and the viewer never swallows a scroll.
 *
 * Upward drags count too: the gesture reads as "throw it away", and refusing
 * the upward half is the kind of asymmetry you feel without being able to
 * name it.
 */
export function claimsGesture(dx, dy, { slop = 10, bias = 1.6 } = {}) {
  const down = Math.abs(dy);
  return down > slop && down > Math.abs(dx) * bias;
}

/** Should releasing here close it, or spring back? */
export function shouldDismiss(dy, vy, {
  distance = DISMISS_DISTANCE, velocity = DISMISS_VELOCITY,
} = {}) {
  // A fast flick counts only if it is going the way the finger is: a quick
  // down-then-up correction should put the picture back, not throw it away.
  if (Math.abs(vy) >= velocity && Math.sign(vy) === Math.sign(dy || vy)) return true;
  return Math.abs(dy) >= distance;
}

/** How big the picture is while a drag of `dy` is being held. */
export function dragScale(dy, { span = DRAG_SCALE_SPAN, min = DRAG_MIN_SCALE } = {}) {
  const t = Math.min(1, Math.abs(dy) / span);
  return 1 - (1 - min) * t;
}

/**
 * WHERE IT FLIES TO — the source thumbnail, if we were told where that is.
 *
 * `from` is the tapped tile's rect in window coordinates, measured at the
 * moment of the tap. Returns the translate and scale that land a full-screen
 * picture on top of it, so the close reads as the picture going back where it
 * came from rather than as a card sliding off a screen.
 *
 * Null `from` — a caller that did not measure, or a tile that has since
 * scrolled away — returns a straight shrink in place. That is the honest
 * fallback: flying to a remembered rect that is no longer under anything
 * looks worse than not flying at all.
 */
export function flightTo(from, screen) {
  const w = screen?.width || 0;
  const h = screen?.height || 0;
  if (!from || !w || !h || !from.width || !from.height) {
    return { x: 0, y: 0, scale: DRAG_MIN_SCALE };
  }
  const toCx = from.x + from.width / 2;
  const toCy = from.y + from.height / 2;
  return {
    x: toCx - w / 2,
    y: toCy - h / 2,
    // The tile is a SQUARE crop of a picture drawn `contain`, so matching its
    // width is the closer of the two fits — matching height would leave a
    // landscape photo wider than the tile it is landing on.
    scale: Math.max(0.05, from.width / w),
  };
}
