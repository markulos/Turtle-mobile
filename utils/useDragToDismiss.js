/**
 * useDragToDismiss — the gesture half of dragToDismiss.
 *
 * Returns the PanResponder handlers to spread on a full-screen overlay, plus
 * the two animated styles it drives: one for the content (translate + scale)
 * and one for the backdrop (opacity). Both run on the NATIVE DRIVER, so the
 * drag never touches the JS thread after the responder is granted.
 *
 * PanResponder and the legacy Animated API rather than Reanimated,
 * deliberately: the surfaces this is used on are in-tree overlays inside an
 * EdgeSwipePage, which drives itself the same way, and
 * `onMoveShouldSetPanResponder` is the mechanism that lets this DECLINE a
 * horizontal page-swipe and a pinch instead of fighting them.
 *
 * ── The two phases ───────────────────────────────────────────────────────
 *
 * HELD: `drag` follows the finger and everything interpolates off it.
 * RELEASED-TO-CLOSE: `drag` is frozen at the value it had, and a second
 * value flies 0 → 1 from there to the source rect. Two phases rather than
 * one continuous value because the flight's start depends on where the
 * finger let go, and an interpolation cannot be re-aimed mid-animation.
 */
import { useCallback, useMemo, useRef, useState } from 'react';
import { Animated, PanResponder } from 'react-native';
import {
  DRAG_MIN_BACKDROP,
  DRAG_SCALE_SPAN,
  claimsGesture,
  dragScale,
  flightTo,
  shouldDismiss,
} from './dragToDismiss';

const FLIGHT_MS = 220;
const HOME_SPRING = { useNativeDriver: true, bounciness: 2, speed: 14 };

export default function useDragToDismiss({
  /** Window size — the flight is computed against it. */
  width, height,
  /** Where the viewer was opened from, in window coords. May be null. */
  from = null,
  /** Called once the picture has landed. */
  onClose,
  /** Off while another gesture owns the screen (a zoomed page, a scrub). */
  enabled = true,
}) {
  const drag = useRef(new Animated.Value(0)).current;
  const flight = useRef(new Animated.Value(0)).current;
  // A render at release is fine — one frame, and the native driver owns
  // everything after it. It is what lets the two phases use different
  // interpolations instead of one compromised value.
  const [closing, setClosing] = useState(false);
  const fromRef = useRef(from);
  fromRef.current = from;
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  const home = useCallback(() => {
    Animated.spring(drag, { toValue: 0, ...HOME_SPRING }).start();
  }, [drag]);

  // Declared ABOVE `fly`, which reads it. It is only read when `fly` is
  // called, so the order is not strictly required — but a const used above
  // its own declaration arrives as `undefined` under this transform rather
  // than throwing, and that is not a thing to leave to timing.
  const flightStart = useRef({ at: 0, target: { x: 0, y: 0, scale: 1 } });

  const fly = useCallback((startedAt) => {
    const target = flightTo(fromRef.current, { width, height });
    setClosing(true);
    flight.setValue(0);
    // `startedAt` is captured for the interpolation below, which is built
    // from it at render — see the `closing` branch in `contentStyle`.
    flightStart.current = { at: startedAt, target };
    Animated.timing(flight, {
      toValue: 1, duration: FLIGHT_MS, useNativeDriver: true,
    }).start(({ finished }) => { if (finished) closeRef.current?.(); });
  }, [flight, width, height]);


  const responder = useMemo(() => PanResponder.create({
    onStartShouldSetPanResponder: () => false,
    onMoveShouldSetPanResponder: (_e, g) => enabled && !closing && claimsGesture(g.dx, g.dy),
    onPanResponderMove: (_e, g) => { drag.setValue(g.dy); },
    onPanResponderTerminationRequest: () => false,
    onPanResponderRelease: (_e, g) => {
      if (shouldDismiss(g.dy, g.vy)) fly(g.dy);
      else home();
    },
    onPanResponderTerminate: () => home(),
  }), [drag, enabled, closing, fly, home]);

  const contentStyle = useMemo(() => {
    if (closing) {
      const { at, target } = flightStart.current;
      const startScale = dragScale(at);
      return {
        transform: [
          { translateX: flight.interpolate({ inputRange: [0, 1], outputRange: [0, target.x] }) },
          { translateY: flight.interpolate({ inputRange: [0, 1], outputRange: [at, target.y] }) },
          { scale: flight.interpolate({ inputRange: [0, 1], outputRange: [startScale, target.scale] }) },
        ],
        opacity: flight.interpolate({ inputRange: [0, 0.7, 1], outputRange: [1, 0.9, 0] }),
      };
    }
    return {
      transform: [
        { translateY: drag },
        {
          scale: drag.interpolate({
            inputRange: [-DRAG_SCALE_SPAN, 0, DRAG_SCALE_SPAN],
            outputRange: [dragScale(DRAG_SCALE_SPAN), 1, dragScale(DRAG_SCALE_SPAN)],
            extrapolate: 'clamp',
          }),
        },
      ],
    };
  }, [closing, drag, flight]);

  /**
   * The backdrop thins as the picture is pulled away, which is what makes the
   * gesture feel like lifting it off the page rather than sliding a sheet.
   * It keeps thinning through the flight so the page underneath is already
   * visible when the picture lands on its tile.
   */
  const backdropStyle = useMemo(() => ({
    opacity: closing
      ? flight.interpolate({ inputRange: [0, 1], outputRange: [DRAG_MIN_BACKDROP, 0] })
      : drag.interpolate({
        inputRange: [-DRAG_SCALE_SPAN, 0, DRAG_SCALE_SPAN],
        outputRange: [DRAG_MIN_BACKDROP, 1, DRAG_MIN_BACKDROP],
        extrapolate: 'clamp',
      }),
  }), [closing, drag, flight]);

  /** Put it back where it started — for a viewer that is reopened. */
  const reset = useCallback(() => {
    drag.setValue(0);
    flight.setValue(0);
    setClosing(false);
  }, [drag, flight]);

  return { panHandlers: responder.panHandlers, contentStyle, backdropStyle, closing, reset };
}
