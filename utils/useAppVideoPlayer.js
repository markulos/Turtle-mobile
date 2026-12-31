import { useEffect } from 'react';
import { useVideoPlayer } from 'expo-video';
import { mendMusicCard } from '../services/musicCard';

/**
 * expo-video's `useVideoPlayer`, for every video in this app.
 *
 * The hook frees its player when the screen goes or the source changes, and a
 * freed player empties the music's lock-screen card (services/musicCard). This
 * one puts the card back afterwards. Use it instead of the library's own; a test
 * scans for one that does not.
 */
export function useAppVideoPlayer(source, setup) {
  const player = useVideoPlayer(source, setup);
  useEffect(() => mendMusicCard, [player]);
  return player;
}
