/**
 * useMessageMedia — the lookup that decides which attachments get a play disc.
 *
 * The rule under test is the one that was broken: an id is marked asked before
 * its answer arrives, so NOTHING may throw that answer away. The thread is a
 * fresh array on every refetch, and a refetch lands inside the round trip all
 * the time — it is what the bell ping does when a message arrives, and what
 * `send` awaits — so a lookup cancelled by a re-render asked once, lost the
 * answer, and left a video drawing as a photo for as long as the thread stayed
 * open. That is the "sometimes" in "videos sometimes show up as photos".
 */
import React from 'react';
import { Text } from 'react-native';
import { act, render } from '@testing-library/react-native';

const mockApi = { get: jest.fn() };
jest.mock('../../../../context/ServerContext', () => ({
  useServer: () => ({ api: mockApi }),
}));

import useMessageMedia, { unaskedIds } from '../useMessageMedia';

/** A message carrying one attachment, in the wire shape the server sends. */
const msg = (id, mediaId) => ({ id, content: '', attachments: [{ type: 'media', mediaId }] });

/** The thread as the page builds it: a NEW array every time, like mergeThread. */
const thread = (...ids) => ids.map((id, i) => msg(`m${i}`, id));

/** A promise we resolve by hand, so a re-render can be driven mid-flight. */
function deferred() {
  let settle;
  let fail;
  const promise = new Promise((resolve, reject) => { settle = resolve; fail = reject; });
  return { promise, settle, fail };
}

/** The hook's answer, as a sorted string — the hook returns a Set. */
function Probe({ messages }) {
  const videos = useMessageMedia(messages);
  return <Text testID="videos">{[...videos].sort().join(',')}</Text>;
}

/** The hook's answer, read off the view rather than the module-level `screen`:
 *  this file unmounts and re-renders, and only the view is certainly current. */
const shown = (view) => view.getByTestId('videos').props.children;
const flush = () => act(async () => { await Promise.resolve(); });

beforeEach(() => {
  mockApi.get.mockReset();
});

describe('unaskedIds', () => {
  it('asks about each id once, across messages and within one', () => {
    const messages = [msg('m1', '41'), msg('m2', '41'), msg('m3', '42')];
    expect(unaskedIds(messages, new Set())).toEqual(['41', '42']);
  });

  it('leaves out what has already been asked about', () => {
    expect(unaskedIds(thread('41', '42'), new Set(['41']))).toEqual(['42']);
  });

  it('is empty for a thread with no attachments', () => {
    expect(unaskedIds([{ id: 'm1', content: 'hello' }], new Set())).toEqual([]);
  });
});

describe('useMessageMedia', () => {
  it('reports the videos in the thread', async () => {
    mockApi.get.mockResolvedValue({ items: [{ id: '41', type: 'video' }, { id: '42', type: 'image' }] });

    const view = await render(<Probe messages={thread('41', '42')} />);
    await flush();

    expect(shown(view)).toBe('41');
  });

  it('asks nothing when the thread carries no attachments', async () => {
    await render(<Probe messages={[{ id: 'm1', content: 'hello' }]} />);
    await flush();

    expect(mockApi.get).not.toHaveBeenCalled();
  });

  // THE REGRESSION. A refetch rebuilds the thread while the lookup is in
  // flight; the answer must still land. Before the fix the re-render cancelled
  // it, the id was already marked asked, and no request was ever made again.
  it('keeps the answer when the thread is rebuilt mid-flight', async () => {
    const pending = deferred();
    mockApi.get.mockReturnValue(pending.promise);

    const view = await render(<Probe messages={thread('41')} />);
    expect(mockApi.get).toHaveBeenCalledTimes(1);

    // What a bell ping does: same messages, brand-new array.
    await act(async () => { view.rerender(<Probe messages={thread('41')} />); });

    await act(async () => { pending.settle({ items: [{ id: '41', type: 'video' }] }); });

    expect(shown(view)).toBe('41');
    // And it is still one request — the re-render must not have fired a second.
    expect(mockApi.get).toHaveBeenCalledTimes(1);
  });

  it('asks once for an id however often the thread is rebuilt', async () => {
    mockApi.get.mockResolvedValue({ items: [{ id: '41', type: 'video' }] });

    const view = await render(<Probe messages={thread('41')} />);
    await flush();
    for (let i = 0; i < 3; i += 1) {
      await act(async () => { view.rerender(<Probe messages={thread('41')} />); });
    }

    expect(mockApi.get).toHaveBeenCalledTimes(1);
    expect(shown(view)).toBe('41');
  });

  it('asks about an id that arrives in a later refetch', async () => {
    mockApi.get.mockImplementation((url) => Promise.resolve(
      url.includes('42')
        ? { items: [{ id: '42', type: 'video' }] }
        : { items: [{ id: '41', type: 'image' }] },
    ));

    const view = await render(<Probe messages={thread('41')} />);
    await flush();
    expect(shown(view)).toBe('');

    await act(async () => { view.rerender(<Probe messages={thread('41', '42')} />); });
    await flush();

    expect(shown(view)).toBe('42');
    expect(mockApi.get).toHaveBeenCalledTimes(2);
    // Only the new id was asked about the second time.
    expect(mockApi.get.mock.calls[1][0]).toContain('42');
    expect(mockApi.get.mock.calls[1][0]).not.toContain('41');
  });

  // A failed request must not cost the id its only chance. It stays a photo
  // until the next refetch, and then it is asked about again.
  it('retries an id whose request failed', async () => {
    mockApi.get.mockRejectedValueOnce(new Error('offline'));
    mockApi.get.mockResolvedValue({ items: [{ id: '41', type: 'video' }] });

    const view = await render(<Probe messages={thread('41')} />);
    await flush();
    expect(shown(view)).toBe('');

    await act(async () => { view.rerender(<Probe messages={thread('41')} />); });
    await flush();

    expect(shown(view)).toBe('41');
    expect(mockApi.get).toHaveBeenCalledTimes(2);
  });

  it('stops when the page goes away', async () => {
    const pending = deferred();
    mockApi.get.mockReturnValue(pending.promise);

    const view = await render(<Probe messages={thread('41')} />);
    // Inside act, and awaited: an unmount let go of outside one renders NOTHING
    // for the rest of the file, and the suite then passes by mounting nothing.
    await act(async () => { view.unmount(); });

    // Answering a thread nobody is looking at must not set state on it.
    await act(async () => { pending.settle({ items: [{ id: '41', type: 'video' }] }); });
  });

  it('trusts the server type over the mime for a video', async () => {
    mockApi.get.mockResolvedValue({
      items: [
        { id: '41', type: null, mimeType: 'video/quicktime' },
        { id: '42', type: 'image', mimeType: 'video/mp4' },
      ],
    });

    const view = await render(<Probe messages={thread('41', '42')} />);
    await flush();

    expect(shown(view)).toBe('41');
  });

  it('treats an id the server omits as a picture rather than throwing', async () => {
    mockApi.get.mockResolvedValue({ items: [] });

    const view = await render(<Probe messages={thread('41')} />);
    await flush();

    expect(shown(view)).toBe('');
  });
});
