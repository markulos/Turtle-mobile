const mockStore = new Map();
jest.mock('@react-native-async-storage/async-storage', () => ({
  getItem: jest.fn((k) => Promise.resolve(mockStore.has(k) ? mockStore.get(k) : null)),
  setItem: jest.fn((k, v) => { mockStore.set(k, v); return Promise.resolve(); }),
}));

import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  FIRST_PAINT_ITEMS, FIRST_PAINT_MAX_AGE_MS,
  firstPaintKey, packFirstPaint, unpackFirstPaint, readFirstPaint, writeFirstPaint,
} from '../vaultFirstPaint';

/**
 * Mark, 2026-12-26: "why loading isn't as quick as it could be". The vault
 * opens from what it showed last time and the pond's answer replaces it. These
 * are over the one thing that must never go wrong with that: showing something
 * that is not this person's library, under these filters.
 */
const SIG = 'original|desc|all||||';
const rows = (n) => Array.from({ length: n }, (_, i) => ({ id: `m${i}`, type: 'image', thumbnailUrl: `/t/m${i}.webp` }));
const timeline = { months: [{ monthKey: '2026-12', count: 12, start: 0, label: 'December 2026', year: '2026' }], total: 36261 };

beforeEach(() => { mockStore.clear(); jest.clearAllMocks(); });

describe('whose it is', () => {
  test('the key names the pond, the account and the kind', () => {
    const a = firstPaintKey({ origin: 'https://pond.example', identity: 'sub:1', kind: 'visual' });
    expect(a).toBe('vault:first-paint:https://pond.example|sub:1|visual');
    expect(firstPaintKey({ origin: 'https://pond.example', identity: 'sub:2', kind: 'visual' })).not.toBe(a);
    expect(firstPaintKey({ origin: 'https://other.example', identity: 'sub:1', kind: 'visual' })).not.toBe(a);
    expect(firstPaintKey({ origin: 'https://pond.example', identity: 'sub:1', kind: null })).not.toBe(a);
  });

  test('no account or no pond: no key, and nothing is read or written', async () => {
    expect(firstPaintKey({ origin: 'https://pond.example', identity: null })).toBe(null);
    expect(firstPaintKey({ origin: '', identity: 'sub:1' })).toBe(null);
    expect(await readFirstPaint(null, { signature: SIG })).toBe(null);
    await writeFirstPaint(null, packFirstPaint({ signature: SIG, items: rows(3), timeline }));
    expect(AsyncStorage.getItem).not.toHaveBeenCalled();
    expect(AsyncStorage.setItem).not.toHaveBeenCalled();
  });
});

describe('what is kept', () => {
  test('one page and the timeline, and only when there is a whole one', () => {
    const entry = packFirstPaint({ signature: SIG, items: rows(200), timeline, now: 5000 });
    expect(entry.items).toHaveLength(FIRST_PAINT_ITEMS);
    expect(entry.timeline.total).toBe(36261);
    expect(entry.savedAt).toBe(5000);
    expect(packFirstPaint({ signature: SIG, items: [], timeline })).toBe(null);
    expect(packFirstPaint({ signature: SIG, items: rows(3), timeline: { months: [], total: 0 } })).toBe(null);
    expect(packFirstPaint({ signature: SIG, items: rows(3), timeline: null })).toBe(null);
    expect(packFirstPaint({ signature: undefined, items: rows(3), timeline })).toBe(null);
  });
});

describe('what may be shown', () => {
  const stored = (over = {}, now = 1000) => JSON.stringify({ ...packFirstPaint({ signature: SIG, items: rows(60), timeline, now }), ...over });

  test('the same filters, recent, whole: it comes back as it went in', () => {
    const hit = unpackFirstPaint(stored(), { signature: SIG, now: 2000 });
    expect(hit.items).toHaveLength(60);
    expect(hit.items[0]).toEqual({ id: 'm0', type: 'image', thumbnailUrl: '/t/m0.webp' });
    expect(hit.timeline).toEqual(timeline);
  });

  test('DIFFERENT FILTERS: a page sorted one way is not the first page sorted another', () => {
    expect(unpackFirstPaint(stored(), { signature: 'upload|desc|all||||', now: 2000 })).toBe(null);
  });

  test('too old, another version, or not JSON at all', () => {
    expect(unpackFirstPaint(stored(), { signature: SIG, now: 1000 + FIRST_PAINT_MAX_AGE_MS })).toBe(null);
    expect(unpackFirstPaint(stored({ v: 99 }), { signature: SIG, now: 2000 })).toBe(null);
    expect(unpackFirstPaint('{not json', { signature: SIG, now: 2000 })).toBe(null);
    expect(unpackFirstPaint(null, { signature: SIG, now: 2000 })).toBe(null);
  });

  test('a row that cannot be keyed, or an empty slot, spoils the lot', () => {
    expect(unpackFirstPaint(stored({ items: [{ type: 'image' }] }), { signature: SIG, now: 2000 })).toBe(null);
    expect(unpackFirstPaint(stored({ items: [{ id: 'vskel-0', isSkeleton: true }] }), { signature: SIG, now: 2000 })).toBe(null);
    expect(unpackFirstPaint(stored({ items: [] }), { signature: SIG, now: 2000 })).toBe(null);
  });

  test('a timeline shorter than the page in hand is not a timeline', () => {
    expect(unpackFirstPaint(stored({ timeline: { months: timeline.months, total: 10 } }), { signature: SIG, now: 2000 })).toBe(null);
    expect(unpackFirstPaint(stored({ timeline: { months: 'x', total: 100 } }), { signature: SIG, now: 2000 })).toBe(null);
  });
});

describe('through storage', () => {
  test('written under one account, it is not there for another', async () => {
    const mine = firstPaintKey({ origin: 'https://pond.example', identity: 'sub:1', kind: 'visual' });
    const theirs = firstPaintKey({ origin: 'https://pond.example', identity: 'sub:2', kind: 'visual' });
    await writeFirstPaint(mine, packFirstPaint({ signature: SIG, items: rows(60), timeline }));
    expect((await readFirstPaint(mine, { signature: SIG })).items).toHaveLength(60);
    expect(await readFirstPaint(theirs, { signature: SIG })).toBe(null);
  });

  test('storage that throws is the same as storage that is empty', async () => {
    AsyncStorage.getItem.mockImplementationOnce(() => Promise.reject(new Error('gone')));
    expect(await readFirstPaint('k', { signature: SIG })).toBe(null);
    AsyncStorage.setItem.mockImplementationOnce(() => Promise.reject(new Error('full')));
    await expect(writeFirstPaint('k', packFirstPaint({ signature: SIG, items: rows(3), timeline }))).resolves.toBeUndefined();
  });
});
