/**
 * NowPlayingBar — the music panel, at the app's root, over every tab.
 *
 * Mark, 2026-11-27: "globally in the app I think the music widget panel
 * should appear on top of the navbar like it does in the music tab", and
 * then "go with Option B for now".
 *
 * ── WHAT OPTION B IS ─────────────────────────────────────────────────────
 *
 * The panel is assembled HERE, from MusicPlayerContext, which has been
 * app-wide all along: what is playing, whether it is, how far through, and
 * the four verbs that drive it. That is enough for a complete bar on any
 * screen in the app.
 *
 * Four things it is not enough for, because they are the vault's and not
 * the player's — which row of your FILTERED list this is (so, whether
 * there is a previous track), the artwork URL resolved against the media
 * base, the follow-along caption, and the track's tempo. While the Media
 * tab is on screen it publishes those through MusicBallContext and the
 * panel is complete. Everywhere else they fall back, and the card already
 * handles every one of those absences: no caption row, and a turtle that
 * nods at his own pace instead of to the beat.
 *
 * Option A — hoisting the queue, the artwork resolution and the transcript
 * machinery out of the vault so the panel is identical everywhere — is the
 * end state. This is the stepping stone to it, not a detour: the seam is
 * already where A would put the data.
 *
 * ── WHY IT IS NOT INSIDE THE VAULT ANY MORE ──────────────────────────────
 *
 * Same reason as the ball. A screen cannot paint over the tab bar — the
 * dock is a sibling of the screen in the navigator and is drawn after
 * everything a screen draws — so the panel could never be on top of the
 * navbar from in there. Out here it is.
 */
import React, { useCallback, useEffect, useMemo } from 'react';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import NowPlayingCard from '../screens/TurtleScreen/components/NowPlayingCard';
import { useMusicPlayer, useMusicProgress } from '../context/MusicPlayerContext';
import { useMusicBall } from '../context/MusicBallContext';
import { useTheme } from '../context/ThemeContext';
import { dockOccupied } from './tabBarLayout';
import { UNKNOWN_TRACK, titleOf, sourceOf } from '../services/musicTrackMapper';
import { preparingLabel } from '../services/preparingProgress';
import { hasStrip, leavesMusic } from '../utils/musicMini';

/**
 * ── THE PLAYHEAD, READ WHERE IT IS DRAWN ─────────────────────────────────
 *
 * The bar used to read the playhead itself and hand it to the card as a
 * prop. It moves twice a second, so that was the whole card — three thousand
 * lines of it — rendered twice a second for as long as anything played.
 *
 * Worth not doing, but NOT why scrolling photos under the bar drops frames.
 * Measured on a phone, 2026-12-30: 4 to 8% of UI frames late with the bar
 * over the grid, the same before and after this and the same with the music
 * PAUSED; 1 to 2% with the ball out, card mounted or not. Shrinking the bar's
 * window-sized blur to the bar did not change it either. Do not try those
 * two again.
 *
 * The card is handed THIS instead and puts it around the three things that
 * draw the time (the line, and the wash on the two glasses). A tick renders
 * those and nothing above them.
 *
 * At module scope and never inline: a component made during a render is a
 * new component every render, and the line would be unmounted and remounted
 * each time, mid-drag included.
 *
 * ── A LENGTH THE PLAYER HAS NOT WORKED OUT YET ───────────────────────────
 *
 * `getProgress().duration` is 0 until the native player has the item loaded
 * and its length parsed, and for a stream that can be a while after the card
 * is already on screen. The card disables the scrubber on exactly that
 * (there is nothing to seek INTO without a length) and the right-hand clock
 * has nothing to count down — which is a dead timeline on a track that
 * plainly has a length.
 *
 * The queue item knows one whenever the media row did
 * (services/musicTrackMapper), so use it until the player has its own. The
 * player's answer always wins once it arrives: this is the fallback, not the
 * preference.
 */
