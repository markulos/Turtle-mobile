/**
 * GridRow — one row of the photo grid: the list's item (utils/gridRows).
 *
 * The list used to be handed one item per photo and to lay the columns out
 * itself. It is handed one item per ROW now, and this lays the tiles out: a
 * plain flex row of `cols` cells. Nothing a tile draws has changed and no
 * tile has moved: a cell is `cellSize` plus its quarter-point margins, which
 * is exactly one column of the width, so the row is exactly the columns the
 * list used to make.
 *
 * THE MIRROR (see the DOUBLE-FLIP note on the list in MediaGallery). The list
 * is flipped on both axes so the newest photo sits bottom-right. The row is
 * NOT counter-flipped: it has to stay mirrored for its first photo to land on
 * the right. Each CELL is, on the wrapper View and not on the tile itself,
 * exactly as it was when the cell was the list's item.
 *
 * A row is React.memo and is rendered again only for what it shows: recycled
 * to another row, its photos or the selection changing, the column count.
 * The tiles under it are memo too, so a selection change re-renders the rows
 * on screen and then only the tiles whose tick moved.
 */
import React, { useLayoutEffect } from 'react';
import { View } from 'react-native';
import { GridItem } from './GridCell';
import { probeAdd, probePassLaid } from '../../../../utils/gridPerf';

export const GridRow = React.memo(function GridRow({
  row, cols, items, selected, isSelectMode,
  activeTab, openViewer, handleDelete, getFullUrl, getBaseUrl, styles, theme,
  onToggleSelect, onTouchDown, activeVideo, landedSlots, cellSize, registerCell,
}) {
  probeAdd('rows');
  // The probe's "this pass has been committed" (utils/gridPerf). Does nothing
  // with the probe off.
  useLayoutEffect(() => { probePassLaid(); });
  const first = row * cols;
  const cells = [];
  for (let c = 0; c < cols; c += 1) {
    const index = first + c;
    const item = items[index];
    // The last row of the library may be a part row: it simply ends.
    if (!item) break;
    cells.push(
      // Keyed by COLUMN: a recycled row keeps its cells and hands each the
      // photo now standing there, which is what the list did with its own.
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
  return <View style={styles.gridRow}>{cells}</View>;
});
