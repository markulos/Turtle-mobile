import React from 'react';
import { Animated, StyleSheet } from 'react-native';
import { render, fireEvent } from '@testing-library/react-native';

jest.mock('../../context/ThemeContext', () => ({
  useTheme: () => ({
    isDark: false,
    theme: {
      mode: 'light',
      colors: {
        textPrimary: '#000', textSecondary: '#333', textTertiary: '#777', background: '#fff',
        surfaceElevated: '#eee', border: '#ddd', accentError: '#c00', accent: '#fe0',
      },
    },
  }),
}));
jest.mock('react-native-vector-icons/MaterialCommunityIcons', () => {
  const { Text } = require('react-native');
  return ({ name }) => <Text>{`icon:${name}`}</Text>;
});
jest.mock('../../utils/haptics', () => ({ tapHaptic: jest.fn() }));

import ScreenHeader from '../ScreenHeader';
import {
  HEADER_RULE_H, HEADER_TABS_H, HEADER_TITLE_H, SCREEN_HEADER_H,
} from '../../utils/headerType';

const TABS = [
  { key: 'a', label: 'Boards', icon: 'x', testID: 'tab-a' },
  { key: 'b', label: 'Music', icon: 'y', testID: 'tab-b' },
];
const base = () => ({
  title: 'Library', tabs: TABS, active: 'a', onSelectTab: jest.fn(),
  scrollX: new Animated.Value(0), pageWidth: 390, testID: 'head', tabsTestID: 'tabs',
});
const flat = (node) => StyleSheet.flatten(node.props.style) || {};

describe('ScreenHeader', () => {
  test('is one height, whatever is on it', async () => {
    expect(SCREEN_HEADER_H).toBe(HEADER_TITLE_H + HEADER_TABS_H + HEADER_RULE_H);
    const plain = await render(<ScreenHeader {...base()} />);
    expect(flat(plain.getByTestId('head')).height).toBe(SCREEN_HEADER_H);
    const full = await render(
      <ScreenHeader
        {...base()}
        scope={{ label: 'A board', narrowed: true, onPress: () => {}, testID: 'scope' }}
        count={362}
        keys={[{ icon: 'magnify', onPress: () => {}, label: 'Search', lit: true, badge: 3 }]}
        tabsDisabled
      />,
    );
    expect(flat(full.getByTestId('head')).height).toBe(SCREEN_HEADER_H);
  });

  test('a tab says its name once, says it is chosen, and opens its page', async () => {
    const p = base();
    const view = await render(<ScreenHeader {...p} />);
    // It is drawn twice, to cross-fade; "Music, Music" is what a screen reader
    // read out before the tab had a label of its own.
    expect(view.getByTestId('tab-b').props.accessibilityLabel).toBe('Music');
    expect(view.getByTestId('tab-a').props.accessibilityState.selected).toBe(true);
    await fireEvent.press(view.getByTestId('tab-b'));
    expect(p.onSelectTab).toHaveBeenCalledWith('b');
  });

  test('tabs that lead nowhere stay in place and do nothing', async () => {
    const p = base();
    const view = await render(<ScreenHeader {...p} tabsDisabled />);
    await fireEvent.press(view.getByTestId('tab-b'));
    expect(p.onSelectTab).not.toHaveBeenCalled();
    expect(flat(view.getByTestId('tabs')).height).toBe(HEADER_TABS_H);
  });

  test('at rest the scope is plain type; narrowed, it wears the board’s colour', async () => {
    const rest = await render(<ScreenHeader {...base()} scope={{ label: 'All', onPress: () => {} }} />);
    expect(rest.getByText('• All')).toBeTruthy();
    const on = await render(
      <ScreenHeader {...base()} scope={{ label: 'Job search', narrowed: true, ink: '#123456', onPress: () => {} }} />,
    );
    expect(flat(on.getByText('Job search')).color).toBe('#123456');
  });

  test('the row scrolls only when the tabs do not fit', async () => {
    const view = await render(<ScreenHeader {...base()} />);
    const lay = (id, x, width) => fireEvent(view.getByTestId(id), 'layout', { nativeEvent: { layout: { x, y: 0, width, height: 50 } } });
    await lay('tabs', 0, 390);
    await lay('tab-a', 16, 70);
    await lay('tab-b', 116, 60);
    expect(view.getByTestId('tabs').props.scrollEnabled).toBe(false);
    await lay('tab-b', 116, 300);
    expect(view.getByTestId('tabs').props.scrollEnabled).toBe(true);
  });
});
