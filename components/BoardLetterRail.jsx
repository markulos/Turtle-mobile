/**
 * BoardLetterRail — Pinterest's A–Z index, down the right of the board picker.
 *
 * Mark, 2026-12-11, with Pinterest's "Save to" sheet beside ours: "match the
 * index style too."
 *
 * The thing to copy is how LITTLE of it there is. Pinterest's index is a
 * column of small grey letters against the page — no rail line, no thumb, no
 * bubble, no chrome of any kind. You put a thumb on it and the list goes
 * where your thumb is. That is the whole control, and the reason it reads as
 * part of the page rather than as a scrollbar bolted to the side of one.
 *
 * So this is NOT TimelineScrubber, which the sheet used before. That one is a
 * date rail for a photo grid: a thumb you grab, a pill that names where you
 * are, a fade-out when you stop. Every one of those is right over 40,000
 * photos spanning fifteen years and wrong over ninety boards — the pill names
 * a letter you can already see your thumb on, and a rail that fades is a rail
 * you have to wake up before you can use it. The two indexes do not want the
 * same control, so they no longer share one.
 *
 * What it does keep from that one:
 *
 *   • A tick per letter crossed, through `selectionHaptic` — the one haptic
 *     expressly exempt from "no feedback while a finger is moving"
 *     (STYLE-RULES §3), because here the feedback IS the movement.
 *   • `accessibilityRole="adjustable"`, so the index is reachable without a
 *     drag: VoiceOver and TalkBack both offer swipe up / down, and each step
 *     is one letter, which is the unit the rail is an index of.
 *
 * Geometry is exported and pure, so the one thing that can actually be wrong
 * here — which letter a given Y lands on — is tested without a renderer.
 */
