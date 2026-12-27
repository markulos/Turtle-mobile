/**
 * AddToBoardPage — pick things of YOUR OWN to put on a shared board: photos and
 * videos, notes, canvases.
 *
 * Only what is yours is offered and only that is accepted. Adding does not
 * copy, move or retag anything: the board gets a reference, and taking it off
 * again leaves the thing exactly where it was. What is picked is kept while you
 * change kind or search, so two videos and a note is one add.
 *
 * IN-TREE, over SharedBoardPage, for the reason that page is: iOS will not
 * present a Modal over the vault's own.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator, BackHandler, Dimensions, FlatList, Pressable, StyleSheet, Text, View,
} from 'react-native';
import { Image } from 'expo-image';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import AppTextInput from '../../../components/AppTextInput';
import { ActionButton } from '../../../components/ActionButton';
import { useHideDock } from '../../../context/ChromeContext';
import { tapHaptic, notifyHaptic } from '../../../utils/haptics';
import { INPUT_FIELD } from '../../../utils/inputField';
import { insetRule } from '../../../utils/surfaceDepth';
import { SCROLL_INDICATOR } from '../../../utils/scrollIndicator';
import { ITEM_TYPES, MAX_PICK, TYPE_LABEL } from '../../../utils/sharedBoards';

const COLS = 3;
const GAP = 2;
const PAGE = 60;
const CELL = Math.floor((Dimensions.get('window').width - GAP * (COLS - 1)) / COLS);
/** Shorter than this and the pond's search matches nearly everything. */
const MIN_QUERY = 2;

/** One request for one kind, as { rows, more }. */
async function readPage(api, type, query, from) {
  const q = query.trim();
  const searching = q.length >= MIN_QUERY;
  if (type === 'media') {
    const res = await api.get(searching
      ? `/media/search?q=${encodeURIComponent(q)}&limit=${PAGE}&offset=${from}`
      : `/media/gallery?limit=${PAGE}&offset=${from}&order=desc&sortBy=upload`);
    const items = res?.items || [];
    return { rows: items, more: items.length === PAGE, read: items.length };
  }
  if (type === 'note') {
    const res = await api.get(searching
      ? `/turtle/notes/search?q=${encodeURIComponent(q)}&limit=${PAGE}`
      : `/turtle/notes?limit=${PAGE}&offset=${from}`);
    const notes = res?.notes || [];
    return { rows: notes, more: !searching && notes.length === PAGE, read: notes.length };
  }
  const res = await api.get('/canvases');
  const rows = (res?.canvases || []).filter((x) => String(x.name || '').toLowerCase().includes(q.toLowerCase()));
  return { rows, more: false, read: rows.length };
}

function Tick({ on, theme }) {
  const c = theme.colors;
  return (
    <View style={[styles.tick, { borderColor: on ? c.primary : c.borderStrong || c.border, backgroundColor: on ? c.primary : 'transparent' }]}>
      {on ? <MaterialCommunityIcons name="check" size={14} color={c.background} /> : null}
    </View>
  );
}

