const mockStore = new Map();
jest.mock('@react-native-async-storage/async-storage', () => ({
  getItem: jest.fn((k) => Promise.resolve(mockStore.has(k) ? mockStore.get(k) : null)),
  setItem: jest.fn((k, v) => { mockStore.set(k, v); return Promise.resolve(); }),
  removeItem: jest.fn((k) => { mockStore.delete(k); return Promise.resolve(); }),
}));

const mockAssets = { list: [], calls: [] };
const mockPerm = { status: 'granted', accessPrivileges: 'all' };
const mockPermission = () => ({ status: mockPerm.status, accessPrivileges: mockPerm.accessPrivileges });
jest.mock('expo-media-library', () => ({
  SortBy: { creationTime: 'creationTime' },
  MediaType: { photo: 'photo', video: 'video' },
  getPermissionsAsync: jest.fn(() => Promise.resolve(mockPermission())),
  requestPermissionsAsync: jest.fn(() => Promise.resolve(mockPermission())),
  // The library as the scanner uses it: oldest first, `createdAfter`
  // exclusive, paged by a cursor.
  getAssetsAsync: jest.fn(({ createdAfter, first, after }) => {
    mockAssets.calls.push({ createdAfter, first, after });
    const all = mockAssets.list
      .filter((a) => a.creationTime > (createdAfter || 0))
      .sort((a, b) => a.creationTime - b.creationTime);
    const start = after ? Number(after) : 0;
    const page = all.slice(start, start + first);
    const end = start + page.length;
    return Promise.resolve({ assets: page, hasNextPage: end < all.length, endCursor: String(end) });
  }),
  addListener: jest.fn(() => ({ remove: jest.fn() })),
}));

import {
  AUTO_UPLOAD_KEY,
  BATCH_MAX,
  LOOKBACK_MS,
  __resetAutoUploadForTests,
  getAutoUploadSettings,
  markAutoUploadDone,
  runAutoUpload,
  scanNewAssets,
  setAutoUploadEnabled,
  subscribeAutoUpload,
} from '../cameraRollAutoUpload';

const asset = (id, t, mediaType = 'photo') => ({ id, uri: `ph://${id}`, filename: `${id}.heic`, mediaType, creationTime: t, width: 4000, height: 3000 });
const NOW = 1_000_000;
const stored = () => JSON.parse(mockStore.get(AUTO_UPLOAD_KEY));
/** What the uploader reports for a batch in which every item landed. */
const land = (assets) => markAutoUploadDone(assets.map((a) => ({ assetId: a.assetId, creationTime: a.creationTime })));

beforeEach(() => {
  mockStore.clear();
  mockAssets.list = [];
  mockAssets.calls = [];
  mockPerm.status = 'granted';
  mockPerm.accessPrivileges = 'all';
  __resetAutoUploadForTests();
  jest.spyOn(Date, 'now').mockReturnValue(NOW);
});
afterEach(() => jest.restoreAllMocks());

test('off by default: no scan, nothing queued', async () => {
  mockAssets.list = [asset('a', 1_500_000)];
  expect(await scanNewAssets()).toEqual([]);
  expect(await runAutoUpload({ enqueue: jest.fn() })).toBe(0);
});

test('turning on starts at now, so only NEW photos upload, oldest first', async () => {
  const r = await setAutoUploadEnabled(true);
  expect(r).toMatchObject({ enabled: true, granted: true, since: NOW });
  mockAssets.list = [asset('old', 900_000), asset('new1', 1_100_000), asset('new2', 1_200_000, 'video')];
  const enqueue = jest.fn(() => true);
  expect(await runAutoUpload({ enqueue })).toBe(2);
  const { assets, tags } = enqueue.mock.calls[0][0];
  expect(assets.map((a) => a.assetId)).toEqual(['new1', 'new2']);
  expect(assets[1].type).toBe('video');
  expect(tags).toEqual(['Phone Uploads']);
  expect(stored().lastCount).toBe(2);
});

/**
 * Mark, 2026-12-16: "the auto upload leaves some of the not yet uploaded
 * pictures behind". Handing a photo to the uploader used to be the end of
 * it. It is not: only the uploader saying it landed is.
 */