import React, { memo, useCallback, useMemo, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { runOnJS } from 'react-native-reanimated';
import { selectionHaptic } from '../utils/haptics';

/**
 * The letters are sized to the space, between these two.
 *
 * 16 is where a column of 27 stops looking sparse; 10 is the floor below
 * which the glyphs stop being letters and become texture. Between them the
 * rail simply fits — a short phone gets tighter letters rather than a rail
 * that runs off the bottom of the screen, which is what a fixed height would
 * have done on the one device nobody tests on.
 */
const LETTER_MAX = 16;
const LETTER_MIN = 10;

/**
 * Touch strip width. Wider than the glyphs, so the target is a thumb's.
 *
 * Exported because the list beside it has to reserve exactly this much — a
 * second copy of the number in the screen is a board name running under the
 * alphabet the first time either one is tuned.
 */
export const RAIL_WIDTH = 26;

/** VoiceOver / TalkBack: swipe up and down to step a letter at a time. */
const A11Y_ACTIONS = [{ name: 'increment' }, { name: 'decrement' }];

/**
 * How tall each letter is, and where the block starts, for a rail of
 * `height` points holding `count` letters. Centred vertically when there is
 * room to spare.
 */
export function railMetrics(height, count) {
  const n = Math.max(1, count);
  const h = Math.max(0, height);
  const letterH = Math.max(LETTER_MIN, Math.min(LETTER_MAX, Math.floor(h / n)));
  const padTop = Math.max(0, (h - letterH * n) / 2);
  return { letterH, padTop };
}

/**
 * Which letter a touch at `y` (relative to the rail) is on.
 *
 * Clamped rather than rejected: a finger that slides off the top or the
 * bottom of the rail is still asking for the first or the last letter, and
 * stopping at the last one it was precisely over would make the ends of the
 * alphabet the hardest part of it to reach.
 */
export function letterAt(y, metrics, count) {
  const { letterH, padTop } = metrics;
  const raw = Math.floor((y - padTop) / Math.max(1, letterH));
  return Math.min(Math.max(raw, 0), Math.max(0, count - 1));
}

function BoardLetterRail({
  letters,
  onJump,
  topInset = 0,
  bottomInset = 0,
  ink = 'rgba(255,255,255,0.55)',
  testID = 'board-letter-rail',
}) {
  const [height, setHeight] = useState(0);
  const metrics = useMemo(() => railMetrics(height, letters.length), [height, letters.length]);
  // What the finger was last over. A ref, not state: it changes on every
  // letter crossed during a drag, and none of those are a render.
  const lastAt = useRef(-1);

  const hit = useCallback((y) => {
    if (!letters.length) return;
    const at = letterAt(y, metrics, letters.length);
    if (at === lastAt.current) return;
    lastAt.current = at;
    selectionHaptic();
    onJump(letters[at]);
  }, [letters, metrics, onJump]);

  // Released: the next touch on the SAME letter must jump again. Without
  // this, pressing 'M', scrolling away by hand and pressing 'M' again does
  // nothing, which reads as the rail having died.
  const release = useCallback(() => { lastAt.current = -1; }, []);

  /**
   * `minDistance(0)` is what makes a TAP work: the pan activates on contact
   * instead of after the slop, so `onBegin` is the press and `onUpdate` is
   * the drag, and one gesture covers both. Memoised because handing
   * GestureDetector a new Gesture tears down the native recogniser and
   * builds another — under a finger, that is a drag that stops tracking.
   */
  const pan = useMemo(() => Gesture.Pan()
    .minDistance(0)
    // Horizontal slop only: the rail is pinned to the screen edge, so there
    // is nothing to its right to take room from, and widening it leftward
    // would eat into the board names it sits beside.
    .hitSlop({ left: 10, right: 0 })
    .onBegin((e) => { 'worklet'; runOnJS(hit)(e.y); })
    .onUpdate((e) => { 'worklet'; runOnJS(hit)(e.y); })
    .onFinalize(() => { 'worklet'; runOnJS(release)(); }), [hit, release]);

  /** Swipe up / down on the rail, for somebody who cannot drag it. */
  const onA11yAction = useCallback((e) => {
    if (!letters.length) return;
    const dir = e?.nativeEvent?.actionName === 'decrement' ? -1 : 1;
    const from = lastAt.current < 0 ? 0 : lastAt.current;
    const at = Math.min(Math.max(from + dir, 0), letters.length - 1);
    lastAt.current = at;
    onJump(letters[at]);
  }, [letters, onJump]);

  const fontSize = Math.max(9, metrics.letterH - 4);

  return (
    <View
      testID={testID}
      pointerEvents="box-none"
      style={[styles.rail, { top: topInset, bottom: bottomInset }]}
    >
      <GestureDetector gesture={pan}>
        <View
          onLayout={(e) => setHeight(e.nativeEvent.layout.height)}
          style={styles.touch}
          accessible
          accessibilityRole="adjustable"
          accessibilityLabel="Jump to a letter"
          accessibilityActions={A11Y_ACTIONS}
          onAccessibilityAction={onA11yAction}
        >
          {letters.map((l) => (
            <Text
              key={l.letter}
              // The letters are paint. Leaving them touchable would hand the
              // press to a Text instead of to the pan, and the drag would
              // only work in the gaps between them.
              pointerEvents="none"
              style={[
                styles.letter,
                { height: metrics.letterH, lineHeight: metrics.letterH, fontSize, color: ink },
              ]}
            >
              {l.letter}
            </Text>
          ))}
        </View>
      </GestureDetector>
    </View>
  );
}

const styles = StyleSheet.create({
  rail: {
    position: 'absolute',
    right: 0,
    width: RAIL_WIDTH,
    zIndex: 60,
  },
  // Centred in the strip so the glyphs sit a few points off the edge, the
  // way Pinterest's do — flush against the bezel reads as clipped.
  touch: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  letter: {
    fontWeight: '600',
    textAlign: 'center',
    width: RAIL_WIDTH,
    /**
     * The rail is an OVERLAY, so it has no idea what is behind it. Over the
     * sheet's black that is nothing to worry about; over the shared link's
     * full-bleed picture at the top of the list it is the difference
     * between an index and five grey marks on somebody's photograph. A soft
     * dark halo costs nothing on black and carries the letters over
     * anything bright.
     */
    textShadowColor: 'rgba(0,0,0,0.75)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 3,
  },
});

export default memo(BoardLetterRail);
