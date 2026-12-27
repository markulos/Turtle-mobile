/**
 * The photo grid's own scroller.
 *
 * Mark, 2026-12-26: "fix why scroll of all photos is not always 60 fps smooth
 * on drag scroll". It replaced a list library whose every step measured its
 * slots and rendered twice. These are over what a scroll step costs here (one
 * render, and only the row that changed renders under it) and over the things
 * the gallery leans on that the library used to do for it.
 */
import React from 'react';
import { Text, View } from 'react-native';
import { act, fireEvent, render } from '@testing-library/react-native';
import { WindowedGrid } from '../WindowedGrid';

const H = 130;
const VIEW = 700;
const OVER = 633;
// (700 + 1266) / 130 → 16 rows, and one for the part row.
const SLOTS = 17;

let rowRenders = [];
let rowMounts = 0;
const Row = React.memo(function Row({ row, top }) {
  rowRenders.push(row);
  React.useEffect(() => { rowMounts += 1; }, []);
  return <View testID={`row-${row}`} style={{ position: 'absolute', top }} />;
});
const renderRow = (row, slot, top) => <Row key={slot} row={row} top={top} />;

// The scroller reads the clock to tell a scroll's speed. Events here are a
// second apart unless a test says otherwise: separate motions, no speed.
let clock = 1000000;
const scrollTo = async (view, y, contentHeight = 100 * H, afterMs = 1000) => {
  clock += afterMs;
  await fireEvent.scroll(view.getByTestId('grid-scroll'), {
    nativeEvent: { contentOffset: { x: 0, y }, layoutMeasurement: { width: 390, height: VIEW }, contentSize: { width: 390, height: contentHeight } },
  });
};
const mounted = (view) => view.queryAllByTestId(/^row-/).map((n) => Number(n.props.testID.slice(4))).sort((a, b) => a - b);
const grid = (extra = {}) => (
  <WindowedGrid rowCount={100} rowHeight={H} overscan={OVER} initialViewport={VIEW} renderRow={renderRow} scrollEventThrottle={16} testID="grid-scroll" {...extra} />
);

beforeEach(() => {
  rowRenders = [];
  rowMounts = 0;
  jest.spyOn(Date, 'now').mockImplementation(() => clock);
});
afterEach(() => { jest.restoreAllMocks(); });

test('it mounts the rows near the screen, each at its own top, in a body as tall as all of them', async () => {
  const view = await render(grid());
  expect(mounted(view)).toEqual(Array.from({ length: SLOTS }, (_, i) => i));
  expect(view.getByTestId('row-3').props.style.top).toBe(3 * H);
  const body = view.getByTestId('row-0').parent;
  expect(body.props.style).toEqual({ height: 100 * H });
});

test('A SCROLL STEP THAT CROSSES ONE ROW RENDERS ONE ROW, and builds none', async () => {
  const view = await render(grid());
  await scrollTo(view, 6 * H);       // screen top at row 6: window starts at row 1
  expect(mounted(view)[0]).toBe(1);
  rowRenders = [];
  const built = rowMounts;
  await scrollTo(view, 7 * H);       // one row further
  expect(mounted(view)[0]).toBe(2);
  // The row that came in is the only one rendered...
  expect(rowRenders).toEqual([2 + SLOTS - 1]);
  // ...and it is the mounted row that went out, handed a new row: nothing was built.
  expect(rowMounts).toBe(built);
});

test('at a stride of two, two rows come in every second row, in one render', async () => {
  const view = await render(grid({ stride: 2 }));
  await scrollTo(view, 6 * H);       // ideal start is row 1: held at row 0
  expect(mounted(view)[0]).toBe(0);
  rowRenders = [];
  await scrollTo(view, 7 * H);       // ideal start is row 2: the window moves by two
  expect(mounted(view)[0]).toBe(2);
  expect(rowRenders.sort((a, b) => a - b)).toEqual([18, 19]);
  rowRenders = [];
  await scrollTo(view, 8 * H);       // ideal start is row 3: held at row 2
  expect(rowRenders).toEqual([]);
});

test('a scroll that stays inside the same rows renders nothing at all', async () => {
  const view = await render(grid());
  await scrollTo(view, 6 * H);
  rowRenders = [];
  await scrollTo(view, 6 * H + 40);
  await scrollTo(view, 6 * H + 90);
  expect(rowRenders).toEqual([]);
});

test('a fast scroll leans the window toward where it is going, and never off the screen', async () => {
  const view = await render(grid({ rowCount: 1000 }));
  await scrollTo(view, 100 * H, 1000 * H);
  expect(mounted(view)[0]).toBe(95);            // at rest: 4.87 rows of overscan behind
  // 80 points every 16ms is 5 points a millisecond: half a second of that.
  let y = 100 * H;
  for (let i = 0; i < 30; i += 1) { y += 80; await scrollTo(view, y, 1000 * H, 16); }
  const rows = mounted(view);
  const firstOn = Math.floor(y / H);
  const lastOn = Math.floor((y + VIEW - 1) / H);
  // Leaning forward: less behind the screen than at rest, more ahead...
  expect(firstOn - rows[0]).toBeLessThan(5);
  expect(rows[rows.length - 1] - lastOn).toBeGreaterThan(5);
  // ...with the screen itself, and a row behind it, still mounted.
  expect(rows[0]).toBeLessThan(firstOn);
  expect(rows[rows.length - 1]).toBeGreaterThanOrEqual(lastOn);
});

