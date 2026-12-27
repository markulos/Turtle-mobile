/**
 * GridRow — one row of the photo grid: `cols` tiles side by side.
 *
 * The grid's scroller (PhotoGrid/WindowedGrid) mounts rows, not tiles, and
 * places each at its own `top`; this lays the tiles out inside it, a plain
 * flex row. A cell is `cellSize` plus its quarter-point margins, which is
 * exactly one column of the width, so a row is exactly the screen wide and
 * `height` tall, and the tiles stand where they always stood.
 *
 * THE MIRROR (see the DOUBLE-FLIP note on the grid in MediaGallery). The grid
 * is flipped on both axes so the newest photo sits bottom-right. The row is
 * NOT counter-flipped: it has to stay mirrored for its first photo to land on
 * the right. Each CELL is, on the wrapper View and not on the tile itself.
 *
 * A row is React.memo and is rendered again only for what it shows: recycled
 * to another row (the scroller hands the same mounted row a new `row` and
 * `top`), its photos or the selection changing, the column count. The tiles
 * under it are memo too, so a selection change re-renders the rows on screen
 * and then only the tiles whose tick moved.
 */
import React, { useLayoutEffect, useMemo } from 'react';
import { View } from 'react-native';
import { GridItem } from './GridCell';
import { probeAdd, probePassItem, probePassLaid } from '../../../../utils/gridPerf';

export const GridRow = React.memo(function GridRow({
  row, top, height, cols, items, selected, isSelectMode,
  activeTab, openViewer, handleDelete, getFullUrl, getBaseUrl, styles, theme,
  onToggleSelect, onTouchDown, activeVideo, landedSlots, cellSize, registerCell,
}) {
  // The probe's "a row is being rendered" and "this pass has been committed"
  // (utils/gridPerf). Both do nothing with the probe off.
  probeAdd('rows');
  probePassItem();
  useLayoutEffect(() => { probePassLaid(); });
  const rowStyle = useMemo(() => [styles.gridRow, { top, height }], [styles.gridRow, top, height]);
  const first = row * cols;
  const cells = [];
  for (let c = 0; c < cols; c += 1) {
    const index = first + c;
    const item = items[index];
    // The last row of the library may be a part row: it simply ends.
    if (!item) break;
    cells.push(
      // Keyed by COLUMN: a recycled row keeps its cells and hands each the
      // photo now standing there.
      <View key={c} style={styles.cellFlip}>
        <GridItem
          item={item}
          activeTab={activeTab}
          openViewer={openViewer}
          handleDelete={handleDelete}
          getFullUrl={getFullUrl}
          getBaseUrl={getBaseUrl}
          styles={styles}
          theme={theme}
          isSelectMode={isSelectMode}
          isSelected={!!selected && selected.has(item.id)}
          onToggleSelect={onToggleSelect}
          // The PHOTO's index, not the row's: landed pages, drag-select and
          // the range anchor are all counted in photos.
          gridIndex={index}
          onTouchDown={onTouchDown}
          activeVideo={activeVideo}
          landedSlots={landedSlots}
          cellSize={cellSize}
          registerCell={registerCell}
        />
      </View>,
    );
  }
  return <View style={rowStyle}>{cells}</View>;
});
