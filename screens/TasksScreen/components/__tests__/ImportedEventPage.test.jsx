import React from 'react';
import { Linking } from 'react-native';
import { fireEvent, render, screen } from '@testing-library/react-native';

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 59, right: 0, bottom: 34, left: 0 }),
}));
jest.mock('react-native-vector-icons/MaterialCommunityIcons', () => 'Icon');
jest.mock('../../../../utils/haptics', () => ({ tapHaptic: jest.fn() }));
jest.mock('../../../TurtleScreen/components/EdgeSwipePage', () => {
  const { View } = require('react-native');
  return ({ visible, children }) => (visible ? <View>{children}</View> : null);
});

import ImportedEventPage, { openableUrl } from '../ImportedEventPage';
import { importedToItems } from '../../../../utils/importedEvents';

/**
 * An event from another calendar is a copy: this page reads it and offers
 * nothing that would change it.
 */
const theme = { colors: { background: '#000', textPrimary: '#fff', textSecondary: '#ccc', textTertiary: '#999', textMuted: '#777', accentInk: '#1F8A9B', border: '#222' } };
const insets = { top: 59, bottom: 34, left: 0, right: 0 };
const WORK = { id: 'cs_work', kind: 'device', name: 'Work', account: 'Exchange', color: '#1e88e5', deviceName: "Ana's iPhone" };
const item = (over = {}) => importedToItems([{
  id: 'ie_1', sourceId: 'cs_work', title: 'Budget review', location: 'Room 4', notes: 'Bring the numbers', url: 'https://meet.example.com/x',
  allDay: false, start: new Date(2026, 11, 14, 9, 5).getTime(), end: new Date(2026, 11, 14, 9, 35).getTime(), ...over,
}], [WORK])[0];
const mount = (props = {}) => render(<ImportedEventPage item={item()} visible onClose={jest.fn()} theme={theme} insets={insets} {...props} />);

afterEach(() => jest.restoreAllMocks());

test('says what, when, where and which calendar', async () => {
  await mount();
  expect(screen.getByTestId('imported-event-title').props.children).toBe('Budget review');
  expect(screen.getByText('Mon 14 Dec · 9:05 AM to 9:35 AM')).toBeTruthy();
  expect(screen.getByText('Room 4')).toBeTruthy();
  expect(screen.getByText('Bring the numbers')).toBeTruthy();
  expect(screen.getByText("From Work (Exchange), on Ana's iPhone.")).toBeTruthy();
  expect(screen.getByText('Turtle shows a copy. To change this event, change it in that calendar.')).toBeTruthy();
});

test('uses the 24-hour clock when that is the setting', async () => {
  await mount({ use24h: true });
  expect(screen.getByText('Mon 14 Dec · 09:05 to 09:35')).toBeTruthy();
});

test('offers nothing that changes the event: Back and the link are the only controls', async () => {
  await mount();
  const controls = [...screen.queryAllByRole('button'), ...screen.queryAllByRole('link')];
  expect(controls.map((n) => n.props.accessibilityLabel).sort()).toEqual(['Back', "Open the event's link"]);
  // …and no switch, checkbox or text field either.
  for (const role of ['switch', 'checkbox', 'togglebutton', 'search']) expect(screen.queryAllByRole(role)).toEqual([]);
});

test('opens a web link, and never anything that is not one', async () => {
  const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
  await mount();
  await fireEvent.press(screen.getByTestId('imported-event-link'));
  expect(open).toHaveBeenCalledWith('https://meet.example.com/x');
  expect([openableUrl('javascript:alert(1)'), openableUrl('tel:123'), openableUrl(''), openableUrl(null), openableUrl('HTTPS://x.example')]).toEqual(['', '', '', '', 'HTTPS://x.example']);
});

test('leaves out the lines an event does not have', async () => {
  await mount({ item: item({ location: '', notes: '', url: 'not a link' }) });
  expect(screen.queryByTestId('imported-event-link')).toBeNull();
  expect(screen.queryByText('Room 4')).toBeNull();
});

test('Back closes it, and closed it draws nothing', async () => {
  const onClose = jest.fn();
  const view = await mount({ onClose });
  await fireEvent.press(screen.getByTestId('imported-event-back'));
  expect(onClose).toHaveBeenCalledTimes(1);
  await view.rerender(<ImportedEventPage item={null} visible={false} onClose={onClose} theme={theme} insets={insets} />);
  expect(screen.queryByTestId('imported-event-title')).toBeNull();
});