export default function AddToBoardPage({
  board, startWith = 'media', api, theme, getFullUrl, topInset = 0, bottomInset = 0,
  /** (items) => Promise<string|null>: a sentence when something did not go through. */
  onAdd,
  onClose,
}) {
  const c = theme.colors;
  const [type, setType] = useState(startWith);
  const [query, setQuery] = useState('');
  const [rows, setRows] = useState([]);
  const [more, setMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [picked, setPicked] = useState(() => new Map());
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState(null);
  const seq = useRef(0);
  const offset = useRef(0);
  const reading = useRef(false);

  useHideDock(true);
  const close = useCallback(() => { if (!busy) onClose?.(); }, [busy, onClose]);
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => { close(); return true; });
    return () => sub.remove();
  }, [close]);

  const read = useCallback(async (reset) => {
    if (!reset && reading.current) return;
    const mine = ++seq.current;
    if (reset) offset.current = 0;
    reading.current = true;
    setLoading(true);
    setFailed(false);
    try {
      const got = await readPage(api, type, query, offset.current);
      if (seq.current !== mine) return; // a newer keystroke or kind owns the list
      offset.current += got.read;
      setRows((prev) => {
        const have = new Set(reset ? [] : prev.map((r) => String(r.id)));
        return [...(reset ? [] : prev), ...got.rows.filter((r) => !have.has(String(r.id)))];
      });
      setMore(got.more);
    } catch {
      if (seq.current === mine) setFailed(true);
    } finally {
      if (seq.current === mine) { reading.current = false; setLoading(false); }
    }
  }, [api, query, type]);

  useEffect(() => {
    const t = setTimeout(() => { read(true); }, query ? 220 : 0);
    return () => clearTimeout(t);
  }, [read, query]);

  const switchTo = (next) => {
    if (next === type) return;
    tapHaptic();
    seq.current += 1; // whatever is still on its way was for the other kind
    reading.current = false;
    setRows([]);
    setMore(false);
    setLoading(true);
    setType(next);
  };

  const toggle = useCallback((id) => {
    tapHaptic();
    setPicked((prev) => {
      const next = new Map(prev);
      const key = `${type}:${id}`;
      if (next.has(key)) next.delete(key);
      else if (next.size < MAX_PICK) next.set(key, { type, id: String(id) });
      return next;
    });
  }, [type]);

  const add = async () => {
    if (!picked.size || busy) return;
    setBusy(true);
    setProblem(null);
    const said = await onAdd([...picked.values()]);
    setBusy(false);
    notifyHaptic(said ? 'warning' : 'success');
    if (said) { setPicked(new Map()); setProblem(said); } else onClose?.();
  };

  const isPicked = (id) => picked.has(`${type}:${id}`);

  const drawMedia = ({ item }) => {
    const on = isPicked(item.id);
    const thumb = item.thumbnailUrl || (item.type === 'image' ? item.compressedUrl || item.rawUrl : null);
    return (
      <Pressable
        testID={`pick-${item.id}`}
        onPress={() => toggle(item.id)}
        accessibilityRole="imagebutton"
        accessibilityState={{ selected: on }}
        accessibilityLabel={item.originalName || 'Untitled'}
        style={({ pressed }) => [styles.cell, { backgroundColor: c.surfaceHighlight, opacity: pressed ? 0.6 : 1 }]}
      >
        {thumb ? (
          <Image source={{ uri: getFullUrl(thumb) }} style={StyleSheet.absoluteFillObject} contentFit="cover" recyclingKey={`pick:${item.id}`} />
        ) : (
          <View style={styles.cellFile}>
            <MaterialCommunityIcons name={item.type === 'audio' ? 'music-note-outline' : 'file-outline'} size={24} color={c.textSecondary} />
            <Text style={[styles.cellName, { color: c.textSecondary }]} numberOfLines={2}>{item.originalName || 'Untitled'}</Text>
          </View>
        )}
        {item.type === 'video' ? (
          <View style={styles.play}><MaterialCommunityIcons name="play" size={12} color="#fff" /></View>
        ) : null}
        {on ? <View style={styles.wash} pointerEvents="none" /> : null}
        {on ? <View style={styles.cellTick} pointerEvents="none"><Tick on theme={theme} /></View> : null}
      </Pressable>
    );
  };

  const drawRow = ({ item }) => {
    const on = isPicked(item.id);
    const label = type === 'note' ? (item.content || item.description || 'Empty note') : item.name;
    const sub = type === 'note'
      ? (item.created_at || item.createdAt ? new Date(item.created_at || item.createdAt).toLocaleDateString() : '')
      : `${(item.items || []).length} on it`;
    return (
      <Pressable
        testID={`pick-${item.id}`}
        onPress={() => toggle(item.id)}
        accessibilityRole="checkbox"
        accessibilityState={{ checked: on }}
        accessibilityLabel={String(label).slice(0, 120)}
        style={({ pressed }) => [styles.row, { opacity: pressed ? 0.6 : 1 }]}
      >
        <View style={styles.rowBody}>
          <Text style={{ fontSize: 15, lineHeight: 20, color: c.textPrimary }} numberOfLines={2}>{label}</Text>
          {sub ? <Text style={{ fontSize: 12, marginTop: 2, color: c.textSecondary }} numberOfLines={1}>{sub}</Text> : null}
        </View>
        <Tick on={on} theme={theme} />
      </Pressable>
    );
  };

  return (
    <View style={[styles.page, { backgroundColor: c.background, paddingTop: topInset }]} testID="add-to-board">
      <View style={styles.head}>
        <ActionButton onPress={close} hitSlop={8} style={styles.key} accessibilityRole="button" accessibilityLabel="Close without adding">
          <MaterialCommunityIcons name="close" size={24} color={c.textPrimary} />
        </ActionButton>
        <Text style={[styles.title, { color: c.textPrimary }]} numberOfLines={1}>{`Add to ${board.album}`}</Text>
        <ActionButton
          testID="add-to-board-confirm"
          haptic="medium"
          onPress={add}
          disabled={!picked.size || busy}
          accessibilityRole="button"
          accessibilityLabel={picked.size ? `Add ${picked.size}` : 'Add, choose something first'}
          accessibilityState={{ disabled: !picked.size || busy }}
          style={[styles.add, { backgroundColor: picked.size ? c.primary : c.surfaceHighlight }]}
        >
          {busy
            ? <ActivityIndicator size="small" color={c.background} />
            : <Text style={{ fontSize: 14, fontWeight: '600', color: picked.size ? c.background : c.textSecondary }}>{picked.size ? `Add ${picked.size}` : 'Add'}</Text>}
        </ActionButton>
      </View>
      <View style={insetRule(theme)} />

      <View style={[styles.search, { backgroundColor: c.surfaceElevated }]}>
        <MaterialCommunityIcons name="magnify" size={18} color={c.textSecondary} />
        <AppTextInput
          value={query}
          onChangeText={setQuery}
          placeholder={`Search your ${TYPE_LABEL[type].toLowerCase()}`}
          placeholderTextColor={c.textMuted}
          accessibilityLabel={`Search your ${TYPE_LABEL[type].toLowerCase()}`}
          autoCorrect={false}
          returnKeyType="search"
          style={[styles.searchInput, { color: c.textPrimary }]}
        />
      </View>
      <BoardPills theme={theme} value={type} onChange={switchTo} />
      {problem ? <Text style={[styles.problem, { color: c.textPrimary }]}>{problem}</Text> : null}

      {failed && !rows.length ? (
        <View style={styles.empty}>
          <Text style={{ fontSize: 14, color: c.textSecondary, textAlign: 'center' }}>Could not read your library.</Text>
          <ActionButton onPress={() => read(true)} style={[styles.add, { backgroundColor: c.primary }]} accessibilityRole="button" accessibilityLabel="Try again">
            <Text style={{ fontSize: 14, fontWeight: '600', color: c.background }}>Try again</Text>
          </ActionButton>
        </View>
      ) : (
        <FlatList {...SCROLL_INDICATOR}
          // A FlatList cannot change its column count while mounted.
          key={type}
          data={rows}
          keyExtractor={(item) => String(item.id)}
          numColumns={type === 'media' ? COLS : 1}
          columnWrapperStyle={type === 'media' ? { gap: GAP, marginBottom: GAP } : undefined}
          contentContainerStyle={{ paddingBottom: bottomInset + 24 }}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          automaticallyAdjustKeyboardInsets
          renderItem={type === 'media' ? drawMedia : drawRow}
          onEndReachedThreshold={0.6}
          onEndReached={() => { if (more) read(false); }}
          ListEmptyComponent={loading ? null : (
            <Text style={[styles.none, { color: c.textSecondary }]}>{query.trim() ? 'Nothing matches.' : 'Nothing here yet.'}</Text>
          )}
          ListFooterComponent={loading ? <ActivityIndicator style={{ marginVertical: 20 }} color={c.textSecondary} /> : null}
        />
      )}
    </View>
  );
}

