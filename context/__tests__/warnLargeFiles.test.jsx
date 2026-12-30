/**
 * ASKING BEFORE A LARGE FILE IS OPT-IN.
 *
 * Mark, 2026-12-30: "remove the warning for loading large video on data and
 * only keep that as an optional option to turn on in settings but by default
 * dont have it".
 *
 * The warning itself lives in MediaGallery, which is seven thousand lines and
 * a dozen contexts deep — `warnLargeFiles.scan.test.js` pins the one line
 * there. What is under test HERE is the preference it reads: that a phone
 * which has never been told anything reads FALSE, that a stored answer comes
 * back, and that moving the switch writes it down.
 *
 * The default is the whole point of the change, so it is asserted from two
 * directions: the value before AsyncStorage has answered, and the value after
 * it has answered with nothing.
 */
jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'));

import React from 'react';
import { Text } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, render, waitFor } from '@testing-library/react-native';
import { ThemeProvider, useTheme } from '../ThemeContext';

const KEY = '@connected_pass_warn_large_files';

/** Surfaces the flag and hands the setter out to the test. */
function Probe({ onReady }) {
  const { warnLargeFiles, setWarnLargeFiles, isLoading } = useTheme();
  onReady?.(setWarnLargeFiles);
  return <Text testID="flag">{`${warnLargeFiles}:${isLoading}`}</Text>;
}

const mount = async () => {
  let setter = null;
  const view = await render(
    <ThemeProvider>
      <Probe onReady={(fn) => { setter = fn; }} />
    </ThemeProvider>,
  );
  const flag = () => view.getByTestId('flag').props.children.split(':')[0];
  return { view, flag, set: (v) => setter(v) };
};

describe('warnLargeFiles', () => {
  beforeEach(() => AsyncStorage.clear());

  test('is OFF on a phone that has never been asked', async () => {
    const { flag } = await mount();
    // Before the read lands…
    expect(flag()).toBe('false');
    // …and after it lands with nothing stored, which is the case that
    // matters: an absent key must not be read as "on".
    await waitFor(() => expect(flag()).toBe('false'));
    expect(await AsyncStorage.getItem(KEY)).toBeNull();
  });

  test('comes back ON for a phone that asked for it', async () => {
    await AsyncStorage.setItem(KEY, 'true');
    const { flag } = await mount();
    await waitFor(() => expect(flag()).toBe('true'));
  });

  test('…and a stored "false" is honoured rather than ignored', async () => {
    // The off case has to round-trip too: it is indistinguishable from the
    // default today, and would not be if the default ever moved.
    await AsyncStorage.setItem(KEY, 'false');
    const { flag } = await mount();
    await waitFor(() => expect(flag()).toBe('false'));
  });

  test('moving the switch writes it down', async () => {
    const { flag, set } = await mount();
    await waitFor(() => expect(flag()).toBe('false'));

    await act(async () => { await set(true); });
    await waitFor(() => expect(flag()).toBe('true'));
    expect(await AsyncStorage.getItem(KEY)).toBe('true');

    await act(async () => { await set(false); });
    await waitFor(() => expect(flag()).toBe('false'));
    expect(await AsyncStorage.getItem(KEY)).toBe('false');
  });
});
