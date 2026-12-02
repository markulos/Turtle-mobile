/**
 * Pinned files and folders: held at the top of the Files tab, remembered on
 * the device and mirrored to the pond.
 *
 * The blob behind this is SHARED WITH THE WEB APP — one key in
 * `users.settings`, written whole on every save — so the things worth pinning
 * here are the ones that would break the other half too:
 *
 *  - BOTH LISTS go on every write. `PATCH /me/settings` merges at the top
 *    level, so a save carrying only the list that changed IS the new blob,
 *    and pinning a folder would wipe every pinned file.
 *  - The PRECEDENCE. A pin is written locally first and the pond is told
 *    behind it, so the pond's own answer landing a moment later must not undo
 *    it — the same race avatarChoice.test.js pins.
 *  - DEFENSIVE DECODING. The key shares a column with every other setting and
 *    is editable through the generic account API, so one malformed row must
 *    cost that row and nothing else.
 *  - NOTHING IS PRUNED. An id that resolves to nothing is also what an
 *    unreachable pond answers; dropping it would be data loss on both apps.
 */
jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'));

import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  MAX_PINNED,
  NO_PINS,
  SETTINGS_KEY,
  adoptServerPinnedFiles,
  decodePins,
  dropPin,
  encodePins,
  hasPin,
  isFilePinned,
  isFolderPinned,
  normalizePins,
  notePinnedNames,
  pinLabel,
  pinnedFiles,
  pinnedFilesKnown,
  refreshLabels,
  subscribePinnedFiles,
  toggleFilePin,
  toggleFolderPin,
  togglePin,
  unpinFile,
  unpinFolder,
  __resetPinnedFiles,
} from '../pinnedFiles';

const STORAGE_KEY = 'files:pinned';
const ref = (id, name = id) => ({ id, name });
const api = () => ({ patch: jest.fn().mockResolvedValue({ success: true }) });

beforeEach(async () => {
  __resetPinnedFiles();
  await AsyncStorage.clear();
  jest.clearAllMocks();
});

describe('reading what is stored', () => {
  test('reads the two lists', () => {
    expect(decodePins({ folders: [ref('fld_a', 'Taxes')], files: [ref('12', 'deed.pdf')] }))
      .toEqual({ folders: [{ id: 'fld_a', name: 'Taxes' }], files: [{ id: '12', name: 'deed.pdf' }] });
  });

  test('survives anything at all being in there', () => {
    expect(decodePins(null)).toBe(NO_PINS);
    expect(decodePins('nonsense')).toBe(NO_PINS);
    expect(decodePins([])).toBe(NO_PINS);
    expect(decodePins({ folders: 'nope', files: 7 })).toBe(NO_PINS);
    expect(normalizePins([null, {}, { id: '' }, ref('fld_a')]))
      .toEqual([{ id: 'fld_a', name: 'fld_a' }]);
  });

  /** What an earlier shape would have written. Dropping these would silently
   *  unpin everything the first time the shape moved. */
  test('accepts a bare id as well as a pair', () => {
    expect(normalizePins(['12', 13])).toEqual([{ id: '12', name: '' }, { id: '13', name: '' }]);
  });

  test('keeps one of each id, in the order stored, and stops at the cap', () => {
    expect(normalizePins([ref('a'), ref('b'), ref('a', 'again')]).map((r) => r.id)).toEqual(['a', 'b']);
    expect(normalizePins(Array.from({ length: MAX_PINNED + 6 }, (_, i) => ref(`f${i}`))))
      .toHaveLength(MAX_PINNED);
  });

  test('round-trips through what it writes', () => {
    const pins = decodePins({ folders: [ref('fld_a', 'Taxes')], files: [ref('12', 'deed.pdf')] });
    expect(decodePins(encodePins(pins))).toEqual(pins);
  });
});

describe('labels', () => {
  test('trims, folds whitespace and bounds the length', () => {
    expect(pinLabel('  Tax   Returns  ')).toBe('Tax Returns');
    expect(pinLabel('one\ntwo\tthree')).toBe('one two three');
    expect(pinLabel('x'.repeat(400))).toHaveLength(120);
    expect(pinLabel(42)).toBe('42');
    expect(pinLabel(null)).toBe('');
  });

  test('takes the live name when it differs, and the same array when it does not', () => {
    const list = [ref('a', 'Old'), ref('b', 'Right')];
    expect(refreshLabels(list, new Map([['a', 'New'], ['b', 'Right']])).map((r) => r.name))
      .toEqual(['New', 'Right']);
    expect(refreshLabels(list, new Map([['a', 'Old']]))).toBe(list);
    expect(refreshLabels(list, new Map())).toBe(list);
    // A name we did not see this time is not an empty name.
    expect(refreshLabels(list, new Map([['a', '']]))).toBe(list);
  });

  /** A rename on the desktop must show up here rather than leaving the shelf
   *  captioned with the name it was pinned under. */
  test('a fresher name is saved, and an unchanged one costs no write', async () => {
    const a = api();
    await toggleFolderPin(ref('fld_a', 'Old'), a);
    a.patch.mockClear();

    await notePinnedNames('folders', new Map([['fld_a', 'New']]), a);
    expect(pinnedFiles().folders[0].name).toBe('New');
    expect(a.patch).toHaveBeenCalledTimes(1);

    a.patch.mockClear();
    await notePinnedNames('folders', new Map([['fld_a', 'New']]), a);
    expect(a.patch).not.toHaveBeenCalled();
  });
});

