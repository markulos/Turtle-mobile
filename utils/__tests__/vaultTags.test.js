import { createTagWriter, loadedTagNames, patchPageTags, patchRowTags } from '../vaultTags';

const tagsOf = (row) => JSON.parse(row.tags || '[]');
const row = (id, ...tags) => ({ id, tags: JSON.stringify(tags) });

describe('loadedTagNames', () => {
  test('names each tag once, without the reserved ones', () => {
    expect(loadedTagNames([row('a', 'Trip', 'image'), row('b', 'Trip', 'Home', 'All')], tagsOf)).toEqual(['Trip', 'Home']);
  });

  test('the same names come back as the SAME array, whatever the photos did', () => {
    const first = loadedTagNames([row('a', 'Trip'), row('b', 'Home')], tagsOf);
    expect(loadedTagNames([row('c', 'Home'), row('d', 'Trip'), row('e')], tagsOf, first)).toBe(first);
    expect(loadedTagNames([row('a', 'Trip', 'New'), row('b', 'Home')], tagsOf, first)).not.toBe(first);
    expect(loadedTagNames([row('a', 'Trip')], tagsOf, first)).toEqual(['Trip']);
    expect(loadedTagNames([row('a', 'Trip', 'Else')], tagsOf, first)).toEqual(['Trip', 'Else']);
  });
});

describe('patching rows', () => {
  test('only the photo that changed is a new object', () => {
    const rows = [row('a'), null, row('b', 'Trip')];
    const next = patchRowTags(rows, { b: '["Home"]' });
    expect(next[2]).toEqual(row('b', 'Home'));
    expect(next[0]).toBe(rows[0]);
    expect(rows[2]).toEqual(row('b', 'Trip'));
  });

  test('nothing to do hands back the same array', () => {
    const rows = [row('a', 'Trip')];
    expect(patchRowTags(rows, { z: '[]' })).toBe(rows);
    expect(patchRowTags(rows, { a: '["Trip"]' })).toBe(rows);
    expect(patchRowTags(null, { a: '[]' })).toBeNull();
  });

  test('only the pages holding the photo are reported', () => {
    const pages = new Map([[3, [row('a')]], [9, [row('b')]]]);
    expect(patchPageTags(pages, { b: '["Trip"]' })).toEqual([[9, [row('b', 'Trip')]]]);
  });
});

describe('createTagWriter', () => {
  const settle = () => new Promise((resolve) => { setImmediate(resolve); });
  const harness = () => {
    const calls = [];
    const onRejected = jest.fn();
    const send = jest.fn((id, tags) => new Promise((resolve, reject) => { calls.push({ id, tags, resolve, reject }); }));
    return { calls, send, onRejected, writer: createTagWriter({ send, onRejected }) };
  };

  test('two taps on one photo are never on the wire together, and the last one is saved', async () => {
    const { calls, writer } = harness();
    writer.write('p', ['A'], []);
    writer.write('p', ['A', 'B'], ['A']);
    writer.write('p', ['A', 'B', 'C'], ['A', 'B']);
    expect(calls).toHaveLength(1);
    calls[0].resolve();
    await settle();
    expect(calls.map((c) => c.tags)).toEqual([['A'], ['A', 'B', 'C']]);
    calls[1].resolve();
    await settle();
    expect(calls).toHaveLength(2);
  });

  test('different photos do not wait for each other', () => {
    const { calls, writer } = harness();
    writer.write('p', ['A'], []);
    writer.write('q', ['A'], []);
    expect(calls.map((c) => c.id)).toEqual(['p', 'q']);
  });

  test('a refused save goes back to what the pond has', async () => {
    const { calls, writer, onRejected } = harness();
    writer.write('p', ['A'], ['Old'], 'tags');
    calls[0].reject(new Error('no'));
    await settle();
    expect(onRejected).toHaveBeenCalledWith('p', ['Old'], 'tags', expect.any(Error));
  });

  test('a refused save does not undo a newer tap', async () => {
    const { calls, writer, onRejected } = harness();
    writer.write('p', ['A'], ['Old']);
    writer.write('p', ['A', 'B'], ['A']);
    calls[0].reject(new Error('no'));
    await settle();
    expect(onRejected).not.toHaveBeenCalled();
    calls[1].resolve();
    await settle();
    expect(onRejected).not.toHaveBeenCalled();
  });

  test('when the newer one is refused too, it returns to the last SAVED tags, not the last shown', async () => {
    const { calls, writer, onRejected } = harness();
    writer.write('p', ['A'], ['Old']);
    writer.write('p', ['A', 'B'], ['A']);
    calls[0].resolve();
    await settle();
    calls[1].reject(new Error('no'));
    await settle();
    expect(onRejected.mock.calls[0][1]).toEqual(['A']);
  });
});
