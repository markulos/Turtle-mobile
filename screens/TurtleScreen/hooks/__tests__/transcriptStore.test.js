import React from 'react';
import { Text } from 'react-native';
import { act, render } from '@testing-library/react-native';
import { createTranscriptStore, useTranscript } from '../transcriptStore';

describe('createTranscriptStore', () => {
  test('takes a value or an updater, like a state setter', () => {
    const store = createTranscriptStore();
    store.set([{ id: 1 }]);
    store.set((prev) => [...prev, { id: 2 }]);
    expect(store.get().map((l) => l.id)).toEqual([1, 2]);
  });

  test('tells subscribers once per change, and not at all for the same array', () => {
    const store = createTranscriptStore();
    const heard = jest.fn();
    store.subscribe(heard);
    store.set([{ id: 1 }]);
    expect(heard).toHaveBeenCalledTimes(1);
    store.set((prev) => prev);
    expect(heard).toHaveBeenCalledTimes(1);
  });

  test('an unsubscribed listener hears nothing more', () => {
    const store = createTranscriptStore();
    const heard = jest.fn();
    const off = store.subscribe(heard);
    off();
    store.set([{ id: 1 }]);
    expect(heard).not.toHaveBeenCalled();
  });
});

describe('useTranscript', () => {
  test('a line arriving renders the reader and NOT the component that holds the store', async () => {
    const store = createTranscriptStore();
    let holderRenders = 0;
    function Reader() {
      const lines = useTranscript(store);
      return <Text testID="count">{lines.length}</Text>;
    }
    function Holder() {
      holderRenders += 1;
      return <Reader />;
    }
    const view = await render(<Holder />);
    const before = holderRenders;
    await act(async () => { store.set([{ id: 1 }, { id: 2 }]); });
    expect(view.getByTestId('count').props.children).toBe(2);
    expect(holderRenders).toBe(before);
  });

  test('no store reads as no lines', async () => {
    function Reader() {
      const lines = useTranscript(undefined);
      return <Text testID="count">{lines.length}</Text>;
    }
    const view = await render(<Reader />);
    expect(view.getByTestId('count').props.children).toBe(0);
  });
});
