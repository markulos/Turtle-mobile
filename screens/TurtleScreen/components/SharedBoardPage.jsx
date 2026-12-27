/**
 * SharedBoardPage — a board you are on with other people, opened.
 *
 * Everyone on it gets this same page, the owner included: its photos and
 * videos, its notes, its canvases, who put each one there, and a key that adds
 * things of your own. What you add stays yours. You can take it off again, and
 * so can the board's owner; nobody else can. The rules are the pond's
 * (server/routes/sharedBoards.js), so this draws `canRemove` as it is told and
 * decides nothing itself.
 *
 * The board is asked for by (kind, owner, name), and the pond checks all three
 * against what was shared with the caller. A row with no `kind` came from a
 * pond that has not learned this yet: that one opens the old way, by its share
 * id alone, to look at and not to add to (utils/sharedBoards).
 *
 * Rendered as an EdgeSwipePage in OVERLAY mode, like ShareInsightsPage: the
 * vault already lives inside a Modal and iOS will not present a second sibling
 * Modal over an open one (see memory: ios-nested-pagesheet-modal-gotcha).
 * Whatever opens on top of it (the lightbox, a note, a canvas, the picker) is
 * in-tree for the same reason, and turns the page's back-swipe off while it is
 * up so the edge gesture cannot close the page from under it.
 *
 * CHROME RULE: the floating tab dock paints over this in-tree page, so each
 * list ends with `bottomInset` of clearance.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator, Alert, Dimensions, FlatList, Pressable, ScrollView, StyleSheet, Text, View,
} from 'react-native';
import { Image } from 'expo-image';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import EdgeSwipePage from './EdgeSwipePage';
import TrackSleeve from './TrackSleeve';
import CanvasBoardView from './CanvasBoardView';
import AddToBoardPage, { BoardPills } from './AddToBoardPage';
import { shareDocument } from './FilesVault/documentOpen';
import { audioPicturePath } from './trackCover';
import MarkdownText from '../../../components/MarkdownText';
import MediaLightbox from '../../../components/MediaLightbox';
import PersonAvatar from '../../../components/PersonAvatar';
import { ActionButton } from '../../../components/ActionButton';
import { useSharedBoardsVersion } from '../../../context/DownloadsContext';
import { getApiAuthToken } from '../../../context/ServerContext';
import { decodeBoards } from '../../../utils/canvasDoc';
import { mediaUrlFor } from '../../../utils/canvasView';
import { tapHaptic, notifyHaptic } from '../../../utils/haptics';
import { viewerVideoUrl } from '../../../utils/mediaAttachments';
import { SCROLL_INDICATOR } from '../../../utils/scrollIndicator';
import { itemsPath, leavePath, peopleLine, skippedLine } from '../../../utils/sharedBoards';

const COLUMNS = 3;
const GAP = 2;
const PAGE_SIZE = 200;

/** A media row's best thumbnail, falling back the way the owner's own grid does.
 *  Null for a track with no cover: its raw file is the song, not a picture. */
const thumbOf = (item) => (item?.type === 'audio'
  ? audioPicturePath(item)
  : item?.thumbnailUrl || item?.thumbnailLgUrl || item?.compressedUrl || item?.rawUrl);
/** A track the grid has no picture for, which gets the music placeholder. */
const hasNoCover = (item) => item?.type === 'audio' && !thumbOf(item);
/** Who put it there, said to the person looking. */
const byLine = (item) => (item?.mine ? 'Added by you' : `Added by ${item?.addedBy?.name || 'someone'}`);
/** A media row's best full-size source, for the lightbox. */
const fullOf = (item) => item?.compressedUrl || item?.rawUrl || item?.thumbnailLgUrl || item?.thumbnailUrl;

/** Something the lightbox can show as it is. The rest is played, or opened. */
const isPicture = (item) => !['video', 'audio', 'document'].includes(item?.type);

/**
 * The lightbox. A horizontal pager over the same list the grid is showing —
 * deliberately NOT the vault's PhotoViewer, which is wired to the owner's
 * stores, edit actions and tag writes. None of those apply to a board you were
 * given, and borrowing that component would mean disabling most of it.
 */
