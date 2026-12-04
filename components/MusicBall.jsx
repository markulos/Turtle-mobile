/**
 * MusicBall — the chat head, at the app's root, over every tab.
 *
 * Mark, 2026-11-27: "make the morphed music ball appear globally across the
 * app no matter the navbar tab".
 *
 * ── WHERE THIS IS MOUNTED, AND WHY IT MATTERS ────────────────────────────
 *
 * After the NavigationContainer, not inside a screen. Two things follow
 * from that and both of them are the point:
 *
 *   · it OUTLIVES the Media tab. The ball's whole job is to say the music
 *     is still playing while the bar is put away, and the version that
 *     lived inside MusicVault vanished the moment you went to read a note.
 *   · it paints OVER THE DOCK. Nothing inside a screen can — the tab bar is
 *     a sibling of the screen and is drawn after it — which is why the ball
 *     could only ever idle above the navbar. Up here it is genuinely on top
 *     of everything, which is what a chat head is.
 *
 * ── IT HAS NO NAVIGATION HOOK ────────────────────────────────────────────
 *
 * `useNavigation` needs a navigator above it in the tree and there is none
 * up here. `services/navigationRef` is the sanctioned way in for code
 * outside the tree — its own header is clear that this is the exception the
 * ref exists for, and it parks a request made before the navigator is ready
 * rather than dropping it.
 */
import React, { useCallback, useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useWindowDimensions } from 'react-native';
import FloatingBubble, { boundsFor } from './FloatingBubble';
import SoundBars from './SoundBars';
import PlayerGlass from './PlayerGlass';
import { washStep } from '../screens/TurtleScreen/components/MoodWash';
import { useMusicPlayer, useMusicProgress } from '../context/MusicPlayerContext';
import { useMusicBall } from '../context/MusicBallContext';
import { useOpenTarget } from '../context/OpenTargetContext';
import { useTheme } from '../context/ThemeContext';

import { titleOf } from '../services/musicTrackMapper';
import { navigateToTab } from '../services/navigationRef';
import { dockOccupied } from './tabBarLayout';

/** The same circle the card used to draw, and the same clearance. */
export const BALL_SIZE = 62;
export const BALL_MARGIN = 12;

const BALL_EDGE = 'rgba(255,255,255,0.14)';

/**
 * Where tapping the ball takes you.
 *
 * The Media tab, because that is where the bar it turns back into lives —
 * tapping a chat head opens the conversation, not a shrug. Un-balling is
 * what actually restores the bar, and the card does that for itself when it
 * sees `balled` go false.
 */
export const BALL_HOME_TAB = 'Photos';

/**
 * The ball's glass, following the playhead.
 *
 * Its own component because the playhead moves twice a second and the wash
 * is the ONLY thing on the ball that cares: reading it here re-renders one
 * tinted layer, where reading it in the ball re-rendered the gesture, the
 * bounds and the bars with it.
 */
function BallGlass({ theme, trackKey, grain }) {
  const { position, duration } = useMusicProgress();
  return (
    <PlayerGlass
      theme={theme}
      trackKey={trackKey}
      wash={washStep(position, duration)}
      grain={grain}
    />
  );
}

