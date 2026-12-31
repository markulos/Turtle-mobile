import { DEFAULT_MUSIC_MINI, MUSIC_MINIS, hasStrip, leavesMusic, readMusicMini } from '../musicMini';

/**
 * Mark, 2026-12-31: "make currently playing by default a bottom bar for music
 * that sits right above the dock navbar […] keep top bar as an option in
 * settings".
 */
describe('what the closed player is', () => {
  test('a phone that never answered gets the bar over the dock', () => {
    expect(readMusicMini(null, null)).toBe('dock');
    expect(DEFAULT_MUSIC_MINI).toBe('dock');
    expect(MUSIC_MINIS[0]).toBe('dock');
  });

  test('the old switch left ON was the default, not a choice: the bar', () => {
    expect(readMusicMini(null, 'true')).toBe('dock');
  });

  test('…but switched OFF was a choice, and is kept', () => {
    expect(readMusicMini(null, 'false')).toBe('off');
    expect(leavesMusic('off')).toBe(false);
  });

  test('an answer to this setting wins over the old one', () => {
    MUSIC_MINIS.forEach((mini) => expect(readMusicMini(mini, 'false')).toBe(mini));
    expect(readMusicMini('something else', null)).toBe('dock');
  });

  test('whoever chose the bar at the top keeps it', () => {
    expect(readMusicMini('bar', null)).toBe('bar');
  });

  test('only the bar over the dock does without a strip on the Music page, and nothing leaves it there', () => {
    expect(MUSIC_MINIS.filter((mini) => !hasStrip(mini))).toEqual(['dock']);
    expect(MUSIC_MINIS.filter(leavesMusic)).toEqual(['bar', 'ball']);
  });
});