function Lightbox({ items, index, onClose, onIndexChange, onOpenItem, onRemove, getFullUrl }) {
  const { width, height } = Dimensions.get('window');
  const listRef = useRef(null);

  return (
    <View style={[StyleSheet.absoluteFill, { backgroundColor: '#000', zIndex: 40 }]}>
      <FlatList
        ref={listRef}
        data={items}
        horizontal
        pagingEnabled
        initialScrollIndex={index}
        getItemLayout={(_, i) => ({ length: width, offset: width * i, index: i })}
        keyExtractor={(item) => `lb:${item.id}`}
        showsHorizontalScrollIndicator={false}
        onMomentumScrollEnd={(e) => {
          const next = Math.round(e.nativeEvent.contentOffset.x / width);
          if (next !== index) onIndexChange(next);
        }}
        renderItem={({ item }) => (
          <Pressable
            onPress={isPicture(item) ? onClose : () => onOpenItem(item)}
            accessibilityRole="button"
            accessibilityLabel={isPicture(item) ? `${item.originalName || 'Photo'}, tap to close` : `${item.type === 'document' ? 'Open' : 'Play'} ${item.originalName || 'this'}`}
            style={{ width, height, alignItems: 'center', justifyContent: 'center' }}
          >
            {!isPicture(item) ? (
              <View style={{ alignItems: 'center', gap: 10, paddingHorizontal: 28 }}>
                <MaterialCommunityIcons
                  name={item.type === 'video' ? 'play-circle-outline' : item.type === 'audio' ? 'music-circle-outline' : 'file-outline'}
                  size={64}
                  color="#fff"
                />
                <Text style={{ color: '#fff', fontSize: 13 }} numberOfLines={1}>
                  {item.originalName || (item.type === 'video' ? 'Video' : item.type === 'audio' ? 'Audio' : 'File')}
                </Text>
              </View>
            ) : (
              <Image
                source={{ uri: getFullUrl(fullOf(item)) }}
                style={{ width, height }}
                contentFit="contain"
                transition={140}
                recyclingKey={`lb:${item.id}`}
              />
            )}
          </Pressable>
        )}
      />
      <Pressable
        onPress={onClose}
        hitSlop={14}
        accessibilityRole="button"
        accessibilityLabel="Close photo"
        style={{ position: 'absolute', top: 48, right: 18, width: 36, height: 36, alignItems: 'center', justifyContent: 'center', borderRadius: 18, backgroundColor: 'rgba(0,0,0,0.45)' }}
      >
        <MaterialCommunityIcons name="close" size={20} color="#fff" />
      </Pressable>
      <View pointerEvents="box-none" style={{ position: 'absolute', bottom: 32, left: 20, right: 20, alignItems: 'center', gap: 10 }}>
        {items[index]?.addedBy ? (
          <Text style={{ color: '#fff', fontSize: 13 }} numberOfLines={1}>{byLine(items[index])}</Text>
        ) : null}
        <Text style={{ color: 'rgba(255,255,255,0.7)', fontSize: 12 }}>
          {`${index + 1} of ${items.length}`}
        </Text>
        {items[index]?.canRemove ? (
          <ActionButton
            testID="shared-item-remove"
            onPress={() => onRemove(items[index])}
            accessibilityRole="button"
            accessibilityLabel={`Take ${items[index].originalName || 'this'} off this board`}
            style={{ minHeight: 44, justifyContent: 'center', paddingHorizontal: 18, borderRadius: 22, backgroundColor: '#fff' }}
          >
            <Text style={{ color: '#000', fontSize: 14, fontWeight: '600' }}>Take off board</Text>
          </ActionButton>
        ) : null}
      </View>
    </View>
  );
}

