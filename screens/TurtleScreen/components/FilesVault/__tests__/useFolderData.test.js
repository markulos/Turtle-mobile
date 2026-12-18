import { act, renderHook, waitFor } from '@testing-library/react-native';

// babel-plugin-jest-hoist moves every jest.mock() call above this file's own
// const declarations, so a factory that closes over an outer variable must
// name it with a leading "mock" (the same house convention as
// screens/TasksScreen/hooks/__tests__/useTaskData.outbox.test.js's mockStore) —
// otherwise it's a real TDZ bug, not just a lint nit.
const mockStore = new Map();
jest.mock('@react-native-async-storage/async-storage', () => ({
  getItem: jest.fn((k) => Promise.resolve(mockStore.get(k) ?? null)),
  setItem: jest.fn((k, v) => { mockStore.set(k, v); return Promise.resolve(); }),
}));
const mockApi = { get: jest.fn(), post: jest.fn(), patch: jest.fn(), delete: jest.fn() };
jest.mock('../../../../../context/ServerContext', () => ({
  useServer: () => ({ api: mockApi }),
  getApiAuthToken: () => 'token-a',
}));
const mockSendOrQueue = jest.fn();
jest.mock('../../../../../services/offlineQueue', () => ({ sendOrQueue: (...a) => mockSendOrQueue(...a) }));

import useFolderData, { appendItems, applyRename, withoutFolder, withoutItems, withFolder, sortFolders } from '../useFolderData';

const hashOf = (token) => { let h = 0; for (let i = 0; i < token.length; i++) h = (h * 31 + token.charCodeAt(i)) | 0; return h >>> 0; };
const listing = () => ({
  folder: { id: 'fld_aaaaaaaaaaaa', name: 'Scans', parentId: null },
  path: [{ id: 'fld_aaaaaaaaaaaa', name: 'Scans' }],
  folders: [{ id: 'fld_bbbbbbbbbbbb', name: 'Taxes', itemCount: 2, folderCount: 0, covers: [] }],
  items: [{ id: 'doc-1', type: 'document', originalName: 'a.pdf', size: 5, uploadDate: 100 }],
  pagination: { total: 1, limit: 100, offset: 0, hasMore: false },
});

beforeEach(() => { mockStore.clear(); jest.clearAllMocks(); });