test('the gallery still hears every scroll event, after the window has moved', async () => {
  const seen = [];
  const view = await render(grid({ onScroll: (e) => seen.push(e.nativeEvent.contentOffset.y) }));
  await scrollTo(view, 500);
  await scrollTo(view, 520);
  expect(seen).toEqual([500, 520]);
});

test('scrollToOffset moves the window at once and the scroll view after it', async () => {
  const ref = React.createRef();
  const view = await render(grid({ ref }));
  await act(async () => { ref.current.scrollToOffset({ offset: 50 * H, animated: false }); });
  // The rows at the destination are mounted without waiting for a scroll event.
  expect(mounted(view)).toContain(50);
  expect(mounted(view)).not.toContain(0);
  expect(ref.current.getScrollOffset()).toBe(50 * H);
});

test('a column change keeps every mounted row: more rows fit, none is re-keyed', async () => {
  const view = await render(grid());
  const built = rowMounts;
  // Five columns: rows of 78 instead of 130.
  await view.rerender(grid({ rowHeight: 78, rowCount: 167 }));
  expect(mounted(view).length).toBeGreaterThan(SLOTS);
  expect(rowMounts).toBe(built + (mounted(view).length - SLOTS));
  const after = rowMounts;
  // Back to three: fewer rows fit, the slots do not shrink, nothing is rebuilt.
  await view.rerender(grid());
  expect(mounted(view)).toEqual(Array.from({ length: SLOTS }, (_, i) => i));
  expect(rowMounts).toBe(after);
});

test('header, rows, footer in that order; the empty state only when there are no rows', async () => {
  const parts = { header: <Text>head</Text>, footer: <Text>foot</Text>, empty: <Text>nothing here</Text> };
  const view = await render(grid(parts));
  expect(view.queryByText('nothing here')).toBeNull();
  expect(view.getByText('head')).toBeTruthy();
  expect(view.getByText('foot')).toBeTruthy();
  await view.rerender(grid({ ...parts, rowCount: 0 }));
  expect(view.getByText('nothing here')).toBeTruthy();
  expect(mounted(view)).toEqual([]);
});

test('onEndReached fires once on the way in, and again only after leaving or new data', async () => {
  const end = jest.fn();
  const content = 100 * H;      // 13000
  const view = await render(grid({ onEndReached: end, onEndReachedThreshold: 2.5, dataKey: 'a' }));
  await scrollTo(view, 5000, content);
  expect(end).not.toHaveBeenCalled();
  await scrollTo(view, content - VIEW - 2.5 * VIEW + 10, content);   // just inside
  expect(end).toHaveBeenCalledTimes(1);
  await scrollTo(view, content - VIEW - 100, content);               // further in: not again
  expect(end).toHaveBeenCalledTimes(1);
  await scrollTo(view, 5000, content);                               // out…
  await scrollTo(view, content - VIEW - 100, content);               // …and in again
  expect(end).toHaveBeenCalledTimes(2);
  // New data while still near the end asks again, as the list did.
  await view.rerender(grid({ onEndReached: end, onEndReachedThreshold: 2.5, dataKey: 'b' }));
  expect(end).toHaveBeenCalledTimes(3);
});

describe('viewable rows', () => {
  beforeEach(() => { jest.useFakeTimers(); });
  afterEach(() => { jest.useRealTimers(); });

  test('rows are named once they have stayed on screen for the minimum time', async () => {
    const tell = jest.fn();
    const view = await render(grid({ onViewableRows: tell, minimumViewTime: 120 }));
    await act(async () => { jest.advanceTimersByTime(130); });
    // Rows 0 to 4 are whole on a 700 screen; row 5 shows 50 of 130.
    expect(tell).toHaveBeenLastCalledWith(0, 4);
    tell.mockClear();
    await scrollTo(view, 10 * H);
    await act(async () => { jest.advanceTimersByTime(60); });
    expect(tell).not.toHaveBeenCalled();
    await act(async () => { jest.advanceTimersByTime(70); });
    expect(tell).toHaveBeenLastCalledWith(10, 14);
  });

  test('a fling names no rows as it passes, and the rows it comes to rest on', async () => {
    const tell = jest.fn();
    const view = await render(grid({ onViewableRows: tell, minimumViewTime: 120 }));
    await act(async () => { jest.advanceTimersByTime(130); });
    tell.mockClear();
    for (let y = 20 * H; y <= 60 * H; y += 10 * H) {
      await scrollTo(view, y);
      await act(async () => { jest.advanceTimersByTime(16); });
    }
    await act(async () => { jest.advanceTimersByTime(200); });
    const calls = tell.mock.calls;
    // What was on screen in passing shared nothing with what is there now…
    expect(calls.some(([first, last]) => last < first)).toBe(true);
    // …and nothing that was only passed is ever named.
    for (const [first, last] of calls) if (last >= first) expect(first).toBeGreaterThanOrEqual(60);
    expect(calls[calls.length - 1]).toEqual([60, 64]);
  });

  test('new photos in the same rows are named again', async () => {
    const tell = jest.fn();
    const view = await render(grid({ onViewableRows: tell, dataKey: 'a' }));
    await act(async () => { jest.advanceTimersByTime(130); });
    tell.mockClear();
    await view.rerender(grid({ onViewableRows: tell, dataKey: 'b' }));
    await act(async () => { jest.advanceTimersByTime(130); });
    expect(tell).toHaveBeenLastCalledWith(0, 4);
  });
});
