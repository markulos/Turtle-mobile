/**
 * NowPlayingPanel — the transport bar, opened out.
 *
 * Mark, 2026-11-18: "on click of the currently playing element to allow it to
 * open as a panel with the album and proper slider element and navigation
 * buttons".
 *
 * The bar at the bottom of the music vault has always been a STRIP: a 44pt
 * tile, a title, three small keys and a 4pt line you could tap to jump. It is
 * the right thing while you are doing something else, and the wrong thing
 * when the track IS what you are doing — the artwork is a thumbnail, and the
 * line has no handle, so moving to a known point in an hour-long recording is
 * a tap you have to guess at and then correct.
 *
 * So this is the same transport, given the screen: the cover at the size it
 * was made, a slider you can take hold of, and keys you can hit without
 * looking. Nothing new is playing — it is a second view of exactly the state
 * the bar draws, and every control goes to the same handler.
 *
 * ── The slider ───────────────────────────────────────────────────────────
 *
 * On the UI thread, and deliberately: a drag that re-rendered this screen for
 * every finger position would fight the half-second progress poll underneath
 * it, and the thumb would stutter against its own track. The shared values
 * carry the drag; React only hears about it once, at the end, as a seek.
 *
 * While the finger is down the elapsed time has to follow the THUMB rather
 * than the player — otherwise the number says where the music still is and
 * the handle says where you are putting it, which is the one thing a scrubber
 * must never do. `AnimatedText` is how that number is written without a
 * render (the same trick TimelineScrubber uses for its month label).
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Dimensions, Pressable, StyleSheet, Text, TextInput, View,
} from 'react-native';
import { Image } from 'expo-image';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import SoundwaveArt from './SoundwaveArt';
import Reanimated, {
  Easing, cancelAnimation, runOnJS, useAnimatedProps, useAnimatedStyle, useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { impactHaptic, tapHaptic } from '../../../utils/haptics';

// The ReText pattern, exactly as TimelineScrubber uses it: a TextInput is the
// only text node whose contents can be written from the UI thread.
const AnimatedText = Reanimated.createAnimatedComponent(TextInput);

/** The cover, as big as the narrow side allows without crowding the keys. */
export function coverSize(width, height) {
  const byWidth = Math.max(0, width - 64);
  // …and never more than a third of a short screen, or the slider and the
  // keys get pushed under the home bar on an SE.
  const byHeight = Math.max(0, height * 0.42);
  return Math.round(Math.max(120, Math.min(byWidth, byHeight, 340)));
}

/**
 * mm:ss, and h:mm:ss once there is an hour to show.
 *
 * A WORKLET, because the slider's pan callbacks call it: while the finger is
 * down the elapsed label follows the thumb, and that write happens on the UI
 * thread. A plain function called from there takes the app down on the first
 * touch of a release build — which is what components/__tests__/
 * workletSafety.scan exists to catch, and did. It is still an ordinary
 * function from JS, which is how the duration end of the row uses it.
 */
