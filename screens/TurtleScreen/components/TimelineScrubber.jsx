/**
 * TimelineScrubber — Google-Photos-grade date rail for the photo vault grid.
 *
 * Why this exists as its own component: the previous scrubber lived inside
 * MediaGallery and drove the thumb + month label through React STATE — a
 * setState (i.e. a re-render of a 4,700-line component) per scrub frame.
 * This one runs entirely on the UI thread:
 *
 *   • `scrollY` / `maxScroll` arrive as Reanimated shared values (written by
 *     the grid's onScroll). Thumb position, bubble position, rail opacity and
 *     the month/count labels are all derived in worklets — ZERO React renders
 *     while scrolling or dragging.
 *   • The month label is updated via the ReText pattern (an Animated TextInput
 *     whose `text` prop is driven by useAnimatedProps), so text changes at
 *     scroll speed without touching the React tree.
 *   • Month lookup is a binary search over the timeline's cumulative start
 *     indices — O(log months) per frame, in the worklet.
 *   • Show/hide is a withSequence fade scheduled on the UI thread; only the
 *     0↔1 visibility TRANSITION crosses to JS (to flip pointerEvents so the
 *     idle rail never steals taps from the photos under it).
 *
 * Conventions (the grid is scaleY(-1)-inverted, newest-first):
 *   • dataFrac f: 0 = newest … 1 = oldest  (= scrollY / maxScroll)
 *   • visual frac vf: 0 = rail top (oldest) … 1 = rail bottom (newest);
 *     vf = 1 - f. Year marks come in as vf.
 *
 * Props:
 *   scrollY, maxScroll — shared values from the grid
 *   data  — { starts:number[] (cumulative, ascending), labels:string[],
 *            countLabels:string[], total:number, yearMarks:[{frac, year}] }
 *   onJump(dataFrac) — JS callback: scroll the grid to this fraction
 *   topInset / bottomInset — rail bounds
 *   accent — thumb color;  dark — theme mode for contrast chrome
 */
import React, { memo, useMemo, useState } from 'react';
// TextInput is not a field here: the month label is an Animated TextInput
// driven by the ReText pattern, so the worklet can write it without a React
// render. It never carries a placeholder.
import { Platform, StyleSheet, Text, TextInput, Vibration, View } from 'react-native';
import Reanimated, {
  useSharedValue,
  useDerivedValue,
  useAnimatedStyle,
  useAnimatedProps,
  useAnimatedReaction,
  withTiming,
  withSpring,
  withDelay,
  withSequence,
  cancelAnimation,
  runOnJS,
} from 'react-native-reanimated';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';

// Haptics: expo-haptics once the dev app is rebuilt with it; a 4ms vibration
// on Android until then; silent no-op on iOS without the module.
let _Haptics = null;
try { _Haptics = require('expo-haptics'); } catch (e) { _Haptics = null; }
// Per-month tick while scrubbing. A "Rigid" impact is the crisp, percussive
// tap Google Photos uses on each boundary — far more satisfying than the faint
// selectionAsync tick. Fall back down the chain on older expo-haptics / Android.
const tickHaptic = () => {
  try {
    if (_Haptics && _Haptics.impactAsync) {
      const s = _Haptics.ImpactFeedbackStyle || {};
      _Haptics.impactAsync(s.Rigid || s.Light);
      return;
    }
    if (_Haptics && _Haptics.selectionAsync) { _Haptics.selectionAsync(); return; }
    if (Platform.OS === 'android') Vibration.vibrate(8);
  } catch (e) { /* haptics are garnish, never an error */ }
};
// Grab feels firmer than a tick — a Medium impact when you catch the handle.
const grabHaptic = () => {
  try {
    if (_Haptics && _Haptics.impactAsync) {
      const s = _Haptics.ImpactFeedbackStyle || {};
      _Haptics.impactAsync(s.Medium || s.Light);
      return;
    }
    if (Platform.OS === 'android') { Vibration.vibrate(12); return; }
    tickHaptic();
  } catch (e) { /* ignore */ }
};

const AnimatedTextInput = Reanimated.createAnimatedComponent(TextInput);

