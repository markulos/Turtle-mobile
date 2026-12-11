/**
 * ShareTargetScreen
 *
 * Rendered when the OS launches the app via the iOS / Android Share
 * sheet. Receives a payload from expo-share-intent (text, URL, or
 * image files) and lets the user pick a Board destination.
 *
 * The screen answers two different questions, in this order:
 *
 * 1. WHAT should happen to it — three tiles across the top, always in the
 *    same order, so the choice is read rather than hunted for:
 *
 *      Download  the bytes. Shared photos land in the vault as-is; a link
 *                goes to the "Download" album, which the server
 *                ghost-downloads into the vault.
 *      Audio     the same link or file, sound only (outputKind:'audio'),
 *                into the Music Vault.
 *      Inbox     nothing is fetched at all — the LINK itself is what gets
 *                kept, for reading or downloading later.
 *
 *    A tile that cannot work for the current payload is not rendered, so
 *    there is never a button that quietly does nothing: a share of loose
 *    photos has no link, so it shows no Inbox.
 *
 * 2. WHERE it should live — everything below the tiles. Search reaches any
 *    board (project / tag / album) whether pinned or not, and typing a name
 *    that doesn't exist offers to create it, so a brand-new topic never
 *    requires a trip to the web app first. Pinned boards stay listed under
 *    "Suggested" for the one-tap common case.
 *
 * The two are visually distinct on purpose — tiles are verbs, rows are
 * places. Rendering "Download" as another board row was what made an ACTION
 * and a BOARD NAMED "Download" read as the same thing.
 *
 *   text/url → creates a note tagged with the board name, whichever KIND of
 *              board it is: project, tag and album all look the same in the
 *              existing notes schema, which stores a board as a tag string.
 *              (An album used to be the exception, and a reel filed on one
 *              was answered 200 and then kept nowhere the board could show
 *              it — most boards a person has ARE albums.)
 *   images   → uploaded to /api/share which writes them to media with
 *              tags=[boardName] AND a chat_log entry so they appear
 *              in the web chat preview pane.
 *
 * Lifecycle:
 *   - App.js detects `hasShareIntent` from useShareIntent() and renders
 *     this screen as a modal overlay instead of the normal tab nav.
 *   - Standard board taps hand text/link/image work to ShareUploadContext and
 *     dismiss immediately.
 *   - Music Vault file taps wait only for app-owned staging, then dismiss while
 *     native streaming continues; URL imports dismiss immediately.
 *   - Cancel button skips the POST and just resetShareIntent()s.
 *
 * Edge cases handled:
 *   - serverIP not configured → friendly "open Turtle on the web first"
 *     state with a Cancel button.
 *   - No pinned boards → friendly "pin a board on web first" state.
 *   - Network error during POST → inline error, user can retry.
 *   - HEIC images from iPhone → passed straight through; the server's
 *     Sharp pipeline already handles HEIC via heic-convert.
 */
import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import {
  View,
  Text,
  ScrollView,
  TouchableOpacity,
  ActivityIndicator,
  StyleSheet,
  Image,
} from 'react-native';
import Reanimated, { useSharedValue } from 'react-native-reanimated';
import { LinearGradient } from 'expo-linear-gradient';
import AppTextInput from '../components/AppTextInput';
import { SafeAreaView } from 'react-native-safe-area-context';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useTheme } from '../context/ThemeContext';
import { useServer } from '../context/ServerContext';
import { serverOrigin } from '../utils/serverOrigin';
import { useShareUpload } from '../context/ShareUploadContext';
import { impactHaptic, notifyHaptic } from '../utils/haptics';
import {
  classifySharedFile,
  isHttpImportUrl,
  isMediaLink,
  supportedAudioVideoFiles,
  supportedDocumentFiles,
} from '../utils/shareMediaClassifier';
import { FolderPickerSheet } from './TurtleScreen/components/FilesVault/FolderSheets';
import { SCROLL_INDICATOR } from '../utils/scrollIndicator';
import TimelineScrubber from './TurtleScreen/components/TimelineScrubber';
import ShareMediaChoice from './ShareMediaChoice';
import { boardLetterIndex, sortBoardsByName, SCRUB_MIN_BOARDS } from '../utils/boardIndex';

const AnimatedScrollView = Reanimated.createAnimatedComponent(ScrollView);

// Local cache of the boards list so the picker renders INSTANTLY on open
// instead of waiting on the network — we show the cached list immediately and
// refresh /boards in the background. Bumped suffix if the row shape changes.
const BOARDS_CACHE_KEY = 'shareBoardsCache:v1';

/** Which icon to show for each board kind. Keeps the per-kind config
 *  in one place so a future "folder" or "saved-search" kind only
 *  needs an entry here + on the server's VALID_KINDS set. */
const KIND_ICONS = {
  project: 'folder-multiple',
  tag: 'tag',
  album: 'image-multiple',
};

/* There was a KIND_LABELS map here — "Board" / "Tag" / "Album", drawn under
 * every row. It went on 2026-12-11: see the note in renderBoard. The KIND
 * itself is untouched and still rides on the pick, because it decides which
 * route the save takes; only the three names are gone from the screen. */

