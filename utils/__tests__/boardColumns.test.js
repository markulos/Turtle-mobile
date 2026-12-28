// The module carries the hook as well as the pure part, so importing it pulls
// AsyncStorage's native module in with it.
jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'));

import { DEFAULT_BOARD_COLUMNS, normalizeBoardColumns } from '../boardColumns';

// The grid is keyed on this value and a FlatList cannot change numColumns on a
// mounted list — so a stored blob that normalises to 0, NaN or 7 would not be
// a slightly-wrong layout, it would be a list that cannot lay out at all.
describe('normalizeBoardColumns', () => {
  test('one board per row is the default', () => {
    expect(DEFAULT_BOARD_COLUMNS).toBe(1);
  });

  test('two is the only other answer, from a number or its stored string', () => {
    expect(normalizeBoardColumns(2)).toBe(2);
    expect(normalizeBoardColumns('2')).toBe(2);
    expect(normalizeBoardColumns(1)).toBe(1);
    expect(normalizeBoardColumns('1')).toBe(1);
  });

  test('anything else is the default, never a crash', () => {
    for (const junk of [0, 3, -2, NaN, null, undefined, '', 'two', {}, []]) {
      expect(normalizeBoardColumns(junk)).toBe(1);
    }
  });
});
