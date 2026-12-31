import { useEffect, useState } from 'react';

import { useMusicBall } from '../context/MusicBallContext';
import { useMusicPlayer } from '../context/MusicPlayerContext';
import { useTheme } from '../context/ThemeContext';
import { createLiveValue, useLiveValue } from './liveValue';

/**
 * WHEN THE MUSIC BAR IS AT THE TOP.
 *
 * It takes 44 points from every page, so it is there only for music somebody is
 * using. `barUp` turns on when something PLAYS, and off when the person puts the
 * bar away (its × while paused). The app loads the last track again at every
 * launch, silent; that is not something playing, and shows no bar.
 *
 * A live value (utils/liveValue) and not state of a context: two small things
 * read it, and the context would render every reader it has.
 */
export const barUp = createLiveValue(false);

/**
 * How long the bar waits before it comes or goes, in ms.
 *
 * Its coming moves every open page down. The usual reason for it to come is a
 * change of tab, and that same instant belongs to the dock and to the page that
 * is arriving, so the bar lets them finish first.
 */
export const BAR_WAIT_MS = 320;

export function useMusicBarShown() {
  const { activeTrack, isPlaying } = useMusicPlayer();
  const { musicMini } = useTheme();
  const ball = useMusicBall();
  const up = useLiveValue(barUp);

  useEffect(() => { if (isPlaying) barUp.set(true); }, [isPlaying]);

  // On the Music page the player itself is on screen, over the dock, until it is
  // closed or the page is left. `nowPlaying` is that page saying it is in front.
  const wanted = musicMini === 'bar' && !!activeTrack && (!!ball?.balled || !ball?.nowPlaying);
  const [settled, setSettled] = useState(false);
  useEffect(() => {
    if (settled === wanted) return undefined;
    const id = setTimeout(() => setSettled(wanted), BAR_WAIT_MS);
    return () => clearTimeout(id);
  }, [wanted, settled]);

  // Put away by hand, or the track is gone: at once.
  return up && settled && !!activeTrack;
}
