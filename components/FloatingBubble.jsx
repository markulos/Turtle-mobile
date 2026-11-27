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
  runOnJS, useAnimatedStyle, useFrameCallback, useSharedValue, withSpring, withTiming,
} from 'react-native-reanimated';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { impactHaptic, tapHaptic } from '../utils/haptics';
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

/** Is the point inside the (already grown) rect? */
export function inside(p, r) {
  'worklet';
  if (!r) return false;
  return p.x > r.left && p.x < r.right && p.y > r.top && p.y < r.bottom;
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

  /**
   * ── THE DOCK ─────────────────────────────────────────────────────────
   *
   * Out through the nearest face — but only through a face that leads
   * somewhere the bubble is ALLOWED to be, and that qualifier is the whole
   * difficulty here.
   *
   * The dock is not a small object in the middle of the room. It runs
   * 10 points off each edge of a 390pt screen, so once it is grown by the
   * bubble it spans more than the entire range the bubble's corner can
   * take: there is no "left of it" or "right of it" to escape to, and
   * "below it" is off the bottom of the screen. The first version picked
   * the nearest face unconditionally, which meant a bubble that fell on
   * the bar was pushed DOWN to `dock.bottom` — outside the box — and then
   * the next frame's wall clamp shoved it straight back in. That is the
   * failure the box test caught, and the tunnelling test caught its
   * shadow: a bubble pinned inside the dock reads as having gone through.
   *
   * So each face is checked for whether its exit is inside `bounds`, and
   * only the reachable ones compete. On a phone that leaves exactly one —
   * up — and the bubble rests on the navbar, which is what it should do.
   */
  if (inside({ x, y }, dock)) {
    const upOk = dock.top >= bounds.top;
    const downOk = dock.bottom <= bounds.bottom;
    const leftOk = dock.left >= bounds.left;
    const rightOk = dock.right <= bounds.right;

    const outT = upOk ? y - dock.top : Infinity;
    const outB = downOk ? dock.bottom - y : Infinity;
    const outL = leftOk ? x - dock.left : Infinity;
    const outR = rightOk ? dock.right - x : Infinity;
    const least = Math.min(outT, outB, outL, outR);

    if (least === Infinity) {
      // Nowhere legal to go — a dock taller than the room above it, which
      // is not a phone we ship but is a state a rotation can pass through.
      // Up, and let the wall clamp decide; being above the bar is the one
      // answer that never hides the bubble behind it.
      y = bounds.top;
      vy = Math.abs(vy) * restitution;
    } else if (least === outT) { y = dock.top; vy = -Math.abs(vy) * restitution; }
    else if (least === outB) { y = dock.bottom; vy = Math.abs(vy) * restitution; }
    else if (least === outL) { x = dock.left; vx = -Math.abs(vx) * restitution; }
    else { x = dock.right; vx = Math.abs(vx) * restitution; }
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

/**
 * Where the bubble appears and returns to.
 *
 * A thrown bubble rests wherever it stops, but it has to START somewhere and
 * it has to have somewhere to go home to. The right-hand side just above the
 * dock is the Messenger convention and it is also the corner of the screen a
 * thumb already lives in.
 */
export function homeFor(bounds, size, stackIndex = 0) {
  'worklet';
  return {
    x: bounds.right,
    y: Math.max(bounds.top, bounds.bottom - stackIndex * (size + 12)),
  };
}

/**
 * The box a bubble's TOP-LEFT may occupy, and the dock inside it.
 *
 * Shared by every host so two bubbles on one screen cannot disagree about
 * where the walls are. `margin` is the gap the bubble keeps off the screen
 * edge; the dock is returned un-grown, because `obstacleFor` does that.
 */
export function boundsFor({
  width, height, topInset = 0, bottomInset = 0, size = 62, margin = 12,
}) {
  const dockTop = height - bottomInset;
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

function FloatingBubble({
  /** Mounted and catchable. Fades and shrinks away when false. */
  visible = true,
  size = 62,
  /** The box the bubble's TOP-LEFT may occupy. See `boundsFor` in the host. */
  bounds,
  /** The dock, in screen points, un-grown. Grown here. */
  obstacle = null,
  /** Which bubble in the stack this is — only affects where it first appears. */
  stackIndex = 0,
  onPress,
  children,
  style,
  testID = 'floating-bubble',
}) {
  const home = useMemo(() => homeFor(bounds, size, stackIndex), [bounds, size, stackIndex]);

  const x = useSharedValue(home.x);
  const y = useSharedValue(home.y);
  const vx = useSharedValue(0);
  const vy = useSharedValue(0);
  const grabX = useSharedValue(0);
  const grabY = useSharedValue(0);
  const dragging = useSharedValue(0);
  const held = useSharedValue(0);
  const shown = useSharedValue(visible ? 1 : 0);

  const dock = useMemo(() => obstacleFor(obstacle, size), [obstacle, size]);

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
  const frameRef = useRef(null);
  const rest = useCallback(() => { frameRef.current?.setActive(false); }, []);
  const wake = useCallback(() => { frameRef.current?.setActive(true); }, []);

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

  useEffect(() => {
    shown.value = withTiming(visible ? 1 : 0, { duration: visible ? 220 : 160 });
  }, [visible, shown]);

  // A rotation or a dock that changed height moves the walls under a bubble
  // that is already parked. Rather than leave it outside the room, walk it
  // back in — a spring, because a bubble that teleports on rotation reads as
  // a glitch rather than as the screen having changed shape.
  useEffect(() => {
    const nx = clampTo(x.value, bounds.left, bounds.right);
    const ny = clampTo(y.value, bounds.top, bounds.bottom);
    if (nx !== x.value) x.value = withSpring(nx, SETTLE);
    if (ny !== y.value) y.value = withSpring(ny, SETTLE);
  }, [bounds, x, y]);

  const pan = useMemo(() => Gesture.Pan()
    .withTestId(`${testID}-pan`)
    // Enough that a tap is a tap. Below this the bubble jumps out from under
    // a thumb that only meant to press it.
    .activeOffsetX([-6, 6])
    .activeOffsetY([-6, 6])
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
      x.value = clampTo(grabX.value + e.translationX, bounds.left, bounds.right);
      y.value = clampTo(grabY.value + e.translationY, bounds.top, bounds.bottom);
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
    }), [bounds, dragging, grabX, grabY, held, testID, vx, vy, x, y, grabbed, wake]);

  const tap = useMemo(() => Gesture.Tap()
    .withTestId(`${testID}-tap`)
    .maxDuration(10000)
    .onEnd((_e, success) => {
      if (success) runOnJS(fire)();
    }), [fire, testID]);

  // RACE, not Exclusive: whichever recognises first owns the touch, which is
  // the drag-or-press distinction the offsets above already encode.
  const gesture = useMemo(() => Gesture.Race(pan, tap), [pan, tap]);

  const bubbleStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: x.value },
      { translateY: y.value },
      { scale: (0.6 + 0.4 * shown.value) * (1 + 0.08 * held.value) },
    ],
    opacity: shown.value,
  }));

  return (
    <GestureDetector gesture={gesture}>
      <Reanimated.View
        testID={testID}
        pointerEvents={visible ? 'auto' : 'none'}
        style={[
          styles.bubble,
          { width: size, height: size, borderRadius: size / 2 },
          style,
          bubbleStyle,
        ]}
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
