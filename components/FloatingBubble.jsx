/**
 * FloatingBubble — a chat head. Throw it, bounce it off the furniture, tap it.
 *
 * Mark, 2026-11-26: "can you make the music widget be a bubble that collides
 * with the navbar like a bubble that can be thrown around the screen and on
 * tap it comes back down as a move motion transform, I want to try this as
 * something experimental similar to how the old messenger used to float
 * around your screen".
 *
 * ── WHY A FRAME LOOP AND NOT `withDecay` ─────────────────────────────────
 *
 * Reanimated's `withDecay` is the obvious tool for "throw it and let it slow
 * down", and it even clamps to a range. What it cannot do is the thing this
 * is for: BOUNCE, and bounce off an obstacle that is not a wall. A clamp
 * stops dead at the boundary; the dock is a rectangle in the middle of the
 * bottom edge, not a boundary; and two independent decays on x and y cannot
 * reflect one of their velocities because of something the OTHER axis hit.
 *
 * So the motion is integrated here, one step per frame, on the UI thread via
 * `useFrameCallback`. That hook hands us `timeSincePreviousFrame`, which
 * matters twice over: the step is frame-rate independent (a 120Hz phone and
 * a 60Hz one throw the same distance), and nothing has to ask what time it
 * is — `performance.now()` does not exist in a worklet outside the web
 * initializer, and reaching for it is a release-build crash on first touch.
 *
 * ── THE PHYSICS IS A PURE FUNCTION ───────────────────────────────────────
 *
 * `stepBubble` is the whole simulation and it is exported, pure and
 * worklet-safe. That is deliberate: a bubble that tunnels through the dock
 * on a hard flick, or jitters forever instead of settling, is a bug you
 * cannot reliably reproduce by hand and cannot see at all in a screenshot.
 * As a pure function it can be run for a thousand frames in jest and asked
 * whether it ever left the box.
 *
 * ── THE DOCK IS PASSED PRE-EXPANDED ──────────────────────────────────────
 *
 * Collision is done Minkowski-style: the obstacle is grown by the bubble's
 * own size so the bubble can be treated as a POINT (its top-left corner)
 * for the rest of the maths. `obstacleFor` does that growing, once, on the
 * JS side — so the per-frame worklet never has to know how big the bubble
 * is, and the four-way "which edge do I exit through" test stays four
 * subtractions instead of an overlap-rectangle intersection.
 */
import React, { useCallback, useEffect, useMemo, useRef } from 'react';
import { StyleSheet, View } from 'react-native';
import Reanimated, {
  runOnJS, useAnimatedReaction, useAnimatedStyle, useFrameCallback, useSharedValue,
  withSpring, withTiming,
} from 'react-native-reanimated';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { impactHaptic, tapHaptic } from '../utils/haptics';
import { TAP_SLOP } from '../utils/pressBehavior';
import { BAR_CONTENT_HEIGHT as DOCK_BAR_HEIGHT, CARD_MARGIN_H as DOCK_MARGIN_H } from './tabBarLayout';

/**
 * How a thrown bubble behaves.
 *
 * FRICTION is per 1/60s and applied as a power of the real elapsed time, so
 * it is the same slowdown however fast the display runs.
 *
 * RESTITUTION at 0.62 is a bubble rather than a billiard ball: it gives back
 * most of a gentle nudge and visibly eats a hard one, which is what stops a
 * hard flick ping-ponging round the screen for several seconds.
 *
 * SLEEP is in points per second. Below it the thing is crawling, and a
 * crawl that never quite stops is what reads as the screen being broken.
 */
export const FRICTION = 0.94;
export const RESTITUTION = 0.62;
export const SLEEP = 14;

/**
 * The fastest a throw may be. A flick can report several thousand points a
 * second, and at 3000pt/s a 60Hz frame moves the bubble 50 points — enough
 * to pass clean through the 69pt dock between one frame and the next, which
 * is the classic tunnelling bug. Capping the launch is the cheap half of the
 * fix; `stepBubble` capping the per-step distance is the other half.
 */
export const MAX_LAUNCH = 2600;

/**
 * No step may move the bubble more than this. Together with MAX_LAUNCH it is
 * what makes tunnelling impossible rather than unlikely: the dock is 69
 * points tall, so a step that can never exceed a third of that cannot cross
 * it without at least two frames inside.
 */
export const MAX_STEP = 22;

