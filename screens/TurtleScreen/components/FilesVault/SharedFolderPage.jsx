/**
 * SharedFolderPage — one level of a folder SOMEBODY ELSE gave me.
 *
 * Mark, 2026-11-19: "for files, shared with you for files and folders doesn't
 * show in the mobile app." It never has. The phone could give a folder away
 * (VaultShareSheet) and had no screen that opened one it was given — nothing
 * in the checkout read `/api/shared-folders` at all, which is an absence, and
 * absences do not grep.
 *
 * ── Deliberately NOT FolderPage with an `if` in it ────────────────────────
 *
 * FolderPage is built on `useFolderData`, which is a folder of your own:
 * create, rename, move, delete, move items, remove items — every one of them
 * optimistic and every one of them addressed by FOLDER id. A share is a read
 * scoped to a GRANT and addressed by SHARE id, and the server resolves the
 * owner from the share row precisely so that no parameter can name a folder
 * you were not given. Running the two through one component would mean each
 * of those mutations growing an "unless it isn't yours" branch, which is the
 * kind of shared path that eventually lets a rename through.
 *
 * So the chrome is the same (the eye should not be able to tell), the data
 * path is separate, and the only writes reachable from here are none.
 *
 * ── Three things the grant changes ────────────────────────────────────────
 *
 *  · THE CRUMBS ARE CUT AT THE SHARED ROOT. The server does this
 *    (`crumbsWithin`) and this trusts it rather than prepending "Files":
 *    being given one folder is not being told where it sits in somebody
 *    else's tree, and a trail reading "Clients › Private › Handover" hands
 *    over two folder names that were never shared.
 *  · MEDIA OPENS IN THE URL VIEWER, not the vault's. PhotoViewer is built on
 *    a gallery row and offers tagging, favouriting and deleting — all of
 *    which are owner-scoped and would fail, loudly, on someone else's photo.
 *    AttachmentViewer takes URLs and owes the vault nothing, which is exactly
 *    what a note and a message already use for media they do not own; a video
 *    plays from `/api/media/video/:id`, the one route that resolves a video
 *    from its id alone.
 *  · THERE IS NO SELECT MODE. Move / Tag / Delete are the three things the
 *    bar offers and none of them are yours to do here.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator, Alert, FlatList, Pressable, RefreshControl, StyleSheet, Text, View, useWindowDimensions,
} from 'react-native';
import { Image } from 'expo-image';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import EdgeSwipePage from '../EdgeSwipePage';
import PersonAvatar from '../../../../components/PersonAvatar';
import AttachmentViewer from '../../../../components/AttachmentViewer';
import MediaLightbox from '../../../../components/MediaLightbox';
import FolderTile from './FolderTile';
import DocumentRow from './DocumentRow';
import DocumentPeek from './DocumentPeek';
import PdfViewer, { canRenderPdf } from './PdfViewer';
import DocxViewer from './DocxViewer';
import { isDocx } from '../../../../utils/docx';
import { openDocument } from './documentOpen';
import { collapseCrumbs, gridCellSize, isDocument, isPdf, messageOf, pictureOf } from './filesUtils';
import { buildFolderRows, useChunkChain } from './folderList';
import { useServer, getApiAuthToken } from '../../../../context/ServerContext';
import { tapHaptic, impactHaptic, notifyHaptic } from '../../../../utils/haptics';
import { SCROLL_INDICATOR } from '../../../../utils/scrollIndicator';
import { displayPath } from '../../../../utils/mediaDisplay';

const GRID_COLS = 3;
const GAP = 2;
const GRID_PAD = 16;
const HEADER_TOP_PAD = 6;
/**
 * Rows per request — and there is now more than one request.
 *
 * It used to be "the server's own cap is 200; ask for it rather than letting
 * it default", and the page printed "Showing the first 200 of N" with no way
 * past it. 100 for the reason useFolderData uses 100 and the Photos tab's grid
 * uses 60: what the reader waits on is the first chunk.
 */
const PAGE = 100;

