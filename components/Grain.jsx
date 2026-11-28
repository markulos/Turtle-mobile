/**
 * Grain — a fine silver speckle over a flat surface.
 *
 * Mark asked for it on the neumorphic focus page (2026-11-15), off a
 * reference whose panels carry a visible silver tooth. A perfectly flat fill
 * under soft shadows reads as plastic; a little noise reads as a material.
 *
 * ── Why this tiles by hand instead of using resizeMode="repeat" ───────────
 *
 * Because `repeat` does not tile on this build. Twice now it has drawn the
 * texture ONCE, at the image's own size, anchored to the top-left of the
 * surface — first spilling square corners over the rounded panels, then
 * (once clipped) covering only the top-left corner of each one. The native
 * path reads as though it should work (RCTImageComponentView makes the image
 * resizable with UIImageResizingModeTile and maps Repeat to ScaleToFill), so
 * the reason it does not is somewhere below that, and chasing it is not worth
 * a texture.
 *
 * So the tiling is explicit: measure the surface, lay down exactly the tiles
 * it takes to cover it, let the wrapper clip the overhang. It is the same one
 * cached bitmap every time — a dozen Images sharing a source cost a dozen
 * quads, not a dozen decodes — and it cannot silently half-cover anything,
 * because the count comes from the measurement.
 *
 * ── Why the Image is wrapped ──────────────────────────────────────────────
 *
 * `borderRadius` on an Image does not reliably clip a fill, so the texture
 * kept its square corners over a rounded panel. A parent View with
 * `overflow: 'hidden'` clips whatever it holds, always — and it is also what
 * gives `onLayout` something to measure.
 *
 * ── The art ───────────────────────────────────────────────────────────────
 *
 * GREY+ALPHA: the grey varies across the whole range so the speckle both
 * lifts and darkens what is under it, and the alpha is constant and low.
 * That is what makes one file work on cream and on charcoal — a white-only
 * noise would only ever lighten, and would vanish on the pale surface it was
 * meant for.
 *
 * Non-interactive and hidden from assistive tech: it is paint.
 */
import React, { useState, useMemo } from 'react';
import { Image, StyleSheet, View } from 'react-native';

const GRAIN = require('../assets/grain.png');

/**
 * The art's own size IN POINTS. Tiles are laid at exactly this, so they meet
 * edge to edge with no gap and no overlap — which is what makes the repeat
 * seamless. Change it here and the asset has to change with it.
 *
 * The art ships at three densities (grain.png / @2x / @3x), all of them this
 * many points. On a modern phone that means @3x, where one speckle is ONE
 * DEVICE PIXEL — the fine tooth Mark asked for, rather than the 1pt blocks
 * the single-density asset was drawing.
 */
export const GRAIN_TILE = 128;

/**
 * How much of the speckle lands. The tile's own alpha is already low; this is
 * the second, finer control, and the one to reach for — regenerating the art
 * is not something to do by eye.
 */
export const GRAIN_OPACITY = 0.5;

/**
 * How many tiles a surface of this size needs, as [columns, rows].
 *
 * Exported for the test: "it covers the whole surface" is the one claim worth
 * pinning and the one nothing on screen will tell you, since a half-covered
 * panel still renders perfectly happily.
 */
/**
 * THE PANEL'S DUSTING, as a fraction of the page's.
 *
 * Mark, 2026-11-16: the tiles should be "a lighter colour and finer grain"
 * than the ground. The speckle is already one device pixel at @3x, so it
 * cannot be drawn smaller — what makes a surface read as finer-grained is
 * LESS of it, the same tooth more lightly dusted. Half.
 *
 * A multiplier rather than a second opacity, so the person's setting still
 * moves both surfaces together and Off is still off everywhere.
 */
export const FINE_GRAIN = 0.5;

export function grainTiles(width, height, tile = GRAIN_TILE) {
  const cols = width > 0 ? Math.ceil(width / tile) : 0;
  const rows = height > 0 ? Math.ceil(height / tile) : 0;
  return [cols, rows];
}

