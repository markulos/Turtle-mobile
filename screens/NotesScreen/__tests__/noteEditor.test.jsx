/**
 * THE NOTE EDITOR UNDER A HAND: what scrolling, pressing and leaving do.
 *
 * Reported 2026-12-31: scrolling a note did not lower the keyboard, pressing a
 * line threw the page to the end of the note, and leaving by the back key or
 * by the swipe from the edge lost everything that had been written.
 */
import React from 'react';
import { Keyboard } from 'react-native';
import { act, fireEvent, render } from '@testing-library/react-native';

jest.mock('@react-native-async-storage/async-storage', () => require('@react-native-async-storage/async-storage/jest/async-storage-mock'));
jest.mock('../../../context/ServerContext', () => ({
  useServer: () => ({ api: {}, getBaseUrl: () => 'http://pond', isConnected: true }),
  getApiAuthToken: () => 't',
}));
jest.mock('react-native-safe-area-context', () => ({
  ...jest.requireActual('react-native-safe-area-context'),
  useSafeAreaInsets: () => ({ top: 47, bottom: 34, left: 0, right: 0 }),
}));
jest.mock('expo-video', () => ({ VideoView: () => null }));
jest.mock('../../../utils/useAppVideoPlayer', () => ({ useAppVideoPlayer: () => ({}) }));
jest.mock('../../../utils/usePondPeople', () => ({ useMyUserId: () => 'me' }));
jest.mock('../../TasksScreen/components/PeoplePicker', () => () => null);
jest.mock('../NoteAttachments', () => () => null);
jest.mock('../../../components/AttachmentViewer', () => () => null);
jest.mock('../NotesFilterPanel', () => () => null);

const { LIGHT_THEME_COLORS } = require('../../../context/ThemeContext');
const { ComposerModal } = require('../index');

const theme = { mode: 'light', colors: LIGHT_THEME_COLORS };
const note = { id: 'n1', type: 'note', content: 'Pond plan', description: 'Line 1\nLine 2', tags: ['home'] };

let listeners;
let scrollTo;
const keyboard = async (up) => act(async () => {
  (listeners[up ? 'keyboardWillShow' : 'keyboardWillHide'] || []).forEach((fn) => fn({ endCoordinates: { height: 291 }, duration: 250 }));
  jest.advanceTimersByTime(80);
});

beforeEach(() => {
  jest.useFakeTimers();
  listeners = {};
  jest.spyOn(Keyboard, 'addListener').mockImplementation((name, fn) => {
    (listeners[name] = listeners[name] || []).push(fn);
    return { remove: () => { listeners[name] = listeners[name].filter((x) => x !== fn); } };
  });
  jest.spyOn(Keyboard, 'dismiss').mockImplementation(() => {});
});
afterEach(() => { jest.restoreAllMocks(); jest.useRealTimers(); });

async function open(props = {}) {
  const onClose = jest.fn();
  const view = await render(
    <ComposerModal visible initialMode="note" allTags={[]} onClose={onClose} onPersistMedia={jest.fn()} theme={theme} isDark={false} {...props} />,
  );
  await act(async () => { jest.advanceTimersByTime(600); });
  return { view, onClose };
}

const scroller = (view) => view.getByTestId('note-page');

describe('leaving a note', () => {
  test('nothing written, nothing saved', async () => {
    const { view, onClose } = await open();
    await fireEvent.press(view.getByLabelText('Back to notes'));
    expect(onClose).toHaveBeenCalledWith(null);
  });

  test('a note only read is not written again', async () => {
    const { view, onClose } = await open({ initialNote: note });
    await fireEvent.press(view.getByLabelText('Back to notes'));
    expect(onClose).toHaveBeenCalledWith(null);
  });

  test('the back key keeps what was written, and so does Done', async () => {
    for (const door of ['Back to notes', 'Save note']) {
      const { view, onClose } = await open({ initialNote: note });
      await fireEvent.changeText(view.getByPlaceholderText('Start writing…'), 'Line 1\nLine 2\nLine 3');
      await fireEvent.press(view.getByLabelText(door));
      expect(onClose).toHaveBeenCalledTimes(1);
      expect(onClose.mock.calls[0][0]).toMatchObject({
        content: 'Pond plan', description: 'Line 1\nLine 2\nLine 3', type: 'note', tags: ['home'],
      });
      await view.unmount();
    }
  });

  test('a note with no title takes its first line, so Done is not dead', async () => {
    const { view, onClose } = await open();
    await fireEvent.changeText(view.getByPlaceholderText('Start writing…'), 'Buy fish food\nthe small bag');
    await fireEvent.press(view.getByLabelText('Save note'));
    expect(onClose.mock.calls[0][0]).toMatchObject({ content: 'Buy fish food', description: 'the small bag' });
  });

  test('a page that could not be saved comes back with what was typed', async () => {
    const { view } = await open({ initialNote: note, draft: { ...note, description: 'mine' } });
    expect(view.getByPlaceholderText('Start writing…').props.value).toBe('mine');
  });
});

describe('scrolling and the keyboard', () => {
  test('a drag lowers the keyboard', async () => {
    const { view } = await open({ initialNote: note });
    expect(scroller(view).props.keyboardDismissMode).toBe('on-drag');
  });

  test('the room under the text goes with the keyboard only when it is out of sight', async () => {
    const { view } = await open({ initialNote: note });
    const paper = () => require('react-native').StyleSheet.flatten(view.getByTestId('note-paper', { includeHiddenElements: true }).props.style).minHeight;
    const page = scroller(view);
    await fireEvent(page, 'layout', { nativeEvent: { layout: { height: 748 } } });
    const rest = paper();
    await keyboard(true);
    const raised = paper();
    expect(raised).toBeGreaterThan(rest);

    // At the end of a long note: it stays, or the page would drop by itself.
    await act(async () => { page.props.onContentSizeChange(390, 2000); });
    await act(async () => { page.props.onScroll({ nativeEvent: { contentOffset: { y: 1252 } } }); });
    await keyboard(false);
    expect(paper()).toBe(raised);
    // Scrolled back up: it goes, and nobody sees it.
    await act(async () => { page.props.onMomentumScrollEnd({ nativeEvent: { contentOffset: { y: 400 } } }); });
    expect(paper()).toBe(rest);
  });
});
