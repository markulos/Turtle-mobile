/**
 * How many boards sit side by side in the vault's Boards grid.
 *
 * Mark, 2026-12-28: "make every board be one row on its own, with the ability
 * to change it in the board page settings to be two". So ONE is the default —
 * a board is a collage of somebody's photographs and at half the screen the
 * three panes are thumbnails of thumbnails — and two is a choice, kept.
 *
 * Kept here rather than in the page so the preference survives the remount
 * that changing it causes: `numColumns` cannot change on a mounted FlatList,
 * so the list is keyed on this value and rebuilt when it moves.
 */
import { useCallback, useEffect, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';

export const BOARD_COLUMNS_KEY = 'vault.boardColumns.v1';
export const DEFAULT_BOARD_COLUMNS = 1;

/** Anything (a stored string, a stale blob) as 1 or 2. Nothing else is offered. */
export function normalizeBoardColumns(value) {
  return Math.round(Number(value)) === 2 ? 2 : DEFAULT_BOARD_COLUMNS;
}

/**
 * [columns, setColumns] — the stored choice, write-behind. A read that fails
 * or a blob that is nonsense means the default; it is a viewing preference,
 * never a reason for the vault not to open.
 */
export function useBoardColumns() {
  const [columns, setColumns] = useState(DEFAULT_BOARD_COLUMNS);

  useEffect(() => {
    let alive = true;
    AsyncStorage.getItem(BOARD_COLUMNS_KEY)
      .then((raw) => {
        if (alive && raw != null) setColumns(normalizeBoardColumns(raw));
      })
      .catch(() => {});
    return () => { alive = false; };
  }, []);

  const choose = useCallback((next) => {
    const value = normalizeBoardColumns(next);
    setColumns(value);
    AsyncStorage.setItem(BOARD_COLUMNS_KEY, String(value)).catch(() => {});
  }, []);

  return [columns, choose];
}
