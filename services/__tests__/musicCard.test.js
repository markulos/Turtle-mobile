/**
 * Freeing ANY expo-video player empties the system's Now Playing info while its
 * own list of players is empty, which in this app is always (ios
 * `VideoPlayer.deinit`, `NowPlayingManager.unregisterPlayer`). So closing a video
 * blanked the music's card. See services/musicCard.
 */
import { MEND_DELAY_MS, mendMusicCard, setCardMender } from '../musicCard';

beforeEach(() => jest.useFakeTimers());
afterEach(() => { setCardMender(null); jest.useRealTimers(); });

test('the card is put back a moment after the player went', () => {
  const mend = jest.fn();
  setCardMender(mend);
  mendMusicCard();
  expect(mend).not.toHaveBeenCalled();
  jest.advanceTimersByTime(MEND_DELAY_MS);
  expect(mend).toHaveBeenCalledTimes(1);
});

test('a grid full of previews closing is one mend, not one each', () => {
  const mend = jest.fn();
  setCardMender(mend);
  for (let i = 0; i < 12; i += 1) mendMusicCard();
  jest.advanceTimersByTime(MEND_DELAY_MS * 5);
  expect(mend).toHaveBeenCalledTimes(1);
});

test('no music in this app yet: nothing to mend, no timer, nothing thrown', () => {
  mendMusicCard();
  expect(jest.getTimerCount()).toBe(0);
  setCardMender(() => { throw new Error('no player'); });
  mendMusicCard();
  expect(() => jest.advanceTimersByTime(MEND_DELAY_MS)).not.toThrow();
});