/**
 * ── NEVER tintColor THIS ART ─────────────────────────────────────────────
 *
 * The noise is in the RGB channel (grey, 0–255) at a CONSTANT alpha of 45.
 * `tintColor` replaces the RGB of every pixel and keeps the alpha — so on
 * this asset it replaces the texture itself and leaves a flat 17.6% film of
 * one colour. It shipped that way for one release: the prop was set, the
 * test said so, and the surface was simply slightly paler with no grain on
 * it at all. A surface that wants COLOURED grain gets it by being coloured
 * and letting the grey tooth modulate around it, which is what anodized
 * metal actually is.
 *
 * `level` is the person's setting (Settings → Appearance), passed DOWN rather
 * than read from the theme here. Reaching into ThemeContext from a leaf like
 * this pulls AsyncStorage into every consumer's tests — utils/inputField.js
 * carries the note about what that cost last time. It multiplies the designed
 * opacity, so a surface keeps its relative weights and the setting moves all
 * of them together.
 */
/**
 * MEMOIZED, and the tiles with it.
 *
 * Mark, 2026-11-28: "anything you can do to make the music widget stuff
 * have better performance and be less laggy".
 *
 * This lays a GRID of image tiles — two dozen of them over a full-screen
 * card — and it sits inside three surfaces of the player: the glass, the
 * ball and the album sleeve. The player re-renders twice a second for the
 * progress bar, so without this every one of those tiles was reconciled
 * twice a second, three times over, to draw the same speckle it drew
 * before. None of its props move between those renders.
 */
function Grain({
  level = 1, fine = false, opacity = GRAIN_OPACITY, radius = 0, style, testID = 'grain',
  /**
   * TELL IT ITS SIZE and it will not measure.
   *
   * Mark, 2026-11-28: the morph is not 60fps. This is a large part of
   * why. The grid is normally measured with `onLayout`, which means a
   * `setState` — and the player's glass CHANGES SIZE on every frame of
   * the morph, so every frame fired a layout, a state write and a React
   * render of the whole card, on the JS thread, in the middle of a
   * gesture. An animation can be perfectly smooth on the UI thread and
   * still stutter if the JS thread is re-rendering under it sixty times
   * a second.
   *
   * A caller that already knows the box passes it and the measurement
   * never happens. The speckle is uniform noise, so a grid sized to the
   * window and clipped looks exactly like one sized to the view.
   */
  width,
  height,
}) {
  const strength = opacity
    * (Number.isFinite(level) ? Math.max(0, level) : 1)
    * (fine ? FINE_GRAIN : 1);
  // Measured rather than assumed: a fixed grid big enough for the largest
  // surface would lay dozens of tiles inside a small one and throw them away.
  const told = Number.isFinite(width) && Number.isFinite(height);
  const [measured, setMeasured] = useState({ width: 0, height: 0 });
  const size = told ? { width, height } : measured;
  const [cols, rows] = grainTiles(size.width, size.height);
  // The tile list is a pure function of the grid, so it is built when the
  // grid changes and not when the song moves on by half a second.
  const tiles = useMemo(() => Array.from({ length: cols * rows }, (_, i) => ({
    key: i,
    left: (i % cols) * GRAIN_TILE,
    top: Math.floor(i / cols) * GRAIN_TILE,
  })), [cols, rows]);
  // Off is off: no measurement to honour, no tiles to lay.
  if (strength <= 0) return null;

  return (
    <View
      testID={`${testID}-clip`}
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      onLayout={told ? undefined : (e) => {
        const box = e.nativeEvent.layout;
        setMeasured((prev) => (prev.width === box.width && prev.height === box.height
          ? prev
          : { width: box.width, height: box.height }));
      }}
      style={[
        StyleSheet.absoluteFillObject,
        { borderRadius: radius, overflow: 'hidden', opacity: strength },
        style,
      ]}
    >
      {tiles.map((t) => (
        <Image
          key={t.key}
          testID={t.key === 0 ? testID : undefined}
          source={GRAIN}
          style={{
            position: 'absolute',
            left: t.left,
            top: t.top,
            width: GRAIN_TILE,
            height: GRAIN_TILE,
          }}
        />
      ))}
    </View>
  );
}

/**
 * The props are primitives and every call site passes literals, so this
 * skips the whole grid on a render that changed nothing about it.
 */
export default React.memo(Grain);
