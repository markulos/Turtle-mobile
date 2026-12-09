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
import { collapseCrumbs, gridCellSize, isDocument, isPdf, messageOf } from './filesUtils';
import { useServer, getApiAuthToken } from '../../../../context/ServerContext';
import { tapHaptic, impactHaptic, notifyHaptic } from '../../../../utils/haptics';
import { SCROLL_INDICATOR } from '../../../../utils/scrollIndicator';
import { displayPath } from '../../../../utils/mediaDisplay';

const GRID_COLS = 3;
const GAP = 2;
const GRID_PAD = 16;
const HEADER_TOP_PAD = 6;
/** The server's own cap is 200; ask for it rather than letting it default. */
const PAGE = 200;

/**
 * One request's worth of a shared folder.
 *
 * Always in BROWSING mode (`folder=` is always sent, defaulting to the
 * share's own root), because that is the mode that answers with the child
 * folders and the breadcrumb. The whole-subtree mode is the card's item
 * count and nothing here needs it.
 */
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
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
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

  const shareId = share?.shareId;
  const at = folderId || share?.folderId || null;

  const refresh = useCallback(async () => {
    if (!shareId) return;
    try {
      const r = await readSharedFolder(api, shareId, at);
      if (!alive.current) return;
      setData(r);
      setError(null);
    } catch (e) {
      // 404 is the server's answer for a grant that has been revoked OR a
      // folder that has been deleted, and it does not distinguish them on
      // purpose. Say the true thing for both.
      if (alive.current) {
        setError(/not found/i.test(messageOf(e))
          ? 'This folder is no longer shared with you.'
          : messageOf(e));
      }
    } finally {
      if (alive.current) setLoading(false);
    }
  }, [api, shareId, at]);

  useEffect(() => { setLoading(true); refresh(); }, [refresh]);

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
  const thumbOf = useCallback((i) => (i.thumbnailUrl ? getFullUrl(i.thumbnailUrl) : null), [getFullUrl]);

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

  const footer = (
    <View style={{ paddingBottom: Math.max(insets.bottom, bottomInset) + 24 }}>
      {media.length > 0 && <Text style={[styles.section, { color: c.textMuted }]}>PHOTOS & VIDEOS · {media.length}</Text>}
      <View style={styles.grid}>
        {media.map((m) => (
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
            {thumbOf(m) ? <Image source={{ uri: thumbOf(m) }} style={StyleSheet.absoluteFill} contentFit="cover" transition={80} /> : null}
            {m.type === 'video' && <View style={styles.play}><Icon name="play" size={16} color="#fff" /></View>}
          </Pressable>
        ))}
      </View>
      {/* The same honest stopgap FolderPage prints. The server caps a page at
          200 and says so; silently showing a prefix while the folder's own
          count says otherwise is the thing being avoided. */}
      {!!data && data.hasMore && (
        <Text style={[styles.capNotice, { color: c.textMuted }]}>
          {`Showing the first ${items.length} of ${data.total}`}
        </Text>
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
            data={docs}
            keyExtractor={(i) => String(i.id)}
            renderItem={({ item }) => (
              <DocumentRow
                item={item}
                theme={theme}
                thumbUri={thumbOf(item)}
                progress={progress[item.id] ?? null}
                onPress={() => openDoc(item)}
                onLongPress={() => { impactHaptic('medium'); setPeek(item); }}
                testID={`shared-row-${item.id}`}
              />
            )}
            ListHeaderComponent={header}
            ListFooterComponent={footer}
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
          thumbUri={peek ? (peek.thumbnailLgUrl ? getFullUrl(peek.thumbnailLgUrl) : thumbOf(peek)) : null}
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
  grid: { flexDirection: 'row', flexWrap: 'wrap', paddingHorizontal: GRID_PAD, gap: GAP },
  play: { position: 'absolute', right: 6, bottom: 6, width: 24, height: 24, borderRadius: 12, backgroundColor: 'rgba(0,0,0,0.5)', alignItems: 'center', justifyContent: 'center' },
  empty: { textAlign: 'center', paddingVertical: 40, fontSize: 13 },
  capNotice: { textAlign: 'center', paddingTop: 12, paddingHorizontal: 24, fontSize: 12 },
});