/**
 * Grow an obstacle by the bubble's size, so the bubble can be a point.
 *
 * The bubble's top-left is inside the grown rect exactly when the bubble's
 * box overlaps the real one — the standard Minkowski trick, and the reason
 * the per-frame code below has no width in it anywhere.
 */
export function obstacleFor(rect, size) {
  'worklet';
  if (!rect) return null;
  return {
    left: rect.left - size,
    top: rect.top - size,
    right: rect.right,
    bottom: rect.bottom,
  };
}

/**
 * …and the whole furniture of the screen, grown the same way.
 *
 * Mark, 2026-11-27: "make the music ball also collide with any orchestrator
 * message box". There is more than one solid thing now — the navbar on
 * every tab, and the composer on the ones that have one — so the obstacle
 * is a LIST. Nulls are dropped here rather than guarded for on every frame.
 */
export function obstaclesFor(rects, size) {
  if (!rects) return [];
  const list = Array.isArray(rects) ? rects : [rects];
  const out = [];
  for (const r of list) {
    if (r) out.push(obstacleFor(r, size));
  }
  return out;
}

/** Is the point inside the (already grown) rect? */
export function inside(p, r) {
  'worklet';
  if (!r) return false;
  return p.x > r.left && p.x < r.right && p.y > r.top && p.y < r.bottom;
}

/** …any of them? */
export function insideAny(p, rects) {
  'worklet';
  if (!rects) return false;
  for (let i = 0; i < rects.length; i += 1) {
    if (inside(p, rects[i])) return true;
  }
  return false;
}

/** Which face a push came out through, so the caller can flip that axis. */
export const FACE_NONE = 0;
export const FACE_TOP = 1;
export const FACE_BOTTOM = 2;
export const FACE_LEFT = 3;
export const FACE_RIGHT = 4;

/**
 * GET OUT OF THE DOCK, through the nearest face that leads somewhere legal.
 *
 * Shared by the throw and the DRAG, which is the point of pulling it out:
 * a bubble you can bounce off the navbar but then quietly park behind it
 * with your thumb is a bubble you have lost. One rule, both paths.
 *
 * "Somewhere legal" is the qualifier that matters, and it is not a detail.
 * The dock is not a small object in the middle of the room: it runs ten
 * points off each edge of a 390pt screen, so once it is grown by the bubble
 * it spans WIDER than the whole range the bubble's corner can take. There is
 * no "beside it" to escape to, and "below it" is off the bottom of the
 * screen. Only the faces whose exit lands inside `bounds` compete; on a
 * phone that leaves exactly one, and the bubble rests on the bar.
 */
/**
 * How many times the furniture is allowed to shove the ball in one step.
 *
 * Each pass can only move it off one solid; a second is what resolves the
 * overlap between two. The loop stops as soon as it is clear rather than
 * always paying for every pass.
 */
export const PUSH_PASSES = 3;

/**
 * ── AN EXIT HAS TO LEAD SOMEWHERE EMPTY ──────────────────────────────────
 *
 * Mark, 2026-11-27: "make the music ball also collide with any orchestrator
 * message box". The navbar stopped being the only solid thing, and the
 * moment there were two the naive rule fell apart.
 *
 * Grown by the bubble, the composer spans 525→725 and the navbar 671→802:
 * they OVERLAP. So "leave the navbar through its nearest face" is `y = 671`,
 * which is inside the composer; and "leave the composer through its nearest
 * face" is `y = 725`, which is back inside the navbar. A ball dropped
 * between them flipped from one to the other forever, and no number of
 * passes fixes a rule that is choosing wrongly — it just alternates faster.
 *
 * So a candidate exit now has to clear BOTH tests: inside the room, and not
 * inside a DIFFERENT solid. That makes the composer's "up" the only legal
 * way out of the pair, which is also the one a person would expect.
 *
 * A piece of furniture with no legal exit at all is SKIPPED rather than
 * resolved: another solid's push may free it, and jumping to the fallback
 * on the first one that happens to be checked first is how a ball wedged
 * under the composer ended up at the top of the screen.
 */
