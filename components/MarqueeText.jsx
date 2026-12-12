/**
 * MarqueeText — a line too long for its box, shown in full now and then.
 *
 * Mark, 2026-11-26: "if it is too long don't wrap around but make it move
 * side to side every once in a while to see the full length".
 *
 * ── It does nothing until it has to ──────────────────────────────────────
 *
 * The text is measured against its container, and if it fits — which is most
 * tracks — this is a plain <Text> with no animation, no loop and no timer at
 * all. Only an overflowing line animates, and only while `active`.
 *
 * That gate matters more here than it looks. This line sits above a blurred
 * surface, and a layer that moves over a blur makes the system blur that
 * region again on every frame — the lesson from the mood wash, which ran a
 * clock forever and made the whole app lag. A single line of text is a far
 * smaller region than a full-screen gradient, and it is still worth not
 * running it for the nine tracks in ten whose name fits.
 *
 * ── Every once in a while, not constantly ────────────────────────────────
 *
 * A name that slides back and forth without stopping is a thing you cannot
 * read and cannot ignore. So it RESTS at the start, long enough to read the
 * front of the name, travels slowly to the end, rests there, and comes back.
 * Most of the time it is holding still.
 *
 * RN Animated on the native driver, deliberately — the same choice
 * ClaudeTurtleBuddy's header note explains: a transform and nothing else, no
 * worklet, nothing that needs a shared value.
 */
import React, { useEffect, useRef, useState } from 'react';
import { Animated, Easing, StyleSheet, Text, View } from 'react-native';

/** How long it holds at each end, and how fast it travels. */
export const REST_START_MS = 2600;
export const REST_END_MS = 1400;
/** Points a second. Slow enough to read, which is the whole point of it. */
export const SPEED_PPS = 34;
/** Under this much overflow it is not worth moving — just let it clip. */
export const MIN_OVERFLOW = 8;

/** How long a sweep of `distance` points takes, floored so it is never a jump. */
export function sweepMs(distance) {
  return Math.max(450, Math.round((Math.abs(distance) / SPEED_PPS) * 1000));
}

function MarqueeText({
  children,
  style,
  active = true,
  testID = 'marquee',
}) {
  const [boxW, setBoxW] = useState(0);
  const [textW, setTextW] = useState(0);
  const shift = useRef(new Animated.Value(0)).current;

  const overflow = textW - boxW;
  const runs = active && boxW > 0 && overflow > MIN_OVERFLOW;

  /**
   * ── A LINE THAT FITS IS ALIGNED BY ITS CALLER ────────────────────────
   *
   * Mark, 2026-12-11, of the player: "why is the title of the song not
   * centred?" — because of the `line` style below. The text is pinned to
   * the LEFT of the window and sized to its own glyphs, which it has to be
   * while it is sliding: a box clamped to the window width would ellipsize
   * at `numberOfLines={1}` and there would be nothing left to slide.
   *
   * But that pin applied to every title, sliding or not. A short name like
   * "Still" sat at the left edge of a window that is the middle THIRD of
   * the screen, so it read as a third of the way across — and the caller's
   * own `textAlign: 'center'` could not fix it, because the Text's box was
   * already exactly as wide as the word inside it. There is nothing to
   * centre a word within when the box hugs the word.
   *
   * So a line that fits STRETCHES to the window instead, which gives
   * `textAlign` something to act on and hands the decision back to the
   * caller — a marquee in a left-aligned row stays left, this one centres,
   * and neither needs a prop to say so.
   *
   * `textW <= boxW`, not `!runs`:
   *   - a PAUSED long line (`active` false) must stay pinned left, or it
   *     would jump sideways every time the music stopped;
   *   - an overflow under MIN_OVERFLOW is deliberately left to CLIP rather
   *     than slide, and clipping 8 points off the end shows more of the
   *     name than stretching it into an ellipsis would.
   *
   * Unmeasured (`textW` 0) is NOT treated as fitting: it keeps today's
   * pinned-left first frame. The other way round, a long name would lay
   * out ellipsized for a frame and then expand, which is the more visible
   * of the two flashes.
   */
  const fits = textW > 0 && boxW > 0 && textW <= boxW;

  useEffect(() => {
    shift.setValue(0);
    if (!runs) return undefined;
    const travel = sweepMs(overflow);
    const loop = Animated.loop(Animated.sequence([
      Animated.delay(REST_START_MS),
      Animated.timing(shift, {
        toValue: -overflow, duration: travel, easing: Easing.inOut(Easing.quad), useNativeDriver: true,
      }),
      Animated.delay(REST_END_MS),
      Animated.timing(shift, {
        toValue: 0, duration: travel, easing: Easing.inOut(Easing.quad), useNativeDriver: true,
      }),
    ]));
    loop.start();
    return () => { loop.stop(); shift.setValue(0); };
    // `children` is in here on purpose: a new track is a new name, and it has
    // to start from the front rather than wherever the last one had got to.
  }, [runs, overflow, shift, children]);

  return (
    <View
      style={[styles.clip, style]}
      onLayout={(e) => {
        const w = Math.round(e.nativeEvent.layout.width);
        setBoxW((prev) => (prev === w ? prev : w));
      }}
      testID={testID}
    >
      <Animated.Text
        numberOfLines={1}
        // The measurement. `onTextLayout` gives the line's REAL width, which
        // is the only way to know whether it overflows — a <Text> with
        // numberOfLines={1} reports its container's width, not its own.
        onTextLayout={(e) => {
          const w = Math.round(e.nativeEvent.lines?.[0]?.width || 0);
          setTextW((prev) => (Math.abs(prev - w) >= 1 ? w : prev));
        }}
        style={[styles.line, fits && styles.lineFits, { transform: [{ translateX: shift }] }]}
        testID={`${testID}-text`}
      >
        {children}
      </Animated.Text>
    </View>
  );
}

const styles = StyleSheet.create({
  // The window. `overflow: hidden` is what makes the sweep a reveal rather
  // than a line wandering across the card.
  clip: { overflow: 'hidden', alignSelf: 'stretch' },
  // Wider than its box so the full name is laid out and can be slid into
  // view; the clip above is what you actually see.
  line: { alignSelf: 'flex-start' },
  // …but a name that FITS fills the window, so the caller's own textAlign
  // is the thing that places it. See the note on `fits`.
  lineFits: { alignSelf: 'stretch' },
});

export default React.memo(MarqueeText);