test('a photo handed over but never landed is sent again', async () => {
  await setAutoUploadEnabled(true);
  mockAssets.list = [asset('a', 1_100_000), asset('b', 1_200_000)];
  const enqueue = jest.fn(() => true);
  expect(await runAutoUpload({ enqueue })).toBe(2);
  // The batch ended with `a` uploaded and `b` failed.
  await markAutoUploadDone([{ assetId: 'a', creationTime: 1_100_000 }]);
  expect(await runAutoUpload({ enqueue })).toBe(1);
  expect(enqueue.mock.calls[1][0].assets.map((x) => x.assetId)).toEqual(['b']);
  // ...and once it lands, nothing is owing.
  await markAutoUploadDone([{ assetId: 'b', creationTime: 1_200_000 }]);
  expect(await runAutoUpload({ enqueue })).toBe(0);
  expect(enqueue).toHaveBeenCalledTimes(2);
});

test('a failed photo OLDER than ones that landed is still sent again', async () => {
  await setAutoUploadEnabled(true);
  mockAssets.list = [asset('a', 1_100_000), asset('b', 1_200_000), asset('c', 1_300_000)];
  const enqueue = jest.fn(() => true);
  await runAutoUpload({ enqueue });
  await markAutoUploadDone([{ assetId: 'b', creationTime: 1_200_000 }, { assetId: 'c', creationTime: 1_300_000 }]);
  expect(await runAutoUpload({ enqueue })).toBe(1);
  expect(enqueue.mock.calls[1][0].assets.map((x) => x.assetId)).toEqual(['a']);
});

/**
 * A scan used to take the NEWEST 200 and jump past the rest. Now the oldest
 * go first, a batch at a time, and nothing is skipped.
 */
test('more than one batch of new photos: all of them go, oldest first, none skipped', async () => {
  await setAutoUploadEnabled(true);
  const total = BATCH_MAX * 2 + 50;
  mockAssets.list = Array.from({ length: total }, (_, i) => asset(`p${i}`, NOW + 1 + i));
  const sent = [];
  const enqueue = jest.fn(({ assets }) => { sent.push(assets); return true; });

  expect(await runAutoUpload({ enqueue })).toBe(BATCH_MAX);
  expect(sent[0][0].assetId).toBe('p0');
  expect(stored().more).toBe(true);
  expect(await land(sent[0])).toBe(true);

  expect(await runAutoUpload({ enqueue })).toBe(BATCH_MAX);
  expect(sent[1][0].assetId).toBe(`p${BATCH_MAX}`);
  await land(sent[1]);

  expect(await runAutoUpload({ enqueue })).toBe(50);
  expect(stored().more).toBe(false);
  await land(sent[2]);

  expect(await runAutoUpload({ enqueue })).toBe(0);
  const ids = new Set(sent.flat().map((a) => a.assetId));
  expect(ids.size).toBe(total);
});

test('a busy uploader (enqueue false) records nothing, so the next trigger retries', async () => {
  await setAutoUploadEnabled(true);
  mockAssets.list = [asset('n', 1_100_000)];
  expect(await runAutoUpload({ enqueue: () => false })).toBe(0);
  expect(await runAutoUpload({ enqueue: () => true })).toBe(1);
});

test('with nothing owing the floor is the newest photo, and old ledger entries are dropped', async () => {
  await setAutoUploadEnabled(true);
  mockAssets.list = [asset('a', 1_100_000), asset('b', 1_200_000)];
  const enqueue = jest.fn(() => true);
  await runAutoUpload({ enqueue });
  await land(enqueue.mock.calls[0][0].assets);
  expect(await runAutoUpload({ enqueue })).toBe(0);
  const s = stored();
  expect(s.floor).toBe(1_200_000);
  expect(Object.keys(s.done)).toEqual(['b']);
  // The next scan starts at the floor: one page, from the newest photo on.
  mockAssets.calls = [];
  await runAutoUpload({ enqueue });
  expect(mockAssets.calls).toHaveLength(1);
  expect(mockAssets.calls[0].createdAfter).toBe(1_200_000 - 1);
});

test('a photo sent by hand is ticked off too', async () => {
  await setAutoUploadEnabled(true);
  mockAssets.list = [asset('hand', 1_100_000)];
  await markAutoUploadDone([{ assetId: 'hand', creationTime: 1_100_000 }]);
  expect(await runAutoUpload({ enqueue: jest.fn(() => true) })).toBe(0);
});

