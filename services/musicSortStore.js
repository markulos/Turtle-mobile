import AsyncStorage from '@react-native-async-storage/async-storage';

/**
 * How the Songs page is ordered, remembered on this phone.
 *
 * Newest first until somebody says otherwise (Mark, 2026-12-18: "let most
 * recent be the default"). Somebody who reads their library A to Z reads it
 * that way every day, and the page forgot it each time the app was closed.
 */
const KEY = '@connected_pass_songs_az';

export async function readSongsAZ() {
  try {
    return (await AsyncStorage.getItem(KEY)) === '1';
  } catch {
    return false;
  }
}

export async function writeSongsAZ(on) {
  try {
    await AsyncStorage.setItem(KEY, on ? '1' : '0');
  } catch {
    // The press still took effect for this run of the app.
  }
}
