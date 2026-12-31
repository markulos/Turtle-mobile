/**
 * FolderPage — one level of the Files tree, pushed as an EdgeSwipePage
 * overlay (a subfolder pushes another; the left-edge swipe pops). Header:
 * back chevron, breadcrumb (Files › … › Parent › Name), ⋯. Body: subfolder
 * discs, then documents as rows and media as a three-column thumb grid.
 * Long-press → select mode → Move · Tag · Delete, all optimistic.
 *
 * PINNING happens from three places here, because three different things are
 * being pinned: a subfolder from its long-press sheet, one document from its
 * peek, and any selection — photos and video included — from the select bar.
 * The shelf they land on is the Files ROOT's (see FilesVault), and the list is
 * the account's, so a pin made here is at the top of the desktop's Files tab
 * too. See utils/pinnedFiles.
 *
 * ── THE WHOLE FOLDER, A CHUNK AT A TIME ──────────────────────────────────
 *
 * Mark, 2026-12-09: the phone showed "Showing the first 200 of 543" and there
 * was no way past it. `useFolderData` pages now; this is the half that decides
 * WHEN to ask, and the rule is the web's (useLoadAhead): a scroll near the end
 * asks, and the chunk that just landed re-checks without waiting for another
 * scroll. That second trigger is not a nicety — a chunk filtered to nothing by
 * the in-folder search leaves the end of the list already in view and nothing
 * will ever scroll again. It is also the trap: unprompted, it would walk a
 * folder of twenty thousand on its own, so the chain gets a BUDGET and a real
 * scroll refills it. When the budget runs out the footer's "Show more" is the
 * way on, which is why that key is never conditional on the budget.
 *
 * ── AND THE GRID HAD TO BE VIRTUALISED FIRST ─────────────────────────────
 *
 * Every photo used to be drawn inside `ListFooterComponent` — one flat-wrapped
 * View of all of them. A FlatList does not virtualise its footer: 200 tiles
 * and 200 decoded thumbnails were mounted whether or not any of them was on
 * screen, which is most of why opening a big folder stuttered. Paging on top
 * of that would have made every chunk permanently more expensive than the last.
 *
 * So the media rows ARE the list's data now (three to a row, beside the
 * document rows), the footer is just the notices, and the tiles carry the
 * Photos tab's own recycling props — `recyclingKey` so a reused cell drops the
 * previous texture instead of showing it under the new one, and the blurhash
 * as the placeholder it fades up from.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Alert, FlatList, Pressable, RefreshControl, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { Image } from 'expo-image';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import EdgeSwipePage from '../EdgeSwipePage';
import { ActionButton } from '../../../../components/ActionButton';
import { tapHaptic, impactHaptic, notifyHaptic } from '../../../../utils/haptics';
import useFolderData from './useFolderData';
import useFolderShares from './useFolderShares';
import FolderTile from './FolderTile';
import DocumentRow from './DocumentRow';
import { FolderNameSheet, FolderPickerSheet, FilesSortSheet, FolderActionsSheet } from './FolderSheets';
// The same sheet a board uses — pond members, and public links. See VaultShareSheet.
import VaultShareSheet from '../VaultShareSheet';
import { openDocument } from './documentOpen';
import PdfViewer, { canRenderPdf } from './PdfViewer';
import DocxViewer from './DocxViewer';
import { isDocx } from '../../../../utils/docx';
import DocumentPeek from './DocumentPeek';
import { collapseCrumbs, gridCellSize, isDocument, isPdf, messageOf, pictureOf, sortFolderItems } from './filesUtils';
import { buildFolderRows, useChunkChain } from './folderList';
import VideoTranscribeSheet from './VideoTranscribeSheet';
import TranscriptionPanel from '../../../../components/TranscriptionPanel';
import { useServer } from '../../../../context/ServerContext';
import { getCapabilities } from '../../../../services/transcriptions';
import { startVideoTranscription } from '../../../../services/videoTranscribeRun';
import { isVideoItem } from '../../../../utils/videoTranscribe';
import { SCROLL_INDICATOR } from '../../../../utils/scrollIndicator';
import {
  MAX_PINNED, hasPin, toggleFilePin, toggleFolderPin, usePinnedFiles,
} from '../../../../utils/pinnedFiles';

const GRID_COLS = 3;
const GAP = 2;
// Shared with styles.gridRow's paddingHorizontal, so the cell arithmetic and
// the container it has to fit inside cannot drift apart.
const GRID_PAD = 16;
// Shared with the header's own paddingTop and the ⋯ menu's top offset below,
// so the menu derives from one source instead of duplicating styles.header's
// minHeight/paddingBottom as separate literals (L71).
const HEADER_TOP_PAD = 6;
const MENU_TOP_GAP = 4;

export default function FolderPage({ visible, parent, onClose, onOpenFolder, onOpenMedia, onBulkTag, onUploadHere, onAddFromStorage, getFullUrl, base, theme, topInset = 0, bottomInset = 0 }) {
  const c = theme.colors;
  const danger = c.accentError || '#e5484d';
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const [sort, setSort] = useState('date');
  const [order, setOrder] = useState('desc');
  const [query, setQuery] = useState('');
  const {
    data, loading, loadingMore, error, moreError,
    refresh, loadMore,
    createFolder, renameFolder, moveFolder, deleteFolder, moveItems, removeItems,
  } = useFolderData(parent, { sort, order });
  // The same mark the root grid carries, so a folder does not stop looking
  // shared the moment you step inside the one holding it.
  const { sharedCount } = useFolderShares();
  const [selected, setSelected] = useState(() => new Set());
  const selectMode = selected.size > 0;
  // null | { kind: 'new'|'rename'|'move-items'|'move-folder'|'sort'|'actions'|'share'|'delete-target', folder?, error? }
  const [sheet, setSheet] = useState(null);
  const [menuOpen, setMenuOpen] = useState(false);
  // The document the in-app PDF viewer is showing, or null. A pushed page over
  // this one, so the left-edge swipe pops the reader before the folder.
  const [viewing, setViewing] = useState(null);
  // The Word document being read, beside the PDF being viewed. Two states
  // rather than one tagged union: the two viewers mount independently and
  // a single slot would make "which one" a thing to get wrong.
  const [reading, setReading] = useState(null);
  // The document being peeked at (long-press), or null.
  const [peek, setPeek] = useState(null);
  const [progress, setProgress] = useState({}); // id → 0..1
  const [refreshing, setRefreshing] = useState(false);
  const busyRef = useRef(false);

  // ── Transcribing a video ──────────────────────────────────────────────────
  // What the pond can do is asked for ONCE, and only after someone has tapped
  // a video's badge: a folder of photos should cost no extra request, and the
  // answer decides whether "keep the audio as well" is even offered.
  // getBaseUrl is for the share sheet's avatars, exactly as MediaGallery passes it.
  const { api, getBaseUrl } = useServer();
  const [capabilities, setCapabilities] = useState(null);
  const [transcribeOpen, setTranscribeOpen] = useState(false);
  const askedCaps = useRef(false);
  useEffect(() => {
    if (sheet?.kind !== 'transcribe' || askedCaps.current) return;
    askedCaps.current = true;
    let alive = true;
    getCapabilities(api)
      .then((caps) => { if (alive) setCapabilities(caps); })
      // A pond that predates transcription answers 404 here; the sheet then
      // reads it as "cannot", which is exactly right.
      .catch(() => { if (alive) setCapabilities({}); });
    return () => { alive = false; };
  }, [api, sheet]);

  const beginTranscribe = useCallback((mode) => {
    const item = sheet?.item;
    setSheet(null);
    if (!item) return;
    startVideoTranscription(api, {
      item,
      mode,
      // The pond's own defaults. The Transcribe page below is where model and
      // speakers are chosen for a run started there; a tap on a video asks
      // for a transcript, not for a form.
      options: {},
      // The track lands in THIS folder, so the listing is now one row short.
      onTrackSaved: () => { refresh(); },
    });
    setTranscribeOpen(true);
  }, [api, sheet, refresh]);

  const isUnfiled = parent === 'unfiled';
  const folderId = data?.folder?.id || null;
  const crumbs = useMemo(() => collapseCrumbs([{ id: 'root', name: 'Files' }, ...(data?.path || [])], 4), [data]);
  const items = useMemo(() => {
    const q = query.trim().toLowerCase();
    const all = sortFolderItems(data?.items || [], sort, order);
    return q ? all.filter((i) => String(i.originalName || i.filename || '').toLowerCase().includes(q)) : all;
  }, [data, sort, order, query]);
  // The unfiltered page size, for the truncation footer below — `items` is
  // query-filtered, so gating/printing off it made an in-folder search claim
  // a false "showing the first N" truncation.
  const pageCount = (data?.items || []).length;
  const docs = useMemo(() => items.filter(isDocument), [items]);
  const media = useMemo(() => items.filter((i) => !isDocument(i)), [items]);
  const thumbOf = useCallback((i) => (pictureOf(i) ? getFullUrl(pictureOf(i)) : null), [getFullUrl]);

  const toggle = useCallback((id) => { setMenuOpen(false); setSelected((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; }); }, []);
  const clearSelection = useCallback(() => setSelected(new Set()), []);
  // M3: the header Back chevron must behave exactly like the left-edge swipe
  // (EdgeSwipePage's onClose below) — in select mode it clears the selection
  // and stays on the page; only otherwise does it actually pop the page.
  const handleBack = useCallback(() => { if (selectMode) { clearSelection(); return; } onClose(); }, [selectMode, clearSelection, onClose]);
  const selectedItems = useMemo(() => items.filter((i) => selected.has(i.id)), [items, selected]);

  // A PDF and a .docx open IN the app — each viewer does its own download
  // and shows its own progress, so the row's hairline bar is not started for
  // them. Everything else still goes out to the system share sheet, and so
  // does a PDF in a binary with no renderer in it, which is exactly where
  // these opened before the viewers existed.
  //
  // A .DOC — the old binary format — is NOT one of them: it is a compound
  // file of undocumented records rather than a zip of XML, and pretending to
  // read it would be worse than handing it to something that can.
  // Out to the OS: Quick Look, Open in …, print, mark up. The peek's Share key
  // and every non-PDF tap land here.
  const shareOut = useCallback(async (item) => {
    if (!item || busyRef.current) return;
    busyRef.current = true;
    try {
      await openDocument(item, { getFullUrl, onProgress: (p) => setProgress((m) => ({ ...m, [item.id]: p })) });
    } catch (e) {
      notifyHaptic('error');
      Alert.alert('Could not open', messageOf(e));
    } finally {
      busyRef.current = false;
      setProgress((m) => { const n = { ...m }; delete n[item.id]; return n; });
    }
  }, [getFullUrl]);

  const open = useCallback(async (item) => {
    if (busyRef.current) return;
    if (isPdf(item) && canRenderPdf()) { setViewing(item); return; }
    if (isDocx(item)) { setReading(item); return; }
    await shareOut(item);
  }, [shareOut]);

  const fail = useCallback((e) => { notifyHaptic('error'); Alert.alert('Not saved', messageOf(e)); }, []);

  const submitName = useCallback(async (name) => {
    try {
      if (sheet?.kind === 'new') await createFolder(name);
      else if (sheet?.kind === 'rename') await renameFolder(sheet.folder.id, name);
      setSheet(null);
      notifyHaptic('success');
    } catch (e) { setSheet((s) => (s ? { ...s, error: messageOf(e) } : s)); }
  }, [sheet, createFolder, renameFolder]);

  const pickTarget = useCallback(async (target) => {
    const dest = target.id === 'unfiled' ? null : target.id;
    const current = sheet;
    setSheet(null);
    try {
      if (current?.kind === 'move-items') { const ids = Array.from(selected); clearSelection(); await moveItems(ids, dest); }
      else if (current?.kind === 'move-folder') await moveFolder(current.folder.id, dest);
      else if (current?.kind === 'delete-target') await deleteFolder(current.folder.id, target.id === 'unfiled' ? 'unfiled' : target.id);
      notifyHaptic('success');
    } catch (e) { fail(e); }
  }, [sheet, selected, clearSelection, moveItems, moveFolder, deleteFolder, fail]);

  const askDelete = useCallback((folder) => {
    setSheet(null);
    if (!folder.itemCount && !folder.folderCount) { deleteFolder(folder.id).then(() => notifyHaptic('success')).catch(fail); return; }
    Alert.alert(`Delete ${folder.name}?`, `It holds ${folder.itemCount} item${folder.itemCount === 1 ? '' : 's'} and ${folder.folderCount} folder${folder.folderCount === 1 ? '' : 's'}. Where should they go?`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Move contents to…', onPress: () => setSheet({ kind: 'delete-target', folder }) },
    ]);
  }, [deleteFolder, fail]);

  // ── Pinning ───────────────────────────────────────────────────────────────
  // The account's list, so this re-renders when the desktop changes it too.
  const pins = usePinnedFiles();
  const atCap = useCallback((kind) => {
    notifyHaptic('warning');
    Alert.alert(
      `That is ${MAX_PINNED} pinned ${kind}`,
      `Unpin one from the top of the Files tab to pin another.`,
    );
  }, []);

  const pinFolder = useCallback(async (folder) => {
    setSheet(null);
    if (await toggleFolderPin({ id: folder.id, name: folder.name }, api)) notifyHaptic('success');
    else atCap('folders');
  }, [api, atCap]);

  /** True only when EVERY file selected is already pinned — see pinSelected. */
  const selectionPinned = selectedItems.length > 0
    && selectedItems.every((i) => hasPin(pins.files, i.id));

  /**
   * Pin the selection, or unpin it — ONE decision for the whole set. A
   * per-file toggle on a mixed selection would unpin half of it in the tap
   * that was meant to pin the rest.
   *
   * The cap is reported once, however many were refused: five alerts in a row
   * for one tap is worse than the thing it is warning about.
   */
  const pinSelected = useCallback(async () => {
    const picked = selectedItems;
    if (picked.length === 0) return;
    let refused = 0;
    for (const item of picked) {
      const already = hasPin(pins.files, item.id);
      // Unpinning: act on the ones that ARE pinned. Pinning: act on the ones
      // that are not. Either way, half the set is already where it should be.
      if (selectionPinned === already) {
        const ok = await toggleFilePin(
          { id: String(item.id), name: String(item.originalName || item.filename || '') },
          api,
        );
        if (!ok) refused += 1;
      }
    }
    clearSelection();
    if (refused > 0) atCap('files');
    else notifyHaptic('success');
  }, [selectedItems, selectionPinned, pins.files, api, clearSelection, atCap]);

  const deleteSelected = useCallback(() => {
    const ids = Array.from(selected);
    Alert.alert(`Delete ${ids.length} item${ids.length === 1 ? '' : 's'}?`, 'This removes them from Turtle.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: () => { clearSelection(); removeItems(ids).then(() => notifyHaptic('success')).catch(fail); } },
    ]);
  }, [selected, clearSelection, removeItems, fail]);

  const cellW = gridCellSize(width, { cols: GRID_COLS, gap: GAP, padding: GRID_PAD });

  /** The documents as rows, then the photos three to a row — see folderList. */
  const rows = useMemo(() => buildFolderRows(docs, media, GRID_COLS), [docs, media]);

  // ── Asking for the next chunk ─────────────────────────────────────────────
  // `moreError` is in the gate on purpose: an auto-loader pointed at a request
  // that is failing is a request per scroll frame. The footer's Try again is
  // the only thing that asks after that, and a person pressed it.
  const { onEndReached, onScrollBeginDrag, onEndReachedThreshold, loadNow: loadMoreNow } = useChunkChain({
    canLoad: !!data?.pagination?.hasMore && !loadingMore && !moreError && !loading,
    load: loadMore,
    resetOn: `${parent}|${sort}|${order}`,
  });

  const renderRow = useCallback(({ item: row }) => {
    if (row.kind === 'doc') {
      const it = row.item;
      return (
        // Long-press PEEKS rather than selects — the picture is the thing you
        // reach for far more often than a bulk operation, and Select is one
        // tap away inside the peek. Once you are already in select mode it
        // toggles, because that is the only thing a long-press could mean.
        <DocumentRow item={it} theme={theme} thumbUri={thumbOf(it)} selectMode={selectMode} selected={selected.has(it.id)} progress={progress[it.id] ?? null}
          pinned={hasPin(pins.files, it.id)}
          onPress={() => (selectMode ? toggle(it.id) : open(it))}
          onLongPress={() => { impactHaptic('medium'); if (selectMode) toggle(it.id); else { setMenuOpen(false); setPeek(it); } }}
          testID={`row-${it.id}`} />
      );
    }
    if (row.kind === 'mediaLabel') {
      return <Text style={[styles.section, { color: c.textMuted }]}>PHOTOS & VIDEOS · {row.count}</Text>;
    }
    return (
      <View style={styles.gridRow}>
        {row.items.map((m) => (
          <Pressable key={m.id} delayPressIn={0} onPressIn={tapHaptic} onPress={() => (selectMode ? toggle(m.id) : onOpenMedia(media, m))} onLongPress={() => { impactHaptic('medium'); toggle(m.id); }}
            accessibilityRole="button" accessibilityLabel={`${selectMode ? (selected.has(m.id) ? 'Deselect' : 'Select') : 'Open'} photo ${m.originalName || m.filename || ''}`}
            testID={`media-${m.id}`}
            style={({ pressed }) => [{ width: cellW, height: cellW, backgroundColor: c.surface, opacity: pressed ? 0.6 : 1 }]}>
            {/* The Photos tab's own tile props. `recyclingKey` is the one that
                matters now the rows recycle: without it a reused cell keeps
                the previous photo's texture until the new one decodes, so the
                grid flashes the wrong pictures as you scroll. */}
            {thumbOf(m) ? (
              <Image
                source={{ uri: thumbOf(m) }}
                style={StyleSheet.absoluteFill}
                contentFit="cover"
                recyclingKey={String(m.id)}
                transition={120}
                cachePolicy="memory-disk"
                placeholder={m.blurhash ? { blurhash: m.blurhash } : null}
                placeholderContentFit="cover"
              />
            ) : null}
            {m.type === 'video' && <View style={styles.play}><Icon name="play" size={16} color="#fff" /></View>}
            {/* Drawn on the tile, not hidden behind a long-press: a long
                press here already means "select", and "get me the words out
                of this" is a reason to open a folder of recordings at all. */}
            {isVideoItem(m) && !selectMode && (
              <Pressable
                onPressIn={tapHaptic}
                onPress={() => setSheet({ kind: 'transcribe', item: m })}
                hitSlop={8}
                accessibilityRole="button"
                accessibilityLabel={`Transcribe ${m.originalName || m.filename || 'this video'}`}
                testID={`transcribe-${m.id}`}
                style={({ pressed }) => [styles.transcribe, { opacity: pressed ? 0.6 : 1 }]}
              >
                <Icon name="text-box-outline" size={15} color="#fff" />
              </Pressable>
            )}
            {selectMode && <View style={styles.check}><Icon name={selected.has(m.id) ? 'check-circle' : 'checkbox-blank-circle-outline'} size={22} color="#fff" /></View>}
          </Pressable>
        ))}
      </View>
    );
  }, [c, cellW, media, open, onOpenMedia, pins.files, progress, selectMode, selected, theme, thumbOf, toggle]);

  const header = (
    <View>
      {!!data?.folders?.length && (
        <View style={styles.discs}>
          {data.folders.map((f) => (
            <FolderTile key={f.id} name={f.name} covers={f.covers} count={f.itemCount} base={base} theme={theme} pending={!!f.pending}
              sharedWith={sharedCount(f.id)}
              pinned={hasPin(pins.folders, f.id)}
              onPress={() => onOpenFolder(f)} onLongPress={() => { impactHaptic('medium'); setSheet({ kind: 'actions', folder: f }); }} testID={`disc-${f.id}`} />
          ))}
        </View>
      )}
      {docs.length > 0 && <Text style={[styles.section, { color: c.textMuted }]}>FILES · {docs.length}</Text>}
    </View>
  );
  const footer = (
    <View style={{ paddingBottom: Math.max(insets.bottom, bottomInset) + (selectMode ? 88 : 24) }}>
      {/* ── The rest of the folder ────────────────────────────────────────
          The chunk on its way, the one that did not make it, or the way to
          ask for the next one by hand.

          "Show more" is drawn whenever there IS more and nothing is in
          flight — never gated on the auto-loader's budget. The budget exists
          to stop the page walking a huge folder unprompted; when it runs out
          the reader still has to be left a way on. */}
      {!!moreError && (
        <View style={styles.moreBox}>
          <Text style={[styles.capNotice, { color: danger }]} numberOfLines={3}>{moreError}</Text>
          <Pressable onPress={loadMoreNow} onPressIn={tapHaptic} accessibilityRole="button" accessibilityLabel="Try loading the rest of this folder again"
            testID="folder-more-retry"
            style={({ pressed }) => [styles.moreBtn, { borderColor: c.border, opacity: pressed ? 0.6 : 1 }]}>
            <Text style={[styles.moreLabel, { color: c.textPrimary }]}>Try again</Text>
          </Pressable>
        </View>
      )}
      {!moreError && loadingMore && (
        <ActivityIndicator style={styles.moreSpinner} color={c.textSecondary} testID="folder-more-spinner" />
      )}
      {!moreError && !loadingMore && !!data?.pagination?.hasMore && (
        <View style={styles.moreBox}>
          <Pressable onPress={loadMoreNow} onPressIn={tapHaptic} accessibilityRole="button" accessibilityLabel="Show more of this folder"
            testID="folder-show-more"
            style={({ pressed }) => [styles.moreBtn, { borderColor: c.border, opacity: pressed ? 0.6 : 1 }]}>
            <Text style={[styles.moreLabel, { color: c.textPrimary }]}>Show more</Text>
          </Pressable>
          {/* A count, not a cap. It used to read "Showing the first 200 of
              543" with nothing to do about it; now it is just where you are. */}
          <Text style={[styles.capNotice, { color: c.textMuted }]}>{`${pageCount} of ${data.pagination.total}`}</Text>
        </View>
      )}
      {/* A search only sees what has been loaded, and saying so is the
          difference between "no such file" and "not yet". */}
      {!!query.trim() && !!data?.pagination?.hasMore && (
        <Text style={[styles.capNotice, { color: c.textMuted }]}>{`Searching the ${pageCount} loaded so far.`}</Text>
      )}
      {data && items.length === 0 && !data.folders?.length && (
        <Text style={[styles.empty, { color: c.textMuted }]}>{query ? 'Nothing matches.' : 'Nothing here yet.'}</Text>
      )}
      {!!error && <Text style={[styles.empty, { color: danger }]}>{error}</Text>}
    </View>
  );

  // `!viewing` and `!transcribeOpen` join the page's swipe guard below for
  // the same reason `!sheet` is there: the PDF reader and the Transcribe page
  // are in-tree overlays, so without them a left-edge swipe meant for one of
  // those would close this folder out from under it.
  return (
    <EdgeSwipePage overlay visible={visible} onClose={handleBack} swipeEnabled={!sheet && !selectMode && !viewing && !transcribeOpen}>
      <View style={[styles.page, { backgroundColor: c.background, paddingTop: topInset }]}>
        <View style={[styles.header, { paddingTop: insets.top + HEADER_TOP_PAD }]}>
          <Pressable onPress={handleBack} onPressIn={tapHaptic} hitSlop={10} accessibilityRole="button" accessibilityLabel="Back" style={({ pressed }) => [styles.iconBtn, { opacity: pressed ? 0.6 : 1 }]}>
            <Icon name="chevron-left" size={28} color={c.textPrimary} />
          </Pressable>
          <View style={styles.crumbs}>
            {crumbs.map((cr, i) => (
              <React.Fragment key={`${cr.id}-${i}`}>
                {i > 0 && <Text style={[styles.crumbSep, { color: c.textMuted }]}>›</Text>}
                <Text style={[i === crumbs.length - 1 ? styles.crumbTail : styles.crumb, { color: i === crumbs.length - 1 ? c.textPrimary : c.textSecondary }]} numberOfLines={1}>{cr.name}</Text>
              </React.Fragment>
            ))}
          </View>
          <Pressable onPress={() => setMenuOpen((v) => !v)} onPressIn={tapHaptic} hitSlop={10} accessibilityRole="button" accessibilityLabel="More actions" style={({ pressed }) => [styles.iconBtn, { opacity: pressed ? 0.6 : 1 }]}>
            <Icon name="dots-horizontal" size={24} color={c.textPrimary} />
          </Pressable>
        </View>
        {menuOpen && (
          <View style={[styles.menu, { top: insets.top + HEADER_TOP_PAD + styles.header.minHeight + styles.header.paddingBottom + MENU_TOP_GAP, backgroundColor: c.surfaceElevated || c.surface, borderColor: c.border }]}>
            {!isUnfiled && <MenuRow icon="folder-plus-outline" label="New folder" theme={theme} onPress={() => { setMenuOpen(false); setSheet({ kind: 'new' }); }} />}
            {/* Two sources, named by where they READ from rather than one
                "Upload here" that silently meant the camera roll. The photo
                picker cannot see a PDF or anything in Downloads — which is
                most of what a Files folder holds — so the storage row is not
                a convenience, it is the only way to put a document in from
                the phone without going out to another app's share sheet. */}
            {!isUnfiled && <MenuRow icon="image-multiple-outline" label="Add photos & videos" theme={theme} onPress={() => { setMenuOpen(false); onUploadHere(folderId); }} />}
            {!isUnfiled && <MenuRow icon="folder-open-outline" label="Add from phone storage" theme={theme} onPress={() => { setMenuOpen(false); onAddFromStorage?.({ id: folderId, name: data?.folder?.name || 'this folder' }); }} />}
            {/* The folder you are STANDING IN. A long-press on a tile shares a
                child, which is both undiscoverable on its own and no use for
                this one — and Unfiled is not a folder anybody can be given, so
                there is no row to pin a share to there. */}
            {!isUnfiled && data?.folder && (
              <MenuRow icon="share-variant-outline" label="Share this folder" theme={theme} onPress={() => { setMenuOpen(false); setSheet({ kind: 'share', folder: { id: data.folder.id, name: data.folder.name } }); }} />
            )}
            <MenuRow icon="sort" label="Sort & search" theme={theme} onPress={() => { setMenuOpen(false); setSheet({ kind: 'sort' }); }} />
            {items.length > 0 && <MenuRow icon="checkbox-multiple-marked-circle-outline" label="Select" theme={theme} onPress={() => { setMenuOpen(false); setSelected(new Set([items[0].id])); }} />}
          </View>
        )}
        {loading && !data ? <ActivityIndicator style={{ marginTop: 40 }} color={c.textSecondary} /> : (
          <FlatList
            testID="folder-list"
            data={rows}
            keyExtractor={(r) => r.key}
            renderItem={renderRow}
            ListHeaderComponent={header}
            ListFooterComponent={footer}
            onEndReached={onEndReached}
            onEndReachedThreshold={onEndReachedThreshold}
            onScrollBeginDrag={onScrollBeginDrag}
            // No `removeClippedSubviews` here on purpose. It is the obvious
            // next lever and it has a long history of blanking cells on iOS,
            // which is not a thing this box can test. Virtualising the rows is
            // where the win was anyway — they were not being virtualised at
            // all. Worth trying on a phone, not worth guessing at.
            refreshControl={<RefreshControl refreshing={refreshing} onRefresh={async () => { setRefreshing(true); try { await refresh(); } finally { setRefreshing(false); } }} tintColor={c.textSecondary} />}
            keyboardDismissMode="on-drag"
            keyboardShouldPersistTaps="handled"
            {...SCROLL_INDICATOR}
            indicatorStyle={theme.mode === 'dark' ? 'white' : 'default'}
          />
        )}
        {selectMode && (
          <View style={[styles.bar, { backgroundColor: c.surfaceElevated || c.surface, borderTopColor: c.border, paddingBottom: Math.max(insets.bottom, bottomInset) + 8 }]}>
            <Text style={[styles.barCount, { color: c.textPrimary }]} numberOfLines={1}>{selected.size} selected</Text>
            {/* The only way to pin a PHOTO or a video: the peek behind a
                long-press is for documents, and here a long-press already
                means select. One tap for the whole selection, which is also
                how you pin a folder's worth of files at once. */}
            <ActionButton
              haptic="light"
              accessibilityLabel={selectionPinned ? 'Unpin selection from Files' : 'Pin selection to Files'}
              onPress={() => { void pinSelected(); }}
              style={styles.barBtn}
            >
              <Icon name={selectionPinned ? 'pin-off-outline' : 'pin-outline'} size={22} color={c.textPrimary} />
              <Text style={[styles.barLabel, { color: c.textPrimary }]} numberOfLines={1}>{selectionPinned ? 'Unpin' : 'Pin'}</Text>
            </ActionButton>
            <ActionButton haptic="light" accessibilityLabel="Move selection" onPress={() => setSheet({ kind: 'move-items' })} style={styles.barBtn}><Icon name="folder-move-outline" size={22} color={c.textPrimary} /><Text style={[styles.barLabel, { color: c.textPrimary }]} numberOfLines={1}>Move</Text></ActionButton>
            <ActionButton haptic="light" accessibilityLabel="Tag selection" onPress={() => onBulkTag(selectedItems)} style={styles.barBtn}><Icon name="tag-outline" size={22} color={c.textPrimary} /><Text style={[styles.barLabel, { color: c.textPrimary }]} numberOfLines={1}>Tag</Text></ActionButton>
            <ActionButton haptic="warning" accessibilityLabel="Delete selection" onPress={deleteSelected} style={styles.barBtn}><Icon name="trash-can-outline" size={22} color={danger} /><Text style={[styles.barLabel, { color: danger }]} numberOfLines={1}>Delete</Text></ActionButton>
            <ActionButton accessibilityLabel="Cancel selection" onPress={clearSelection} style={styles.barBtn}><Icon name="close" size={22} color={c.textSecondary} /><Text style={[styles.barLabel, { color: c.textSecondary }]} numberOfLines={1}>Cancel</Text></ActionButton>
          </View>
        )}
        {sheet?.kind === 'new' && <FolderNameSheet title="New folder" doneLabel="Create" error={sheet.error} onSubmit={submitName} onClose={() => setSheet(null)} theme={theme} bottomInset={bottomInset} />}
        {sheet?.kind === 'rename' && <FolderNameSheet title="Rename folder" doneLabel="Save" initial={sheet.folder.name} error={sheet.error} onSubmit={submitName} onClose={() => setSheet(null)} theme={theme} bottomInset={bottomInset} />}
        {(sheet?.kind === 'move-items' || sheet?.kind === 'move-folder' || sheet?.kind === 'delete-target') && (
          <FolderPickerSheet title={sheet.kind === 'delete-target' ? 'Move contents to' : 'Move to'} exclude={sheet.folder ? [sheet.folder.id] : []} onPick={pickTarget} onClose={() => setSheet(null)} theme={theme} bottomInset={bottomInset} base={base} />
        )}
        {sheet?.kind === 'sort' && <FilesSortSheet sort={sort} order={order} query={query} onChange={({ sort: s, order: o, query: q }) => { setSort(s); setOrder(o); setQuery(q); }} onClose={() => setSheet(null)} theme={theme} bottomInset={bottomInset} />}
        {sheet?.kind === 'actions' && (
          <FolderActionsSheet folder={sheet.folder} theme={theme} bottomInset={bottomInset} onClose={() => setSheet(null)}
            pinned={hasPin(pins.folders, sheet.folder.id)}
            onTogglePin={() => { void pinFolder(sheet.folder); }}
            onShare={() => setSheet({ kind: 'share', folder: sheet.folder })}
            onRename={() => setSheet({ kind: 'rename', folder: sheet.folder })} onMove={() => setSheet({ kind: 'move-folder', folder: sheet.folder })} onDelete={() => askDelete(sheet.folder)} />
        )}
        {/* Who can see this folder — pond members, and public links. The sheet
            owns its own overlay, so it sits in the same `sheet` slot as the
            others rather than nesting inside one. */}
        {sheet?.kind === 'share' && (
          <VaultShareSheet
            visible
            subject={{ kind: 'folder', id: sheet.folder.id, name: sheet.folder.name }}
            api={api}
            theme={theme}
            baseUrl={getBaseUrl?.()}
            bottomInset={bottomInset}
            onClose={() => setSheet(null)}
          />
        )}
        {sheet?.kind === 'transcribe' && (
          <VideoTranscribeSheet
            item={sheet.item}
            capabilities={capabilities}
            onPick={beginTranscribe}
            onClose={() => setSheet(null)}
            theme={theme}
            bottomInset={bottomInset}
          />
        )}
        {/* The run itself is watched on the same panel the Media tab uses —
            the recordings store is one list, so a job started here and a job
            started there are the same row seen from two places. Pushed over
            this folder so the left-edge swipe comes back to it. */}
        <EdgeSwipePage visible={transcribeOpen} onClose={() => setTranscribeOpen(false)}>
          <View style={[styles.page, { backgroundColor: c.background, paddingTop: insets.top + 6 }]}>
            <View style={styles.header}>
              <Pressable onPress={() => { tapHaptic(); setTranscribeOpen(false); }} onPressIn={tapHaptic} hitSlop={10} accessibilityRole="button" accessibilityLabel="Back to the folder" style={({ pressed }) => [styles.iconBtn, { opacity: pressed ? 0.6 : 1 }]}>
                <Icon name="chevron-left" size={28} color={c.textPrimary} />
              </Pressable>
              <View style={styles.crumbs}>
                <Text style={[styles.crumbTail, { color: c.textPrimary }]} numberOfLines={1}>Transcribe</Text>
              </View>
            </View>
            <FlatList {...SCROLL_INDICATOR}
              data={[]}
              renderItem={null}
              keyExtractor={() => 'x'}
              ListHeaderComponent={<TranscriptionPanel active={transcribeOpen} />}
              contentContainerStyle={{ padding: 16, paddingBottom: Math.max(insets.bottom, bottomInset) + 24 }}
              keyboardShouldPersistTaps="handled"
            />
          </View>
        </EdgeSwipePage>
        <DocumentPeek
          visible={!!peek}
          item={peek}
          // The LARGE variant: the peek is the one place the 200px grid
          // thumbnail is visibly not enough.
          thumbUri={peek && pictureOf(peek) ? getFullUrl(peek.thumbnailLgUrl || peek.thumbnailUrl) : null}
          onClose={() => setPeek(null)}
          onOpen={() => { const it = peek; setPeek(null); open(it); }}
          onSelect={() => { const it = peek; setPeek(null); setSelected(new Set([it.id])); }}
          onShare={() => { const it = peek; setPeek(null); shareOut(it); }}
          pinned={!!peek && hasPin(pins.files, peek.id)}
          onTogglePin={() => {
            const it = peek;
            setPeek(null);
            // One file, through the same path the select bar uses, so the cap
            // and the haptic are decided in one place.
            setSelected(new Set());
            void (async () => {
              if (await toggleFilePin({ id: String(it.id), name: String(it.originalName || it.filename || '') }, api)) {
                notifyHaptic('success');
              } else atCap('files');
            })();
          }}
          theme={theme}
        />
        {/* No bottomInset: the reader hides the dock, so it measures off the
            bare safe area rather than reserving room for a bar that is gone. */}
        {!!viewing && (
          <PdfViewer visible item={viewing} onClose={() => setViewing(null)} getFullUrl={getFullUrl} theme={theme} />
        )}
        {!!reading && (
          <DocxViewer visible item={reading} onClose={() => setReading(null)} getFullUrl={getFullUrl} theme={theme} />
        )}
      </View>
    </EdgeSwipePage>
  );
}