export function pushOut(p, bounds, docks) {
  'worklet';
  if (!docks || docks.length === 0) return { x: p.x, y: p.y, face: FACE_NONE };

  let x = p.x;
  let y = p.y;
  let face = FACE_NONE;

  for (let pass = 0; pass < PUSH_PASSES; pass += 1) {
    let moved = false;
    for (let i = 0; i < docks.length; i += 1) {
      const d = docks[i];
      if (!inside({ x, y }, d)) continue;

      let bestCost = Infinity;
      let bx = x;
      let by = y;
      let bf = FACE_NONE;

      for (let f = FACE_TOP; f <= FACE_RIGHT; f += 1) {
        let cx = x;
        let cy = y;
        let cost = 0;
        if (f === FACE_TOP) { cy = d.top; cost = y - d.top; }
        else if (f === FACE_BOTTOM) { cy = d.bottom; cost = d.bottom - y; }
        else if (f === FACE_LEFT) { cx = d.left; cost = x - d.left; }
        else { cx = d.right; cost = d.right - x; }

        if (cost >= bestCost) continue;
        if (cx < bounds.left || cx > bounds.right) continue;
        if (cy < bounds.top || cy > bounds.bottom) continue;

        let blocked = false;
        for (let j = 0; j < docks.length; j += 1) {
          if (j !== i && inside({ x: cx, y: cy }, docks[j])) { blocked = true; break; }
        }
        if (blocked) continue;

        bestCost = cost;
        bx = cx;
        by = cy;
        bf = f;
      }

      if (bf !== FACE_NONE) {
        x = bx;
        y = by;
        face = bf;
        moved = true;
      }
    }
    if (!moved) break;
  }

  // Genuinely boxed in — furniture taller than the room above it, which is
  // not a phone we ship but is a shape a rotation can pass through. The top
  // of the room is the one answer that never leaves the ball hidden behind
  // something, which is the failure that actually costs you the ball.
  if (insideAny({ x, y }, docks)) {
    return { x, y: bounds.top, face: FACE_BOTTOM };
  }
  return { x, y, face };
}

/**
 * How many pieces one frame may be cut into. See `stepBubble`.
 *
 * Eight at MAX_STEP is 176 points of travel in a single frame, which is as
 * much as the worst dt spike can justify and far less than a screen.
 */
export const MAX_SUBSTEPS = 8;

/**
 * ONE SUBSTEP: integrate, hit things, lose a little speed.
 *
 * Exported for the tests rather than for callers — `stepBubble` is the
 * entry point, and it is the one that decides how finely a frame has to be
 * cut up.
 */
export function substepBubble(s, dt, bounds, dock, cfg) {
  'worklet';
  const friction = cfg?.friction ?? FRICTION;
  const restitution = cfg?.restitution ?? RESTITUTION;

  let { x, y, vx, vy } = s;

  // The move, capped. The cap is the last line of defence against a dt
  // spike; `stepBubble` substeps precisely so that it rarely has to bite.
  let dx = vx * dt;
  let dy = vy * dt;
  const reach = Math.sqrt(dx * dx + dy * dy);
  if (reach > MAX_STEP) {
    const k = MAX_STEP / reach;
    dx *= k;
    dy *= k;
  }
  x += dx;
  y += dy;

  // ── the walls ──────────────────────────────────────────────────────────
  if (x < bounds.left) { x = bounds.left; vx = Math.abs(vx) * restitution; }
  if (x > bounds.right) { x = bounds.right; vx = -Math.abs(vx) * restitution; }
  if (y < bounds.top) { y = bounds.top; vy = Math.abs(vy) * restitution; }
  if (y > bounds.bottom) { y = bounds.bottom; vy = -Math.abs(vy) * restitution; }

  // ── the dock ───────────────────────────────────────────────────────────
  // `pushOut` decides where; this decides what that does to the velocity.
  const out = pushOut({ x, y }, bounds, dock);
  if (out.face !== FACE_NONE) {
    x = out.x;
    y = out.y;
    if (out.face === FACE_TOP) vy = -Math.abs(vy) * restitution;
    else if (out.face === FACE_BOTTOM) vy = Math.abs(vy) * restitution;
    else if (out.face === FACE_LEFT) vx = -Math.abs(vx) * restitution;
    else vx = Math.abs(vx) * restitution;
  }

  // ── the air ────────────────────────────────────────────────────────────
  // `dt * 60` is what makes this the same slowdown at any refresh rate, and
  // what makes substepping exact: the damping over two half-steps is the
  // same number as over one whole one.
  const damp = Math.pow(friction, dt * 60);
  vx *= damp;
  vy *= damp;

  return { x, y, vx, vy };
}

