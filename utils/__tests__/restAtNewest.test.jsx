import React from 'react';
import { render, act } from '@testing-library/react-native';
import { LIST_SETTLES_MS, SHORT_CHAT, useRestAtNewest } from '../restAtNewest';

const list = { current: { scrollToEnd: jest.fn() } };
const Chat = ({ count, chat = 'a' }) => { useRestAtNewest(list, count, chat); return null; };
const settle = () => act(async () => { jest.advanceTimersByTime(LIST_SETTLES_MS + 1); });

beforeEach(() => { jest.useFakeTimers(); list.current = { scrollToEnd: jest.fn() }; });
afterEach(() => jest.useRealTimers());

test('a chat of one message is taken to its end, and again once the list has settled', async () => {
  await render(<Chat count={1} />);
  expect(list.current.scrollToEnd).toHaveBeenCalledTimes(1);
  await settle();
  expect(list.current.scrollToEnd).toHaveBeenCalledTimes(2);
  expect(list.current.scrollToEnd).toHaveBeenLastCalledWith({ animated: false });
});

test('messages that land after the page opened count as the opening', async () => {
  const page = await render(<Chat count={0} />);
  await settle();
  expect(list.current.scrollToEnd).not.toHaveBeenCalled();
  await page.rerender(<Chat count={2} />);
  await settle();
  expect(list.current.scrollToEnd).toHaveBeenCalledTimes(2);
});

test('a long chat is left to the list, and so is every later message', async () => {
  const page = await render(<Chat count={SHORT_CHAT + 1} />);
  await settle();
  expect(list.current.scrollToEnd).not.toHaveBeenCalled();
  await page.rerender(<Chat count={1} chat="b" />);
  await settle();
  await page.rerender(<Chat count={2} chat="b" />);
  await settle();
  expect(list.current.scrollToEnd).toHaveBeenCalledTimes(2);
});

test('a list that went away is no error', async () => {
  list.current = null;
  await render(<Chat count={1} />);
  await settle();
});