/** The three kinds of thing a board holds, one lit. Shared with SharedBoardPage. */
export function BoardPills({ theme, value, onChange, counts }) {
  const c = theme.colors;
  return (
    <View style={styles.pills} accessibilityRole="tablist">
      {ITEM_TYPES.map((t) => {
        const on = t === value;
        const n = counts?.[t];
        return (
          <Pressable
            key={t}
            testID={`board-pill-${t}`}
            onPress={() => onChange(t)}
            hitSlop={{ top: 6, bottom: 6 }}
            accessibilityRole="tab"
            accessibilityState={{ selected: on }}
            accessibilityLabel={n == null ? TYPE_LABEL[t] : `${TYPE_LABEL[t]}, ${n}`}
            style={({ pressed }) => [styles.pill, {
              opacity: pressed ? 0.6 : 1,
              borderColor: on ? c.primary : c.borderStrong || c.border,
              backgroundColor: on ? c.primary : 'transparent',
            }]}
          >
            <Text style={{ fontSize: 13, fontWeight: '600', color: on ? c.background : c.textPrimary }} numberOfLines={1}>
              {n ? `${TYPE_LABEL[t]} ${n}` : TYPE_LABEL[t]}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  page: { ...StyleSheet.absoluteFillObject, zIndex: 60, elevation: 60 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 8, paddingBottom: 8 },
  key: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  title: { flex: 1, minWidth: 0, fontSize: 17, fontWeight: '600' },
  add: { minWidth: 72, height: 36, borderRadius: 18, paddingHorizontal: 14, alignItems: 'center', justifyContent: 'center' },
  search: { flexDirection: 'row', alignItems: 'center', gap: 8, height: 40, borderRadius: 20, paddingHorizontal: 14, marginHorizontal: 16, marginTop: 12 },
  searchInput: { ...INPUT_FIELD, flex: 1, minWidth: 0, fontSize: 15 },
  pills: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingHorizontal: 16, paddingVertical: 12 },
  pill: { height: 32, borderRadius: 16, borderWidth: StyleSheet.hairlineWidth, paddingHorizontal: 12, alignItems: 'center', justifyContent: 'center', flexShrink: 1 },
  problem: { fontSize: 13, lineHeight: 18, paddingHorizontal: 16, paddingBottom: 10 },
  cell: { width: CELL, height: CELL, overflow: 'hidden' },
  cellFile: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 6, padding: 8 },
  cellName: { fontSize: 11, textAlign: 'center' },
  play: { position: 'absolute', left: 6, bottom: 6, width: 20, height: 20, borderRadius: 10, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(0,0,0,0.55)' },
  wash: { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(0,0,0,0.35)' },
  cellTick: { position: 'absolute', top: 6, right: 6 },
  tick: { width: 22, height: 22, borderRadius: 11, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 56, paddingHorizontal: 16, paddingVertical: 10 },
  rowBody: { flex: 1, minWidth: 0 },
  empty: { alignItems: 'center', gap: 14, paddingTop: 48, paddingHorizontal: 28 },
  none: { fontSize: 14, textAlign: 'center', paddingTop: 48 },
});
