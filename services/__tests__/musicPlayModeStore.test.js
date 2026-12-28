/** `mock`-prefixed: the one name a jest.mock factory may reach out for. */
const mockDisk = new Map();

jest.mock('@react-native-async-storage/async-storage', () => ({
  getItem: jest.fn(async (k) => (mockDisk.has(k) ? mockDisk.get(k) : null)),
  setItem: jest.fn(async (k, v) => { mockDisk.set(k, v); }),
  removeItem: jest.fn(async (k) => { mockDisk.delete(k); }),
}));

import AsyncStorage from '@react-native-async-storage/async-storage';
import { readPlayMode, writePlayMode } from '../musicPlayModeStore';

/**
 * Repeat and shuffle, remembered across launches.
 *
 * Shuffle is not a thing you turn on for one song — a player that forgot it
 * every time the app was killed would ask you to say so again every morning.
 */
beforeEach(() => {
  mockDisk.clear();
  AsyncStorage.getItem.mockClear();
  AsyncStorage.setItem.mockClear();
});

test('what was set last is what comes back', async () => {
  await writePlayMode({ repeat: 'one', shuffle: true });
  await expect(readPlayMode()).resolves.toEqual({ repeat: 'one', shuffle: true });
  // ONE key, not two: these are always read together, and AsyncStorage is a
  // round trip each.
  expect(AsyncStorage.setItem).toHaveBeenCalledTimes(1);
  expect(AsyncStorage.getItem).toHaveBeenCalledTimes(1);
});

test('a phone that has never been told is in order, with shuffle off', async () => {
  await expect(readPlayMode()).resolves.toEqual({ repeat: 'off', shuffle: false });
});

test('a value this app did not write does not reach the player as it is', async () => {
  mockDisk.set('@connected_pass_play_mode', JSON.stringify({ repeat: 'loop', shuffle: 'yes' }));
  await expect(readPlayMode()).resolves.toEqual({ repeat: 'off', shuffle: false });
});

test('unreadable storage is the default, not a crash on launch', async () => {
  // This is read while the app is starting. A throw here would take the music
  // player down with it.
  AsyncStorage.getItem.mockRejectedValueOnce(new Error('disk'));
  await expect(readPlayMode()).resolves.toEqual({ repeat: 'off', shuffle: false });

  mockDisk.set('@connected_pass_play_mode', '{not json');
  await expect(readPlayMode()).resolves.toEqual({ repeat: 'off', shuffle: false });
});

test('a write that fails leaves the press working for this run', async () => {
  AsyncStorage.setItem.mockRejectedValueOnce(new Error('full'));
  await expect(writePlayMode({ repeat: 'all', shuffle: false })).resolves.toBeUndefined();
});