function MenuRow({ icon, label, onPress, theme }) {
  return (
    <Pressable onPress={onPress} onPressIn={tapHaptic} accessibilityRole="button" accessibilityLabel={label} style={({ pressed }) => [styles.menuRow, { opacity: pressed ? 0.6 : 1 }]}>
      <Icon name={icon} size={20} color={theme.colors.textPrimary} />
      <Text style={[styles.menuText, { color: theme.colors.textPrimary }]} numberOfLines={1}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 6, paddingBottom: 8, minHeight: 44 },
  iconBtn: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  crumbs: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 4 },
  crumb: { fontSize: 13, flexShrink: 1 },
  crumbTail: { fontSize: 15, fontWeight: '700', flexShrink: 1 },
  crumbSep: { fontSize: 13 },
  // Wide enough for its longest label ("Add from phone storage") to sit on one
  // line next to the icon — a menu row that ellipsises is a row you have to
  // guess at (STYLE-RULES: nothing oversets its container).
  menu: { position: 'absolute', right: 12, zIndex: 20, borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, paddingVertical: 4, minWidth: 240 },
  menuRow: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 44, paddingHorizontal: 14 },
  menuText: { fontSize: 14.5, fontWeight: '600', flexShrink: 1 },
  discs: { flexDirection: 'row', flexWrap: 'wrap', paddingHorizontal: 8, paddingBottom: 6 },
  section: { fontSize: 10.5, letterSpacing: 0.9, fontWeight: '700', paddingHorizontal: 16, paddingTop: 10, paddingBottom: 6 },
  /**
   * ONE ROW of the grid, three tiles wide.
   *
   * `gap` rather than a margin on each tile: it spaces children BETWEEN one
   * another, which is the only thing gridCellSize's arithmetic assumes. No
   * `flexWrap` any more — a row holds exactly what fits in it, and the list
   * is what stacks them, which is what makes them virtualise. `marginBottom`
   * stands in for the wrap gap the old single flex container got for free.
   */
  gridRow: { flexDirection: 'row', paddingHorizontal: GRID_PAD, gap: GAP, marginBottom: GAP },
  moreBox: { alignItems: 'center', paddingTop: 14, gap: 8 },
  moreBtn: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 22, borderRadius: 22, borderWidth: StyleSheet.hairlineWidth },
  moreLabel: { fontSize: 14, fontWeight: '600' },
  moreSpinner: { marginTop: 18 },
  transcribe: { position: 'absolute', right: 6, top: 6, width: 26, height: 26, borderRadius: 13, backgroundColor: 'rgba(0,0,0,0.5)', alignItems: 'center', justifyContent: 'center' },
  play: { position: 'absolute', right: 6, bottom: 6, width: 24, height: 24, borderRadius: 12, backgroundColor: 'rgba(0,0,0,0.5)', alignItems: 'center', justifyContent: 'center' },
  check: { position: 'absolute', left: 6, top: 6 },
  empty: { textAlign: 'center', paddingVertical: 40, fontSize: 13 },
  capNotice: { textAlign: 'center', paddingTop: 12, paddingHorizontal: 24, fontSize: 12 },
  bar: { position: 'absolute', left: 0, right: 0, bottom: 0, flexDirection: 'row', alignItems: 'center', paddingTop: 8, paddingHorizontal: 12, borderTopWidth: StyleSheet.hairlineWidth, zIndex: 50, gap: 4 },
  barCount: { fontSize: 13, fontWeight: '700', flexShrink: 1, marginRight: 6 },
  /**
   * EVERY ACTION FLEXES, and none of them has a minimum width.
   *
   * It was `minWidth: 56, flexShrink: 1`, which reads as "shrink if you have
   * to" and is not: a minimum is a hard floor that flexShrink cannot cross, so
   * the row was as wide as its contents wanted and the screen had no say. Four
   * keys fitted a 390pt phone with nothing to spare; the fifth (Pin) pushed
   * Cancel off the right edge, and on a 375 it took Delete with it.
   *
   * `flex: 1` divides what is left of the row instead, which is the only
   * arrangement that cannot overflow at any width — the same fix, and the same
   * reasoning, as the Media tab's bulk bar (selectionBarFits.scan.test.js).
   * `minHeight` stays: that is the 44pt touch target, and height is never
   * what runs out.
   */
  barBtn: { flex: 1, alignItems: 'center', justifyContent: 'center', minHeight: 44 },
  barLabel: { fontSize: 11, marginTop: 2, flexShrink: 1 },
});
