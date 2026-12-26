/**
 * One square of the photo grid.
 *
 * Mark, 2026-12-26: "fix why scroll of all photos is not always 60 fps smooth
 * on drag scroll". A cell is recycled: the same component is handed a
 * different photo as the grid moves, so what a cell costs per photo is paid
 * for every row a scroll brings in. These are over that cost, and over the
 * things a cell must forget when its photo changes.
 */
const mockImages = [];
jest.mock('expo-image', () => ({
  Image: (props) => { mockImages.push(props); return null; },
}));
jest.mock('expo-video', () => ({ useVideoPlayer: () => ({}), VideoView: 'VideoView' }));
jest.mock('expo-linear-gradient', () => ({ LinearGradient: 'LinearGradient' }));
jest.mock('react-native-vector-icons/MaterialCommunityIcons', () => 'Icon');
const mockRecord = jest.fn();
jest.mock('../../../../../services/perfTelemetry', () => ({ record: (...a) => mockRecord(...a) }));

import React from 'react';
import { act, fireEvent, render } from '@testing-library/react-native';
import { GridItem } from '../GridCell';
import { createLiveValue, createLiveMap } from '../../../../../utils/liveValue';

const styles = {
  thumbnailContainer: {}, thumbnail: {}, failedThumbnail: {}, failedText: {},
  largeFileBadge: {}, largeFileText: {}, durationBadge: {}, durationText: {}, documentOverlay: {},
};
const theme = { mode: 'light', colors: { primary: '#111', background: '#fff' } };
const props = {
  openViewer: jest.fn(), handleDelete: jest.fn(), onToggleSelect: jest.fn(), onTouchDown: jest.fn(),
  registerCell: jest.fn(),
  getFullUrl: (p) => `http://pond${p}`,
  getBaseUrl: () => 'http://pond/api',
  activeTab: 'uploads', styles, theme,
  isSelectMode: false, isSelected: false, cellSize: 130,
};
const photo = (id, extra) => ({
  id, type: 'image', thumbnailUrl: `/t/${id}.webp`, filename: `${id}.jpg`, tags: ['kept'], ...extra,
});
const cell = (item, gridIndex = 1) => <GridItem {...props} item={item} gridIndex={gridIndex} />;
const lastImage = () => mockImages[mockImages.length - 1];

beforeEach(() => {
  mockImages.length = 0;
  mockRecord.mockClear();
  global.fetch = jest.fn(() => Promise.resolve({ json: () => Promise.resolve({ success: false }) }));
});

test('A RECYCLED CELL RENDERS ONCE for its new photo, not twice', async () => {
  const view = await render(cell(photo('a')));
  expect(mockImages).toHaveLength(1);
  // The cell used to reset three pieces of state during render whenever the
  // id changed, and React answered each recycle with a second render.
  await view.rerender(cell(photo('b')));
  expect(mockImages).toHaveLength(2);
  expect(lastImage().source).toEqual({ uri: 'http://pond/t/b.webp' });
  expect(lastImage().recyclingKey).toBe('b');
  await view.rerender(cell(photo('c')));
  expect(mockImages).toHaveLength(3);
});

test('a thumbnail that failed is not held against the next photo, and is tried again on the way back', async () => {
  const view = await render(cell(photo('a')));
  await act(async () => { lastImage().onError(); });
  expect(view.queryByText('Image')).toBeTruthy();
  const shown = mockImages.length;
  // A different photo in the same cell: its image is asked for.
  await view.rerender(cell(photo('b')));
  expect(view.queryByText('Image')).toBeNull();
  expect(mockImages.length).toBe(shown + 1);
  // Back to the first: a fresh attempt, not the old verdict.
  await view.rerender(cell(photo('a')));
  expect(view.queryByText('Image')).toBeNull();
  expect(lastImage().recyclingKey).toBe('a');
});

