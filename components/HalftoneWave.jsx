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
import Svg, { Circle, Defs, Path, Pattern } from 'react-native-svg';
import { DRIFT_MS, wavePath } from '../utils/halftoneWave';

/**
 * The grid the dots sit on. ONE pitch for every band — that is what makes it
 * a halftone: the dots line up and only their SIZE changes. Change the pitch
 * per band instead and the rows stop lining up, which reads as four different
 * textures stacked rather than one ramp.
 */
const DOT_PITCH = 6;

function HalftoneWave({
  width,
  height = 120,
  /** The dots' colour. Caller's, because it sits on the caller's surface. */
  ink = '#1F2024',
  /** Off for reduce-motion, and for a still render in a test. */
  animated = true,
}) {
  const tile = Math.max(1, Math.round(width));
  /**
   * The curve sits high in the box and the dots run out over a FALLOFF that
   * leaves air before the bottom edge — a halftone that reaches the edge ends
   * on a straight cut, which is the one thing it must not do.
   */
  const bands = useMemo(
    () => wavePath({
      tile,
      tiles: 2,
      amp: height * 0.20,
      mid: height * 0.30,
      falloff: height * 0.52,
    }),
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
            {bands.map((band, i) => (
              <Pattern
                key={band.r}
                id={`hwDots${i}`}
                width={DOT_PITCH}
                height={DOT_PITCH}
                patternUnits="userSpaceOnUse"
              >
                <Circle cx={DOT_PITCH / 2} cy={DOT_PITCH / 2} r={band.r} fill={ink} />
              </Pattern>
            ))}
          </Defs>
          {/* Outermost first, so the fat dots against the curve paint last
              and sit over the specks rather than under them. */}
          {bands.map((band, i) => (
            <Path key={band.r} d={band.d} fill={`url(#hwDots${i})`} />
          ))}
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
