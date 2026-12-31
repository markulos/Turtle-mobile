import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Modal,
  Animated,
  Keyboard,
  PanResponder,
  Dimensions,
  StyleSheet,
  View,
} from 'react-native';
import { useTheme } from '../../../context/ThemeContext';
import FocusBarOverlay from '../../../components/FocusBarOverlay';
import { bringBarOut } from '../../../utils/dockBar';
import { useFrontHeader } from '../../../utils/slidingHeader';
import { useEdgeSwipeSuppressed } from '../../../utils/edgeSwipeGuard';
import { BACK_SWIPE_ZONE_PX, BackSwipeZoneProvider } from '../../../utils/backSwipeZone';

const { width: SCREEN_W } = Dimensions.get('window');
// Where a back-swipe may START. Not a bezel strip — the whole LEFT PANEL of the
// page, app-wide: a 44pt bezel meant you had to hunt for the edge, and every
// page in the app shares this default so the gesture feels the same everywhere.
//
// Wide is safe for a child that takes its drag through the JS responder system,
// because the responder below is `onMoveShouldSetPanResponder`, NOT the Capture
// variant: those children get the gesture first. It is NOT safe for a native
// horizontal ScrollView (a pager, a chip rail), whose own pan recogniser never
// passes through that negotiation — it scrolls AND the page slides. Such a
// child yields the zone instead, which is what the provider below is for; see
// `utils/backSwipeZone`.
const EDGE_ZONE_PX = BACK_SWIPE_ZONE_PX;
// Commit thresholds — either drag a third of the way across, or flick rightward
// fast enough.
const COMMIT_DX = SCREEN_W * 0.3;
const COMMIT_VX = 0.5;
// A flick back to the left as the finger lets go is a change of mind, however
// far the page had come. iOS reads its own back swipe the same way.
const CANCEL_VX = -0.3;

/** Does a back drag that ends here close the page? `dx` in points, `vx` in points a ms. */
export function backSwipeCloses(dx, vx) {
  if (vx < CANCEL_VX) return false;
  return dx > COMMIT_DX || vx > COMMIT_VX;
}

/**
 * EdgeSwipePage — an Instagram-style pushed PAGE (vs a sheet). It's a
 * transparent, over-full-screen Modal (so it reliably stacks over other pages
 * on iOS — see the nested-pageSheet gotcha) whose opaque content slides in from
 * the RIGHT edge and can be dragged back with a left-edge swipe. Releasing past
 * a threshold (or a fast flick) calls onClose; a short drag springs back.
 *
 * Dragging the page rightward reveals whatever sits beneath it (the page below,
 * or the Turtle tab), so a left-edge swipe "goes back" exactly like a nav stack.
 *
 * Props:
 *   visible   — show/hide. Toggling it animates the page in/out.
 *   onClose() — called when the page should be dismissed (X or a committed swipe).
 *   children  — the page content (laid out full-screen; add your own top inset).
 *   overlay   — render as an in-tree absolute-fill overlay instead of a Modal.
 *               REQUIRED when stacking over another EdgeSwipePage/Modal: iOS
 *               won't present a second sibling Modal while the first is up, so a
 *               nested page must live INSIDE the parent page's tree, not as its
 *               own modal. (Top-level pages over a tab use the Modal form.)
 *   edgeZone  — how far in from the left a back-swipe may start. Defaults to the
 *               whole left panel (EDGE_ZONE_PX); only narrow it for a page whose
 *               left side needs raw horizontal drags a child can't claim.
 */