function MusicBall() {
  const ball = useMusicBall();
  const { activeTrack, isPlaying, preparing } = useMusicPlayer();
  // DESTRUCTURED. `useTheme()` hands back the whole context — the colour
  // object is one field of it — so passing the context itself to
  // `panelFrostDim` reads `.mode` off the wrong object and silently takes
  // the light branch on a card that is dark in both app modes.
  const { theme, musicBubble, grain } = useTheme();
  const insets = useSafeAreaInsets();
  const win = useWindowDimensions();

  const { bounds, dock } = useMemo(() => boundsFor({
    width: win.width,
    height: win.height,
    topInset: insets.top,
    // The room the DOCK occupies, not the safe-area inset — the capsule,
    // its float gap and the home indicator together. Passing `insets.bottom`
    // here put the navbar's rectangle 77 points too low and the ball flew
    // straight through it.
    dockRoom: dockOccupied(insets.bottom),
    size: BALL_SIZE,
    margin: BALL_MARGIN,
  }), [win.width, win.height, insets.top, insets.bottom]);

  /**
   * The navbar, plus whatever else is on screen and solid.
   *
   * The dock the ball works out for itself — it is the same on every tab.
   * The rest is registered by the screen drawing it (the Turtle tab's
   * composer today), because only that screen knows where it is and
   * whether it is there at all.
   */
  const registered = ball?.solids;
  const solids = useMemo(
    () => [dock, ...(registered || [])],
    [dock, registered],
  );

  /**
   * ── TAPPING IT DOES EXACTLY TWO THINGS ────────────────────────────────
   *
   * Mark, 2026-11-27: "I want clicking on the ball to only redirect you to
   * the music tab with the widget open".
   *
   * Un-ball, and go to the tab the bar lives on. Nothing else: no morph to
   * drive, no stop to pick, no animation owned from out here. The card
   * sees `balled` go false and opens itself to the bar, which is the one
   * place that decision belongs.
   *
   * `navigateToTab` is what the module actually exports — it was `navigate`
   * once, a name that does not exist there, so every tap called
   * `undefined()` and took the app down.
   */
  const setBalled = ball?.setBalled;
  const { open: openTarget } = useOpenTarget();
  const recall = useCallback(() => {
    setBalled?.(false);
    // THE MUSIC PAGE, not merely the tab it is on. The Media tab remembers
    // whichever of Boards, Music or Files you were last looking at — so
    // once the ball started appearing for music begun anywhere, tapping it
    // could land you on Files with the player nowhere in sight. This is
    // the same door the shared-track notices use.
    openTarget?.({ kind: 'musicPlayer' });
    navigateToTab(BALL_HOME_TAB);
  }, [setBalled, openTarget]);

  // Turned off in Settings → Music, the player never leaves the tab. The
  // card refuses the bubble stop too (see NowPlayingCard), so this is a
  // second lock rather than the only one — a ball left floating by a stale
  // `balled` would be unreachable from a Settings screen that has just
  // taken away the thing that brings it back.
  if (!musicBubble) return null;
  /**
   * ── IF ANYTHING IS PLAYING, THERE IS A BALL ──────────────────────────
   *
   * Mark, 2026-11-27: "let the music widget appear even if music was
   * played from the search results list from search. Just have the bubble
   * show up anytime any music is playing as a redundancy fallback".
   *
   * It used to mount on `balled`, which only the VAULT ever sets — so
   * anything the vault did not publish (a track started from a search
   * result it does not count as the current row, a preview, anything
   * reached by a path nobody thought about) left the music playing with
   * nothing on screen saying so and no way back to the player.
   *
   * The player's own `activeTrack` is the honest test, and it is true for
   * every one of those paths without anyone having to enumerate them.
   */
  if (!activeTrack) return null;

  /**
   * …and it is SHOWN unless the bar already is.
   *
   * A bar on screen means `barRect`, and then the ball is still mounted —
   * drawn at nothing and taking no touches — so a pull can morph it on the
   * same frame as the finger instead of waiting for a React render. Two
   * representations of one player at once would be the redundancy nobody
   * wants.
   */
  const panelOnScreen = !!ball?.barRect;
  const showing = !!ball?.balled || !panelOnScreen;

  const title = titleOf(activeTrack);

  return (
    <View pointerEvents="box-none" style={StyleSheet.absoluteFill} testID="music-ball-host">
      <FloatingBubble
        interactive={showing}
        visible
        size={BALL_SIZE}
        bounds={bounds}
        obstacle={solids}
        // Where the bar was when a navbar press balled it, so the ball
        // turns up under that finger instead of in the corner.
        homeX={ball?.landX}
        // Only morphs when the bar is actually on screen to morph out of.
        // On every other tab there is nothing for it to have come from, so
        // it arrives on its own scale-and-fade instead of pretending.
        morph={ball.barRect ? ball.morph : null}
        from={ball.barRect}
        onPress={recall}
        style={styles.ball}
        testID="music-ball"
      >
        {/* THE CARD'S OWN MATERIAL, from the same component the card
            uses — so the ball cannot drift out of step with the bar it
            came out of. No BlurView here: a blur under a layer that
            MOVES is recomputed every frame, and this one moves whenever
            it is thrown. */}
        <BallGlass theme={theme} trackKey={title} grain={grain ?? 1} />
        <SoundBars
          // …and only while the ball is the thing on screen. While the bar is
          // up the ball is drawn at nothing behind it, and four looping bars
          // there are four animations for a shape nobody can see.
          playing={showing && isPlaying && !preparing}
          colour="#FFFFFF"
          width={22}
          height={17}
          testID="music-ball-bars"
        />
      </FloatingBubble>
    </View>
  );
}

const styles = StyleSheet.create({
  ball: { borderWidth: StyleSheet.hairlineWidth, borderColor: BALL_EDGE },
});

export default React.memo(MusicBall);