/**
 * An install that only ever had the watermark: it looks back two weeks
 * before it for what was left behind. The uploader's own duplicate check
 * ticks off what is already in the vault without sending a byte.
 */
test('an old watermark becomes a ledger that looks back for what was left behind', async () => {
  const watermark = LOOKBACK_MS + 5_000_000;
  mockStore.set(AUTO_UPLOAD_KEY, JSON.stringify({ enabled: true, watermark, lastScanAt: 1, lastCount: 3 }));
  const s = await getAutoUploadSettings();
  expect(s.since).toBe(watermark - LOOKBACK_MS);
  expect(s.watermark).toBeUndefined();
  mockAssets.list = [
    asset('ancient', watermark - LOOKBACK_MS - 10),
    asset('left-behind', watermark - 1000),
    asset('fresh', watermark + 1000),
  ];
  const enqueue = jest.fn(() => true);
  expect(await runAutoUpload({ enqueue })).toBe(2);
  expect(enqueue.mock.calls[0][0].assets.map((a) => a.assetId)).toEqual(['left-behind', 'fresh']);
});

test('turning it off and on again keeps the day it was first turned on', async () => {
  await setAutoUploadEnabled(true);
  await setAutoUploadEnabled(false);
  Date.now.mockReturnValue(NOW + 999);
  const r = await setAutoUploadEnabled(true);
  expect(r.since).toBe(NOW);
});

test('permission denied: the switch does not turn on', async () => {
  mockPerm.status = 'denied';
  const r = await setAutoUploadEnabled(true);
  expect(r.granted).toBe(false);
  expect((await getAutoUploadSettings()).enabled).toBe(false);
});

// Michelle, 2026-12-17: the system's "Select More Photos..." sheet at every
// launch. iOS shows it by itself on the first touch of the library in a
// launch when access is to selected photos only.
describe('limited access: the library is not touched unless the person asks', () => {
  const MediaLibrary = require('expo-media-library');
  const settle = async () => { for (let i = 0; i < 8; i += 1) await Promise.resolve(); };

  beforeEach(() => {
    MediaLibrary.addListener.mockClear();
    MediaLibrary.getAssetsAsync.mockClear();
  });

  test('a scan nobody asked for reads nothing', async () => {
    await setAutoUploadEnabled(true);
    mockPerm.accessPrivileges = 'limited';
    mockAssets.list = [asset('a', NOW + 10)];
    const enqueue = jest.fn(() => true);
    expect(await runAutoUpload({ enqueue })).toBe(0);
    expect(await scanNewAssets()).toEqual([]);
    expect(MediaLibrary.getAssetsAsync).not.toHaveBeenCalled();
    expect(enqueue).not.toHaveBeenCalled();
  });

  test('a scan started by hand still runs', async () => {
    await setAutoUploadEnabled(true);
    mockPerm.accessPrivileges = 'limited';
    mockAssets.list = [asset('a', NOW + 10)];
    const enqueue = jest.fn(() => true);
    expect(await runAutoUpload({ enqueue, byHand: true })).toBe(1);
  });

  test('turning the switch on says the access is limited', async () => {
    mockPerm.accessPrivileges = 'limited';
    const r = await setAutoUploadEnabled(true);
    expect(r.granted).toBe(true);
    expect(r.limited).toBe(true);
  });

  test('no library listener on limited access, or with the switch off', async () => {
    const off = subscribeAutoUpload({ enqueue: jest.fn() });
    await settle();
    expect(MediaLibrary.addListener).not.toHaveBeenCalled();
    off();

    await setAutoUploadEnabled(true);
    mockPerm.accessPrivileges = 'limited';
    const limited = subscribeAutoUpload({ enqueue: jest.fn() });
    await settle();
    expect(MediaLibrary.addListener).not.toHaveBeenCalled();
    limited();
  });

  test('the listener is there with the switch on and all photos', async () => {
    await setAutoUploadEnabled(true);
    const stop = subscribeAutoUpload({ enqueue: jest.fn() });
    await settle();
    expect(MediaLibrary.addListener).toHaveBeenCalledTimes(1);
    stop();
  });
});
