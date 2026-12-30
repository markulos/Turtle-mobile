/**
 * PlayerGlass — the music player's material, in one memoized place.
 *
 * Mark, 2026-11-28: "anything you can do to make the music widget stuff
 * have better performance and be less laggy".
 *
 * ── WHY THIS IS A COMPONENT AND NOT FIVE LINES OF JSX ────────────────────
 *
 * The player re-renders TWICE A SECOND. It has to: the scrubber's position
 * is a prop, and the elapsed and remaining labels are written from it. That
 * tick used to drag this whole stack through reconciliation with it — a
 * BlurView, two fills, a gradient, the mood wash and a grid of grain tiles
 * — twice a second, for ever, to draw exactly what it drew before. None of
 * it moves on that tick: the wash is already bucketed to four seconds of
 * playback and everything else is constant for the life of the track.
 *
 * Behind a `React.memo` with four small props it is now reconciled when the
 * TRACK changes, when the wash ticks over its bucket, or when the person
 * moves the grain slider. Not otherwise.
 *
 * It also stops the card and the ball keeping two copies of the same
 * stack in two different orders, which they did — the ball had the sheen
 * over the wash and the card had it under.
 */
import React from 'react';
import { StyleSheet, View } from 'react-native';
import Reanimated from 'react-native-reanimated';
import { BlurView } from 'expo-blur';
import { LinearGradient } from 'expo-linear-gradient';
import Grain from './Grain';
import MoodWash from '../screens/TurtleScreen/components/MoodWash';
import { dimBlurProps, panelFrostDim, panelSheen } from '../utils/frostedChat';

/** The pane is dark in both app modes, so its sheen takes the dark branch. */
const DIM = { mode: 'dark' };

/**
 * What the blur stands on when there is no blur.
 *
 * The frost is a translucent tint meant to go over something; the BALL does
 * not get a BlurView, because a blur under a layer that MOVES is recomputed
 * every frame and the ball moves whenever it is thrown. This is the pane it
 * tints instead, and on a 62pt circle nobody can tell the two apart.
 */
const OPAQUE_PANE = '#161B24';

function PlayerGlass({
  /** A real blur, or the opaque pane. See OPAQUE_PANE. */
  blur = false,
  /**
   * An animated `{ top, height }` for the blur alone, when it need not cover
   * the whole pane. A blur over a moving page costs what it covers, every
   * frame. See utils/barBlurBand.
   */
  blurStyle = null,
  /** The app theme — only `mode` is read, by the frost. */
  theme,
  /** The track's name, which is what the wash takes its colour from. */
  trackKey,
  /** `washStep(position, duration)` — already bucketed by the caller. */
  wash,
  /** The person's grain level (Settings → Appearance). */
  grain = 1,
  /**
   * The box this is being drawn into, when the caller knows it.
   *
   * Passed straight to the grain so it never measures itself. A surface
   * whose size is ANIMATED — the player's glass during a morph — would
   * otherwise fire a layout, a state write and a React render on every
   * frame of the gesture.
   */
  width,
  height,
}) {
  return (
    <>
      {blur ? (
        <Reanimated.View
          pointerEvents="none"
          testID="player-glass-blur"
          style={blurStyle ? [styles.band, blurStyle] : StyleSheet.absoluteFill}
        >
          <BlurView pointerEvents="none" style={StyleSheet.absoluteFill} {...dimBlurProps()} />
        </Reanimated.View>
      ) : (
        <View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.pane]} />
      )}
      <View
        pointerEvents="none"
        style={[StyleSheet.absoluteFill, { backgroundColor: panelFrostDim(theme) }]}
      />
      <LinearGradient
        pointerEvents="none"
        style={StyleSheet.absoluteFill}
        {...panelSheen(DIM)}
        start={{ x: 0, y: 0 }}
        end={{ x: 0, y: 1 }}
      />
      {/* THE LIGHT IN THE ROOM — the track's own colour, sweeping slowly
          across as the song plays. Over the sheen and under everything
          else, so it tints the glass rather than the album or the type.
          utils/trackMood is plain about where the colour comes from: the
          track's NAME, because the player hands out no samples to read a
          real mood off. */}
      <MoodWash trackKey={trackKey} progress={wash} />
      {/* THE TOOTH — the same speckle the sleeve and the neumorphic pages
          carry, at the person's own level. Over the wash so it breaks up
          the gradient's banding, under the content so it never falls on
          type or on the album.

          STATIC, which is the whole reason it is affordable: it sits above
          the blur, and a layer above a blur is only expensive if it
          CHANGES. See MoodWash for what happened when one did. */}
      <Grain fine level={grain} width={width} height={height} />
    </>
  );
}

const styles = StyleSheet.create({
  pane: { backgroundColor: OPAQUE_PANE },
  band: { position: 'absolute', left: 0, right: 0 },
});

export default React.memo(PlayerGlass);