const THUMB = 24;            // resting thumb diameter (bigger Google-Photos-style grab handle)
const RAIL_W = 36;           // touch strip width
const HIDE_DELAY_MS = 1400;  // idle time before the rail fades
// How long the thumb holds the position the finger released at, while the grid
// finishes its jump and starts reporting its own scroll offset again. Long
// enough to cover a scrollToOffset plus the resulting onScroll, short enough
// that a real scroll straight after a drag still moves the thumb.
const SETTLE_MS = 350;
/**
 * How often the idle-fade timer may be RE-ARMED while the list is moving.
 *
 * Arming it means building `withSequence(withTiming, withDelay(withTiming))`
 * and restarting it on the UI thread, and that is not cheap: measured at
 * 229 µs per call, against 75 ns for a plain style object — three thousand
 * times the cost. It was being done on EVERY scroll frame, which is 13.7 ms
 * of UI-thread work for every second of scrolling, to re-arm a timer that is
 * 1400 ms long. (Measured in Node on V8; Hermes on the phone is slower.)
 *
 * Coalescing to a quarter-second costs nothing anybody can see: the rail now
 * fades 1400–1650 ms after the last movement instead of exactly 1400. The
 * FIRST frame of any new scroll is always outside the window, so the reveal
 * is as immediate as it ever was.
 */
const ARM_COALESCE_MS = 250;
/**
 * Floor on the gap between scrub ticks.
 *
 * A tick per boundary is right when boundaries are months. The music rail's
 * are letters over a list sorted by DATE, so its 300 tracks make 170 groups —
 * a boundary every 1.76 rows, and a drag down the rail fired 170 haptics and
 * 170 runOnJS hops. 55 ms caps that at ~18/s, which still reads as one tick
 * per thing you pass while scrubbing slowly, and stops a fast drag flooding
 * both the haptic engine and the JS thread.
 */
const TICK_MIN_MS = 55;

/** VoiceOver / TalkBack: swipe up and down on the handle. */
const A11Y_ACTIONS = [{ name: 'increment' }, { name: 'decrement' }];