/**
 * One request's worth of a shared folder.
 *
 * Always in BROWSING mode (`folder=` is always sent, defaulting to the
 * share's own root), because that is the mode that answers with the child
 * folders and the breadcrumb. The whole-subtree mode is the card's item
 * count and nothing here needs it.
 */
/**
 * The next page on the end of what is drawn, without duplicating a row.
 *
 * The owner filing something into this folder between two of our pages slides
 * every row after it along, so the same row can legitimately arrive twice.
 * Keyed by id, and the copy already on screen wins — it is the one whose tile
 * may already have a picture decoded against it. (useFolderData's
 * `appendItems` is the same rule for my own folders; the two pages do not
 * share a data layer on purpose — see the header.)
 */
export function appendShared(items, next) {
  if (!next?.length) return items;
  const seen = new Set(items.map((i) => String(i.id)));
  const fresh = next.filter((i) => i && !seen.has(String(i.id)));
  return fresh.length ? [...items, ...fresh] : items;
}

export async function readSharedFolder(api, shareId, folderId, { page = 1 } = {}) {
  const at = folderId ? `&folder=${encodeURIComponent(folderId)}` : '';
  const r = await api.get(`/shared-folders/${encodeURIComponent(shareId)}/items?limit=${PAGE}&page=${page}${at}`);
  if (!r || r.success === false) throw new Error(r?.message || r?.error || 'Could not open that folder.');
  return r;
}