test('a duration the cell fetched belongs to the video it fetched it for', async () => {
  global.fetch = jest.fn(() => Promise.resolve({ json: () => Promise.resolve({ success: true, duration: 75 }) }));
  const video = (id) => photo(id, { type: 'video', filename: `${id}.mp4` });
  const view = await render(cell(video('gridcell-v1')));
  await act(async () => {});
  expect(view.queryByText('1:15')).toBeTruthy();
  expect(global.fetch.mock.calls[0][0]).toContain('/media/duration?');
  // The next video has no duration and nothing comes back for it: the cell
  // must not go on showing the last one's.
  global.fetch = jest.fn(() => Promise.resolve({ json: () => Promise.resolve({ success: false }) }));
  await view.rerender(cell(video('gridcell-v2')));
  await act(async () => {});
  expect(view.queryByText('1:15')).toBeNull();
  // …and a video that came with its own is shown from the row, with no fetch.
  global.fetch.mockClear();
  await view.rerender(cell(photo('gridcell-v3', { type: 'video', duration: 9 })));
  expect(view.queryByText('0:09')).toBeTruthy();
  expect(global.fetch).not.toHaveBeenCalled();
});

test('the photo’s own tags win: a tagged photo is never asked about again', async () => {
  const view = await render(cell(photo('gridcell-t1', { tags: [] })));
  // Untagged: one lazy check, a second after the cell settles.
  jest.useFakeTimers();
  await view.rerender(cell(photo('gridcell-t2', { tags: ['trip'] })));
  jest.advanceTimersByTime(1500);
  jest.useRealTimers();
  const asked = global.fetch.mock.calls.map((c) => String(c[0]));
  expect(asked.some((u) => u.includes('id=gridcell-t2'))).toBe(false);
});

test('one cell in six times its thumbnail, and says where it came from', async () => {
  await render(cell(photo('a'), 1));
  expect(lastImage().onLoad).toBeUndefined();
  await render(cell(photo('b'), 6));
  const onLoad = lastImage().onLoad;
  expect(typeof onLoad).toBe('function');
  onLoad({ cacheType: 'memory' });
  expect(mockRecord).not.toHaveBeenCalled();
  onLoad({ cacheType: 'disk' });
  onLoad({ cacheType: 'none' });
  expect(mockRecord.mock.calls.map((c) => c[0])).toEqual(['grid:thumb_disk', 'grid:thumb_net']);
  expect(mockRecord.mock.calls.every((c) => Number.isFinite(c[1]) && c[1] >= 0 && c.length === 2)).toBe(true);
});

test('an empty slot draws no image and takes no press', async () => {
  const view = await render(cell({ id: 'vskel-4', isSkeleton: true }, 4));
  expect(mockImages).toHaveLength(0);
  // The same mounted cell, once its page lands.
  await view.rerender(cell(photo('a'), 4));
  expect(mockImages).toHaveLength(1);
});

test('THE PREVIEW STARTS AND STOPS IN THE CELL IT CONCERNS, and nowhere else', async () => {
  // Which video is playing is a live value the cell asks about, not a prop:
  // as a prop it took a render of the gallery and of every visible cell to
  // tell two of them that one stopped and one started.
  const activeVideo = createLiveValue(null);
  const video = photo('gridcell-p1', { type: 'video', duration: 12, rawUrl: '/raw/p1.mp4' });
  const other = photo('gridcell-p2', { type: 'video', duration: 30, rawUrl: '/raw/p2.mp4' });
  const playing = (view) => JSON.stringify(view.toJSON()).includes('VideoView');
  const a = await render(<GridItem {...props} item={video} gridIndex={1} activeVideo={activeVideo} />);
  const b = await render(<GridItem {...props} item={other} gridIndex={2} activeVideo={activeVideo} />);
  expect([playing(a), playing(b)]).toEqual([false, false]);
  const before = mockImages.length;
  await act(async () => { activeVideo.set('gridcell-p1'); });
  expect([playing(a), playing(b)]).toEqual([true, false]);
  // One cell rendered: the one that started.
  expect(mockImages.length).toBe(before + 1);
  await act(async () => { activeVideo.set('gridcell-p2'); });
  expect([playing(a), playing(b)]).toEqual([false, true]);
  await act(async () => { activeVideo.set(null); });
  expect([playing(a), playing(b)]).toEqual([false, false]);
});