function BarPlayhead({ children }) {
  const { position, duration } = useMusicProgress();
  const { activeTrack } = useMusicPlayer();
  return children({
    position,
    duration: duration || Number(activeTrack?.duration) || 0,
  });
}

/** The player's accent, picked the way the vault has always picked it. */
export const musicTint = (c) => c?.accent || c?.accentInfo || c?.primary;

function NowPlayingBar() {
  const ball = useMusicBall();
  const {
    activeTrack, isPlaying, preparing, preparingPct, preparingStalled,
    interrupted, resumeInterrupted, ready,
    togglePlayback, previous, next, seekTo,
    repeat, shuffle, cycleRepeat, toggleShuffle,
  } = useMusicPlayer();
  // NOT the playhead: see BarPlayhead. This function renders the whole card.
  const { theme, soundwave, grain, musicMini } = useTheme();
  const insets = useSafeAreaInsets();

  const vault = ball?.nowPlaying || null;
  const balled = ball?.balled ?? false;

  /**
   * The toggle, replicated from the vault's own rule rather than passed:
   * a track that stopped by itself will not restart from `play()` alone,
   * it has to be re-prepared. Both halves are on the player context, so
   * this needs nothing from the Media tab.
   */
  const onToggle = useCallback(() => {
    if (interrupted && resumeInterrupted) resumeInterrupted();
    else togglePlayback?.();
  }, [interrupted, resumeInterrupted, togglePlayback]);

  const waiting = preparingLabel(preparingPct, { stalled: preparingStalled });
  const toggleLabel = vault?.toggleLabel
    || (preparing ? waiting : isPlaying ? 'Pause' : 'Play');

  const pressCaption = ball?.pressCaption;
  const setExpanded = ball?.setExpanded;
  const onExpandedChange = useCallback((open) => { setExpanded?.(open); }, [setExpanded]);
  const inPlace = !hasStrip(musicMini);
  const expanded = !!ball?.expanded;
  // The song went away under the open player: it does not open by itself with
  // the next one.
  const lost = inPlace && expanded && !activeTrack;
  useEffect(() => { if (lost) setExpanded?.(false); }, [lost, setExpanded]);

  const colors = theme?.colors;
  const tint = useMemo(() => musicTint(colors), [colors]);

  /**
   * ── THE PANEL LIVES WHERE THE MUSIC TAB IS ───────────────────────────
   *
   * Mark, 2026-11-27: the panel on every tab stopped him changing tabs at
   * all, and what he asked for was the simple shape — the player stays in
   * Music and the ball redirects there.
   *
   * So it renders only while the Media tab is publishing, which is exactly
   * "the music library is the page you are looking at" (MusicVault gates
   * its publish on focus). It is still mounted at the APP ROOT rather than
   * inside that screen, and that is still the point: out here it paints
   * over the navbar, which is what was asked for in the first place and
   * what nothing inside a screen can do.
   */
  /**
   * ── THE WIDGET BELONGS TO THE MUSIC TAB; THE BALL DOES NOT ────────────
   *
   * Mark, 2026-11-28: "it is the music widget that lags behind and moves
   * to the next tab before it disappears… can the music widget only exist
   * as an element in the music tab and the bubble to exist in the global
   * context?"
   *
   * That was already half true - `vault` is published by MusicVault and
   * goes null when it blurs. The trouble is WHEN: a tab blur fires at the
   * END of the navigator’s transition, so the bar outlived the page it
   * belonged to and was still sitting over the new tab as it arrived. No
   * amount of making the sink faster helps, because the sink was not what
   * was holding it there.
   *
   * `balled` is the press itself - the dock sets it before the transition
   * starts. Reading it here means the widget stops existing at the moment
   * you ask for another tab, not when you get there.
   *
   * Safe for the pull-down, which is the other way in: the card writes
   * `balled` from its OWN settle, by which point it has already finished
   * morphing and is tucked off-screen. Nothing visible is cut short.
   */
  /**
   * …unless the player is the bar over the dock (utils/musicMini, the default
   * since 2026-12-31). Then there is no strip at all: this mounts when that bar
   * is opened, over whatever page it was opened on, and goes when it closes.
   */
  if (!activeTrack) return null;
  if (inPlace ? !expanded : (!vault || balled)) return null;

  /**
   * ── WHAT TO CALL IT ──────────────────────────────────────────────────
   *
   * Mark, 2026-11-27: "why does it read as unknown track?"
   *
   * Three sources, in the order of how much they know:
   *
   *   1. the VAULT, when the page recognises the row;
   *   2. the PLAYER'S OWN title — what was handed to it when the track was
   *      queued, which is the only name a shared song has here;
   *   3. `titleOf`, which reads a media ROW's `originalName`/`filename`.
   *
   * Three was being asked first of an object that is not a row at all:
   * `activeTrack` is the player's item, it has no filename, and `titleOf`
   * answers 'Unknown track' when it finds none. So every song the vault
   * could not name was called that, however well the player knew it.
   */
  const fromRow = titleOf(activeTrack);
  const title = vault?.title
    || (String(activeTrack?.title || '').trim() || null)
    || (fromRow === UNKNOWN_TRACK ? null : fromRow)
    || UNKNOWN_TRACK;

  return (
    <NowPlayingCard
      title={title}
      subtitle={vault?.subtitle
        || (preparing ? waiting : (sourceOf(activeTrack) || 'Audio'))}
      // Off the Music page there is nobody to ask for the large one but the song.
      artworkUri={vault?.artworkUri
        || (inPlace ? activeTrack.extras?.coverUrl || activeTrack.artworkUrl : null) || null}
      artworkBlurhash={vault?.artworkBlurhash || null}
      isPlaying={isPlaying}
      preparing={preparing}
      preparingPct={preparingPct}
      preparingStalled={preparingStalled}
      // The time is not passed: the card reads it through this, where it is
      // drawn, so a tick does not render the card. See BarPlayhead.
      Playhead={BarPlayhead}
      // Off the Media tab there is no list to be at the end of, so the keys
      // stay live and the player's own `previous`/`next` decide. A dead key
      // would be a worse lie than a live one that does nothing.
      canPrev={vault ? vault.canPrev : true}
      canNext={vault ? vault.canNext : true}
      onPrev={previous}
      onNext={next}
      // How the queue plays. Unlike the caption and the ⋯ these need nothing
      // from the vault — the player owns them — so they come straight from the
      // player here rather than through the MusicBall seam, which is why the
      // two keys are on the open card on every tab and not only the Media one.
      repeat={repeat}
      shuffle={shuffle}
      onCycleRepeat={cycleRepeat}
      onToggleShuffle={toggleShuffle}
      onToggle={onToggle}
      toggleLabel={toggleLabel}
      onSeek={seekTo}
      ready={ready}
      caption={vault?.caption || null}
      onPressCaption={pressCaption}
      /**
       * The ⋯ on the open card. Registered by the vault while it is mounted
       * (it is the half that knows the playlists, the sharing and the rest),
       * so away from the Media tab there is nobody to ask and the card draws
       * no key rather than a key that does nothing. Same seam, same reason,
       * as the caption handler above.
       */
      onOptions={ball?.hasOptions ? ball.openOptions : undefined}
      bpm={vault?.bpm ?? null}
      colors={colors}
      theme={theme}
      tint={vault?.tint || tint}
      topInset={insets.top}
      bottomInset={dockOccupied(insets.bottom)}
      onDockTouch={ball?.setLandX}
      soundwave={soundwave}
      grain={grain}
      bubbleEnabled={leavesMusic(musicMini)}
      closesTo={musicMini}
      inPlace={inPlace}
      onExpandedChange={onExpandedChange}
      testID="now-playing-bar"
    />
  );
}

export default React.memo(NowPlayingBar);