export default function SharedFolderPage({
  visible, share, folderId = null, onClose, onOpenFolder, getFullUrl, base, theme,
  topInset = 0, bottomInset = 0,
}) {
  const c = theme.colors;
  const danger = c.accentError || '#e5484d';
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const { api } = useServer();

  const [data, setData] = useState(null);
  // Always-current snapshot, so `loadMore` can decide synchronously from the
  // handler that starts it instead of peeking through a setData updater.
  const dataRef = useRef(null);
  const [loading, setLoading] = useState(true);
  /** A CHUNK is on its way. Never `loading`, which blanks the body. */
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState(null);
  /**
   * Why the LAST CHUNK did not arrive. Its own line rather than `error`: the
   * folder on screen is still good, and the view has to stop asking — an
   * auto-loader wired to a failing request is a request per scroll frame.
   */
  const [moreError, setMoreError] = useState(null);
  const [refreshing, setRefreshing] = useState(false);
  const [viewing, setViewing] = useState(null);   // a PDF, in the in-app reader
  const [reading, setReading] = useState(null);   // a .docx
  const [peek, setPeek] = useState(null);
  const [progress, setProgress] = useState({});
  // The picture(s) being looked at, and the video being played. Two states for
  // the same reason FolderPage keeps two viewers apart: they mount
  // independently and one slot would make "which" a thing to get wrong.
  const [images, setImages] = useState(null);
  const [playing, setPlaying] = useState(null);
  const busyRef = useRef(false);
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);

  dataRef.current = data;

  const shareId = share?.shareId;
  const at = folderId || share?.folderId || null;

  /**
   * ── A SHARED FOLDER ARRIVES A CHUNK AT A TIME TOO ──────────────────────
   *
   * This endpoint pages by PAGE NUMBER rather than by offset (it is the same
   * shape the public album page gets), so the bookkeeping is a page counter
   * rather than useFolderData's rows-served — but the two traps are the route's
   * and apply here identically: a row can arrive twice when the ordering
   * shifts between pages, and an empty page must end the list whatever
   * `hasMore` says, since it is the one answer that never moves the cursor.
   *
   * Nothing here is mutable, so there is no counterpart to the "a delete moves
   * the server's numbering" problem — there is nothing to delete.
   */
  const pageRef = useRef(1);
  /** Which share/folder the counter belongs to: another one has read none. */
  const whichRef = useRef(`${shareId}|${at}`);
  const appending = useRef(false);

  const refresh = useCallback(async () => {
    if (!shareId) return;
    const which = `${shareId}|${at}`;
    whichRef.current = which;
    // As DEEP as the reader had got, not just the first page: a pull-to-refresh
    // that dropped somebody from page six back to page one would be a worse
    // answer than the staleness it fixed.
    const pages = Math.max(1, pageRef.current);
    try {
      let items = [];
      let last = null;
      for (let page = 1; page <= pages; page++) {
        const r = await readSharedFolder(api, shareId, at, { page });
        if (!alive.current || whichRef.current !== which) return;
        const fetched = r.items || [];
        items = page === 1 ? fetched : appendShared(items, fetched);
        last = r;
        if (!fetched.length || !r.hasMore) { pageRef.current = page; break; }
        pageRef.current = page;
      }
      if (!last) return;
      setData({ ...last, items });
      setError(null);
      setMoreError(null);
    } catch (e) {
      // 404 is the server's answer for a grant that has been revoked OR a
      // folder that has been deleted, and it does not distinguish them on
      // purpose. Say the true thing for both.
      if (alive.current && whichRef.current === which) {
        setError(/not found/i.test(messageOf(e))
          ? 'This folder is no longer shared with you.'
          : messageOf(e));
      }
    } finally {
      if (alive.current && whichRef.current === which) setLoading(false);
    }
  }, [api, shareId, at]);

  /**
   * The next page, on the end of what is drawn. Clears `moreError` on the way
   * in, so the footer's Try again is this same call.
   */
  const loadMore = useCallback(() => {
    const which = `${shareId}|${at}`;
    if (!dataRef.current?.hasMore || whichRef.current !== which || appending.current) return;
    appending.current = true;
    setLoadingMore(true);
    setMoreError(null);
    void (async () => {
      const page = pageRef.current + 1;
      try {
        const r = await readSharedFolder(api, shareId, at, { page });
        if (!alive.current || whichRef.current !== which) return;
        const fetched = r.items || [];
        pageRef.current = page;
        setData((prev) => (prev ? {
          ...prev,
          items: appendShared(prev.items || [], fetched),
          total: r.total ?? prev.total,
          // An empty page is the end of the list whatever it claims.
          hasMore: fetched.length > 0 && !!r.hasMore,
        } : prev));
      } catch (e) {
        if (alive.current && whichRef.current === which) setMoreError(messageOf(e));
      } finally {
        appending.current = false;
        if (alive.current && whichRef.current === which) setLoadingMore(false);
      }
    })();
  }, [api, shareId, at]);

  useEffect(() => {
    setLoading(true);
    // Another folder has read none of it, and a page still in flight for the
    // last one belongs to nobody now.
    whichRef.current = `${shareId}|${at}`;
    pageRef.current = 1;
    setMoreError(null);
    refresh();
  }, [refresh, shareId, at]);

  const origin = useMemo(() => String(base || '').replace(/\/api$/, ''), [base]);
  const items = useMemo(() => data?.items || [], [data]);
  const docs = useMemo(() => items.filter(isDocument), [items]);
  const media = useMemo(() => items.filter((i) => !isDocument(i)), [items]);
  const folders = useMemo(() => data?.folders || [], [data]);
  // The server already cut these at the shared root; "Shared" stands in for
  // the "Files" the owner's own trail starts with.
  const crumbs = useMemo(
    () => collapseCrumbs([{ id: '__shared__', name: 'Shared' }, ...(data?.crumbs || [])], 4),
    [data],
  );
  const thumbOf = useCallback((i) => (pictureOf(i) ? getFullUrl(pictureOf(i)) : null), [getFullUrl]);

  /** The documents as rows, then the photos three to a row — see folderList. */
  const rows = useMemo(() => buildFolderRows(docs, media, GRID_COLS), [docs, media]);
  const { onEndReached, onScrollBeginDrag, onEndReachedThreshold, loadNow } = useChunkChain({
    canLoad: !!data?.hasMore && !loadingMore && !moreError && !loading,
    load: loadMore,
    resetOn: `${shareId}|${at}`,
  });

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

  const openDoc = useCallback(async (item) => {
    if (busyRef.current) return;
    if (isPdf(item) && canRenderPdf()) { setViewing(item); return; }
    if (isDocx(item)) { setReading(item); return; }
    await shareOut(item);
  }, [shareOut]);

  /**
   * A photo or a video from somebody else's folder.
   *
   * Addressed by ID through the display tier and the video route, NOT by the
   * row's `rawUrl`. Both resolve from the id alone with no owner check, which
   * is the whole reason a message's photos work for the person who received
   * them — and the reason this does not need the vault.
   */
  const openMedia = useCallback((item) => {
    impactHaptic('light');
    if (item?.type === 'video') {
      const token = getApiAuthToken();
      setPlaying({
        uri: `${origin}/api/media/video/${encodeURIComponent(String(item.id))}`,
        headers: token ? { Authorization: `Bearer ${token}` } : undefined,
      });
      return;
    }
    const pics = media.filter((m) => m.type !== 'video');
    const index = Math.max(0, pics.findIndex((m) => String(m.id) === String(item.id)));
    setImages({
      index,
      list: pics.map((m) => ({
        key: String(m.id),
        uri: `${origin}${displayPath(m.id)}`,
        previewUri: m.thumbnailUrl ? getFullUrl(m.thumbnailUrl) : null,
        name: m.originalName || null,
      })),
    });
  }, [media, origin, getFullUrl]);

  const cellW = gridCellSize(width, { cols: GRID_COLS, gap: GAP, padding: GRID_PAD });

  const header = (
    <View>
      {/* Whose folder this is. The one fact a folder of your own never has to
          state, and the first thing you need here — a card said it on the way
          in and the page has to keep saying it. */}
      <View style={styles.owner}>
        <PersonAvatar
          id={share?.ownerUserId}
          avatarUrl={share?.ownerAvatarUrl}
          baseUrl={base}
          name={share?.ownerName}
          size={26}
          testID="shared-folder-owner"
        />
        <Text style={[styles.ownerText, { color: c.textSecondary }]} numberOfLines={1}>
          {`Shared by ${share?.ownerName || 'someone in your pond'}`}
        </Text>
        {!share?.canEdit && (
          <View style={[styles.viewOnly, { borderColor: c.border }]}>
            <Icon name="eye-outline" size={11} color={c.textTertiary} />
            <Text style={[styles.viewOnlyText, { color: c.textTertiary }]}>View only</Text>
          </View>
        )}
      </View>
      {folders.length > 0 && (
        <View style={styles.discs}>
          {folders.map((f) => (
            <FolderTile
              key={f.id}
              name={f.name}
              covers={f.covers}
              count={f.itemCount}
              base={base}
              theme={theme}
              onPress={() => onOpenFolder?.(f)}
              testID={`shared-disc-${f.id}`}
            />
          ))}
        </View>
      )}
      {docs.length > 0 && <Text style={[styles.section, { color: c.textMuted }]}>FILES · {docs.length}</Text>}
    </View>
  );

  const renderRow = useCallback(({ item: row }) => {
    if (row.kind === 'doc') {
      const it = row.item;
      return (
        <DocumentRow
          item={it}
          theme={theme}
          thumbUri={thumbOf(it)}
          progress={progress[it.id] ?? null}
          onPress={() => openDoc(it)}
          onLongPress={() => { impactHaptic('medium'); setPeek(it); }}
          testID={`shared-row-${it.id}`}
        />
      );
    }
    if (row.kind === 'mediaLabel') {
      return <Text style={[styles.section, { color: c.textMuted }]}>PHOTOS & VIDEOS · {row.count}</Text>;
    }
    return (
      <View style={styles.gridRow}>
        {row.items.map((m) => (
          <Pressable
            key={m.id}
            delayPressIn={0}
            onPressIn={tapHaptic}
            onPress={() => openMedia(m)}
            accessibilityRole="button"
            accessibilityLabel={`Open ${m.type === 'video' ? 'video' : 'photo'} ${m.originalName || ''}`}
            testID={`shared-media-${m.id}`}
            style={({ pressed }) => [{ width: cellW, height: cellW, backgroundColor: c.surface, opacity: pressed ? 0.6 : 1 }]}
          >
            {/* The Photos tab's tile props. `recyclingKey` is the one that
                matters now the rows recycle: without it a reused cell keeps
                the previous photo until the new one decodes. */}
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
          </Pressable>
        ))}
      </View>
    );
  }, [c, cellW, openDoc, openMedia, progress, theme, thumbOf]);

  const footer = (
    <View style={{ paddingBottom: Math.max(insets.bottom, bottomInset) + 24 }}>
      {/* The rest of the folder: the page on its way, the one that did not
          make it, or the way to ask for the next by hand. "Show more" is drawn
          whenever there IS more and nothing is in flight — never gated on the
          auto-loader's budget, which exists to stop the page walking a huge
          folder unprompted, not to stop a person asking. */}
      {!!moreError && (
        <View style={styles.moreBox}>
          <Text style={[styles.capNotice, { color: danger }]} numberOfLines={3}>{moreError}</Text>
          <Pressable
            onPress={loadNow}
            onPressIn={tapHaptic}
            accessibilityRole="button"
            accessibilityLabel="Try loading the rest of this folder again"
            testID="shared-more-retry"
            style={({ pressed }) => [styles.moreBtn, { borderColor: c.border, opacity: pressed ? 0.6 : 1 }]}
          >
            <Text style={[styles.moreLabel, { color: c.textPrimary }]}>Try again</Text>
          </Pressable>
        </View>
      )}
      {!moreError && loadingMore && (
        <ActivityIndicator style={styles.moreSpinner} color={c.textSecondary} testID="shared-more-spinner" />
      )}
      {!moreError && !loadingMore && !!data?.hasMore && (
        <View style={styles.moreBox}>
          <Pressable
            onPress={loadNow}
            onPressIn={tapHaptic}
            accessibilityRole="button"
            accessibilityLabel="Show more of this folder"
            testID="shared-show-more"
            style={({ pressed }) => [styles.moreBtn, { borderColor: c.border, opacity: pressed ? 0.6 : 1 }]}
          >
            <Text style={[styles.moreLabel, { color: c.textPrimary }]}>Show more</Text>
          </Pressable>
          {/* A count, not a cap. It read "Showing the first 200 of 543" with
              nothing to do about it; now it is just where you are. */}
          <Text style={[styles.capNotice, { color: c.textMuted }]}>{`${items.length} of ${data.total}`}</Text>
        </View>
      )}
      {!!data && items.length === 0 && folders.length === 0 && (
        <Text style={[styles.empty, { color: c.textMuted }]}>Nothing in this folder.</Text>
      )}
      {!!error && <Text style={[styles.empty, { color: danger }]}>{error}</Text>}
    </View>
  );

  return (
    <EdgeSwipePage overlay visible={visible} onClose={onClose} swipeEnabled={!viewing && !images && !playing}>
      <View style={[styles.page, { backgroundColor: c.background, paddingTop: topInset }]}>
        <View style={[styles.header, { paddingTop: insets.top + HEADER_TOP_PAD }]}>
          <Pressable onPress={onClose} onPressIn={tapHaptic} hitSlop={10} accessibilityRole="button" accessibilityLabel="Back" style={({ pressed }) => [styles.iconBtn, { opacity: pressed ? 0.6 : 1 }]}>
            <Icon name="chevron-left" size={28} color={c.textPrimary} />
          </Pressable>
          <View style={styles.crumbs}>
            {crumbs.map((cr, i) => (
              <React.Fragment key={`${cr.id}-${i}`}>
                {i > 0 && <Text style={[styles.crumbSep, { color: c.textMuted }]}>›</Text>}
                <Text
                  style={[i === crumbs.length - 1 ? styles.crumbTail : styles.crumb, { color: i === crumbs.length - 1 ? c.textPrimary : c.textSecondary }]}
                  numberOfLines={1}
                >
                  {cr.name}
                </Text>
              </React.Fragment>
            ))}
          </View>
        </View>
        {loading && !data ? <ActivityIndicator style={{ marginTop: 40 }} color={c.textSecondary} /> : (
          <FlatList
            testID="shared-folder-list"
            data={rows}
            keyExtractor={(r) => r.key}
            renderItem={renderRow}
            ListHeaderComponent={header}
            ListFooterComponent={footer}
            onEndReached={onEndReached}
            onEndReachedThreshold={onEndReachedThreshold}
            onScrollBeginDrag={onScrollBeginDrag}
            // No `removeClippedSubviews` — see the note on FolderPage's list.
            refreshControl={<RefreshControl refreshing={refreshing} onRefresh={async () => { setRefreshing(true); try { await refresh(); } finally { setRefreshing(false); } }} tintColor={c.textSecondary} />}
            {...SCROLL_INDICATOR}
            indicatorStyle={theme.mode === 'dark' ? 'white' : 'default'}
          />
        )}
        {/* No Select row in the peek: selecting leads to Move / Tag / Delete,
            and none of the three is yours to do in somebody else's folder. */}
        <DocumentPeek
          visible={!!peek}
          item={peek}
          thumbUri={peek && pictureOf(peek) ? getFullUrl(peek.thumbnailLgUrl || peek.thumbnailUrl) : null}
          onClose={() => setPeek(null)}
          onOpen={() => { const it = peek; setPeek(null); openDoc(it); }}
          onShare={() => { const it = peek; setPeek(null); shareOut(it); }}
          theme={theme}
        />
        {!!viewing && <PdfViewer visible item={viewing} onClose={() => setViewing(null)} getFullUrl={getFullUrl} theme={theme} />}
        {!!reading && <DocxViewer visible item={reading} onClose={() => setReading(null)} getFullUrl={getFullUrl} theme={theme} />}
        <AttachmentViewer
          visible={!!images}
          images={images?.list || []}
          index={images?.index || 0}
          onClose={() => setImages(null)}
        />
        <MediaLightbox
          visible={!!playing}
          uri={playing?.uri}
          headers={playing?.headers}
          isVideo
          onClose={() => setPlaying(null)}
        />
      </View>
    </EdgeSwipePage>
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
  owner: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 16, paddingBottom: 10 },
  ownerText: { fontSize: 13, flexShrink: 1 },
  viewOnly: {
    flexDirection: 'row', alignItems: 'center', gap: 3,
    paddingHorizontal: 7, paddingVertical: 2,
    borderRadius: 9, borderWidth: StyleSheet.hairlineWidth,
  },
  viewOnlyText: { fontSize: 10.5, fontWeight: '700' },
  discs: { flexDirection: 'row', flexWrap: 'wrap', paddingHorizontal: 8, paddingBottom: 6 },
  section: { fontSize: 10.5, letterSpacing: 0.9, fontWeight: '700', paddingHorizontal: 16, paddingTop: 10, paddingBottom: 6 },
  // ONE ROW of the grid. No flexWrap: the list is what stacks them, which
  // is what makes them virtualise. See folderList.buildFolderRows.
  gridRow: { flexDirection: 'row', paddingHorizontal: GRID_PAD, gap: GAP, marginBottom: GAP },
  moreBox: { alignItems: 'center', paddingTop: 14, gap: 8 },
  moreBtn: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 22, borderRadius: 22, borderWidth: StyleSheet.hairlineWidth },
  moreLabel: { fontSize: 14, fontWeight: '600' },
  moreSpinner: { marginTop: 18 },
  play: { position: 'absolute', right: 6, bottom: 6, width: 24, height: 24, borderRadius: 12, backgroundColor: 'rgba(0,0,0,0.5)', alignItems: 'center', justifyContent: 'center' },
  empty: { textAlign: 'center', paddingVertical: 40, fontSize: 13 },
  capNotice: { textAlign: 'center', paddingTop: 12, paddingHorizontal: 24, fontSize: 12 },
});