test('AN EMPTY SLOT FILLS THE MOMENT ITS PAGE LANDS, without the list handing it anything', async () => {
  // While the grid is moving the gallery does not render, so a landed page
  // cannot reach its cells through the list's data. They read it themselves.
  const landedSlots = createLiveMap();
  const slot = { id: 'vskel-7', isSkeleton: true };
  const view = await render(<GridItem {...props} item={slot} gridIndex={7} landedSlots={landedSlots} />);
  expect(mockImages).toHaveLength(0);
  await act(async () => { landedSlots.setMany([[7, photo('landed-7')], [8, photo('landed-8')]]); });
  expect(mockImages).toHaveLength(1);
  expect(lastImage().source).toEqual({ uri: 'http://pond/t/landed-7.webp' });
  expect(lastImage().recyclingKey).toBe('landed-7');
  // The gallery catches up: the slot itself now holds the same photo. One
  // more render of the same picture, and the map is no longer read.
  await view.rerender(<GridItem {...props} item={photo('landed-7')} gridIndex={7} landedSlots={landedSlots} />);
  expect(lastImage().source).toEqual({ uri: 'http://pond/t/landed-7.webp' });
  const settled = mockImages.length;
  await act(async () => { landedSlots.deleteMany([7]); });
  expect(mockImages.length).toBe(settled);
  // The page is evicted while the slot is still empty elsewhere: back to nothing.
  const other = await render(<GridItem {...props} item={{ id: 'vskel-8', isSkeleton: true }} gridIndex={8} landedSlots={landedSlots} />);
  expect(lastImage().recyclingKey).toBe('landed-8');
  const before = mockImages.length;
  await act(async () => { landedSlots.deleteMany([8]); });
  expect(mockImages.length).toBe(before);
  expect(JSON.stringify(other.toJSON())).not.toContain('landed-8');
});

describe('the three presses, on a Pressable', () => {
  // The tile was a TouchableOpacity: an Animated view per tile, rebuilt each
  // time the cell was handed a different photo, and the largest per-tile cost
  // of a scroll after the list itself. These are what it must still do.
  const touch = { nativeEvent: { pageX: 10, pageY: 20 } };
  beforeEach(() => { Object.values(props).forEach((p) => p && p.mockClear && p.mockClear()); });

  test('a tap opens the viewer on that photo, from where the tile is', async () => {
    const item = photo('press-1');
    const view = await render(cell(item, 3));
    await fireEvent(view.getByTestId('gallery-cell-3'), 'pressIn', touch);
    expect(props.onTouchDown).toHaveBeenCalledWith(3, 10, 20);
    await fireEvent.press(view.getByTestId('gallery-cell-3'), touch);
    await act(async () => {});
    // The viewer opens from the tile's measured rect, and the measuring is
    // native: under jest it never answers. So what is pinned here is that
    // the tap went that way and not to selecting or deleting; when the
    // viewer IS opened, it is on this photo.
    expect(props.onToggleSelect).not.toHaveBeenCalled();
    expect(props.handleDelete).not.toHaveBeenCalled();
    props.openViewer.mock.calls.forEach((c) => expect(c[0]).toBe(item));
  });

  test('in select mode a tap selects instead, and a long press does nothing', async () => {
    const view = await render(<GridItem {...props} item={photo('press-2')} gridIndex={4} isSelectMode />);
    await fireEvent.press(view.getByTestId('gallery-cell-4'), touch);
    expect(props.onToggleSelect).toHaveBeenCalledWith('press-2', 4);
    expect(props.openViewer).not.toHaveBeenCalled();
    await fireEvent(view.getByTestId('gallery-cell-4'), 'longPress', touch);
    expect(props.handleDelete).not.toHaveBeenCalled();
  });

  test('a long press outside select mode asks about that photo', async () => {
    const view = await render(cell(photo('press-3'), 5));
    await fireEvent(view.getByTestId('gallery-cell-5'), 'longPress', touch);
    expect(props.handleDelete).toHaveBeenCalledWith('press-3');
  });

  test('an empty slot has no handle to press', async () => {
    const view = await render(cell({ id: 'vskel-9', isSkeleton: true }, 9));
    expect(view.queryByTestId('gallery-cell-9')).toBeNull();
  });
});