/**
 * ONE FRAME OF THE SIMULATION, cut as finely as the speed demands.
 *
 * `s` is `{ x, y, vx, vy }` — the top-left corner and the velocity in points
 * per second. `dt` is seconds. `bounds` is the range the CORNER may take, so
 * the bubble's size is already folded into it. `dock` is a grown obstacle
 * from `obstacleFor`, or null.
 *
 * ── WHY IT SUBSTEPS RATHER THAN JUST CAPPING ─────────────────────────────
 *
 * A hard flick reports a couple of thousand points a second. At 60Hz that
 * is thirty-odd points in one frame, and the navbar is sixty-nine tall —
 * so a single integration can start above the bar and finish below it
 * having never once been inside it. Capping the distance stops the
 * tunnelling but breaks something subtler: the cap bites at 60Hz and not at
 * 120, so the same throw goes a different distance on a ProMotion phone.
 * That is a bug nobody on a 60Hz device could ever reproduce.
 *
 * Cutting the frame into pieces small enough that none of them can skip the
 * bar fixes both at once, and because the damping is a power of elapsed
 * time it composes exactly — two half-steps lose precisely what one whole
 * step would.
 *
 * Returns a new state plus `asleep`, the caller's cue to stop asking for
 * frames.
 */
export function stepBubble(s, dt, bounds, dock, cfg) {
  'worklet';
  const sleep = cfg?.sleep ?? SLEEP;

  const speed = Math.sqrt(s.vx * s.vx + s.vy * s.vy);
  const want = Math.ceil((speed * dt) / MAX_STEP);
  const steps = Math.max(1, Math.min(MAX_SUBSTEPS, want || 1));
  const sub = dt / steps;

  let cur = s;
  for (let i = 0; i < steps; i += 1) {
    cur = substepBubble(cur, sub, bounds, dock, cfg);
  }

  const asleep = Math.abs(cur.vx) < sleep && Math.abs(cur.vy) < sleep;
  return {
    x: cur.x,
    y: cur.y,
    vx: asleep ? 0 : cur.vx,
    vy: asleep ? 0 : cur.vy,
    asleep,
  };
}

/** Clamp a corner into the box. Used while a finger is driving it. */
export function clampTo(v, lo, hi) {
  'worklet';
  return v < lo ? lo : v > hi ? hi : v;
}

/** How far a parked bubble floats clear of the navbar it sits on. */
export const HOME_GAP = 10;

/**
 * Where the bubble idles.
 *
 * Mark, 2026-11-26: "the bubble for music player idle should be over the
 * navbar so it can be accessed easily."
 *
 * ── WHY IT CANNOT SIMPLY BE THE BOTTOM-RIGHT CORNER ──────────────────────
 *
 * It was, and that put it BEHIND the dock. The bubble's corner may go as low
 * as `bounds.bottom` — the screen's foot less the bubble and a margin, 770
 * on an 844pt phone — and the dock's capsule runs 733 to 802. So a bubble
 * parked at the legal bottom had 32 of its 62 points covered by the navbar
 * and the rest poking into the home-indicator strip. Half a circle you
 * cannot tap, which is exactly what Mark saw.
 *
 * It is not a z-order problem and cannot be fixed as one: the dock is a
 * sibling of the screen in the navigator, painted after everything the
 * screen draws, so nothing inside a screen can be over it. The bubble has
 * to sit ABOVE the bar instead — which is also where a thumb resting on the
 * dock already is.
 *
 * `docks` are the GROWN obstacles, so each `top` is already the lowest
 * corner that still clears that piece of furniture. The ball rests above
 * the HIGHEST of them — on the Turtle tab that is the composer rather than
 * the navbar, and parking under the composer would be the same mistake as
 * parking under the dock.
 */
/**
 * @param preferX where the ball was ASKED to land, if anywhere. Mark,
 *   2026-11-28: "also let it go to where the user clicked on for the
 *   navbar" — a bar that balls itself because you pressed a tab should
 *   leave the ball under your finger, not fly to the corner. Clamped to
 *   the bounds, so a press at the very edge still lands on screen.
 */
export function homeFor(bounds, docks, size, stackIndex = 0, preferX) {
  'worklet';
  let floor = bounds.bottom;
  if (docks) {
    for (let i = 0; i < docks.length; i += 1) {
      const d = docks[i];
      // Only furniture the ball would actually land ON — something off to
      // one side of the home column is not a floor for it.
      if (d && bounds.right > d.left && bounds.right < d.right) {
        floor = Math.min(floor, d.top - HOME_GAP);
      }
    }
  }
  const wanted = Number.isFinite(preferX) ? preferX : bounds.right;
  return {
    x: Math.min(bounds.right, Math.max(bounds.left, wanted)),
    y: Math.max(bounds.top, floor - stackIndex * (size + HOME_GAP)),
  };
}

