import { useCallback } from 'react';

import { useMusicBall } from '../context/MusicBallContext';
import { useOpenTarget } from '../context/OpenTargetContext';
import { navigateToTab } from '../services/navigationRef';

/** The tab the player lives on. */
export const PLAYER_TAB = 'Photos';

/**
 * Bring the player back, from the ball or from the bar at the top.
 *
 * Mark, 2026-11-27: "I want clicking on the ball to only redirect you to the
 * music tab with the widget open". So: open it, and go to the Music PAGE. The
 * tab alone is not enough, because it remembers whichever of Boards, Music or
 * Files you were last on.
 */
export default function useOpenPlayer() {
  const setBalled = useMusicBall()?.setBalled;
  const { open } = useOpenTarget();
  return useCallback(() => {
    setBalled?.(false);
    open?.({ kind: 'musicPlayer' });
    navigateToTab(PLAYER_TAB);
  }, [setBalled, open]);
}
