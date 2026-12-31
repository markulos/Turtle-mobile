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
 *    "Suggested" for the one-tap common case, and the rest run A–Z under a
 *    letter rail (BoardLetterRail).
 *
 * THE LOOK IS PINTEREST'S SAVE SHEET, by name: Mark, 2026-12-11, "match the
 * style of the share to board from external app to be like the pinterest add
 * to board with a black gradient backdrop and match the index style too." A
 * black gradient whatever the app's theme is (see SHEET), rows with no card
 * around them, a cover-sized tile per board, and an alphabet down the right
 * that is letters and nothing else.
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
  useWindowDimensions,
  Keyboard,
  StatusBar,
} from 'react-native';
import { Image as Picture } from 'expo-image';
import Reanimated, {
  Easing, cancelAnimation, useAnimatedStyle, useSharedValue, withRepeat, withSequence, withTiming,
} from 'react-native-reanimated';
import { LinearGradient } from 'expo-linear-gradient';
import AppTextInput from '../components/AppTextInput';
import { SafeAreaView } from 'react-native-safe-area-context';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useTheme, DARK_THEME } from '../context/ThemeContext';
import { hexToRgb } from '../utils/accentColor';
import { useServer } from '../context/ServerContext';
import { serverOrigin } from '../utils/serverOrigin';
import { useShareUpload } from '../context/ShareUploadContext';
import { normalizeAlbumsPayload } from '../utils/photoVaultBoards';
import { impactHaptic, notifyHaptic, markGesture } from '../utils/haptics';
import {
  classifySharedFile,
  isHttpImportUrl,
  supportedAudioVideoFiles,
  supportedDocumentFiles,
} from '../utils/shareMediaClassifier';
import { FolderPickerSheet } from './TurtleScreen/components/FilesVault/FolderSheets';
import { scrollIndicator } from '../utils/scrollIndicator';
import { INPUT_FIELD } from '../utils/inputField';
import { useLinkPreviewState } from '../utils/useLinkPreview';
import BoardLetterRail, { RAIL_WIDTH } from '../components/BoardLetterRail';
import ShareMediaChoice from './ShareMediaChoice';
import { boardAlphabet, sortBoardsByName, rankBoardMatches, groupBoardsByName, boardForShare, SCRUB_MIN_BOARDS } from '../utils/boardIndex';
import { musicPlaylists } from '../utils/musicBoards';

/**
 * ── THE SHEET IS BLACK, WHATEVER THE APP IS ────────────────────────────
 *
 * Mark, 2026-12-11: "match the style of the share to board from external app
 * to be like the pinterest add to board with a black gradient backdrop."
 *
 * He asked for it from a phone running the app in its LIGHT theme, which is
 * the whole point: this screen is not a page of the app. It is a sheet the OS
 * throws up over whatever you were already in — Chrome, Instagram, Photos —
 * and the one thing every app's share sheet has in common is that it belongs
 * to nobody's colour scheme. Pinterest's is black in both of its themes for
 * the same reason.
 *
 * So the sheet carries its own palette rather than the theme's, and the whole
 * share flow takes it (see `sheetTheme`) — the chooser and the folder picker
 * included, or answering the video question would flash cream and then land
 * on black.
 *
 * The ACCENT is the exception and is read live from the theme. The colour is
 * the one part of this that is Mark's rather than the sheet's, and a share
 * sheet that forgot it would be the one screen in the app that does.
 */
const SHEET = {
  /**
   * The backdrop. Three stops, top-down: a warm step off black at the top,
   * black by the bottom. Vertical because the rows are no longer boxes to
   * line up with, and light-from-above is what makes a flat field read as a
   * surface rather than as an unpainted screen.
   *
   * The top stop is DARK_THEME's own `surface` and the bottom its
   * `background`, so the sheet is recognisably this app's black and not a
   * second, colder one.
   */
  gradient: ['#141110', '#090807', '#000000'],
  gradientStops: [0, 0.55, 1],
  ink: '#FFFFFF',
  inkSecondary: 'rgba(255,255,255,0.70)',
  inkMuted: 'rgba(255,255,255,0.42)',
  /** The rounded square behind a board's glyph — Pinterest's cover slot. */
  tile: 'rgba(255,255,255,0.09)',
  field: 'rgba(255,255,255,0.06)',
  fieldBorder: 'rgba(255,255,255,0.16)',
  success: '#4ADE80',
  error: '#F87171',
  info: '#60A5FA',
};

/** The sheet's gutter. Named because the hero has to pay it back to bleed. */
const PAGE_PAD = 16;

/**
 * The link picture's height, as a share of the window. 2026-12-12: a portrait
 * reel's picture used to load at 694pt and push the search field and every
 * board off the screen. One height, from the first frame to the loaded one.
 */
const HERO_HEIGHT_FRACTION = 0.33;
export const heroHeightFor = (windowHeight) => Math.round((windowHeight || 0) * HERO_HEIGHT_FRACTION);

/**
 * The placeholder's wash. Three stops of white at very low alpha, brighter
 * through the middle — enough that the block has soft lighting instead of
 * one flat tone, and nowhere near enough to read as content.
 */
const SKELETON_WASH = ['rgba(255,255,255,0.03)', 'rgba(255,255,255,0.10)', 'rgba(255,255,255,0.03)'];

// Local cache of the boards list so the picker renders INSTANTLY on open
// instead of waiting on the network — we show the cached list immediately and
// refresh /boards in the background. Bumped suffix if the row shape changes.
const BOARDS_CACHE_KEY = 'shareBoardsCache:v1';
/** Each board's first picture, by name in small letters, kept for the same reason. */
const COVERS_CACHE_KEY = 'shareBoardCovers:v1';
/**
 * The playlist names, kept so the second share of a track paints them
 * instantly. Only the NAMES and counts are stored, never the library they
 * were derived from — this is a few hundred bytes beside the ~300 media rows
 * it came out of, and the rows themselves are nobody's business to cache.
 */
const PLAYLISTS_CACHE_KEY = 'sharePlaylistsCache:v1';
/**
 * The same page the music tab's own library is read on
 * (context/MusicPlayerContext). Deliberately the same call, so the playlists
 * offered here are the playlists Mark sees there rather than a second
 * opinion built from a different window onto the library.
 */