export function clock(seconds) {
  'worklet';

  const s = Math.max(0, Math.floor(Number(seconds) || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const pad = (n) => String(n).padStart(2, '0');
  return h ? `${h}:${pad(m)}:${pad(sec)}` : `${m}:${pad(sec)}`;
}

/** Where a drag has got to, as a fraction, clamped. Worklet-safe and pure. */
export function fractionAt(x, width) {
  'worklet';
  if (!(width > 0)) return 0;
  const f = x / width;
  return f < 0 ? 0 : f > 1 ? 1 : f;
}

// The sheet curve, resolved to a plain function at module scope — the same
// shape TabBarPill's EASE uses, and for the same reason: a worklet captures
// the constants it can see at DEFINITION time, so the easing a gesture
// callback reaches for has to already be a value, not a call it makes later.
const SHEET_EASE = Easing.bezier(0.3, 0, 0.2, 1).factory();
// Leaving on a throw, where the hand has already supplied the acceleration.
const THROWN_EASE = Easing.out(Easing.quad);

// Pulled-down-far-enough, in points. The same 90 every other sheet in the app
// commits at (utils/useSheetDismiss's COMMIT_DY) — this panel owns its drag in
// Reanimated rather than through that hook (see the note on `y`), but the hand
// should not have to learn a second distance.
export const COMMIT_DY = 90;
// RNGH reports px/SECOND, so this is useSheetDismiss's 0.6 px/ms in the units
// this panel's gesture speaks.
export const COMMIT_VY = 600;

/**
 * Where the sheet sits for a finger that has travelled `translationY` from a
 * sheet already `start` points down. Pure and exported for the same reason as
 * sheetSettle: it is felt, not seen, and a test is the only thing that can
 * hold it still.
 *
 * Downward is 1:1 — the sheet is UNDER the thumb, which is the whole of what
 * makes a drag feel like holding something rather than driving something.
 *
 * Upward RESISTS at a third. There is nothing above the open position to
 * reveal, but an edge that does not move at all reads as a frozen app, so the
 * pull is answered and bounded in the same gesture.
 */
export function dragOffset(start, translationY) {
  'worklet';
  const next = start + translationY;
  return next < 0 ? next / 3 : next;
}

/**
 * What letting go of the sheet means: does it leave, and how fast.
 *
 * Pure and exported because the answer is the whole feel of the gesture and
 * the only part of it a test can hold still. `y` is points below open, `h` the
 * sheet's height, `velocityY` points per second (positive = downward).
 *
 * The duration CARRIES THE THROW — the remaining distance at the speed the
 * finger was already going — because a hard flick that then crawls the last
 * inch is exactly what reads as lag, however short the number is. Floored at
 * 110ms so a tiny nudge over the line still looks like a movement, and capped
 * at 300 so a slow push-over doesn't drift.
 */
export function sheetSettle(y, h, velocityY) {
  'worklet';
  const height = h > 0 ? h : 1;
  const dismiss = y > COMMIT_DY || velocityY > COMMIT_VY;
  if (!dismiss) return { dismiss: false, duration: 220 };
  const remaining = Math.max(height - y, 1);
  const speed = Math.max(velocityY, COMMIT_VY);
  return { dismiss: true, duration: Math.min(300, Math.max(110, (remaining / speed) * 1000)) };
}

const THUMB = 16;

function Slider({ position, duration, onSeek, colors, tint, disabled }) {
  const c = colors;
  const width = useSharedValue(1);
  const frac = useSharedValue(0);
  const dragging = useSharedValue(0);
  const label = useSharedValue(clock(0));
  const total = useSharedValue(0);

  // The player's own position, while nothing is being dragged. Written from
  // an effect rather than read in a worklet: `position` is React state and a
  // worklet cannot see it change.
  useEffect(() => {
    total.value = Number(duration) || 0;
    if (dragging.value) return;
    const d = Number(duration) || 0;
    frac.value = d > 0 ? Math.min(1, Math.max(0, (Number(position) || 0) / d)) : 0;
    label.value = clock(position);
  }, [position, duration, frac, label, dragging, total]);

  const commit = useCallback((f) => {
    const d = Number(duration) || 0;
    if (d > 0) onSeek?.(f * d);
  }, [duration, onSeek]);

  const grab = useCallback(() => { impactHaptic('light'); }, []);

  const pan = Gesture.Pan()
    .enabled(!disabled)
    // The whole point of a handle: it answers the finger where it lands, and
    // the first movement must not have to clear a slop threshold to count.
    .minDistance(0)
    .onBegin((e) => {
      dragging.value = 1;
      frac.value = fractionAt(e.x, width.value);
      label.value = clock(frac.value * total.value);
      runOnJS(grab)();
    })
    .onUpdate((e) => {
      frac.value = fractionAt(e.x, width.value);
      label.value = clock(frac.value * total.value);
    })
    .onFinalize(() => {
      const f = frac.value;
      dragging.value = 0;
      runOnJS(commit)(f);
    });

  const fillStyle = useAnimatedStyle(() => ({ width: `${frac.value * 100}%` }));
  const thumbStyle = useAnimatedStyle(() => ({
    left: `${frac.value * 100}%`,
    transform: [{ scale: dragging.value ? 1.25 : 1 }],
  }));
  const elapsedProps = useAnimatedProps(() => ({ text: label.value }));

  return (
    <View style={styles.sliderBlock}>
      <GestureDetector gesture={pan}>
        {/* The hit area is the row, not the 4pt track: a 4pt target is a
            target you miss, and missing a scrubber moves the music. */}
        <View
          style={styles.sliderHit}
          onLayout={(e) => { width.value = e.nativeEvent.layout.width || 1; }}
          testID="now-playing-slider"
        >
          <View style={[styles.sliderTrack, { backgroundColor: c.border }]}>
            <Reanimated.View style={[styles.sliderFill, { backgroundColor: tint }, fillStyle]} />
          </View>
          <Reanimated.View
            pointerEvents="none"
            style={[
              styles.thumb,
              { backgroundColor: tint, borderColor: c.surfaceElevated || c.surface },
              thumbStyle,
            ]}
          />
        </View>
      </GestureDetector>
      <View style={styles.times}>
        {/* Not a field: a label that can be written from the UI thread,
            which a <Text> cannot. */}
        <AnimatedText
          editable={false}
          defaultValue=""
          underlineColorAndroid="transparent"
          style={[styles.time, { color: c.textTertiary }]}
          animatedProps={elapsedProps}
          testID="now-playing-elapsed"
        />
        <Text style={[styles.time, { color: c.textTertiary }]}>{clock(duration)}</Text>
      </View>
    </View>
  );
}

export default function NowPlayingPanel({
  visible,
  title,
  subtitle,
  artworkUri,
  isPlaying,
  preparing = false,
  position = 0,
  duration = 0,
  canPrev = false,
  canNext = false,
  onPrev,
  onNext,
  onToggle,
  onSeek,
  onClose,
  colors,
  tint,
  bottomInset = 0,
  topInset = 0,
  testID = 'now-playing-panel',
  /**
   * () => void — the sheet has finished leaving and is about to unmount.
   *
   * `onClose` says the user asked; this says the screen is finally clear. The
   * host needs both, because what it does for this panel (lifting the pager
   * over the vault's header) has to outlast the tap by the length of the exit
   * — drop it any sooner and the header paints back over a sheet that is
   * still sliding, which is the covering this panel was built to fix.
   */
  onExited,
  // The spectrum bars, if the setting is on (ThemeContext.soundwave). They
  // are drawn OVER the cover rather than instead of it: the classic players
  // did both, and a track that has artwork should not lose it to a toggle.
  soundwave = false,
}) {
  const c = colors;
  const { width, height } = Dimensions.get('window');
  const cover = coverSize(width, height);

  /**
   * ── THE SHEET'S MOTION, AND WHY IT IS ONE NUMBER ────────────────────────
   *
   * Mark, 2026-11-25: "make the panel open and close have a smooth transition
   * animation, be dragabble and be animation interuptable", then "make it
   * possible for hold pull drag up or down".
   *
   * `y` is how far below its open position the sheet is: 0 is resting open,
   * its own height is gone. The entrance, the exit AND the finger all write
   * THAT ONE VALUE, and that is the whole of "interruptible" — grabbing the
   * sheet cancels whatever timing is driving it and continues from wherever
   * it had got to. There is no second offset composed on top of the first, so
   * there is no frame where the two disagree and no way to catch the sheet
   * mid-entrance and have it keep rising against the hand.
   *
   * This is the one sheet in the app that does NOT use useSheetDismiss. That
   * hook is PanResponder + RN Animated and keeps the drag in a separate value
   * from the host's entrance, by design: it has to, because it is spread onto
   * sheets whose entrances it does not own. Here the panel owns both, and
   * owning both is the only way the interruption asked for above exists.
   * Everything else about the gesture — the 90pt commit, the rubber band
   * upward, the park-off-screen-until-reopened — is deliberately the hook's
   * behaviour, so this panel still closes like the rest of the app.
   *
   * It runs on the UI thread, so a drag never waits behind the JS thread that
   * is polling the player's position a few lines below.
   */
  const y = useSharedValue(height);
  // The sheet's measured height — the distance the exit has to cover, and the
  // scrim's fade denominator. The window is the floor until the first layout:
  // it is always far enough, so a close in that first frame still clears.
  const sheetH = useSharedValue(height);
  const start = useSharedValue(0);
  /**
   * Mounted through the exit, not just while `visible`.
   *
   * The old code returned null the instant `visible` went false, which is why
   * there was no closing animation at all to make smooth — the sheet simply
   * stopped existing. An unmounted view cannot animate, so the unmount has to
   * wait for the movement to finish.
   */
  const [mounted, setMounted] = useState(visible);

  /**
   * LATEST-REF HYGIENE, and it is load-bearing here.
   *
   * The host passes `onClose`/`onExited` as inline arrows and re-renders this
   * panel twice a second while a track plays (the position poll). Depending on
   * those identities would re-run the effect below on every one of those
   * renders — and re-running it mid-drag would start a fresh `withTiming(0)`
   * against the finger, which is the hold going slack under the thumb. Same
   * reason the gesture is built once: it must not be rebuilt around a new
   * closure every poll.
   */
  const settle = useCallback(() => { setMounted(false); onExited?.(); }, [onExited]);
  const settleRef = useRef(settle);
  settleRef.current = settle;
  // A committed drag closes for real — and gets the same light tap the chevron
  // gives, so letting go is confirmed by feel rather than only by sight.
  const dismissed = useCallback(() => { tapHaptic(); onClose?.(); }, [onClose]);
  const dismissedRef = useRef(dismissed);
  dismissedRef.current = dismissed;
  const fireSettle = useCallback(() => settleRef.current(), []);
  const fireDismissed = useCallback(() => dismissedRef.current(), []);

  useEffect(() => {
    if (visible) {
      setMounted(true);
      // Rest to rest: zero slope at both ends. Per the house motion rule, what
      // reads as abrupt is the velocity at frame one, not the duration.
      y.value = withTiming(0, { duration: 320, easing: SHEET_EASE });
      return;
    }
    // Already parked off-screen by a drag that committed: nothing left to
    // animate, just let go of the mount.
    if (y.value >= sheetH.value) { fireSettle(); return; }
    y.value = withTiming(
      sheetH.value,
      { duration: 240, easing: SHEET_EASE },
      (done) => { if (done) runOnJS(fireSettle)(); },
    );
  }, [visible, y, sheetH, fireSettle]);

  /**
   * HOLD AND PULL, EITHER WAY.
   *
   * Down is a dismissal, carried out at the speed it was thrown. Up is not
   * nothing: it resists at a third of the distance and springs back, so the
   * sheet answers the hand in both directions instead of feeling dead in one
   * of them. (Pulling UP to OPEN is the same gesture on the transport strip
   * this panel expands from — MusicVault's nowBar.)
   *
   * `activeOffsetY` is what keeps this off the scrubber's back: the slider
   * above claims its touches on BEGIN, so it is already the active handler
   * long before 14pt of vertical travel has been spent here, and an active
   * descendant cancels this one for that touch. The threshold also means a
   * sloppy tap on a transport key never starts dragging the card.
   */
  // Built ONCE. The panel re-renders twice a second while the music plays (the
  // position poll), and a fresh Gesture object on each of those re-attaches
  // the handler for no reason — which among other things drops the id the
  // tests reach it by.
  const drag = useMemo(() => Gesture.Pan()
    // Named so a test can drive it: RNGH's jest utilities can only reach a
    // gesture that carries an id, and the release decision is the whole feel
    // of this panel.
    .withTestId('now-playing-drag')
    .activeOffsetY([-14, 14])
    .onBegin(() => {
      // The grab IS the interruption.
      cancelAnimation(y);
      start.value = y.value;
    })
    .onUpdate((e) => {
      y.value = dragOffset(start.value, e.translationY);
    })
    .onEnd((e) => {
      const { dismiss, duration } = sheetSettle(y.value, sheetH.value, e.velocityY);
      if (!dismiss) {
        y.value = withTiming(0, { duration, easing: SHEET_EASE });
        return;
      }
      // OFF THE EDGE FIRST, then tell the host — the same order
      // useSheetDismiss uses. Closing the host mid-flight would start a second
      // exit from wherever this one had got to and undo the speed the throw
      // just set; this way the sheet is already parked at `sheetH` when
      // `visible` goes false, and the effect above sees that and simply lets
      // go of the mount.
      y.value = withTiming(sheetH.value, { duration, easing: THROWN_EASE }, (done) => {
        if (done) runOnJS(fireDismissed)();
      });
    })
    // Always fires, unlike onEnd — a gesture the system took away (a call, a
    // notification pull, a second finger) has to put the sheet back rather
    // than leave it stranded half out.
    .onFinalize((_e, success) => {
      if (!success) y.value = withTiming(0, { duration: 220, easing: SHEET_EASE });
    }), [y, sheetH, start, fireDismissed]);

  const sheetStyle = useAnimatedStyle(() => ({ transform: [{ translateY: y.value }] }));
  // The scrim thins by the same number the sheet moves on, so a drag half way
  // out is half lit and letting go reverses both together.
  const scrimStyle = useAnimatedStyle(() => ({
    opacity: 0.45 * (1 - Math.min(Math.max(y.value / Math.max(sheetH.value, 1), 0), 1)),
  }));

  if (!mounted) return null;

  const key = (name, size, enabled, onPress, label) => (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !enabled }}
      disabled={!enabled}
      hitSlop={{ top: 14, bottom: 14, left: 14, right: 14 }}
      onPress={() => { tapHaptic(); onPress?.(); }}
      style={({ pressed }) => [{ opacity: pressed ? 0.6 : 1 }]}
      testID={`now-playing-${label.toLowerCase().replace(/\s+/g, '-')}`}
    >
      <Icon name={name} size={size} color={enabled ? c.textPrimary : c.textMuted} />
    </Pressable>
  );

  return (
    <View style={[StyleSheet.absoluteFill, styles.layer]} testID={testID}>
      {/* The scrim is its own animated layer with the Pressable inside it:
          opacity belongs to the drag, and a Pressable whose own style is being
          written from the UI thread is one that stops reporting presses. */}
      <Reanimated.View style={[StyleSheet.absoluteFill, styles.scrim, scrimStyle]}>
        <Pressable
          style={StyleSheet.absoluteFill}
          accessibilityLabel="Close now playing"
          testID="now-playing-scrim"
          onPress={onClose}
        />
      </Reanimated.View>
      <GestureDetector gesture={drag}>
      <Reanimated.View
        testID="now-playing-sheet"
        onLayout={(e) => {
          const h = e.nativeEvent.layout.height;
          // The exit distance, and the scrim's fade denominator. Guarded
          // because a zero here would divide that fade by nothing.
          if (h > 0) sheetH.value = h;
        }}
        style={[
          styles.sheet,
          {
            backgroundColor: c.background,
            // The sheet is as tall as its contents and no taller — the hood
            // inset BOUNDS it rather than padding it. Padding by the inset
            // put 53pt of nothing between the sheet's own top edge and the
            // chevron, which reads as a mistake rather than as room.
            maxHeight: height - topInset,
            paddingBottom: bottomInset + 18,
          },
          sheetStyle,
        ]}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Close now playing"
          onPress={() => { tapHaptic(); onClose?.(); }}
          hitSlop={{ top: 10, bottom: 10, left: 20, right: 20 }}
          style={styles.handleRow}
          testID="now-playing-close"
        >
          <Icon name="chevron-down" size={26} color={c.textTertiary} />
        </Pressable>

        <View style={styles.coverWrap}>
          {/* The square, and the bars over it. One wrapper so the visualiser
              is clipped to the cover's own rounded rect whichever square is
              underneath — the artwork or the empty tile. */}
          <View style={[styles.coverClip, { width: cover, height: cover }]}>
          {artworkUri ? (
            <Image
              source={{ uri: artworkUri }}
              style={[styles.cover, { width: cover, height: cover, backgroundColor: c.surfaceElevated }]}
              contentFit="cover"
              transition={160}
              testID="now-playing-art"
            />
          ) : (
            // No cover is the COMMON case in this vault — a recording, a file
            // off a phone, a download with no embedded art. A big empty frame
            // with the music glyph in it is honest and is still the anchor
            // the eye needs; a stretched placeholder photo would not be.
            <View
              style={[styles.cover, styles.coverEmpty, { width: cover, height: cover, backgroundColor: `${tint}22` }]}
              testID="now-playing-art-empty"
            >
              <Icon name="music-note" size={Math.round(cover * 0.3)} color={tint} />
            </View>
          )}
          {soundwave && (
            <SoundwaveArt playing={isPlaying && !preparing} colour={tint} />
          )}
          </View>
        </View>

        <View style={styles.titles}>
          <Text style={[styles.title, { color: c.textPrimary }]} numberOfLines={2}>{title}</Text>
          {!!subtitle && (
            <Text style={[styles.subtitle, { color: c.textTertiary }]} numberOfLines={1}>{subtitle}</Text>
          )}
        </View>

        <Slider
          position={position}
          duration={duration}
          onSeek={onSeek}
          colors={c}
          tint={tint}
          // Nothing to scrub through until the player knows how long it is.
          disabled={!(duration > 0)}
        />

        <View style={styles.keys}>
          {key('skip-previous', 40, canPrev, onPrev, 'Previous track')}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={preparing ? 'Loading' : isPlaying ? 'Pause' : 'Play'}
            hitSlop={{ top: 14, bottom: 14, left: 14, right: 14 }}
            onPress={() => { impactHaptic('medium'); onToggle?.(); }}
            style={({ pressed }) => [
              styles.playKey,
              { backgroundColor: tint, opacity: pressed ? 0.75 : 1 },
            ]}
            testID="now-playing-toggle"
          >
            <Icon
              name={preparing || !isPlaying ? 'play' : 'pause'}
              size={34}
              color={c.background}
            />
          </Pressable>
          {key('skip-next', 40, canNext, onNext, 'Next track')}
        </View>
      </Reanimated.View>
      </GestureDetector>
    </View>
  );
}

