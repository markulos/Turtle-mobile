import React from 'react';
import fs from 'fs';
import { act, fireEvent, render } from '@testing-library/react-native';
import ChatJumpKey from '../ChatJumpKey';
import { createLiveValue } from '../../../../utils/liveValue';
import { chatRowShape } from '../../../../utils/chatRowShape';

jest.mock('react-native-vector-icons/MaterialCommunityIcons', () => 'Icon');

const theme = { colors: { surfaceElevated: '#111', border: '#222', textPrimary: '#fff' } };

test('it shows when it is wanted, and only it renders', async () => {
  const wanted = createLiveValue(false);
  const onPress = jest.fn();
  let host = 0;
  const Host = () => { host += 1; return <ChatJumpKey wanted={wanted} bottom={84} theme={theme} onPress={onPress} />; };
  const view = await render(<Host />);
  // Faded out it can neither be touched nor read out.
  expect(view.queryByLabelText('Go to the newest message')).toBeNull();

  await act(async () => { wanted.set(true); });
  await fireEvent.press(view.getByLabelText('Go to the newest message'));
  expect(onPress).toHaveBeenCalledTimes(1);
  expect(host).toBe(1);
});

test('the chat screen does not hold it as state', () => {
  const src = fs.readFileSync('screens/TurtleScreen/index.jsx', 'utf8');
  expect(src).toContain('<ChatJumpKey');
  expect(src).toContain('getItemType={chatRowShape}');
  expect(src).not.toMatch(/setShowChatJump|useLiveValue\(/);
});

test('rows are shared only between messages of one shape', () => {
  expect(chatRowShape({ sender: 'user', text: 'hi' })).toBe('mine');
  expect(chatRowShape({ sender: 'assistant', text: 'hi' })).toBe('reply');
  expect(chatRowShape({ sender: 'error', text: 'no' })).toBe('reply');
  expect(chatRowShape({ type: 'stats', stats: {} })).toBe('stats');
  // A proposal that lost its body is drawn as a plain reply, so it is one.
  expect(chatRowShape({ type: 'apiProposal' })).toBe('reply');
  expect(chatRowShape(undefined)).toBe('reply');
});