describe('useFolderData', () => {
  it('serves the cached listing first, then the network, and writes the cache back', async () => {
    const cached = { ...listing(), items: [] };
    mockStore.set(`turtle.filesCache.${hashOf('token-a')}.fld_aaaaaaaaaaaa.date.desc`, JSON.stringify({ listing: cached, savedAt: 1 }));
    // The network response is held open deliberately: renderHook()'s own mount
    // await (see below) drains every microtask that's already resolvable, so
    // an instantly-resolved mock here would race straight past the cached
    // paint and land on the network value before the first assertion ever runs.
    // Holding it open lets us observe the cache-then-network staging for real
    // instead of hoping the two resolutions land in separate ticks.
    let resolveGet;
    mockApi.get.mockImplementationOnce(() => new Promise((resolve) => { resolveGet = resolve; }));
    const { result } = await renderHook(() => useFolderData('fld_aaaaaaaaaaaa'));
    await waitFor(() => expect(result.current.data).not.toBeNull());
    expect(result.current.data.items.length).toBe(0); // the cache, instantly
    await act(async () => { resolveGet({ success: true, ...listing() }); });
    await waitFor(() => expect(result.current.data.items.length).toBe(1)); // then the network
    expect(mockApi.get).toHaveBeenCalledWith('/folders?parent=fld_aaaaaaaaaaaa&sort=date&order=desc&limit=100&offset=0');
    expect(mockStore.size).toBe(1);
  });

  it('createFolder shows the folder at once and swaps in the server row', async () => {
    mockApi.get.mockResolvedValue({ success: true, ...listing() });
    mockSendOrQueue.mockResolvedValueOnce({ queued: false, result: { success: true, folder: { id: 'fld_cccccccccccc', name: 'Receipts', parentId: 'fld_aaaaaaaaaaaa' } } });
    const { result } = await renderHook(() => useFolderData('fld_aaaaaaaaaaaa'));
    await waitFor(() => expect(result.current.data?.items?.length).toBe(1));
    let out;
    await act(async () => { out = await result.current.createFolder('Receipts'); });
    expect(out.queued).toBe(false);
    expect(result.current.data.folders.map((f) => f.name)).toEqual(['Receipts', 'Taxes']);
    expect(result.current.data.folders[0].id).toBe('fld_cccccccccccc');
    expect(mockSendOrQueue).toHaveBeenCalledWith(mockApi, expect.objectContaining({ method: 'post', path: '/folders', body: { parentId: 'fld_aaaaaaaaaaaa', name: 'Receipts' } }));
  });

  it('a permanent failure reverts and rejects; a queued write keeps the optimistic state', async () => {
    mockApi.get.mockResolvedValue({ success: true, ...listing() });
    const { result } = await renderHook(() => useFolderData('fld_aaaaaaaaaaaa'));
    await waitFor(() => expect(result.current.data?.items?.length).toBe(1));
    mockSendOrQueue.mockRejectedValueOnce(Object.assign(new Error('A folder named Taxes already exists here.'), { status: 409 }));
    await act(async () => {
      await expect(result.current.renameFolder('fld_bbbbbbbbbbbb', 'Taxes')).rejects.toThrow(/already exists/);
    });
    expect(result.current.data.folders[0].name).toBe('Taxes');
    mockSendOrQueue.mockResolvedValueOnce({ queued: true });
    await act(async () => { await result.current.moveItems(['doc-1'], 'fld_bbbbbbbbbbbb'); });
    expect(result.current.data.items).toEqual([]);
    expect(result.current.data.folders[0].itemCount).toBe(3);
  });

  it('reverts are safe and errors are kept', async () => {
    // moveItems: a permanent failure once a listing is loaded restores it exactly
    // (the guarded `(l) => snapshot || l` undo, fed by the dataRef mirror).
    mockApi.get.mockResolvedValue({ success: true, ...listing() });
    const { result } = await renderHook(() => useFolderData('fld_aaaaaaaaaaaa'));
    await waitFor(() => expect(result.current.data?.items?.length).toBe(1));
    mockSendOrQueue.mockRejectedValueOnce(new Error('Not reachable'));
    await act(async () => {
      await expect(result.current.moveItems(['doc-1'], 'fld_bbbbbbbbbbbb')).rejects.toThrow('Not reachable');
    });
    expect(result.current.data.items.length).toBe(1);
    expect(result.current.data.folders[0].itemCount).toBe(2);

    // moveItems: a permanent failure BEFORE any listing has ever loaded must not
    // throw a TypeError reading the ref mirror, and must leave data as it was (null).
    mockStore.clear();
    mockApi.get.mockImplementationOnce(() => new Promise(() => {})); // never resolves
    const { result: result2 } = await renderHook(() => useFolderData('fld_aaaaaaaaaaaa'));
    expect(result2.current.data).toBeNull();
    mockSendOrQueue.mockRejectedValueOnce(new Error('Still offline'));
    await act(async () => {
      await expect(result2.current.moveItems(['doc-1'], 'fld_bbbbbbbbbbbb')).rejects.toThrow('Still offline');
    });
    expect(result2.current.data).toBeNull();

    // removeItems: a permanent per-item failure keeps the real reason (not just a
    // count) and puts the row back; a queued write resolves { queued: true }
    // (not the old hard-coded { queued: false }).
    mockStore.clear();
    mockApi.get.mockResolvedValue({ success: true, ...listing() });
    const { result: result3 } = await renderHook(() => useFolderData('fld_aaaaaaaaaaaa'));
    await waitFor(() => expect(result3.current.data?.items?.length).toBe(1));
    mockSendOrQueue.mockRejectedValueOnce(new Error('Forbidden'));
    let caught;
    await act(async () => {
      try { await result3.current.removeItems(['doc-1']); } catch (e) { caught = e; }
    });
    expect(caught.message).toContain('1 item could not be deleted');
    expect(caught.message).toContain('Forbidden');
    expect(result3.current.data.items.map((i) => String(i.id))).toContain('doc-1');

    mockSendOrQueue.mockResolvedValueOnce({ queued: true });
    let out;
    await act(async () => { out = await result3.current.removeItems(['doc-1']); });
    expect(out).toEqual({ queued: true });
  });

  /**
   * ── THE REST OF THE FOLDER ────────────────────────────────────────────
   *
   * Mark, 2026-12-09: a folder of 543 showed its first 200 and there was no
   * way to the other 343. These pin the things that make a chunked listing
   * safe, each of which is a trap the web version hit first.
   */
  describe('loading the rest of a folder', () => {
    /** A chunk of `n` rows starting at `from`, out of `total`. */
    const chunk = (from, n, total) => ({
      success: true,
      folder: { id: 'fld_aaaaaaaaaaaa', name: 'Scans', parentId: null },
      path: [],
      folders: [],
      items: Array.from({ length: n }, (_, i) => ({ id: 'm-' + (from + i), type: 'image', originalName: (from + i) + '.jpg' })),
      pagination: { total, limit: 100, offset: from, hasMore: from + n < total },
    });

    const PATH = (offset) => '/folders?parent=fld_aaaaaaaaaaaa&sort=date&order=desc&limit=100&offset=' + offset;

    const openFolder = async (first) => {
      mockApi.get.mockResolvedValueOnce(first);
      const { result } = await renderHook(() => useFolderData('fld_aaaaaaaaaaaa'));
      await waitFor(() => expect(result.current.data?.items?.length).toBe(first.items.length));
      return result;
    };

    it('appends the next chunk from where the server left off', async () => {
      const result = await openFolder(chunk(0, 100, 250));
      expect(result.current.data.pagination.hasMore).toBe(true);

      mockApi.get.mockResolvedValueOnce(chunk(100, 100, 250));
      await act(async () => { result.current.loadMore(); });
      await waitFor(() => expect(result.current.data.items.length).toBe(200));
      expect(mockApi.get).toHaveBeenLastCalledWith(PATH(100));

      mockApi.get.mockResolvedValueOnce(chunk(200, 50, 250));
      await act(async () => { result.current.loadMore(); });
      await waitFor(() => expect(result.current.data.items.length).toBe(250));
      expect(result.current.data.pagination.hasMore).toBe(false);
      expect(result.current.data.items.map((i) => i.id)).toContain('m-249');
    });

    /**
     * THE OFFSET IS ROWS SERVED, NOT ROWS DRAWN. A row that arrives twice —
     * the ordering shifted under us between chunks — is deduped out of the
     * list but still took a place in the server's numbering. Counting the
     * drawn ones would ask for it again, and again, forever.
     */
    it('a row that arrives twice does not rewind the offset', async () => {
      const result = await openFolder(chunk(0, 100, 250));
      const overlapping = chunk(100, 100, 250);
      overlapping.items[0] = { id: 'm-99', type: 'image', originalName: 'dup.jpg' }; // already drawn
      mockApi.get.mockResolvedValueOnce(overlapping);
      await act(async () => { result.current.loadMore(); });
      await waitFor(() => expect(result.current.data.items.length).toBe(199)); // one deduped

      mockApi.get.mockResolvedValueOnce(chunk(200, 50, 250));
      await act(async () => { result.current.loadMore(); });
      await waitFor(() => expect(mockApi.get).toHaveBeenLastCalledWith(PATH(200)));
    });

    /** An empty chunk never moves the offset, so it is the one answer that
     *  could be asked for for ever. It ends the list whatever hasMore says. */
    it('an empty chunk ends the list even when the server still says hasMore', async () => {
      const result = await openFolder(chunk(0, 100, 250));
      mockApi.get.mockResolvedValueOnce({
        ...chunk(100, 0, 250),
        pagination: { total: 250, limit: 100, offset: 100, hasMore: true },
      });
      await act(async () => { result.current.loadMore(); });
      await waitFor(() => expect(result.current.data.pagination.hasMore).toBe(false));
    });

    /**
     * A failed chunk keeps the folder on screen and lands in `moreError`, not
     * `error` — and the page stops asking, which is what keeps an auto-loader
     * from firing a request per scroll frame at a server that is saying no.
     */
    it('a failed chunk keeps what is drawn and reports itself separately', async () => {
      const result = await openFolder(chunk(0, 100, 250));
      mockApi.get.mockRejectedValueOnce(new Error('Network down'));
      await act(async () => { result.current.loadMore(); });
      await waitFor(() => expect(result.current.moreError).toBe('Network down'));
      expect(result.current.error).toBeNull();
      expect(result.current.data.items.length).toBe(100);
      expect(result.current.loadingMore).toBe(false);
    });

    /** Deleting rows moves the server's numbering, so our place in it moves too. */
    it('after a delete the next chunk does not skip the rows that shifted up', async () => {
      const result = await openFolder(chunk(0, 100, 250));
      mockSendOrQueue.mockResolvedValue({ queued: false, result: { success: true } });
      await act(async () => { await result.current.removeItems(['m-0', 'm-1', 'm-2']); });
      mockApi.get.mockResolvedValueOnce(chunk(97, 100, 247));
      await act(async () => { result.current.loadMore(); });
      await waitFor(() => expect(mockApi.get).toHaveBeenLastCalledWith(PATH(97)));
    });

    /** A pull-to-refresh on a folder somebody has read deep into re-reads
     *  every chunk they had, rather than dropping them back to the first. */
    it('refresh re-reads as deep as the reader had got', async () => {
      const result = await openFolder(chunk(0, 100, 250));
      mockApi.get.mockResolvedValueOnce(chunk(100, 100, 250));
      await act(async () => { result.current.loadMore(); });
      await waitFor(() => expect(result.current.data.items.length).toBe(200));

      mockApi.get.mockClear();
      mockApi.get.mockResolvedValueOnce(chunk(0, 100, 250)).mockResolvedValueOnce(chunk(100, 100, 250));
      await act(async () => { await result.current.refresh(); });
      expect(mockApi.get).toHaveBeenCalledTimes(2);
      expect(result.current.data.items.length).toBe(200);
    });

    /** Only the first chunk goes to disk — see `cache` in the hook. */
    it('the cache holds one chunk however deep the reader goes', async () => {
      const result = await openFolder(chunk(0, 100, 250));
      mockApi.get.mockResolvedValueOnce(chunk(100, 100, 250));
      await act(async () => { result.current.loadMore(); });
      await waitFor(() => expect(result.current.data.items.length).toBe(200));
      const saved = JSON.parse(Array.from(mockStore.values()).pop());
      expect(saved.listing.items.length).toBeLessThanOrEqual(100);
    });
  });

  it('appendItems keeps the copy already on screen', () => {
    const drawn = [{ id: 'a', n: 1 }, { id: 'b', n: 1 }];
    expect(appendItems(drawn, [])).toBe(drawn);                  // nothing to do, same array
    expect(appendItems(drawn, [{ id: 'b', n: 2 }])).toBe(drawn); // all duplicates
    expect(appendItems(drawn, [{ id: 'b', n: 2 }, { id: 'c', n: 1 }]).map((i) => i.id))
      .toEqual(['a', 'b', 'c']);
    expect(appendItems(drawn, [{ id: 'b', n: 2 }])[1].n).toBe(1); // the earlier copy won
  });

  it('pure list transforms', () => {
    const l = listing();
    expect(applyRename(l, 'fld_bbbbbbbbbbbb', 'Tax').folders[0].name).toBe('Tax');
    expect(withoutFolder(l, 'fld_bbbbbbbbbbbb').folders).toEqual([]);
    expect(withoutItems(l, ['doc-1']).items).toEqual([]);
    expect(withoutItems(l, ['doc-1']).pagination.total).toBe(0);
    expect(withFolder(l, { id: 'x', name: 'apple' }, 'name', 'asc').folders.map((f) => f.name))
      .toEqual(['apple', 'Taxes']);
  });

  /**
   * THE LIST IS NOT IN NAME ORDER, SO THE TRANSFORMS MAY NOT PUT IT THERE.
   *
   * Mark, 2026-12-18: "see if you can fix the silent reshuffle." Every local
   * folder transform re-sorted the whole list by NAME, and the request is
   * `/folders?…&sort=date&order=desc` — the default here and in FolderPage.
   * So making a folder, or renaming one, flipped everything on screen into
   * A–Z until the next refresh put it back. You see it and cannot explain
   * it, because nothing you did was about order.
   */
  describe('a local change leaves the order alone', () => {
    const dated = (folders) => ({
      folders, items: [], pagination: { total: 0, served: 0, hasMore: false },
    });
    const THREE = () => dated([
      { id: 'f1', name: 'Zebra', createdAt: '2026-11-03T00:00:00Z' },
      { id: 'f2', name: 'Apple', createdAt: '2026-10-14T00:00:00Z' },
      { id: 'f3', name: 'Mango', createdAt: '2026-09-28T00:00:00Z' },
    ]);

    it('a rename under the date sort does not move the row', () => {
      // 'Zebra' → 'Aardvark' is the worst case: first by date, last by name.
      expect(applyRename(THREE(), 'f1', 'Aardvark', 'date', 'desc').folders.map((f) => f.id))
        .toEqual(['f1', 'f2', 'f3']);
    });

    it('…and under the name sort it does', () => {
      expect(applyRename(THREE(), 'f1', 'Aardvark', 'name', 'asc').folders.map((f) => f.id))
        .toEqual(['f1', 'f2', 'f3']);
      expect(applyRename(THREE(), 'f2', 'Zucchini', 'name', 'asc').folders.map((f) => f.id))
        .toEqual(['f3', 'f1', 'f2']);
    });

    it('a folder just made lands at the TOP of a newest-first list', () => {
      const made = withFolder(THREE(), { id: 'new', name: 'Banking', createdAt: '2026-12-18T00:00:00Z' }, 'date', 'desc');
      expect(made.folders.map((f) => f.id)).toEqual(['new', 'f1', 'f2', 'f3']);
    });

    it('…which is why the optimistic row carries a date at all', () => {
      // Without one it parses to 0 and the folder you just made goes to the
      // very bottom of its own list.
      const undated = withFolder(THREE(), { id: 'new', name: 'Banking' }, 'date', 'desc');
      expect(undated.folders[undated.folders.length - 1].id).toBe('new');
    });

    it('an unknown sort key leaves folders in date order', () => {
      // The sheet offers Size and Type, which are facts about FILES. Folders
      // have neither, so they stay where they were rather than scattering.
      expect(sortFolders(THREE().folders, 'size', 'desc').map((f) => f.id))
        .toEqual(['f1', 'f2', 'f3']);
    });
  });
});
