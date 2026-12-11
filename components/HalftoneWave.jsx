/**
 * HalftoneWave — the dotted waveform that divides the share sheet's two
 * halves, drifting in a seamless loop.
 *
 * Mark, 2026-12-11, with a reference shot: "just have a soundwave in the
 * middle that is dividing the top half of the screen from the bottom … make
 * the wave have this style but try to animate it moving subtle in a seamless
 * cycle or how you recommend best to animate this style."
 *
 * THREE NODES, NOT THREE THOUSAND. The reference is a halftone — a grid of
 * dots, dense at the crest and thinning away from it. Drawn literally that is
 * ~1,500 circles across a phone, and twice that once it is tiled for the
 * loop. So the dots are a PATTERN (one circle, tiled by the renderer) used as
 * the fill of ONE path, and the thinning is a gradient MASK over that path.
 *
 * AND IT DRIFTS, rather than being redrawn. A new path per frame is a new
 * path string parsed natively sixty times a second, which is exactly the cost
 * the pattern fill exists to avoid. Instead the path is built two tiles wide
 * and translated left by exactly one tile on a linear repeat — and because
 * the wave's period divides the tile (utils/halftoneWave), the far edge of
 * tile two is the near edge of tile one, so there is no seam and no visible
 * restart. One transform, on the UI thread, nothing re-rendered.
 */
import React, { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import Reanimated, {
  Easing, useAnimatedStyle, useSharedValue, withRepeat, withTiming, cancelAnimation,
} from 'react-native-reanimated';
import Svg, { Circle, Defs, G, LinearGradient, Mask, Path, Pattern, Rect, Stop } from 'react-native-svg';
import { DRIFT_MS, wavePath } from '../utils/halftoneWave';

/** Dot radius and grid pitch. Chosen off a render against Mark's reference:
 *  finer reads as a texture, bolder as polka dots. */
const DOT_R = 1.5;
const DOT_GAP = 6;

/**
 * Where the dots are solid and where they have gone.
 *
 * Densest just under the crest and faded out well before the bottom edge, so
 * the wave reads as a BAND dividing two halves rather than as a fill flooding
 * the lower one. The last stop is short of 1 on purpose: a gradient that
 * reaches the edge still has dots at the edge, and a hard line is the one
 * thing a halftone must not end on.
 */
const FADE = [[0, 0], [0.30, 1], [0.52, 1], [0.86, 0]];

function HalftoneWave({
  width,
  height = 120,
  /** The dots' colour. Caller's, because it sits on the caller's surface. */
  ink = '#1F2024',
  /** Off for reduce-motion, and for a still render in a test. */
  animated = true,
}) {
  const tile = Math.max(1, Math.round(width));
  const d = useMemo(
    () => wavePath({ tile, tiles: 2, amp: height * 0.23, mid: height * 0.42, height }),
    [tile, height],
  );

  const x = useSharedValue(0);
  React.useEffect(() => {
    cancelAnimation(x);
    x.value = 0;
    if (!animated) return undefined;
    // Linear, and only linear: any easing makes the loop point a change of
    // speed, which is exactly the seam the tiling was built to remove.
    x.value = withRepeat(
      withTiming(-tile, { duration: DRIFT_MS, easing: Easing.linear }),
      -1,
      false,
    );
    return () => cancelAnimation(x);
  }, [tile, animated, x]);

  const drift = useAnimatedStyle(() => ({ transform: [{ translateX: x.value }] }));

  return (
    <View pointerEvents="none" style={[styles.clip, { height }]} testID="halftone-wave">
      <Reanimated.View style={[{ width: tile * 2, height }, drift]}>
        <Svg width={tile * 2} height={height}>
          <Defs>
            <Pattern id="hwDots" width={DOT_GAP} height={DOT_GAP} patternUnits="userSpaceOnUse">
              <Circle cx={DOT_GAP / 2} cy={DOT_GAP / 2} r={DOT_R} fill={ink} />
            </Pattern>
            <LinearGradient id="hwFade" x1="0" y1="0" x2="0" y2="1">
              {FADE.map(([offset, opacity]) => (
                <Stop key={offset} offset={offset} stopColor="#fff" stopOpacity={opacity} />
              ))}
            </LinearGradient>
            <Mask id="hwMask">
              <Rect width={tile * 2} height={height} fill="url(#hwFade)" />
            </Mask>
          </Defs>
          <G mask="url(#hwMask)">
            <Path d={d} fill="url(#hwDots)" />
          </G>
        </Svg>
      </Reanimated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  // The second tile lives outside the box and must not be drawn there.
  clip: { width: '100%', overflow: 'hidden' },
});

export default React.memo(HalftoneWave);
