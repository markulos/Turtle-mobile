import { useCallback } from 'react';

import { useMusicBall } from '../context/MusicBallContext';
import { useOpenTarget } from '../context/OpenTargetContext';
import { useTheme } from '../context/ThemeContext';
import { navigateToTab } from '../services/navigationRef';
import { hasStrip } from './musicMini';

/** The tab the player lives on. */
export const PLAYER_TAB = 'Photos';

/**
 * Open the player, from whatever it is while it is closed.
 *
 * From the bar over the dock it opens right there, over the page you are on, and
 * closes back to the bar: the page is where you left it, which is how Spotify
 * and Apple Music do it. `expanded` is what mounts it (components/NowPlayingBar).
 *
 * The ball and the bar at the top go to its strip on the Music page instead.
 * Mark, 2026-11-27: "I want clicking on the ball to only redirect you to the
 * music tab with the widget open". The tab alone is not enough, because it
 * remembers whichever of Boards, Music or Files you were last on.
 */
export default function useOpenPlayer() {
  const ball = useMusicBall();
  const setBalled = ball?.setBalled;
  const setExpanded = ball?.setExpanded;
  const { musicMini } = useTheme();
  const { open } = useOpenTarget();
  const inPlace = !hasStrip(musicMini);
  return useCallback(() => {
    setBalled?.(false);
    if (inPlace) { setExpanded?.(true); return; }
    open?.({ kind: 'musicPlayer' });
    navigateToTab(PLAYER_TAB);
  }, [setBalled, setExpanded, open, inPlace]);
}