export default function ShareTargetScreen({ shareIntent, onDismiss }) {
  const { theme } = useTheme();
  const { api, serverIP, isConnected } = useServer();
  const { enqueueShare, enqueueAudioShare, enqueueFileShare } = useShareUpload();

  // ── State ────────────────────────────────────────────────────
  const [boards, setBoards] = useState([]);
  const [loadingBoards, setLoadingBoards] = useState(false);
  const [boardsError, setBoardsError] = useState(null);
  const [query, setQuery] = useState('');
  const [handoffError, setHandoffError] = useState(null);
  const [audioHandoffBusy, setAudioHandoffBusy] = useState(false);
  const [filePickerOpen, setFilePickerOpen] = useState(false);
  /**
   * ── A VIDEO LINK ASKS ONE QUESTION FIRST ────────────────────────────
   *
   * Mark, 2026-12-11: "if it is a video ask if user wants to save as video
   * or just audio."
   *
   * Shown INSTEAD of the sheet, not above it: the question is which of two
   * things this is, and a board picker underneath it would be a third thing
   * to read before answering. Answering "Video" hands it to the downloader;
   * "Just the sound" is the existing audio route.
   *
   * `mediaChoiceDone` is what lets Cancel on the chooser mean "back to the
   * sheet" rather than "out of the share" — and what stops the question
   * being asked twice if the screen re-renders after an answer.
   */
  const [mediaChoiceDone, setMediaChoiceDone] = useState(false);
  const audioHandoffInFlightRef = useRef(false);
  const audioHandoffDismissedRef = useRef(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // ── Derived: what is actually being shared? ─────────────────
  // expo-share-intent normalizes the payload across iOS/Android into
  // { text, webUrl, files } where files is an array of native file
  // objects with { path, mimeType, fileName }.
  const text = shareIntent?.text || null;
  const url = shareIntent?.webUrl || null;
  const files = Array.isArray(shareIntent?.files) ? shareIntent.files : [];
  const imageFiles = files.filter((file) => classifySharedFile(file) === 'image');
  const mediaFiles = supportedAudioVideoFiles(files);
  const documentFiles = supportedDocumentFiles(files);
  const hasImportUrl = isHttpImportUrl(url);
  const showAudioDestination = mediaFiles.length > 0 || hasImportUrl;
  const hasStandardContent = !!text || !!url || imageFiles.length > 0;

  // ── Fetch ALL boards on mount ───────────────────────────────
  // We pull the full universe (not ?pinned=1) so the search box can find
  // any project / tag / album. Each row carries an `isPinned` flag, which
  // we use to surface the curated subset first under "Suggested". The list
  // is alphabetised server-side (pinned-first when unfiltered).
  const loadBoards = useCallback(async () => {
    if (!isConnected) {
      // Only surface a hard error if we have nothing cached to show.
      setBoards((prev) => {
        if (prev.length === 0) setBoardsError('Not connected to the Turtle server.');
        return prev;
      });
      return;
    }
    setLoadingBoards(true);
    setBoardsError(null);
    try {
      const res = await api.get('/boards');
      const list = Array.isArray(res?.boards) ? res.boards : [];
      setBoards(list);
      // Write-through so the next share opens instantly on this list.
      AsyncStorage.setItem(BOARDS_CACHE_KEY, JSON.stringify(list)).catch(() => {});
    } catch (e) {
      console.error('[Share] Failed to load boards:', e);
      // Keep any cached list visible; only show the error if we have nothing.
      setBoards((prev) => {
        if (prev.length === 0) setBoardsError(e.message || 'Failed to load destinations.');
        return prev;
      });
    } finally {
      setLoadingBoards(false);
    }
  }, [api, isConnected]);

  // Hydrate from the local cache the moment the sheet opens, so the picker
  // paints immediately — the network refresh below then reconciles. We never
  // touch image data here (only on pick), keeping the open instant.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const raw = await AsyncStorage.getItem(BOARDS_CACHE_KEY);
        if (cancelled || !raw) return;
        const cached = JSON.parse(raw);
        if (Array.isArray(cached) && cached.length > 0) {
          // Don't clobber a fresh network result that may have already landed.
          setBoards((prev) => (prev.length > 0 ? prev : cached));
        }
      } catch (e) { /* ignore a corrupt cache — the fetch will repopulate it */ }
    })();
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    loadBoards();
  }, [loadBoards]);

  // ── Derived: search + sections ──────────────────────────────
  // When the user is searching we collapse to one flat result list across
  // every board. Otherwise we split into Suggested (pinned, quick-send)
  // and All boards (the rest).
  const q = query.trim().toLowerCase();
  const isAudioBoard = (board) => (
    board?.kind === 'album' && String(board?.name || '').toLowerCase() === 'audio'
  );
  const visibleBoards = hasStandardContent
    ? boards.filter((board) => !(showAudioDestination && isAudioBoard(board)))
    : [];
  const matches = q
    ? visibleBoards.filter((b) => String(b?.name || '').toLowerCase().includes(q))
    : null;
  const pinned = visibleBoards.filter((b) => b.isPinned);
  /**
   * A–Z, because the rail down the right only means something if it is.
   * Pinterest's sheet is Top choices, then every board alphabetically with a
   * letter index beside it — an index over an arbitrary order is a readout,
   * not an index.
   */
  const unpinned = sortBoardsByName(visibleBoards.filter((b) => !b.isPinned));
  const boardScrub = useMemo(() => boardLetterIndex(unpinned), [unpinned]);
  const showScrub = !matches && unpinned.length >= SCRUB_MIN_BOARDS;
  // Offer "create a new board" whenever the typed name doesn't already match an
  // existing board exactly (case-insensitive) — so a brand-new topic is one tap
  // away without leaving the share sheet.
  const exactMatch = q
    ? visibleBoards.some((b) => String(b?.name || '').toLowerCase() === q)
    : false;
  const canCreate = hasStandardContent && q.length > 0 && !exactMatch;
  // WHICH kind of board a new one is depends on what is being filed, because
  // the two registries are read by different screens:
  //
  //   photos only → 'album'. The photo vault lists albums, and only a REGISTERED
  //     album at that (server: computeAlbumsPayload). A tag board for a photo
  //     share tagged the photos with a name the vault would never list, so the
  //     board you just made was nowhere to be found.
  //   anything with words in it → 'tag'. A text or link share becomes a note
  //     tagged with the board name, and a board made of words belongs in the
  //     topic namespace the Notes rail reads — not in the photo vault's album
  //     registry, which would list an album with no photos in it.
  const newBoardKind = (imageFiles.length > 0 && !text && !url) ? 'album' : 'tag';
  // Only block the UI on the network when we have NOTHING cached to paint. Once
  // the cache (or a fetch) has populated boards, refreshes happen silently.
  const busyEmpty = hasStandardContent && loadingBoards && boards.length === 0;

  // ── What the A–Z rail reads ──────────────────────────────────────────
  // The same contract every other list gives TimelineScrubber: the live
  // offset and the scrollable range, as shared values. `maxScroll` is written
  // only when it CHANGES — each `sv.value =` from JS is its own job posted to
  // the UI thread, and the content height only moves on a relayout.
  const listRef = useRef(null);
  const listContentH = useRef(0);
  const listLayoutH = useRef(0);
  const scrollY = useSharedValue(0);
  const maxScroll = useSharedValue(1);
  const onListScroll = useCallback((e) => {
    const ne = e && e.nativeEvent;
    if (!ne) return;
    if (ne.contentSize?.height) listContentH.current = ne.contentSize.height;
    if (ne.layoutMeasurement?.height) listLayoutH.current = ne.layoutMeasurement.height;
    scrollY.value = (ne.contentOffset && ne.contentOffset.y) || 0;
    const next = Math.max(1, listContentH.current - listLayoutH.current);
    if (maxScroll.value !== next) maxScroll.value = next;
  }, [scrollY, maxScroll]);
  // A top-down list, so the drag fraction maps straight to an offset.
  const onScrubJump = useCallback((frac) => {
    const f = Math.min(1, Math.max(0, frac));
    const offset = f * Math.max(1, listContentH.current - listLayoutH.current);
    scrollY.value = offset;
    try { listRef.current?.scrollTo?.({ y: offset, animated: false }); }
    catch (e) { /* mid-layout — the next jump lands */ }
  }, [scrollY]);

  // ── Pick a board → hand off + dismiss ───────────────────────
  // Optimistic-by-default: we do NOT read or encode any image here. We hand the
  // board + the raw file refs to the app-level ShareUploadProvider, fire a
  // confirmation haptic, and dismiss IMMEDIATELY. The encode + upload run in the
  // background (owned by something that outlives this modal) and their progress /
  // outcome surface in the floating ShareUploadToast — so 10–30 large photos no
  // longer block the sheet.
  const pickBoard = (board) => {
    if (!hasStandardContent) return;
    notifyHaptic('success');
    enqueueShare({ board, text, url, imageFiles });
    onDismiss?.();
  };

  // ── The three top actions ────────────────────────────────────
  // Everything you can do with a share that ISN'T "file it on a board".
  // All three already exist server-side; this just names them plainly:
  //
  //   Download  → the bytes. Shared photos go to the vault as-is; a link goes
  //               to the "Download" album, which the server ghost-downloads.
  //   Audio     → the same link/file, but only the sound (outputKind:'audio').
  //   Inbox     → nothing is fetched. The link itself is what gets kept.
  const DOWNLOAD_BOARD = { kind: 'album', name: 'Download' };

  // A link can be fetched; loose photos are already bytes. Video/audio FILES
  // are deliberately excluded: the standard share path carries text, links and
  // images only, so offering "Download" for a shared video file would be a
  // button that quietly does nothing. Audio is that case's supported route.
  const canDownload = hasImportUrl || imageFiles.length > 0;
  const canInbox = !!url || !!text;

  /**
   * ── A PLAIN LINK NEEDS NO MENU ───────────────────────────────────────
   *
   * Mark, 2026-12-11: "let the ui be more minimalist and simple, match
   * Pinterest in simply having a board picker, then depending on medium if
   * it's just a link of some article or similar (not strictly a video or
   * audio link) just simply save it on board as a note, with hyperlink and a
   * save of quickview thumbnail."
   *
   * That is already what picking a board DOES with a link — `routes/notes`
   * runs `linkPreview.enrich()` at share time and patches the note's
   * thumbnail and description. The sheet was just hiding it: an article got
   * a row of three tiles ("Download / Audio / Inbox") above the picker, so
   * the thing that should be the whole interaction looked like one option of
   * four, and two of the three were wrong for an article anyway.
   *
   * So for a share that is ONLY a link or some text, there is no tile row.
   * The board picker is the screen, and a tap on a board is the save.
   *
   * Photos and media FILES keep theirs: for those the question genuinely is
   * what to do with the bytes, and there is no sensible default to collapse
   * to. The rule is not "fewer tiles", it is "no tile that is answering a
   * question this payload does not raise".
   */
  const askMediaChoice = !mediaChoiceDone && isMediaLink(url)
    && imageFiles.length === 0 && mediaFiles.length === 0 && documentFiles.length === 0;

  const linkOnlyShare = (!!url || !!text) && imageFiles.length === 0
    && mediaFiles.length === 0 && documentFiles.length === 0
    // …and NOT a video or a track. A YouTube link is "url-only" too, and it
    // is the one case where the menu is the whole point — hiding it there
    // would take Audio away from exactly the share that needs it.
    && !isMediaLink(url);
  const showActionTiles = !linkOnlyShare
    && (canDownload || showAudioDestination || canInbox || documentFiles.length > 0);

  const pickDownload = () => {
    if (!canDownload) return;
    // A link is handed to the downloader; bare photos just land in the vault.
    pickBoard(hasImportUrl ? DOWNLOAD_BOARD : null);
  };

  // Save the LINK and nothing else - no fetch, no media row. Images are dropped
  // on purpose: "Inbox" means the address, not the contents.
  const pickInbox = () => {
    if (!canInbox) return;
    notifyHaptic('success');
    enqueueShare({ board: null, text, url, imageFiles: [] });
    onDismiss?.();
  };

  const pickAudio = () => {
    if (audioHandoffInFlightRef.current) return;
    audioHandoffInFlightRef.current = true;
    setAudioHandoffBusy(true);
    setHandoffError(null);

    void (async () => {
      try {
        await enqueueAudioShare({
          mediaFiles,
          url: hasImportUrl ? url : null,
        });
      } catch (error) {
        audioHandoffInFlightRef.current = false;
        if (!mountedRef.current) return;
        setAudioHandoffBusy(false);
        setHandoffError(error.message || 'Could not preserve the shared media.');
        notifyHaptic('error');
        return;
      }

      if (!mountedRef.current || audioHandoffDismissedRef.current) return;
      audioHandoffDismissedRef.current = true;
      notifyHaptic('success');
      onDismiss?.();
    })();
  };

  // ── A single tappable destination row ───────────────────────
  // Tapping sends immediately (quick-send) — there's no confirm step.
  // Shared across the Suggested / All boards / search-results sections.
  const renderBoard = (b) => {
    const key = `${b.kind}::${b.name}`;
    return (
      <TouchableOpacity
        key={key}
        activeOpacity={0.75}
        onPressIn={() => impactHaptic('medium')}
        onPress={() => pickBoard(b)}
        style={[
          styles.boardRow,
          {
            backgroundColor: theme.colors.surface,
            borderColor: theme.colors.border,
          },
        ]}
      >
        <View style={[styles.boardIcon, { backgroundColor: theme.colors.surfaceElevated || theme.colors.surface }]}>
          <Icon
            name={KIND_ICONS[b.kind] || 'circle-outline'}
            size={18}
            color={theme.colors.textSecondary}
          />
        </View>
        <View style={{ flex: 1 }}>
          {/* ── EVERY ONE OF THESE IS A BOARD ────────────────────────────
              Mark, 2026-12-11: "would it be hard to unify the two even if
              it is just by naming so that every album is also a board …
              but not every board is an album just because these correspond
              to the media type they have".

              Underneath they already ARE one thing — project, tag and album
              all store as a tag string, which is why a link filed on any of
              them becomes the same note. The split was only ever in this
              list, where a second line said "Album" or "Tag" and made one
              named group look like three kinds of destination you had to
              choose between.

              So the kind line is gone and the name stands alone. What a
              board HOLDS is a fact about its contents, and the icon says
              it — a board with photos in it is an album, one without is
              just a board, and neither is a decision anybody has to make
              while they are three taps into saving something.

              The kind itself is untouched in the data and still rides on
              the pick, because it decides which route the save takes
              server-side. Renaming what is on screen must not quietly
              change where a thing lands. */}
          <Text style={[styles.boardName, { color: theme.colors.textPrimary }]} numberOfLines={1}>
            {b.name}
          </Text>
        </View>
        {/* Tapping hands off to the background uploader + dismisses instantly,
            so a static chevron is the only affordance needed here. */}
        <Icon name="chevron-right" size={22} color={theme.colors.textMuted} />
      </TouchableOpacity>
    );
  };

  // ── The "create a new board" row ────────────────────────────
  // Reuses the search box as the name field: type a destination that doesn't
  // exist, then tap this to create it AND send the share to it in one shot. The
  // server makes the board as part of accepting the share (`create: true`), so
  // there is no round trip to wait on here. Photos make an ALBUM, everything
  // else a tag — see newBoardKind for why that distinction is load-bearing.
  const renderCreateRow = (name) => {
    const makesAlbum = newBoardKind === 'album';
    return (
      <TouchableOpacity
        key="__create_new_board__"
        activeOpacity={0.75}
        onPressIn={() => impactHaptic('medium')}
        onPress={() => pickBoard({ kind: newBoardKind, name, create: true })}
        style={[
          styles.boardRow,
          {
            backgroundColor: theme.colors.surface,
            borderColor: theme.colors.accentSuccess,
            borderStyle: 'dashed',
          },
        ]}
        accessibilityRole="button"
        accessibilityLabel={`Create ${makesAlbum ? 'album' : 'board'} ${name} and send here`}
        testID="share-create-board"
      >
        <View style={[styles.boardIcon, { backgroundColor: theme.colors.surfaceElevated || theme.colors.surface }]}>
          <Icon name={makesAlbum ? 'image-plus' : 'plus'} size={18} color={theme.colors.accentSuccess} />
        </View>
        <View style={{ flex: 1 }}>
          <Text style={[styles.boardName, { color: theme.colors.textPrimary }]} numberOfLines={1}>
            Create “{name}”
          </Text>
          <Text style={[styles.boardKind, { color: theme.colors.textMuted }]}>
            {/* "New BOARD" either way. What it turns out to be is a fact
                about what you put in it, not a kind you picked up front —
                the row still says what will happen, which is the useful
                half, without naming two sorts of destination. */}
            {makesAlbum
              ? `New board · ${imageFiles.length === 1 ? 'the photo lands' : 'the photos land'} here`
              : 'New board · sends here'}
          </Text>
        </View>
        <Icon name="plus-circle-outline" size={22} color={theme.colors.accentSuccess} />
      </TouchableOpacity>
    );
  };

  // ── Render: status states ────────────────────────────────────
  // After a successful send we show a quick confirmation. After an
  // error we leave the picker visible with the error banner.

  // Not connected — usually means the user opened the share extension
  // without ever configuring the server URL in the main app.
  if (!isConnected && !serverIP) {
    return (
      <SafeAreaView style={[styles.root, { backgroundColor: theme.colors.background }]}>
        <Header onDismiss={onDismiss} title="Send to Turtle" theme={theme} />
        <View style={styles.centerState}>
          <Icon name="server-network-off" size={48} color={theme.colors.textMuted} />
          <Text style={[styles.centerTitle, { color: theme.colors.textPrimary }]}>
            Turtle isn't connected
          </Text>
          <Text style={[styles.centerBody, { color: theme.colors.textMuted }]}>
            Open the Turtle app and sign in to your server first, then come back to share.
          </Text>
        </View>
      </SafeAreaView>
    );
  }

  /**
   * The chooser stands in FRONT of the sheet, not inside it. Two halves and
   * a wave is the whole screen; a header and a board list under it would be
   * three things to read before answering a yes/no.
   */
  if (askMediaChoice) {
    return (
      <SafeAreaView style={[styles.root, { backgroundColor: theme.colors.background }]} edges={['left', 'right']}>
        <ShareMediaChoice
          theme={theme}
          onVideo={() => { setMediaChoiceDone(true); pickDownload(); }}
          onAudio={() => { setMediaChoiceDone(true); pickAudio(); }}
          // Out of the question, not out of the share: the sheet behind it is
          // still a perfectly good answer (file it on a board as a note).
          onCancel={() => setMediaChoiceDone(true)}
        />
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={[styles.root, { backgroundColor: theme.colors.background }]}>
      <Header onDismiss={onDismiss} title="Send to Turtle" theme={theme} />

      {/* A wash rather than a flat field. "give the backdrop a bit of a
          gradient" — a sheet this plain reads as unfinished on a single
          colour, and the lift has to be slight or it becomes the thing you
          look at instead of the boards. Two stops, both inside the theme's
          own surfaces, top-left to bottom-right so it never lines up with
          the rows. pointerEvents none: it is paint, not a surface. */}
      <LinearGradient
        pointerEvents="none"
        colors={[theme.colors.surface, theme.colors.background]}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={StyleSheet.absoluteFill}
      />
      <AnimatedScrollView
        {...SCROLL_INDICATOR}
        ref={listRef}
        onScroll={onListScroll}
        scrollEventThrottle={16}
        contentContainerStyle={styles.scrollContent}
        keyboardShouldPersistTaps="handled"
      >
        {/* Preview — show what is about to be sent */}
        <SharePreview
          text={text}
          url={url}
          imageFiles={imageFiles}
          mediaFiles={mediaFiles}
          documentFiles={documentFiles}
          theme={theme}
        />

        {/* ── The three things you can do with a share ─────────────────
            One row, always in the same order, so the choice is read at a
            glance instead of hunted for among board rows. Anything that
            cannot work for THIS payload is not rendered - a share of loose
            photos has no link to keep, so it shows no Inbox. */}
        {showActionTiles && (
          <>
            <Text style={[styles.sectionLabel, { color: theme.colors.textSecondary, marginTop: 4 }]}>
              Save as
            </Text>
            <View style={styles.actionRow}>
              {canDownload && (
                <ActionTile
                  theme={theme}
                  icon="tray-arrow-down"
                  tint={theme.colors.accentInfo}
                  title="Download"
                  subtitle="Keep the file"
                  accessibilityLabel="Download - keep the file"
                  onPress={pickDownload}
                />
              )}
              {showAudioDestination && (
                <ActionTile
                  theme={theme}
                  icon="music-note"
                  tint={theme.colors.accentSuccess}
                  title="Audio"
                  subtitle="Just the sound"
                  accessibilityLabel="Audio - just the sound"
                  busy={audioHandoffBusy}
                  onPress={pickAudio}
                />
              )}
              {canInbox && (
                <ActionTile
                  theme={theme}
                  icon="bookmark-outline"
                  tint={theme.colors.textSecondary}
                  title="Inbox"
                  subtitle="Link only"
                  accessibilityLabel="Inbox - save the link only"
                  onPress={pickInbox}
                />
              )}
              {documentFiles.length > 0 && (
                <ActionTile
                  theme={theme}
                  icon="folder-outline"
                  tint={theme.colors.accentInfo}
                  title="Files"
                  subtitle={documentFiles.length === 1 ? 'Into a folder' : `${documentFiles.length} files`}
                  accessibilityLabel="Files - into a folder"
                  onPress={() => setFilePickerOpen(true)}
                />
              )}
            </View>
          </>
        )}

        {!!handoffError && (
          <View style={[styles.errorBanner, { backgroundColor: 'rgba(248,113,113,0.10)', borderColor: 'rgba(248,113,113,0.3)' }]}>
            <Icon name="alert-circle-outline" size={16} color={theme.colors.accentError} />
            <Text style={{ color: theme.colors.accentError, flex: 1, fontSize: 13 }}>{handoffError}</Text>
          </View>
        )}


        {/* Search box — find any board (even unpinned) OR name a new one to
            create. Shown as soon as we have anything to show (cached list paints
            instantly); hidden only while the FIRST load is running with nothing
            cached, or on a hard error. */}
        {hasStandardContent && !busyEmpty && !boardsError && (
          <>
            <Text style={[styles.sectionLabel, { color: theme.colors.textSecondary }]}>
              {linkOnlyShare ? 'Save to' : 'Or file it on a board'}
            </Text>
          <View style={[styles.searchBox, { backgroundColor: theme.colors.surface, borderColor: theme.colors.border }]}>
            <Icon name="magnify" size={18} color={theme.colors.textMuted} />
            <AppTextInput
              value={query}
              onChangeText={setQuery}
              placeholder="Search boards, or type a new name"
              placeholderTextColor={theme.colors.textMuted}
              style={[styles.searchInput, { color: theme.colors.textPrimary }]}
              autoCapitalize="none"
              autoCorrect={false}
              returnKeyType="search"
            />
            {query.length > 0 && (
              <TouchableOpacity onPress={() => setQuery('')} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
                <Icon name="close-circle" size={18} color={theme.colors.textMuted} />
              </TouchableOpacity>
            )}
          </View>
          </>
        )}

        {busyEmpty && (
          <View style={styles.centerState}>
            <ActivityIndicator color={theme.colors.primary} />
          </View>
        )}

        {hasStandardContent && boardsError && (
          <View style={[styles.errorBanner, { backgroundColor: 'rgba(248,113,113,0.10)', borderColor: 'rgba(248,113,113,0.3)' }]}>
            <Icon name="cloud-off-outline" size={16} color={theme.colors.accentError} />
            <Text style={{ color: theme.colors.accentError, flex: 1, fontSize: 13 }}>{boardsError}</Text>
            <TouchableOpacity onPress={loadBoards}>
              <Text style={{ color: theme.colors.accentError, fontWeight: '600', fontSize: 13 }}>Retry</Text>
            </TouchableOpacity>
          </View>
        )}

        {!hasStandardContent && !showAudioDestination && documentFiles.length === 0 && (
          <View style={styles.centerState}>
            <Icon name="file-cancel-outline" size={36} color={theme.colors.textMuted} />
            <Text style={[styles.centerTitle, { color: theme.colors.textPrimary, fontSize: 15 }]}>
              Unsupported share
            </Text>
            <Text style={[styles.centerBody, { color: theme.colors.textMuted, fontSize: 12 }]}>
              Turtle can send text, links, images, audio, and video from this screen.
            </Text>
          </View>
        )}

        {hasStandardContent && !busyEmpty && !boardsError && visibleBoards.length === 0 && !q && (
          <View style={styles.centerState}>
            <Icon name="folder-off-outline" size={36} color={theme.colors.textMuted} />
            <Text style={[styles.centerTitle, { color: theme.colors.textPrimary, fontSize: 15 }]}>
              No boards yet
            </Text>
            <Text style={[styles.centerBody, { color: theme.colors.textMuted, fontSize: 12 }]}>
              Type a name in the box above to create your first board and send this straight to it.
            </Text>
          </View>
        )}

        {/* Searching → the "create new board" row (when the name is new) on top,
            then a flat result list across every board. */}
        {hasStandardContent && !busyEmpty && !boardsError && matches && (
          <>
            {canCreate && renderCreateRow(query.trim())}
            {matches.length > 0 ? (
              <>
                <Text style={[styles.sectionLabel, { color: theme.colors.textSecondary, marginTop: canCreate ? 18 : 0 }]}>
                  {matches.length} result{matches.length === 1 ? '' : 's'}
                </Text>
                {matches.map(renderBoard)}
              </>
            ) : !canCreate ? (
              <View style={styles.centerState}>
                <Icon name="magnify-close" size={32} color={theme.colors.textMuted} />
                <Text style={[styles.centerBody, { color: theme.colors.textMuted, fontSize: 13 }]}>
                  No boards match “{query.trim()}”.
                </Text>
              </View>
            ) : null}
          </>
        )}

        {/* Not searching → Suggested (pinned, quick-send) then All boards. */}
        {hasStandardContent && !busyEmpty && !boardsError && !matches && visibleBoards.length > 0 && (
          <>
            {pinned.length > 0 && (
              <>
                <Text style={[styles.sectionLabel, { color: theme.colors.textSecondary }]}>
                  Suggested
                </Text>
                {pinned.map(renderBoard)}
              </>
            )}
            {unpinned.length > 0 && (
              <>
                <Text style={[styles.sectionLabel, { color: theme.colors.textSecondary, marginTop: pinned.length > 0 ? 18 : 0 }]}>
                  All boards
                </Text>
                {unpinned.map(renderBoard)}
              </>
            )}
          </>
        )}
      </AnimatedScrollView>

      {/* The A–Z rail, the same component the photo grid and the music vault
          use — top-down here (`inverted={false}`), because this list reads
          downwards from A. It indexes the ALPHABETICAL section only, which is
          why it is hidden while searching: a result set is already the answer
          to "find me this one", and an index over it indexes nothing. */}
      {showScrub && (
        <TimelineScrubber
          scrollY={scrollY}
          maxScroll={maxScroll}
          data={boardScrub}
          onJump={onScrubJump}
          inverted={false}
          topInset={8}
          bottomInset={16}
          accent={theme.colors.accent || theme.colors.accentInfo}
          dark={theme.mode === 'dark'}
        />
      )}

      {filePickerOpen && (
        <FolderPickerSheet
          title="File into"
          // THE COVER BASE, which this call site never passed — so every
          // folder fell back to its tinted initial and the picker looked
          // like it had no thumbnails at all. It always had them; it had
          // nowhere to resolve the URLs from (FolderTile).
          base={serverOrigin(serverIP)}
          onClose={() => setFilePickerOpen(false)}
          onPick={(target) => {
            setFilePickerOpen(false);
            void (async () => {
              try {
                await enqueueFileShare({ mediaFiles: documentFiles, folderId: target.id === 'unfiled' ? null : target.id, folderName: target.name });
              } catch (error) {
                if (!mountedRef.current) return;
                setHandoffError(error.message || 'Could not file the shared documents.');
                notifyHaptic('error');
                return;
              }
              if (!mountedRef.current) return;
              notifyHaptic('success');
              onDismiss?.();
            })();
          }}
          theme={theme}
        />
      )}
    </SafeAreaView>
  );
}