const TimelineScrubber = ({
  scrollY,
  maxScroll,
  data,
  onJump,
  topInset = 0,
  bottomInset = 0,
  accent = '#fff',
  dark = true,
  // Orientation of the list this rail drives.
  //   inverted=true  (default) — the photos grid: scaleY(-1), newest-first, so
  //                  dataFrac 0 = newest sits at the rail BOTTOM (vf = 1 - f).
  //   inverted=false — a normal top-down list (the albums A→Z grid): dataFrac 0
  //                  = first item sits at the rail TOP (vf = f).
  // Only the visual mapping flips; the binary-search over `data.starts` is the
  // same because `starts` is always ordered to match scroll direction (index 0
  // = the item at scrollY 0). `data.yearMarks[].frac` is pre-computed as the
  // VISUAL fraction by the caller, so marks need no flag here.
  inverted = true,
}) => {
  // Rail visibility mirrored to JS ONLY at the 0↔1 transition, to gate
  // pointerEvents. Everything else stays on the UI thread.
  const [railActive, setRailActive] = useState(false);

  const trackH = useSharedValue(1);
  const visible = useSharedValue(0);
  const dragging = useSharedValue(0);
  const dragFrac = useSharedValue(0);   // dataFrac while dragging
  const frac = useSharedValue(0);       // current dataFrac (scroll- or drag-driven)
  const startFrac = useSharedValue(0);  // dataFrac captured at grab — drag is relative to it
  const monthIdx = useSharedValue(-1);
  const labelText = useSharedValue('');
  const countText = useSharedValue('');
  const lastSent = useSharedValue(-1);  // throttle for drag → onJump
  // Post-drag settle window. The rail and the grid measure position in two
  // different spaces — the rail in ITEMS (frac × data.total), the grid in
  // PIXELS (scrollY / maxScroll) — and those are only inverses when every row
  // is the same height. With month headers in the list they aren't, so the
  // instant a drag ended the grid reported back a slightly different fraction,
  // the thumb snapped to it, and the label flip-flopped between the two months
  // either side of the boundary. While settling, the rail holds the fraction
  // the finger asked for and ignores the echo.
  const settling = useSharedValue(0);
  const settleFrac = useSharedValue(0);
  // Clocks for the two rate limits below. Date.now() rather than
  // performance.now(): only the WEB worklet initializer polyfills the latter,
  // and reaching for it is a release-build crash on first touch.
  const lastArm = useSharedValue(0);
  const lastTick = useSharedValue(0);

  const scheduleHide = () => {
    'worklet';
    visible.value = withSequence(
      withTiming(1, { duration: 90 }),
      withDelay(HIDE_DELAY_MS, withTiming(0, { duration: 420 })),
    );
  };

  /** Re-arm the idle fade, at most once per ARM_COALESCE_MS. See the const. */
  const armHide = () => {
    'worklet';
    const now = Date.now();
    if (now - lastArm.value < ARM_COALESCE_MS) return;
    lastArm.value = now;
    scheduleHide();
  };

  // Scroll / drag → current fraction, month label, haptic tick, reveal.
  useAnimatedReaction(
    () => {
      if (dragging.value === 1) return dragFrac.value;
      // Hold through the settle window rather than chase the grid's echo.
      if (settling.value > 0.5) return settleFrac.value;
      const max = maxScroll.value;
      // Unmeasured content (a fresh mount, a relayout, a column change) reports
      // maxScroll ≈ 0. Dividing by the old Math.max(1, …) floor turned every
      // scrollY into a fraction ≥ 1, which pinned the thumb to the far end and
      // left it stuck there. Hold the last known position until a real height
      // arrives.
      if (!(max > 1)) return frac.value;
      return Math.min(1, Math.max(0, scrollY.value / max));
    },
    (f, prev) => {
      if (f === prev) return;
      frac.value = f;
      const total = data.total;
      if (total > 0 && data.starts.length > 0) {
        const cum = Math.round(f * (total - 1));
        // Greatest month start <= cum (starts ascend, newest-first timeline).
        let lo = 0, hi = data.starts.length - 1, ans = 0;
        while (lo <= hi) {
          const mid = (lo + hi) >> 1;
          if (data.starts[mid] <= cum) { ans = mid; lo = mid + 1; }
          else hi = mid - 1;
        }
        if (ans !== monthIdx.value) {
          monthIdx.value = ans;
          labelText.value = data.labels[ans] || '';
          countText.value = data.countLabels[ans] || '';
          // Rate-limited: see TICK_MIN_MS. A boundary every 1.76 rows is not
          // a boundary worth a separate buzz.
          if (dragging.value === 1) {
            const t = Date.now();
            if (t - lastTick.value >= TICK_MIN_MS) {
              lastTick.value = t;
              runOnJS(tickHaptic)();
            }
          }
        }
      }
      // Any movement reveals the rail; idle fades it (unless dragging pins it).
      if (dragging.value !== 1) armHide();
    },
    [data],
  );

  // Mirror visibility to pointerEvents at the threshold crossing only.
  useAnimatedReaction(
    () => visible.value > 0.03,
    (on, prev) => { if (on !== prev) runOnJS(setRailActive)(on); },
    [],
  );

  /**
   * The only thing the GESTURE needs out of `data`.
   *
   * The pan's worklets read `data.total` and nothing else, but they closed
   * over the whole object — so the memo below had to be keyed on `data`, and
   * `data` is a new object on every keystroke in the music search field.
   * Every keystroke therefore tore down the native pan handler and built
   * another, which was most of what memoising it was supposed to stop.
   *
   * A number has value identity, so the handler now survives any data change
   * that does not alter the COUNT — which is the only part of it the gesture
   * can tell apart anyway.
   */
  const scrubTotal = Math.max(1, data.total || 0);

  /**
   * One GROUP at a time, for somebody who cannot drag.
   *
   * `frac` is a shared value, so the current position is read on the JS side
   * from the group list instead: find the group the thumb is over, step to
   * the next or previous one, and jump to where that group starts. Falls
   * back to a twentieth of the list when there are no groups to step through
   * — a rail with no index is still a scrollbar.
   */
  const onA11yAction = React.useCallback((e) => {
    const dir = e?.nativeEvent?.actionName === 'decrement' ? -1 : 1;
    const starts = Array.isArray(data.starts) ? data.starts : [];
    const total = Math.max(1, data.total || 0);
    const here = Math.round(frac.value * (total - 1));
    if (!starts.length) {
      onJump(Math.min(1, Math.max(0, frac.value + dir / 20)));
      return;
    }
    let at = 0;
    for (let i = 0; i < starts.length; i += 1) if (starts[i] <= here) at = i;
    const next = Math.min(starts.length - 1, Math.max(0, at + dir));
    onJump(Math.min(1, Math.max(0, starts[next] / Math.max(1, total - 1))));
  }, [data, onJump, frac]);

  const jumpThrottled = (f) => {
    'worklet';
    // Fire onJump once per single item of travel (was 3 = a full grid row). The
    // tighter gate makes the grid track the finger much more closely — the rail
    // feels responsive rather than stepping a row at a time — while still
    // coalescing sub-item jitter so scrollToOffset isn't called every frame.
    // The end-of-rail clauses used to fire on EVERY frame once the finger was
    // parked at the top or bottom — a scrollToOffset per frame to an offset the
    // grid was already at, which is what made a held drag at the end feel like
    // it was fighting back. Only fire when the value actually changed.
    const atEnd = (f <= 0 || f >= 1) && f !== lastSent.value;
    if (lastSent.value < 0 || Math.abs(f - lastSent.value) * scrubTotal >= 1 || atEnd) {
      lastSent.value = f;
      runOnJS(onJump)(f);
    }
  };

  // The pan is attached to the THUMB only (see JSX), so a grab always starts on
  // the dot — never on empty rail. We therefore track movement RELATIVE to the
  // grab point (translationY) instead of jumping to the raw touch Y: the thumb
  // stays put the instant you grab it, then follows your finger 1:1. This is the
  // Google-Photos handle feel — tapping elsewhere on the rail does nothing.
  //
  // MEMOISED, because a Gesture object is not free to replace: handing
  // GestureDetector a new one tears the native handler down and builds
  // another. This was rebuilt on every render of this component — which is
  // every keystroke in the music search field, since filtering makes a new
  // `data` — and a handler being replaced under a finger is a drag that stops
  // tracking. `data` and `inverted` are read inside the worklets, so they are
  // dependencies; everything else here is a shared value and never changes
  // identity.
  const pan = useMemo(() => Gesture.Pan()
    /**
     * ── THE GRAB ZONE ───────────────────────────────────────────────────
     *
     * Mark, 2026-12-10: "make the hitbox a bit larger so it is easier to
     * grab and slide but don't make it too much that it gets in the way and
     * is accidentally moved."
     *
     * Those two pull in opposite directions on the HORIZONTAL axis only, and
     * that is the whole design. Think about what is on each side of the
     * handle:
     *
     *   ABOVE and BELOW it is rail — nothing to hit by accident, because the
     *   strip is `box-none` and the thumb is the only target in it. Vertical
     *   slop is therefore free, and it is also the axis you MISS on: a thumb
     *   reaching for a 24pt dot lands long or short far more often than it
     *   lands left or right of a strip pinned to the screen edge.
     *
     *   LEFT of it is the grid. Every point of slop there is a point of
     *   somebody's photo that now scrubs instead of opening. That is the
     *   "gets in the way" half, and it is the one to be mean with.
     *
     *   RIGHT of it is the bezel. Slop there costs nothing and buys nothing
     *   past the first few points — the finger cannot land off-screen — so
     *   it only needs to cover the thumb's own 1pt inset and a fingertip's
     *   worth of overhang.
     *
     * So: generous vertically, modest horizontally, asymmetric. The totals,
     * against the two standards —
     *
     *   vertical    24 + 30 + 30 = 84pt   (HIG floor 44, Material 48)
     *   horizontal  24 + 26 + 14 = 64pt, of which ~50 is on screen
     *
     * — leave the handle comfortably over both minimums on the axis that is
     * hard to hit, while reaching only ~50pt in from the edge, which is just
     * over a third of one column of a three-up grid. Before this it was
     * 68 × 66; the change is +16 vertical and −4 of reach into the content.
     */
    .hitSlop({ top: 30, bottom: 30, left: 26, right: 14 })
    .onBegin(() => {
      'worklet';
      dragging.value = 1;
      cancelAnimation(visible);
      visible.value = withTiming(1, { duration: 80 });
      startFrac.value = frac.value; // anchor to current thumb position — no jump
      dragFrac.value = frac.value;
      lastSent.value = -1;
      runOnJS(grabHaptic)();
    })
    .onUpdate((e) => {
      'worklet';
      const span = Math.max(1, trackH.value - THUMB);
      const startVf = inverted ? 1 - startFrac.value : startFrac.value;
      const vf = Math.min(1, Math.max(0, startVf + e.translationY / span));
      const f = inverted ? 1 - vf : vf;
      dragFrac.value = f;
      jumpThrottled(f);
    })
    .onFinalize(() => {
      'worklet';
      runOnJS(onJump)(dragFrac.value); // settle exactly where the finger left
      // Pin the thumb where the finger left it while the grid catches up and
      // re-reports its own (pixel-derived) fraction. withDelay is the timer:
      // the value stays 1 through the delay, then drops to 0 and normal
      // scroll-following resumes.
      settleFrac.value = dragFrac.value;
      settling.value = 1;
      settling.value = withDelay(SETTLE_MS, withTiming(0, { duration: 0 }));
      dragging.value = 0;
      // Straight to scheduleHide, NOT through armHide: a release must always
      // start the fade clock, even if the coalescing window happens to be
      // open. Stamp it so the first scroll frame after the release does not
      // immediately re-arm on top of this one.
      lastArm.value = Date.now();
      scheduleHide();
    }), [scrubTotal, inverted, onJump]);

  // ── Animated styles (all UI thread) ────────────────────────────────────
  //
  // THE GRAB SPRINGS LIVE OUT HERE, and that is the point. Both styles below
  // re-run on every frame the thumb moves — that is their job — and a
  // `withSpring(...)` written INSIDE one is therefore a fresh spring built
  // 60 times a second for a target that only changes when a finger lands or
  // lifts. Measured at 48 µs and 51 µs a call: together, 6 ms of UI-thread
  // work per second of scrolling, to animate nothing.
  //
  // A derived value re-runs only when a shared value it READS changes, so
  // these are built twice per drag — on grab and on release — and the styles
  // below just read the number the spring is currently at.
  const thumbScale = useDerivedValue(
    () => withSpring(dragging.value === 1 ? 1.45 : 1, { damping: 16, stiffness: 260 }),
  );
  const bubbleScale = useDerivedValue(
    () => withSpring(dragging.value === 1 ? 1.12 : 0.94, { damping: 18, stiffness: 240 }),
  );

  const railStyle = useAnimatedStyle(() => ({ opacity: visible.value }));

  const thumbStyle = useAnimatedStyle(() => {
    const vf = inverted ? 1 - frac.value : frac.value;
    return {
      transform: [
        { translateY: vf * Math.max(0, trackH.value - THUMB) },
        { scale: thumbScale.value },
      ],
    };
  });

  const bubbleStyle = useAnimatedStyle(() => {
    const vf = inverted ? 1 - frac.value : frac.value;
    const y = vf * Math.max(0, trackH.value - THUMB) + THUMB / 2;
    const clamped = Math.min(Math.max(y, 26), Math.max(26, trackH.value - 26));
    return {
      opacity: visible.value,
      transform: [
        { translateY: clamped },
        { scale: bubbleScale.value },
      ],
    };
  });

  // Count line grows in only while dragging — the compact pill stays terse.
  const countStyle = useAnimatedStyle(() => ({
    opacity: withTiming(dragging.value === 1 ? 1 : 0, { duration: 140 }),
    height: withTiming(dragging.value === 1 ? 14 : 0, { duration: 140 }),
  }));

  const labelProps = useAnimatedProps(() => ({ text: labelText.value }));
  const countProps = useAnimatedProps(() => ({ text: countText.value }));

  // Year ticks are static per data change — cap density so a 20-year library
  // doesn't shingle the rail. Memoised on `data` because the comment above is
  // the whole point: it was being filtered afresh on every render.
  const marks = useMemo(() => {
    const ms = data.yearMarks || [];
    if (ms.length <= 14) return ms;
    const step = Math.ceil(ms.length / 14);
    return ms.filter((_, i) => i % step === 0);
  }, [data]);

  const chrome = dark ? '#000' : '#fff';
  const tickColor = dark ? 'rgba(255,255,255,0.45)' : 'rgba(0,0,0,0.40)';

  return (
    // box-none: the strip itself is NOT touchable, so taps/drags over empty rail
    // fall through to the photo grid underneath. Only the thumb (below) grabs.
    <Reanimated.View
      testID="timeline-scrubber"
      pointerEvents="box-none"
      onLayout={(e) => { trackH.value = e.nativeEvent.layout.height; }}
      style={[styles.strip, { top: topInset, bottom: bottomInset }, railStyle]}
    >
      {/* Rail line */}
      <View pointerEvents="none" style={[styles.rail, { backgroundColor: dark ? 'rgba(255,255,255,0.18)' : 'rgba(0,0,0,0.14)' }]} />

      {/* Year milestones */}
      {marks.map((m) => (
        <View key={m.year} pointerEvents="none" style={[styles.tickRow, { top: `${m.frac * 100}%` }]}>
          <Text style={[styles.tickText, { color: tickColor }]}>{m.year}</Text>
          <View style={[styles.tickDash, { backgroundColor: tickColor }]} />
        </View>
      ))}

      {/* Floating month bubble — GP-style pill left of the thumb. */}
      <Reanimated.View pointerEvents="none" style={[styles.bubble, bubbleStyle]}>
        <AnimatedTextInput
          editable={false}
          defaultValue=""
          animatedProps={labelProps}
          style={styles.bubbleLabel}
          underlineColorAndroid="transparent"
        />
        <Reanimated.View style={countStyle}>
          <AnimatedTextInput
            editable={false}
            defaultValue=""
            animatedProps={countProps}
            style={styles.bubbleCount}
            underlineColorAndroid="transparent"
          />
        </Reanimated.View>
      </Reanimated.View>

      {/* Thumb — the ONLY touch target. Grab the dot to scrub; it's interactive
          only while the rail is revealed (railActive), so the idle rail never
          steals taps from the photos beneath it. */}
      <GestureDetector gesture={pan}>
        <Reanimated.View
          pointerEvents={railActive ? 'auto' : 'none'}
          /**
           * An index rail is a SLIDER, and it had nothing: no role, no name,
           * no way to move it without a drag. `adjustable` is the standard
           * answer on both platforms — VoiceOver reads it as a slider and
           * offers swipe up/down, TalkBack the same — and the increment and
           * decrement below step by one GROUP, which is the unit the rail is
           * an index OF. A percentage step would be a scrollbar; this is an
           * index, and "the next month" is the thing somebody wants.
           */
          accessible
          accessibilityRole="adjustable"
          accessibilityLabel="Scrub the list"
          accessibilityActions={A11Y_ACTIONS}
          onAccessibilityAction={onA11yAction}
          style={[styles.thumb, { backgroundColor: accent, borderColor: chrome }, thumbStyle]}
        />
      </GestureDetector>
    </Reanimated.View>
  );
};