/**
 * The box a bubble's TOP-LEFT may occupy, and the dock inside it.
 *
 * Shared by every host so two bubbles on one screen cannot disagree about
 * where the walls are. `margin` is the gap the bubble keeps off the screen
 * edge; the dock is returned un-grown, because `obstacleFor` does that.
 *
 * ── `dockRoom`, NOT the safe-area inset ──────────────────────────────────
 *
 * It is `dockOccupied(insets.bottom)` — the capsule, the gap it floats
 * above the edge AND the home-indicator inset, which on a notched phone is
 * 111 points rather than 34. The parameter was called `bottomInset` and the
 * first caller outside this file duly passed `insets.bottom`, which put the
 * dock rectangle 77 points too low: mostly off the bottom of the screen,
 * so the ball sailed straight through where the navbar actually is and
 * idled over it. The name was the whole bug, so the name changed.
 */
export function boundsFor({
  width, height, topInset = 0, dockRoom = 0, size = 62, margin = 12,
}) {
  const dockTop = height - dockRoom;
  return {
    bounds: {
      left: margin,
      top: topInset + margin,
      right: Math.max(margin, width - size - margin),
      bottom: Math.max(topInset + margin, height - size - margin),
    },
    // The floating capsule itself: inset CARD_MARGIN_H either side, sitting
    // BAR_CONTENT_HEIGHT tall at the top of the room the dock occupies. The
    // home-indicator inset below it is empty, which is why this is not
    // simply "everything under dockTop".
    dock: {
      left: DOCK_MARGIN_H,
      right: width - DOCK_MARGIN_H,
      top: dockTop,
      bottom: dockTop + DOCK_BAR_HEIGHT,
    },
  };
}

const SETTLE = { damping: 18, stiffness: 180, mass: 0.7 };

/**
 * ── THE MORPH ────────────────────────────────────────────────────────────
 *
 * Mark, 2026-11-26: "on pull down let it turn into a ball by morphing into
 * one … and make it bounce off the navbar on pull down as it morphs".
 *
 * The first version handed over: the bar slid away and a ball faded in
 * where it had been. Two objects, and it read as two.
 *
 * So the bubble can start life as the BAR'S OWN RECTANGLE and become a ball
 * over the course of the gesture. `morph` is a shared value the host drives
 * — the card's own `tucked`, so it is 1:1 with the finger — and `from` is
 * the rect it starts at. At 0 this view is the bar, at 1 it is the ball,
 * and the card fades its own glass out underneath over the same range. One
 * object changing shape, which is what a morph is.
 *
 * Interpolating WIDTH and HEIGHT is a layout write per frame, which this
 * codebase otherwise avoids. Affordable for the same reason the card's own
 * glass animates its edges: there is one child, it is an absolute fill, and
 * it only moves while a finger does.
 */
export function lerp(a, b, t) {
  'worklet';
  return a + (b - a) * t;
}

/**
 * How hard the ball is dropped onto the navbar when the morph finishes.
 *
 * Mark asked for it to bounce off the bar as it morphs. It settles ten
 * points above the dock, so without a shove there is nothing to bounce
 * off — this is the push that makes the landing a landing.
 */
export const DROP_VELOCITY = 1150;

/**
 * ── IT GETS OUT OF THE WAY WHEN YOU STOP PLAYING WITH IT ─────────────────
 *
 * Mark, 2026-11-27: "make the music bubble very close to transparent when
 * left on idle and colour again on move".
 *
 * A chat head is parked over somebody's actual work. At full strength it is
 * a permanent 62pt hole in whatever you are reading, and the longer it sits
 * the more it is in the way — but it still has to be findable, because it
 * is the only way back to the bar. A ghost is the answer to both: present
 * enough to know where it is, faint enough to read through.
 *
 * IDLE_AFTER_MS is deliberately longer than a throw takes to settle, so a
 * ball you are bouncing around does not keep dimming between bounces.
 */
export const IDLE_OPACITY = 0.22;
export const IDLE_AFTER_MS = 1800;
export const IDLE_FADE_MS = 520;
/** Coming back is FASTER than going: a touch should feel answered. */
export const ROUSE_MS = 130;
/** How long a finger rests before it is a hold. */
export const HOLD_MS = 400;
const TAP_ACTIONS = [{ name: 'activate' }];
const HOLD_ACTIONS = [{ name: 'activate' }, { name: 'longpress', label: 'Pause or play' }];