const AUDIO_LIBRARY_QUERY = '/media/gallery?kind=audio&limit=300&order=desc&sortBy=upload';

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
  const { theme: appTheme } = useTheme();
  /**
   * The theme this whole sheet is drawn in — the app's DARK palette with the
   * user's accent folded back in, whatever the app itself is set to. See the
   * SHEET note above for why the sheet is not the app's colour.
   *
   * Built from DARK_THEME rather than hand-written so a child that reads a
   * token this screen never mentions (FolderPickerSheet reads a good dozen)
   * still gets a dark one. The accent-derived keys are rebuilt exactly as
   * ThemeProvider builds them for dark mode, because they are the ones it
   * ADDS to the base palette — take them from `appTheme` instead and a
   * light-mode `accentInk` (darkened to carry on an off-white page) arrives
   * on a black one, and the border wash comes at the light alphas.
   */
  const theme = useMemo(() => {
    const accent = appTheme?.colors?.accent || DARK_THEME.colors.accentInfo;
    const rgb = hexToRgb(accent);
    const wash = (a) => (rgb ? `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, ${a})` : DARK_THEME.colors.border);
    return {
      ...DARK_THEME,
      colors: {
        ...DARK_THEME.colors,
        accent,
        accentInfo: accent,
        accentInk: accent,
        border: wash(0.22),
        borderStrong: wash(0.4),
        borderNeutral: DARK_THEME.colors.border,
      },
    };
  }, [appTheme]);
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
  /**
   * What the chooser was answered with: 'video' | 'audio' | 'inbox', or null
   * while the question still stands. It replaced a plain "done" flag when
   * the answer stopped finishing the share and started being carried into
   * it — Mark, 2026-12-12, "then follow it through with picking the board".
   *
   * `''` is the third state and it matters: the question was DISMISSED
   * (cancel), so the sheet must not ask again, and nothing was chosen, so
   * the board tap files a plain note.
   */
  const [mediaChoice, setMediaChoice] = useState(null);
  const mediaChoiceDone = mediaChoice !== null;
  /**
   * ── THE KEYBOARD TAKES THE SCREEN, SO THE SCREEN GIVES WAY ───────────
   *
   * Mark, 2026-12-12: "on keyboard open make the searchbar go up and just
   * have the list of boards under it."
   *
   * With the keyboard up there is about a third of the sheet left, and the
   * sheet was spending most of it on a full-bleed hero and a row of tiles —
   * so a search that is meant to narrow ninety boards showed two of them.
   *
   * Everything ABOVE the field stands down while it has focus. Not a
   * scroll-to-offset: the content above would still be there, one flick
   * away, and the list would still be a sliver. And not an animated
   * height, which is the app's own rule against — the keyboard's own
   * motion covers the change, and racing it would be the second animation
   * nobody asked for.
   */
  const [searching, setSearching] = useState(false);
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

  // A board's picture says which one it is before its name is read. `/boards`
  // has none, the vault's own list has, so it is asked for after: the names
  // never wait for it, and without it the rows are what they were.
  const [covers, setCovers] = useState({});
  useEffect(() => {
    let gone = false;
    AsyncStorage.getItem(COVERS_CACHE_KEY)
      .then((raw) => { if (raw && !gone) setCovers((prev) => (Object.keys(prev).length ? prev : JSON.parse(raw))); })
      .catch(() => {});
    if (isConnected) {
      Promise.resolve(api.get('/media/albums')).then((res) => {
        if (!res?.success || gone) return;
        const { coversByName } = normalizeAlbumsPayload(res);
        const first = {};
        Object.entries(coversByName || {}).forEach(([name, list]) => { if (list?.[0]) first[name.toLowerCase()] = list[0]; });
        setCovers(first);
        AsyncStorage.setItem(COVERS_CACHE_KEY, JSON.stringify(first)).catch(() => {});
      }).catch(() => {});
    }
    return () => { gone = true; };
  }, [api, isConnected]);
  const coverOf = useCallback((name) => {
    const at = covers[String(name || '').toLowerCase()];
    if (!at) return null;
    return /^https?:/.test(at) ? at : `${serverOrigin(serverIP)}${at.startsWith('/') ? '' : '/'}${at}`;
  }, [covers, serverIP]);

  /**
   * ── A TRACK GOES IN A PLAYLIST, NOT ON A BOARD ───────────────────────
   *
   * Mark, 2026-12-24: "if music vault is chosen, let the choice of picks on
   * where to store be the music playlists."
   *
   * Answering "Just the sound" and then being shown `Egypt 2022`, `Recipes`
   * and eighty-eight other boards is being asked the right question against
   * the wrong list. A playlist IS a board — the same tag — so the rows
   * render identically; it is only the SET that has to narrow.
   *
   * Which set, it cannot ask the rest of the app. `MusicPlayerContext` holds
   * the whole audio library and derives exactly this (its `playlistIndex`),
   * but this screen is mounted ABOVE that provider in App.js — the share
   * sheet renders instead of the tab navigator, not inside it — so the
   * library has to be read here.
   *
   * Read LATE and read once: not on mount, because the overwhelming majority
   * of shares are not audio and this is ~300 rows; only when the Music Vault
   * has actually been chosen, by which point the person is already looking at
   * the list and the cached names are usually already under them.
   */
  const [playlists, setPlaylists] = useState([]);
  const [loadingPlaylists, setLoadingPlaylists] = useState(false);
  const playlistsAskedRef = useRef(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const raw = await AsyncStorage.getItem(PLAYLISTS_CACHE_KEY);
        if (cancelled || !raw) return;
        const cached = JSON.parse(raw);
        if (Array.isArray(cached) && cached.length > 0) {
          setPlaylists((prev) => (prev.length > 0 ? prev : cached));
        }
      } catch (e) { /* a corrupt cache costs one fetch, nothing more */ }
    })();
    return () => { cancelled = true; };
  }, []);

  const loadPlaylists = useCallback(async () => {
    if (!isConnected || playlistsAskedRef.current) return;
    playlistsAskedRef.current = true;
    setLoadingPlaylists(true);
    try {
      const res = await api.get(AUDIO_LIBRARY_QUERY);
      const rows = Array.isArray(res?.items) ? res.items : (Array.isArray(res?.media) ? res.media : []);
      const found = musicPlaylists(rows)
        .sort((a, b) => b.trackCount - a.trackCount);
      if (found.length === 0) return;   // keep whatever the cache had
      setPlaylists(found);
      AsyncStorage.setItem(PLAYLISTS_CACHE_KEY, JSON.stringify(found)).catch(() => {});
    } catch (e) {
      // No error state of its own: the board list below is a working
      // fallback, and a share that cannot reach the pond has a louder
      // problem than which names it offers.
      playlistsAskedRef.current = false;
    } finally {
      setLoadingPlaylists(false);
    }
  }, [api, isConnected]);

  // ── Derived: search + sections ──────────────────────────────
  // When the user is searching we collapse to one flat result list across
  // every board. Otherwise we split into Suggested (pinned, quick-send)
  // and All boards (the rest).
  const q = query.trim().toLowerCase();
  const isAudioBoard = (board) => (
    board?.kind === 'album' && String(board?.name || '').toLowerCase() === 'audio'
  );
  /**
   * Is the Music Vault the answer to "what should happen to it"? Then the
   * answer to "where should it live" is a playlist. See loadPlaylists.
   */
  const filingAudio = mediaChoice === 'audio';
  useEffect(() => { if (filingAudio) loadPlaylists(); }, [filingAudio, loadPlaylists]);

  /**
   * The playlists as BOARD ROWS, so everything below renders unchanged.
   *
   * A playlist is a tag, so most of these already exist in `boards` and the
   * registered row is the better one to use — it carries the cover art and
   * the `kinds` that `boardForShare` files under. A playlist with no row
   * (a tag only audio carries, which the boards registry need not list) is
   * synthesised as an album, which is the kind the vault's own registry
   * keeps playlists under.
   */
  const audioDestinations = useMemo(() => {
    if (!filingAudio) return [];
    const byName = new Map();
    for (const row of groupBoardsByName(boards)) {
      byName.set(String(row?.name || '').trim().toLowerCase(), row);
    }
    return playlists.map(({ name }) => {
      const existing = byName.get(name.trim().toLowerCase());
      // `isPlaylist` only picks the glyph — see KIND_ICONS at the row. It is
      // NOT carried into the pick: `boardForShare` files under the kinds the
      // name really has, and inventing one here would change where it lands.
      return { ...(existing || { kind: 'album', name }), isPlaylist: true };
    });
  }, [filingAudio, playlists, boards]);

  // One row per name (2026-12-12): see groupBoardsByName. A pick files it
  // under every kind the name has, see boardForShare.
  //
  // Filing audio narrows this to the playlists — but only once there ARE
  // any. A pond with no playlists yet (or a library that could not be read)
  // falls back to every board rather than to an empty sheet: "Audio" is a
  // board too, so the share still has somewhere to go.
  const visibleBoards = !hasStandardContent
    ? []
    : (filingAudio && audioDestinations.length > 0)
      ? audioDestinations
      : groupBoardsByName(boards.filter((board) => !(showAudioDestination && isAudioBoard(board))));
  // Ranked by relevance, not alphabet (2026-12-12): see rankBoardMatches.
  const matches = q ? rankBoardMatches(visibleBoards, q) : null;
  const pinned = visibleBoards.filter((b) => b.isPinned);
  /**
   * A–Z, because the rail down the right only means something if it is.
   * Pinterest's sheet is Top choices, then every board alphabetically with a
   * letter index beside it — an index over an arbitrary order is a readout,
   * not an index.
   */
  const unpinned = sortBoardsByName(visibleBoards.filter((b) => !b.isPinned));
  const boardScrub = useMemo(() => boardAlphabet(unpinned), [unpinned]);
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
  //   a track → 'album'. A playlist is a registered album the same way a
  //     photo board is — it is what the vault's registry lists and what the
  //     music tab reads back. A new playlist made as a 'tag' would hold the
  //     song and appear in no playlist list, which is the photo bug above
  //     with the screens swapped.
  const newBoardKind = (filingAudio || (imageFiles.length > 0 && !text && !url)) ? 'album' : 'tag';
  // Only block the UI on the network when we have NOTHING cached to paint. Once
  // the cache (or a fetch) has populated boards, refreshes happen silently.
  const busyEmpty = hasStandardContent && loadingBoards && boards.length === 0;

  /**
   * ── WHERE A LETTER LANDS ─────────────────────────────────────────────
   *
   * Every board row reports its own y as it lays out, so pressing 'M' puts
   * the first M-board at the top of the list EXACTLY.
   *
   * The rail it replaced worked in fractions — drag a third of the way down
   * the rail, scroll a third of the way down the content — which is only the
   * same thing when every row is the same height and the list is nothing but
   * rows. This one is neither: a preview card, maybe a row of tiles, a search
   * box and a Suggested section all sit above the alphabet, and all of them
   * are in that fraction. So 'A' landed somewhere inside the preview and
   * every letter after it was out by the same lump.
   *
   * A ScrollView mounts all of its children, so every row has measured by
   * the time the rail can be touched — there is no virtualisation hole here.
   */
  const listRef = useRef(null);
  const rowTops = useRef({});
  const onRowLayout = useCallback((i, e) => {
    rowTops.current[i] = e?.nativeEvent?.layout?.y ?? 0;
  }, []);
  // The list is moving, so no touch feedback may fire off it (STYLE-RULES §3,
  // "a tap is not a gesture"): a thumb that brushes a board row on the way
  // past was buzzing as though it had pressed it. Stamped on every scroll
  // event; the gate decays on its own.
  const onListScroll = useCallback(() => { markGesture(); }, []);
  /**
   * 2026-12-12: with the keyboard up the field sits at the top of the list,
   * and it was landing ~20pt too far, its top edge under the header. Put it
   * at its own measured y minus a small gap, once the preview has gone and
   * once more when the keyboard has finished arriving (the OS nudges the
   * focused field into view on its own schedule).
   */
  const searchBoxTop = useRef(null);
  const searchingRef = useRef(false);
  searchingRef.current = searching;
  const SEARCH_GAP = 10;
  /**
   * ── AND IT TRAVELS THERE, RATHER THAN BEING THERE ────────────────────
   *
   * Mark, 2026-12-24: "in keyboard open have an animation for it going up
   * to show search results."
   *
   * The collapse above is a good final state and arrived at it in one
   * frame: the preview and the tiles unmount, and the field with the whole
   * list behind it is just suddenly a third of a screen higher. Nothing
   * connects where it was to where it is, so it reads as the sheet being
   * replaced rather than opening up.
   *
   * COMMIT FIRST, THEN ANIMATE FROM WHERE IT WAS. The layout change lands
   * exactly as before — same unmount, same final position — and the content
   * is then put back by the distance it jumped and eased home. Doing it in
   * that order is what makes it safe: the measurement only decides where the
   * glide STARTS, so a wrong one costs a short or long slide, never a sheet
   * left sitting at the wrong offset. (Animating first and committing after
   * is the version where a bad measure is permanent.)
   *
   * The distance is not guessed or summed from the heights of the things
   * that left — it is the field's OWN y, before against after, which is by
   * definition how far everything below it moved. One translateY on the
   * native driver, so none of this crosses the bridge per frame and no
   * height is animated (STYLE-RULES, and the ScrollView mounts every board
   * row — a height here would re-lay-out all ninety of them each frame).
   */
  const rise = useSharedValue(0);
  const riseStyle = useAnimatedStyle(() => ({ transform: [{ translateY: rise.value }] }));
  const RISE_MS = 260;
  // Only the focus/blur transition glides. The field's y also moves when a
  // link preview resolves and makes the hero taller, and sliding the sheet
  // for that would be motion nobody asked for.
  const roseFor = useRef(searching);
  const settleSearchField = useCallback(() => {
    const y = searchBoxTop.current;
    if (typeof y !== 'number') return;
    try { listRef.current?.scrollTo?.({ y: Math.max(0, y - SEARCH_GAP), animated: false }); }
    catch (e) { /* mid-layout: the next pass lands */ }
  }, []);
  // Settled from the field's OWN layout pass, not a frame after focus: the
  // preview above it leaves in the same commit, so a y read one frame early
  // is the old one, and scrolling to it throws the field off the top.
  const onSearchBoxLayout = useCallback((e) => {
    const y = e?.nativeEvent?.layout?.y ?? null;
    const was = searchBoxTop.current;
    searchBoxTop.current = y;
    // The commit has already happened — this IS the layout pass it caused.
    // Put the content back where the eye last saw it and ease it home.
    if (roseFor.current !== searchingRef.current) {
      roseFor.current = searchingRef.current;
      if (typeof was === 'number' && typeof y === 'number' && was !== y) {
        // One write, not two: separate JS-side writes to a shared value are
        // separate jobs and are not guaranteed to land in order, so the
        // jump-back and the glide are collapsed into a single sequence.
        rise.value = withSequence(
          withTiming(was - y, { duration: 0 }),
          withTiming(0, { duration: RISE_MS, easing: Easing.out(Easing.cubic) }),
        );
      }
    }
    if (searchingRef.current) settleSearchField();
  }, [settleSearchField, rise]);
  useEffect(() => {
    if (!searching) return undefined;
    const sub = Keyboard.addListener('keyboardDidShow', settleSearchField);
    return () => { sub?.remove?.(); };
  }, [searching, settleSearchField]);
  const onScrubJump = useCallback((key) => {
    const y = rowTops.current[key?.index];
    if (typeof y !== 'number') return;
    // A few points of air above the row, so the one you asked for does not
    // sit flush against the top edge looking like it is half off-screen.
    try { listRef.current?.scrollTo?.({ y: Math.max(0, y - 8), animated: false }); }
    catch (e) { /* mid-layout — the next press lands */ }
  }, []);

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
    // 2026-12-12: a merged row stands for every kind of that name; one
    // request files under all of them (no second upload). Rows made on the
    // spot and the special destinations carry no `kinds` and pass through.
    board = boardForShare(board, { hasWords: !!(text || url) });
    /**
     * ── THE ACTION RIDES WITH THE DESTINATION ────────────────────────
     *
     * Mark, 2026-12-12: "…then follow it through with picking the board to
     * save it under." A media link is answered twice now — what to do with
     * it, then where it goes — and both answers leave on the same share.
     *
     * `outputKind` is what carries the first one. Until it existed the
     * server read the ACTION off the board's name ("Audio" meant fetch the
     * sound, "Download" meant fetch the file), so one field held two
     * answers and picking a real board silently cancelled the fetch.
     *
     * NEEDS THE SERVER COMMIT (routes/share.js, `askedKind`). An older
     * pond ignores the field and falls back to reading the board name —
     * which for a board like "Egypt 2022" means no fetch at all, just a
     * note. That is the one thing here that waits on a restart.
     */
    enqueueShare({ board, text, url, imageFiles, outputKind: mediaChoice });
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
   * ── EVERY LINK IS ASKED ABOUT ────────────────────────────────────────
   *
   * Mark, 2026-12-12: "I meant always prompt first what to download as,
   * video or audio or just link (audio/video still save link metadata) and
   * then followed by pick board."
   *
   * So the question is no longer "is this host a video site?" — it is
   * "is there a link here?". Two earlier rules are retired by that, and
   * both are worth naming because each was correct on its own terms:
   *
   *   `isMediaLink` decided WHETHER to ask, from a list of hosts. It was
   *   guarding against a menu in front of an article — but the menu has an
   *   answer for an article now ("Just the link") and no longer finishes
   *   the share, so there is nothing left to guard against. Instagram was
   *   added to that list this morning; the list itself has now gone.
   *
   *   `linkOnlyShare` hid the TILE ROW for an article, for the same
   *   reason in the other direction. The tiles answered exactly the
   *   question the chooser now asks, so for a link they would be the same
   *   three choices offered twice, one screen apart.
   *
   * A share with no URL at all is not asked: there is nothing to fetch, so
   * the only question is where the words go. The tiles stay for PHOTOS and
   * FILES, where the question is about bytes that are already here and the
   * chooser's three answers do not fit.
   */
  const isLinkShare = (!!url || !!text) && imageFiles.length === 0
    && mediaFiles.length === 0 && documentFiles.length === 0;
  const askMediaChoice = !mediaChoiceDone && isLinkShare && hasImportUrl;
  const showActionTiles = !isLinkShare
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
  const renderBoard = (b, onLayout) => {
    const key = `${b.kind}::${b.name}`;
    const cover = b.isPlaylist ? null : coverOf(b.name);
    return (
      <TouchableOpacity
        key={key}
        activeOpacity={0.55}
        onPressIn={() => impactHaptic('medium')}
        onPress={() => pickBoard(b)}
        onLayout={onLayout}
        accessibilityRole="button"
        accessibilityLabel={b.name}
        /**
         * ── A ROW IS NOT A CARD ──────────────────────────────────────
         *
         * It was one: a filled, outlined, rounded box per board, eight
         * points apart. Pinterest's rows are a cover, a name and the page
         * behind them, and the difference is not decoration — a column of
         * forty identical boxes makes the EDGES the thing you scan, so
         * every board looks like a separate decision. Take the boxes away
         * and what is left to scan is the names, which is what you came
         * here to read.
         *
         * Also the app's own §8 ("a column of tappable rows is a LIST"),
         * arrived at from the other direction. §8 asks for an `insetRule`
         * between rows and this has none — the sheet is a black field with
         * a lot of air in it, and a hairline between every pair of names
         * would put the edges straight back. Rules divide REGIONS here
         * (the section labels do that job); within a section the air is
         * the separation, which is the one place this parts from §8 and
         * follows the reference Mark gave instead.
         */
        style={styles.boardRow}
      >
        <View style={[styles.boardIcon, { backgroundColor: SHEET.tile }]}>
          <Icon
            // A playlist wears the music glyph whatever KIND of board it is
            // underneath — the same mark the vault puts on a music board
            // (Mark, 2026-12-17, "have an indicator when an album/board is a
            // music album/board"). Here it is also the confirmation that the
            // list narrowed: a sheet of playlists that looked like a sheet of
            // albums would read as the Audio choice having been ignored.
            name={b.isPlaylist ? 'playlist-music' : (KIND_ICONS[b.kind] || 'circle-outline')}
            size={22}
            color={SHEET.inkSecondary}
          />
          {cover ? (
            <Picture
              source={{ uri: cover }}
              style={[StyleSheet.absoluteFill, styles.boardCover]}
              contentFit="cover"
              transition={120}
              recyclingKey={key}
              testID={`share-cover-${b.name}`}
            />
          ) : null}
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
          <Text style={[styles.boardName, { color: SHEET.ink }]} numberOfLines={1}>
            {b.name}
          </Text>
        </View>
        {/* No chevron. It said "there is more through here", and there is
            not — the tap IS the save, it hands off to the background
            uploader and the sheet is gone. Forty of them down the right
            edge also drew a second column for the eye to track. */}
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
        // The ONE row that keeps an outline, because it is the one row that
        // is not a board you have — it is a thing that will be made. A
        // dashed edge is what says so without a second line of label.
        style={[
          styles.boardRow,
          styles.createRow,
          { borderColor: theme.colors.accentSuccess },
        ]}
        accessibilityRole="button"
        accessibilityLabel={`Create ${filingAudio ? 'playlist' : 'board'} ${name} and send here`}
        testID="share-create-board"
      >
        <View style={[styles.boardIcon, { backgroundColor: SHEET.tile }]}>
          <Icon name={filingAudio ? 'playlist-plus' : makesAlbum ? 'image-plus' : 'plus'} size={22} color={theme.colors.accentSuccess} />
        </View>
        <View style={{ flex: 1 }}>
          <Text style={[styles.boardName, { color: SHEET.ink }]} numberOfLines={1}>
            Create “{name}”
          </Text>
          <Text style={[styles.boardKind, { color: SHEET.inkMuted }]}>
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
      <SafeAreaView style={styles.root}>
        <SheetBackdrop />
        <Header onDismiss={onDismiss} title="Send to Turtle" />
        <View style={styles.centerState}>
          <Icon name="server-network-off" size={48} color={SHEET.inkMuted} />
          <Text style={[styles.centerTitle, { color: SHEET.ink }]}>
            Turtle isn't connected
          </Text>
          <Text style={[styles.centerBody, { color: SHEET.inkMuted }]}>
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
      <SafeAreaView style={styles.root} edges={['left', 'right']}>
        <SheetBackdrop />
        <ShareMediaChoice
          theme={theme}
          /**
           * NONE OF THE THREE FINISHES THE SHARE. Each records what to do
           * with the link and falls through to the board picker, which is
           * the only question left — Mark, 2026-12-12, "then follow it
           * through with picking the board to save it under."
           *
           * Before this, Video and Audio dispatched and dismissed on the
           * spot, so the destination was decided for you: the "Download"
           * album or the "Audio" one, every time.
           */
          onPick={setMediaChoice}
          // Out of the question, not out of the share: the sheet behind it
          // is still a perfectly good answer (file it on a board as a
          // note). '' rather than null — the question was answered with
          // nothing, which must not re-ask, and must not fetch either.
          onCancel={() => setMediaChoice('')}
        />
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.root}>
      {/* 2026-12-12: the sheet is black whatever the theme, so the clock
          and the back-to-app breadcrumb have to draw light on it. The
          component restores the previous style when this unmounts. */}
      <StatusBar barStyle="light-content" />
      {/* Mounted FIRST, so it is behind everything — it is paint, not a
          surface (pointerEvents none), and it is the same backdrop every
          state of this sheet stands on. */}
      <SheetBackdrop />
      <Header onDismiss={onDismiss} title="Send to Turtle" />

      <ScrollView
        // The bar stops short of the letter rail instead of running down
        // underneath it — two indexes in the same 26 points, one of which
        // you cannot grab, reads as the rail being broken.
        {...scrollIndicator({ right: showScrub ? RAIL_WIDTH : 1 })}
        ref={listRef}
        onScroll={onListScroll}
        scrollEventThrottle={64}
        // The padding rides on the animated wrapper BELOW, not here: a row's
        // onLayout y is measured from its parent's border box, so keeping the
        // pad on the outer container and the rows inside a wrapper would put
        // every letter-rail jump one PAGE_PAD too high.
        contentContainerStyle={styles.scrollRoot}
        keyboardShouldPersistTaps="handled"
        // 2026-12-12: dragging the list closes the keyboard, so it stops
        // covering the results. The tap on a row still lands first time.
        keyboardDismissMode="on-drag"
      >
      {/* Everything the sheet scrolls, as ONE node — so the collapse to the
          search field is a single translateY instead of a jump. See `rise`. */}
      <Reanimated.View style={[styles.scrollContent, showScrub && styles.scrollContentRailed, riseStyle]}>
        {/* Preview — show what is about to be sent. It stands down while
            the search field has focus: see `searching`. What is being
            shared is already known to the person who shared it; which
            board it goes on is the thing they are hunting for. */}
        {!searching && (
        <SharePreview
          text={text}
          url={url}
          imageFiles={imageFiles}
          mediaFiles={mediaFiles}
          documentFiles={documentFiles}
          theme={theme}
          // Where a link thumbnail resolves from — the pond returns a path,
          // not an origin. The same base the folder picker needed.
          base={serverOrigin(serverIP)}
          // What the hero has to pay back to reach the glass. Derived from
          // the same two constants the padding is, so tuning either one
          // cannot leave a hero a few points short of the edge.
          bleed={showScrub ? styles.bleedRailed : styles.bleed}
        />
        )}

        {/* ── The three things you can do with a share ─────────────────
            One row, always in the same order, so the choice is read at a
            glance instead of hunted for among board rows. Anything that
            cannot work for THIS payload is not rendered - a share of loose
            photos has no link to keep, so it shows no Inbox.

            For a LINK there is no row at all: the chooser already asked
            these three, one screen earlier. */}
        {showActionTiles && !searching && (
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
            {/* The label goes with everything else above the field: with
                the keyboard up, a heading over a list you are already
                looking at is a line of the list you cannot see. */}
            {!searching && (
              <Text style={[styles.sectionLabel, { color: theme.colors.textSecondary }]}>
                {filingAudio ? 'Add to a playlist' : (showActionTiles ? 'Or file it on a board' : 'Save to')}
              </Text>
            )}
          {/* Pinterest's is a full-width outlined pill, and the outline is
              grey rather than the accent: on black it is the only thing
              telling you where the field is, and a tinted one at the alpha
              a rule wants would be a smudge. */}
          <View
            onLayout={onSearchBoxLayout}
            style={[styles.searchBox, { backgroundColor: SHEET.field, borderColor: SHEET.fieldBorder }]}
          >
            <Icon name="magnify" size={18} color={SHEET.inkMuted} />
            <AppTextInput
              value={query}
              onChangeText={setQuery}
              placeholder={filingAudio ? 'Search playlists, or name a new one' : 'Search boards, or type a new name'}
              // The placeholder is painted transparent under the hood, so
              // without this VoiceOver finds a field with no name.
              accessibilityLabel={filingAudio ? 'Search playlists, or name a new one' : 'Search boards, or type a new name'}
              placeholderTextColor={SHEET.inkMuted}
              style={[styles.searchInput, { color: SHEET.ink }]}
              autoCapitalize="none"
              autoCorrect={false}
              returnKeyType="search"
              onFocus={() => setSearching(true)}
              // NOT on blur-dismiss alone: tapping a board dismisses the
              // keyboard and unmounts this, and restoring the preview on
              // the way out would be a flash of the thing you just left.
              onBlur={() => setSearching(false)}
            />
            {query.length > 0 && (
              <TouchableOpacity onPress={() => setQuery('')} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
                <Icon name="close-circle" size={18} color={SHEET.inkMuted} />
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
                {/* Wrapped in an arrow, and never handed to map bare: map
                    gives a callback the INDEX as its second argument, which
                    is the slot the row's onLayout now sits in. */}
                {matches.map((b) => renderBoard(b))}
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
                {pinned.map((b) => renderBoard(b))}
              </>
            )}
            {unpinned.length > 0 && (
              <>
                <Text style={[styles.sectionLabel, { color: theme.colors.textSecondary, marginTop: pinned.length > 0 ? 18 : 0 }]}>
                  All boards
                </Text>
                {/* Each row reports its own top, which is what the letter
                    rail scrolls to. Measured rather than estimated — see
                    the note on rowTops. */}
                {unpinned.map((b, i) => renderBoard(b, (e) => onRowLayout(i, e)))}
              </>
            )}
          </>
        )}
      </Reanimated.View>
      </ScrollView>

      {/* The A–Z rail. It indexes the ALPHABETICAL section only, which is why
          it is hidden while searching: a result set is already the answer to
          "find me this one", and an index over it indexes nothing. */}
      {showScrub && (
        <BoardLetterRail
          letters={boardScrub}
          onJump={onScrubJump}
          // Clear of the header at the top and of the home indicator at the
          // bottom, so the alphabet is laid out over the list and nothing
          // else — a rail running under the title would put 'A' somewhere
          // you cannot press it.
          topInset={8}
          bottomInset={24}
          ink={SHEET.inkMuted}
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

// ── SheetBackdrop ────────────────────────────────────────────
// The black gradient every state of this sheet stands on. Paint, not a
// surface — `pointerEvents="none"`, so it never takes a touch — and mounted
// as the first child of the root, because a backdrop mounted after the
// content paints over it.
function SheetBackdrop() {
  return (
    <LinearGradient
      pointerEvents="none"
      colors={SHEET.gradient}
      locations={SHEET.gradientStops}
      start={{ x: 0, y: 0 }}
      end={{ x: 0, y: 1 }}
      style={StyleSheet.absoluteFill}
    />
  );
}

// ── Header ───────────────────────────────────────────────────
//
// Pinterest's: a close key on the left, the title centred, and no rule under
// it. The rule went because there is nothing to divide — the sheet is one
// field from the title to the last board, and a hairline across it was the
// only horizontal line on the screen.
//
// The title is centred by two EQUAL SIDE SLOTS rather than by absolute
// positioning, so it is centred on the screen and not merely on whatever is
// left over beside the key. An absolutely-placed key reserves no room and
// the title lays out as though it were not there — which is how "Passwords"
// once came to be printed straight through a chevron (STYLE-RULES: a key is
// in the row, or it is not laid out at all).
function Header({ onDismiss, title }) {
  return (
    <View style={styles.header}>
      <TouchableOpacity
        onPress={onDismiss}
        hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
        accessibilityRole="button"
        accessibilityLabel="Cancel"
        style={styles.headerKey}
      >
        <Icon name="close" size={24} color={SHEET.ink} />
      </TouchableOpacity>
      <Text style={[styles.headerTitle, { color: SHEET.ink }]} numberOfLines={1}>{title}</Text>
      <View style={styles.headerKey} />
    </View>
  );
}

/**
 * ── A LINK, AS THE PAGE RATHER THAN AS AN ADDRESS ──────────────────────
 *
 * Mark, 2026-12-11: "any way to make a simple thumbnail for the url and
 * give a title from metadata that is more human friendly and relevant than
 * the uri?"
 *
 * Yes, and nothing new had to be built for it: `useLinkPreview` already
 * asks the pond's cache first (`GET /share/link-preview`, instant, no
 * remote fetch) and only unfurls for real (`POST /share/preview`) when the
 * cache has nothing. The pond generates the thumbnail itself, so what comes
 * back is a title, a host and a local image path — no third-party request
 * from the phone, and nothing here that needs the server redeployed.
 *
 * IT DEGRADES RATHER THAN WAITS. The address is drawn the instant the sheet
 * opens and is replaced by the title when (if) the unfurl lands. A share
 * sheet whose first frame is a spinner has spent the thing it is for: this
 * screen's whole design is that it paints from cache and reconciles after,
 * and a preview that blocked the open would be the one part that didn't.
 *
 * A dead link, a login wall or a PDF simply never resolves, and the row
 * stays the address — which is still true, just less friendly.
 */
/**
 * ── THE SHAPE ARRIVES BEFORE THE CONTENT ───────────────────────────────
 *
 * Mark, 2026-12-12: "make the thumbnail have a placeholder on load as
 * blurry lazy loading that would be the same size and animation of where
 * the thumbnail and the header text would be — lazy load it."
 *
 * The point is the SIZE. A share sheet opens on a link whose picture is
 * still a second away, and what the sheet did was draw nothing, then put
 * a 200pt hero in — shoving the search box and the first three boards
 * down the screen just as a thumb was reaching for them. The skeleton is
 * the same block at the same ratio, so when the picture lands it lands
 * INTO the space rather than taking it from something else.
 *
 * A slow pulse rather than a travelling sheen: a sheen is a second
 * animation crossing the screen on a sheet that already has a wave on its
 * other state, and the thing being said here is only "not yet".
 *
 * On the UI thread (Reanimated) and NOT RN's Animated: a native-driver
 * `Animated.loop` takes the whole jest worker down, and two suites mount
 * this screen.
 */
function Skeleton({ style, testID = 'share-skeleton' }) {
  const t = useSharedValue(0);
  useEffect(() => {
    t.value = withRepeat(
      withTiming(1, { duration: 900, easing: Easing.inOut(Easing.quad) }),
      -1,
      true,   // …and back, so there is no jump at the loop point
    );
    return () => cancelAnimation(t);
  }, [t]);
  const pulse = useAnimatedStyle(() => ({ opacity: 0.4 + t.value * 0.45 }));
  return (
    <Reanimated.View testID={testID} pointerEvents="none" style={[styles.skeleton, style, pulse]}>
      {/* A soft gradient rather than a flat fill — "blurry", as asked.
          A single-colour rectangle on a black page reads as a thing that
          has loaded and happens to be grey, which is the one impression a
          placeholder must not give; a block with no edge to its lighting
          reads as something not yet in focus. Diagonal, so it never lines
          up with the header bars underneath it. */}
      <LinearGradient
        colors={SKELETON_WASH}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={[StyleSheet.absoluteFill, styles.skeletonWash]}
      />
    </Reanimated.View>
  );
}

function LinkRow({ url, base, bleed }) {
  const { preview, pending } = useLinkPreviewState(url);
  const title = preview?.title;
  // The pond returns a path, not an origin ("/api/media/thumbnails/…").
  const thumb = preview?.thumbUrl && base ? `${base}${preview.thumbUrl}` : null;
  /**
   * ── THE PICTURE HAS ONE HEIGHT ───────────────────────────────────────
   *
   * 2026-12-12: the frame used to take its height from the image's own
   * ratio, so a portrait reel arrived at 694pt a few seconds after the
   * sheet opened and shoved the search field and every board off the
   * screen, under a thumb that was reaching for one. Now the frame is a
   * fixed share of the window from the first frame (placeholder included)
   * to the loaded one, and the picture is cropped to fit it (cover).
   * Nothing below it can move when it arrives.
   */
  const { height: windowHeight } = useWindowDimensions();
  const heroHeight = heroHeightFor(windowHeight);
  /**
   * TWO WAITS, ONE PLACEHOLDER. The unfurl is the first (a network round
   * trip to the pond, and a page fetch behind it); the picture's own bytes
   * are the second. A skeleton that stopped at the end of the first would
   * hand over to an empty frame and the sheet would look broken for
   * exactly as long as the image took.
   */
  const [painted, setPainted] = useState(false);
  const onThumbLoad = useCallback(() => {
    setPainted(true);
  }, []);
  // Nothing is known yet, or the picture is still arriving.
  const heroLoading = pending || (!!thumb && !painted);

  return (
    <View>
      {/* ── THE FRAME HOLDS THE SPACE ──────────────────────────────────
          ONE box owns the hero's size and both the picture and the
          skeleton fill it, rather than the two being siblings that each
          take a turn at taking layout room — as siblings they would stack
          and the sheet would be twice as tall for a second.

          FULL BLEED: the scroll view pads its content by PAGE_PAD (and by
          the rail's width on the right when the alphabet is up), so the
          frame pays both back to reach the glass. Negative margins rather
          than restructuring the list: the padding is what every other row
          on this sheet is aligned to.

          Drawn whenever there IS a picture or might still be one. It goes
          away only once the pond has said there is none. */}
      {(thumb || pending) ? (
        <View style={[styles.linkHero, bleed, { height: heroHeight }]}>
          {thumb ? (
            <Image
              testID="share-link-thumb"
              // Its own image element, sized to the frame only. (VoiceOver,
              // 2026-12-12.)
              accessible
              accessibilityRole="image"
              accessibilityLabel={title ? `Preview picture: ${title}` : 'Link preview picture'}
              source={{ uri: thumb }}
              onLoad={onThumbLoad}
              style={StyleSheet.absoluteFill}
              resizeMode="cover"
            />
          ) : null}
          {/* Over the picture, not instead of it, so the frame is never
              empty between the two. */}
          {heroLoading ? (
            <Skeleton testID="share-link-skeleton" style={StyleSheet.absoluteFill} />
          ) : null}
        </View>
      ) : null}
      {/* THE HEADER, right under it, and split: the page's name in bold,
          then its address thin after a divider.

          A ROW OF TWO, not one Text with two spans inside it. Nested spans
          wrap wherever the line runs out, and what that produced was the
          divider stranded at the end of the title with the address alone
          underneath — a bar pointing at nothing. Here the title SHRINKS
          and ellipsizes (the app's own "nothing oversets its container"
          rule: flexShrink plus numberOfLines, because wrapping cannot save
          a single item that is alone too wide) and the address, which is
          short and is half of recognising a link, is always beside it.

          Two SIBLING Texts also side-steps the typeface trap: the wrapper
          picks a font FAMILY from each Text's own weight and zeroes the
          weight itself, so a nested Text without one is not "inherit", it
          is Figtree Regular — it would have quietly un-bolded the title. */}
      <View style={[styles.linkHeader, (thumb || pending) ? styles.linkHeaderUnderHero : null]}>
        {pending ? (
          /* The header's own footprint: one line at the line-height the
             text will have, so the search box below it does not move when
             the name arrives. Two bars, because the line is two things —
             a long one for the name and a short one for the address. */
          <>
            <Skeleton style={styles.skeletonTitle} />
            <Skeleton style={styles.skeletonHost} />
          </>
        ) : (
          <>
            <Text style={styles.linkTitle} numberOfLines={1}>{title || url}</Text>
            {!!title && !!preview?.host && (
              <Text style={styles.linkHost} numberOfLines={1}>{`  |  ${preview.host}`}</Text>
            )}
          </>
        )}
      </View>
    </View>
  );
}

// ── SharePreview ─────────────────────────────────────────────
// Compact summary of the share payload at the top of the screen, so
// the user can confirm what they're about to send.
function SharePreview({ text, url, imageFiles, mediaFiles, documentFiles, theme, base, bleed }) {
  const hasImages = imageFiles.length > 0;
  const hasMedia = mediaFiles.length > 0;
  const hasDocuments = documentFiles.length > 0;
  const hasUrl = !!url;
  /**
   * ── THE SAME ADDRESS, TWICE ──────────────────────────────────────────
   *
   * Chrome (and most iOS share sheets) put the page's URL in BOTH `text`
   * and `webUrl`, so the card drew it on two lines with two different
   * icons, as though two things were being sent. The text row is for text
   * that is actually text — a quote, a note, a selection — so it stands
   * down when it is only repeating the link.
   *
   * Only when the text is NOTHING BUT the link, trailing slash and case
   * ignored. Deliberately not cleverer than that: "Here, look — <url>" is
   * somebody's actual words and has to survive, and every rule that tries
   * to strip a link out of a sentence eventually eats the sentence.
   */
  const bareUrl = (s) => String(s || '').trim().replace(/\/+$/, '').toLowerCase();
  const hasText = !!text && !(hasUrl && bareUrl(text) === bareUrl(url));

  return (
    <View style={styles.preview}>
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
      {hasUrl && <LinkRow url={url} base={base} bleed={bleed} />}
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
  // Black under the gradient, not the theme's page: the two stops have no
  // alpha, but a root that paints the app's colour would flash it for the
  // frame before the gradient lays out.
  root: { flex: 1, backgroundColor: '#000000' },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 12,
  },
  // Both side slots the same width, so the title lands on the centre of the
  // screen rather than the centre of what is left beside the key.
  headerKey: { width: 40, alignItems: 'flex-start' },
  headerTitle: { flex: 1, fontSize: 17, fontWeight: '700', textAlign: 'center' },
  // The scroller itself holds no padding — see the note at contentContainerStyle.
  scrollRoot: {},
  scrollContent: { padding: PAGE_PAD, paddingBottom: 40 },
  // Room for the letter rail, so the longest board name stops short of the
  // alphabet instead of running under it.
  scrollContentRailed: { paddingRight: PAGE_PAD + RAIL_WIDTH },
  /**
   * ── NO PANEL ────────────────────────────────────────────────────────
   *
   * Mark, 2026-12-11: "dont add a panel border for the about to be shared
   * element". It was a filled, outlined, rounded box — the last box on a
   * sheet whose rows had all just lost theirs, which is what made it look
   * like a leftover. What is being shared is the subject of the screen,
   * not a card on it, so it is drawn directly on the black.
   */
  preview: { marginBottom: 18, gap: 8 },
  // Pay back the gutter so a child reaches the glass. The railed form pays
  // the alphabet's width back too — otherwise the hero would stop 26 points
  // short on the right and look like a mistake rather than a margin.
  bleed: { marginLeft: -PAGE_PAD, marginRight: -PAGE_PAD },
  bleedRailed: { marginLeft: -PAGE_PAD, marginRight: -(PAGE_PAD + RAIL_WIDTH) },
  previewRow: { flexDirection: 'row', gap: 10, alignItems: 'center' },
  // Edge to edge, and the height is fixed by LinkRow (a share of the
  // window). A faint fill underneath so the frame is a frame
  // rather than a hole while the bytes are on their way.
  linkHero: { width: undefined, backgroundColor: 'rgba(255,255,255,0.05)' },
  // The header sits under the hero, back inside the page's gutter — the
  // picture is the only thing that bleeds.
  // `alignItems: 'baseline'` so the two weights sit on one line rather than
  // on their own centres — a 300 and a 700 of the same size have different
  // cap heights, and centred they read as half a step apart.
  // `minHeight` is the TEXT's line box, so the row is exactly as tall with
  // two placeholder bars in it as with the two lines of type they stand
  // for. Without it the header was 13pt while loading and 20pt after, and
  // everything below it stepped down by seven — a small jump, but the whole
  // point of a placeholder is that there is not one.
  linkHeader: { flexDirection: 'row', alignItems: 'baseline', minHeight: 20 },
  linkHeaderUnderHero: { marginTop: 12 },
  // The title gives way: it shrinks and ellipsizes so the address, which is
  // short and says WHERE this is from, is never pushed off the line.
  linkTitle: { color: SHEET.ink, fontSize: 15, lineHeight: 20, fontWeight: '700', flexShrink: 1 },
  // …and the address does not. RN's default flexShrink is 0, which is what
  // is wanted here and is why it is not written out: the title is the one
  // that had to be told.
  linkHost: { color: SHEET.inkMuted, fontSize: 15, lineHeight: 20, fontWeight: '300' },
  /**
   * The placeholder's own colour. A LIFT off the sheet rather than a grey
   * block: on a black page a mid-grey rectangle reads as a thing that has
   * loaded and is simply grey, which is the one impression a placeholder
   * must not give. The pulse does the rest.
   */
  skeleton: { backgroundColor: 'rgba(255,255,255,0.06)', borderRadius: 6, overflow: 'hidden' },
  skeletonWash: { borderRadius: 6 },
  // 13 of the header's 20pt line, the height of the lettering rather than
  // of the line — a bar as tall as the line box reads as a button.
  skeletonTitle: { flexShrink: 1, flexGrow: 1, maxWidth: 220, height: 13 },
  skeletonHost: { width: 72, height: 13, marginLeft: 12 },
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
  // A pill, which is Pinterest's. On a sheet with no boxes left on it the
  // field is the only outlined thing, and a rounded rectangle among nothing
  // else rectangular looks like a leftover.
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 16,
    paddingVertical: 11,
    borderRadius: 26,
    borderWidth: 1,
    marginBottom: 20,
  },
  // The house metrics for a single-line field (utils/inputField), rather
  // than the three properties written out by hand — this one predated the
  // constant and was quietly missing Android's two.
  searchInput: {
    ...INPUT_FIELD,
    flex: 1,
    fontSize: 15,
  },
  // Sentence case, not the small-caps-with-tracking the rest of the app
  // uses for a section. Pinterest's "Top choices" / "Your boards" are
  // written the way the board names under them are, which is what keeps
  // them reading as somewhere you are rather than as a field label.
  sectionLabel: {
    fontSize: 13,
    fontWeight: '600',
    marginBottom: 10,
  },
  boardRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    // Vertical only. A row with no fill has no edge to inset from, so side
    // padding would just narrow the names against nothing.
    //
    // 5 points, which puts ~1.2 tile-heights between one cover and the next
    // — measured off the reference rather than guessed. Looser than that and
    // the column stops reading as one list and starts reading as a stack of
    // separate things again, which is the whole thing taking the boxes away
    // was meant to fix.
    paddingVertical: 5,
  },
  // A rounded SQUARE, which is where Pinterest puts the board's cover. The kind
  // glyph stands in it until the cover is there, and where there is none.
  boardIcon: {
    width: 48,
    height: 48,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  boardCover: { borderRadius: 12 },
  createRow: {
    paddingHorizontal: 12,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    borderStyle: 'dashed',
    marginBottom: 8,
  },
  boardName: { fontSize: 16, fontWeight: '600' },
  boardKind: { fontSize: 12, marginTop: 2 },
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
