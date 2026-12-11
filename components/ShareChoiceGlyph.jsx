/**
 * ShareChoiceGlyph — the two marks beside the words on the share chooser.
 *
 * Mark, 2026-12-11, having seen the wave: "go with recommended" — one masked
 * shape and one looping transform each, rather than a frame sequence. A
 * sprite sheet would be another asset to ship, another thing to re-export at
 * a new size, and it cannot take the theme's ink.
 *
 * ── Why they are the same object with different insides ─────────────────
 *
 * Both are a LENS: one circle, cut out of the page. What is inside it is the
 * only difference, and that is the question being asked — this link can be
 * kept as a picture or as a sound, and it is the same link either way.
 *
 *   audio   the divider's own halftone wave, drifting inside the circle. It
 *           is literally the same component at a smaller size, so the mark
 *           beside the word and the band across the screen are one idea seen
 *           twice rather than two drawings that have to be kept in step.
 *
 *   video   a play triangle, with a light band passing slowly behind it —
 *           the sweep of a frame being scrubbed. One translate, clipped by
 *           the same circle.
 *
 * Both loops are linear and both are long: these sit beside a decision, and
 * anything that reads as "look at me" is answering a question nobody asked.
 */
import React from 'react';
import { StyleSheet, View } from 'react-native';
import Reanimated, {
  Easing, useAnimatedStyle, useSharedValue, withRepeat, withTiming, cancelAnimation,
} from 'react-native-reanimated';
import Svg, { Path } from 'react-native-svg';
import HalftoneWave from './HalftoneWave';

/** One pass of the video sweep. Slower than the wave's drift on purpose —
 *  two loops at the same rate start to look like one mechanism. */
const SWEEP_MS = 5200;

function VideoGlyph({ size, ink, animated }) {
  const x = useSharedValue(-size);
  React.useEffect(() => {
    cancelAnimation(x);
    x.value = -size;
    if (!animated) return undefined;
    x.value = withRepeat(
      withTiming(size, { duration: SWEEP_MS, easing: Easing.linear }),
      -1,
      false,
    );
    return () => cancelAnimation(x);
  }, [size, animated, x]);
  const sweep = useAnimatedStyle(() => ({ transform: [{ translateX: x.value }, { rotate: '18deg' }] }));

  // A triangle sized off the circle rather than a fixed path, so the mark
  // holds its proportions if the slot ever changes.
  const r = size / 2;
  const t = size * 0.17;
  const d = `M ${r - t * 0.55} ${r - t} L ${r + t} ${r} L ${r - t * 0.55} ${r + t} Z`;

  return (
    <>
      <Reanimated.View style={[styles.sweep, { width: size * 0.5, height: size * 2 }, sweep]}>
        <View style={[StyleSheet.absoluteFill, { backgroundColor: ink, opacity: 0.1 }]} />
      </Reanimated.View>
      <Svg width={size} height={size}>
        <Path d={d} fill={ink} />
      </Svg>
    </>
  );
}

function ShareChoiceGlyph({ kind, size = 44, ink = '#1F2024', animated = true }) {
  return (
    <View
      // The lens. `overflow: hidden` is doing the masking — a real SVG mask
      // for a circle is three more nodes to say "round".
      style={[styles.lens, { width: size, height: size, borderRadius: size / 2, borderColor: ink }]}
      testID={`share-glyph-${kind}`}
      pointerEvents="none"
    >
      {kind === 'audio' ? (
        <HalftoneWave width={size} height={size} ink={ink} animated={animated} />
      ) : (
        <VideoGlyph size={size} ink={ink} animated={animated} />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  lens: {
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: StyleSheet.hairlineWidth,
    // A ring that states the shape without drawing attention to itself; the
    // mark is what is inside it.
    opacity: 0.9,
  },
  sweep: { position: 'absolute' },
});

export default React.memo(ShareChoiceGlyph);
