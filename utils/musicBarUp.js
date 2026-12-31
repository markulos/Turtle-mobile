import { useEffect, useState } from 'react';

import { useMusicBall } from '../context/MusicBallContext';
import { useMusicPlayer } from '../context/MusicPlayerContext';
import { useTheme } from '../context/ThemeContext';
import { createLiveValue, useLiveValue } from './liveValue';

/**
 * WHEN THERE IS A MUSIC BAR, AND WHERE.
 *
 * It takes room from every page, so it is there only for music somebody is
 * using. `barUp` turns on when something PLAYS, and off when the person puts the
 * bar away (its × while paused). The app loads the last track again at every
 * launch, silent; that is not something playing, and shows no bar.
 *
 * A live value (utils/liveValue) and not state of a context: two small things
 * read it, and the context would render every reader it has.
 */
export const barUp = createLiveValue(false);

/**
 * How long a bar waits before it comes or goes with a change of page, in ms.
 *
 * Its coming moves every open page. The usual reason for it to come is a change
 * of tab, and that same instant belongs to the dock and to the page that is
 * arriving, so the bar lets them finish first.
 */
export const BAR_WAIT_MS = 320;

function useSettled(wanted) {
  const [settled, setSettled] = useState(false);
  useEffect(() => {
    if (settled === wanted) return undefined;
    const id = setTimeout(() => setSettled(wanted), BAR_WAIT_MS);
    return () => clearTimeout(id);
  }, [wanted, settled]);
  return settled;
}

/** 'top', 'dock' or null. Asked once, by FocusChrome, which hands it on as room. */
export function useMusicBarPlace() {
  const { activeTrack, isPlaying } = useMusicPlayer();
  const { musicMini } = useTheme();
  const ball = useMusicBall();
  const up = useLiveValue(barUp);

  useEffect(() => { if (isPlaying) barUp.set(true); }, [isPlaying]);

  // `nowPlaying` is Library saying it is in front.
  const inLibrary = !!ball?.nowPlaying;
  // At the top: in Library the player itself is on screen, over the dock, until
  // it is closed or the page is left.
  const top = useSettled(musicMini === 'bar' && !!activeTrack && (!!ball?.balled || !inLibrary));
  // Over the dock: in Library it is the player, so it is there whenever there is
  // a song to take up again, put away or not.
  const home = useSettled(musicMini === 'dock' && inLibrary);

  if (!activeTrack) return null;
  if (musicMini === 'dock') return up || home ? 'dock' : null;
  // Put away by hand: at once.
  return up && top ? 'top' : null;
}
