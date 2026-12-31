import { DEFAULT_MUSIC_MINI, MUSIC_MINIS, leavesMusic, readMusicMini } from '../musicMini';

/**
 * Mark, 2026-12-31: "don't make the ball the default for close of the music in
 * the mobile app, make it a bar on the top".
 */
describe('what the closed player is', () => {
  test('a phone that never answered gets the bar', () => {
    expect(readMusicMini(null, null)).toBe('bar');
    expect(DEFAULT_MUSIC_MINI).toBe('bar');
  });

  test('the old switch left ON was the default, not a choice: the bar', () => {
    expect(readMusicMini(null, 'true')).toBe('bar');
  });

  test('…but switched OFF was a choice, and is kept', () => {
    expect(readMusicMini(null, 'false')).toBe('off');
    expect(leavesMusic('off')).toBe(false);
  });

  test('an answer to this setting wins over the old one', () => {
    MUSIC_MINIS.forEach((mini) => expect(readMusicMini(mini, 'false')).toBe(mini));
    expect(readMusicMini('something else', null)).toBe('bar');
  });
});
