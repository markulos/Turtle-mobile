/**
 * WindowedGrid — the photo grid's own scroller: rows of one known height,
 * mounted by arithmetic (utils/gridWindow has the why and the measurements).
 *
 * It stands where a list library stood, and is deliberately much less than
 * one. A list library has to cope with items of any height, so it measures
 * what it mounts and renders again with what it learned, on every step of a
 * scroll. Every row here is `rowHeight` tall. So:
 *
 *   · the rows near the screen are worked out from the scroll offset
 *     (`windowFor`), with no measuring and no second render;
 *   · each mounted row sits at `row × rowHeight`, absolutely, inside a body
 *     view that is as tall as all the rows together, so the scroll bar and
 *     every offset the gallery computes are exact from the first frame and
 *     stay exact when the column count changes;
 *   · a row is keyed by `row % slots`, so the row coming in at one edge is
 *     the SAME mounted component as the row that went out at the other,
 *     handed different photos. That is recycling, kept because swapping a
 *     tile's photo is cheaper than building a tile.
 *
 * THE WINDOW IS NOT REACT STATE OF ANYTHING ABOVE THE ROWS. It lives in refs
 * here, and when it moves only `GridBody` renders: the view that holds the
 * rows, BELOW the ScrollView, so the ScrollView itself (a large component)
 * and everything above it are not rendered by a scroll. Under the body the
 * rows that did not change are skipped by their memo. The gallery above (one
 * render of it is about 230ms on a phone) hears about a scroll only through
 * the plain callbacks it already had.
 *
 * It moves in strides (`stride` rows at a time, utils/gridWindow): a move
 * costs about the same whether it brings in one row or two, so two at a
 * time is half the moves.
 *
 * What it keeps of the list it replaced, because the gallery leans on each:
 * the outer view takes `style` (the grid's mirror transform goes there, as
 * it did), header / rows / empty / footer in that order, pull to refresh,
 * `onEndReached` by the same rule (within so many screens of the end, once
 * per approach, re-armed when the data changes), a viewable-rows report with
 * a minimum view time, and `scrollToOffset` on the ref.
 */
import React, {
  forwardRef, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useReducer, useRef,
} from 'react';
import { View, ScrollView, RefreshControl } from 'react-native';
import { windowFor, slotOf, leadFor, viewableRows, overlapRows, isNearEnd } from '../../../../utils/gridWindow';
import { probeAdd, probeNow } from '../../../../utils/gridPerf';
import { SCROLL_INDICATOR } from '../../../../utils/scrollIndicator';

// How far ahead of a moving scroll the window leans, as time: where the
// scroll will be in a tenth of a second at its present speed.
const LOOKAHEAD_MS = 100;
// Two scroll events further apart than this are not one motion: no speed is
// read across the gap.
const SAME_MOTION_MS = 100;
// As the list library had it: the outer view clips, and takes the style.
const BOX = { flex: 1, overflow: 'hidden' };

/**
 * The rows. The one thing here that renders when the window moves: `moveRef`
 * is how the scroller above asks for that, and `compute` (which reads only
 * the scroller's refs) says which rows to mount.
 */
const GridBody = React.memo(function GridBody({ rowCount, rowHeight, renderRow, compute, shown, moveRef, onLayout }) {
  const [, moved] = useReducer((n) => n + 1, 0);
  moveRef.current = moved;
  // What is mounted. Worked out in render, from refs: the same refs and props
  // always give the same window, and a ref changing asks for a render only
  // when the window it gives is a different one (`sync`, above).
  const win = compute();
  shown.current = win;
  // THE SLOTS ONLY EVER GROW. A row's React key is `row % slots`, so a smaller
  // count would re-key (unmount and build again) every mounted row, and the
  // count shrinks for small reasons: the screen laid out a little shorter than
  // the guess it started with, or the columns went from five back to three.
  // More slots than the window needs is harmless: the keys only have to be
  // different from each other, and any run of rows shorter than the count is.
  const slotsRef = useRef(0);
  if (win.slots > slotsRef.current) slotsRef.current = win.slots;
  const slots = slotsRef.current;

  // The probe's view of one move of the window: how many, and how long from
  // this render to its commit. Nothing with the probe off.
  const renderAt = probeNow();
  probeAdd('wins');
  useLayoutEffect(() => { probeAdd('win_ms', probeNow() - renderAt); });

  const bodyStyle = useMemo(() => ({ height: rowCount * rowHeight }), [rowCount, rowHeight]);
  const rows = [];
  for (let r = win.first; r <= win.last; r += 1) {
    rows.push(renderRow(r, slotOf(r, slots), r * rowHeight, rowHeight));
  }
  // As tall as every row together; the mounted rows are placed in it.
  return <View style={bodyStyle} onLayout={onLayout}>{rows}</View>;
});