describe('pinning', () => {
  test('puts the newest pin first and unpins what is already pinned', () => {
    expect(togglePin([ref('a')], ref('b')).map((r) => r.id)).toEqual(['b', 'a']);
    expect(togglePin([ref('a'), ref('b')], ref('a')).map((r) => r.id)).toEqual(['b']);
  });

  /** Same array back is how the caller tells "the cap refused this" from
   *  "pinned" — and it is what makes the alert appear instead of nothing. */
  test('refuses a pin past the cap, and says so by identity', async () => {
    const full = Array.from({ length: MAX_PINNED }, (_, i) => ref(`f${i}`));
    expect(togglePin(full, ref('new'))).toBe(full);
    expect(togglePin(full, ref('f0'))).toHaveLength(MAX_PINNED - 1);

    const a = api();
    for (let i = 0; i < MAX_PINNED; i += 1) await toggleFolderPin(ref(`f${i}`), a);
    expect(await toggleFolderPin(ref('one-too-many'), a)).toBe(false);
    expect(pinnedFiles().folders).toHaveLength(MAX_PINNED);
  });

  test('matches an id whatever type it arrived as', () => {
    expect(hasPin([ref('7')], 7)).toBe(true);
    expect(hasPin([ref('7')], null)).toBe(false);
    expect(dropPin([ref('7')], 7)).toEqual([]);
  });

  test('a folder and a file are separate shelves', async () => {
    const a = api();
    await toggleFolderPin(ref('fld_a', 'Taxes'), a);
    await toggleFilePin(ref('12', 'deed.pdf'), a);
    expect(isFolderPinned('fld_a')).toBe(true);
    expect(isFilePinned('fld_a')).toBe(false);
    expect(isFilePinned('12')).toBe(true);
  });

  /**
   * The one that would wipe the other half of the feature. The merge is
   * top-level, so a patch carrying only `folders` replaces the whole key and
   * every pinned file goes with it.
   */
  test('writes BOTH lists on every save', async () => {
    const a = api();
    await toggleFilePin(ref('12', 'deed.pdf'), a);
    a.patch.mockClear();
    await toggleFolderPin(ref('fld_a', 'Taxes'), a);

    const [path, body] = a.patch.mock.calls[0];
    expect(path).toBe('/me/settings');
    expect(body[SETTINGS_KEY]).toEqual({
      folders: [{ id: 'fld_a', name: 'Taxes' }],
      files: [{ id: '12', name: 'deed.pdf' }],
    });
  });

  test('holds the pin on this device when the pond refuses the write', async () => {
    const a = { patch: jest.fn().mockRejectedValue(new Error('offline')) };
    await toggleFolderPin(ref('fld_a', 'Taxes'), a);
    expect(isFolderPinned('fld_a')).toBe(true);
    expect(JSON.parse(await AsyncStorage.getItem(STORAGE_KEY)).folders)
      .toEqual([{ id: 'fld_a', name: 'Taxes' }]);
  });

  test('tells its subscribers', async () => {
    const seen = jest.fn();
    const off = subscribePinnedFiles(seen);
    await toggleFolderPin(ref('fld_a'), api());
    expect(seen).toHaveBeenCalled();
    off();
    seen.mockClear();
    await toggleFolderPin(ref('fld_b'), api());
    expect(seen).not.toHaveBeenCalled();
  });

  test('unpins without toggling back on', async () => {
    const a = api();
    await toggleFolderPin(ref('fld_a'), a);
    await unpinFolder('fld_a', a);
    expect(isFolderPinned('fld_a')).toBe(false);
    a.patch.mockClear();
    // Already gone: nothing to write.
    await unpinFolder('fld_a', a);
    await unpinFile('nope', a);
    expect(a.patch).not.toHaveBeenCalled();
  });
});

describe('the account’s copy', () => {
  test('fills a gap on a phone that has no pins of its own', () => {
    expect(pinnedFilesKnown()).toBe(false);
    adoptServerPinnedFiles({ [SETTINGS_KEY]: { folders: [ref('fld_a', 'Taxes')], files: [] } });
    expect(isFolderPinned('fld_a')).toBe(true);
    expect(pinnedFilesKnown()).toBe(true);
  });

  /**
   * The race that would look like the app forgetting what you just did: the
   * pond's answer lands AFTER a local unpin, carrying the pin that was just
   * removed.
   */
  test('never overwrites what this phone already decided', async () => {
    const a = api();
    await toggleFolderPin(ref('fld_a', 'Taxes'), a);
    await unpinFolder('fld_a', a);
    adoptServerPinnedFiles({ [SETTINGS_KEY]: { folders: [ref('fld_a', 'Taxes')], files: [] } });
    expect(isFolderPinned('fld_a')).toBe(false);
  });

  test('an empty or missing copy is not an answer worth adopting', () => {
    adoptServerPinnedFiles(null);
    adoptServerPinnedFiles({});
    adoptServerPinnedFiles({ [SETTINGS_KEY]: { folders: [], files: [] } });
    expect(pinnedFilesKnown()).toBe(false);
    expect(pinnedFiles()).toBe(NO_PINS);
  });
});