export default function EdgeSwipePage({ visible, onClose, children, overlay = false, swipeEnabled = true, edgeZone = EDGE_ZONE_PX, headerSlides = false }) {
  const { theme } = useTheme();
  // This page's header is the one in front now, and it stays put, unless the
  // page says it has one that goes up and reports it itself (utils/frontHeader).
  useFrontHeader(null, { over: true, active: overlay && visible && !headerSlides });
  // Another page in front, or the one under it again: the music bar is out.
  useEffect(() => { bringBarOut(); }, [visible]);
  const tx = useRef(new Animated.Value(SCREEN_W)).current;
  const [mounted, setMounted] = useState(false);

  // How wide the left grab zone is. Defaults to the bezel strip; callers can
  // widen it (e.g. the quick task form wants the whole left edge to pull back).
  // Mirrored to a ref so the memoised pan responder reads the live value.
  const edgeZoneRef = useRef(edgeZone);
  edgeZoneRef.current = edgeZone;
  // Latest swipeEnabled read on the JS thread by the pan responder. Mirrored to
  // a ref so the responder (memoised on [tx]) never rebuilds — the guard reads
  // .current live. Callers set swipeEnabled={false} while an in-tree overlay
  // (e.g. an open lightbox) is up, so the left-edge back-swipe can't leak
  // through and close the whole page from under it.
  //
  // AND the app-wide guard: a control somewhere inside this page may own a
  // horizontal drag of its own (a colour slider, the dock's chip). The grab
  // zone here is the whole left panel, so without this that drag is ALSO a
  // back-swipe and the page closes out from under the thing being dragged.
  // See utils/edgeSwipeGuard — it is opt-in, so no page loses its swipe
  // except where a real conflict is declared.
  const suppressed = useEdgeSwipeSuppressed();
  const swipeEnabledRef = useRef(swipeEnabled);
  swipeEnabledRef.current = swipeEnabled && !suppressed;

  // Keep the last-visible children so the page still renders its content while
  // animating OUT (after the caller has already cleared the backing data).
  const lastChildren = useRef(null);
  if (visible) lastChildren.current = children;

  // The live `visible`, for the exit callback below — which fires after the
  // fact and must not act on the prop it closed over.
  const visibleRef = useRef(visible);
  visibleRef.current = visible;

  useEffect(() => {
    if (visible) {
      setMounted(true);
      tx.setValue(SCREEN_W);
      Animated.timing(tx, { toValue: 0, duration: 260, useNativeDriver: true }).start();
    } else {
      // Animate out from wherever the page currently is (mid-drag or fully open)
      // then unmount. Harmless no-op on the very first (never-shown) render.
      Animated.timing(tx, { toValue: SCREEN_W, duration: 220, useNativeDriver: true }).start(() => {
        // Unmount whether or not the exit RAN to completion. This used to be
        // gated on `finished`, and `finished` is false for every interruption:
        // a swipe-back that starts its own exit timing, a touch landing during
        // the 220ms, a re-open. Any one of those left `mounted` stuck true —
        // and a mounted-but-closed page is a full-screen layer (a transparent
        // Modal, or the absolute-fill overlay below) parked off-screen with
        // pointer events still on. Nothing shows, and nothing underneath can
        // be tapped again for the life of the screen.
        //
        // The one case that must NOT unmount is a page re-opened since the
        // exit began — which is the ref, not `finished`.
        if (!visibleRef.current) setMounted(false);
      });
    }
    // Intentionally only react to `visible`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);

  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const responder = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (evt, g) => {
          if (!swipeEnabledRef.current) return false;
          const startX = evt.nativeEvent.pageX - g.dx;
          return (
            startX < edgeZoneRef.current &&
            g.dx > 8 &&
            Math.abs(g.dx) > Math.abs(g.dy) * 1.5
          );
        },
        // The page is leaving, so the keyboard leaves with it. Without this it
        // stood still over a page sliding out from under it, and only went once
        // the field it belonged to had been taken apart. A page let go of
        // before it closed is one press away from having it back.
        onPanResponderGrant: () => { Keyboard.dismiss(); },
        onPanResponderMove: (_, g) => {
          tx.setValue(Math.max(0, g.dx));
        },
        onPanResponderRelease: (_, g) => {
          if (backSwipeCloses(g.dx, g.vx)) {
            // Continue the motion straight off the right edge from EXACTLY where
            // the finger let go — don't wait for the parent's `visible`
            // round-trip to start the exit (that left a frame of stall
            // mid-swipe, which read as "not smooth"). Carry the fling velocity:
            // a fast flick whips out, a slow drag glides. onClose still fires so
            // the page unmounts; the effect's own out-timing then no-ops from
            // ~SCREEN_W.
            const remaining = SCREEN_W - Math.max(0, g.dx);
            const duration = Math.max(
              120,
              Math.min(300, g.vx > 0.1 ? remaining / g.vx : 240),
            );
            Animated.timing(tx, { toValue: SCREEN_W, duration, useNativeDriver: true }).start();
            onCloseRef.current?.();
          } else {
            // Short drag → glide back to fully-open with a soft, quick settle.
            Animated.spring(tx, { toValue: 0, useNativeDriver: true, bounciness: 0, speed: 18 }).start();
          }
        },
        onPanResponderTerminate: () => {
          Animated.spring(tx, { toValue: 0, useNativeDriver: true, bounciness: 0, speed: 18 }).start();
        },
      }),
    [tx],
  );

  // Dim the layer beneath as the page covers it; lifts as you drag back.
  const dimOpacity = tx.interpolate({
    inputRange: [0, SCREEN_W],
    outputRange: [0.35, 0],
    extrapolate: 'clamp',
  });

  const content = visible ? children : lastChildren.current;

  // What this page is claiming of the left panel right now, published to
  // everything inside it. A horizontal pager in there must not take drags that
  // start in it, or closing the page also pages its tabs (STYLE-RULES §3).
  // Zero while the page is closing or while its swipe is off — then nothing up
  // here answers a horizontal drag and the pager should keep all of them.
  const ownedZone = visible && swipeEnabled && !suppressed ? edgeZone : 0;

  const inner = (
    <View style={StyleSheet.absoluteFill}>
      <Animated.View
        style={[StyleSheet.absoluteFill, { backgroundColor: '#000', opacity: dimOpacity }]}
        pointerEvents="none"
      />
      <Animated.View
        style={[
          StyleSheet.absoluteFill,
          { backgroundColor: theme.colors.background, transform: [{ translateX: tx }] },
        ]}
        {...responder.panHandlers}
      >
        <BackSwipeZoneProvider value={ownedZone}>{content}</BackSwipeZoneProvider>
      </Animated.View>
    </View>
  );

  // Overlay form: an absolute-fill layer drawn inside the parent's tree (used
  // when nesting over another page — no second native modal, which iOS drops).
  //
  // The zIndex is load-bearing, not decoration. Being LAST in the tree is not
  // enough: any earlier sibling that sets a zIndex of its own (even 1, on a
  // nested element) is lifted out of document order and drawn over this page.
  // That's what put the Notes screen's All/Notes/Todos tabs on top of the note
  // composer. A page that absolutely fills its parent is by definition meant to
  // cover that parent's other children, so it declares that explicitly — and
  // `elevation` says the same thing to Android, which ignores zIndex for
  // stacking.
  if (overlay) {
    return mounted ? <View style={[StyleSheet.absoluteFill, styles.overlayLayer]}>{inner}</View> : null;
  }

  // Top-level form: its own transparent over-full-screen modal.
  //
  // …which is also why the focus bar is mounted again in here. A Modal is
  // presented in its own native root, above everything the app-level bar can
  // reach, so without this a page opened during a focus block would cover the
  // countdown while still holding its 40pt open — the page clears the hood
  // from the same (grown) inset either way. The overlay draws nothing when no
  // block is running and costs this file no contexts: see
  // utils/focusChromeShare for why that second part is written down.
  return (
    <Modal visible={mounted} transparent animationType="none" statusBarTranslucent onRequestClose={() => onCloseRef.current?.()}>
      {inner}
      {mounted && <FocusBarOverlay />}
    </Modal>
  );
}

const styles = StyleSheet.create({
  // High enough to clear any incidental zIndex a host screen's chrome sets, low
  // enough to stay under the app-level overlays (the vault sits at 200).
  overlayLayer: { zIndex: 150, elevation: 150 },
});