const WindowedGridInner = forwardRef(function WindowedGrid({
  rowCount, rowHeight, renderRow, overscan, stride = 1,
  header, footer, empty,
  style, contentContainerStyle,
  onScroll, onScrollEndDrag, onMomentumScrollEnd, onLayout, onContentSizeChange,
  refreshing, onRefresh,
  onEndReached, onEndReachedThreshold = 0.5,
  onViewableRows, viewableFraction = 0.65, minimumViewTime = 120,
  dataKey, initialViewport = 0,
  ...scrollProps
}, ref) {
  const scrollRef = useRef(null);
  // Where the scroll is, and what the window needs to know about the layout.
  const geo = useRef(null);
  if (geo.current === null) {
    geo.current = { offset: 0, viewport: initialViewport, bodyTop: 0, contentHeight: 0, velocity: 0, lead: 0, lastY: 0, lastAt: 0 };
  }
  // The latest props, for callbacks that outlive a render.
  const now = useRef(null);
  now.current = { rowCount, rowHeight, overscan, stride, onEndReached, onEndReachedThreshold, onViewableRows, viewableFraction, minimumViewTime };

  // The window, from the refs alone. `shown` is the one the body last
  // rendered and `moveRef` is the body's own "render me": see GridBody.
  const compute = useCallback(() => {
    const g = geo.current;
    const p = now.current;
    return windowFor({
      offset: g.offset, bodyTop: g.bodyTop, viewport: g.viewport,
      rowHeight: p.rowHeight, rowCount: p.rowCount, overscan: p.overscan, leadRows: g.lead, stride: p.stride,
    });
  }, []);
  const shown = useRef(null);
  const moveRef = useRef(null);
  const sync = useCallback(() => {
    const next = compute();
    const cur = shown.current;
    if (cur && next.first === cur.first && next.last === cur.last && next.slots === cur.slots) return;
    if (moveRef.current) moveRef.current();
  }, [compute]);

  // ── onEndReached, by the list library's rule ───────────────────────────
  const endPending = useRef(false);
  const checkEnd = useCallback(() => {
    const p = now.current;
    if (!p.onEndReached) return;
    const g = geo.current;
    const near = isNearEnd({ offset: g.offset, viewport: g.viewport, contentHeight: g.contentHeight, threshold: p.onEndReachedThreshold });
    if (near && !endPending.current) { endPending.current = true; p.onEndReached(); }
    endPending.current = near;
  }, []);

  // ── Which rows are viewable, said once they have stayed so ─────────────
  // A row counts once `viewableFraction` of it is on screen, and is reported
  // only if it is still there `minimumViewTime` later: what is told is the
  // rows that were viewable both when the timer was set and when it fired.
  // So a fling says "none" as it passes and names rows again as it slows,
  // which is exactly what the list library's viewability did.
  const viewSeen = useRef(null);
  const viewTold = useRef(null);
  const viewTimers = useRef(null);
  if (viewTimers.current === null) viewTimers.current = new Set();
  const readViewable = () => {
    const g = geo.current;
    const p = now.current;
    return viewableRows({
      offset: g.offset, bodyTop: g.bodyTop, viewport: g.viewport,
      rowHeight: p.rowHeight, rowCount: p.rowCount, fraction: p.viewableFraction,
    });
  };
  const noteViewable = useCallback(() => {
    if (!now.current.onViewableRows) return;
    const seen = readViewable();
    const last = viewSeen.current;
    if (last && last.first === seen.first && last.last === seen.last) return;
    viewSeen.current = seen;
    const timer = setTimeout(() => {
      viewTimers.current.delete(timer);
      const stayed = overlapRows(seen, readViewable());
      const told = viewTold.current;
      if (told && told.first === stayed.first && told.last === stayed.last) return;
      viewTold.current = stayed;
      const tell = now.current.onViewableRows;
      if (tell) tell(stayed.first, stayed.last);
    }, now.current.minimumViewTime);
    viewTimers.current.add(timer);
    // `readViewable` reads only refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => () => {
    viewTimers.current.forEach((t) => clearTimeout(t));
    viewTimers.current.clear();
  }, []);

  // New data: the same rows may hold different photos now, so the end is
  // re-armed and the viewable rows are said again. `dataKey` is whatever
  // changes identity when the photos do.
  useEffect(() => {
    endPending.current = false;
    checkEnd();
    viewSeen.current = null;
    viewTold.current = null;
    noteViewable();
  }, [dataKey, rowCount, rowHeight, checkEnd, noteViewable]);

  // ── The scroll ─────────────────────────────────────────────────────────
  const handleScroll = useCallback((e) => {
    const ne = e.nativeEvent;
    const g = geo.current;
    const y = (ne.contentOffset && ne.contentOffset.y) || 0;
    const at = Date.now();
    const dt = at - g.lastAt;
    // Speed in points per millisecond, smoothed; none across a pause.
    g.velocity = g.lastAt && dt > 0 && dt < SAME_MOTION_MS ? g.velocity * 0.6 + ((y - g.lastY) / dt) * 0.4 : 0;
    g.lastY = y;
    g.lastAt = at;
    g.offset = y;
    if (ne.layoutMeasurement && ne.layoutMeasurement.height) g.viewport = ne.layoutMeasurement.height;
    if (ne.contentSize && ne.contentSize.height) g.contentHeight = ne.contentSize.height;
    g.lead = leadFor({ velocity: g.velocity, lookaheadMs: LOOKAHEAD_MS, rowHeight: now.current.rowHeight, current: g.lead });
    sync();
    checkEnd();
    noteViewable();
    if (onScroll) onScroll(e);
  }, [sync, checkEnd, noteViewable, onScroll]);

  // At rest the window stops leaning and sits evenly about the screen.
  const handleMomentumEnd = useCallback((e) => {
    const g = geo.current;
    g.velocity = 0;
    g.lead = 0;
    g.lastAt = 0;
    sync();
    noteViewable();
    if (onMomentumScrollEnd) onMomentumScrollEnd(e);
  }, [sync, noteViewable, onMomentumScrollEnd]);

  const handleLayout = useCallback((e) => {
    const h = e.nativeEvent.layout.height;
    if (h > 0) geo.current.viewport = h;
    sync();
    checkEnd();
    noteViewable();
    if (onLayout) onLayout(e);
  }, [sync, checkEnd, noteViewable, onLayout]);

  const handleContentSize = useCallback((w, h) => {
    geo.current.contentHeight = h;
    checkEnd();
    if (onContentSizeChange) onContentSizeChange(w, h);
  }, [checkEnd, onContentSizeChange]);

  // Where the rows begin inside the content: after the padding and the header.
  const handleBodyLayout = useCallback((e) => {
    const y = e.nativeEvent.layout.y;
    if (y === geo.current.bodyTop) return;
    geo.current.bodyTop = y;
    sync();
    noteViewable();
  }, [sync, noteViewable]);

  useImperativeHandle(ref, () => ({
    /**
     * Jump or glide to a raw content offset. A jump moves the window FIRST,
     * so the rows at the destination are being rendered while the scroll
     * view is still on its way there, rather than after it arrives.
     */
    scrollToOffset({ offset, animated }) {
      const y = Math.max(0, Number(offset) || 0);
      if (!animated) {
        const g = geo.current;
        g.offset = y;
        g.velocity = 0;
        g.lead = 0;
        g.lastAt = 0;
        sync();
      }
      if (scrollRef.current) scrollRef.current.scrollTo({ x: 0, y, animated: !!animated });
    },
    getScrollOffset: () => geo.current.offset,
  }), [sync]);

  const refreshControl = useMemo(
    () => (onRefresh ? <RefreshControl refreshing={!!refreshing} onRefresh={onRefresh} /> : undefined),
    [onRefresh, refreshing],
  );
  const outerStyle = useMemo(() => [BOX, style], [style]);

  return (
    <View style={outerStyle} collapsable={false}>
      {/* The house rule for where a scroll bar sits (utils/scrollIndicator)
          comes first, so a caller that shows the bar gets it on the edge; the
          photo grid itself shows none. */}
      <ScrollView
        {...SCROLL_INDICATOR}
        {...scrollProps}
        ref={scrollRef}
        contentContainerStyle={contentContainerStyle}
        onScroll={handleScroll}
        onScrollEndDrag={onScrollEndDrag}
        onMomentumScrollEnd={handleMomentumEnd}
        onLayout={handleLayout}
        onContentSizeChange={handleContentSize}
        refreshControl={refreshControl}
      >
        {header}
        <GridBody
          rowCount={rowCount}
          rowHeight={rowHeight}
          renderRow={renderRow}
          compute={compute}
          shown={shown}
          moveRef={moveRef}
          onLayout={handleBodyLayout}
        />
        {rowCount === 0 ? empty : null}
        {footer}
      </ScrollView>
    </View>
  );
});

export const WindowedGrid = React.memo(WindowedGridInner);
