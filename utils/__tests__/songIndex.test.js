import { songIndex, EMPTY_INDEX } from '../songIndex';

const titleOf = (t) => t.name;
const song = (name, when) => ({ name, created_at: when, createdAt: when, timestamp: when });

test('nothing to index', () => {
  const none = songIndex([], { az: true, titleOf });
  expect(none.total).toBe(0);
  expect(none.starts).toEqual(EMPTY_INDEX.starts);
});

test('A to Z: one mark a letter, at the first song under it', () => {
  const rows = ['Avalanche', 'Atlas', 'Berlin', 'Dust'].map((n) => song(n));
  const index = songIndex(rows, { az: true, titleOf });
  expect(index.total).toBe(4);
  expect(index.starts).toEqual([0, 2, 3]);
  expect(index.labels.map((l) => (typeof l === 'string' ? l : l.label || l.text)[0])).toEqual(['A', 'B', 'D']);
  // How many songs are under the finger, said in words.
  expect(index.countLabels[0]).toMatch(/2 songs/);
  expect(index.countLabels[1]).toMatch(/1 song$/);
});