export default function SharedBoardPage({
  visible,
  /** A row from utils/sharedBoards — the kind, the owner, the name, the share. */
  board,
  api,
  theme,
  getFullUrl,
  /** The api base, for people's pictures. */
  baseUrl,
  topInset = 0,
  bottomInset = 0,
  onClose,
  /** (board) => void, after leaving, so the strip behind stops listing it. */
  onLeft,
  /** (name) => void: who is on a photo board of mine. */
  onManagePeople,
}) {
  const [type, setType] = useState('media');
  const [items, setItems] = useState([]);
  const [total, setTotal] = useState(0);
  const [people, setPeople] = useState(null);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState(null);
  const [lightbox, setLightbox] = useState(null); // index, or null
  const [playing, setPlaying] = useState(null);
  const [note, setNote] = useState(null);
  const [canvas, setCanvas] = useState(null); // { name, board } — board null while it loads
  const [adding, setAdding] = useState(false);

  const version = useSharedBoardsVersion();
  const pageRef = useRef(1);
  // Bumped by every read that replaces the list, so a slow answer about the
  // kind you just left cannot land in the one you are looking at.
  const seq = useRef(0);
  /** There is an answer on screen, so a quiet re-read that fails can keep it. */
  const shown = useRef(false);

  const canAdd = !!board?.kind;
  const { width } = Dimensions.get('window');
  const cell = Math.floor((width - GAP * (COLUMNS - 1)) / COLUMNS);
  const c = theme.colors;
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const origin = String(getFullUrl('/') || '').replace(/\/$/, '');

  /** Read the first `pages` pages again and put them in place of the list. */
  const read = useCallback(async (pages, quiet) => {
    if (!board) return;
    const mine = ++seq.current;
    if (!quiet) { shown.current = false; setLoading(true); setItems([]); setError(null); }
    try {
      const got = [];
      let res;
      for (let p = 1; p <= pages; p += 1) {
        res = await api.get(itemsPath(board, type, p, PAGE_SIZE));
        if (seq.current !== mine) return;
        got.push(...(res?.items || []));
        if (!res?.hasMore) break;
      }
      const seen = new Set();
      setItems(got.filter((i) => !seen.has(i.id) && seen.add(i.id)));
      setTotal(res?.total || 0);
      setPeople(res?.people || null);
      setHasMore(!!res?.hasMore);
      pageRef.current = pages;
      shown.current = true;
      setError(null);
    } catch (e) {
      if (seq.current !== mine) return;
      const said = String(e?.message || '');
      const gone = /not found|BOARD_NOT_FOUND/i.test(said);
      // A re-read that failed keeps what is on screen, unless the pond says the
      // board is no longer mine to see.
      if (quiet && !gone && shown.current) return;
      setItems([]);
      setLightbox(null);
      setError(gone ? 'This board is no longer shared with you.' : 'Could not open this board. Check your connection and try again.');
    } finally {
      if (seq.current === mine) setLoading(false);
    }
  }, [api, board, type]);

  // Fresh read every open. A board can gain photos, lose them, or be taken
  // back entirely between one look and the next.
  useEffect(() => {
    if (!visible) return undefined;
    setLightbox(null);
    read(1, false);
    return () => { seq.current += 1; };
  }, [visible, read]);

  // And again, quietly, when somebody changes it while it is open.
  const seenVersion = useRef(version);
  useEffect(() => {
    if (seenVersion.current === version) return;
    seenVersion.current = version;
    if (visible) read(pageRef.current, true);
  }, [version, visible, read]);

  // Shut, it forgets where you were: the next board opens on its photos.
  useEffect(() => {
    if (visible) return;
    setType('media'); setNote(null); setCanvas(null); setAdding(false); setPlaying(null);
  }, [visible]);

  const loadMore = useCallback(async () => {
    if (loadingMore || !hasMore || loading) return;
    const mine = seq.current;
    setLoadingMore(true);
    try {
      const next = pageRef.current + 1;
      const res = await api.get(itemsPath(board, type, next, PAGE_SIZE));
      if (seq.current !== mine) return;
      // Concatenate by id rather than blindly: somebody adding a photo between
      // two page reads shifts the window, and a duplicate key crashes the list.
      setItems((prev) => {
        const seen = new Set(prev.map((i) => i.id));
        return [...prev, ...(res?.items || []).filter((i) => !seen.has(i.id))];
      });
      setHasMore(!!res?.hasMore);
      pageRef.current = next;
    } catch {
      if (seq.current === mine) setHasMore(false);
    } finally {
      setLoadingMore(false);
    }
  }, [api, board, hasMore, loading, loadingMore, type]);

  const add = useCallback(async (picks) => {
    try {
      const res = await api.post('/shared-boards/items', {
        kind: board.kind, owner: board.ownerUserId, board: board.album, items: picks,
      });
      const first = picks[0].type;
      // Land where the new things are; the effect above reads that kind.
      if (res?.added?.length && first !== type && picks.every((p) => p.type === first)) setType(first);
      else read(pageRef.current, true);
      return skippedLine(res?.skipped);
    } catch (e) {
      if (/BOARD_FULL/.test(String(e?.message))) return 'This board is full. Take something off first.';
      return 'Could not add that. Nothing was added.';
    }
  }, [api, board, read, type]);

  /** Off the board, not out of anyone's library. Goes at once, comes back if the pond refuses. */
  const remove = useCallback(async (item) => {
    if (!item?.entryId) return;
    tapHaptic();
    setLightbox(null);
    setItems((prev) => prev.filter((i) => i.entryId !== item.entryId));
    setTotal((n) => Math.max(0, n - 1));
    try {
      await api.delete(`/shared-boards/items/${encodeURIComponent(item.entryId)}`);
    } catch {
      notifyHaptic('error');
      read(pageRef.current, true);
      Alert.alert('Could not take it off', 'It is still on the board. Please try again.');
    }
  }, [api, read]);

  const openItem = useCallback((item) => {
    if (item.type === 'document') {
      shareDocument(item, { getFullUrl }).catch(() => {
        Alert.alert('Could not open this file', 'Please try again.');
      });
      return;
    }
    // Gated, and the native player does not go through the app's fetch: it is
    // handed the token, read now so a long-open page never uses an old one.
    const token = getApiAuthToken();
    setPlaying({
      uri: item.type === 'video' ? viewerVideoUrl(origin, item) : getFullUrl(item.rawUrl),
      headers: token ? { Authorization: `Bearer ${token}` } : undefined,
    });
  }, [getFullUrl, origin]);

  const openCanvas = useCallback(async (item) => {
    tapHaptic();
    setCanvas({ id: item.id, name: item.name, by: byLine(item), board: null });
    let drawn = null;
    try {
      const res = await api.get(`/canvases/${encodeURIComponent(item.id)}`);
      [drawn] = decodeBoards([res?.canvas]);
    } catch { /* said below */ }
    setCanvas((now) => (now?.id !== item.id ? now : { ...now, board: drawn || null, failed: !drawn }));
  }, [api]);

  const leave = useCallback(() => {
    Alert.alert(
      `Leave “${board?.album}”?`,
      canAdd
        ? `You will not see this board any more, and what you added is hidden from the others. It all stays in your own library. ${board?.ownerName || 'The owner'} can always share it again.`
        : `It will disappear from your vault. ${board?.ownerName || 'The owner'} can always share it again.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Leave',
          style: 'destructive',
          onPress: async () => {
            try {
              await api.delete(leavePath(board));
              notifyHaptic('success');
              onLeft?.(board);
              onClose?.();
            } catch {
              Alert.alert('Could not leave', 'Please try again.');
            }
          },
        },
      ],
    );
  }, [api, board, canAdd, onClose, onLeft]);

  const subtitle = canAdd
    ? peopleLine(people || board?.people)
    : `From ${board?.ownerName || 'someone in your pond'}${total ? ` · ${total} item${total === 1 ? '' : 's'}` : ''}`;

  const face = (item, size) => (
    <PersonAvatar id={item.addedBy?.userId} avatarUrl={item.addedBy?.avatarUrl} baseUrl={baseUrl} name={item.addedBy?.name} size={size} />
  );

  const renderMedia = ({ item, index }) => (
    <Pressable
      testID={`shared-item-${item.id}`}
      onPress={() => { tapHaptic(); setLightbox(index); }}
      accessibilityRole="imagebutton"
      accessibilityLabel={`${item.originalName || 'Photo'}${item.addedBy ? `, ${byLine(item).toLowerCase()}` : ''}`}
      style={{ width: cell, height: cell, backgroundColor: c.surfaceHighlight }}
    >
      {hasNoCover(item) ? (
        <View testID={`shared-item-no-cover-${item.id}`} style={styles.noCover}>
          <TrackSleeve cover={null} size={28} idleInk={c.textSecondary} />
        </View>
      ) : item.type === 'document' && !item.thumbnailUrl ? (
        <View style={[styles.noCover, { gap: 6, padding: 8 }]}>
          <MaterialCommunityIcons name="file-outline" size={24} color={c.textSecondary} />
          <Text style={{ fontSize: 11, color: c.textSecondary }} numberOfLines={2}>{item.originalName}</Text>
        </View>
      ) : (
        <Image
          source={{ uri: getFullUrl(thumbOf(item)) }}
          style={{ width: '100%', height: '100%' }}
          contentFit="cover"
          transition={120}
          recyclingKey={`shared:${item.id}`}
        />
      )}
      {/* The badge says what a PICTURE belongs to; the placeholder
          is already a note. */}
      {item.type === 'video' || (item.type === 'audio' && !hasNoCover(item)) ? (
        <View style={styles.kindBadge}>
          <MaterialCommunityIcons
            name={item.type === 'video' ? 'play' : 'music-note'}
            size={11}
            color="#fff"
          />
        </View>
      ) : null}
      {/* Whose it is, on everything that is not mine. */}
      {item.addedBy && !item.mine ? <View style={styles.whoBadge} pointerEvents="none">{face(item, 20)}</View> : null}
    </Pressable>
  );

  const foot = (item, what) => (
    <View style={styles.byRow}>
      {face(item, 18)}
      <Text style={styles.byText} numberOfLines={1}>{byLine(item)}</Text>
      {item.canRemove ? (
        <ActionButton
          testID={`shared-remove-${item.id}`}
          onPress={() => remove(item)}
          accessibilityRole="button"
          accessibilityLabel={`Take ${what} off this board`}
          style={styles.takeOff}
        >
          <MaterialCommunityIcons name="close" size={17} color={c.textSecondary} />
        </ActionButton>
      ) : null}
    </View>
  );

  const renderNote = ({ item }) => (
    <View style={styles.card}>
      <Pressable
        testID={`shared-item-${item.id}`}
        onPress={() => { tapHaptic(); setNote(item); }}
        accessibilityRole="button"
        accessibilityLabel={`Open note, ${byLine(item).toLowerCase()}`}
        style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
      >
        <Text style={styles.cardText} numberOfLines={5}>{item.content || item.description || 'Empty note'}</Text>
        {item.mediaIds?.length ? (
          <Text style={styles.cardMeta}>{`${item.mediaIds.length} picture${item.mediaIds.length === 1 ? '' : 's'}`}</Text>
        ) : null}
      </Pressable>
      {foot(item, 'this note')}
    </View>
  );

  const renderCanvas = ({ item }) => (
    <View style={styles.card}>
      <Pressable
        testID={`shared-item-${item.id}`}
        onPress={() => openCanvas(item)}
        accessibilityRole="button"
        accessibilityLabel={`Open ${item.name}, ${byLine(item).toLowerCase()}`}
        style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
      >
        {item.mediaIds?.length ? (
          <View style={styles.canvasArt}>
            {item.mediaIds.map((id) => (
              <Image key={id} source={{ uri: mediaUrlFor(origin, id, 'preview') }} style={{ flex: 1 }} contentFit="cover" recyclingKey={`canvas:${id}`} />
            ))}
          </View>
        ) : null}
        <Text style={[styles.cardText, { fontWeight: '600' }]} numberOfLines={1}>{item.name}</Text>
        <Text style={styles.cardMeta}>{`${item.itemCount} on it`}</Text>
      </Pressable>
      {foot(item, item.name)}
    </View>
  );

  const covered = !!note || !!canvas || adding || !!playing;
  const at = lightbox === null ? null : Math.min(lightbox, items.length - 1);

  return (
    <EdgeSwipePage overlay visible={visible} onClose={onClose} swipeEnabled={lightbox === null && !covered}>
      <View style={[styles.page, { paddingTop: topInset }]}>
        <View style={styles.header}>
          <Pressable
            onPress={onClose}
            hitSlop={12}
            accessibilityRole="button"
            accessibilityLabel="Back to boards"
            style={styles.headerBack}
          >
            <MaterialCommunityIcons name="chevron-left" size={28} color={c.textPrimary} />
          </Pressable>
          <View style={styles.headerTitleSlot}>
            <Text style={styles.headerTitle} numberOfLines={1}>{board?.album}</Text>
            <Text style={styles.headerSubtitle} numberOfLines={1}>{subtitle}</Text>
          </View>
          {board?.mine && board.kind === 'album' && onManagePeople ? (
            <ActionButton
              testID="shared-board-people"
              onPress={() => onManagePeople(board.album)}
              accessibilityRole="button"
              accessibilityLabel={`Who is on ${board.album}`}
              style={styles.headerAction}
            >
              <MaterialCommunityIcons name="account-multiple-outline" size={21} color={c.textSecondary} />
            </ActionButton>
          ) : null}
          {board?.shareId ? (
            <ActionButton
              testID="shared-board-leave"
              onPress={leave}
              accessibilityRole="button"
              accessibilityLabel={`Leave ${board?.album}`}
              style={styles.headerAction}
            >
              <MaterialCommunityIcons name="exit-to-app" size={20} color={c.textSecondary} />
            </ActionButton>
          ) : null}
          {canAdd ? (
            <ActionButton
              testID="shared-board-add"
              haptic="light"
              onPress={() => setAdding(true)}
              accessibilityRole="button"
              accessibilityLabel={`Add something to ${board.album}`}
              style={styles.headerAction}
            >
              <MaterialCommunityIcons name="plus" size={26} color={c.textPrimary} />
            </ActionButton>
          ) : null}
        </View>
        {canAdd ? (
          <BoardPills
            theme={theme}
            value={type}
            counts={{ ...board.counts, ...(loading || error ? null : { [type]: total }) }}
            onChange={(t) => { if (t !== type) { tapHaptic(); setType(t); } }}
          />
        ) : null}

        {loading ? (
          <ActivityIndicator style={{ marginTop: 40 }} color={c.textSecondary} />
        ) : error ? (
          <View style={styles.empty}>
            <Text style={styles.emptyText}>{error}</Text>
          </View>
        ) : items.length === 0 ? (
          <View style={styles.empty}>
            <Text style={styles.emptyText}>
              {canAdd
                ? `${EMPTY[type]} Anyone on this board can add some. Tap + to put yours here.`
                : `${board?.ownerName || 'The owner'} hasn’t put anything in this board yet.`}
            </Text>
          </View>
        ) : (
          <FlatList {...SCROLL_INDICATOR}
            // A FlatList cannot change its column count while mounted.
            key={type}
            data={items}
            keyExtractor={(item) => String(item.id)}
            numColumns={type === 'media' ? COLUMNS : 1}
            columnWrapperStyle={type === 'media' ? { gap: GAP } : undefined}
            contentContainerStyle={{ gap: type === 'media' ? GAP : 12, paddingBottom: bottomInset + 24 }}
            onEndReached={loadMore}
            onEndReachedThreshold={0.6}
            ListFooterComponent={loadingMore
              ? <ActivityIndicator style={{ marginVertical: 16 }} color={c.textSecondary} />
              : null}
            renderItem={type === 'media' ? renderMedia : type === 'note' ? renderNote : renderCanvas}
          />
        )}

        {at !== null && at >= 0 && type === 'media' ? (
          <Lightbox
            items={items}
            index={at}
            onIndexChange={setLightbox}
            onClose={() => setLightbox(null)}
            onOpenItem={openItem}
            onRemove={remove}
            getFullUrl={getFullUrl}
          />
        ) : null}

        {adding ? (
          <AddToBoardPage
            board={board}
            startWith={type}
            api={api}
            theme={theme}
            getFullUrl={getFullUrl}
            topInset={topInset}
            bottomInset={bottomInset}
            onAdd={add}
            onClose={() => setAdding(false)}
          />
        ) : null}
      </View>

      <EdgeSwipePage overlay visible={!!note} onClose={() => setNote(null)}>
        <View style={[styles.page, { paddingTop: topInset }]}>
          <SubHeader styles={styles} c={c} title="Note" sub={note ? byLine(note) : ''} onBack={() => setNote(null)} />
          <ScrollView {...SCROLL_INDICATOR} contentContainerStyle={[styles.note, { paddingBottom: bottomInset + 24 }]}>
            <MarkdownText text={[note?.content, note?.description].filter(Boolean).join('\n\n')} style={styles.noteText} />
            {(note?.mediaIds || []).map((id) => (
              <Image key={id} source={{ uri: mediaUrlFor(origin, id, 'display') }} style={styles.notePicture} contentFit="contain" />
            ))}
          </ScrollView>
        </View>
      </EdgeSwipePage>

      <EdgeSwipePage overlay visible={!!canvas} onClose={() => setCanvas(null)}>
        <View style={[styles.page, { paddingTop: topInset }]}>
          <SubHeader styles={styles} c={c} title={canvas?.name || ''} sub={canvas ? `${canvas.by} · view only` : ''} onBack={() => setCanvas(null)} />
          {canvas?.board ? (
            <CanvasBoardView board={canvas.board} origin={origin} theme={theme} />
          ) : canvas?.failed ? (
            <View style={styles.empty}><Text style={styles.emptyText}>Could not open this canvas. It may have been taken off the board.</Text></View>
          ) : (
            <ActivityIndicator style={{ marginTop: 40 }} color={c.textSecondary} />
          )}
        </View>
      </EdgeSwipePage>

      <MediaLightbox
        visible={!!playing}
        uri={playing?.uri}
        headers={playing?.headers}
        isVideo
        onClose={() => setPlaying(null)}
      />
    </EdgeSwipePage>
  );
}

const EMPTY = { media: 'No photos or videos yet.', note: 'No notes yet.', canvas: 'No canvases yet.' };

/** The header of a page opened over this one. */
function SubHeader({ styles, c, title, sub, onBack }) {
  return (
    <View style={styles.header}>
      <Pressable onPress={onBack} hitSlop={12} accessibilityRole="button" accessibilityLabel="Back to the board" style={styles.headerBack}>
        <MaterialCommunityIcons name="chevron-left" size={28} color={c.textPrimary} />
      </Pressable>
      <View style={styles.headerTitleSlot}>
        <Text style={styles.headerTitle} numberOfLines={1}>{title}</Text>
        <Text style={styles.headerSubtitle} numberOfLines={1}>{sub}</Text>
      </View>
    </View>
  );
}

const makeStyles = (theme) => {
  const c = theme.colors;
  return StyleSheet.create({
    page: { flex: 1, backgroundColor: c.background },
    header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 8, paddingBottom: 10, gap: 4 },
    headerBack: { width: 36, height: 44, alignItems: 'center', justifyContent: 'center' },
    headerTitleSlot: { flex: 1, minWidth: 0 },
    headerTitle: { fontSize: 19, fontWeight: '700', color: c.textPrimary },
    headerSubtitle: { fontSize: 12, color: c.textTertiary || c.textSecondary, marginTop: 1 },
    headerAction: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
    empty: { paddingHorizontal: 28, paddingTop: 48, alignItems: 'center' },
    emptyText: { fontSize: 13.5, color: c.textSecondary, textAlign: 'center', lineHeight: 19 },
    card: {
      marginHorizontal: 16, borderRadius: 16, backgroundColor: c.surfaceElevated, paddingHorizontal: 14, paddingTop: 14,
    },
    cardText: { fontSize: 15, lineHeight: 21, color: c.textPrimary },
    cardMeta: { fontSize: 12, color: c.textSecondary, marginTop: 3 },
    byRow: { flexDirection: 'row', alignItems: 'center', gap: 7, minHeight: 44 },
    byText: { flex: 1, minWidth: 0, fontSize: 12, color: c.textSecondary },
    takeOff: { width: 44, height: 44, marginRight: -12, alignItems: 'center', justifyContent: 'center' },
    canvasArt: { flexDirection: 'row', gap: 2, height: 92, borderRadius: 10, overflow: 'hidden', marginBottom: 10, backgroundColor: c.surfaceHighlight },
    whoBadge: { position: 'absolute', left: 4, bottom: 4 },
    note: { paddingHorizontal: 18, paddingTop: 8, gap: 14 },
    noteText: { fontSize: 16, lineHeight: 23, color: c.textPrimary },
    notePicture: { width: '100%', aspectRatio: 4 / 3, borderRadius: 12, backgroundColor: c.surfaceHighlight },
    noCover: { flex: 1, alignItems: 'center', justifyContent: 'center' },
    kindBadge: {
      position: 'absolute', right: 4, bottom: 4,
      width: 18, height: 18, borderRadius: 9,
      alignItems: 'center', justifyContent: 'center',
      backgroundColor: 'rgba(0,0,0,0.5)',
    },
  });
};