// ── ActionTile ───────────────────────────────────────────────
// One of the top-row choices. Deliberately a TILE and not another board-style
// row: these are verbs, the rows below are places, and making them look alike
// was why "download" and "a board called Download" felt like the same thing.
function ActionTile({ theme, icon, tint, title, subtitle, onPress, busy = false, accessibilityLabel }) {
  return (
    <TouchableOpacity
      activeOpacity={0.75}
      disabled={busy}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel || title}
      accessibilityState={{ busy, disabled: busy }}
      onPressIn={() => { if (!busy) impactHaptic('medium'); }}
      onPress={onPress}
      style={[
        styles.actionTile,
        {
          backgroundColor: theme.colors.surface,
          borderColor: theme.colors.border,
          opacity: busy ? 0.6 : 1,
        },
      ]}
    >
      <View style={[styles.actionIcon, { backgroundColor: theme.colors.surfaceElevated || theme.colors.background }]}>
        {busy
          ? <ActivityIndicator size="small" color={tint} />
          : <Icon name={icon} size={20} color={tint} />}
      </View>
      <Text style={[styles.actionTitle, { color: theme.colors.textPrimary }]} numberOfLines={1}>
        {title}
      </Text>
      <Text style={[styles.actionSubtitle, { color: theme.colors.textMuted }]} numberOfLines={1}>
        {subtitle}
      </Text>
    </TouchableOpacity>
  );
}

