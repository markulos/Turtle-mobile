/**
 * Light, dark, and by itself (utils/autoDark).
 *
 * Automatic had never worked on a phone: the build is locked to light, so iOS
 * always answered "light". The test that was here fed it a pretend "dark" and
 * passed. So both kinds of build are named here, and the one the phones have is
 * tested with a clock.
 */
jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'));

jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { userInterfaceStyle: 'light' } } }));

import React from 'react';
import { Appearance, AppState, Keyboard, Text } from 'react-native';
import { act, render, screen } from '@testing-library/react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import Constants from 'expo-constants';
import { DEFAULT_THEME_MODE, THEME_MODES, ThemeProvider, useTheme } from '../ThemeContext';
import { QUIET_MS, appearanceText, noteTouch } from '../../utils/autoDark';
import { nightAt, placeOfZone } from '../../utils/nightTime';

const THEME_KEY = '@connected_pass_theme';
const TORONTO = placeOfZone('America/Toronto');
const NOON = Date.parse('2026-12-31T17:00:00Z');
const SUNSET = nightAt(NOON, TORONTO).until;

let api;
let phoneSays;
let tellApp;       // the app comes to the front, or leaves it
let tellPhone;     // the phone changes its own light or dark
let told;          // what iOS was told to draw its own parts in
function Probe() {
  api = useTheme();
  return <Text testID="live">{api.isDark ? 'dark' : 'light'}</Text>;
}
const mount = async (stored) => {
  if (stored) await AsyncStorage.setItem(THEME_KEY, stored);
  await render(<ThemeProvider><Probe /></ThemeProvider>);
  await act(async () => { await Promise.resolve(); });
  return screen.findByTestId('live');
};
const pass = (ms) => act(async () => { jest.advanceTimersByTime(ms); });

beforeEach(async () => {
  jest.useFakeTimers({ now: NOON, doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'] });
  jest.spyOn(Intl, 'DateTimeFormat').mockReturnValue({ resolvedOptions: () => ({ timeZone: 'America/Toronto' }) });
  api = undefined; phoneSays = 'light'; tellApp = []; tellPhone = []; told = 'nothing';
  Constants.expoConfig.userInterfaceStyle = 'light';
  AppState.currentState = 'active';
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_, fn) => { tellApp.push(fn); return { remove: () => { tellApp = tellApp.filter((f) => f !== fn); } }; });
  jest.spyOn(Appearance, 'getColorScheme').mockImplementation(() => phoneSays);
  jest.spyOn(Appearance, 'setColorScheme').mockImplementation((s) => { told = s; });
  jest.spyOn(Appearance, 'addChangeListener').mockImplementation((fn) => { tellPhone.push(fn); return { remove: () => { tellPhone = tellPhone.filter((f) => f !== fn); } }; });
  jest.spyOn(Keyboard, 'isVisible').mockReturnValue(false);
  await AsyncStorage.clear();
});
afterEach(() => { jest.restoreAllMocks(); jest.useRealTimers(); });

describe('Automatic on a build that cannot hear the phone (every phone today)', () => {
  test('light at noon, dark after sunset with the app left open, light again after sunrise', async () => {
    await mount('system');
    expect(api.isDark).toBe(false);
    await pass(SUNSET - NOON - 1000);
    expect(api.isDark).toBe(false);
    await pass(3000);
    expect(api.isDark).toBe(true);
    await pass(15.2 * 3600 * 1000);
    expect(api.isDark).toBe(false);
  });

  test('it does not believe the phone, which always says light there', async () => {
    jest.setSystemTime(SUNSET + 3600 * 1000);
    await mount('system');
    expect(phoneSays).toBe('light');
    expect(api.isDark).toBe(true);
  });

  test('coming back to the app after sunset changes at once', async () => {
    await mount('system');
    jest.setSystemTime(SUNSET + 60000);
    noteTouch();
    await act(async () => { tellApp.forEach((fn) => fn('active')); });
    expect(api.isDark).toBe(true);
  });

  test('a page does not turn over under a finger, nor while somebody types', async () => {
    await mount('system');
    await pass(SUNSET - NOON - 5000);
    noteTouch();
    await pass(10000);
    expect(api.isDark).toBe(false);
    Keyboard.isVisible.mockReturnValue(true);
    await pass(QUIET_MS);
    expect(api.isDark).toBe(false);
    Keyboard.isVisible.mockReturnValue(false);
    await pass(QUIET_MS);
    expect(api.isDark).toBe(true);
  });

  test('pinned, it asks nothing and waits for nothing', async () => {
    await mount('light');
    expect(tellApp).toHaveLength(0);
    await pass(SUNSET - NOON + 3600 * 1000);
    expect(api.isDark).toBe(false);
  });
});

describe('Automatic on a build that hears the phone', () => {
  beforeEach(() => { Constants.expoConfig.userInterfaceStyle = 'automatic'; });

  test('it is whatever the phone is, at any hour, and changes with it', async () => {
    phoneSays = 'dark';
    await mount('system');
    expect(api.isDark).toBe(true);
    phoneSays = 'light';
    await act(async () => { tellPhone.forEach((fn) => fn()); });
    expect(api.isDark).toBe(false);
  });

  test('the two photographs iOS takes of a leaving app do not repaint it', async () => {
    await mount('system');
    AppState.currentState = 'background';
    phoneSays = 'dark';
    await act(async () => { tellPhone.forEach((fn) => fn()); });
    expect(api.isDark).toBe(false);
  });

  test('a phone that says nothing keeps the app in its own default', async () => {
    phoneSays = null;
    await mount('system');
    expect(api.isDark).toBe(DEFAULT_THEME_MODE === 'dark');
  });

  test('iOS is left to itself, or it would only repeat what it was told', async () => {
    await mount('system');
    expect(told).toBeNull();
    await act(async () => { await api.setThemeMode('dark'); });
    expect(told).toBe('dark');
  });
});

describe('the choice', () => {
  test('the keyboard and the alerts follow the app', async () => {
    await mount('dark');
    expect(told).toBe('dark');
    await act(async () => { await api.setThemeMode('light'); });
    expect(told).toBe('light');
    jest.setSystemTime(SUNSET + 3600 * 1000);
    await act(async () => { await api.setThemeMode('system'); });
    expect(told).toBe('dark');
  });

  test('it survives a relaunch, and the values from before the modes still read', async () => {
    await mount();
    await act(async () => { await api.setThemeMode('system'); });
    expect(await AsyncStorage.getItem(THEME_KEY)).toBe('system');
    await mount('light');
    expect(api.themeMode).toBe('light');
    expect(api.isDark).toBe(false);
  });

  test('a stored mode this build does not know falls back rather than breaking', async () => {
    await mount('sepia');
    expect(THEME_MODES).toContain(api.themeMode);
  });

  test('the old switch still works, and pins the opposite of what you see', async () => {
    await mount('system');
    expect(api.isDark).toBe(false);
    await act(async () => { await api.toggleTheme(); });
    expect(api.isDark).toBe(true);
    expect(api.themeMode).toBe('dark');
  });

  test('Settings says what it does and when it changes next', () => {
    const clock = () => '4:51 PM';
    expect(appearanceText('system', false, clock)).toBe('Light by day, dark from sunset to sunrise. Light until 4:51 PM.');
    expect(appearanceText('dark', true, clock)).toBe('Always dark. Automatic changes by itself.');
    Constants.expoConfig.userInterfaceStyle = 'automatic';
    expect(appearanceText('system', true, clock)).toBe('Changes with your phone. Dark now.');
  });
});