const styles = StyleSheet.create({
  // Over the ⋯ card (400) as well as everything else: this is the surface you
  // opened on purpose, and nothing in the vault belongs on top of it.
  layer: { zIndex: 500, elevation: 500 },
  // Flat black, with the ALPHA carried by the animated opacity above so the
  // scrim and the sheet move on one number. Baking 0.45 in here as well would
  // multiply the two and leave the page barely dimmed.
  scrim: { backgroundColor: '#000' },
  sheet: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderCurve: 'continuous',
    alignItems: 'center',
  },
  // Clips the bars to the cover. `overflow: hidden` here and not on the
  // image: the image already rounds itself, and a second clipping layer
  // around it is what lets the visualiser share those corners.
  coverClip: { borderRadius: 18, overflow: 'hidden' },
  handleRow: { alignItems: 'center', paddingVertical: 4, alignSelf: 'stretch' },
  coverWrap: { paddingTop: 10, paddingBottom: 22 },
  cover: { borderRadius: 18, borderCurve: 'continuous' },
  coverEmpty: { alignItems: 'center', justifyContent: 'center' },
  titles: { alignSelf: 'stretch', paddingHorizontal: 28, alignItems: 'center', gap: 4 },
  title: { fontSize: 20, fontWeight: '800', textAlign: 'center', letterSpacing: -0.3 },
  subtitle: { fontSize: 13.5, textAlign: 'center' },
  sliderBlock: { alignSelf: 'stretch', paddingHorizontal: 28, paddingTop: 26 },
  // 44 tall and the full width: the TARGET, not the line inside it.
  sliderHit: { height: 44, justifyContent: 'center' },
  sliderTrack: { height: 5, borderRadius: 3, overflow: 'hidden' },
  sliderFill: { height: '100%', borderRadius: 3 },
  thumb: {
    position: 'absolute',
    width: THUMB,
    height: THUMB,
    borderRadius: THUMB / 2,
    borderWidth: 2,
    marginLeft: -THUMB / 2,
  },
  times: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 2 },
  time: { fontSize: 12, fontVariant: ['tabular-nums'], padding: 0 },
  keys: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 34,
    paddingTop: 24,
  },
  playKey: {
    width: 68,
    height: 68,
    borderRadius: 34,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