// ── Header ───────────────────────────────────────────────────
function Header({ onDismiss, title, theme }) {
  return (
    <View style={[styles.header, { borderBottomColor: theme.colors.border }]}>
      <Text style={[styles.headerTitle, { color: theme.colors.textPrimary }]}>{title}</Text>
      <TouchableOpacity onPress={onDismiss} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
        <Text style={[styles.headerCancel, { color: theme.colors.primary }]}>Cancel</Text>
      </TouchableOpacity>
    </View>
  );
}

// ── SharePreview ─────────────────────────────────────────────
// Compact summary of the share payload at the top of the screen, so
// the user can confirm what they're about to send.
function SharePreview({ text, url, imageFiles, mediaFiles, documentFiles, theme }) {
  const hasImages = imageFiles.length > 0;
  const hasMedia = mediaFiles.length > 0;
  const hasDocuments = documentFiles.length > 0;
  const hasText = !!text;
  const hasUrl = !!url;

  return (
    <View
      style={[
        styles.preview,
        {
          backgroundColor: theme.colors.surface,
          borderColor: theme.colors.border,
        },
      ]}
    >
      {hasImages && (
        <>
          {/* Count header so a big multi-select reads at a glance — tapping a
              board below sends all of them ("Send 8 photos"). */}
          <View style={styles.previewCountRow}>
            <Icon name="image-multiple" size={16} color={theme.colors.textSecondary} />
            <Text style={[styles.previewCount, { color: theme.colors.textPrimary }]}>
              {imageFiles.length === 1 ? 'Send 1 photo' : `Send ${imageFiles.length} photos`}
            </Text>
          </View>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={{ gap: 8, paddingVertical: 4 }}
          >
            {imageFiles.map((f, i) => (
              <Image
                key={i}
                source={{ uri: f.path }}
                style={styles.previewThumb}
                resizeMode="cover"
              />
            ))}
          </ScrollView>
        </>
      )}
      {hasMedia && (
        <View style={styles.previewRow}>
          <Icon name="music-note-plus" size={16} color={theme.colors.textSecondary} />
          <Text style={{ color: theme.colors.textPrimary, flex: 1, fontSize: 13 }}>
            {mediaFiles.length === 1
              ? `Send ${mediaFiles[0]?.fileName || '1 audio/video file'}`
              : `Send ${mediaFiles.length} audio/video files`}
          </Text>
        </View>
      )}
      {hasDocuments && (
        <View style={styles.previewRow}>
          <Icon name="file-document-outline" size={16} color={theme.colors.textSecondary} />
          <Text style={{ color: theme.colors.textPrimary, flex: 1, fontSize: 13 }}>
            {documentFiles.length} document{documentFiles.length === 1 ? '' : 's'}
          </Text>
        </View>
      )}
      {hasUrl && (
        <View style={styles.previewRow}>
          <Icon name="link-variant" size={16} color={theme.colors.textSecondary} />
          <Text
            style={{ color: theme.colors.textPrimary, flex: 1, fontSize: 13 }}
            numberOfLines={2}
          >
            {url}
          </Text>
        </View>
      )}
      {hasText && (
        <View style={styles.previewRow}>
          <Icon name="text" size={16} color={theme.colors.textSecondary} />
          <Text
            style={{ color: theme.colors.textPrimary, flex: 1, fontSize: 13, lineHeight: 18 }}
            numberOfLines={4}
          >
            {text}
          </Text>
        </View>
      )}
      {!hasImages && !hasMedia && !hasDocuments && !hasText && !hasUrl && (
        <Text style={{ color: theme.colors.textMuted, fontSize: 13, fontStyle: 'italic' }}>
          Empty share
        </Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  headerTitle: { fontSize: 17, fontWeight: '600' },
  headerCancel: { fontSize: 15, fontWeight: '500' },
  scrollContent: { padding: 16, paddingBottom: 40 },
  preview: {
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 12,
    marginBottom: 18,
    gap: 8,
  },
  previewRow: { flexDirection: 'row', gap: 8, alignItems: 'flex-start' },
  previewCountRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  previewCount: { fontSize: 13, fontWeight: '600' },
  previewThumb: { width: 88, height: 88, borderRadius: 8, backgroundColor: '#222' },
  // The three top actions. Equal-width tiles so no option looks like the
  // default, and tall enough that the label + one line of explanation both fit
  // without truncating on a narrow phone.
  actionRow: {
    flexDirection: 'row',
    gap: 10,
    marginBottom: 20,
  },
  actionTile: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 14,
    paddingHorizontal: 6,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    gap: 6,
  },
  actionIcon: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  actionTitle: { fontSize: 13.5, fontWeight: '700' },
  actionSubtitle: { fontSize: 10.5, fontWeight: '500' },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    marginBottom: 16,
  },
  searchInput: {
    flex: 1,
    fontSize: 15,
    padding: 0,
  },
  sectionLabel: {
    fontSize: 11,
    fontWeight: '600',
    textTransform: 'uppercase',
    letterSpacing: 0.7,
    marginBottom: 8,
  },
  boardRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 12,
    paddingHorizontal: 14,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    marginBottom: 8,
  },
  boardIcon: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  boardName: { fontSize: 15, fontWeight: '500' },
  boardKind: { fontSize: 11, marginTop: 2 },
  errorBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    padding: 10,
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
    marginBottom: 14,
  },
  centerState: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 32,
    paddingHorizontal: 32,
    gap: 12,
  },
  centerTitle: { fontSize: 17, fontWeight: '600' },
  centerBody: { fontSize: 13, textAlign: 'center', lineHeight: 19 },
});
