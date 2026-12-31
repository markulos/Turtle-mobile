import React from 'react';
import { ScrollView } from 'react-native';
import { render } from '@testing-library/react-native';
import ClaudeConsole from '../ClaudeConsole';

jest.mock('react-native-vector-icons/MaterialCommunityIcons', () => 'Icon');
jest.mock('../../../../context/ThemeContext', () => ({
  useTheme: () => ({ theme: { mode: 'light', colors: new Proxy({}, { get: () => '#123456' }) } }),
}));
jest.mock('../../../../utils/haptics', () => ({ tapHaptic: jest.fn() }));

/**
 * iOS keeps the first visible row from `minIndexForVisible` on in its place. If
 * there is no such row it goes on comparing with the last one it saw, and moves
 * the log by the same amount on every update, each of which is an update. The
 * log ran a million points away and took 90% of a core with it, behind every
 * other tab, until the app was closed (2026-12-31).
 */
const line = (id) => ({ id, kind: 'assistant', text: `line ${id}` });
const show = (props) => render(
  <ClaudeConsole active mode="session" expanded permissions={[]} questions={[]} {...props} />,
);
const logOf = (view) => view.UNSAFE_queryAllByType
  ? view.UNSAFE_queryAllByType(ScrollView).filter((s) => s.props.maintainVisibleContentPosition)
  : null;

test('a log with nothing in it is not a scroll view', async () => {
  const view = await show({ transcript: [] });
  expect(view.getByText('Starting Claude…')).toBeTruthy();
  expect(view.getByTestId('claude-log-empty')).toBeTruthy();
  const logs = logOf(view);
  if (logs) expect(logs).toHaveLength(0);
});

test('paused with nothing to show, it says so instead of "Starting"', async () => {
  const view = await show({ transcript: [], live: false });
  expect(view.queryByText('Starting Claude…')).toBeNull();
  expect(view.getByText('What Claude writes shows here when you go live.')).toBeTruthy();
});

test('one line is already the second row', async () => {
  const view = await show({ transcript: [line('a')] });
  expect(view.queryByTestId('claude-log-empty')).toBeNull();
  expect(view.getByTestId('claude-log-top', { includeHiddenElements: true })).toBeTruthy();
  expect(view.getByText('line a')).toBeTruthy();
});
