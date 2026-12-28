import AsyncStorage from '@react-native-async-storage/async-storage';
import { normalizePlayMode } from '../utils/musicPlayMode';

/**
 * The repeat/shuffle mode, remembered across launches.
 *
 * Shuffle is not a thing you turn on for one song. Somebody who listens on
 * shuffle listens on shuffle, and a player that forgot it every time the app
 * was killed would be asking them to say so again every morning.
 *
 * ONE key, not two: AsyncStorage is a round trip per key and these are always
 * read together - the player applies both at setup.
 */
const KEY = '@connected_pass_play_mode';

/** What was set last, or the default: the queue through once, in order. */
export async function readPlayMode() {
  try {
    const raw = await AsyncStorage.getItem(KEY);
    return normalizePlayMode(raw ? JSON.parse(raw) : null);
  } catch {
    // Unreadable or never written. A player that cannot remember is still a
    // player, and `off` is the state somebody who has pressed neither of these
    // is already in.
    return normalizePlayMode(null);
  }
}

export async function writePlayMode(mode) {
  try {
    await AsyncStorage.setItem(KEY, JSON.stringify(normalizePlayMode(mode)));
  } catch {
    // The press still took effect for this run of the app.
  }
}
