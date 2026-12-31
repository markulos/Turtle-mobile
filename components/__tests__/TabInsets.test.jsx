import fs from 'fs';
import React from 'react';
import { Text } from 'react-native';
import { render } from '@testing-library/react-native';
import { SafeAreaInsetsContext, useSafeAreaInsets } from 'react-native-safe-area-context';
import TabInsets from '../TabInsets';

let mockFront = true;
jest.mock('@react-navigation/native', () => ({ useIsFocused: () => mockFront }));

let renders = 0;
const Page = React.memo(() => { renders += 1; return <Text testID="top">{useSafeAreaInsets().top}</Text>; });
const page = <Page />;
const App = ({ top }) => (
  <SafeAreaInsetsContext.Provider value={{ top, bottom: 34, left: 0, right: 0 }}>
    <TabInsets>{page}</TabInsets>
  </SafeAreaInsetsContext.Provider>
);

/**
 * THE MUSIC BAR MOVES THE PAGE YOU ARE ON, NOT THE FOUR YOU ARE NOT.
 *
 * All five tabs stay mounted. Each frame of the slide laid out and drew all of
 * them, 18 to 27 ms of a 16.7 ms frame (rig, 2026-12-31).
 */
test('the page in front follows the bar', async () => {
  mockFront = true;
  const view = await render(<App top={47} />);
  await view.rerender(<App top={91} />);
  expect(view.getByTestId('top').props.children).toBe(91);
});

test('a page behind it stays as it was, and is right the moment it is opened', async () => {
  mockFront = false;
  const view = await render(<App top={47} />);
  expect(view.getByTestId('top').props.children).toBe(47);
  renders = 0;
  await view.rerender(<App top={91} />);
  expect(renders).toBe(0);
  expect(view.getByTestId('top').props.children).toBe(47);
  mockFront = true;
  await view.rerender(<App top={91} />);
  expect(view.getByTestId('top').props.children).toBe(91);
});

test('every tab is in one', () => {
  expect(fs.readFileSync('App.js', 'utf8')).toMatch(/screenLayout=\{tabInsets\}/);
});
