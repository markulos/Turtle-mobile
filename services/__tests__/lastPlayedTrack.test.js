jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'));

import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  LAST_TRACK_KEY, forgetLastTrack, packTrack, readLastTrack, writeLastTrack,
} from '../lastPlayedTrack';

const TRACK = {
  id: 'm_9',
  mediaId: '9',
  url: 'https://pond/media/9.m4a',
  title: 'Englishman In New York',
  artist: 'Sting',
  artwork: 'https://pond/art/9.jpg',
  duration: 269,
};

beforeEach(async () => { await AsyncStorage.clear(); });

describe('packTrack', () => {
  test('IT KEEPS WHAT THE BAR AND THE PLAYER NEED', () => {
    expect(packTrack(TRACK)).toEqual(TRACK);
  });

  /**
   * A queue entry picks up native playback bookkeeping as it is played.
   * Writing an unbounded blob on every track change is how a storage key
   * quietly grows until it is slow to read — and the bar is drawn on the
   * first frame off this.
   */
  test('…AND NOTHING ELSE', () => {
    const packed = packTrack({
      ...TRACK, position: 44, isLiveStream: false, _nativeHandle: {}, junk: 'x',
    });
    expect(packed.position).toBeUndefined();
    expect(packed.junk).toBeUndefined();
    expect(packed._nativeHandle).toBeUndefined();
    expect(packed.title).toBe(TRACK.title);
  });

  test('NOTHING TO PLAY IS NOT WORTH REMEMBERING', () => {
    expect(packTrack({ ...TRACK, url: undefined })).toBeNull();
    expect(packTrack(null)).toBeNull();
    expect(packTrack('a string')).toBeNull();
  });

  test('…nor is something with nothing to show', () => {
    expect(packTrack({ url: 'https://pond/x.m4a' })).toBeNull();
    // An id alone is enough — the bar can fall back on it.
    expect(packTrack({ url: 'https://pond/x.m4a', mediaId: '9' })).toBeTruthy();
  });
});

describe('remembering across a cold start', () => {
  test('WHAT WENT IN COMES BACK', async () => {
    await writeLastTrack(TRACK);
    expect(await readLastTrack()).toEqual(TRACK);
  });

  test('nothing remembered reads as nothing, not as a crash', async () => {
    expect(await readLastTrack()).toBeNull();
  });

  /**
   * The shape on disk was written by whatever version was installed last.
   * A field we have since stopped understanding must not reach the player.
   */
  test('A ROW FROM AN OLDER APP IS RE-PACKED ON THE WAY OUT', async () => {
    await AsyncStorage.setItem(LAST_TRACK_KEY, JSON.stringify({
      ...TRACK, somethingWeDropped: { deep: [1, 2, 3] },
    }));
    const back = await readLastTrack();
    expect(back.somethingWeDropped).toBeUndefined();
    expect(back.title).toBe(TRACK.title);
  });

  test('GIBBERISH ON DISK IS NOT A CRASH ON BOOT', async () => {
    await AsyncStorage.setItem(LAST_TRACK_KEY, '{not json');
    expect(await readLastTrack()).toBeNull();
  });

  test('…and a remembered row with no url is refused on the way out', async () => {
    await AsyncStorage.setItem(LAST_TRACK_KEY, JSON.stringify({ title: 'x' }));
    expect(await readLastTrack()).toBeNull();
  });

  test('forgetting works', async () => {
    await writeLastTrack(TRACK);
    await forgetLastTrack();
    expect(await readLastTrack()).toBeNull();
  });

  test('A PLAYER THAT CANNOT REMEMBER IS STILL A PLAYER', async () => {
    const boom = jest.spyOn(AsyncStorage, 'setItem')
      .mockRejectedValueOnce(new Error('disk full'));
    await expect(writeLastTrack(TRACK)).resolves.toBeUndefined();
    boom.mockRestore();
  });
});
