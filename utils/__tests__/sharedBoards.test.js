import { boardKey, fetchSharedBoards, itemsPath, leavePath, peopleLine, skippedLine } from '../sharedBoards';

const pondRow = {
  kind: 'project', board: 'House', ownerUserId: 'u_bea', mine: false, shareId: 's1',
  owner: { userId: 'u_bea', name: 'Bea', avatarUrl: null }, people: [], counts: { media: 2, note: 1, canvas: 0 }, covers: [],
};

describe('reading the boards', () => {
  test('both kinds, in the shape the strip draws', async () => {
    const api = { get: jest.fn(async () => ({ boards: [pondRow] })) };
    const [row] = await fetchSharedBoards(api);
    expect(row).toMatchObject({ kind: 'project', album: 'House', ownerName: 'Bea', shareId: 's1', count: 3 });
    expect(api.get).toHaveBeenCalledTimes(1);
  });

  test('a pond that has not learned it is asked the older way, and its rows can only be looked at', async () => {
    const api = {
      get: jest.fn(async (path) => {
        if (path === '/shared-boards') throw new Error('API 404 on GET /shared-boards — Cannot GET');
        return { albums: [{ shareId: 's9', album: 'Trip' }] };
      }),
    };
    const [row] = await fetchSharedBoards(api);
    expect(row.kind).toBeUndefined();
    expect(itemsPath(row, 'media', 2, 200)).toBe('/shared-albums/s9/items?page=2&limit=200');
  });

  test('any other failure is a failure, not an empty strip', async () => {
    const api = { get: jest.fn(async () => { throw new Error('API 500 on GET /shared-boards'); }) };
    await expect(fetchSharedBoards(api)).rejects.toThrow('500');
  });
});

test('two boards of one name are told apart, mine included', () => {
  expect(boardKey({ kind: 'album', ownerUserId: 'a', album: 'Trip' }))
    .not.toBe(boardKey({ kind: 'album', ownerUserId: 'b', album: 'Trip' }));
});

test('each kind of board is left through the route that shared it', () => {
  expect(leavePath({ kind: 'project', shareId: 's1' })).toBe('/shares/s1');
  expect(leavePath({ kind: 'album', shareId: 's1' })).toBe('/album-access/s1');
  expect(leavePath({ shareId: 's1' })).toBe('/album-access/s1');
});

test('the words', () => {
  const p = (name, me) => ({ name, me });
  expect(peopleLine([p('Bea'), p('Mark', true)])).toBe('You and Bea');
  expect(peopleLine([p('Bea'), p('Cal'), p('Dan'), p('Mark', true)])).toBe('You, Bea and 2 others');
  expect(skippedLine([{ why: 'not-yours' }, { why: 'not-yours' }])).toBe('2 are not yours to add.');
  expect(skippedLine(undefined)).toBeNull();
});
