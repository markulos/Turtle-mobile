import React from 'react';
import { StyleSheet, View } from 'react-native';

/**
 * The faint table inside a month: a line between each two rows and columns,
 * none round the outside.
 *
 * Eleven plain views, over the cells. It used to be a top and left border on
 * each of the 42 cells, and iOS draws a border that is not the same all round
 * as a bitmap, again at every new size. The calendar keeps up to 13 months, so
 * the music bar coming cost 30 ms of that in one frame.
 */
const ROWS = [1, 2, 3, 4, 5];
const COLS = [1, 2, 3, 4, 5, 6];

export default React.memo(function MonthGridLines({ cellH, top, color }) {
  const paint = { backgroundColor: color };
  return (
    <View pointerEvents="none" testID="month-lines" style={[styles.box, { top, height: cellH * 6 }]}>
      {ROWS.map((r) => <View key={r} testID="month-line-row" style={[styles.row, paint, { top: r * cellH }]} />)}
      {COLS.map((c) => <View key={c} testID="month-line-col" style={[styles.col, paint, { left: `${(c * 100) / 7}%` }]} />)}
    </View>
  );
});

const styles = StyleSheet.create({
  box: { position: 'absolute', left: 0, right: 0 },
  row: { position: 'absolute', left: 0, right: 0, height: StyleSheet.hairlineWidth },
  col: { position: 'absolute', top: 0, bottom: 0, width: StyleSheet.hairlineWidth },
});
