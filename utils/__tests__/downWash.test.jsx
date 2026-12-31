import fs from 'fs';
import React from 'react';
import { StyleSheet } from 'react-native';
import { render } from '@testing-library/react-native';
import DownWash, { STRIP } from '../../components/DownWash';
import MonthGridLines from '../../screens/TasksScreen/components/MonthGridLines';

jest.mock('expo-linear-gradient', () => {
  const { View } = require('react-native');
  const R = require('react');
  return { LinearGradient: (p) => R.createElement(View, { ...p, testID: p.testID || 'gradient' }) };
});

/**
 * WHAT CHANGES SIZE MUST BE CHEAP TO DRAW AT A NEW SIZE.
 *
 * The music bar moves every page down by 44 points. On the phone that was two
 * frames of 80 to 135 ms, in the middle of the slide (2026-12-31): gradients
 * painted again at full size on the processor, and a bordered bitmap for each of
 * 42 cells in 13 months of the calendar.
 */
test('a wash is painted as a strip and stretched over its box', async () => {
  const view = await render(<DownWash colors={['#fff', '#000']} locations={[0, 1]} style={{ height: 195 }} />);
  const s = StyleSheet.flatten(view.getByTestId('gradient').props.style);
  const { width } = require('react-native').Dimensions.get('window');
  expect(s.width).toBe(STRIP);
  expect(STRIP).toBeLessThanOrEqual(8);
  expect(s.transformOrigin).toBe('top left');
  expect(s.transform[0].scaleX * STRIP).toBeGreaterThanOrEqual(width);
  expect(s.height).toBe(195);
  expect(view.getByTestId('gradient').props.colors).toEqual(['#fff', '#000']);
});

// Everything here changes height when a bar comes, or is as tall as the screen.
test.each([
  'components/PlayerGlass.jsx',
  'components/ScreenHeader.jsx',
  'screens/TasksScreen/components/CalendarView.jsx',
  'screens/TurtleScreen/index.jsx',
])('%s has no gradient painted at full size', (file) => {
  const src = fs.readFileSync(file, 'utf8');
  expect(src).toMatch(/<DownWash/);
  expect(src).not.toMatch(/<LinearGradient/);
});

test('a month has eleven lines, between the cells and never round the outside', async () => {
  const view = await render(<MonthGridLines cellH={60} top={4} color="rgba(0,0,0,0.06)" />);
  const box = StyleSheet.flatten(view.getByTestId('month-lines').props.style);
  expect(box).toMatchObject({ position: 'absolute', top: 4, height: 360 });
  expect(view.getByTestId('month-lines').props.pointerEvents).toBe('none');
  const down = view.getAllByTestId('month-line-row').map((v) => StyleSheet.flatten(v.props.style).top);
  const across = view.getAllByTestId('month-line-col').map((v) => StyleSheet.flatten(v.props.style).left);
  expect(down).toEqual([60, 120, 180, 240, 300]);
  expect(across.map(parseFloat).map(Math.round)).toEqual([14, 29, 43, 57, 71, 86]);
});

test('the strip under the clock fades with the header it belongs to', () => {
  const src = fs.readFileSync('screens/TurtleScreen/components/MediaGallery.jsx', 'utf8');
  expect(src.match(/opacity: headerThere/g)).toHaveLength(2);
});

test('no cell of the calendar has a border of its own', () => {
  const src = fs.readFileSync('screens/TasksScreen/components/CalendarView.jsx', 'utf8');
  const page = src.slice(src.indexOf('const MonthPage'), src.indexOf('monthPageEqual)'));
  expect(page).toMatch(/<MonthGridLines/);
  expect(page).not.toMatch(/border(Top|Left)Width/);
});
