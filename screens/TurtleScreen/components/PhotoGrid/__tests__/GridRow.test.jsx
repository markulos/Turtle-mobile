/**
 * One row of the photo grid: the list's item.
 *
 * Mark, 2026-12-26: "fix why scroll of all photos is not always 60 fps smooth
 * on drag scroll". The list is handed rows instead of photos so that it has a
 * third as many slots to walk on each step of a scroll, and then a scroller of
 * its own that mounts rows by arithmetic. These are over what must not move
 * with that: which photo stands in which place, the mirror, and how little
 * renders when something changes.
 */
const mockImages = [];
jest.mock('expo-image', () => ({
  Image: (props) => { mockImages.push(props); return null; },
}));
jest.mock('expo-video', () => ({ useVideoPlayer: () => ({}), VideoView: 'VideoView' }));
jest.mock('expo-linear-gradient', () => ({ LinearGradient: 'LinearGradient' }));
jest.mock('react-native-vector-icons/MaterialCommunityIcons', () => 'Icon');
jest.mock('../../../../../services/perfTelemetry', () => ({ record: jest.fn() }));

import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';
import { GridRow } from '../GridRow';
import { createLiveValue, createLiveMap } from '../../../../../utils/liveValue';

const FLIP = { transform: [{ scaleX: -1 }, { scaleY: -1 }] };
const styles = {
  cellFlip: FLIP, gridRow: { flexDirection: 'row', position: 'absolute', left: 0, right: 0 },
  thumbnailContainer: {}, thumbnail: {}, failedThumbnail: {}, failedText: {},
  largeFileBadge: {}, largeFileText: {}, durationBadge: {}, durationText: {}, documentOverlay: {},
};
const theme = { mode: 'light', colors: { primary: '#111', background: '#fff' } };
const photo = (id) => ({ id, type: 'image', thumbnailUrl: `/t/${id}.webp`, filename: `${id}.jpg`, tags: ['kept'] });
const library = (n) => Array.from({ length: n }, (_, i) => photo(`p${i}`));
const NONE = new Set();

const base = () => ({
  openViewer: jest.fn(), handleDelete: jest.fn(), onToggleSelect: jest.fn(), onTouchDown: jest.fn(),
  registerCell: jest.fn(),
  getFullUrl: (p) => `http://pond${p}`,
  getBaseUrl: () => 'http://pond/api',
  activeTab: 'uploads', styles, theme,
  isSelectMode: false, selected: NONE, cellSize: 129.5, top: 0, height: 130,
  activeVideo: createLiveValue(null), landedSlots: createLiveMap(),
});
const shown = () => mockImages.map((p) => p.recyclingKey);

beforeEach(() => {
  mockImages.length = 0;
  global.fetch = jest.fn(() => Promise.resolve({ json: () => Promise.resolve({ success: false }) }));
});

test('A ROW SHOWS THE PHOTOS THAT STAND IN IT, in data order, at any column count', async () => {
  const items = library(20);
  const props = base();
  await render(<GridRow {...props} items={items} row={2} cols={3} />);
  expect(shown()).toEqual(['p6', 'p7', 'p8']);
  mockImages.length = 0;
  await render(<GridRow {...props} items={items} row={2} cols={5} />);
  expect(shown()).toEqual(['p10', 'p11', 'p12', 'p13', 'p14']);
});

test('each tile is told its PHOTO index, which is what a tap and a landed page count in', async () => {
  const items = library(20);
  const props = base();
  const view = await render(<GridRow {...props} items={items} row={3} cols={4} />);
  // Row 3 of four columns is photos 12 to 15.
  for (const i of [12, 13, 14, 15]) expect(view.getByTestId(`gallery-cell-${i}`)).toBeTruthy();
  expect(view.queryByTestId('gallery-cell-3')).toBeNull();
  await fireEvent(view.getByTestId('gallery-cell-14'), 'pressIn', { nativeEvent: { pageX: 5, pageY: 9 } });
  expect(props.onTouchDown).toHaveBeenCalledWith(14, 5, 9);
});

test('the last row may be a part row: it ends with the library', async () => {
  const props = base();
  await render(<GridRow {...props} items={library(7)} row={2} cols={3} />);
  expect(shown()).toEqual(['p6']);
});

test('THE MIRROR: the row is not turned back, each cell is; the row stands where it is put', async () => {
  const props = base();
  const view = await render(<GridRow {...props} items={library(6)} row={0} cols={3} top={260} height={130} />);
  const row = view.toJSON();
  const flat = Object.assign({}, ...[].concat(row.props.style));
  expect(flat).toEqual({ flexDirection: 'row', position: 'absolute', left: 0, right: 0, top: 260, height: 130 });
  expect(flat.transform).toBeUndefined();
  expect(row.children).toHaveLength(3);
  for (const cell of row.children) expect(cell.props.style).toBe(FLIP);
});

test('a slot whose page has landed shows its photo before the gallery catches up', async () => {
  const props = base();
  const items = [photo('p0'), { id: 'vskel-1', isSkeleton: true }, photo('p2')];
  props.landedSlots.setMany([[1, photo('landed')]]);
  await render(<GridRow {...props} items={items} row={0} cols={3} />);
  expect(shown()).toEqual(['p0', 'landed', 'p2']);
});

test('NEW DATA WITH THE SAME PHOTOS RENDERS NO TILE AGAIN', async () => {
  const items = library(9);
  const props = base();
  const view = await render(<GridRow {...props} items={items} row={1} cols={3} />);
  expect(mockImages).toHaveLength(3);
  // A page landing elsewhere in the library: a new array, the same photos here.
  await view.rerender(<GridRow {...props} items={items.slice()} row={1} cols={3} />);
  expect(mockImages).toHaveLength(3);
});

test('a selection change renders only the tile whose tick moved', async () => {
  const items = library(9);
  const props = base();
  const view = await render(<GridRow {...props} items={items} row={1} cols={3} isSelectMode />);
  expect(mockImages).toHaveLength(3);
  await view.rerender(<GridRow {...props} items={items} row={1} cols={3} isSelectMode selected={new Set(['p4'])} />);
  expect(mockImages).toHaveLength(4);
  expect(shown()[3]).toBe('p4');
});

test('a recycled row hands each of its cells the photo now standing there', async () => {
  const items = library(30);
  const props = base();
  const view = await render(<GridRow {...props} items={items} row={0} cols={3} />);
  await view.rerender(<GridRow {...props} items={items} row={7} cols={3} />);
  expect(shown()).toEqual(['p0', 'p1', 'p2', 'p21', 'p22', 'p23']);
});