const styles = StyleSheet.create({
  strip: {
    position: 'absolute',
    right: 0,
    width: RAIL_W,
    zIndex: 60,
  },
  rail: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    right: 8,
    width: 3,
    borderRadius: 2,
  },
  tickRow: {
    position: 'absolute',
    right: 0,
    marginTop: -6,
    flexDirection: 'row',
    alignItems: 'center',
  },
  tickText: {
    fontSize: 9,
    fontWeight: '700',
    marginRight: 4,
    fontVariant: ['tabular-nums'],
  },
  tickDash: {
    width: 7,
    height: 2,
    borderRadius: 1,
  },
  thumb: {
    position: 'absolute',
    right: 1,
    top: 0,
    width: THUMB,
    height: THUMB,
    borderRadius: THUMB / 2,
    borderWidth: 2,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.3,
    shadowRadius: 4,
    elevation: 5,
  },
  bubble: {
    position: 'absolute',
    right: RAIL_W - 2,
    top: -22,
    alignItems: 'flex-end',
    paddingVertical: 8,
    paddingHorizontal: 16,
    borderRadius: 22,
    backgroundColor: 'rgba(18,18,18,0.94)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.18)',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.35,
    shadowRadius: 8,
    elevation: 6,
  },
  bubbleLabel: {
    color: '#fff',
    fontSize: 16,
    fontWeight: '800',
    letterSpacing: 0.3,
    padding: 0,
    margin: 0,
    // Sized to fit the widest month name ("September" at 16px/800 + spacing).
    // A right-aligned single-line TextInput clips its content when it overflows,
    // so the field must always be at least as wide as the longest label.
    minWidth: 112,
    textAlign: 'right',
  },
  bubbleCount: {
    color: 'rgba(255,255,255,0.6)',
    fontSize: 11,
    fontWeight: '600',
    padding: 0,
    margin: 0,
    minWidth: 112,
    textAlign: 'right',
  },
});

export default memo(TimelineScrubber);