function FloatingBubble({
  /** Mounted and catchable. Fades and shrinks away when false. */
  visible = true,
  /**
   * Whether it takes touches. Separate from `visible` so a host can keep
   * it MOUNTED and silent — which is how the morph has no delay in it: a
   * ball that waits for a React render to mount cannot start moving on the
   * same frame as the finger, and the gap reads as the bar fading out
   * before anything arrives.
   */
  interactive = true,
  size = 62,
  /** The box the bubble's TOP-LEFT may occupy. See `boundsFor` in the host. */
  bounds,
  /**
   * The solid furniture, in screen points, un-grown — one rect or a list of
   * them. The navbar on every tab, plus the composer where there is one.
   */
  obstacle = null,
  /** Which bubble in the stack this is — only affects where it first appears. */
  stackIndex = 0,
  /** Where to park, when something asked for a spot. See homeFor. */
  homeX,
  /**
   * 0 → 1, bar to ball. A shared value, driven by the host's own gesture.
   * Omit it and the bubble is simply always a ball.
   */
  morph = null,
  /** The rect it morphs OUT of: `{ x, y, width, height, radius }`. */
  from = null,
  onPress,
  /** A finger that stays put. Omit it and a hold is nothing. */
  onHold = null,
  /** Never fades while true: something on screen is talking about it. */
  awakeWhile = false,
  /** What a screen reader says, and what its two actions do. */
  label,
  children,
  style,
  testID = 'floating-bubble',
}) {
  const dock = useMemo(() => obstaclesFor(obstacle, size), [obstacle, size]);
  const home = useMemo(
    () => homeFor(bounds, dock, size, stackIndex, homeX),
    [bounds, dock, size, stackIndex, homeX],
  );

  const x = useSharedValue(home.x);
  const y = useSharedValue(home.y);
  const vx = useSharedValue(0);
  const vy = useSharedValue(0);
  const grabX = useSharedValue(0);
  const grabY = useSharedValue(0);
  const dragging = useSharedValue(0);
  const held = useSharedValue(0);
  const shown = useSharedValue(visible ? 1 : 0);

  /**
   * The loop only runs while the bubble is actually moving.
   *
   * `autostart: false`, and `setActive` is a JS call — so the worklet asks
   * for it through `runOnJS` when it falls asleep. A no-op worklet sixty
   * times a second for a bubble that has been sitting still since this
   * morning is exactly the sort of thing that makes a phone warm.
   *
   * THROUGH A REF, because the two need each other: the loop has to be able
   * to stop itself, and `useFrameCallback` only hands back the handle that
   * does the stopping after it has been given the loop. Reaching for `frame`
   * directly from the worklet is a `const` used before its declaration —
   * which, because the worklet's closure is built while this renders, is a
   * ReferenceError on the first frame rather than anything subtle.
   */
  /**
   * How much COLOUR it has: 1 while it is being used, IDLE_OPACITY once it
   * has been left alone. Separate from `shown` (which is the mount fade) so
   * the two can never fight — a ball dimming while it arrives, or waking up
   * while it leaves, is one value doing two jobs.
   */
  const awake = useSharedValue(1);
  const idleTimer = useRef(null);
  const stopIdleClock = useCallback(() => {
    if (idleTimer.current) {
      clearTimeout(idleTimer.current);
      idleTimer.current = null;
    }
  }, []);
  /** Left alone — start counting down to the ghost. */
  const goIdle = useCallback(() => {
    stopIdleClock();
    if (awakeWhile) return;
    idleTimer.current = setTimeout(() => {
      awake.value = withTiming(IDLE_OPACITY, { duration: IDLE_FADE_MS });
    }, IDLE_AFTER_MS);
  }, [awake, stopIdleClock, awakeWhile]);
  /** Touched or thrown — full colour, now. */
  const rouse = useCallback(() => {
    stopIdleClock();
    awake.value = withTiming(1, { duration: ROUSE_MS });
  }, [awake, stopIdleClock]);

  const frameRef = useRef(null);
  // The physics has stopped, so the ball has been left where it landed.
  const rest = useCallback(() => {
    frameRef.current?.setActive(false);
    goIdle();
  }, [goIdle]);
  const wake = useCallback(() => {
    frameRef.current?.setActive(true);
    rouse();
  }, [rouse]);

  const frame = useFrameCallback((info) => {
    'worklet';
    if (dragging.value) return;
    const dt = Math.min(0.034, Math.max(0.001, (info.timeSincePreviousFrame ?? 16) / 1000));
    const next = stepBubble(
      { x: x.value, y: y.value, vx: vx.value, vy: vy.value }, dt, bounds, dock,
    );
    // One write each, and the order is not load-bearing here — nothing
    // reacts to these but the style below, which reads all four.
    x.value = next.x;
    y.value = next.y;
    vx.value = next.vx;
    vy.value = next.vy;
    if (next.asleep) runOnJS(rest)();
  }, false);
  frameRef.current = frame;

  const fire = useCallback(() => {
    tapHaptic();
    onPress?.();
  }, [onPress]);
  const grabbed = useCallback(() => { impactHaptic('light'); }, []);
  const hold = useCallback(() => {
    impactHaptic('medium');
    onHold?.();
    goIdle();
  }, [onHold, goIdle]);

  useEffect(() => {
    shown.value = withTiming(visible ? 1 : 0, { duration: visible ? 220 : 160 });
  }, [visible, shown]);

  /**
   * A ball that arrives already parked never runs the physics, so `rest`
   * never fires and it would stay at full strength forever — which is
   * every tab but the one you balled it on. Start the clock on mount, and
   * stop it on the way out so a timer cannot fire into a dead component.
   */
  useEffect(() => {
    if (awakeWhile) rouse();
    else goIdle();
    return stopIdleClock;
  }, [awakeWhile, goIdle, rouse, stopIdleClock]);

  /**
   * ── IT LANDS ─────────────────────────────────────────────────────────
   *
   * Mark, 2026-11-26: "make it bounce off the navbar on pull down as it
   * morphs". The ball finishes the morph a few points above the dock, so
   * on its own it would simply appear there. This drops it the moment the
   * morph completes: it falls, hits the bar, and bounces — which is both
   * what was asked for and the thing that tells you, without a word, that
   * this is now a physical object you can throw.
   *
   * On the CROSSING, not on the value: a reaction that fired whenever
   * `morph` was 1 would re-drop the ball on every frame it sat still.
   */
  useAnimatedReaction(
    () => (morph ? morph.value : 0),
    (now, prev) => {
      if (prev === null || !morph) return;
      if (now >= 1 && prev < 1) {
        vy.value = DROP_VELOCITY;
        runOnJS(wake)();
      }
    },
    [morph],
  );

  // A rotation, or a dock that changed height, moves the walls under a
  // bubble that is already parked. Rather than leave it outside the room —
  // or, worse, inside the navbar — walk it back to somewhere legal. A
  // spring, because a bubble that teleports on rotation reads as a glitch
  // rather than as the screen having changed shape.
  useEffect(() => {
    const p = pushOut({
      x: clampTo(x.value, bounds.left, bounds.right),
      y: clampTo(y.value, bounds.top, bounds.bottom),
    }, bounds, dock);
    if (p.x !== x.value) x.value = withSpring(p.x, SETTLE);
    if (p.y !== y.value) y.value = withSpring(p.y, SETTLE);
  }, [bounds, dock, x, y]);

  const pan = useMemo(() => Gesture.Pan()
    .withTestId(`${testID}-pan`)
    // Enough that a tap is a tap. Below this the bubble jumps out from under
    // a thumb that only meant to press it.
    .activeOffsetX([-6, 6])
    .activeOffsetY([-6, 6])
    // ON THE TOUCH, not on the drag. `onBegin` fires the moment a finger
    // lands, before the 6pt threshold decides whether this is a drag or a
    // tap — so the ball has its colour back by the time you have moved far
    // enough to be sure, and a plain tap wakes it too.
    .onBegin(() => { runOnJS(rouse)(); })
    .onStart(() => {
      dragging.value = 1;
      // The throw starts from rest: a grab mid-flight is a catch, and a
      // catch that kept the old velocity would fling on release from a
      // finger that had stopped.
      vx.value = 0;
      vy.value = 0;
      grabX.value = x.value;
      grabY.value = y.value;
      held.value = withSpring(1, SETTLE);
      runOnJS(grabbed)();
    })
    .onUpdate((e) => {
      // The navbar is solid to a FINGER too, not only to a throw. Without
      // this you can bounce the bubble off the dock all day and then
      // quietly park it behind the dock by hand, which is a bubble you have
      // lost — nothing inside a screen paints over the tab bar.
      const p = pushOut({
        x: clampTo(grabX.value + e.translationX, bounds.left, bounds.right),
        y: clampTo(grabY.value + e.translationY, bounds.top, bounds.bottom),
      }, bounds, dock);
      x.value = p.x;
      y.value = p.y;
    })
    .onEnd((e) => {
      dragging.value = 0;
      held.value = withSpring(0, SETTLE);
      // Capped — see MAX_LAUNCH. A flick reports speeds a simulation cannot
      // integrate safely at 60Hz.
      const vxe = Math.max(-MAX_LAUNCH, Math.min(MAX_LAUNCH, e.velocityX));
      const vye = Math.max(-MAX_LAUNCH, Math.min(MAX_LAUNCH, e.velocityY));
      vx.value = vxe;
      vy.value = vye;
      runOnJS(wake)();
    }), [bounds, dock, dragging, grabX, grabY, held, testID, vx, vy, x, y, grabbed, rouse, wake]);

  const tap = useMemo(() => Gesture.Tap()
    .withTestId(`${testID}-tap`)
    .maxDuration(10000)
    .maxDistance(TAP_SLOP)
    .onEnd((_e, success) => {
      if (success) runOnJS(fire)();
    }), [fire, testID]);

  const canHold = !!onHold;
  const long = useMemo(() => Gesture.LongPress()
    .withTestId(`${testID}-hold`)
    .enabled(canHold)
    .minDuration(HOLD_MS)
    .maxDistance(TAP_SLOP)
    .onStart(() => { runOnJS(hold)(); }), [canHold, hold, testID]);

  // RACE, not Exclusive: whichever recognises first owns the touch, which is
  // the drag-or-press distinction the offsets above already encode. A hold
  // wins at its own moment, so the tap under the same finger never fires.
  const gesture = useMemo(() => Gesture.Race(pan, long, tap), [pan, long, tap]);

  const onAction = useCallback((e) => {
    if (e.nativeEvent.actionName === 'longpress') hold();
    else fire();
  }, [fire, hold]);

  const bubbleStyle = useAnimatedStyle(() => {
    // No `from` rect means there is nothing to morph out of: it is a ball
    // from the first frame, which is what the focus bubble wants.
    const m = morph && from ? Math.min(1, Math.max(0, morph.value)) : 1;
    // The press swell rides on TOP of the morph, so grabbing it mid-change
    // still answers the thumb.
    const swell = 1 + 0.08 * held.value;
    // Two opacities, multiplied: `shown` is arriving and leaving, `awake`
    // is the idle ghost. Mid-MORPH it is forced to full strength — the ball
    // is the bar at that moment, and a bar that faded as you pulled it down
    // would read as the card being deleted rather than changing shape.
    // …and INVISIBLE until the morph has actually started. The host keeps
    // this mounted while a bar is on screen so there is no render between
    // the finger moving and the ball existing; at m = 0 it is sitting
    // exactly on top of that bar, so it has to not be drawn.
    const born = morph && from ? (m > 0 ? 1 : 0) : 1;
    const colour = (m < 1 ? 1 : awake.value) * born;
    if (m >= 1) {
      return {
        width: size,
        height: size,
        borderRadius: size / 2,
        transform: [
          { translateX: x.value },
          { translateY: y.value },
          { scale: (0.6 + 0.4 * shown.value) * swell },
        ],
        opacity: shown.value * colour,
      };
    }
    return {
      width: lerp(from.width, size, m),
      height: lerp(from.height, size, m),
      borderRadius: lerp(from.radius, size / 2, m),
      transform: [
        { translateX: lerp(from.x, x.value, m) },
        { translateY: lerp(from.y, y.value, m) },
        { scale: swell },
      ],
      opacity: shown.value * colour,
    };
  });

  return (
    <GestureDetector gesture={gesture}>
      <Reanimated.View
        testID={testID}
        // Not catchable until it IS a ball. Mid-morph the card's own drag
        // owns the finger — one drag, one owner — and a second handler
        // under the same thumb is how a pull-down turns into a throw
        // nobody asked for.
        pointerEvents={visible && interactive ? 'auto' : 'none'}
        accessible={!!label && visible && interactive}
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityActions={canHold ? HOLD_ACTIONS : TAP_ACTIONS}
        onAccessibilityAction={onAction}
        style={[styles.bubble, style, bubbleStyle]}
      >
        {children}
      </Reanimated.View>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({
  bubble: {
    position: 'absolute',
    left: 0,
    top: 0,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
    // The same two-cast shadow the card wears, so a bubble reads as the same
    // object lifted off the page rather than as a sticker on it.
    boxShadow: [
      { offsetX: 0, offsetY: 4, blurRadius: 12, color: 'rgba(0,0,0,0.30)' },
      { offsetX: 0, offsetY: 12, blurRadius: 28, color: 'rgba(0,0,0,0.24)' },
    ],
  },
});

export default React.memo(FloatingBubble);
