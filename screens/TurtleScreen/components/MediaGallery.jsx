import React, { useState, useEffect, useLayoutEffect, useCallback, useContext, useRef, useMemo } from 'react';
import { BottomTabBarHeightContext } from '@react-navigation/bottom-tabs';
import {
  View,
  Text,
  StyleSheet,
  FlatList,
  TouchableOpacity,
  ActivityIndicator,
  Alert,
  Dimensions,
  Modal,
  Animated,
  Pressable,
  ScrollView,
  Platform,
  Easing,
  InteractionManager,
  PanResponder,
  Keyboard,
  InputAccessoryView,
  StatusBar,
  // RN's own Share — the only one that can hand the OS a URL rather than a
  // file. expo-sharing shares files exclusively, which is exactly the thing a
  // link is meant to avoid.
  Share as RNShareSheet,
} from 'react-native';
import { depth, insetRule } from '../../../utils/surfaceDepth';
import { SCREEN_TITLE, SCREEN_TITLE_ROW_H } from '../../../utils/headerType';
import AppTextInput from '../../../components/AppTextInput';
import { Gesture, GestureDetector, GestureHandlerRootView } from 'react-native-gesture-handler';
// The full-screen viewer: one gesture tree, flat chrome, the tags and details
// sheets. Owns nothing about the data — see PhotoViewer/PhotoViewer.jsx.
import PhotoViewer from './PhotoViewer';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { Image } from 'expo-image';
import * as ImagePicker from 'expo-image-picker';
import * as MediaLibrary from 'expo-media-library';
import { useVideoPlayer, VideoView } from 'expo-video';
import * as FileSystem from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';
import { sweepTransientCaches } from '../../../utils/cacheManager';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import { LinearGradient } from 'expo-linear-gradient';
import { impactHaptic, notifyHaptic, tapHaptic } from '../../../utils/haptics';
import { TAP_SLOP } from '../../../utils/pressBehavior';
// Dev-only responsiveness watchdog — every call below compiles to an immediate
// return in a release build (see utils/gestureProbe).
import gestureProbe from '../../../utils/gestureProbe';
import { rotatedUrl } from '../../../utils/mediaRotation';
import { buildBucketsUrl, buildGalleryUrl } from '../../../utils/galleryFilters';
import { describeBatch } from '../../../utils/uploadWording';
// DEV-ONLY commit timer — names the tree that owned the JS thread when the probe
// reports a stall. Identity function outside __DEV__. See components/DevProfiler.
import DevProfiler from '../../../components/DevProfiler';
import { useGalleryFilters } from '../../../utils/useGalleryFilters';
import GalleryFilterSheet from './GalleryFilterSheet';
import TagsSheet from './PhotoViewer/TagsSheet';
import { ShimmerSkeleton, GRID_VIDEO_PREVIEW } from './PhotoGrid/GridCell';
import { GridRow } from './PhotoGrid/GridRow';
import { WindowedGrid } from './PhotoGrid/WindowedGrid';
// Public capability links for one item — the "send a link that plays in the
// chat" half of the share sheet. See services/mediaShareLinks.js for why a
// video's link has to wait on a conversion before it can be handed out.
import { prepareShareLink } from '../../../services/mediaShareLinks';

// react-native-share (unlike expo-sharing) can hand the OS a whole ARRAY of
// files in ONE share sheet — so sharing many vault photos matches the native
// iOS Photos experience (one sheet, all photos) instead of one sheet per photo.
// Loaded LAZILY + defensively (like utils/haptics): its native module only
// exists in a build that bundled it, so a dev build made BEFORE it was added
// would crash the whole runtime on a top-level import. Absent → we fall back to
// the sequential expo-sharing path below, which still works (just one sheet per
// photo) until the app is rebuilt.
let _rnShareChecked = false;
let _RNShare = null;
const getRNShare = () => {
  if (_rnShareChecked) return _RNShare;
  _rnShareChecked = true;
  try {
    // react-native-share's codegen spec runs `TurboModuleRegistry.getEnforcing`
    // at module load, so `require('react-native-share')` itself THROWS in a
    // binary that lacks the native module — this try/catch turns that into a
    // clean null (→ per-photo fallback) instead of a crash. When the native side
    // IS present (after a build that bundled it), require succeeds and we return
    // the class; the call site still guards `.open()` in its own try/catch as
    // defense-in-depth. NOTE: installing the npm package is NOT enough — the app
    // must be natively rebuilt (EAS build / expo prebuild) for require to succeed.
    const mod = require('react-native-share');
    _RNShare = mod?.default || mod || null;
    if (_RNShare && typeof _RNShare.open !== 'function') _RNShare = null;
  } catch (e) {
    _RNShare = null;
  }
  return _RNShare;
};
// Context hooks — these used to live mid-file (lines 41 + 137 historical),
// which triggered an `import/first` warning on every Fast Refresh and
// was the recurring console noise the user was seeing. Consolidated here.
import { useServer } from '../../../context/ServerContext';
import { useOpenTarget } from '../../../context/OpenTargetContext';
import Reanimated, {
  useSharedValue,
  useAnimatedStyle,
  withSpring,
  runOnJS,
  useFrameCallback,
} from 'react-native-reanimated';
import { useKeyboardFrame } from '../../../utils/keyboardMotion';
import TimelineScrubber from './TimelineScrubber';
import { ScreenPortalHost, ScreenPortalProvider } from '../../../components/ScreenPortal';
import { dockOccupied } from '../../../components/tabBarLayout';
import MusicVault from './MusicVault';
import CanvasBoardsPage from './CanvasBoardsPage';
import AlbumPickerSheet from './AlbumPickerSheet';
// Sending photos to somebody IN the pond. A message carries vault media ids,
// and a selected item already is one — so this leaves the pond alone entirely
// rather than downloading, re-uploading and arriving as a second copy.
import SendInTurtleSheet from './SendInTurtleSheet';
import DirectMessageIcon from '../../../components/DirectMessageIcon';
import usePondPeople, { useMyUserId } from '../../../utils/usePondPeople';
import { MAX_MESSAGE_ATTACHMENTS, toAttachments } from '../../../utils/messageAttachments';
import VaultImagePicker from './VaultImagePicker';
import { commonAlbums, tagsToAdd } from '../../../utils/albumPicker';
import FilesVault from './FilesVault/FilesVault';
import FolderPage from './FilesVault/FolderPage';
import SharedFolderPage from './FilesVault/SharedFolderPage';
import { isDocument } from './FilesVault/filesUtils';
// The folder ⋯ menu's second source: the OS file browser, for the documents
// the photo picker above cannot see. Lazily loads its own native module —
// see systemFilePick.js.
import { pickSystemFiles } from './FilesVault/systemFilePick';
import { chromeOffsetNode, backToTopIntent, newFlingAnchor } from '../../../utils/scrollChrome';
import EdgeSwipePage from './EdgeSwipePage';
import { useVaultUploadActions, useVaultUploadLifecycle } from '../../../context/VaultUploadContext';
import { useMediaVersion, useSharedBoardsVersion } from '../../../context/DownloadsContext';
import { boardKey, fetchSharedBoards } from '../../../utils/sharedBoards';
import { useTheme } from '../../../context/ThemeContext';
import PhotoVaultBoardsPage, { SEARCH_ENTER, SEARCH_EXIT } from './PhotoVaultBoardsPage';
// One sheet for everything shareable in the vault (a board here, a folder in
// the Files tab). See VaultShareSheet.
import VaultShareSheet from './VaultShareSheet';
import AlbumActionsSheet from './AlbumActionsSheet';
import ImageEditor from './ImageEditor';
import ShareInsightsPage from './ShareInsightsPage';
import SharedBoardPage from './SharedBoardPage';
import {
  buildPhotoVaultBoards, keepSameBoards,
  formatBoardMetadata,
  totalFor,
  normalizeAlbumsPayload,
} from '../../../utils/photoVaultBoards';
// A board whose every item is audio is a PLAYLIST — the pond models both as
// the same tag, so without this the Boards grid shows playlists as ordinary
// photo boards wearing album art. utils/musicBoards has the whole story.
import { musicBoardCounts, rowDestination, tracksForBoard } from '../../../utils/musicBoards';
import { useMusicPlayer } from '../../../context/MusicPlayerContext';
import { sendOrQueue } from '../../../services/offlineQueue';
import { buildSlots, patchSlots, patchCost, landedEntries, pageIndices } from '../../../utils/virtualSlots';
import { reconcileRows, softReloadDelay } from '../../../utils/softReload';
import { createTagWriter, loadedTagNames, patchPageTags, patchRowTags } from '../../../utils/vaultTags';
import { useScreenFocusRef } from '../../../utils/useScreenFocusRef';
import { SCROLL_INDICATOR } from '../../../utils/scrollIndicator';
import { displayPath } from '../../../utils/mediaDisplay';
import { record as recordPerf } from '../../../services/perfTelemetry';
import { createScrollMeter, isMoving, STILL_AFTER_MS, probeNow, probeAdd, probeMark } from '../../../utils/gridPerf';
import { createLiveValue, createLiveMap } from '../../../utils/liveValue';
import GridJumpPill from './PhotoGrid/GridJumpPill';
import { rowCount, photoIndicesOfRows } from '../../../utils/gridRows';
import AuthContext from '../../../context/AuthContext';
import { firstPaintKey, packFirstPaint, readFirstPaint, writeFirstPaint } from '../../../utils/vaultFirstPaint';


// ── Streaming media upload ───────────────────────────────────────────────────
// The whole upload pipeline (streaming uploader + two-phase watchdog + retries
// + duplicate skipping + cross-session persistence) lives in
// context/VaultUploadContext.jsx now — app-level, so batches keep running with
// a global progress pill while the user leaves this screen, and resume on the
// next launch if the app is killed mid-batch. This screen only PICKS the
// assets and enqueues them (see executeUpload).

// Master kill-switch for the Instagram-style grid video autoplay preview.
// Flip to false to fully disable (cells fall back to the static thumbnail).
// "Jump to latest" pill: how long after scrolling STOPS before it fades away on
// its own (a motionless grid sheds the pill). Kept short — a "very brief" idle.
const GRID_JUMP_IDLE_MS = 1500;

// Constants for hitSlop to prevent re-renders
const HIT_SLOP_10 = { top: 10, bottom: 10, left: 10, right: 10 };
// Breathing room between the vault header (title + Boards/Music picker) and the
// content of whichever page is showing. Both pager pages use it so they start on
// the same line; PhotoVaultBoardsPage applies the same value internally.
const VAULT_PICKER_GAP = 14;
// The vault pager's pages, left → right. Photos is a pushed page, not a tab.
const VAULT_TABS = ['albums', 'music', 'files'];
const VAULT_TAB_LABELS = { albums: 'Boards', music: 'Music', files: 'Files' };
const HIT_SLOP_15 = { top: 15, bottom: 15, left: 15, right: 15 };
const HIT_SLOP_20 = { top: 20, bottom: 20, left: 20, right: 20 };
// Biggest video we'll speculatively pull to disk so its share sheet is instant.
// Above this the share path downloads on demand behind the progress overlay.
const VIDEO_SHARE_WARM_MAX_BYTES = 60 * 1024 * 1024;

/**
 * Alert.alert as something you can await.
 *
 * The share-link flow has two "this works, but not how you'd expect" moments
 * that have to be answered before the OS sheet is presented — and a callback
 * Alert in the middle of an async function means either dropping the rest of
 * it into the callback or racing the sheet against the user's tap.
 *
 * @returns {Promise<boolean>} true if the user chose to continue
 */
function confirmAsync(title, message, confirmLabel) {
  return new Promise((resolve) => {
    Alert.alert(
      title,
      message,
      [
        { text: 'Cancel', style: 'cancel', onPress: () => resolve(false) },
        { text: confirmLabel, onPress: () => resolve(true) },
      ],
      // Android's back button / outside tap dismisses without either handler,
      // and an unresolved promise here would hang the share for good.
      { cancelable: true, onDismiss: () => resolve(false) },
    );
  });
}

// ── Slot model for the grid ─────────────────────────────────────────────────
// A loading tile is NOT a different thing from a loaded tile — it's the same
// SLOT before its data arrives. Slot objects are cached by index so their
// references stay stable across rebuilds of the virtual array: memoized cells
// skip re-rendering for slots that didn't change, and a landing page becomes
// an in-place image fade on an already-mounted cell instead of an
// unmount/remount (the old skeleton→cell identity swap was the "popcorn"
// pop-in the user disliked). The old per-cell pulsing/shimmering skeleton
// components are gone with it — resting tiles are quiet static surfaces,
// matching how iCloud / Google Photos grids sit while content streams in.
const SLOT_CACHE = [];
const slotAt = (i) => SLOT_CACHE[i] || (SLOT_CACHE[i] = { id: `vskel-${i}`, isSkeleton: true });

// Format seconds to MM:SS (null when no duration). Module-level so the video
// cell + the detail view share one copy.

const { width, height } = Dimensions.get('window');
// The vault is deliberately haptic-free: touch feedback on the grid, the
// board cards, the pinch column step and the toolbar buttons was removed on
// request. Don't reintroduce per-tap buzzes here.

// Albums hidden from the Boards (albums) tab. "Audio" isn't a photo/video
// album — it's the drop box the audio-download flow tags its files with, and
// MusicVault already surfaces that content. Showing it here just puts an
// always-empty (kind="visual") card in the photo grid. Compared lowercased.
const HIDDEN_ALBUMS = new Set(['audio']);

// Month/year from a 'YYYY-MM' bucket key → "June 2026".
const MONTH_NAMES =['January','February','March','April','May','June','July','August','September','October','November','December'];
const labelFromMonthKey = (key) => {
  if (!key || key === 'unknown') return 'Undated';
  const [y, m] = String(key).split('-');
  const mi = parseInt(m, 10) - 1;
  return mi >= 0 && mi < 12 ? `${MONTH_NAMES[mi]} ${y}` : y;
};

// Best available date for a media item (asset creation time, else upload time).
const dateOf = (item) => {
  const raw = item && (item.originalDate || item.uploadDate);
  if (!raw) return null;
  const d = new Date(raw);
  return isNaN(d.getTime()) ? null : d;
};
// "March 2024" label for the scrubber bubble.
const monthLabelOf = (item) => {
  const d = dateOf(item);
  return d ? d.toLocaleDateString('en-US', { month: 'long', year: 'numeric' }) : '';
};

// Parse an item's tags ONCE per item object. The tag dictionary, search
// filter, and bulk editors all walk thousands of items, and re-running
// JSON.parse on identical strings dominated those rebuilds (every pagination
// append re-parsed the whole list). WeakMap keys on the item object itself:
// refreshed arrays carry new objects so they re-parse naturally, and evicted
// items GC away with their cache entry.
const parsedTagsCache = new WeakMap();
const tagsOf = (item) => {
  if (!item || typeof item !== 'object') return [];
  let t = parsedTagsCache.get(item);
  if (t !== undefined) return t;
  try { t = JSON.parse(item.tags || '[]'); } catch (e) { t = []; }
  if (!Array.isArray(t)) t = [];
  parsedTagsCache.set(item, t);
  return t;
};

const THUMBNAIL_SIZE = width / 3 - 0.5;


// Static overlay styles for the local-sync picker cell (no theme dependency).
const localCellStyles = StyleSheet.create({
  relative: { position: 'relative' },
  check: {
    position: 'absolute', bottom: 4, right: 4, width: 24, height: 24, borderRadius: 12,
    backgroundColor: '#000', justifyContent: 'center', alignItems: 'center',
  },
  videoBadge: { position: 'absolute', top: 4, left: 4 },
});

// One cell of the device-photo sync picker. React.memo so a selection tap only
// re-renders (and re-decodes) the ONE cell whose isSelected changed — the
// FlatList's extraData={selectedLocalAssets} + a stable renderItem make the
// memo effective. cachePolicy="memory" (not "none"): device-local ph:// URIs
// shouldn't be disk-cached, but the in-memory cache makes remounts instant.
const LocalAssetCell = React.memo(function LocalAssetCell({ item, isSelected, onToggle, styles, themeColors }) {
  return (
    <TouchableOpacity
      style={[styles.thumbnailContainer, localCellStyles.relative]}
      onPress={() => onToggle(item.id)}
      activeOpacity={0.8}
    >
      <Image source={{ uri: item.uri }} style={styles.thumbnail} contentFit="cover" cachePolicy="memory" />
      {isSelected && (
        <View style={localCellStyles.check}>
          <Icon name="check" size={16} color="#fff" />
        </View>
      )}
      {item.mediaType === 'video' && (
        <View style={localCellStyles.videoBadge}>
          <Icon name="video" size={16} color={themeColors.background} style={{ textShadowColor: '#000', textShadowRadius: 4 }} />
        </View>
      )}
    </TouchableOpacity>
  );
});

/**
 * MediaGallery - Photo/Video vault gallery grid with Phone Uploads / Turtle Base toggle
 *
 * Props:
 * - onClose: () => void - Called when user wants to close the gallery (optional for tab usage)
 * - autoUpload: boolean - If true, immediately opens image picker on mount (for /photos upload command)
 */
export default function MediaGallery({ onClose, autoUpload = false, kind = null }) {
  // Media-kind scope for the Media Vault split. null = all (back-compat with
  // the chat /photos usage). The Photos & Video view passes 'visual' so audio
  // rows never appear in the photo grid.
  // (The old `kindParam` string-concat is gone: every request now goes through
  // buildGalleryUrl / buildBucketsUrl, which take `kind` as an option.)
  // What one render of this screen costs, start to committed (grid:render).
  // FIRST, so the layout effect below it runs after every child's: the number
  // is the whole subtree. Only the slow ones are reported.
  const galleryRenderAt = Date.now();
  // …and what changed to cause it, worked out near the foot of this component
  // (see `galleryRenderCauseRef`), where everything it compares is declared.
  const galleryRenderCauseRef = useRef({ seen: null, cause: 'first' });
  useLayoutEffect(() => {
    const ms = Date.now() - galleryRenderAt;
    if (ms >= 32) recordPerf(`grid:render:${galleryRenderCauseRef.current.cause}`, ms);
  });
  const { theme, warnLargeFiles } = useTheme();
  const { api, getBaseUrl, getMediaBaseUrl } = useServer();
  const insets = useSafeAreaInsets();
  // The audio library and the transport, for the BOARDS page: a board whose
  // every item is audio is a playlist, and it says so and plays from the grid.
  // Read here rather than inside the boards page so that page stays a
  // presentational list — it is also mounted by hosts (the share target) that
  // have no business starting playback.
  const {
    tracks: musicTracks,
    recordings: musicRecordings,
    playRows,
    togglePlayback,
    activeTrack,
    isPlaying,
  } = useMusicPlayer();
  // Height of the FLOATING tab bar this screen runs underneath. Fixed controls
  // (the bulk-select console, the jump pill, the scrubber rail, the music
  // transport) must clear it: unlike the photo grid — which you can scroll out
  // from under the bar — a pinned control covered by the bar is simply
  // unreachable. Read from the CONTEXT rather than useBottomTabBarHeight()
  // because this component also renders outside a tab (the share target and the
  // chat's /vault page), where the hook throws; absent ⇒ 0, nothing reserved.
  const navBarH = useContext(BottomTabBarHeightContext) ?? 0;
  // How much room the floating dock actually occupies: card + float gap + safe
  // area. Preferred over the navigator's reported height, which does not
  // describe a margin-based floating card (it left the chat composer a whole
  // card-height too high). Zero when this screen renders outside a tab — the
  // share target and the chat's /vault page — where there is no dock at all.
  const tabBarH = navBarH > 0 ? dockOccupied(insets.bottom) : 0;

  // === TAB & DATA STATE ===
  // The pager holds Boards and Music. The photo grid is NOT a pager page any
  // more: it's a page pushed over the pager (slide in from the right, left-edge
  // swipe to close), opened by tapping a board.
  const [pagerTab, setPagerTab] = useState('albums');   // 'albums' | 'music'
  const [photosOpen, setPhotosOpen] = useState(false);
  // The canvases, pushed from the Boards page's own row. Its own flag rather
  // than a mode of the photos page: they are different pages with different
  // chrome, and sharing one would mean every photos-page guard growing an
  // "unless it is a canvas" clause.
  const [canvasesOpen, setCanvasesOpen] = useState(false);
  // Derived, not stored. Roughly forty guards below read
  // `activeTab === 'uploads'` to mean "the photo grid is on screen" — fetching,
  // video preview, scroll bookkeeping, viewability. Deriving it keeps every one
  // of those correct now that the grid is a pushed page instead of a tab.
  const activeTab = photosOpen ? 'uploads' : pagerTab;
  // "Jump to newest" pill — shown once the uploads grid is scrolled a screenful
  // away from the newest item (offset 0 = newest, since the grid is scaleY(-1)).
  // A LIVE VALUE, not state of this component (utils/liveValue): it flips as
  // the scroll changes direction, and as state each flip rendered the whole
  // gallery mid-fling. The pill (PhotoGrid/GridJumpPill) is its one reader,
  // and owns its own fade.
  const [gridJumpWanted] = useState(() => createLiveValue(false));
  // Direction tracking: the grid is scaleY(-1) mirrored so offset 0 = newest
  // (visual bottom). Moving TOWARD the newest = offset DECREASING = a downward
  // visual swipe; that's the only direction that reveals the pill.
  const gridJumpLastY = useRef(0);
  const gridJumpingRef = useRef(false); // true during a tap-to-latest animation
  const gridJumpIdleTimer = useRef(null); // idle auto-hide: fades the pill once the grid stops moving
  const scrubTailFrame = useRef(0); // throttles handleGridScroll's JS-only tail (pill/idle/prefetch) to every 4th frame
  // True between the first scroll frame and the settle that follows it. The
  // video preview reads it to avoid mounting a decoder mid-fling.
  const gridMovingRef = useRef(false);
  // When the grid last moved. See `isMoving` in utils/gridPerf.
  const gridLastScrollAtRef = useRef(0);
  // ── The grid measures itself (utils/gridPerf has the why) ───────────────
  // The UI-thread half: a frame callback that is OFF except while the grid is
  // moving, adding up what each late frame overran by. 20 and 16.667 are
  // gridPerf's LATE_MS and FRAME_MS written out, on purpose: a worklet freezes
  // what it can see when it is defined, and an imported constant is one more
  // thing that can arrive undefined in a release build.
  const gridUiHitch = useSharedValue(0);
  const gridUiWorst = useSharedValue(0);
  const gridUiWorstAt = useSharedValue(0);
  const gridUiFrames = useFrameCallback((info) => {
    'worklet';
    const dt = info.timeSincePreviousFrame;
    if (dt != null && dt > 20) {
      gridUiHitch.value += dt - 16.667;
      if (dt > gridUiWorst.value) {
        gridUiWorst.value = dt;
        gridUiWorstAt.value = info.timeSinceFirstFrame || 0;
      }
    }
  }, false);
  const gridMeterRef = useRef(null);
  if (!gridMeterRef.current) {
    gridMeterRef.current = createScrollMeter({
      record: recordPerf,
      readUiHitch: () => gridUiHitch.value,
      readUiWorst: () => ({ worst: gridUiWorst.value, at: gridUiWorstAt.value }),
      resetUiHitch: () => { gridUiHitch.value = 0; gridUiWorst.value = 0; gridUiWorstAt.value = 0; },
      setUiActive: (on) => gridUiFrames.setActive(on),
    });
  }
  useEffect(() => () => { gridMeterRef.current.drop(); }, []);
  // What else hides the pill is lower down (see `gridJumpCovered`): "is an
  // overlay covering the grid?", from states (viewer / select mode / upload
  // sheet) that are declared further below.

  // Data state
  const [uploadItems, setUploadItems] = useState([]);
  const [loading, setLoading] = useState(true);
  // ── The vault opens from what it showed last time (utils/vaultFirstPaint) ──
  // Whose library, on which pond: read off the sign-in token, so it is known
  // on the first render. Through the context itself and not useAuth(), which
  // throws where there is no provider (this gallery also renders in the share
  // target); no identity is simply no cache.
  const authIdentity = useContext(AuthContext)?.authIdentity || null;
  const firstPaintKeyRef = useRef(null);
  firstPaintKeyRef.current = firstPaintKey({ origin: getBaseUrl(), identity: authIdentity, kind });
  // The newest page and the timeline as the pond last gave them, each with
  // the filters it was fetched under; stored together once both are in hand
  // and agree.
  const firstPaintRef = useRef({ items: null, itemsSig: null, timeline: null, timelineSig: null, timer: null });
  const saveFirstPaintSoon = useCallback(() => {
    const fp = firstPaintRef.current;
    if (fp.timer) clearTimeout(fp.timer);
    // Later, and once: both halves usually land within a second of each
    // other, and writing is not worth a frame of anybody's scroll.
    fp.timer = setTimeout(() => {
      fp.timer = null;
      if (fp.itemsSig == null || fp.itemsSig !== fp.timelineSig) return;
      writeFirstPaint(firstPaintKeyRef.current, packFirstPaint({
        signature: fp.itemsSig, items: fp.items, timeline: fp.timeline,
      }));
    }, 1500);
  }, []);
  useEffect(() => () => { if (firstPaintRef.current.timer) clearTimeout(firstPaintRef.current.timer); }, []);
  // Mounted to first real photos, once (grid:first).
  const gridMountedAtRef = useRef(Date.now());
  const gridFirstSentRef = useRef(false);
  useEffect(() => {
    if (gridFirstSentRef.current || loading || uploadItems.length === 0) return;
    gridFirstSentRef.current = true;
    recordPerf('grid:first', Date.now() - gridMountedAtRef.current);
  }, [loading, uploadItems.length]);
  const [isPaginating, setIsPaginating] = useState(false); // Prevents overlapping fetch calls
  // Vault uploads run APP-LEVEL (VaultUploadContext): this screen only picks
  // assets and enqueues; the global pill shows live progress everywhere, the
  // queue persists across app restarts, and duplicates are skipped up front.
  // `uploadBusy` mirrors "a batch is in flight" for buttons that must not
  // double-fire (one batch at a time keeps the percentage meaningful).
  // Actions (stable) + lifecycle (status/finishedAt only) — NOT the full state,
  // so the per-% upload ticks no longer re-render this screen.
  const vaultActions = useVaultUploadActions();
  const vaultLifecycle = useVaultUploadLifecycle();
  const uploadBusy = !!vaultLifecycle.status && vaultLifecycle.status !== 'done';
  const [refreshing, setRefreshing] = useState(false);
  
  // === LOCAL SYNC GALLERY STATE ===
  const [localPickerVisible, setLocalPickerVisible] = useState(false);
  const [localAssets, setLocalAssets] = useState([]);
  const [selectedLocalAssets, setSelectedLocalAssets] = useState(new Set());
  const [localHasNextPage, setLocalHasNextPage] = useState(true);
  const [localEndCursor, setLocalEndCursor] = useState(null);
  const [isLoadingLocal, setIsLoadingLocal] = useState(false);
  
  // === PAGINATION STATE ===
  const [hasMoreUploads, setHasMoreUploads] = useState(true);
  const [uploadOffset, setUploadOffset] = useState(0);
  // The pond's own count, and what it was counted for: { of: boardKey, count }.
  // Read it through `shownTotal` (null = not answered yet for what is on screen).
  const [uploadsTotal, setUploadsTotal] = useState(null);
  const LIMIT = 60; // Micro-batching for zero-stutter appends

  // === VIEWER STATE ===
  const [selectedMedia, setSelectedMedia] = useState(null);

  // ── Albums-tab loading bar ──────────────────────────────────
  //
  // Separate from the viewer's progress bar above because the album
  // fetch is INDETERMINATE — we don't have a byte-level progress
  // event for an XHR; we just know "in flight" vs "done." The
  // standard pattern for indeterminate progress is a fixed-width
  // segment that slides across the track in a loop.
  //
  // Visual: same 3px solid white as the viewer bar, but instead of
  // the bar GROWING from 0→100%, a ~35%-wide segment translates
  // from off-screen-left to off-screen-right in a 1.2s loop. Stops
  // the moment fetchAlbums resolves.
  const [isAlbumsLoading, setIsAlbumsLoading] = useState(false);
  const albumsLoadingAnim = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (!isAlbumsLoading) return;
    albumsLoadingAnim.setValue(0);
    const loop = Animated.loop(
      Animated.timing(albumsLoadingAnim, {
        toValue: 1,
        duration: 1200,
        easing: Easing.linear,
        useNativeDriver: true,
      }),
    );
    loop.start();
    return () => { loop.stop(); };
  }, [isAlbumsLoading, albumsLoadingAnim]);

  // "A pager swipe is in flight" — a hand-rolled store rather than state, and
  // deliberately so: the only consumers are the image cells (they stand their
  // HD layer down for the duration), and routing it through gallery state would
  // re-render a 6000-line component on the frame the swipe starts. Identity is
  // stable for the component's life, so nothing downstream re-renders either.
  const pagerDragStoreRef = useRef(null);
  if (pagerDragStoreRef.current === null) {
    const listeners = new Set();
    let dragging = false;
    pagerDragStoreRef.current = {
      get: () => dragging,
      set: (next) => {
        if (next === dragging) return;
        dragging = next;
        listeners.forEach((l) => l(next));
      },
      subscribe: (l) => { listeners.add(l); return () => { listeners.delete(l); }; },
    };
  }
  const pagerDragStore = pagerDragStoreRef.current;

  // ── Viewer HD manager ────────────────────────────────────────────────────
  // ALL of the viewer's HD orchestration, in one place. Cells used to run
  // their own dwell timers, commit latches, drag subscriptions and cancel
  // effects — React state that could (and did, measured at a 150ms median JS
  // block) fire on the exact frame a finger landed. Now a cell only reads a
  // per-photo "HD is warm" flag from this store; everything below is about
  // making sure that flag can never flip at a bad moment.
  //
  // Two invariants:
  //   1. WARMING IS INVISIBLE. Image.prefetch pulls the ~1600px display
  //      variant into expo-image's disk cache without touching any view, so
  //      it can run during anything — including mid-swipe — at zero frame
  //      cost. The cell's later URI swap decodes from that warm cache.
  //   2. FLIPS LAND ON QUIET FRAMES ONLY. A finished prefetch queues its id;
  //      the queue drains through InteractionManager, and never while the
  //      pager drag flag is up (drag release drains it). So the one re-render
  //      a photo cell takes after mount happens on an idle frame, always.
  //
  // The flag is per-PHOTO and never unset: swiping away and back shows HD
  // instantly (iOS behaviour), and a recycled cell asking about a different
  // photo simply reads that photo's own answer.
  const viewerHdStoreRef = useRef(null);
  if (viewerHdStoreRef.current === null) {
    const ready = new Set();
    const listeners = new Set();
    viewerHdStoreRef.current = {
      get: (id) => ready.has(id),
      subscribe: (l) => { listeners.add(l); return () => { listeners.delete(l); }; },
      // Broadcasts the id that flipped so cells can ignore other photos
      // without a state write.
      mark: (id) => { if (ready.has(id)) return; ready.add(id); listeners.forEach((l) => l(id)); },
    };
  }
  const viewerHdStore = viewerHdStoreRef.current;
  const hdInFlightRef = useRef(new Set());
  const hdPendingMarkRef = useRef(new Set());

  const flushHdMarks = useCallback(() => {
    if (pagerDragStore.get()) return; // drag release will drain us
    const pending = hdPendingMarkRef.current;
    if (pending.size === 0) return;
    const ids = [...pending];
    pending.clear();
    InteractionManager.runAfterInteractions(() => {
      ids.forEach((id) => viewerHdStore.mark(id));
    });
  }, [pagerDragStore, viewerHdStore]);

  // The pager went quiet — PhotoViewer released the drag flag at rest — so
  // drain any HD flags that finished warming during the swipe. The FlatList's
  // momentum-end / drag-settle handlers used to do this; the flag itself is
  // now the signal.
  useEffect(() => pagerDragStore.subscribe((dragging) => {
    if (!dragging) flushHdMarks();
  }), [pagerDragStore, flushHdMarks]);

  const ensureViewerHd = useCallback((item) => {
    if (!item?.id || item.isSkeleton || item.type === 'video') return;
    const id = item.id;
    if (viewerHdStore.get(id) || hdInFlightRef.current.has(id)) return;
    hdInFlightRef.current.add(id);
    // Same URL the viewer's PhotoBody will ask for, rotation token included —
    // otherwise the prefetch warms one cache entry and the view requests another.
    Image.prefetch(rotatedUrl(getFullUrl, item, displayPath(id)), { cachePolicy: 'disk' })
      .then((ok) => {
        // A failed prefetch (missing variant, offline) simply never marks:
        // the cell stays on the compressed image, which is degraded, not
        // broken — and nothing retries in a loop.
        if (ok) { hdPendingMarkRef.current.add(id); flushHdMarks(); }
      })
      .catch(() => {})
      .finally(() => { hdInFlightRef.current.delete(id); });
  }, [viewerHdStore, getFullUrl, flushHdMarks]);

  // WHICH PAGE IS ACTIVE — same store pattern, same reason. selectedMedia (the
  // gallery state) re-renders the entire component, chrome and all, and that
  // used to happen in the pager's settle frame on EVERY page change — with the
  // touch pipeline being JS-bound, a swipe landing during that storm went dead
  // ("massive non-responsive period", worst right after an HD load piled its
  // own state flips on top). The pages read activity from THIS store (two
  // pages re-render per page change, nothing else); PhotoViewer sets it the
  // moment a page settles and hands selectedMedia over only at rest
  // (handleViewerIndexSettled), so the whole-gallery re-render never lands
  // on a gesture frame.
  const viewerActiveStoreRef = useRef(null);
  if (viewerActiveStoreRef.current === null) {
    const listeners = new Set();
    let activeId = null;
    viewerActiveStoreRef.current = {
      get: () => activeId,
      set: (next) => {
        if (next === activeId) return;
        activeId = next;
        listeners.forEach((l) => l(next));
      },
      subscribe: (l) => { listeners.add(l); return () => { listeners.delete(l); }; },
    };
  }
  const viewerActiveStore = viewerActiveStoreRef.current;

  // === ALBUM & TAG STATE ===
  const [globalAlbums, setGlobalAlbums] = useState(['Phone Uploads']);
  const [albumCovers, setAlbumCovers] = useState({});
  const [albumCounts, setAlbumCounts] = useState({});
  const [albumLatestDates, setAlbumLatestDates] = useState({});
  const [boardSortMode, setBoardSortMode] = useState('recent');
  const [albumsLoadError, setAlbumsLoadError] = useState(null);
  const [hasLoadedAlbums, setHasLoadedAlbums] = useState(false);
  const [albumSearchQuery, setAlbumSearchQuery] = useState(''); // Album search filter
  // True while the boards page is in search mode. The vault's title + tab
  // picker stand down for the duration so the search field rises to the top of
  // the screen and the results start directly under it — the header is the
  // reason the field sat ~86pt down, and none of it is any use mid-search.
  const [boardSearchActive, setBoardSearchActive] = useState(false);
  // The same, for the Files tab — it runs the same dock (VaultSearchDock), so
  // it needs the same room. Two flags rather than one because each page owns
  // its own mode and keeps it across a swipe; which one counts is decided by
  // which page you are looking at.
  const [filesSearchActive, setFilesSearchActive] = useState(false);
  // And Music, which runs the same dock for the same reason: the header is
  // what put the field ~86pt down the screen, and none of it is any use
  // mid-search. Its query lives here too, so swiping away and back keeps it.
  const [musicSearchActive, setMusicSearchActive] = useState(false);
  const [musicSearchQuery, setMusicSearchQuery] = useState('');
  // Gated on the pager page too: swiping away mid-search must not leave the
  // vault wearing no header, and the page you left keeps its query for when you
  // swipe back.
  const vaultHeaderCollapsed = !photosOpen && (
    (boardSearchActive && pagerTab === 'albums')
    || (musicSearchActive && pagerTab === 'music')
    || (filesSearchActive && pagerTab === 'files')
  );
  // 0 = header in place, 1 = header parked above the screen. The boards page
  // runs the same curve on its own lift, so the field and the header move as
  // one piece (Facebook's search: the chrome leaves, the field takes its
  // place — nothing teleports).
  const boardSearchAnim = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.timing(boardSearchAnim, {
      toValue: vaultHeaderCollapsed ? 1 : 0,
      // The page's own timings, imported rather than copied — see the note on
      // SEARCH_ENTER: one movement, two components, one set of numbers.
      ...(vaultHeaderCollapsed ? SEARCH_ENTER : SEARCH_EXIT),
      useNativeDriver: true,
    }).start();
  }, [vaultHeaderCollapsed, boardSearchAnim]);

  // ── Chrome that goes up with the page ──────────────────────────────────
  // The title, the tabs, the search field and the sort chips sit at the top of
  // the page and behave like it: scroll down and they go up with everything
  // else, one point for one point, until they are gone; they are back when the
  // top of the page is. Position is a pure function of the scroll offset
  // (utils/scrollChrome), so there is no state to strand, no path dependence,
  // and the chrome is always exactly where the page says it is. Coming home
  // from a long way down is the back-to-top button's job, below.
  //
  // It is a NODE fed by a native-driver Animated.event, not arithmetic in the
  // scroll callback. Same maths; the difference is the thread. Computed in JS
  // it reached the screen two bridge hops late and stalled outright whenever
  // the JS thread was busy with a board cover or a page landing — the chrome
  // sitting still while the list moved, then jumping to catch up. That was the
  // jitter.
  //
  // RN Animated, not Reanimated: it shares the header node with
  // boardSearchAnim, and the two libraries cannot drive one node.
  const albumsScrollAnim = useRef(new Animated.Value(0)).current;
  // The Files and Music pages' own scrolls, same library and same reason — they
  // feed the same header node, and RN Animated and Reanimated cannot drive one
  // node. (Music already has a Reanimated musicScrollY for its scrubber; this
  // is the second reader of the same scroll, not a replacement.)
  const filesScrollAnim = useRef(new Animated.Value(0)).current;
  const musicScrollAnim = useRef(new Animated.Value(0)).current;
  // Declared here rather than beside the pager below, next to the other native
  // scroll capture it is combined with: the chrome stands down as the pager
  // leaves Boards (see chromeOnBoards).
  const pageScrollX = useRef(new Animated.Value(0)).current;
  // How far the dock below the header can travel, reported up by the boards
  // page once it has measured itself. The budget is the LARGER of the two
  // travels, not their sum: they move together, and each clamps to its own.
  const [boardsDockH, setBoardsDockH] = useState(0);
  const chromeTravel = Math.max(
    Math.max(0, (vaultHeaderH || insets.top + 90) - insets.top),
    boardsDockH,
  );

  /**
   * How far the vault's chrome is pushed off the top, ACROSS THE PAGER.
   *
   * Each page hides the chrome by its own scroll, and the pages are blended by
   * where the pager is rather than switched when it lands: a page's say fades
   * to nothing as it leaves, so the header grows back as PART of the swipe and
   * nothing snaps into place at the end of it.
   *
   * A page with no scroll wired in simply contributes a zero node, so it keeps
   * the full header — which is what Music still does. That is the ONE rule
   * here worth not breaking: a page that reserves the whole header height must
   * not let the header leave, or it wears the gap. See the queued task.
   */
  const vaultChromePx = useMemo(() => {
    const PAGES = [albumsScrollAnim, musicScrollAnim, filesScrollAnim];   // boards, music, files
    const weighted = PAGES.map((scroll, i) => Animated.multiply(
      chromeOffsetNode(scroll, chromeTravel),
      pageScrollX.interpolate({
        inputRange: [(i - 1) * width, i * width, (i + 1) * width],
        outputRange: [0, 1, 0],
        extrapolate: 'clamp',
      }),
    ));
    return weighted.reduce((a, b) => Animated.add(a, b));
  }, [albumsScrollAnim, musicScrollAnim, filesScrollAnim, pageScrollX, chromeTravel]);

  // The back-to-top button that comes with this model is declared beside the
  // boards list refs it drives — see `showBoardsTop`.
  const searchInputRef = useRef(null);
  // === BROWSE MODEL ===
  // Every knob the "Filter & arrange" sheet offers — date basis, direction,
  // media type, tags, scene, date range, search text, grid density — lives in
  // one object with one URL builder (utils/galleryFilters.js). These used to be
  // eight separate useStates with five call sites hand-writing their own query
  // strings, which had already drifted apart.
  const {
    filters,
    setFilter,
    setFilters,
    toggleTag,
    clearChip,
    reset: resetFilters,
    chips: filterChips,
    isDirty: filtersDirty,
    hydrated: filtersHydrated,
  } = useGalleryFilters();
  const [isFilterSheetOpen, setIsFilterSheetOpen] = useState(false);
  const [filterSheetFocusSearch, setFilterSheetFocusSearch] = useState(false);
  const [facets, setFacets] = useState({ buckets: [], sceneCounts: {}, tagCounts: {} });

  // Aliases. The rest of this file reads these names in ~40 places; keeping
  // them means the browse model swaps in without touching the grid, the
  // scrubber, the viewer or the pinch handoff.
  const uploadsSearchQuery = filters.q;
  const setUploadsSearchQuery = useCallback((q) => setFilter('q', typeof q === 'string' ? q : ''), [setFilter]);
  // Grid date basis: 'original' = when the photo was TAKEN (capture date,
  // Google-Photos style, the default) | 'upload' = when it was ADDED to
  // Turtle (shared/uploaded/ingested). Both dates live on every media row —
  // this only switches which one drives the ORDER BY + timeline buckets.
  const sortMode = filters.sortBy;
  const sortModeRef = useRef(sortMode);
  sortModeRef.current = sortMode;
  const filtersRef = useRef(filters);
  filtersRef.current = filters;
  // A stable string for everything the SERVER cares about. `filters` is a new
  // object per keystroke; this only moves when a request would actually differ,
  // so effects keyed on it don't thrash while the user types.
  const filterSignature = [
    filters.sortBy, filters.direction, filters.mediaType,
    filters.tag.join(','), filters.sceneType ?? '', filters.from ?? '', filters.to ?? '',
  ].join('|');
  const [isUploadsSearchVisible, setIsUploadsSearchVisible] = useState(false);
  // The magnify icon is gone — search lives in the filter sheet now. The
  // inline bar still earns its place as the live query readout under the
  // header (and it carries the tag "Jump" affordance), so it follows the
  // query rather than a button.
  useEffect(() => {
    setIsUploadsSearchVisible(!!(filters.q || '').trim());
  }, [filters.q]);
  const uploadsSearchAnim = useRef(new Animated.Value(0)).current;

  // Animate the Photos search bar. Uses the iOS
  // Spotlight / sheet-presentation curve (cubic-bezier 0.32, 0.72, 0, 1) so the
  // bar drops in with the same smooth deceleration the keyboard rises on.
  useEffect(() => {
    const isVisible = isUploadsSearchVisible;
    Animated.timing(uploadsSearchAnim, {
      toValue: isVisible ? 1 : 0,
      duration: isVisible ? 320 : 220,
      easing: Easing.bezier(0.32, 0.72, 0, 1),
      useNativeDriver: true,
    }).start();
  }, [isUploadsSearchVisible, uploadsSearchAnim]);

  // Server FTS search. The instant client-side filter below only sees LOADED
  // items — in the sparse virtual library that's a small fraction of the
  // collection — so a debounced /media/search (FTS5 over filename, tags, AI
  // labels, OCR text, and summaries; same row shape as /gallery) supplies the
  // authoritative result set for the whole library. The client filter still
  // paints instantly and covers the debounce gap + offline. Audio rows are
  // dropped (they belong to the Music slice, not the photo vault).
  const [serverSearch, setServerSearch] = useState(null); // { query, items } | null
  useEffect(() => {
    const q = uploadsSearchQuery.trim();
    if (q.length < 2) { setServerSearch(null); return undefined; }
    let cancelled = false;
    const t = setTimeout(async () => {
      try {
        // buildGalleryUrl routes to /media/search whenever the model carries a
        // query, so the sheet's media-type and tag choices narrow search
        // results exactly as they narrow the browse grid.
        const r = await api.get(buildGalleryUrl(filtersRef.current, {
          limit: 200, offset: 0, album: selectedAlbumRef.current, kind,
        }));
        if (cancelled) return;
        const items = (Array.isArray(r?.items) ? r.items : []).filter((it) => it.type !== 'audio');
        setServerSearch({ query: q, items });
      } catch (e) {
        // Offline / older server — the client filter keeps working on its own.
      }
    }, 300);
    return () => { cancelled = true; clearTimeout(t); };
    // filterSignature: narrowing to Videos (say) must re-run the search, not
    // leave the previous, wider result set on screen.
  }, [uploadsSearchQuery, filterSignature, api, kind]);
  
  const [uploadModalVisible, setUploadModalVisible] = useState(false);
  const [pendingAssets, setPendingAssets] = useState([]);
  // "3 photos" / "4 videos" / "2 files" — what the batch ACTUALLY holds. The
  // sheet used to say "photos" for every batch, including one that was all
  // video. See utils/uploadWording.
  const pendingBatchLabel = useMemo(() => describeBatch(pendingAssets), [pendingAssets]);
  const [selectedTags, setSelectedTags] = useState([]);
  
  // Album currently open in the public "share to the web" sheet (null = closed).
  const [shareAlbumName, setShareAlbumName] = useState(null);
  // Album whose "⋯" menu (share / rename / delete) is open (null = closed).
  const [albumMenuName, setAlbumMenuName] = useState(null);
  // Album whose share-analytics page is pushed (null = closed). Reached by
  // tapping the SHARED badge on a board card.
  const [insightsAlbumName, setInsightsAlbumName] = useState(null);

  // Lower-cased names of the boards that currently have a LIVE public link, so
  // the board header can say "on the web" without opening the menu to find out.
  // A board being public is invisible state otherwise — easy to forget you left
  // one published. Refreshed whenever a share sheet closes, since that is the
  // only place a link is created or revoked.
  const [liveAlbums, setLiveAlbums] = useState(() => new Set());
  const refreshLiveAlbums = useCallback(async () => {
    try {
      const res = await api.get('/album-shares');
      const now = Date.now();
      const live = (res?.shares || []).filter(
        (s) => !s.revokedAt && !(s.expiresAt && s.expiresAt < now),
      );
      setLiveAlbums(new Set(live.map((s) => String(s.album || '').toLowerCase())));
    } catch {
      // Never claim a board is private on a failed lookup — keep what we had.
    }
  }, [api]);
  useEffect(() => { refreshLiveAlbums(); }, [refreshLiveAlbums]);

  // Who each of my boards is shared with INSIDE the pond, keyed by lower-cased
  // board name. ONE request for the whole grid — the per-board endpoint would
  // be N requests on a page that scrolls. Refreshed alongside the public-link
  // state, since the same sheet is where both are changed.
  const [albumAccess, setAlbumAccess] = useState(() => ({}));
  const refreshAlbumAccess = useCallback(async () => {
    try {
      const res = await api.get('/album-access/mine');
      setAlbumAccess(res?.albums && typeof res.albums === 'object' ? res.albums : {});
    } catch {
      // A failed lookup must not erase the faces already on screen — an empty
      // stack reads as "shared with nobody", which is a different claim.
    }
  }, [api]);
  useEffect(() => { refreshAlbumAccess(); }, [refreshAlbumAccess]);

  // Every board I am on with somebody: the ones I was given and my own. One
  // request answers the whole strip — people, count and covers ride along on
  // each row. Read again whenever the pond says one of them changed.
  const sharedBoardsVersion = useSharedBoardsVersion();
  const [sharedBoards, setSharedBoards] = useState([]);
  // Which one is open as a full page (null = none).
  const [openSharedBoard, setOpenSharedBoard] = useState(null);
  const refreshSharedBoards = useCallback(async () => {
    try {
      setSharedBoards(await fetchSharedBoards(api));
    } catch {
      // Keep what we had — a failed read is not evidence that a board you were
      // given has gone away.
    }
  }, [api]);
  useEffect(() => { refreshSharedBoards(); }, [refreshSharedBoards, sharedBoardsVersion]);

  /**
   * WHICH OF THEM ARE MUSIC. Mark, 2026-12-17: "also make shared with me
   * music albums redirect to music to be viewed and played".
   *
   * `/shared-albums` is every board anyone gave me and has no idea music
   * exists, so Michelle's playlist arrived in the strip wearing four album
   * sleeves and opened a photo grid with no transport — the same bug an
   * OWNED music board had, one level out.
   *
   * It cannot be answered the way an owned board is: `musicCounts` is built
   * from the audio library on this phone, and another member's tracks are
   * not in it. It takes a listing request per share — which the music panel
   * nested in this component already makes on mount, for its own "Shared
   * with you" list. So this is its answer handed up, not a second round of
   * requests: `setSharedPlaylists` is a plain state setter and therefore a
   * stable prop, which is what keeps the report from re-firing every render.
   */
  const [sharedPlaylists, setSharedPlaylists] = useState([]);

  // === BULK SELECTION STATE ===
  const [isSelectMode, setIsSelectMode] = useState(false);
  const [selectedGridItems, setSelectedGridItems] = useState(new Set());
  // "Section Select" sub-mode: tap the FIRST photo, then the LAST, and every
  // photo between them (in data order) is selected — for grabbing big runs
  // without dragging. Coexists with tap-to-toggle and drag-select.
  const [rangeSelectMode, setRangeSelectMode] = useState(false);
  const [rangeAnchorIdx, setRangeAnchorIdx] = useState(null); // drives the hint label

  // Jump-to-latest pill visibility: the scroll logic wants it (gridJumpWanted)
  // AND nothing is covering the grid — the full-screen viewer (selectedMedia),
  // select mode's bottom action bar (isSelectMode), or the upload sheet
  // (uploadModalVisible). This is the covering half; GridJumpPill puts the two
  // together and fades between states.
  const gridJumpCovered = !!selectedMedia || isSelectMode || uploadModalVisible;
  // Clear any pending idle-hide timer on unmount.
  useEffect(() => () => { if (gridJumpIdleTimer.current) clearTimeout(gridJumpIdleTimer.current); }, []);

  // ── Drag-to-select (uploads grid, select mode) ──────────────────────────
  // Touch a photo and drag SIDEWAYS to range-select; vertical swipes still
  // scroll. The mapping is fully RELATIVE to the touched cell — finger deltas
  // → row/col deltas → index — so it needs no header/scroll-offset
  // bookkeeping, and it stays valid because the responder owns the touch
  // while selecting (the grid can't scroll mid-drag). The grid is
  // scaleY(-1)-inverted, so finger UP = higher index (rowDelta uses start-cur).
  const isSelectModeRef = useRef(isSelectMode);
  isSelectModeRef.current = isSelectMode;
  const selectedGridItemsRef = useRef(selectedGridItems);
  selectedGridItemsRef.current = selectedGridItems;
  const uploadItemsForDragRef = useRef([]); // synced after uploadDisplayItems memo
  const bulkShareBusyRef = useRef(false);   // re-entrancy guard for the batch share
  const dragTouchRef = useRef(null);  // { index, x, y } — last touch-down on a cell
  const dragBaseRef = useRef(null);   // selection Set snapshot at drag start
  const dragLastIdxRef = useRef(-1);

  // ── Pinch-to-change-columns (iOS Photos) ───────────────────────────────
  // The grid's column count is live state: pinch OUT (fingers apart) = bigger
  // cells = fewer columns, pinch IN = more; steps commit MID-GESTURE and one
  // continuous pinch can walk multiple steps (see the morph block below).
  // Every piece of column-dependent math (drag-select ranges, sparse-region
  // windows, cell sizing) reads gridColsRef so stable callbacks never see a
  // stale count.
  const GRID_COL_MIN = 2;
  const GRID_COL_MAX = 5;
  // Density lives in the browse model so the pinch gesture and the sheet's
  // stepper are the same value read two ways — and so it survives a restart.
  const gridCols = filters.cols;
  const setGridCols = useCallback((n) => setFilter('cols', n), [setFilter]);
  const gridColsRef = useRef(3);
  gridColsRef.current = gridCols;
  // Cell pitch = one cell + its margins; derived per-call from the live count.
  const cellPitch = () => width / gridColsRef.current;
  // ── Pinch animation (iOS Photos: continuous morph, no blink) ───────────
  // The gesture is a pure UI-thread worklet. The grid scales live about the
  // pinch focal point, and when the stretch crosses a step threshold the
  // column count commits IMMEDIATELY — mid-gesture, iOS-style — with a
  // SCALE-CONTINUITY HANDOFF: the display scale is rebased in the same frame
  // so the incoming layout appears at exactly the on-screen cell size the
  // fingers imply. No fade-out/fade-in, no blank frame (the previous design
  // faded the grid to invisible around the swap, which read as a blink on
  // device). Rebasing also makes one gesture MULTI-STEP: keep pinching and the
  // grid walks 5→…→2 in one continuous motion, a haptic tick per step.
  // Release springs the display scale home; the layout is already committed.
  const pinchScale = useSharedValue(1);    // displayed scale = handoff × rebased raw
  const pinchBase = useSharedValue(1);     // e.scale at the last commit (rebase divisor)
  const pinchHandoff = useSharedValue(1);  // continuity factor carried across commits
  const pinchFocalX = useSharedValue(0);
  const pinchFocalY = useSharedValue(0);
  // Column count mirrored into a shared value so the worklet can clamp and
  // compute pitch ratios without reaching into JS state. Stepped optimistically
  // in the worklet at commit time; the layout effect below re-syncs it.
  const gridColsSv = useSharedValue(3);
  // Rebased stretch that commits a step (≈ iOS Photos' feel: a deliberate
  // pinch, not a twitch). Downward step is the exact reciprocal so the
  // gesture is symmetric.
  const PINCH_STEP_UP = 1.30;
  const PINCH_STEP_DOWN = 1 / 1.30;
  // Scroll offset to apply once the new column layout is committed.
  const pendingAnchorOffsetRef = useRef(null);

  // Keep the cell under the fingers in place across the column change. Without
  // this the grid keeps its pixel offset, so a taller/shorter layout slides the
  // photo you were pinching off-screen.
  // Offset that keeps the cell under the fingers in place across the column
  // change. Without it the grid holds its pixel offset, so a taller/shorter
  // layout slides the photo you were pinching off-screen.
  const anchorOffsetForColumnChange = useCallback((oldCols, newCols, focalY) => {
    const oldPitch = width / oldCols;
    const newPitch = width / newCols;
    const contentY = (scrubLastY.current || 0) + focalY;   // content-space y under the fingers
    const itemIndex = (contentY / oldPitch) * oldCols;      // fractional index at that point
    return Math.max(0, (itemIndex / newCols) * newPitch - focalY);
  }, [width]);

  // JS side of a step commit: haptic tick, stash the scroll anchor, swap the
  // column count. The anchor is applied in the layout effect (scrolling before
  // the relayout would land in the OLD layout's coordinate space).
  const commitPinchColumns = useCallback((dir, focalY) => {
    const cols = gridColsRef.current;
    const next = Math.max(GRID_COL_MIN, Math.min(GRID_COL_MAX, cols + dir));
    if (next === cols) return; // worklet clamps too; belt-and-braces
    impactHaptic('light');
    pendingAnchorOffsetRef.current = anchorOffsetForColumnChange(cols, next, focalY);
    setGridCols(next);
  }, [anchorOffsetForColumnChange]);

  // The swap frame: re-sync the worklet's column mirror and restore the scroll
  // anchor so the cell under the fingers stays put. The display scale is NOT
  // touched here — the worklet's handoff already has the incoming layout at
  // the visually-continuous size, which is the whole trick.
  useLayoutEffect(() => {
    gridColsSv.value = gridCols;
    if (pendingAnchorOffsetRef.current != null) {
      gridRef.current?.scrollToOffset({ offset: pendingAnchorOffsetRef.current, animated: false });
      pendingAnchorOffsetRef.current = null;
    }
    // Shared values and refs are stable; this must run only on a column change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gridCols]);

  const gridPinch = useMemo(() => (
    Gesture.Pinch()
      .onStart((e) => {
        'worklet';
        pinchBase.value = 1;
        pinchHandoff.value = 1;
        pinchFocalX.value = e.focalX;
        pinchFocalY.value = e.focalY;
      })
      .onUpdate((e) => {
        'worklet';
        pinchFocalX.value = e.focalX;
        pinchFocalY.value = e.focalY;
        // Stretch since the last commit (or gesture start).
        let raw = e.scale / pinchBase.value;
        const atMin = gridColsSv.value <= GRID_COL_MIN;  // biggest cells already
        const atMax = gridColsSv.value >= GRID_COL_MAX;  // smallest cells already
        if (raw > PINCH_STEP_UP && !atMin) {
          // Commit mid-gesture (iOS): fewer columns. Handoff keeps the
          // on-screen cell size continuous through the relayout — the new
          // layout's bigger cells appear scaled DOWN to exactly what the old
          // layout showed at the threshold, then grow to rest as the fingers
          // keep spreading. Rebase makes the next step relative from here.
          const oldCols = gridColsSv.value;
          const newCols = oldCols - 1;
          pinchHandoff.value = pinchHandoff.value * raw * (newCols / oldCols);
          pinchBase.value = e.scale;
          gridColsSv.value = newCols; // optimistic; layout effect re-syncs
          runOnJS(commitPinchColumns)(-1, e.focalY);
          raw = 1;
        } else if (raw < PINCH_STEP_DOWN && !atMax) {
          const oldCols = gridColsSv.value;
          const newCols = oldCols + 1;
          pinchHandoff.value = pinchHandoff.value * raw * (newCols / oldCols);
          pinchBase.value = e.scale;
          gridColsSv.value = newCols;
          runOnJS(commitPinchColumns)(1, e.focalY);
          raw = 1;
        } else if ((raw > 1 && atMin) || (raw < 1 && atMax)) {
          // Rubber-band past the ends — the grid gives a little and returns,
          // signalling there's no further step (never stretches into one it
          // won't take).
          raw = 1 + (raw - 1) * 0.25;
        }
        pinchScale.value = Math.max(0.7, Math.min(1.45, pinchHandoff.value * raw));
      })
      .onEnd(() => {
        'worklet';
        // Steps landed mid-gesture, so there's nothing to commit here — just
        // settle the display scale home on an iOS-feel spring.
        pinchHandoff.value = 1;
        pinchBase.value = 1;
        pinchScale.value = withSpring(1, { damping: 20, stiffness: 260, mass: 0.7 });
      })
  ), [commitPinchColumns, pinchScale, pinchBase, pinchHandoff, pinchFocalX, pinchFocalY, gridColsSv]);

  // Scale about the pinch focal point rather than the container's centre, so the
  // grid grows out of the fingers instead of sliding under them.
  const gridPinchStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: pinchFocalX.value * (1 - pinchScale.value) },
      { translateY: pinchFocalY.value * (1 - pinchScale.value) },
      { scale: pinchScale.value },
    ],
  }));

  // ── Section Select (tap first + tap last) ──────────────────────────────
  const rangeSelectModeRef = useRef(rangeSelectMode);
  rangeSelectModeRef.current = rangeSelectMode;
  const rangeAnchorRef = useRef(null); // anchor data-index of the first tap

  /**
   * Put the grid back the way it was before you started picking.
   *
   * ONE of these, because selecting is five pieces of state (the mode, the
   * set, the range sub-mode and both halves of its anchor) and there are now
   * five places that end a selection — tag, delete, send, file into an album,
   * and the header's own key. Four hand-rolled copies had already drifted:
   * only one of them cleared `rangeAnchorRef`, so leaving select mode mid-range
   * and coming back could fill from an anchor you set a minute ago.
   *
   * A BULK ACTION THAT FINISHES ENDS THE SELECTION. The job you picked those
   * photos for is done, and a bar still sitting there over a grid whose rows
   * have just moved is a bar you have to dismiss to find out whether anything
   * happened. An action that FAILED does not call this: then the selection is
   * the only thing standing between you and picking all of them again.
   */
  const leaveSelectMode = useCallback(() => {
    setIsSelectMode(false);
    setSelectedGridItems(new Set());
    setRangeSelectMode(false);
    setRangeAnchorIdx(null);
    rangeAnchorRef.current = null;
  }, []);

  // ── Edge auto-scroll while drag-selecting ──────────────────────────────
  // When the finger nears the top/bottom of the grid mid-drag, scroll the
  // list under it so the range can span past the visible window — faster the
  // deeper into the edge zone (so long runs "slide" quickly). The selection
  // math below is scroll-aware (it folds the offset delta into the index), so
  // the range keeps extending as content slides by even with a still finger.
  const EDGE_ZONE = 110;        // px from a grid edge that arms auto-scroll
  const MAX_AUTOSCROLL = 28;    // px/frame at the very edge (≈1680px/s @60fps)
  const gridWrapRef = useRef(null);
  const gridWinTop = useRef(0);          // grid's window-Y (for edge detection)
  const autoScrollRaf = useRef(null);
  const autoScrollSpeedRef = useRef(0);  // signed px/frame applied to the offset
  const lastDragRef = useRef({ x: 0, y: 0 });
  // Cancel any in-flight drag-select auto-scroll rAF on unmount so the loop
  // can't keep rescheduling / calling setState after the gallery is gone.
  useEffect(() => () => { if (autoScrollRaf.current != null) cancelAnimationFrame(autoScrollRaf.current); }, []);

  const onCellTouchDown = useCallback((index, pageX, pageY) => {
    if (!isSelectModeRef.current || typeof index !== 'number') return;
    dragTouchRef.current = { index, x: pageX, y: pageY, scroll: scrubLastY.current };
    // Cache the grid's window-top so a drag can measure finger-to-edge distance
    // (for auto-scroll) without a measure() on every move frame.
    gridWrapRef.current?.measureInWindow?.((x, y, w, h) => {
      gridWinTop.current = y;
      if (h) gridLayoutH.current = h;
    });
  }, []);

  const applyDragRange = useCallback((curX, curY) => {
    const start = dragTouchRef.current;
    const items = uploadItemsForDragRef.current;
    if (!start || !items.length) return;
    lastDragRef.current = { x: curX, y: curY };
    // inverted grid: finger UP = older = +rows. Auto-scroll moves the content
    // under the finger, so fold the scroll-offset delta in too: offset grows
    // toward the OLDEST (= higher data index), same sign as finger-up.
    const cols = gridColsRef.current;
    const pitch = cellPitch();
    const fingerRows = Math.round((start.y - curY) / pitch);
    const scrollRows = Math.round((scrubLastY.current - start.scroll) / pitch);
    const startCol = start.index % cols;
    // scaleX(-1)-mirrored grid: visual LEFT = higher data column, so finger
    // moving RIGHT (curX up) maps to a LOWER data index — negate the X delta.
    const col = Math.max(0, Math.min(cols - 1, startCol - Math.round((curX - start.x) / pitch)));
    let cur = start.index + (fingerRows + scrollRows) * cols + (col - startCol);
    cur = Math.max(0, Math.min(items.length - 1, cur));
    if (cur === dragLastIdxRef.current) return; // same cell — skip the re-set
    dragLastIdxRef.current = cur;
    const next = new Set(dragBaseRef.current);
    const [a, b] = start.index <= cur ? [start.index, cur] : [cur, start.index];
    for (let i = a; i <= b; i++) {
      const it = items[i];
      if (it && !it.isSkeleton) next.add(it.id);
    }
    setSelectedGridItems(next);
  }, []);

  // rAF loop: nudge the scroll offset while the finger sits in an edge zone,
  // then re-run the range math against the new offset so the selection grows.
  const stepAutoScroll = useCallback(() => {
    autoScrollRaf.current = null;
    const v = autoScrollSpeedRef.current;
    if (!v || !dragTouchRef.current) return; // drag ended or finger left the edge
    const max = Math.max(1, (gridContentH.current || 1) - (gridLayoutH.current || 1));
    const next = Math.max(0, Math.min(max, scrubLastY.current + v));
    if (next !== scrubLastY.current) {
      scrubLastY.current = next;
      scrollYSv.value = next;
      try { gridRef.current?.scrollToOffset?.({ offset: next, animated: false }); } catch (e) { /* mid-layout */ }
      applyDragRange(lastDragRef.current.x, lastDragRef.current.y);
    }
    autoScrollRaf.current = requestAnimationFrame(stepAutoScroll);
    // scrollYSv/gridRef/scrubLastY are stable refs/shared-values declared
    // later in the component — read at runtime (not render), so not deps here.
  }, [applyDragRange]);

  // Arm/disarm + scale auto-scroll from the finger's distance into an edge
  // zone. Quadratic ramp → gentle near the boundary, fast at the very edge.
  // Top edge → grow toward OLDEST (offset up); bottom edge → toward NEWEST.
  const updateAutoScroll = useCallback((curY) => {
    const h = gridLayoutH.current || height;
    const relY = curY - gridWinTop.current;
    let speed = 0;
    if (relY < EDGE_ZONE) {
      const depth = Math.min(1, (EDGE_ZONE - relY) / EDGE_ZONE);
      speed = MAX_AUTOSCROLL * depth * depth;
    } else if (relY > h - EDGE_ZONE) {
      const depth = Math.min(1, (relY - (h - EDGE_ZONE)) / EDGE_ZONE);
      speed = -MAX_AUTOSCROLL * depth * depth;
    }
    autoScrollSpeedRef.current = speed;
    if (speed !== 0 && autoScrollRaf.current == null) {
      autoScrollRaf.current = requestAnimationFrame(stepAutoScroll);
    }
  }, [stepAutoScroll]);

  const endDrag = useCallback(() => {
    dragTouchRef.current = null;
    dragBaseRef.current = null;
    dragLastIdxRef.current = -1;
    autoScrollSpeedRef.current = 0;
    if (autoScrollRaf.current != null) { cancelAnimationFrame(autoScrollRaf.current); autoScrollRaf.current = null; }
  }, []);

  const gridDragResponder = useRef(
    PanResponder.create({
      // Every fresh touch clears any stale cell anchor BEFORE the cell's own
      // onPressIn re-sets it (capture phase runs parent-first), so a drag
      // that starts on the header/gaps can never select from an old anchor.
      onStartShouldSetPanResponderCapture: () => { dragTouchRef.current = null; return false; },
      // Claim horizontal-dominant drags that started on a cell; let
      // vertical-dominant movement through to the list (= scroll).
      onMoveShouldSetPanResponderCapture: (evt, gs) => {
        if (!isSelectModeRef.current || !dragTouchRef.current) return false;
        const adx = Math.abs(gs.dx), ady = Math.abs(gs.dy);
        if (adx < 12 && ady < 12) return false; // not yet decisive
        if (adx <= ady) { if (ady > 16) dragTouchRef.current = null; return false; }
        dragBaseRef.current = new Set(selectedGridItemsRef.current);
        dragLastIdxRef.current = -1;
        return true;
      },
      onPanResponderMove: (evt) => {
        const { pageX, pageY } = evt.nativeEvent;
        applyDragRange(pageX, pageY);
        updateAutoScroll(pageY);
      },
      onPanResponderTerminationRequest: () => false, // don't let the list steal mid-drag
      onPanResponderRelease: endDrag,
      onPanResponderTerminate: endDrag,
    })
  ).current;

  const toggleGridSelection = useCallback((id) => {
    setSelectedGridItems(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  // Cell-tap router: in Section Select the first tap drops an anchor, the
  // second selects every photo between anchor and tap (data order, inclusive)
  // then re-arms for the next run. Otherwise it's a plain toggle.
  const handleSelectPress = useCallback((id, index) => {
    if (!rangeSelectModeRef.current || typeof index !== 'number') { toggleGridSelection(id); return; }
    const anchor = rangeAnchorRef.current;
    if (anchor == null) {
      rangeAnchorRef.current = index;
      setRangeAnchorIdx(index);
      setSelectedGridItems(prev => { const n = new Set(prev); n.add(id); return n; });
      return;
    }
    const items = uploadItemsForDragRef.current;
    const [a, b] = anchor <= index ? [anchor, index] : [index, anchor];
    setSelectedGridItems(prev => {
      const n = new Set(prev);
      for (let i = a; i <= b; i++) { const it = items[i]; if (it && !it.isSkeleton) n.add(it.id); }
      return n;
    });
    rangeAnchorRef.current = null;
    setRangeAnchorIdx(null);
  }, [toggleGridSelection]);

  const toggleRangeSelect = useCallback(() => {
    rangeAnchorRef.current = null;
    setRangeAnchorIdx(null);
    setRangeSelectMode(prev => !prev);
  }, []);

  // (The selection bar's tag editor is the viewer's TagsSheet now — see
  // openBulkTags / changeBulkTags further down, next to commitTags.)

  
  // Progress/percentage/minimize/delete-offer UI all moved to the global
  // VaultUploadContext + VaultUploadPill. The gallery's remaining job on
  // completion: pull the fresh uploads into the grid the moment a batch
  // finishes (whether it finished while this screen was open or not).
  const lastFinishedAtRef = useRef(null);
  useEffect(() => {
    const finishedAt = vaultLifecycle.finishedAt || null;
    if (finishedAt && finishedAt !== lastFinishedAtRef.current) {
      lastFinishedAtRef.current = finishedAt;
      fetchUploads(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vaultLifecycle.finishedAt]);

  // The pre-upload album picker's inline tag input (the selection bar and the
  // viewer both use the TagsSheet instead).
  const [tagInputValue, setTagInputValue] = useState('');

  // === REFS ===
  // Grid ref for scroll-to-bottom (iOS Photos style)
  const gridRef = useRef(null);

  // ── Timeline scrubber + virtual library (uploads grid) ────────────────────
  // The grid is scaleY(-1)-inverted + newest-first: contentOffset.y = 0 is the
  // NEWEST item; increasing y is OLDER. The scrubber itself is worklet-driven
  // (TimelineScrubber.jsx) and reads these shared values; this component only
  // feeds them from the JS scroll handler — no React renders per frame.
  const gridContentH = useRef(0);   // total scrollable content height
  const gridLayoutH = useRef(0);    // viewport height
  const scrubLastY = useRef(0);     // latest scroll offset (rAF reads this)
  const scrollYSv = useSharedValue(0);
  const maxScrollSv = useSharedValue(1);

  // ── Albums A→Z scrubber ───────────────────────────────────────────────────
  // The SAME TimelineScrubber drives the albums grid (top-down, not inverted):
  // its parameters just switch from month/year buckets to alphabetical letter
  // groups when the Albums tab is active. These shared values are fed by the
  // albums FlatList's scroll the same way scrollYSv/maxScrollSv are fed by the
  // photos grid; the rail itself lives as one fixed overlay (see render) so it
  // stays put across the Photos↔Albums swipe.
  const albumsRef = useRef(null);
  const albumsContentH = useRef(0);
  const albumsLayoutH = useRef(0);
  const albumsScrollYSv = useSharedValue(0);
  const albumsMaxScrollSv = useSharedValue(1);

  // ── Back to top ─────────────────────────────────────────────────────────
  // The chrome only comes back at the top of the page, so from a long way down
  // the way home is a lot of flicking. A fast flick up is the user already
  // trying to get there; this is the shortcut, offered exactly then rather than
  // sitting on screen as permanent furniture. Same read as the photos grid's
  // "Latest" pill, and the same fade-on-idle so a button you decided against
  // doesn't wait to be dismissed.
  const [showBoardsTop, setShowBoardsTop] = useState(false);
  const boardsTopAnim = useRef(new Animated.Value(0)).current;
  const boardsFlingAnchor = useRef(newFlingAnchor());
  const boardsTopIdleTimer = useRef(null);
  useEffect(() => {
    Animated.timing(boardsTopAnim, {
      toValue: showBoardsTop ? 1 : 0,
      duration: showBoardsTop ? 180 : 140,
      useNativeDriver: true,
    }).start();
  }, [showBoardsTop, boardsTopAnim]);
  useEffect(() => () => { if (boardsTopIdleTimer.current) clearTimeout(boardsTopIdleTimer.current); }, []);

  // Press feedback, since a gesture handler has no activeOpacity of its own.
  const boardsTopPressAnim = useRef(new Animated.Value(1)).current;
  const pressBoardsTop = useCallback((down) => {
    Animated.timing(boardsTopPressAnim, {
      toValue: down ? 0.85 : 1,
      duration: 90,
      useNativeDriver: true,
    }).start();
  }, [boardsTopPressAnim]);

  const jumpBoardsToTop = useCallback(() => {
    if (boardsTopIdleTimer.current) { clearTimeout(boardsTopIdleTimer.current); boardsTopIdleTimer.current = null; }
    setShowBoardsTop(false);
    // The anchor holds the offset we are leaving; a smooth scroll home would
    // otherwise read as one long fast flick up and re-offer the button.
    boardsFlingAnchor.current = newFlingAnchor();
    // Animated.FlatList: modern RN puts the list node on ref.current directly;
    // older RN nests it behind getNode(). Resolve the real node, then scroll.
    try {
      const node = albumsRef.current;
      const inner = (node && typeof node.getNode === 'function') ? node.getNode() : node;
      if (inner && inner.scrollToOffset) inner.scrollToOffset({ offset: 0, animated: true });
    } catch (err) { /* mid-layout — the button is still there to tap again */ }
  }, []);

  // runOnJS(true): recognition still happens natively — which is what makes the
  // press land mid-fling — and only the callback hops to the JS thread, where a
  // busy frame delays it by a few milliseconds instead of dropping it.
  const boardsTopTap = useMemo(() => Gesture.Tap()
    .runOnJS(true)
    // Belt and braces with the view's pointerEvents: a hidden pill must not
    // swallow a tap meant for the board underneath it.
    .enabled(showBoardsTop)
    .maxDuration(600)
    .maxDistance(TAP_SLOP)
    .onBegin(() => pressBoardsTop(true))
    .onFinalize(() => pressBoardsTop(false))
    .onEnd(jumpBoardsToTop), [showBoardsTop, jumpBoardsToTop, pressBoardsTop]);

  // Memoized: a fresh node every render would re-attach the opacity each time.
  const boardsTopOpacity = useMemo(
    () => Animated.multiply(boardsTopAnim, boardsTopPressAnim),
    [boardsTopAnim, boardsTopPressAnim],
  );

  // Full month/year timeline from /media/buckets (sortBy=original), newest-first
  // with cumulative start indices — drives the scrubber's labels + year ticks
  // across the WHOLE library and sizes the virtual grid. { months:[{monthKey,
  // count, start, label, year}], total }.
  const [uploadTimeline, setUploadTimeline] = useState({ months: [], total: 0 });
  const uploadTotalRef = useRef(0);
  uploadTotalRef.current = uploadTimeline.total;

  // ── Sparse page loader ─────────────────────────────────────────────────
  // The virtual grid spans the WHOLE library (timeline.total items): indices
  // past the contiguous newest prefix render as skeletons until their page is
  // fetched by RANDOM ACCESS (offset paging) around wherever the viewport is.
  // This is what makes a scrub-jump to 2019 land instantly instead of pulling
  // hundreds of sequential pages. Pages are LRU-evicted far from the viewport.
  const SPARSE_PAGE = LIMIT;          // match the server page size
  const SPARSE_MAX_PAGES = 64;        // ≈ 3,800 items of metadata in memory, max
  const sparsePagesRef = useRef(new Map());     // pageIdx -> items[]
  const sparseInflightRef = useRef(new Set());  // pageIdx fetches in flight
  const prefixLenRef = useRef(0);               // contiguous newest-prefix length
  const virtualEnabledRef = useRef(false);
  const sparseRaf = useRef(null);
  const [sparseVersion, setSparseVersion] = useState(0); // bumps when pages land
  // Which pages changed since the slot array was last built, so the rebuild can
  // be a patch of those ranges instead of a pass over the whole library (see
  // utils/virtualSlots). `null` means "shape changed, rebuild everything".
  const sparseDirtyRef = useRef(new Set());
  const markSparseDirty = useCallback((pageIdx) => {
    if (sparseDirtyRef.current) sparseDirtyRef.current.add(pageIdx);
  }, []);
  const markSparseAllDirty = useCallback(() => { sparseDirtyRef.current = null; }, []);
  // The last built array, kept so the next commit can patch it.
  const slotsCacheRef = useRef(null); // { prefix, total, slots, prefixIds }
  // Bumped whenever the sparse cache is reset (sort/album/search change) —
  // in-flight page fetches compare against it and drop stale responses.
  const sparseEpochRef = useRef(0);
  // Same idea for the main gallery list: bumped by the sort/album cold-reload
  // effects so an in-flight fetchUploads from the OLD context can't merge into
  // (or clobber the offset of) the new list.
  const galleryEpochRef = useRef(0);
  // Thumbnail image-prefetch: warm expo-image's memory/disk cache for the
  // pages around the viewport as they land (and as a fling decelerates onto
  // them), so each cell paints from cache the instant it mounts instead of
  // kicking off its own server round-trip. Without this there are TWO serial
  // network hops after a scroll lands — page metadata, THEN each thumbnail —
  // and the second one only starts when the cell enters drawDistance, which is
  // the "thumbnails pop in late" lag. prefetchThumbsRef is late-bound because
  // the real fn needs getFullUrl (declared much further down this component).
  const sparseThumbsPrefetchedRef = useRef(new Set()); // pageIdx → thumbs warmed
  const prefetchThumbsRef = useRef(null);
  // Measured height of the floating vault header (insets + title row + any
  // extra strips). The timeline scrubber anchors BELOW it — measured, not
  // hardcoded, so search bars / context rows can't overlap the rail.
  const [vaultHeaderH, setVaultHeaderH] = useState(0);

  // ── Self-draining, viewport-prioritized page loader ─────────────────────
  // The old loader fetched inline and `break`-ed when the concurrency cap was
  // full — silently DROPPING regions. After a scrub-jump (which emits no
  // momentum events), nothing re-requested them, so the viewport sat on
  // skeletons "until you touch the screen". This design separates WANTING a
  // page from FETCHING it:
  //   • ensureSparseRegion registers interest (cheap, never drops),
  //   • pumpSparseQueue drains the wanted-set, ALWAYS nearest-to-viewport
  //     first, and re-pumps itself as each fetch settles — so once interest
  //     is registered the queue self-drains to completion, zero further
  //     scroll events required.
  const SPARSE_CONCURRENCY = 5;
  const SPARSE_WANTED_CAP = 24;            // a fast fling can't queue the whole library
  const sparseWantedRef = useRef(new Set()); // pageIdx wanted but not yet fetched
  const sparseCenterRef = useRef(0);         // page index the viewport centers on

  // Coalesce page-land commits into ONE state update per frame. With 5
  // concurrent fetches resolving within milliseconds of each other, the old
  // per-page setSparseVersion produced a burst of full virtual-array rebuilds
  // and tiles popping in at slightly staggered moments; batched, a region
  // resolves together as a single wave.
  const sparseCommitRafRef = useRef(null);
  // The photos of pages that have landed, by slot index, for the cells to
  // read directly (utils/liveValue, `createLiveMap`). A cell showing an empty
  // slot takes its photo from here, so a landing fills tiles without this
  // component rendering. Entries leave with their page (eviction, or a change
  // of album, filter or sort), and are simply ignored once the slot itself
  // holds the photo.
  const [landedSlots] = useState(() => createLiveMap());
  // …and not at all while the grid is MOVING (utils/gridPerf, `isMoving`):
  // the commit renders this whole screen. The photos themselves are not held:
  // they went to their cells through `landedSlots` the moment the page
  // landed. It looks again a moment later, so the gallery catches up as soon
  // as the grid is still, with no scroll event needed.
  const sparseHoldTimerRef = useRef(null);
  const commitSparsePages = useCallback(() => {
    if (sparseCommitRafRef.current != null) return;
    if (isMoving({ lastEventAt: gridLastScrollAtRef.current, now: Date.now() })) {
      if (sparseHoldTimerRef.current == null) {
        sparseHoldTimerRef.current = setTimeout(() => {
          sparseHoldTimerRef.current = null;
          commitSparsePages();
        }, STILL_AFTER_MS);
      }
      return;
    }
    sparseCommitRafRef.current = requestAnimationFrame(() => {
      sparseCommitRafRef.current = null;
      setSparseVersion((v) => v + 1);
    });
  }, []);
  useEffect(() => () => {
    if (sparseCommitRafRef.current != null) cancelAnimationFrame(sparseCommitRafRef.current);
    if (sparseHoldTimerRef.current != null) clearTimeout(sparseHoldTimerRef.current);
  }, []);

  const pumpSparseQueue = useCallback(() => {
    if (!virtualEnabledRef.current) { sparseWantedRef.current.clear(); return; }
    while (
      sparseInflightRef.current.size < SPARSE_CONCURRENCY &&
      sparseWantedRef.current.size > 0
    ) {
      // Pick the wanted page nearest the CURRENT viewport center — the user's
      // latest position always wins over stale fling debris.
      const center = sparseCenterRef.current;
      let best = null;
      let bestD = Infinity;
      for (const p of sparseWantedRef.current) {
        if (sparsePagesRef.current.has(p) || sparseInflightRef.current.has(p)) {
          sparseWantedRef.current.delete(p);
          continue;
        }
        const d = Math.abs(p - center);
        if (d < bestD) { bestD = d; best = p; }
      }
      if (best == null) return;
      sparseWantedRef.current.delete(best);
      sparseInflightRef.current.add(best);
      const startedAt = Date.now();
      // Epoch guard: a sort/album/search change mid-flight resets the sparse
      // cache — a stale response must NOT repopulate it (wrong photos under
      // the new headers + duplicate FlashList keys).
      const epoch = sparseEpochRef.current;
      // q dropped: this is the BROWSE path. buildGalleryUrl would otherwise
      // route a live query to FTS, and the sparse cache is page-indexed
      // against the browse ordering.
      api.get(buildGalleryUrl({ ...filtersRef.current, q: '' }, {
        limit: SPARSE_PAGE, offset: best * SPARSE_PAGE, album: selectedAlbumRef.current, kind,
      }))
        .then((res) => {
          if (epoch === sparseEpochRef.current && res && res.success && Array.isArray(res.items)) {
            sparsePagesRef.current.set(best, res.items);
            markSparseDirty(best);
            landedSlots.setMany(landedEntries({
              pageIndex: best,
              items: res.items,
              pageSize: SPARSE_PAGE,
              prefixLen: prefixLenRef.current,
              prefixIds: slotsCacheRef.current ? slotsCacheRef.current.prefixIds : null,
              total: uploadTotalRef.current,
            }));
            if (sparsePagesRef.current.size > SPARSE_MAX_PAGES) {
              const keys = Array.from(sparsePagesRef.current.keys())
                .sort((a, b) => Math.abs(b - sparseCenterRef.current) - Math.abs(a - sparseCenterRef.current));
              const drop = keys.slice(0, sparsePagesRef.current.size - SPARSE_MAX_PAGES);
              // Evicting a page's metadata also forgets it was warmed, so a
              // later return to that region re-prefetches its thumbnails.
              // An eviction changes slots too — back to skeletons — so it is
              // just as dirty as a landing.
              for (const k of drop) {
                sparsePagesRef.current.delete(k);
                sparseThumbsPrefetchedRef.current.delete(k);
                markSparseDirty(k);
                landedSlots.deleteMany(pageIndices(k, SPARSE_PAGE));
              }
            }
            commitSparsePages();
            // Warm this just-landed region's thumbnails (if it's near the
            // viewport) so the cells paint instantly instead of each firing a
            // fresh request when it scrolls in.
            prefetchThumbsRef.current && prefetchThumbsRef.current();
          }
          const ms = Date.now() - startedAt;
          if (epoch === sparseEpochRef.current) recordPerf('grid:page', ms);
          if (ms > 400) console.log(`[vault] slow page fetch: page ${best} took ${ms}ms`);
        })
        .catch(() => {
          // Transient failure: re-register interest so the self-pump (or the
          // next settle trigger) retries — a failed page can no longer strand
          // skeletons forever. (Unless the sort/album context changed — then
          // this page number belongs to a dead result set.)
          if (epoch === sparseEpochRef.current) sparseWantedRef.current.add(best);
        })
        .finally(() => {
          sparseInflightRef.current.delete(best);
          pumpSparseQueue(); // ← self-draining: each settled fetch pulls the next
        });
    }
  }, [api, commitSparsePages, markSparseDirty, landedSlots]);

  const ensureSparseRegion = useCallback((firstIdx, lastIdx, centerIdx) => {
    if (!virtualEnabledRef.current) return;
    const total = uploadTotalRef.current;
    if (!total) return;
    const lastPageIdx = Math.max(0, Math.ceil(total / SPARSE_PAGE) - 1);
    const firstPage = Math.min(lastPageIdx, Math.max(0, Math.floor(Math.max(0, firstIdx) / SPARSE_PAGE)));
    const lastPage = Math.min(lastPageIdx, Math.max(firstPage, Math.floor(Math.max(0, lastIdx) / SPARSE_PAGE)));
    sparseCenterRef.current = Math.floor(Math.max(0, (centerIdx ?? firstIdx)) / SPARSE_PAGE);
    for (let p = firstPage; p <= lastPage; p++) {
      if ((p + 1) * SPARSE_PAGE <= prefixLenRef.current) continue;        // prefix covers it
      if (sparsePagesRef.current.has(p) || sparseInflightRef.current.has(p)) continue;
      sparseWantedRef.current.add(p);                                     // never dropped, only queued
    }
    // Bound the queue: keep only the pages nearest the current center.
    if (sparseWantedRef.current.size > SPARSE_WANTED_CAP) {
      const keep = Array.from(sparseWantedRef.current)
        .sort((a, b) => Math.abs(a - sparseCenterRef.current) - Math.abs(b - sparseCenterRef.current))
        .slice(0, SPARSE_WANTED_CAP);
      sparseWantedRef.current = new Set(keep);
    }
    pumpSparseQueue();
  }, [pumpSparseQueue]);

  // === UPLOAD MODAL DRAG PHYSICS ===
  const uploadModalY = useRef(new Animated.Value(0)).current;

  // === UPLOAD MODAL KEYBOARD LIFT ===
  // Same technique as the Turtle chat composer: ONE useAnimatedKeyboard shared
  // value drives a translateY on the UI thread, so the card tracks the keyboard
  // frame-for-frame — including the interactive swipe-down dismiss, which the
  // old KeyboardAvoidingView couldn't follow. KAV animates a LAYOUT prop
  // (padding/height) from the JS thread on its own timeline, which is why the
  // card used to jump and settle a beat behind the keyboard.
  //
  // It rides on a WRAPPER around the card, not the card itself: the card's
  // transform belongs to the RN Animated drag/dismiss, and an RN Animated value
  // and a Reanimated style can't share one node.
  const uploadKeyboard = useKeyboardFrame();
  // Measured card height, so the lift can be exact instead of a guess. Shared
  // value (not state) — it's read inside the worklet every frame.
  const uploadCardH = useSharedValue(0);
  const uploadKeyboardLift = useAnimatedStyle(() => {
    'worklet';
    const kb = uploadKeyboard.height.value;
    const cardH = uploadCardH.value;
    if (kb <= 0 || cardH <= 0) return { transform: [{ translateY: 0 }] };
    // The card is CENTERED in the overlay, so it isn't lifted by the full
    // keyboard height the way the bottom-pinned composer is — it re-centres in
    // the space that's left above the keyboard. Clamped so a tall card on a
    // small screen slides under the status bar rather than off the top.
    const restingTop = (height - cardH) / 2;
    const targetTop = Math.max(insets.top + 8, (height - kb - cardH) / 2);
    return { transform: [{ translateY: -Math.max(0, restingTop - targetTop) }] };
  });

  // Reset modal position when it opens - CRITICAL: stop any running animation first
  useEffect(() => {
    if (uploadModalVisible) {
      uploadModalY.stopAnimation();
      uploadModalY.setValue(0);
      // Also reset any animated value flattening issues
      uploadModalY.flattenOffset();
    }
  }, [uploadModalVisible, uploadModalY]);

  const dismissUploadModal = useCallback(() => {
    Keyboard.dismiss();
    setUploadModalVisible(false);
    uploadFolderIdRef.current = null;
    setPendingAssets([]);
  }, []);

  const uploadPanResponder = useRef(
    PanResponder.create({
      // Only capture the drag if it's a distinct vertical swipe down (protects horizontal chip scrolling)
      onMoveShouldSetPanResponder: (_, gestureState) => {
        return gestureState.dy > 10 && Math.abs(gestureState.dy) > Math.abs(gestureState.dx);
      },
      onPanResponderMove: (_, gestureState) => {
        if (gestureState.dy > 0) { // Only allow dragging downwards
          uploadModalY.setValue(gestureState.dy);
        }
      },
      onPanResponderRelease: (_, gestureState) => {
        if (gestureState.dy > 120 || gestureState.vy > 1.5) {
          // User dragged far enough or fast enough -> dismiss
          dismissUploadModal();
        } else {
          // Snap back to center
          Animated.spring(uploadModalY, {
            toValue: 0,
            useNativeDriver: true,
            friction: 8,
            tension: 40,
          }).start();
        }
      },
    })
  ).current;

  // === DERIVED DATA ===
  // Get current items based on active tab
  // Only the Photos (uploads) grid is data-backed now; the Albums tab renders
  // album folders, not a media grid.
  const currentItems = uploadItems;
  const currentHasMore = hasMoreUploads;
  
  // Filter state
  const [selectedAlbum, setSelectedAlbum] = useState('All');
  // Read by the debounced FTS effect, which is declared above this and would
  // otherwise close over a stale board name.
  const selectedAlbumRef = useRef(selectedAlbum);
  selectedAlbumRef.current = selectedAlbum;
  const boardKey = `${selectedAlbum}|${filterSignature}`;
  const boardKeyRef = useRef(boardKey);
  boardKeyRef.current = boardKey;
  const shownTotal = totalFor(uploadsTotal, boardKey);
  // The All Photos card keeps the library's number while a board is open.
  const libraryTotalRef = useRef(null);
  if (selectedAlbum === 'All' && shownTotal != null) libraryTotalRef.current = shownTotal;
  const libraryTotal = libraryTotalRef.current;

  // Does the open board have a live public link? Drives the header's "on the
  // web" cue. Declared here, after selectedAlbum — liveAlbums is filled far
  // above, but reading selectedAlbum before this line is a TDZ crash.
  const selectedAlbumIsLive = selectedAlbum !== 'All'
    && liveAlbums.has(String(selectedAlbum || '').toLowerCase());

  // The tag NAMES carried by the loaded photos, for boards the server's album
  // list has not caught up with yet. The array keeps its identity while the
  // set of names is the same, which is nearly always: a page landing or a tag
  // tapped used to hand everything below (the album index, the sorted list,
  // every board model) a fresh object and rebuild a few hundred boards to
  // arrive at the same ones.
  const localTagsRef = useRef([]);
  const localTags = useMemo(() => {
    const names = loadedTagNames(currentItems, tagsOf, localTagsRef.current);
    localTagsRef.current = names;
    return names;
  }, [currentItems]);

  // Intercept global albums to forcefully pin "Favourites" to the beginning of the list
  // Also filter by search query for albums tab
  // Intercept global albums and merge with locally discovered tags for instant UI updates
  // PRECOMPUTED ALBUM INDEX (built ONCE per album-set change, NOT per keystroke):
  // each album name paired with a normalized key (lowercased, separators
  // stripped). The realtime search then only scans these precomputed keys —
  // O(n) substring tests over a few hundred short strings = instant, "Everything"
  // -app responsiveness, with no per-keystroke re-normalization.
  const albumIndex = useMemo(() => {
    const names = Array.from(new Set([...globalAlbums, ...localTags]))
      .filter(name => !HIDDEN_ALBUMS.has(String(name).toLowerCase()));
    return names.map(name => ({ name, norm: name.toLowerCase().replace(/[-_\s]/g, '') }));
  }, [globalAlbums, localTags]);

  const pinnedAlbums = useMemo(() => {
    const q = (activeTab === 'albums' ? albumSearchQuery : '').toLowerCase().replace(/[-_\s]/g, '');

    let result;
    if (q) {
      // Filter to matches, ranked Everything-style: exact → prefix → earliest
      // substring → alphabetical. Only one indexOf per album (precomputed norm).
      result = albumIndex
        .map(({ name, norm }) => {
          const at = norm.indexOf(q);
          if (at < 0) return null;
          const rank = norm === q ? 0 : at === 0 ? 1 : 2;
          return { name, rank, at };
        })
        .filter(Boolean)
        .sort((a, b) => a.rank - b.rank || a.at - b.at || a.name.localeCompare(b.name))
        .map(s => s.name);
    } else {
      result = albumIndex.map(a => a.name).sort((a, b) => a.localeCompare(b));
    }

    // Pin 'Favourites' to the front whenever it's in the (filtered) result.
    const favIndex = result.indexOf('Favourites');
    if (favIndex > 0) {
      result = ['Favourites', ...result.slice(0, favIndex), ...result.slice(favIndex + 1)];
    }
    return result;
  }, [albumIndex, albumSearchQuery, pagerTab]);

  /**
   * WHICH BOARDS ARE MUSIC.
   *
   * Free: MusicPlayerContext fetches the audio library on sign-in (not on
   * opening the music tab), every row carries its own tags, and this is one
   * pass over a list already in memory. `recordings` is in the union because
   * a recording is an audio row like any other — utils/musicBoards drops the
   * `Voice recordings` tag itself, which is the one audio tag that is not a
   * playlist.
   */
  const musicCounts = useMemo(
    () => musicBoardCounts(musicTracks, musicRecordings),
    [musicTracks, musicRecordings],
  );

  const lastBoardModels = useRef([]);
  const boardModels = useMemo(() => (lastBoardModels.current = keepSameBoards(lastBoardModels.current, buildPhotoVaultBoards({
    names: albumIndex.map((album) => album.name),
    coversByName: albumCovers,
    countsByName: albumCounts,
    latestDatesByName: albumLatestDates,
    query: pagerTab === 'albums' ? albumSearchQuery : '',
    sortMode: boardSortMode,
    musicCounts,
    // Boards published to the web wear a LIVE badge in the grid, so you can
    // see what is public without opening a single board menu.
    liveAlbumNames: liveAlbums,
    // …and the faces of the people inside the pond who have it. A public link
    // and a member grant are different things and the card shows both.
    sharedByName: albumAccess,
  }))), [
    albumIndex,
    albumCovers,
    albumCounts,
    albumLatestDates,
    albumSearchQuery,
    boardSortMode,
    pagerTab,
    liveAlbums,
    albumAccess,
    musicCounts,
  ]);

  // "All Photos" — the whole library presented as a board, pinned above the
  // user's own on the Boards page. Its covers are the newest loaded thumbnails
  // (no extra request; the timeline has already fetched them) and its count is
  // the server's true total, not the number currently in memory.
  const allPhotosBoard = useMemo(() => {
    const covers = [];
    // The hero pane is ~65% of a full-width card — roughly 720px of real
    // pixels @3x — so the grid-sized thumbnail that fills the two small panes
    // is visibly soft blown up that large. The hero (and ONLY the hero) also
    // gets the second-tier `thumbnailLgUrl`, which the card layers OVER the
    // small one as a lazy upgrade: the cheap thumb is already cached from the
    // timeline, so it paints instantly and the big file swaps in when it
    // arrives. One extra request per boards page, not four.
    let heroHiRes = null;
    for (const item of uploadItems) {
      if (!item || item.isSkeleton) continue;
      const path = item.thumbnailUrl || item.url;
      if (!path) continue;
      if (!covers.length) heroHiRes = item.thumbnailLgUrl || item.compressedUrl || null;
      covers.push(path);
      if (covers.length === 3) break;
    }
    return {
      name: 'All Photos',
      covers,
      heroHiRes,
      count: libraryTotal ?? 0,
      metadata: formatBoardMetadata(libraryTotal ?? 0, 0),
      // A blank line, not no line: the caption keeps its height, so the doors
      // under the card do not shift when the real count lands.
      ...(libraryTotal != null ? null : { itemLabel: ' ' }),
    };
  }, [uploadItems, libraryTotal]);



  // The server natively filters the payload, so the "filtered" list IS the
  // current list — these were two pass-through useMemos wrapping an identity.
  const filteredItems = currentItems || [];
  const displayItems = filteredItems;

  // Solo override: a far-jumped photo that somehow isn't in the pager's
  // source array gets opened on its own so the tap still works. With
  // `viewerSourceItems` (defined below) now matching the grid's rendered set,
  // this should essentially never trigger for a normal tap — it's a safety net.
  const [viewerSoloItem, setViewerSoloItem] = useState(null);
  // Files tab: when set, the viewer walks THIS list instead of the grid's
  // (a folder's media, opened from FilesVault) — takes precedence below.
  const [viewerListOverride, setViewerListOverride] = useState(null);
  // Where the viewer pops from (the tapped cell's point, window coords) and
  // which index of the viewer list it opens on. Written together with
  // selectedMedia in openViewer; PhotoViewer reads them when `visible` flips.
  const [viewerOrigin, setViewerOrigin] = useState(null);
  const [viewerInitialIndex, setViewerInitialIndex] = useState(0);
  // NOTE: `viewerItems` (the array the full-screen pager walks) is defined
  // below, AFTER `uploadDisplayItems`, because it derives from it. Defining it
  // here would hit the temporal-dead-zone for that const.

  // Independent lists for simultaneous rendering.
  //
  // VIRTUAL LIBRARY: on the unfiltered "All" view, the grid's data spans the
  // ENTIRE library (timeline.total): the contiguous newest prefix (uploadItems)
  // renders real thumbnails, sparse-loaded pages fill in wherever the user
  // scrolls/jumps, and everything else is a skeleton cell. The grid virtualizes
  // the length, so a 47k-item array is just cheap metadata — and a scrub-jump to
  // any year lands instantly on skeletons that resolve as their page arrives.
  const uploadDisplayItems = useMemo(() => {
    if (loading && uploadItems.length === 0) {
      return Array.from({ length: 21 }, (_, i) => slotAt(i));
    }

    // Filter by search query. Once the server FTS round-trip for THIS query
    // lands it becomes the display set (whole-library coverage: filename, tags,
    // AI labels, OCR, summaries); until then — and on failure — the instant
    // client-side tag filter over loaded items stands in.
    let filtered = uploadItems || [];
    const trimmedQuery = uploadsSearchQuery.trim();
    if (trimmedQuery) {
      if (serverSearch && serverSearch.query === trimmedQuery) {
        filtered = serverSearch.items;
      } else {
        const query = trimmedQuery.toLowerCase().replace(/[-_\s]/g, '');
        filtered = filtered.filter(item =>
          tagsOf(item).some(tag =>
            tag.toLowerCase().replace(/[-_\s]/g, '').includes(query)
          )
        );
      }
    }

    prefixLenRef.current = filtered.length;
    // Virtual mode maps month buckets onto page offsets assuming the server's
    // default DESCENDING order, and it is a whole-library device — any active
    // filter or an ascending sort breaks that mapping. Fall back to plain
    // pagination rather than rewrite the bucket math.
    const virtual = selectedAlbum === 'All'
      && !uploadsSearchQuery.trim()
      && filters.direction === 'desc'
      && filters.mediaType === 'all'
      && filters.tag.length === 0
      && !filters.sceneType
      && filters.from == null
      && filters.to == null
      && uploadTimeline.total > filtered.length;
    virtualEnabledRef.current = virtual;
    // Leaving virtual mode drops the cache: coming back, the prefix may well
    // be the same array identity while the pages behind it have moved on, and
    // a patch against that stale base would show the wrong photos.
    if (!virtual) { slotsCacheRef.current = null; return filtered; }

    const total = uploadTimeline.total;
    const cache = slotsCacheRef.current;
    const dirty = sparseDirtyRef.current;
    // PATCH, don't rebuild. A landed page changes only its own slots, so when
    // the SHAPE is unchanged (same prefix rows, same library length) the new
    // array is the old one copied with those ranges rewritten. Rebuilding all
    // ~28k entries per landing wave is the JS-thread cost that used to land
    // mid-fling; see utils/virtualSlots. `dirty === null` means something
    // other than a page moved and the whole thing has to be redone.
    if (cache && dirty && cache.prefix === filtered && cache.total === total && dirty.size) {
      const cost = patchCost({ pageIndices: dirty, prefixLen: filtered.length, total, pageSize: SPARSE_PAGE });
      if (cost > 0 && cost < total) {
        const slots = patchSlots({
          base: cache.slots,
          prefixIds: cache.prefixIds,
          pageIndices: dirty,
          prefixLen: filtered.length,
          total,
          pageSize: SPARSE_PAGE,
          pages: sparsePagesRef.current,
          slotAt,
        });
        sparseDirtyRef.current = new Set();
        slotsCacheRef.current = { ...cache, slots };
        return slots;
      }
    }

    // Guard against an id appearing in both the prefix and a sparse page
    // (counts can shift between the buckets fetch and a page fetch) — a
    // duplicate key would crash FlashList's keyExtractor contract.
    const { slots, prefixIds } = buildSlots({
      prefix: filtered, total, pageSize: SPARSE_PAGE, pages: sparsePagesRef.current, slotAt,
    });
    sparseDirtyRef.current = new Set();
    slotsCacheRef.current = { prefix: filtered, total, slots, prefixIds };
    return slots;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [uploadItems, loading, uploadsSearchQuery, serverSearch, selectedAlbum, uploadTimeline.total, sparseVersion]);
  // Keep the drag-select range math reading the SAME array the grid renders.
  uploadItemsForDragRef.current = uploadDisplayItems;

  // How many ROWS of tiles that is. The grid's scroller (PhotoGrid/WindowedGrid)
  // is told only this and the height of a row; a row finds its photos in
  // `uploadDisplayItems` by arithmetic (utils/gridRows).
  const gridRowCount = rowCount(uploadDisplayItems.length, gridCols);

  // ── Data-driven scrubber extent (Instagram-style index bar) ─────────────
  // The rail/thumb/jump math used to depend ONLY on measured layout
  // (onContentSizeChange/onLayout), so until the first real layout pass the
  // scrubber ran against maxScroll=1 — a stubby, wrong-length index bar on a
  // fresh mount. But every grid cell is a fixed square (pitch = width/cols),
  // so the content height is fully KNOWN from the data: seed the extent
  // analytically the moment the rendered count or column count changes. The
  // measured values still overwrite when layout lands (they add the list
  // header's height, which the estimate omits) — the seed just guarantees the
  // index bar is full-length and jumpable instantly, layout or not.
  const scrubExtentKeyRef = useRef('');
  useEffect(() => {
    const len = uploadDisplayItems.length;
    if (!len) return;
    const key = `${len}:${gridCols}`;
    // Re-seed only when the grid's shape actually changed — never fight a
    // real measurement while the shape is stable.
    if (scrubExtentKeyRef.current === key && gridContentH.current > 0) return;
    scrubExtentKeyRef.current = key;
    const pitch = width / gridCols;
    // Paddings must mirror the grid's contentContainerStyle exactly, tab-bar
    // reservation included, or the analytic extent drifts from the real one.
    const expected = Math.ceil(len / gridCols) * pitch
      + (insets.top + 90)
      + Math.max(insets.bottom + 16, tabBarH + 16);
    gridContentH.current = expected;
    maxScrollSv.value = Math.max(1, expected - (gridLayoutH.current || height));
  }, [uploadDisplayItems, gridCols, insets.top, insets.bottom, tabBarH, maxScrollSv]);

  // The array the full-screen pager walks. It MUST be the same set the grid
  // renders, or a tapped photo won't be found in it and the pager collapses to
  // a single, un-swipeable item (the regression that broke left/right swipe).
  // For uploads that's the REAL (non-skeleton) items of the virtual library —
  // the loaded prefix plus any sparse pages already fetched; skeletons are
  // dropped so you never swipe onto a blank placeholder. Other tabs use the
  // plain filtered list.
  //
  // Built when somebody LOOKS, not when the grid changes. It walks the whole
  // library (~38k slots) three times over, and it used to do that for every
  // page that landed mid-fling with no viewer open to read the answer.
  const viewerSourceCacheRef = useRef({ items: [] });
  const viewerSourceFor = useCallback((tab, gridItems, plainItems) => {
    const cached = viewerSourceCacheRef.current;
    if (cached.tab === tab && cached.gridItems === gridItems && cached.plainItems === plainItems) return cached.items;
    const base = tab === 'uploads'
      ? (gridItems || []).filter((it) => it && !it.isSkeleton)
      : (plainItems || []);
    // ── PAGER SWIPE DIRECTION — DEVICE-CONFIRMED; do NOT "fix" back
    //    (see memory note photo-viewer-swipe-direction) ───────────────────
    // RULE: swipe-RIGHT → LATEST, swipe-LEFT → OLDEST (English reading order,
    // matching the grid: oldest top-left → newest bottom-right).
    //
    // The REVERSED array is what produces this on device. The user verified it
    // with a fresh viewer open: without the `.reverse()` the swipe is inverted
    // (swipe-right → oldest), WITH it the swipe is correct (swipe-right →
    // latest). This is the settled answer — it has been tested both ways on the
    // actual phone. Do NOT remove `.reverse()`, and do NOT re-derive it from the
    // index math (that reasoning has been wrong here repeatedly; the device wins).
    //
    // openViewer / initialScrollIndex / momentum / parallax all index into THIS
    // reversed array, so the tapped photo still opens correctly; only traversal
    // flips. VIEWER-ONLY — the grid array (uploadDisplayItems) is never reversed.
    const items = base.slice().reverse();
    viewerSourceCacheRef.current = { tab, gridItems, plainItems, items };
    return items;
  }, []);
  // Closed: whatever was last looked at, untouched, so nothing below moves.
  const viewerSourceItems = selectedMedia !== null
    ? viewerSourceFor(activeTab, uploadDisplayItems, displayItems)
    : viewerSourceCacheRef.current.items;
  // For openViewer, which runs while the viewer is still closed: the same
  // inputs, so the same array the next render hands the pager. Behind a ref so
  // openViewer/renderItem stay stable and the grid doesn't re-render every
  // cell as sparse pages land mid-scroll.
  const readViewerSourceRef = useRef(null);
  readViewerSourceRef.current = () => viewerSourceFor(activeTab, uploadDisplayItems, displayItems);
  const viewerItems = useMemo(
    () => (viewerListOverride ? viewerListOverride : viewerSoloItem ? [viewerSoloItem] : viewerSourceItems),
    [viewerSourceItems, viewerSoloItem, viewerListOverride],
  );

  // ── Timeline scrubber wiring ─────────────────────────────────────────────
  // The scrubber itself (rail, thumb, bubble, haptics) is the worklet-driven
  // TimelineScrubber component; this side only prepares its data + handles the
  // two JS-thread jobs: jumping the list and sparse-loading what's visible.

  // Show on the main uploads view once there's a real timeline to navigate.
  const scrubEnabled = activeTab === 'uploads'
    && selectedAlbum === 'All'
    && !isSelectMode
    && (uploadTimeline.total >= 30 || uploadDisplayItems.length >= 30);

  // Album / search / sort-basis context change → the sparse cache describes
  // a different result set (or a different ORDER BY); drop it AND orphan any
  // in-flight page fetches (epoch bump) so they can't repopulate it.
  const sparseResetFirstRun = useRef(true);
  useEffect(() => {
    // Nothing is cached at mount; bumping the version here only bought an
    // extra full render before the first paint.
    if (sparseResetFirstRun.current) { sparseResetFirstRun.current = false; return; }
    sparseEpochRef.current += 1;
    sparsePagesRef.current.clear();
    landedSlots.clear();
    sparseInflightRef.current.clear();
    sparseThumbsPrefetchedRef.current.clear();
    // Every slot changed at once, so the next build cannot be a patch of the
    // old array — that would hand the grid the photos of a dead result set.
    markSparseAllDirty();
    setSparseVersion((v) => v + 1);
  }, [selectedAlbum, uploadsSearchQuery, sortMode, markSparseAllDirty]);

  // Scrubber data: cumulative month starts + labels + per-month counts + year
  // marks, from the full-library buckets — falling back to the loaded items
  // until the buckets arrive. `frac` on a year mark is the VISUAL fraction
  // (0 = rail top = oldest … 1 = bottom = newest).
  // SPLIT MEMOS — performance-critical. The display array rebuilds on EVERY
  // sparse page-land; if scrubberData depended on it while the timeline
  // exists, the scrubber would get a NEW data object (→ re-render + worklet
  // reaction re-init) for every page that arrives mid-scrub. Timeline data
  // depends ONLY on the buckets, so its reference stays stable through an
  // entire scrubbing session; the loaded-items fallback (pre-buckets only)
  // short-circuits to null the moment the timeline exists.
  const timelineScrubData = useMemo(() => {
    const { months, total } = uploadTimeline;
    if (!(months && months.length > 0 && total > 1)) return null;
    const starts = months.map((m) => m.start);
    const labels = months.map((m) => m.label);
    const countLabels = months.map((m) => `${(m.count || 0).toLocaleString()} item${m.count === 1 ? '' : 's'}`);
    const yearMarks = [];
    const seen = new Set();
    for (const m of months) {
      if (!m.year || seen.has(m.year)) continue;
      seen.add(m.year);
      yearMarks.push({ year: m.year, frac: 1 - m.start / (total - 1) });
    }
    return { starts, labels, countLabels, total, yearMarks };
  }, [uploadTimeline]);

  // Sort-basis-aware date: under 'upload' sort the grid orders by uploadDate,
  // so the fallback scrubber must key its months on the SAME date or its
  // labels/marks drift from the actual scroll order.
  const dateOfSorted = useCallback((item) => {
    const raw = item && (sortMode === 'upload' ? item.uploadDate : (item.originalDate || item.uploadDate));
    if (!raw) return null;
    const d = new Date(raw);
    return isNaN(d.getTime()) ? null : d;
  }, [sortMode]);

  const fallbackScrubData = useMemo(() => {
    if (timelineScrubData) return null; // buckets arrived — skip the 25k-item walk entirely
    const items = (uploadDisplayItems || []).filter((it) => it && !it.isSkeleton);
    const n = items.length;
    if (n < 2) return { starts: [], labels: [], countLabels: [], total: 0, yearMarks: [] };
    const starts = []; const labels = []; const countLabels = [];
    const yearMarks = []; const seenY = new Set();
    let lastKey = '';
    for (let i = 0; i < n; i++) {
      const d = dateOfSorted(items[i]);
      if (!d) continue;
      const key = `${d.getFullYear()}-${d.getMonth()}`;
      if (key !== lastKey) {
        lastKey = key;
        starts.push(i);
        labels.push(d.toLocaleDateString('en-US', { month: 'long', year: 'numeric' }));
        countLabels.push('');
      }
      const y = String(d.getFullYear());
      if (!seenY.has(y)) { seenY.add(y); yearMarks.push({ year: y, frac: 1 - i / (n - 1) }); }
    }
    return { starts, labels, countLabels, total: n, yearMarks };
  }, [timelineScrubData, uploadDisplayItems, dateOfSorted]);

  const scrubberData = timelineScrubData || fallbackScrubData;

  // Native scroll → feed the scrubber's shared values + sparse-load the
  // viewport's region (rAF-throttled). No setState here — the scrubber
  // animates on the UI thread.
  // Register interest for whatever is in (and around) the viewport RIGHT NOW.
  // Called from scroll frames (rAF-throttled), from the settle triggers below,
  // and after scrub jumps — the "load once the scroll stops moving" behavior.
  const ensureVisibleRegionNow = useCallback(() => {
    if (!virtualEnabledRef.current) return;
    const cols = gridColsRef.current;
    const pitch = cellPitch();
    const rowFirst = Math.floor(scrubLastY.current / pitch);
    const rowsVisible = Math.ceil((gridLayoutH.current || height) / pitch);
    // One viewport behind + two ahead in index space — generous prefetch so
    // flung scrolling lands on already-loading pages.
    const first = Math.max(0, (rowFirst - rowsVisible) * cols);
    const last = (rowFirst + rowsVisible * 2) * cols;
    ensureSparseRegion(first, last, rowFirst * cols);
    // Warm thumbnails for whatever loaded pages now sit around the viewport.
    // Runs on every (rAF-throttled) scroll frame incl. momentum, so as a fling
    // decelerates onto already-loaded pages their images request immediately —
    // dedup'd so each page is only ever prefetched once.
    prefetchThumbsRef.current && prefetchThumbsRef.current();
  }, [ensureSparseRegion]);

  // ── Grid video preview (Instagram-style) ────────────────────────────
  // A single muted, looping preview plays at a time: the centermost video in
  // the visible region. It's driven LIVE by viewability so it keeps playing
  // untouched while it stays on screen — only when it scrolls OUT of the
  // visible region (or none was playing yet) do we hand the one live decoder
  // to the next centermost video. We deliberately do NOT pause/reset on scroll:
  // remounting the preview reloads it from frame 0, which was the "video
  // restarts on every scroll" bug.
  // A LIVE VALUE, not state of this component (utils/liveValue). As state,
  // each change rendered the whole gallery and handed every visible cell a
  // new extraData, to tell two cells that one stopped and one started. Each
  // cell now asks "is it me?" and only those two render.
  const [activeVideo] = useState(() => createLiveValue(null));
  // The centermost viewable video on the last viewability pass — a backstop the
  // settle handler can seed from if nothing is playing yet.
  const viewableVideoRef = useRef(null);
  // WHICH rows count as on screen (65% of the row inside it) and for how long
  // (120ms) is the scroller's to say: see `onViewableRows` on the grid below.
  // The minimum time is so that a FLING does not pay for this: nothing
  // downstream wants an answer about a row that was on screen for 30ms (the
  // handler's whole job is picking the one video to play, and it already
  // refuses to mount a decoder mid-scroll). 120ms is under a deliberate pause
  // and over anything a fling produces.
  const handleViewableRows = useRef((firstRow, lastRow) => {
    probeAdd('viewability');
    probeMark('view');
    // The scroller reports ROWS; the question is about photos, so the rows
    // are read back as the photo indices standing in them (utils/gridRows).
    const photos = uploadItemsForDragRef.current || [];
    const indices = photoIndicesOfRows(firstRow, lastRow, gridColsRef.current, photos.length);
    // Median index of the viewable window ≈ screen centre (works regardless of
    // the scaleY(-1) flip — it's about WHICH items are on screen, not pixels).
    const midIdx = indices.length ? indices[Math.floor(indices.length / 2)] : null;
    const active = activeVideo.get();
    let best = null, bestDist = Infinity, activeStillVisible = false;
    for (let i = 0; i < indices.length; i += 1) {
      const it = photos[indices[i]];
      if (!it || it.isSkeleton || it.type !== 'video') continue;
      if (it.id === active) activeStillVisible = true;
      const d = midIdx == null ? 0 : Math.abs(indices[i] - midIdx);
      if (d < bestDist) { bestDist = d; best = it.id; }
    }
    viewableVideoRef.current = best;
    if (!GRID_VIDEO_PREVIEW) return;
    // Keep the current preview playing as long as it's STILL on screen — a
    // scroll that leaves it visible must not remount it (remount = reload from
    // 0). Only once the active video has scrolled out of the visible region (or
    // none is active) do we commit the centermost visible video as the new one.
    // Guarded so an identical commit never triggers a re-render.
    if (active && activeStillVisible) return;
    // WHILE THE GRID IS MOVING, only RELEASE — never start.
    //
    // Starting a preview mounts an expo-video player: a native decoder plus a
    // React subtree, on the JS thread, on a frame the fling needs. Flinging
    // through a video-heavy stretch used to do that once per video that became
    // centremost, mounting and tearing down decoders the whole way down. The
    // candidate is already tracked above (viewableVideoRef), and
    // handleGridScrollSettled commits it the moment motion stops — which is
    // what the preview was always documented to do.
    if (gridMovingRef.current) {
      if (active) activeVideo.set(null);   // the active one left the screen
      return;
    }
    if (active !== best) activeVideo.set(best);
  }).current;

  // Leaving the uploads grid (album swipe / tab change) must release the
  // decoder so it never plays off-screen.
  useEffect(() => {
    if (activeTab !== 'uploads' && activeVideo.get() !== null) activeVideo.set(null);
  }, [activeTab]);

  const handleGridScroll = useCallback((e) => {
    const ne = e && e.nativeEvent;
    if (!ne) return;
    gridMeterRef.current.touch();
    gridMovingRef.current = true;
    // No pause-on-scroll: viewability keeps the centermost video playing while
    // it stays on screen and only hands off when it scrolls out (see
    // handleViewableRows), so scrolling past a visible video never reloads it.
    scrubLastY.current = (ne.contentOffset && ne.contentOffset.y) || 0;
    gridLastScrollAtRef.current = Date.now();
    if (ne.contentSize && ne.contentSize.height) gridContentH.current = ne.contentSize.height;
    if (ne.layoutMeasurement && ne.layoutMeasurement.height) gridLayoutH.current = ne.layoutMeasurement.height;
    scrollYSv.value = scrubLastY.current;
    // Guarded for the same reason as the albums rail's: one job per frame
    // instead of two, and this one is re-sending an unchanged number on all
    // but the handful of frames where the grid actually relaid out.
    const nextMax = Math.max(1, gridContentH.current - gridLayoutH.current);
    if (maxScrollSv.value !== nextMax) maxScrollSv.value = nextMax;
    // The scrubber SVs above track EVERY frame (smooth thumb). Everything below
    // is JS-only UI bookkeeping (jump-pill visibility, idle re-arm, sparse
    // prefetch) that doesn't need 60Hz — running it per frame was the dominant
    // per-frame JS cost on this handler (incl. a clearTimeout+setTimeout churn
    // ~60×/s). Throttle it to every 4th frame; at 1500ms idle the ~64ms
    // granularity is imperceptible.
    scrubTailFrame.current = (scrubTailFrame.current + 1) & 3;
    if (scrubTailFrame.current !== 0) return;
    const y = scrubLastY.current;
    // Reveal the "jump to newest" pill only when (1) scrolled a LOT from the
    // newest — ~1.5 screens — and (2) moving TOWARD the newest (offset
    // decreasing = downward swipe in this mirrored grid). Scrolling up into
    // older keeps it hidden so it's never in the way.
    const delta = y - gridJumpLastY.current;
    gridJumpLastY.current = y;
    if (gridJumpingRef.current) {
      // Animating to newest from a tap — stay hidden until we arrive.
      if (y < 80) gridJumpingRef.current = false;
      gridJumpWanted.set(false);
    } else {
      const farEnough = y > (gridLayoutH.current || 600) * 1.5;
      let wantJump;
      if (!farEnough) wantJump = false;       // near newest → hide
      else if (delta < -1) wantJump = true;   // toward newest (down) → show
      else if (delta > 1) wantJump = false;   // into older (up) → hide
      // A live value: nothing renders but the pill, and not even that when
      // the flag is unchanged.
      if (wantJump !== undefined) gridJumpWanted.set(wantJump);
    }
    // Idle auto-hide: re-arm so the timer only fires once the grid goes still
    // (no more frames), fading the pill out a brief moment later.
    if (gridJumpIdleTimer.current) clearTimeout(gridJumpIdleTimer.current);
    gridJumpIdleTimer.current = setTimeout(() => {
      gridJumpWanted.set(false);
    }, GRID_JUMP_IDLE_MS);
    if (!virtualEnabledRef.current || sparseRaf.current != null) return;
    sparseRaf.current = requestAnimationFrame(() => {
      sparseRaf.current = null;
      const at = probeNow();
      probeMark('ensure');
      ensureVisibleRegionNow();
      probeMark('frame');
      probeAdd('ensure_ms', probeNow() - at);
    });
  }, [ensureVisibleRegionNow, scrollYSv, maxScrollSv, gridJumpWanted]);
  // The probe's view of the handler above: how long it takes, and how often.
  const handleGridScrollTimed = useCallback((e) => {
    probeMark('scroll');
    const at = probeNow();
    handleGridScroll(e);
    probeAdd('events');
    probeAdd('handler_ms', probeNow() - at);
    probeMark('after_scroll');
  }, [handleGridScroll]);

  // Declared for the drag-end handler below; cleared by a settle.
  const gridDragEndTimerRef = useRef(null);
  useEffect(() => () => { if (gridDragEndTimerRef.current != null) clearTimeout(gridDragEndTimerRef.current); }, []);

  // Settle triggers: the moment a drag releases or a fling's momentum dies,
  // resolve exactly what the user is looking at — no touch required.
  // The event comes with them, so the refs are synced from the EXACT resting
  // offset rather than from the tail's ≤4-frame-old copy.
  const handleGridScrollSettled = useCallback((e) => {
    gridMeterRef.current.stop();
    gridMovingRef.current = false;
    // Stopped — but the list says that the moment the NEXT finger lands on a
    // fling, too. So the gallery's own data, held back while the grid moved,
    // is NOT released here: it waits out STILL_AFTER_MS from this moment (the
    // hold timer in commitSparsePages is already running), and a fling that
    // follows straight on keeps it waiting. Nothing on screen waits with it:
    // the tiles were filled as their pages landed.
    gridLastScrollAtRef.current = Date.now();
    if (gridDragEndTimerRef.current != null) { clearTimeout(gridDragEndTimerRef.current); gridDragEndTimerRef.current = null; }
    const ne = e && e.nativeEvent;
    if (ne) {
      if (ne.contentOffset) scrubLastY.current = ne.contentOffset.y || 0;
      if (ne.contentSize && ne.contentSize.height) gridContentH.current = ne.contentSize.height;
      if (ne.layoutMeasurement && ne.layoutMeasurement.height) gridLayoutH.current = ne.layoutMeasurement.height;
    }
    ensureVisibleRegionNow();
    // THIS is where a preview starts. While the grid was moving, viewability
    // only tracked the candidate and released anything that scrolled off (see
    // handleViewableRows) — so a decoder is mounted once, here, on a still
    // grid. A preview that stayed visible through the scroll is still playing
    // and `active` is not null, which is what keeps this from restarting it.
    if (GRID_VIDEO_PREVIEW && activeVideo.get() == null && viewableVideoRef.current) {
      activeVideo.set(viewableVideoRef.current);
    }
  }, [ensureVisibleRegionNow, activeVideo]);

  /**
   * ── A FINGER LIFTING IS NOT THE GRID STOPPING ──────────────────────────
   *
   * The list calls this when the drag ends, and it used to be wired straight
   * to the settle above. But a fling is a drag that ends with speed: the grid
   * carries on, and "settled" was being declared at the start of every fling.
   * That mounted the video preview's decoder (a native player, set up on the
   * main thread) on the first frames of the fling, and tore it down again as
   * the video left the screen. Measured on the phone, fast flings were losing
   * UI-thread frames that slow drags were not.
   *
   * So a lift with speed is left to the momentum's own end. A lift without
   * speed is a stop, and settles as before. The timer is for the lift that
   * reports speed and then produces no momentum at all: if nothing has moved
   * shortly after, that was a stop too.
   */
  const handleGridDragEnd = useCallback((e) => {
    const v = e && e.nativeEvent && e.nativeEvent.velocity;
    const carriesOn = !!v && Math.abs(Number(v.y) || 0) > 0.05;
    if (!carriesOn) { handleGridScrollSettled(e); return; }
    if (gridDragEndTimerRef.current != null) clearTimeout(gridDragEndTimerRef.current);
    gridDragEndTimerRef.current = setTimeout(() => {
      gridDragEndTimerRef.current = null;
      if (gridMovingRef.current && Date.now() - gridLastScrollAtRef.current > 200) handleGridScrollSettled();
    }, 400);
  }, [handleGridScrollSettled]);

  // Scrubber drag → jump the grid to a data fraction (0 = newest … 1 = oldest)
  // and pre-load that region. With the virtual full-length grid, offset math is
  // exact — no clamping to the loaded slice, no sequential page-pulling.
  // Debounced "the thumb stopped here" trigger: scrub jumps are programmatic
  // scrolls that emit NO momentum events, so without this a held-still thumb
  // would leave its region to the whims of the next touch. 160ms after the
  // last jump, resolve whatever the viewport actually rests on.
  const scrubSettleTimer = useRef(null);

  const handleScrubJump = useCallback((dataFrac) => {
    const f = Math.min(1, Math.max(0, dataFrac));
    const max = Math.max(1, gridContentH.current - gridLayoutH.current);
    const offset = f * max;
    scrubLastY.current = offset; // keep the settle math in sync with the jump
    scrollYSv.value = offset;
    try {
      if (gridRef.current && gridRef.current.scrollToOffset) {
        gridRef.current.scrollToOffset({ offset, animated: false });
      }
    } catch (err) { /* mid-layout — the next jump lands */ }
    const total = uploadTotalRef.current;
    if (total > 0) {
      const idx = Math.round(f * (total - 1));
      ensureSparseRegion(Math.max(0, idx - 90), idx + 90, idx);
    }
    if (scrubSettleTimer.current) clearTimeout(scrubSettleTimer.current);
    scrubSettleTimer.current = setTimeout(() => {
      scrubSettleTimer.current = null;
      ensureVisibleRegionNow();
    }, 160);
  }, [ensureSparseRegion, ensureVisibleRegionNow, scrollYSv]);

  // ── Albums A→Z scrubber data + jump ───────────────────────────────────────
  // Group the (already alphabetically-sorted) album list into first-letter
  // buckets so the shared rail can index them like the photos timeline indexes
  // months. `starts` = the album index each letter group begins at (ascending,
  // matching top-down scroll), `labels`/`countLabels` feed the bubble, and
  // `yearMarks` carries the letters as VISUAL fractions (frac = start/total, so
  // 'A' sits at the rail top). Non-letters (e.g. "Favourites" pinned first, or
  // numeric names) fold into a leading '#' group.
  const albumsScrubData = useMemo(() => {
    const names = boardModels.map((board) => board.name);
    const total = names.length;
    if (total < 2) return { starts: [], labels: [], countLabels: [], total: 0, yearMarks: [] };
    // "Favourites" is pinned to the front out of alphabetical order; give it a
    // star group so it never collides with a real 'F'. Other non-letters fold
    // into '#'.
    const letterOf = (name) => {
      if (name === 'Favourites') return '★';
      const c = String(name || '').trim().charAt(0).toUpperCase();
      return c >= 'A' && c <= 'Z' ? c : '#';
    };
    const starts = []; const labels = []; const counts = []; const marks = [];
    let last = null;
    for (let i = 0; i < total; i++) {
      const L = letterOf(names[i]);
      if (L !== last) {
        last = L;
        starts.push(i);
        labels.push(L);
        counts.push(0);
        // Only real A–Z letters get a tick on the rail, so the pinned ★/# group
        // can't crowd the top with an out-of-order label — but it still drives
        // the bubble (starts/labels) when you scrub onto it.
        if (L >= 'A' && L <= 'Z') marks.push({ year: L, frac: i / Math.max(1, total - 1) });
      }
      counts[counts.length - 1] += 1;
    }
    const countLabels = counts.map((n) => `${n} board${n === 1 ? '' : 's'}`);
    return { starts, labels, countLabels, total, yearMarks: marks };
  }, [boardModels]);

  // Worth showing only once the album list overflows a couple of screens — an
  // A→Z rail on a handful of albums is noise. Off while searching: those results
  // are relevance-ranked, not alphabetical, so letter groups wouldn't be ordered.
  // pagerTab, not activeTab: the A-Z rail belongs to the Boards page, which
  // stays mounted underneath while the photos page is pushed over it.
  const albumsScrubEnabled = pagerTab === 'albums'
    && boardSortMode === 'alphabetical'
    && !albumSearchQuery.trim()
    && boardModels.length >= 20;

  // Albums grid is a plain top-down FlatList: a jump maps the fraction straight
  // to a scroll offset (0 = top = 'A' … 1 = bottom = 'Z').
  const handleAlbumsScrubJump = useCallback((dataFrac) => {
    const f = Math.min(1, Math.max(0, dataFrac));
    const max = Math.max(1, albumsContentH.current - albumsLayoutH.current);
    const offset = f * max;
    albumsScrollYSv.value = offset;
    try {
      // Animated.FlatList: modern RN puts the list node on ref.current directly;
      // older RN nests it behind getNode(). Resolve the real node, then scroll.
      const node = albumsRef.current;
      const inner = (node && typeof node.getNode === 'function') ? node.getNode() : node;
      if (inner && inner.scrollToOffset) inner.scrollToOffset({ offset, animated: false });
    } catch (err) { /* mid-layout — the next jump lands */ }
  }, [albumsScrollYSv]);

  // Boards scroll → feed the shared rail values. Reads contentSize/layoutMeasurement off the scroll event so the
  // rail has a live max without a separate measure pass.
  const handleAlbumsScroll = useCallback((e) => {
    const ne = e && e.nativeEvent;
    if (!ne) return;
    if (ne.contentSize?.height) albumsContentH.current = ne.contentSize.height;
    if (ne.layoutMeasurement?.height) albumsLayoutH.current = ne.layoutMeasurement.height;
    const y = (ne.contentOffset && ne.contentOffset.y) || 0;
    albumsScrollYSv.value = y;
    // Written only when it CHANGES. Each `sv.value =` from JS is its own job
    // posted to the UI thread, and the content/viewport heights only move on
    // a relayout — so this was a second job per frame to re-send a number the
    // UI thread already had. Reading `.value` from JS is a local read.
    const nextMax = Math.max(1, albumsContentH.current - albumsLayoutH.current);
    if (albumsMaxScrollSv.value !== nextMax) albumsMaxScrollSv.value = nextMax;

    // The chrome is NOT driven from here any more — see vaultChromePx. What is
    // left is the A–Z rail and the back-to-top offer, both of which are free to
    // run a frame late without anything looking wrong.
    const intent = backToTopIntent(y, Date.now(), boardsFlingAnchor.current, albumsLayoutH.current);
    // Functional updater → React bails out when the flag is unchanged, so this
    // only re-renders on a crossing rather than every scroll frame.
    if (intent === 'show') setShowBoardsTop((prev) => (prev ? prev : true));
    else if (intent === 'hide') setShowBoardsTop((prev) => (prev ? false : prev));
    // Re-armed every frame, so it only fires once the list has gone still.
    if (boardsTopIdleTimer.current) clearTimeout(boardsTopIdleTimer.current);
    boardsTopIdleTimer.current = setTimeout(() => {
      setShowBoardsTop((prev) => (prev ? false : prev));
    }, GRID_JUMP_IDLE_MS);
  }, [albumsScrollYSv, albumsMaxScrollSv]);

  // What the boards list actually receives. The native-driver capture is what
  // moves the chrome; the rail's bookkeeping rides along as a plain listener.
  // Memoized because Animated.event builds a native event mapping, and
  // rebuilding it every render would re-attach it mid-gesture.
  const handleAlbumsScrollEvent = useMemo(() => Animated.event(
    [{ nativeEvent: { contentOffset: { y: albumsScrollAnim } } }],
    { useNativeDriver: true, listener: handleAlbumsScroll },
  ), [albumsScrollAnim, handleAlbumsScroll]);

  // ── Tag×time "jump" ──────────────────────────────────────────────────
  // The tag SEARCH filters the grid in place (and turns OFF the virtual timeline +
  // scrubber). The JUMP is the opposite move: leave the filter and scroll the FULL
  // timeline to where this tag clusters in time, so you see it in context. Backed
  // by GET /media/tag-distribution (the precomputed tag×month index) which returns
  // a `suggestedDataFrac` in the SAME 0=newest…1=oldest space handleScrubJump uses.
  // We stash the fraction, clear the search (re-enabling the virtual grid), and let
  // onContentSizeChange fire the jump once the full timeline's height is measured —
  // so the fraction maps to a real scroll offset, not the short filtered height.
  // NOTE: never mutates the search filter logic itself — purely additive.
  const pendingJumpRef = useRef(null);
  const pendingJumpClearRef = useRef(null);   // safety timer that voids a never-consumed jump
  const [jumpBusy, setJumpBusy] = useState(false);
  const handleLocateTag = useCallback(async () => {
    const q = uploadsSearchQuery.trim();
    if (!q || jumpBusy) return;
    setJumpBusy(true);
    try {
      // sortBy so the returned suggestedDataFrac is computed in the SAME date
      // space (capture vs added) the scrubber is currently scrolling in.
      const res = await api.get(`/media/tag-distribution?tag=${encodeURIComponent(q)}&sortBy=${sortModeRef.current}`);
      if (res?.success && res.found && typeof res.suggestedDataFrac === 'number') {
        pendingJumpRef.current = res.suggestedDataFrac;
        // REDUNDANCY: if the jump is never consumed (e.g. the virtual timeline
        // doesn't re-engage on a tiny library), void the pending target after a
        // short window so a much-later content-size change can't fire a surprise
        // jump. Cleared the instant the jump actually lands (onContentSizeChange).
        if (pendingJumpClearRef.current) clearTimeout(pendingJumpClearRef.current);
        pendingJumpClearRef.current = setTimeout(() => {
          pendingJumpRef.current = null;
          pendingJumpClearRef.current = null;
        }, 4000);
        // Leave filter mode → the virtual timeline + scrubber come back; the jump
        // lands from onContentSizeChange once that layout's height is known.
        setUploadsSearchQuery('');
        setIsUploadsSearchVisible(false);
        Keyboard.dismiss();
      }
      // No-data case (untagged / too sparse / endpoint not yet mounted): leave the
      // filtered matches on screen untouched — the search still did its job.
    } catch (e) {
      // Network/permission hiccup — keep the working filter exactly as it is.
    } finally {
      setJumpBusy(false);
    }
  }, [uploadsSearchQuery, jumpBusy, api]);

  // Memoized — these previously ran .filter() over the full arrays on EVERY
  // render of this (large) component, including renders triggered by sparse
  // page-lands and upload progress ticks.
  const { photoCount, videoCount } = useMemo(() => {
    let v = 0;
    for (const it of filteredItems) if (it.type === 'video') v++;
    return { photoCount: filteredItems.length - v, videoCount: v };
  }, [filteredItems]);

  // Trigger a full server fetch when the selected album filter changes.
  // Skips the mount run — the initial-load Promise.all below already fetches
  // page 0; without the skip this effect double-fetched AND blanked the grid
  // while racing it.
  const albumEffectFirstRun = useRef(true);
  useEffect(() => {
    if (albumEffectFirstRun.current) { albumEffectFirstRun.current = false; return; }
    // 1. Orphan any in-flight fetches from the previous album context
    galleryEpochRef.current += 1;
    // 2. Immediately trigger the premium loading skeleton
    setLoading(true);
    // 3. Clear the old grid
    setUploadItems([]);

    // 4. Fetch the new album and drop the loading flag when done
    fetchUploads(true).finally(() => {
      setLoading(false);
    });

    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedAlbum]);

  // Any filter change → the grid AND the timeline buckets now describe a
  // different set or a different ordering; cold-reload both (same skeleton
  // treatment as an album switch). Epoch bump orphans in-flight stale fetches.
  //
  // Keyed on filterSignature (defined up with the browse model), which
  // deliberately excludes the search query: queries are served by the
  // debounced FTS overlay above, and cold-reloading the browse grid on every
  // keystroke would throw away the user's scroll position for nothing.
  // COLD START: one effect owns both the first load and every filter change.
  //   • It waits for the stored filter preferences (useGalleryFilters hydrates
  //     from AsyncStorage a frame after mount). Firing with the defaults and
  //     again with the stored sort was the double cold reload.
  //   • `loading` clears when the GRID's own page lands — not when the
  //     slowest of gallery + albums + buckets does. Albums and buckets feed
  //     the boards and the scrubber; they land in their own time.
  const loadedSignatureRef = useRef(null);
  useEffect(() => {
    if (!filtersHydrated) return undefined;
    if (loadedSignatureRef.current === filterSignature) return undefined;
    const first = loadedSignatureRef.current === null;
    loadedSignatureRef.current = filterSignature;
    if (first) {
      setLoading(true);
      // What it showed last time, while the pond is asked. Into an EMPTY grid
      // only: if the pond has already answered, its answer stands. The same
      // goes for an album or a filter chosen in the meantime, which is what
      // the three checks are.
      if (selectedAlbum === 'All' && !(filters.q || '').trim()) {
        const epoch = galleryEpochRef.current;
        const signature = filterSignature;
        readFirstPaint(firstPaintKeyRef.current, { signature }).then((hit) => {
          if (!hit) return;
          if (epoch !== galleryEpochRef.current) return;
          if (loadedSignatureRef.current !== signature || selectedAlbumRef.current !== 'All') return;
          setUploadItems((prev) => (prev.length ? prev : hit.items));
          setUploadTimeline((prev) => (prev.total ? prev : hit.timeline));
          recordPerf('grid:first_cached', Date.now() - gridMountedAtRef.current);
        });
      }
      fetchUploads(true).finally(() => setLoading(false));
      fetchAlbums();
      fetchBuckets();
      if (autoUpload) {
        const timer = setTimeout(() => { handleUpload(); }, 500);
        return () => clearTimeout(timer);
      }
      return undefined;
    }
    galleryEpochRef.current += 1;
    // The sparse/virtual cache is keyed by page index against one ordering —
    // a filter change invalidates every page it holds.
    sparseEpochRef.current += 1;
    setLoading(true);
    setUploadItems([]);
    // Drop the old month frame so the scrubber doesn't show stale months until
    // fetchBuckets() returns the new timeline.
    setUploadTimeline({ months: [], total: 0 });
    fetchUploads(true).finally(() => setLoading(false));
    fetchBuckets();
    return undefined;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filtersHydrated, filterSignature]);

  // === API CALLS ===
  // Fetch uploads from database with strict deduplication
  const fetchUploads = useCallback(async (isRefresh = false) => {
    // Prevent simultaneous pagination fetches
    if (!isRefresh && isPaginating) return;
    
    try {
      if (!isRefresh) setIsPaginating(true);
      
      const currentOffset = isRefresh ? 0 : uploadOffset;
      const epoch = galleryEpochRef.current;
      const of = boardKeyRef.current;
      // sortBy=original orders by the photo's TAKEN date (Google-Photos style),
      // so the month/year timeline spans the real capture history instead of
      // the upload date (which clusters at import time for a bulk-uploaded
      // library — the "everything shows 2026" symptom). Every parameter now
      // comes from the one browse model, so this page, the sparse pages, the
      // scrubber buckets and the facets can never disagree about what's shown.
      // q dropped — the browse grid never routes to FTS; the debounced search
      // overlay owns queries.
      const response = await api.get(buildGalleryUrl({ ...filters, q: '' }, {
        limit: LIMIT, offset: currentOffset, album: selectedAlbum, kind,
      }));
      // Sort/album context changed while this was in flight — its rows belong
      // to a dead ordering; merging them would corrupt the new list and
      // clobber uploadOffset. (finally still clears isPaginating.)
      if (epoch !== galleryEpochRef.current) return;

      if (response.success) {
        // Safely capture the true total count from the server response
        setUploadsTotal({ of, count: response.pagination?.total || response.total || response.items?.length || 0 });
        
        if (isRefresh) {
          // Pure refresh - just set the items. FOLDED IN (utils/softReload):
          // when the grid opened from what it showed last time and the pond
          // agrees, this hands back the same array and nothing renders; where
          // a row changed, the others keep their objects and their cells hold.
          // Content and order are the pond's either way, and into an empty
          // grid it is the plain assignment it always was.
          setUploadItems((prev) => reconcileRows(prev, response.items || []));
          setUploadOffset(LIMIT);
          if (selectedAlbum === 'All' && !(filters.q || '').trim() && (response.items || []).length) {
            firstPaintRef.current.items = response.items;
            firstPaintRef.current.itemsSig = filterSignature;
            saveFirstPaintSoon();
          }
        } else {
          // Pagination - merge and strictly deduplicate by ID to prevent jumping
          setUploadItems(prev => {
            const combined = [...(response.items || []), ...prev];
            // Use Map to ensure absolute uniqueness by ID
            const uniqueMap = new Map();
            combined.forEach(item => {
              if (item && item.id) uniqueMap.set(item.id, item);
            });
            
            // Convert back to array and maintain chronological sort (newest
            // first for inverted list), by whichever date basis is active so
            // it matches the server's ORDER BY and the scrubber's timeline:
            // 'original' = TAKEN date (originalDate, uploadDate fallback),
            // 'upload' = date ADDED to Turtle.
            // ONE numeric timestamp per item, computed once — the comparator used
            // to build two Date objects per comparison (n log n allocations per
            // page land; perf sweep 2026-09-10).
            const tsOf = (m) => {
              const raw = sortMode === 'upload' ? m.uploadDate : (m.originalDate || m.uploadDate);
              const n = typeof raw === 'number' ? raw : Date.parse(raw);
              return Number.isFinite(n) ? n : 0;
            };
            // Match the server's direction too — an ascending page merged with
            // a hardcoded descending sort would scramble the timeline.
            const sign = filters.direction === 'asc' ? -1 : 1;
            const keyed = Array.from(uniqueMap.values(), (m) => [tsOf(m), m]);
            keyed.sort((a, b) => sign * (b[0] - a[0]));
            return keyed.map((k) => k[1]);
          });
          setUploadOffset(currentOffset + LIMIT);
        }
        setHasMoreUploads(response.pagination?.hasMore || false);
      }
    } catch (error) {
      console.error('[MediaGallery] Fetch uploads error:', error);
    } finally {
      if (!isRefresh) setIsPaginating(false);
    }
  }, [api, uploadOffset, selectedAlbum, isPaginating, sortMode, filters, kind]);

  // Fetch the month/year timeline for the scrubber (full library, by taken
  // date). Builds cumulative start indices so a scrub fraction maps to a month
  // label AND an item index for scrollToIndex. The same response carries the
  // tag and scene facet counts the filter sheet's chips are built from.
  const fetchBuckets = useCallback(async () => {
    try {
      const res = await api.get(buildBucketsUrl(filters, { album: selectedAlbum, kind }));
      if (!res || !res.success || !Array.isArray(res.buckets)) return;
      setFacets({
        buckets: res.buckets,
        sceneCounts: res.sceneCounts || {},
        tagCounts: res.tagCounts || {},
      });
      let cum = 0;
      const months = res.buckets.map((b) => {
        const start = cum;
        cum += (b.count || 0);
        const label = labelFromMonthKey(b.monthKey);
        const year = b.monthKey && b.monthKey !== 'unknown' ? String(b.monthKey).slice(0, 4) : '';
        return { monthKey: b.monthKey, count: b.count || 0, start, label, year };
      });
      setUploadTimeline({ months, total: cum });
      if (selectedAlbum === 'All' && !(filters.q || '').trim()) {
        firstPaintRef.current.timeline = { months, total: cum };
        firstPaintRef.current.timelineSig = filterSignature;
        saveFirstPaintSoon();
      }
    } catch (e) {
      // Non-fatal — the scrubber just falls back to loaded-items labels.
    }
  }, [api, sortMode, filters, selectedAlbum, kind]);

  // Load the Photos (uploads) grid. The PC/server-files tab was removed, so
  // there's no server-files fetch to branch on anymore. (Albums refresh is
  // handled directly in handleRefresh.)
  const loadData = useCallback(async (isRefresh = false) => {
    if (isPaginating) return; // Prevent overlapping calls
    setLoading(true);
    await fetchUploads(isRefresh);
    setLoading(false);
  }, [fetchUploads, isPaginating]);

  // Windowed soft reload for socket-driven refreshes (mediaVersion bumps on
  // media:added/removed/updated). loadData(true) TRUNCATES the loaded pages
  // back to page 0 (items = first LIMIT, offset reset) — right for a manual
  // pull-to-refresh, but a remote upload batch would collapse a deep-scrolled
  // grid once per event and yank the open viewer's pager out from under it.
  // This instead refetches the user's ENTIRE loaded window in one request:
  // scroll position, pagination depth, and viewer indices survive, while
  // additions, deletions, and in-place updates are all reflected. No loading
  // flag — no skeleton flash.
  const uploadCountRef = useRef(0);
  uploadCountRef.current = uploadItems.length;
  const softReloadGallery = useCallback(async () => {
    try {
      const win = Math.max(LIMIT, Math.ceil(uploadCountRef.current / LIMIT) * LIMIT);
      // Read the browse model via the ref (a debounced timer can fire this
      // with a stale closure right after a change) and drop the response if
      // ANY filter moved while the request was in flight — not just the sort
      // basis, which is all this used to check.
      const filtersAtRequest = filtersRef.current;
      const of = boardKeyRef.current;
      const r = await api.get(buildGalleryUrl({ ...filtersAtRequest, q: '' }, {
        limit: win, offset: 0, album: selectedAlbum, kind,
      }));
      // …or if another board was opened: its rows are not these.
      if (filtersRef.current !== filtersAtRequest || boardKeyRef.current !== of) return;
      if (r?.success) {
        setUploadsTotal({ of, count: r.pagination?.total || r.total || r.items?.length || 0 });
        // FOLDED IN, not swapped in. Most of these refetches are prompted by
        // a `media:updated` for a row that is not even in this window, and
        // the answer is the list already on screen under new object
        // identities. Replacing the array with it rebuilt every slot for
        // nothing; `reconcileRows` hands back the SAME array when nothing
        // changed (React then drops the update) and keeps the untouched rows'
        // objects when something did. Content and order are still the
        // server's — see utils/softReload.
        setUploadItems((prev) => reconcileRows(prev, r.items || []));
        setUploadOffset(win);
        setHasMoreUploads(r.pagination?.hasMore || false);
      }
    } catch (e) {
      // Best-effort — the next event or a manual refresh catches up.
    }
    // filters deliberately NOT a dep — read via filtersRef so a pending
    // debounce timer never runs a stale-filter closure.
  }, [api, selectedAlbum, kind]);

  // (The initial load lives in the hydration-gated effect above, with the
  // filter-change reload — one path, one first fetch.)
  
  // Fetch global albums
  const fetchAlbums = useCallback(async () => {
    setIsAlbumsLoading(true);
    try {
      const res = await api.get('/media/albums');
      if (!res?.success) throw new Error(res?.error || 'Unable to load boards');
      const normalized = normalizeAlbumsPayload(res);
      setGlobalAlbums(normalized.names);
      setAlbumCovers(normalized.coversByName);
      setAlbumCounts(normalized.countsByName);
      setAlbumLatestDates(normalized.latestDatesByName);
      setHasLoadedAlbums(true);
      setAlbumsLoadError(null);
    } catch (e) {
      setAlbumsLoadError(e?.message || 'Unable to load boards');
    } finally {
      setIsAlbumsLoading(false);
    }
  }, [api]);

  // Re-fetch albums when the tab changes. Mount is skipped — the initial-load
  // Promise.all already fetches them once; this effect used to duplicate that
  // request at startup.
  const albumsTabEffectFirstRun = useRef(true);
  useEffect(() => {
    if (albumsTabEffectFirstRun.current) { albumsTabEffectFirstRun.current = false; return; }
    // Only when the Boards page is what you're actually looking at. Keying this
    // on activeTab meant every board OPEN refetched the albums (activeTab flips
    // to 'uploads') and every close refetched them again — two wasted requests
    // per visit. Closing the photos page still refetches, which is wanted: the
    // counts may have changed while you were in there.
    if (pagerTab !== 'albums' || photosOpen) return;
    fetchAlbums();
  }, [pagerTab, photosOpen, fetchAlbums]);

  // Handle pull-to-refresh — refresh albums on the Albums tab, otherwise the
  // Photos grid.
  const handleRefresh = useCallback(() => {
    setRefreshing(true);
    const job = activeTab === 'albums' ? fetchAlbums() : loadData(true);
    Promise.resolve(job).then(() => setRefreshing(false));
  }, [activeTab, fetchAlbums, loadData]);

  const handleLoadMore = useCallback(() => {
    if (currentHasMore && !loading && !refreshing && !isPaginating && activeTab === 'uploads') {
      fetchUploads(false);
    }
  }, [currentHasMore, loading, refreshing, isPaginating, activeTab, fetchUploads]);

  // Live-refresh the grid when a media item lands in the vault (e.g. a
  // ghost-download finished, broadcast as media:added). A burst of media:added
  // (a playlist ingest) is DEBOUNCED into one reload; if we're not on the
  // uploads tab the reload is deferred until we return.
  // Narrow context: only bumps when the vault actually changes — the jobs
  // list (which churns per progress tick) no longer re-renders this screen.
  const { mediaVersion } = useMediaVersion();
  const mediaVersionFirst = useRef(true);
  const mediaRefreshTimer = useRef(null);
  const pendingMediaRefresh = useRef(false);
  // PACED, and only while this tab is the one on screen.
  //
  // The timer below used to be a bare 600 ms debounce restarted by every
  // event: a backfill sending `media:updated` once a second refetched the
  // whole loaded window once a second, and one sending them faster than
  // 600 ms apart never refetched at all until it finished. And because tabs
  // stay mounted, all of it ran with the Photos tab behind another one.
  //   · softReloadDelay keeps the 600 ms for a lone event (your own upload
  //     still appears at once) and allows one refetch per 4 s in a stream.
  //   · Off screen, the event is only remembered; arriving back settles it.
  const lastSoftReloadAt = useRef(0);
  const softReloadPendingSince = useRef(0);
  const softReloadRef = useRef(softReloadGallery);
  softReloadRef.current = softReloadGallery;
  const activeTabForReload = useRef(activeTab);
  activeTabForReload.current = activeTab;
  const focusReloadTimer = useRef(null);
  const runSoftReload = useCallback(() => {
    softReloadPendingSince.current = 0;
    lastSoftReloadAt.current = Date.now();
    softReloadRef.current();
  }, []);
  const screenFocused = useScreenFocusRef({
    onFocus: () => {
      if (!pendingMediaRefresh.current || activeTabForReload.current !== 'uploads') return;
      if (focusReloadTimer.current) clearTimeout(focusReloadTimer.current);
      // After the page has turned: the refetch lands a state update, and the
      // tab change is the one moment the JS thread is already spoken for.
      focusReloadTimer.current = setTimeout(() => {
        focusReloadTimer.current = null;
        if (!pendingMediaRefresh.current) return;
        pendingMediaRefresh.current = false;
        runSoftReload();
      }, 450);
    },
    onBlur: () => {
      if (focusReloadTimer.current) {
        clearTimeout(focusReloadTimer.current);
        focusReloadTimer.current = null;
      }
      // A refetch that was about to run is owed instead.
      if (mediaRefreshTimer.current) {
        clearTimeout(mediaRefreshTimer.current);
        mediaRefreshTimer.current = null;
        pendingMediaRefresh.current = true;
      }
    },
  });
  useEffect(() => () => {
    if (focusReloadTimer.current) clearTimeout(focusReloadTimer.current);
  }, []);
  useEffect(() => {
    if (mediaVersionFirst.current) { mediaVersionFirst.current = false; return; }
    if (activeTab !== 'uploads' || !screenFocused.current) {
      pendingMediaRefresh.current = true;
      return undefined;
    }
    if (mediaRefreshTimer.current) clearTimeout(mediaRefreshTimer.current);
    const now = Date.now();
    if (!softReloadPendingSince.current) softReloadPendingSince.current = now;
    const wait = softReloadDelay({
      now,
      lastReloadAt: lastSoftReloadAt.current,
      pendingSince: softReloadPendingSince.current,
    });
    mediaRefreshTimer.current = setTimeout(() => {
      mediaRefreshTimer.current = null;
      runSoftReload();
    }, wait);
    return () => { if (mediaRefreshTimer.current) clearTimeout(mediaRefreshTimer.current); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mediaVersion]);
  useEffect(() => {
    if (activeTab === 'uploads' && pendingMediaRefresh.current && screenFocused.current) {
      pendingMediaRefresh.current = false;
      runSoftReload();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab]);

  // Open the full-screen viewer. `origin` (optional) is the tap point in
  // window coords ({x, y}) — the viewer pops out of that spot instead of the
  // screen centre. Everything else about opening (the pop, the stores, the
  // zoom reset) is PhotoViewer's; this only decides WHAT opens, and warns
  // before a very large file.
  // How big "large" is, for the opt-in warning below.
  const LARGE_FILE_MB = 100;
  // The setting, held where a stable callback can read it — see the note at
  // the Alert itself.
  const warnLargeFilesRef = useRef(warnLargeFiles);
  warnLargeFilesRef.current = warnLargeFiles;
  // A photo tapped before the gallery has caught up with the page it came in
  // (see `landedSlots`), waiting for that render. { item, origin, timer }.
  const pendingOpenRef = useRef(null);
  const openViewerRef = useRef(null);
  const openViewer = useCallback((item, origin, caughtUp = false) => {
    // Dev probe: the tap-to-open path is the most latency-visible in the app.
    gestureProbe.respond('grid:openPhoto');
    // Same reason the boards page drops it when a result is opened: the grid
    // is `keyboardShouldPersistTaps="handled"`, so a tap from a search lands
    // here with the keyboard still up — and what opens is FULL SCREEN, so it
    // would come up over a keyboard with nothing left to type into. Before the
    // large-file Alert too, which has the same problem.
    Keyboard.dismiss();
    const executeOpen = () => {
      // The grid path never depends on the close path having already run —
      // drop any Files-tab folder override so the grid's own list wins.
      setViewerListOverride(null);
      // Index into the SAME array the viewer walks (and the grid renders), so
      // the tapped photo is found and left/right swipe works across the whole
      // loaded set. Only fall back to a solo list if it's genuinely absent.
      // Read via ref (not the closed-over value) so this callback stays STABLE
      // as the list grows — its identity feeds every grid cell's props.
      const index = readViewerSourceRef.current().findIndex(i => i.id === item.id);
      // NOT IN THE LIST, AND THE LIST IS BEHIND. A tile is filled the moment
      // its page lands, but this component's own data (and so the list the
      // viewer swipes through) waits until the grid is still. A tap inside
      // that wait used to be impossible; now it would open the photo ALONE,
      // with nothing to swipe to. So the gallery is told to catch up at once
      // and the open follows it (the effect below), a render later. If it
      // still is not there after that, it opens alone as it always could.
      if (index === -1 && !caughtUp && (sparseHoldTimerRef.current != null || sparseCommitRafRef.current != null)) {
        if (sparseHoldTimerRef.current != null) {
          clearTimeout(sparseHoldTimerRef.current);
          sparseHoldTimerRef.current = null;
          setSparseVersion((v) => v + 1);
        }
        if (pendingOpenRef.current) clearTimeout(pendingOpenRef.current.timer);
        pendingOpenRef.current = {
          item,
          origin,
          timer: setTimeout(() => {
            const waiting = pendingOpenRef.current;
            pendingOpenRef.current = null;
            if (waiting && openViewerRef.current) openViewerRef.current(waiting.item, waiting.origin, true);
          }, 700),
        };
        return;
      }
      setViewerSoloItem(index !== -1 ? null : item);
      setViewerInitialIndex(index !== -1 ? index : 0);
      // A cell rect (centre + size) when the grid measured one, a bare tap
      // point otherwise; PhotoViewer grows the photo out of it either way.
      setViewerOrigin(origin ? { x: origin.x, y: origin.y, width: origin.width, height: origin.height } : null);
      setSelectedMedia(item);
    };

    // ── ASKING FIRST IS NOW OPT-IN ───────────────────────────────────────
    // Mark, 2026-12-30: "remove the warning for loading large video on data
    // and only keep that as an optional option to turn on in settings but by
    // default dont have it".
    //
    // It used to be unconditional, and on a pond that is mostly phone video
    // that put a dialogue between the tap and the photograph most of the
    // time. It could not tell you anything either: it reads the file's SIZE
    // and nothing else, so it said the same thing on home Wi-Fi as on a
    // train. Kept because it is worth having on a metered connection — it is
    // the default that was wrong.
    //
    // Through a REF, not the closed-over value: this callback's identity
    // feeds every grid cell's props and the empty dependency list above is
    // what keeps it stable, so reading the setting directly would re-render
    // the whole grid every time the switch moved.
    const sizeMB = item.size ? item.size / (1024 * 1024) : 0;
    if (warnLargeFilesRef.current && sizeMB > LARGE_FILE_MB) {
      Alert.alert(
        'Large file',
        `This one is ${sizeMB.toFixed(1)} MB. Opening it will use that much of your connection. Open it?`,
        [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Open', onPress: executeOpen },
        ],
      );
    } else {
      executeOpen();
    }
  }, []);
  openViewerRef.current = openViewer;
  // The gallery has caught up: open what was tapped while it was behind.
  useEffect(() => {
    const waiting = pendingOpenRef.current;
    if (!waiting) return;
    // Asked for here, not watched: the viewer is closed, so its list is not
    // built until somebody wants it. The grid's own data is what moves.
    if (readViewerSourceRef.current().findIndex((i) => i.id === waiting.item.id) === -1) return; // the timer has it
    clearTimeout(waiting.timer);
    pendingOpenRef.current = null;
    openViewer(waiting.item, waiting.origin, true);
  }, [activeTab, uploadDisplayItems, displayItems, openViewer]);
  useEffect(() => () => { if (pendingOpenRef.current) clearTimeout(pendingOpenRef.current.timer); }, []);

  // Files tab: open the viewer over a FOLDER's media (not the grid's list).
  // A document must never enter the photo viewer — filter it out, and if
  // that leaves nothing to show, decline to open rather than falling back
  // to a solo item that might itself be one.
  const openViewerFromList = useCallback((items, item) => {
    if (!item || isDocument(item)) return;
    // ── A FOLDER'S VIEWER READS LIKE A CAMERA ROLL ────────────────────────
    // Swipe RIGHT goes back in time, swipe LEFT goes forward — the direction
    // iOS Photos uses, and what Mark asked for on 2026-11-01. A folder's list
    // arrives newest-first (sortFolderItems' default) and that order is what
    // produces it, so this deliberately does NOT reverse.
    //
    // It used to, under a comment calling swipe-right-means-newer a "vault
    // invariant" and citing `.claude/skills/turtle-vault-invariants` plus a
    // memory note `photo-viewer-swipe-direction`. NEITHER EXISTS — both were
    // checked before this change. The rule lived in that comment alone, so
    // nothing but the comment is being broken here.
    //
    // The grid's own viewer (viewerSourceItems, ~line 1899) still reverses and
    // so still runs the other way round. That split is deliberate for now and
    // known — it is the folder's viewer that was asked about.
    //
    // Still a NEW array either way: `items` belongs to FolderPage, which
    // renders it newest-first and must not be mutated under itself.
    const list = (items || []).filter((it) => it && !isDocument(it));
    if (list.length === 0) return;
    const index = Math.max(0, list.findIndex((it) => it.id === item.id));
    setViewerListOverride(list);
    setViewerSoloItem(null);
    setViewerInitialIndex(index);
    setViewerOrigin(null);
    setSelectedMedia(item);
  }, []);

  // Mounted grid cells register their native view here (GridItem effect), so
  // the viewer can measure where the photo it is closing on sits in the grid
  // and fly back into it — iOS Photos' shared-element close. A cell recycled
  // off-screen simply answers null and the viewer shrinks in place instead.
  const cellRefsRef = useRef(new Map());
  const registerCell = useCallback((id, ref) => {
    if (ref) cellRefsRef.current.set(id, ref);
    else cellRefsRef.current.delete(id);
  }, []);
  const measureCell = useCallback((id) => new Promise((resolve) => {
    const ref = cellRefsRef.current.get(id);
    const node = ref && ref.current;
    if (!node || typeof node.measureInWindow !== 'function') { resolve(null); return; }
    try {
      node.measureInWindow((x, y, w, h) => {
        resolve(w > 0 && h > 0 ? { x: x + w / 2, y: y + h / 2, width: w, height: h } : null);
      });
    } catch {
      resolve(null);
    }
  }), []);

  // PhotoViewer has finished its close animation: drop the viewer state. The
  // Modal hides on the next render.
  // A photo handed over from elsewhere (global search): open the viewer on
  // it. openViewer indexes into the loaded set and falls back to a solo page
  // when the photo is not loaded here, so any hit opens.
  const { pending: pendingTarget, clear: clearTarget, open: openTarget } = useOpenTarget();
  const [filesTarget, setFilesTarget] = useState(null);
  /**
   * THE NOW-PLAYING PANEL HAS TO BEAT THIS PAGE'S HEADER.
   *
   * Mark, 2026-11-25: "when opening the currently playing song panel … it is
   * covered in the header with the top, bring the panel head over the top
   * tabs header."
   *
   * The panel is full-screen already — the header floats, so the pager runs
   * the whole height behind it — and it carries its own zIndex. What beats
   * it is that the header is a LATER SIBLING of the pager: paint order wins
   * over a child's zIndex every time, which is why raising the number inside
   * MusicVault would have done nothing. Lifting the pager is the lever, and
   * only while the panel is up: the header has to be on top the rest of the
   * time, when it is the thing you tap to change tabs.
   *
   * 60 clears the notch shield (30) and the header (no zIndex of its own)
   * while staying under the app-level sheets at 1000.
   */

  // C1: the Files folder-page stack, controlled here (not inside FilesVault)
  // so the actual FolderPage overlays can be rendered at the gallery root —
  // see the hoisted render near the photos page below for why.
  // A level is EITHER a folder of mine — `{ parent }` — or a level inside a
  // folder somebody shared with me: `{ share, folderId }`, addressed by the
  // SHARE id, which is the only handle the server accepts for one (see
  // SharedFolderPage). One stack rather than two so the left-edge swipe pops
  // exactly one level whichever kind it is.
  const [filesStack, setFilesStack] = useState([]); // [{ parent } | { share, folderId }]

  /**
   * A share notice, tapped: find the share row and open it.
   *
   * RE-READ rather than using the strip already in hand. The share is usually
   * seconds old — that is why there is a notification — and the list on screen
   * was loaded before it existed. One request, and it is the same one the
   * strip uses.
   *
   * MATCHED ON (OWNER, SUBJECT), never the subject alone: a board is a NAME,
   * so two members can both have shared a "Trip" with you, and the name on its
   * own would open whichever came back first. Names are compared
   * case-insensitively because that is how albums are matched everywhere else.
   *
   * Not found is not an error. The panel is already up by the time this runs,
   * so a share that has since been revoked leaves you looking at the list of
   * the ones you still have — which is the honest answer to "open this".
   */
  const openSharedFromNotice = useCallback(async (t) => {
    const owner = String(t?.ownerId || '');
    const sameOwner = (row) => !owner || String(row?.ownerUserId || '') === owner;
    try {
      if (t.kind === 'sharedBoard') {
        const rows = await fetchSharedBoards(api);
        const name = String(t.id || '').toLowerCase();
        const named = rows.filter((b) => String(b.album || '').toLowerCase() === name);
        // Somebody ADDED to a board: either kind, and the one THEY are on. A
        // board SHARED with me is a photo board of that owner's.
        const row = t.memberId
          ? named.find((b) => (b.people || []).some((p) => String(p.userId) === String(t.memberId)))
          : named.find((b) => sameOwner(b) && b.kind !== 'project');
        if (row) setOpenSharedBoard(row);
        return;
      }
      if (t.kind === 'sharedFolder') {
        const res = await api.get('/shared-folders');
        const rows = Array.isArray(res?.folders) ? res.folders : [];
        const row = rows.find((f) => sameOwner(f) && String(f.folderId) === String(t.id));
        // REPLACES the stack rather than pushing onto it: a notification is a
        // fresh way in, so the shared folder is the first page, and the
        // left-edge swipe out of it lands on the Files root.
        if (row) setFilesStack([{ share: row, folderId: row.folderId }]);
      }
    } catch {
      /* The right panel is up either way; a read that failed is not a reason
         to leave the user on the grid they tapped away from. */
    }
  }, [api]);

  useEffect(() => {
    if (!pendingTarget) return;
    if (pendingTarget.kind === 'media') {
      const t = pendingTarget;
      clearTarget();
      // A search hit arrives with the ROW it drew, so it opens at once. A
      // notification arrives with an ID and nothing else — a notice is written
      // when the download lands and read whenever you get to it, so the row has
      // to be fetched now rather than remembered then.
      if (t.item) openViewer(t.item, null);
      else if (t.id) openMediaById(t.id);
      return;
    }
    if (pendingTarget.kind === 'folder' || pendingTarget.kind === 'document') {
      const t = pendingTarget;
      clearTarget();
      setPhotosOpen(false);
      handleTabPress('files');
      setFilesTarget(t);
      return;
    }
    // A SHARE, tapped in the bell (Profile → notifications). This vault owns
    // every panel one of those can live in, so it is the router: put the right
    // panel up, and either open the thing here or leave the target for the
    // panel that knows how.
    //
    // The one left UNCLEARED is deliberate: `sharedPlaylist` belongs to
    // MusicVault, which is nested inside this component, and clearing the
    // target here would take it away before the screen that can use it has
    // mounted its effect.
    if (pendingTarget.kind === 'sharedBoard') {
      const t = pendingTarget;
      clearTarget();
      setPhotosOpen(false);
      handleTabPress('albums');
      openSharedFromNotice(t);
      return;
    }
    if (pendingTarget.kind === 'musicPlayer') {
      // The music BALL, asking for the page its bar lives on. Landing on
      // this tab is not enough: it remembers whichever of Boards, Music or
      // Files you were last on, so tapping the ball could put you on Files
      // with the player nowhere in sight.
      clearTarget();
      setPhotosOpen(false);
      handleTabPress('music');
      return;
    }
    if (pendingTarget.kind === 'sharedPlaylist' || pendingTarget.kind === 'sharedTrack') {
      setPhotosOpen(false);
      handleTabPress('music');
      // A single track has no page of its own — the music panel's "Shared with
      // you" list is where it is, and that is where this lands. The playlist
      // kind stays pending for MusicVault, which opens it.
      if (pendingTarget.kind === 'sharedTrack') clearTarget();
      return;
    }
    if (pendingTarget.kind === 'sharedFolder') {
      const t = pendingTarget;
      clearTarget();
      setPhotosOpen(false);
      handleTabPress('files');
      openSharedFromNotice(t);
      return;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingTarget]);

  const handleViewerClosed = useCallback(() => {
    gestureProbe.respond('viewer:close');
    setViewerListOverride(null);
    setSelectedMedia(null);
    setViewerSoloItem(null);
    setViewerOrigin(null);
    // The editor lives inside the viewer's Modal, so a close unmounts it.
    // Clearing the item too keeps that state honest — otherwise the next
    // photo opened would find the editor already "open" on the old one.
    setEditorItem(null);
    if (pendingAlbumDropRef.current.size) {
      const drop = new Set(pendingAlbumDropRef.current);
      pendingAlbumDropRef.current.clear();
      setUploadItems((list) => list.filter((it) => !drop.has(it.id)));
    }
  }, []);

  // The viewer settled on a page (finger up, animation done): adopt it as the
  // gallery's selected photo. At rest by construction — the deferred-adoption
  // machinery that used to live here existed only because the FlatList
  // settled on gesture frames.
  const handleViewerIndexSettled = useCallback((item) => {
    if (!item) return;
    gestureProbe.mark('viewer:pageSettle');
    setSelectedMedia((prev) => (prev?.id === item.id ? prev : item));
  }, []);

  // Rename album (updates all photos with the old tag). The name comes from the
  // rename PAGE inside AlbumActionsSheet — this used to be an Alert.prompt,
  // which is iOS-only and looked nothing like the app.
  const commitAlbumRename = useCallback(async (oldName, newName) => {
    const trimmedName = (newName || '').trim();
    if (oldName === 'All' || oldName === 'Favourites') {
      Alert.alert('Cannot Rename', 'System albums cannot be renamed.');
      return;
    }
    if (!trimmedName || trimmedName === oldName) return;

    // Optimistic: the board carries its new name now, the write follows.
    setGlobalAlbums(prev => prev.map(a => a === oldName ? trimmedName : a));
    if (selectedAlbum === oldName) setSelectedAlbum(trimmedName);

    try {
      const res = await api.put('/media/album/rename', {
        oldTag: oldName,
        newTag: trimmedName
      });
      if (!res.success) throw new Error(res.error || 'rename failed');
      fetchAlbums();
      // The server carries any public link over to the new name — re-read so
      // the header's published cue follows it instead of going quiet.
      refreshLiveAlbums();
    } catch (error) {
      console.error('[MediaGallery] Failed to rename album:', error);
      // Roll the optimistic edit back — the tag is still the old one.
      setGlobalAlbums(prev => prev.map(a => a === trimmedName ? oldName : a));
      if (selectedAlbum === oldName) setSelectedAlbum(oldName);
      Alert.alert('Error', 'Failed to rename album');
    }
  }, [api, fetchAlbums, refreshLiveAlbums, selectedAlbum, setGlobalAlbums, setSelectedAlbum]);

  // Delete album (removes tag from all photos)
  const deleteAlbum = useCallback(async (albumName) => {
    if (albumName === 'All' || albumName === 'Favourites') {
      Alert.alert('Cannot Delete', 'System albums cannot be deleted.');
      return;
    }
    
    Alert.alert(
      'Delete Album',
      `Delete "${albumName}"?\n\nPhotos will remain in "All" but this album tag will be removed.`,
      [
        { text: 'Cancel', style: 'cancel' },
        { 
          text: 'Delete', 
          style: 'destructive',
          onPress: async () => {
            try {
              const res = await api.delete(`/media/album/${encodeURIComponent(albumName)}`);
              if (res.success) {
                setGlobalAlbums(prev => prev.filter(a => a !== albumName));
                fetchAlbums();
                // Deleting the board revokes its public link server-side.
                refreshLiveAlbums();

                // The board we were inside just disappeared — close the pushed
                // photos page and fall back to the Boards list behind it.
                if (selectedAlbum === albumName) {
                  setSelectedAlbum('All');
                  setPhotosOpen(false);
                }
              }
            } catch (error) {
              console.error('[MediaGallery] Failed to delete album:', error);
              Alert.alert('Error', 'Failed to delete album');
            }
          }
        }
      ]
    );
  }, [api, fetchAlbums, refreshLiveAlbums, selectedAlbum, setGlobalAlbums, setSelectedAlbum]);

  // Board menu — the board header's "⋯" and a long-press on a board card both
  // land here. Opens the themed AlbumActionsSheet rather than an OS alert.
  const showAlbumOptions = useCallback((albumName) => {
    if (albumName === 'All' || albumName === 'Favourites') {
      Alert.alert(albumName, 'System albums cannot be modified.');
      return;
    }
    setAlbumMenuName(albumName);
  }, []);

  // The photo the editor is open on (null = closed). The viewer's pencil key
  // lands here via onEditImage.
  const [editorItem, setEditorItem] = useState(null);

  const openImageEditor = useCallback((target) => {
    const item = target && target.id ? target : selectedMedia;
    // Photos only. Videos never show the pencil, but a document can reach this
    // through a long-press menu, and the pond refuses anything but an image.
    if (!item || (item.type && item.type !== 'image')) return;
    setEditorItem(item);
  }, [selectedMedia]);

  const closeImageEditor = useCallback(() => setEditorItem(null), []);
  // What happens after an editor save that FILED A NEW ITEM lives further down,
  // with the share plumbing: handleEditorCreated needs getFullUrl, which is
  // declared much later in this component.

  // Android back, while the viewer is up. The editor is a full-screen overlay
  // inside the viewer's Modal, so back has to dismiss IT first — otherwise one
  // key press closes the viewer out from under an edit in progress. Returning
  // true keeps the viewer open. Back during a save is let through rather than
  // swallowed: the request is already with the pond and lands either way, so
  // the viewer is left showing the turned photo — which is what was asked for.
  const backOutOfViewerOverlay = useCallback(() => {
    if (!editorItem) return false;
    closeImageEditor();
    return true;
  }, [editorItem, closeImageEditor]);

  // The folder a "Files tab → Upload here" batch is filed into. Set at the
  // exact moment a pick succeeds (handleUpload, below) and cleared on every
  // path away from a pending pick — permission denial, cancel, error, a
  // dismissed pre-upload modal, or a spent/empty batch — so it can never
  // outlive the batch it was meant for and misfile the next, unrelated
  // upload.
  const uploadFolderIdRef = useRef(null);

  // Upload photos/videos - Unlocked Selection Limit
  const handleUpload = useCallback(async (folderId = null) => {
    try {
      // Request permissions
      const { status: pickerStatus } = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (pickerStatus !== 'granted') {
        uploadFolderIdRef.current = null;
        Alert.alert('Permission Required', 'Please allow access to photos and videos to upload.');
        return;
      }

      // Open image picker - unlocked limit for enterprise queue
      const result = await ImagePicker.launchImageLibraryAsync({
        // 'livePhotos' is ADDITIVE, not a third kind of thing to pick: with it
        // in the list a selected Live Photo still arrives as its still image,
        // and iOS additionally hands over the ~3s clip on
        // `asset.pairedVideoAsset`. Without it that half is never requested —
        // which is the entire reason Live Photos uploaded as flat photos. iOS
        // only; Android and web ignore the entry.
        mediaTypes: ['images', 'videos', 'livePhotos'],
        allowsMultipleSelection: true,
        selectionLimit: 0, // 0 = UNLIMITED SELECTION
        orderedSelection: true,
        quality: 0.8,
        // Hand over the ORIGINAL asset file instead of an iOS export. Without
        // this, PHPicker RE-ENCODES every selected video (HEVC→H.264) before
        // returning: a silent, minutes-long export with no progress that
        // failed/hung on anything longer than ~a minute — the "can't upload
        // videos over 1 minute" wall — plus bloated files and lost quality.
        // Passthrough returns instantly; the uploader then STREAMS the file
        // from disk as-is (no size limit). Android ignores this flag.
        preferredAssetRepresentationMode:
          ImagePicker.UIImagePickerPreferredAssetRepresentationMode?.Current ?? 'current',
      });

      if (result.canceled || !result.assets || result.assets.length === 0) {
        uploadFolderIdRef.current = null;
        return;
      }

      // Show pre-upload modal with album selection
      uploadFolderIdRef.current = folderId || null;
      setPendingAssets(result.assets);
      // Preset the current album as a tag if inside a specific album
      setSelectedTags(selectedAlbum !== 'All' ? [selectedAlbum] : []);
      setUploadModalVisible(true);
    } catch (error) {
      uploadFolderIdRef.current = null;
      console.error('[MediaGallery] Upload error:', error);
      Alert.alert('Error', 'Failed to open image picker.');
    }
  }, [selectedAlbum]);

  // Files tab: "Add photos & videos" — the normal picker, the batch filed into
  // a folder.
  const pickForFolder = useCallback((folderId) => handleUpload(folderId || null), [handleUpload]);

  // Files tab: "Add from phone storage" — the OS document browser, the batch
  // filed into the same folder. Everything that can go wrong here is something
  // the user has to be TOLD about rather than left guessing at, so each branch
  // ends in its own sentence: a binary with no picker in it, a pick of nothing
  // Turtle can file, and a partial pick where some of what was chosen is being
  // left behind.
  const addFromStorageForFolder = useCallback(async (folder) => {
    const folderId = folder?.id || null;
    const folderName = folder?.name || 'Unfiled';

    let picked;
    try {
      picked = await pickSystemFiles();
    } catch (error) {
      console.error('[MediaGallery] Document picker failed:', error);
      Alert.alert('Could not open your files', error?.message || 'The file browser did not open.');
      return;
    }

    if (picked.status === 'canceled') return;
    if (picked.status === 'unavailable') {
      // The npm package is in this bundle but the native module is not, i.e.
      // an OTA update landed on a binary built before it was added.
      Alert.alert(
        'Not in this build yet',
        'Picking from phone storage needs the next app build. Until it lands, open the file in your Files app and share it to Turtle.'
      );
      return;
    }

    const skippedNames = picked.skipped.map((s) => s.fileName).join(', ');
    const hasAudio = picked.skipped.some((s) => s.kind === 'audio');
    const audioNote = hasAudio ? ' Audio belongs in the Music vault — import it from there.' : '';

    if (picked.status === 'empty') {
      Alert.alert('Nothing to add', `Turtle can’t file ${skippedNames || 'that'} in a folder.${audioNote}`);
      return;
    }

    // The VAULT queue, not the share toast. It is the one with the live
    // percentage, the collapsible pill, pause/resume, and a checkpoint after
    // every item — all of which a 300 MB file filed into a folder wants at
    // least as much as a camera-roll batch does. The share toast stays for the
    // OS share-sheet path, which has no queue of its own.
    const started = vaultActions.enqueue({
      assets: picked.files.map((f) => ({
        uri: f.path,
        fileName: f.fileName,
        mimeType: f.mimeType,
        type: 'document',
        // Carried so the queue can (a) reclaim our staging copy the moment the
        // file is safe in the vault and (b) offer to delete the user's own
        // file where the OS actually permits it — Android's SAF documents.
        // See utils/originalDeletion for why iOS documents cannot be offered.
        sourceUri: f.sourceUri || null,
        stagedPath: f.stagedPath || null,
      })),
      tags: [],
      folderId,
    });
    if (!started) {
      Alert.alert('Upload in progress', 'Another vault upload is still running — let it finish (or dismiss it from the pill) first.');
      return;
    }

    // The pill carries the progress, so success is silent — the only thing
    // left worth saying is what did NOT come along.
    if (picked.skipped.length > 0) {
      Alert.alert('Some files skipped', `${skippedNames} can’t be filed in a folder.${audioNote}`);
    }
  }, [vaultActions]);

  // === SMART SYNC FUNCTIONS ===
  const fetchLocalMedia = useCallback(async (loadMore = false) => {
    if (isLoadingLocal || (!localHasNextPage && loadMore)) return;
    
    try {
      setIsLoadingLocal(true);
      const { status } = await MediaLibrary.requestPermissionsAsync();
      if (status !== 'granted') {
        Alert.alert('Permission Needed', 'We need access to your camera roll to sync photos.');
        return;
      }

      const options = {
        first: 90,
        sortBy: [[MediaLibrary.SortBy.creationTime, false]],
        mediaType: [MediaLibrary.MediaType.photo, MediaLibrary.MediaType.video],
      };
      if (loadMore && localEndCursor) options.after = localEndCursor;

      const result = await MediaLibrary.getAssetsAsync(options);
      
      setLocalAssets(prev => loadMore ? [...prev, ...result.assets] : result.assets);
      setLocalHasNextPage(result.hasNextPage);
      setLocalEndCursor(result.endCursor);
    } catch (error) {
      console.error('Failed to load local media:', error);
    } finally {
      setIsLoadingLocal(false);
    }
  }, [localEndCursor, localHasNextPage, isLoadingLocal]);

  const openLocalSyncGallery = useCallback(() => {
    setLocalPickerVisible(true);
    if (localAssets.length === 0) fetchLocalMedia();
  }, [localAssets.length, fetchLocalMedia]);

  const toggleLocalAssetSelection = useCallback((assetId) => {
    setSelectedLocalAssets(prev => {
      const next = new Set(prev);
      if (next.has(assetId)) next.delete(assetId);
      else next.add(assetId);
      return next;
    });
  }, []);

  // Stable renderItem for the local-sync grid — pairs with extraData +
  // LocalAssetCell's React.memo so a tap re-renders only the toggled cell.
  const renderLocalAsset = useCallback(({ item }) => (
    <LocalAssetCell
      item={item}
      isSelected={selectedLocalAssets.has(item.id)}
      onToggle={toggleLocalAssetSelection}
      styles={styles}
      themeColors={theme.colors}
    />
  ), [selectedLocalAssets, toggleLocalAssetSelection, styles, theme.colors]);

  const handleSelectAllLocal = useCallback(() => {
    if (selectedLocalAssets.size === localAssets.length) {
      setSelectedLocalAssets(new Set()); 
    } else {
      setSelectedLocalAssets(new Set(localAssets.map(a => a.id))); 
    }
  }, [localAssets, selectedLocalAssets.size]);

  // Maps MediaLibrary format to match ImagePicker format so executeUpload doesn't break
  const queueSelectedForUpload = useCallback(() => {
    const assetsToUpload = localAssets
      .filter(a => selectedLocalAssets.has(a.id))
      .map(a => ({
        ...a,
        assetId: a.id,
        uri: a.uri,
        fileName: a.filename,
        type: a.mediaType === 'photo' ? 'image' : 'video'
      }));
      
    setPendingAssets(assetsToUpload);
    setLocalPickerVisible(false);
    setSelectedLocalAssets(new Set());
    // Preset the current album as a tag if inside a specific album
    setSelectedTags(selectedAlbum !== 'All' ? [selectedAlbum] : []);
    setUploadModalVisible(true); 
  }, [localAssets, selectedLocalAssets, selectedAlbum]);

  // Execute upload after modal confirmation: hand the confirmed batch to the
  // app-level queue and get out of the way. The modal closes INSTANTLY; from
  // here the global pill carries the live percentage anywhere in the app, the
  // queue checkpoints itself after every item (an interrupted batch resumes on
  // the next launch), duplicates are fingerprint-checked and skipped before
  // any bytes move, and the finish stats + delete-originals offer (uploaded +
  // duplicates) surface in the pill.
  const executeUpload = useCallback(() => {
    if (pendingAssets.length === 0) {
      uploadFolderIdRef.current = null;
      return;
    }

    const tags = selectedTags.length > 0 ? selectedTags : ['Phone Uploads'];
    const started = vaultActions.enqueue({
      assets: pendingAssets.map((asset) => ({
        assetId: asset.assetId || null,
        uri: asset.uri || null,
        fileName: asset.fileName || (asset.uri ? String(asset.uri).split('/').pop() : null),
        mimeType: asset.mimeType || null,
        type: asset.mediaType === 'video' || asset.type === 'video' ? 'video' : 'image',
        duration: asset.duration || null,
        width: asset.width || null,
        height: asset.height || null,
        // The other half of a Live Photo. Carried as a plain uri on the STILL's
        // item — never as an item of its own, or the clip would queue as a
        // second upload, land as a second row, and show up in the grid as a
        // silent 3-second video next to the photo it belongs to.
        motionUri: asset.pairedVideoAsset?.uri || null,
      })),
      tags,
      folderId: uploadFolderIdRef.current,
    });
    if (!started) {
      Alert.alert('Upload in progress', 'Another vault upload is still running — let it finish (or dismiss it from the pill) first.');
      return;
    }

    // Make this batch's tags available INSTANTLY everywhere globalAlbums is
    // read (the upload-modal quick-select + the tag autocomplete) without a
    // reload — the same optimistic merge commitTags does for edits. A tag
    // whose uploads all failed is harmless: it just filters to nothing and
    // clears on the next load.
    if (selectedTags.length > 0) {
      setGlobalAlbums(prev => Array.from(new Set([...prev, ...selectedTags])).sort());
    }

    uploadFolderIdRef.current = null;
    setPendingAssets([]);
    setUploadModalVisible(false);
  }, [pendingAssets, selectedTags, vaultActions, setUploadModalVisible, setGlobalAlbums]);

  // Delete photo/video (only for uploads)
  const handleDelete = useCallback((id) => {
    if (activeTab !== 'uploads') return;
    
    Alert.alert(
      'Delete Media',
      'Are you sure you want to delete this item?',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: () => {
            // Optimistic: remove from the grid instantly, persist in the
            // background, and re-insert at its original spot if the delete fails.
            const prevList = uploadItemsForDragRef.current || [];
            const removedIdx = prevList.findIndex(it => it && it.id === id);
            const removed = removedIdx >= 0 ? prevList[removedIdx] : null;
            setUploadItems(prev => prev.filter(item => item.id !== id));
            api.delete(`/media/${id}`).catch((error) => {
              console.error('[MediaGallery] Delete error:', error);
              if (removed) {
                setUploadItems(prev => {
                  if (prev.some(it => it && it.id === id)) return prev; // already back
                  const next = prev.slice();
                  next.splice(Math.min(Math.max(removedIdx, 0), next.length), 0, removed);
                  return next;
                });
              }
              Alert.alert('Error', 'Failed to delete media — it has been restored.');
            });
          },
        },
      ]
    );
  }, [api, activeTab]);

  // ── Tags: ONE local applier for every path (viewer sheet, heart, bulk) ──
  //
  // Before this, the viewer's sheet and the heart patched the loaded prefix
  // (`uploadItems`) only. A photo opened from deep in the timeline lives in a
  // SPARSE page, so its optimistic tags never reached the array the viewer
  // walks: the chips did not move, the heart flipped on stale tags (so the
  // second tap "re-added" instead of removing), and the Favourites board's
  // count stayed put. Every write now goes through applyTagsLocally, which
  // touches all of it: the open photo, the prefix, the sparse pages, the
  // album list and the album counts.

  // Cached per display-array identity: a heart tap used to walk the whole
  // virtual array (up to ~47k slots) twice — once here, once in
  // applyTagsLocally — for one photo (perf sweep 2026-09-10).
  const displayIndexRef = useRef({ arr: null, byId: null });
  const displayById = useCallback(() => {
    const arr = uploadItemsForDragRef.current || [];
    const cached = displayIndexRef.current;
    if (cached.arr === arr && cached.byId) return cached.byId;
    const byId = new Map();
    for (const it of arr) if (it && it.id && !it.isSkeleton) byId.set(it.id, it);
    displayIndexRef.current = { arr, byId };
    return byId;
  }, []);

  // Photos that no longer carry the OPEN album leave its grid — but not out
  // from under the viewer (the pager would jump to a neighbour). They go when
  // the viewer closes.
  const pendingAlbumDropRef = useRef(new Set());
  // (selectedAlbumRef: the existing render-synced mirror, declared with the sparse loader.)

  const patchSparseTags = useCallback((tagsById) => {
    const m = sparsePagesRef.current;
    if (!m || m.size === 0) return;
    let touched = false;
    for (const [pageIdx, next] of patchPageTags(m, tagsById)) {
      m.set(pageIdx, next);
      markSparseDirty(pageIdx);
      touched = true;
    }
    if (touched) setSparseVersion((v) => v + 1);
  }, [markSparseDirty]);

  /**
   * { mediaId: string[] } → every local copy of those photos carries those tags.
   *
   * `beforeById` is what they carried until now. The caller knows it even for
   * a photo the grid does not hold (one opened from a folder), and the album
   * counts are the difference between the two.
   */
  const applyTagsLocally = useCallback((tagsById, beforeById = {}) => {
    const byId = displayById();
    const strById = {};
    const albumDelta = {};
    const newAlbums = [];
    const album = selectedAlbumRef.current;
    for (const [id, raw] of Object.entries(tagsById)) {
      const clean = Array.from(new Set((raw || []).filter((t) => typeof t === 'string' && t.trim()).map((t) => t.trim())));
      strById[id] = JSON.stringify(clean);
      const prev = byId.get(id);
      const before = beforeById[id] || (prev ? tagsOf(prev) : []);
      // The next tap may come before the next render, and it starts from here.
      byId.set(id, { ...(prev || { id }), tags: strById[id] });
      for (const t of clean) if (!before.includes(t)) { albumDelta[t] = (albumDelta[t] || 0) + 1; newAlbums.push(t); }
      for (const t of before) if (!clean.includes(t)) albumDelta[t] = (albumDelta[t] || 0) - 1;
      if (album !== 'All' && before.includes(album) && !clean.includes(album)) pendingAlbumDropRef.current.add(id);
      else if (album !== 'All' && clean.includes(album)) pendingAlbumDropRef.current.delete(id);
    }
    setSelectedMedia((prev) => (prev && strById[prev.id] != null && prev.tags !== strById[prev.id] ? { ...prev, tags: strById[prev.id] } : prev));
    setUploadItems((list) => patchRowTags(list, strById));
    // The viewer also walks lists that are not the grid's: search results, a
    // folder's files, one photo on its own. Unpatched, the chips and the heart
    // there did not move, and the next tap started from the old tags.
    setServerSearch((found) => {
      if (!found) return found;
      const items = patchRowTags(found.items, strById);
      return items === found.items ? found : { ...found, items };
    });
    setViewerListOverride((list) => patchRowTags(list, strById));
    setViewerSoloItem((it) => (it && strById[it.id] != null && it.tags !== strById[it.id] ? { ...it, tags: strById[it.id] } : it));
    patchSparseTags(strById);
    if (newAlbums.length) {
      setGlobalAlbums((prev) => {
        const set = new Set(prev);
        let changed = false;
        for (const t of newAlbums) if (!set.has(t)) { set.add(t); changed = true; }
        return changed ? Array.from(set).sort() : prev;
      });
    }
    const deltas = Object.entries(albumDelta).filter(([, d]) => d !== 0);
    if (deltas.length) {
      setAlbumCounts((prev) => {
        const next = { ...prev };
        for (const [t, d] of deltas) next[t] = Math.max(0, (next[t] || 0) + d);
        return next;
      });
    }
    // Not looking through the viewer → the album grid can shed them now.
    if (album !== 'All' && !viewerActiveStore.get() && pendingAlbumDropRef.current.size) {
      const drop = new Set(pendingAlbumDropRef.current);
      pendingAlbumDropRef.current.clear();
      setUploadItems((list) => list.filter((it) => !drop.has(it.id)));
    }
  }, [displayById, patchSparseTags, viewerActiveStore]);

  /**
   * Merge `fields` into every local copy of ONE photo — the sparse pages, the
   * flat upload list, and the item the viewer is holding.
   *
   * Field-generic where applyTagsLocally is tag-specific, because a rotate
   * changes six things at once (angle, width, height, both thumbnail URLs,
   * blurhash, compressedUrl) and they have to land in the SAME render. Patching
   * them one at a time would show the new thumbnail in the old aspect for a
   * frame, which reads as a layout bug.
   */
  const patchMediaLocally = useCallback((mediaId, fields) => {
    if (!mediaId || !fields) return;
    const merge = (it) => (it && it.id === mediaId ? { ...it, ...fields } : it);

    const m = sparsePagesRef.current;
    if (m && m.size) {
      let touched = false;
      for (const [pageIdx, arr] of m) {
        if (!Array.isArray(arr) || !arr.some((it) => it && it.id === mediaId)) continue;
        m.set(pageIdx, arr.map(merge));
        markSparseDirty(pageIdx);
        touched = true;
      }
      if (touched) setSparseVersion((v) => v + 1);
    }

    setUploadItems((list) => (
      list.some((it) => it && it.id === mediaId) ? list.map(merge) : list
    ));
    setServerSearch((found) => (
      found && found.items.some((it) => it && it.id === mediaId) ? { ...found, items: found.items.map(merge) } : found
    ));
    setSelectedMedia((prev) => (prev && prev.id === mediaId ? { ...prev, ...fields } : prev));
  }, [markSparseDirty]);

  // One save at a time per photo, last tap wins (utils/vaultTags). Offline →
  // parked in the outbox, and the tags stand; rolled back only when the pond
  // says no for good, and never over a newer tap.
  const tagSinkRef = useRef(null);
  tagSinkRef.current = { api, applyTagsLocally };
  const tagWriterRef = useRef(null);
  if (tagWriterRef.current === null) {
    tagWriterRef.current = createTagWriter({
      send: async (id, tags, label) => {
        const r = await sendOrQueue(tagSinkRef.current.api, {
          method: 'put', path: `/media/${id}/tags`, body: { tags }, key: `tags:${id}`, label, replaces: true,
        });
        if (!r.queued && (!r.result || !r.result.success)) throw new Error(r.result?.error || 'rejected');
      },
      onRejected: (id, saved, label, err) => {
        console.error('[MediaGallery] Tag save failed, reverting:', err?.message);
        tagSinkRef.current.applyTagsLocally({ [id]: saved });
        if (label === 'tags') Alert.alert('Tags not saved', 'That change could not be saved and was reverted.');
      },
    });
  }

  // Commit ONE photo's tags OPTIMISTICALLY: local state instantly, the PUT in
  // the background.
  const commitTags = useCallback((mediaId, finalTags) => {
    if (!mediaId) return;
    const tags = Array.from(new Set(finalTags));
    const prevItem = displayById().get(mediaId);
    const before = prevItem ? tagsOf(prevItem) : (selectedMedia && selectedMedia.id === mediaId ? tagsOf(selectedMedia) : []);
    applyTagsLocally({ [mediaId]: tags }, { [mediaId]: before });
    tagWriterRef.current.write(mediaId, tags, before, 'tags');
  }, [selectedMedia, displayById, applyTagsLocally]);

  // The heart. Reads the photo's CURRENT tags from the gallery's own data (the
  // viewer hands over the page it holds, which may be a render behind), flips
  // Favourites, and commits through the same path as any other tag edit.
  const toggleFavourite = useCallback((target) => {
    gestureProbe.respond('viewer:favourite');
    const handed = target && target.id ? target : selectedMedia;
    if (!handed) return;
    const live = displayById().get(handed.id) || handed;
    const current = tagsOf(live);
    const next = current.includes('Favourites')
      ? current.filter((t) => t !== 'Favourites')
      : [...current, 'Favourites'];
    applyTagsLocally({ [handed.id]: next }, { [handed.id]: current });
    tagWriterRef.current.write(handed.id, next, current, 'favourite');
  }, [selectedMedia, displayById, applyTagsLocally]);

  // ── Bulk tags: the selection bar's "Tag" opens the SAME sheet ──────────
  // The sheet shows the tags every selected photo shares; each chip tap is a
  // whole-selection add or remove (non-destructive: a photo's other tags are
  // never touched), applied locally at once and sent as ONE bulk PUT.
  const [bulkTagsOpen, setBulkTagsOpen] = useState(false);
  const [bulkCommonTags, setBulkCommonTags] = useState([]);
  const bulkCommonTagsRef = useRef([]);
  bulkCommonTagsRef.current = bulkCommonTags;
  const bulkIdsRef = useRef([]);
  const bulkDirtyRef = useRef(false);
  // Files tab: items handed in from outside the grid (a folder's selection),
  // keyed by id so changeBulkTags can read/patch them without the grid's map.
  const externalBulkItemsRef = useRef(new Map());

  /**
   * ── Put photos in an album ────────────────────────────────────────────
   *
   * An album IS a registered tag on this pond (utils/albumPicker says why),
   * so filing is the same bulk write the tag sheet makes — and everything it
   * already does well comes along: the grid updates on the tap, the write
   * rides the offline queue, and a failure puts the tags back.
   *
   * What is different is the question. The tag sheet asks you to think in
   * tags; this asks "which album?", offers the ones you have, and makes a new
   * one from whatever you type — which is the thing Photos does and the thing
   * people actually want from a photo.
   */
  const [albumPickerFor, setAlbumPickerFor] = useState(null);
  const [albumPickerBusy, setAlbumPickerBusy] = useState(false);

  /**
   * The albums the picker offers: the real ones, with their counts.
   *
   * From the list the vault has already fetched — the picker must not make a
   * request of its own, or opening it on a slow pond shows an empty sheet
   * over a library that plainly has albums in it.
   */
  const albumNamesForPicker = useMemo(() => (globalAlbums || [])
    .filter((name) => typeof name === 'string' && name.trim())
    .map((name) => ({ name, count: Number(albumCounts?.[name]) || 0 })), [albumCounts, globalAlbums]);

  /**
   * ── New album, from the albums page ───────────────────────────────────
   *
   * Pick the photos, then name it — and the naming is the SAME sheet that
   * files a photo into an album anywhere else, so "new album" and "add to
   * album" are one flow with one answer rather than two that drift apart.
   *
   * Not Alert.prompt for the name, which is the obvious way and the wrong
   * one: Android does not have it, and this app has already been bitten by
   * exactly that (see AlbumActionsSheet's header, which moved its rename
   * inline for the same reason).
   *
   * Photos-first rather than name-first is also the only order that can work
   * here. An album exists on this pond because a photo carries its name as a
   * tag, so there is no empty album to make first — it is created by its
   * first filing, and the sheet says as much.
   */
  const [pickingForNewAlbum, setPickingForNewAlbum] = useState(false);
  const startNewAlbum = useCallback(() => setPickingForNewAlbum(true), []);

  /**
   * Share the selection OUTSIDE Turtle — the OS sheet.
   *
   * Hoisted out of the button so the button can ASK first: for anyone in
   * this pond the answer is a message, and that path leaves the photos
   * exactly where they are (see SendInTurtleSheet). This one is the other
   * answer, and it is the expensive one — every original is downloaded to
   * cache, handed over, and deleted again.
   */
  const shareSelectionOutside = useCallback(async () => {
    // Match native iOS Photos multi-share: download the selected
    // originals to cache, then present ONE share sheet with ALL of
    // them. expo-sharing can only take a single file (which forced
    // an N-sheet slog — one sheet per photo); react-native-share's
    // `urls` array hands the whole selection to a single OS sheet.
    if (bulkShareBusyRef.current) return; // ignore double-taps
    const selectedIds = Array.from(selectedGridItems);
    if (selectedIds.length === 0) return;
    bulkShareBusyRef.current = true;

    const local = []; // cached copies to clean up after sharing
    // Gather overlay while the originals download — the sheet only
    // appears once everything's ready, so it opens fully populated.
    setSharePrepLabel(selectedIds.length > 1 ? `Preparing ${selectedIds.length} photos…` : null);
    setSharePreparing(true);
    try {
      // Resolve each selected id → its media object. Start with what's
      // resident in the virtualized grid, then backfill anything the
      // LRU page cache has evicted (a photo selected, then scrolled
      // far past) from the server — so nothing silently drops.
      const _disp = uploadItemsForDragRef.current || [];
      const _byId = new Map();
      for (const di of _disp) if (di && di.id && !di.isSkeleton) _byId.set(di.id, di);
      let items = selectedIds.map((id) => _byId.get(id)).filter(Boolean);
      if (items.length < selectedIds.length) {
        const haveIds = new Set(items.map((it) => it.id));
        const missing = selectedIds.filter((id) => !haveIds.has(id));
        try {
          const resp = await api.post('/media/by-ids', { ids: missing });
          if (Array.isArray(resp?.items)) items = items.concat(resp.items);
        } catch (e) {
          console.warn('[MediaGallery] by-ids backfill failed:', e?.message || e);
        }
      }
      if (items.length === 0) {
        Alert.alert('Error', 'Could not prepare the selected items');
        return;
      }

      // Download originals in parallel batches of 4 → local file URIs.
      // Each download retries ONCE so a transient network blip on one
      // photo doesn't silently drop it from the batch.
      const downloadOne = async (item) => {
        const url = getFullUrl(item.rawUrl || item.url);
        // Default the extension by media TYPE so a video with no stored
        // filename isn't saved as ".jpg" — that makes iOS infer an image
        // UTI and share the wrong thing (or silently drop the video).
        const fallbackName = `shared_${item.id}${item.type === 'video' ? '.mp4' : '.jpg'}`;
        const safeName = (item.filename || fallbackName).replace(/[^\w.\-]/g, '_');
        // 'shared_' prefix + id: leaked copies get swept by the
        // cacheManager background sweep, and two items with the
        // same filename can't clobber each other's download.
        const dest = `${FileSystem.cacheDirectory}shared_${item.id}_${safeName}`;
        for (let attempt = 0; attempt < 2; attempt++) {
          try {
            const { uri } = await FileSystem.downloadAsync(url, dest);
            return { uri, item };
          } catch (e) {
            if (attempt === 1) {
              console.warn('[MediaGallery] download failed for', item.id, e?.message || e);
              return null;
            }
          }
        }
        return null;
      };
      for (let i = 0; i < items.length; i += 4) {
        const chunk = items.slice(i, i + 4);
        const got = await Promise.all(chunk.map(downloadOne));
        local.push(...got.filter(Boolean));
      }
      // Drop the overlay BEFORE presenting the sheet so the spinner
      // doesn't sit under the native share UI — and let it actually
      // leave the screen (two committed frames) before the native
      // presentation, which otherwise can be swallowed.
      setSharePreparing(false);
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));

      if (local.length === 0) {
        Alert.alert('Error', 'Could not prepare the selected items');
        return;
      }

      // Prefer ONE native share sheet for the whole selection via
      // react-native-share. We TRY it and only fall back to the
      // per-photo path if the native module is genuinely missing
      // (build predates the lib) — so a wrong native-probe can't
      // strand us on the slow path when the single sheet is usable.
      let singleSheetDone = false;
      const RNShare = getRNShare();
      if (RNShare) {
        try {
          // failOnCancel false → a user dismiss resolves quietly
          // (no throw), so cancelling does NOT trigger the fallback.
          // Multiple local file:// URIs → ONE OS sheet with all of them.
          await RNShare.open({
            urls: local.map((entry) => entry.uri),
            failOnCancel: false,
          });
          singleSheetDone = true;
        } catch (e) {
          // Native side unavailable at call time (getEnforcing throw)
          // or the sheet failed — fall through to per-photo below.
          console.warn('[MediaGallery] single-sheet share failed, falling back to per-photo:', e?.message || e);
        }
      } else if (local.length > 1) {
        // The ONLY reason a multi-select still prompts once-per-photo:
        // react-native-share's native module isn't in THIS build. It's
        // in package.json + autolinkable, so a fresh dev-client build
        // (EAS) enables the single sheet. Logged so the cause is obvious.
        console.warn('[MediaGallery] react-native-share native module missing from this build → per-photo fallback. Rebuild the dev client (eas build -p ios --profile development) to enable single-sheet multi-share.');
      }
      if (!singleSheetDone) {
        // Fallback: one expo-sharing sheet per photo. Works, just not
        // seamless. Present until a build includes react-native-share.
        for (const entry of local) {
          await Sharing.shareAsync(entry.uri, {
            UTI: entry.item.type === 'video' ? 'public.movie' : 'public.image',
            mimeType: entry.item.type === 'video' ? 'video/mp4' : 'image/jpeg',
            dialogTitle: local.length > 1 ? `Share (${local.indexOf(entry) + 1} of ${local.length})` : 'Share',
          });
        }
      }
    } catch (error) {
      // A real failure (not a dismiss) — worth a line, not an alert.
      console.warn('[MediaGallery] bulk share failed:', error?.message || error);
    } finally {
      bulkShareBusyRef.current = false;
      setSharePreparing(false);
      setSharePrepLabel(null);
      // Delete the cached copies we downloaded just for the share
      // sheet — otherwise every bulk share leaks originals to disk.
      for (const entry of local) {
        try { await FileSystem.deleteAsync(entry.uri, { idempotent: true }); } catch (e) { /* ignore */ }
      }
    }
  }, [api, getFullUrl]);

  // ── Send in Turtle ────────────────────────────────────────────────────────
  // Which ids the sheet is holding (null = shut), and who it is mid-send to.
  const [sendInTurtleIds, setSendInTurtleIds] = useState(null);
  const [sendingTo, setSendingTo] = useState(null);
  const pondPeople = usePondPeople();
  const myUserId = useMyUserId();
  // Everyone but me. `useMyUserId` is null until /me answers, and that is "do
  // not know yet" rather than "nobody" — so nothing is filtered out until it
  // does, which is better than briefly hiding a real person.
  const sendablePeople = useMemo(
    () => Array.from(pondPeople.values()).filter((p) => p && p.userId && p.userId !== myUserId),
    [pondPeople, myUserId],
  );

  const openSendInTurtle = useCallback((ids) => {
    const list = (ids || []).filter(Boolean);
    if (list.length === 0) return;
    setSendInTurtleIds(list);
  }, []);

  /**
   * Post the held photos to one person.
   *
   * In batches of six because that is what a message holds
   * (MAX_MESSAGE_ATTACHMENTS) — seven photos arrive as two messages, which the
   * sheet says BEFORE you tap, rather than six arriving and one disappearing.
   * Sequential, not parallel: they are a conversation, and six-then-one reads
   * wrong if the one wins the race.
   */
  const sendInTurtle = useCallback(async (person) => {
    const ids = sendInTurtleIds || [];
    if (!person?.userId || ids.length === 0) return;
    setSendingTo(person.userId);
    try {
      for (let i = 0; i < ids.length; i += MAX_MESSAGE_ATTACHMENTS) {
        const batch = ids.slice(i, i + MAX_MESSAGE_ATTACHMENTS);
        // No words: a photo IS a message here, and the thread is where you say
        // something about it.
        await api.post(`/messages/${encodeURIComponent(person.userId)}`, {
          content: '',
          attachments: toAttachments(batch),
        });
      }
      notifyHaptic('success');
      setSendInTurtleIds(null);
      // The job is done, so the selection that fed it goes too.
      leaveSelectMode();
    } catch (e) {
      notifyHaptic('error');
      Alert.alert(
        'Not sent',
        `Could not send to ${person.name || 'them'}. ${e?.message || 'Try again in a moment.'}`,
      );
    } finally {
      setSendingTo(null);
    }
  }, [api, sendInTurtleIds, leaveSelectMode]);

  /**
   * The sheet itself, written once and MOUNTED TWICE.
   *
   * It is raised from two places that cannot share one mount: the grid's
   * selection bar, and the share chooser inside the viewer — and the viewer is
   * a Modal, its own native window, which nothing in the screen's tree can
   * draw over at any zIndex. A single root-level copy therefore opened
   * UNDERNEATH the photo or video it was about to send (Mark, 2026-11-18).
   *
   * So both hosts get a copy and `shown` decides which one is real. The state
   * behind them is one set of values, so it makes no difference to the sheet
   * which copy the user is looking at.
   */
  const renderSendInTurtleSheet = (shown) => (
    <SendInTurtleSheet
      visible={shown && !!sendInTurtleIds}
      people={sendablePeople}
      count={(sendInTurtleIds || []).length}
      busyFor={sendingTo}
      onClose={() => { if (!sendingTo) setSendInTurtleIds(null); }}
      onSend={sendInTurtle}
      bottomInset={Math.max(tabBarH, insets.bottom)}
      theme={theme}
    />
  );

  // Was the picker opened on the GRID's selection, or on items handed in from
  // somewhere else (the viewer, the Files tab)? Only the grid has a selection
  // to clear afterwards, which is the one thing the two tag paths below do
  // differently — see closeBulkTags.
  const albumPickerIsSelectionRef = useRef(false);

  const openAlbumPickerFor = useCallback((items) => {
    const list = (items || []).filter(Boolean);
    if (list.length === 0) return;
    albumPickerIsSelectionRef.current = false;
    setAlbumPickerFor(list);
  }, []);

  /** The grid's selection, by the same door. */
  const openAlbumPickerForSelection = useCallback(() => {
    const ids = Array.from(selectedGridItemsRef.current || []);
    if (ids.length === 0) return;
    const byId = displayById();
    openAlbumPickerFor(ids.map((id) => byId.get(id)).filter(Boolean));
    albumPickerIsSelectionRef.current = true;
  }, [displayById, openAlbumPickerFor]);

  const closeAlbumPicker = useCallback(() => {
    setAlbumPickerFor(null);
    setAlbumPickerBusy(false);
  }, []);

  const addToAlbum = useCallback(async (name) => {
    const items = albumPickerFor || [];
    // Only the GRID's selection has a bar to put away. Filing one photo from
    // the viewer never raised one.
    const fromSelection = albumPickerIsSelectionRef.current;
    const add = tagsToAdd(name, commonAlbums(items, tagsOf));
    // Everything already in it: nothing to write, and nothing to invalidate.
    // Still a finished errand, though — the photos ARE in that album, which
    // is what you asked for, so the selection ends the same way it would have
    // if a write had been needed. Anything else looks like the tap missed.
    if (items.length === 0 || add.length === 0) {
      closeAlbumPicker();
      if (fromSelection) leaveSelectMode();
      return;
    }
    const ids = items.map((it) => it.id);
    const snapshot = {};
    const tagsById = {};
    for (const it of items) {
      const before = tagsOf(it);
      snapshot[it.id] = before;
      tagsById[it.id] = before.includes(add[0]) ? before : [...before, add[0]];
    }
    // On screen first — the photo is in the album the moment you tap it.
    applyTagsLocally(tagsById, snapshot);
    setAlbumPickerBusy(true);
    try {
      const r = await sendOrQueue(api, {
        method: 'put',
        path: '/media/tags/bulk',
        body: { ids, add, remove: [] },
        label: `Add to ${add[0]}`,
      });
      if (!r.queued && (!r.result || !r.result.success)) {
        throw new Error(r.result?.error || 'album write failed');
      }
      // The ALBUM list is what changed shape: a new album exists, or an
      // existing one has a different count and a different cover. The pond
      // drops its own album cache on a tag write, so asking again now is what
      // makes the album appear without a pull-to-refresh.
      if (!r.queued) fetchAlbums();
      // Filed. The bar goes with the errand that raised it — left up over a
      // grid whose rows have just moved, it is a bar you have to dismiss to
      // find out whether anything happened.
      if (fromSelection) leaveSelectMode();
    } catch (e) {
      // NOT cleared here, deliberately: nothing was filed, and the selection
      // is the only thing standing between you and picking all of them again.
      console.warn('[MediaGallery] album add failed:', e?.message || e);
      applyTagsLocally(snapshot, tagsById);
      Alert.alert('Not added', `Could not put ${ids.length === 1 ? 'that photo' : 'those photos'} in “${add[0]}”.`);
    } finally {
      closeAlbumPicker();
    }
  }, [albumPickerFor, api, applyTagsLocally, closeAlbumPicker, fetchAlbums, leaveSelectMode]);

  const openBulkTags = useCallback(() => {
    const ids = Array.from(selectedGridItemsRef.current || []);
    if (ids.length === 0) return;
    const byId = displayById();
    let common = null;
    for (const id of ids) {
      const it = byId.get(id);
      if (!it) continue;
      const t = tagsOf(it);
      common = common === null ? [...t] : common.filter((x) => t.includes(x));
    }
    bulkIdsRef.current = ids;
    bulkDirtyRef.current = false;
    setBulkCommonTags(common || []);
    setBulkTagsOpen(true);
  }, [displayById]);

  // Files tab: the same sheet for a selection that lives outside the grid.
  const openBulkTagsFor = useCallback((items) => {
    const list = (items || []).filter(Boolean);
    if (list.length === 0) return;
    let common = null;
    for (const it of list) {
      const t = tagsOf(it);
      common = common === null ? [...t] : common.filter((x) => t.includes(x));
    }
    externalBulkItemsRef.current = new Map(list.map((it) => [it.id, it]));
    bulkIdsRef.current = list.map((it) => it.id);
    bulkDirtyRef.current = false;
    setBulkCommonTags(common || []);
    setBulkTagsOpen(true);
  }, []);

  /**
   * The album picker's way through to the full tag editor.
   *
   * The selection bar has one filing key now, and this is the rest of what it
   * used to offer: taking a tag OFF, or putting several on, for the same items
   * the picker is already holding. The picker closes first — two sheets at once
   * is two scrims and no way back to the one underneath.
   *
   * Which door depends on where the picker was opened from, because that is
   * what decides whether there is a grid selection to clear when the tags
   * sheet closes (closeBulkTags reads it off externalBulkItemsRef, which only
   * openBulkTagsFor fills).
   */
  const editTagsFromAlbumPicker = useCallback(() => {
    const items = albumPickerFor || [];
    const fromSelection = albumPickerIsSelectionRef.current;
    closeAlbumPicker();
    if (fromSelection) openBulkTags();
    else openBulkTagsFor(items);
  }, [albumPickerFor, closeAlbumPicker, openBulkTags, openBulkTagsFor]);

  const changeBulkTags = useCallback((next) => {
    const prev = bulkCommonTagsRef.current;
    const add = next.filter((t) => !prev.includes(t));
    const remove = prev.filter((t) => !next.includes(t));
    if (add.length === 0 && remove.length === 0) return;
    setBulkCommonTags(next);
    bulkCommonTagsRef.current = next; // a second chip can be tapped before the render
    bulkDirtyRef.current = true;
    const ids = bulkIdsRef.current;
    const grid = displayById();
    const byId = externalBulkItemsRef.current.size
      ? { get: (id) => externalBulkItemsRef.current.get(id) || grid.get(id) }
      : grid;
    const tagsById = {};
    const snapshot = {};
    for (const id of ids) {
      const it = byId.get(id);
      if (!it) continue;
      const before = tagsOf(it);
      let t = [...before];
      for (const a of add) if (!t.includes(a)) t.push(a);
      if (remove.length) t = t.filter((x) => !remove.includes(x));
      tagsById[id] = t;
      snapshot[id] = before;
    }
    // A folder's selection is not in the grid, so its own copies move too:
    // the next chip adds to these tags, not to the ones the sheet opened with.
    const patchExternal = (tags) => {
      for (const [id, t] of Object.entries(tags)) {
        const it = externalBulkItemsRef.current.get(id);
        if (it) externalBulkItemsRef.current.set(id, { ...it, tags: JSON.stringify(t) });
      }
    };
    patchExternal(tagsById);
    applyTagsLocally(tagsById, snapshot);
    (async () => {
      try {
        const r = await sendOrQueue(api, { method: 'put', path: '/media/tags/bulk', body: { ids, add, remove }, label: 'bulk tags' });
        if (!r.queued && (!r.result || !r.result.success)) throw new Error(r.result?.error || 'bulk tag route unavailable');
      } catch (e) {
        try {
          const entries = Object.entries(tagsById);
          for (let i = 0; i < entries.length; i += 6) {
            await Promise.all(entries.slice(i, i + 6).map(([id, tags]) =>
              sendOrQueue(api, { method: 'put', path: `/media/${id}/tags`, body: { tags }, key: `tags:${id}`, label: 'tags' })
            ));
          }
        } catch (e2) {
          console.error('[MediaGallery] Bulk tag save failed, reverting:', e2?.message);
          patchExternal(snapshot);
          applyTagsLocally(snapshot, tagsById);
          Alert.alert('Tags not saved', 'The bulk tag update failed and was reverted.');
        }
      }
    })();
  }, [api, displayById, applyTagsLocally]);

  const closeBulkTags = useCallback(() => {
    const wasExternal = externalBulkItemsRef.current.size > 0;
    setBulkTagsOpen(false);
    externalBulkItemsRef.current = new Map();
    // Tags were changed → the job is done, leave select mode (as Save did).
    // Nothing changed → the selection stays for the next action.
    if (bulkDirtyRef.current) {
      // The external (Files-tab) path has no grid selection to clear.
      if (!wasExternal) leaveSelectMode();
    }
  }, [leaveSelectMode]);

  // Helper to construct a full MEDIA url. Built off the media origin (HTTP/2 when
  // the device can reach + trust :3443, probed in ServerContext; else the plain
  // http origin), so the grid's many small thumbnail GETs can multiplex over one
  // HTTP/2 stream when available. Falls back to getBaseUrl if an older provider
  // doesn't expose getMediaBaseUrl yet.
  const getFullUrl = useCallback((path) => {
    const base = (getMediaBaseUrl ? getMediaBaseUrl() : getBaseUrl());
    const baseUrl = base.replace(/\/api$/, '');
    return `${baseUrl}${path}`;
  }, [getMediaBaseUrl, getBaseUrl]);

  /**
   * Hand a finished sticker to the OS share sheet.
   *
   * Its own path rather than doShare's, because a sticker is not a photo being
   * shared at a chosen quality: there is exactly one tier (the cutout itself),
   * it's a few dozen kB, and the FORMAT IS THE POINT — `public.png` is what
   * carries the transparency through to Messages and WhatsApp. Handing the sheet
   * `public.image`/`image/jpeg`, as the photo path does, is how a cutout arrives
   * in a white box.
   */
  const shareSticker = useCallback(async (item) => {
    const src = item?.rawUrl || item?.url;
    if (!src) return;
    let localUri = null;
    try {
      const safeName = (item.filename || `sticker_${item.id}.png`).replace(/[^\w.\-]/g, '_');
      localUri = `${FileSystem.cacheDirectory}sticker_${safeName}`;
      const { uri } = await FileSystem.downloadAsync(getFullUrl(src), localUri);
      if (!(await Sharing.isAvailableAsync())) {
        Alert.alert('Error', 'Sharing is not available on this device');
        return;
      }
      // Let the alert that offered this actually leave the screen first;
      // presenting in the same tick as a teardown is how the sheet silently
      // never appears.
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      await Sharing.shareAsync(uri, { UTI: 'public.png', mimeType: 'image/png' });
    } catch (e) {
      console.error('[MediaGallery] Sticker share error:', e);
      Alert.alert('Error', 'Could not share this sticker.');
    } finally {
      // The cached copy existed only to feed the sheet. The sticker itself is
      // safe in the vault.
      if (localUri) {
        try { await FileSystem.deleteAsync(localUri, { idempotent: true }); } catch (e) { /* ignore */ }
      }
    }
  }, [getFullUrl]);

  /**
   * Put a finished sticker in the phone's own photo library.
   *
   * WHAT THIS IS AND IS NOT. iOS has no public way to add to the Messages
   * STICKER DRAWER — that drawer is fed by an iMessage sticker-pack extension,
   * which is native code and an App Store submission, not something an app can
   * write into at runtime. What IS open is the photo library, and on iOS 17+
   * that is the same door Apple's own flow uses: a transparent PNG in Photos
   * can be lifted into a sticker by touching and holding the subject.
   *
   * So this saves the cutout, with its transparency intact, where the phone can
   * get at it. Sharing (above) remains the direct route into a conversation.
   */
  const saveStickerToPhotos = useCallback(async (item) => {
    const src = item?.rawUrl || item?.url;
    if (!src) return;
    let localUri = null;
    try {
      const { status } = await MediaLibrary.requestPermissionsAsync();
      if (status !== 'granted') {
        Alert.alert(
          'Photos access needed',
          'Allow access to your photo library to save stickers to it.',
        );
        return;
      }
      // Downloaded under a .png name on purpose: the library infers the type
      // from the extension, and a sticker saved as anything else loses the
      // transparency that is the whole point of it.
      const safeName = (item.filename || `sticker_${item.id}.png`).replace(/[^\w.\-]/g, '_');
      localUri = `${FileSystem.cacheDirectory}save_${safeName.endsWith('.png') ? safeName : `${safeName}.png`}`;
      const { uri } = await FileSystem.downloadAsync(getFullUrl(src), localUri);
      await MediaLibrary.saveToLibraryAsync(uri);
      notifyHaptic();
      Alert.alert(
        'Saved to Photos',
        'Touch and hold the subject in Photos to lift it out as a sticker, or send it straight from here.',
      );
    } catch (e) {
      console.error('[MediaGallery] Sticker save error:', e);
      Alert.alert('Error', 'Could not save this sticker to your photos.');
    } finally {
      if (localUri) {
        try { await FileSystem.deleteAsync(localUri, { idempotent: true }); } catch (err) { /* ignore */ }
      }
    }
  }, [getFullUrl]);

  /**
   * The editor saved a NEW item (a markup copy, or a sticker) rather than
   * changing the photo it was opened on — see ImageEditor's header for why those
   * two tools can't be in-place the way rotate is.
   *
   * So this can't patch a row: it refetches the loaded window, which is the one
   * refresh that doesn't collapse a deep-scrolled grid or yank the open viewer's
   * pager. The alert is there because the result is NOT what the viewer is still
   * showing — without it a save looks like it did nothing.
   */
  const handleEditorCreated = useCallback((item, { kind: editKind } = {}) => {
    softReloadGallery();
    if (editKind === 'sticker') {
      Alert.alert(
        'Sticker saved',
        'It\'s in your vault under the "sticker" tag. Save it to Photos to use it as a phone sticker, or send it as a PNG and it keeps its transparent background.',
        [
          { text: 'Done', style: 'cancel' },
          { text: 'Save to Photos', onPress: () => saveStickerToPhotos(item) },
          { text: 'Share', onPress: () => shareSticker(item) },
        ],
      );
      return;
    }
    Alert.alert('Saved a copy', 'Your drawing was saved as a new photo. The original is untouched.');
  }, [softReloadGallery, shareSticker, saveStickerToPhotos]);

  // Warm expo-image's cache for the loaded pages immediately around the
  // viewport (±1 page ≈ the current screen + its neighbours). Called as pages
  // land and on every rAF-throttled scroll frame; the per-page `prefetched`
  // set makes repeat calls O(1) no-ops, so it's safe to fire often. Only pages
  // that already have metadata are warmed — during a fast fling the pages
  // ahead aren't loaded yet, so nothing is wasted until the fling decelerates
  // onto a loaded region (exactly the "load when it slows down" behaviour).
  // Matches GridItem's smUrl (getFullUrl(thumbnailUrl || url)) so the warmed
  // bytes are the exact ones each cell will request → instant paint.
  const prefetchNearbyThumbs = useCallback(() => {
    if (!virtualEnabledRef.current) return;
    const center = sparseCenterRef.current;
    const urls = [];
    for (let p = center - 1; p <= center + 1; p++) {
      if (p < 0 || sparseThumbsPrefetchedRef.current.has(p)) continue;
      const page = sparsePagesRef.current.get(p);
      if (!page) continue; // not loaded yet — warmed later, on its land
      sparseThumbsPrefetchedRef.current.add(p);
      for (const it of page) {
        // Must go through rotatedUrl for the SAME reason the comment above
        // says "matches GridItem's smUrl": warming a URL without the rotation
        // token would fill the cache with an entry no cell ever requests.
        const u = it && rotatedUrl(getFullUrl, it, it.thumbnailUrl || it.url);
        if (u) urls.push(u);
      }
    }
    if (urls.length) Image.prefetch(urls, { cachePolicy: 'memory-disk' }).catch(() => {});
  }, [getFullUrl]);
  // Late-bind so the sparse loader / scroll handler (defined above getFullUrl)
  // can call the latest implementation without a declaration-order cycle.
  prefetchThumbsRef.current = prefetchNearbyThumbs;

  // Share quality chooser. `shareChooser` holds the media snapshot whose
  // share sheet we're about to offer (null = closed). `sharePreparing` shows
  // the "gathering full-resolution data" overlay while the original downloads.
  const [shareChooser, setShareChooser] = useState(null);
  const [sharePreparing, setSharePreparing] = useState(false);
  // Label for the gather overlay — the single full-res share and the bulk share
  // want different copy ("full-resolution image" vs "8 photos"). null = default.
  const [sharePrepLabel, setSharePrepLabel] = useState(null);
  // 0..1 while a share download reports progress (videos are big enough that a
  // bare spinner reads as "hung"); null = indeterminate.
  const [shareProgress, setShareProgress] = useState(null);
  // Cancel handle for the in-flight share download, so the overlay's Cancel
  // button can abort a multi-hundred-MB video pull instead of stranding the user.
  const shareCancelRef = useRef(null);

  // Full-resolution PREFETCH for sharing. The OS share sheet can only be handed
  // a file that ALREADY EXISTS on disk — there's no way to present the sheet
  // first and fill the attachment in afterwards (that needs a native
  // UIActivityItemProvider). So "instant sheet" is bought by starting the
  // download EARLIER: tapping share on a photo is the intent signal, so the
  // original starts pulling the moment the quality chooser opens, in the
  // background, while the user is still reading the two options. By the time
  // "Full resolution" is tapped the bytes are usually already down and the
  // sheet opens with no gather overlay at all.
  //
  // Map: media id → { promise, uri, failed }. The entry survives the share so a
  // second share of the same photo is instant; the file itself is swept by
  // sweepTransientCaches (the `full_` prefix) on unmount/background.
  const fullShareCacheRef = useRef(new Map());
  const prefetchFullForShare = useCallback((media) => {
    if (!media) return null;
    const key = media.id ?? media.rawUrl ?? media.url;
    if (!key) return null;
    const cache = fullShareCacheRef.current;
    const hit = cache.get(key);
    if (hit && !hit.failed) return hit;
    // Extension by media TYPE when the row has no filename: a video saved as
    // ".jpg" makes iOS infer an image UTI and silently drop it from the sheet.
    const fallbackName = `shared_media_${media.id || 'item'}${media.type === 'video' ? '.mp4' : '.jpg'}`;
    const safeName = (media.filename || fallbackName).replace(/[^\w.\-]/g, '_');
    const localUri = `${FileSystem.cacheDirectory}full_${safeName}`;
    const entry = { uri: null, failed: false, promise: null, localUri, cancelled: false };
    // Resumable (not downloadAsync) purely for the progress callback — a video
    // original is tens/hundreds of MB, and a spinner with no percentage is
    // indistinguishable from a hang. The overlay's Cancel calls entry.cancel().
    const task = FileSystem.createDownloadResumable(
      getFullUrl(media.rawUrl || media.url),
      localUri,
      {},
      ({ totalBytesWritten, totalBytesExpectedToWrite }) => {
        // ONLY while this exact download is the one the overlay is waiting on.
        // A background warm-up must not re-render this 6000-line component on
        // every progress tick. Whole percent steps only, same reason.
        if (shareCancelRef.current !== entry.cancel || totalBytesExpectedToWrite <= 0) return;
        const pct = Math.min(1, totalBytesWritten / totalBytesExpectedToWrite);
        setShareProgress((prev) => (prev != null && Math.abs(pct - prev) < 0.01 && pct < 1 ? prev : pct));
      },
    );
    entry.cancel = async () => {
      entry.cancelled = true;
      entry.failed = true;
      try { await task.cancelAsync(); } catch (e) { /* already finished */ }
      cache.delete(key); // a cancelled entry must not be reused as a "hit"
      try { await FileSystem.deleteAsync(localUri, { idempotent: true }); } catch (e) { /* ignore */ }
    };
    // Resolves to null instead of rejecting: nothing awaits this when the user
    // backs out of the chooser, and an unawaited rejection is a redbox.
    entry.promise = task.downloadAsync()
      .then((res) => {
        // downloadAsync does NOT throw on 4xx/5xx — it writes the error body to
        // disk. Sharing that hands the OS a few bytes of JSON named ".mp4".
        if (!res || (res.status && res.status >= 400)) {
          throw new Error(`HTTP ${res?.status} for ${media.rawUrl || media.url}`);
        }
        entry.uri = res.uri;
        return res.uri;
      })
      .catch((e) => {
        if (!entry.cancelled) console.warn('[MediaGallery] Full-res share prefetch failed:', e?.message || e);
        entry.failed = true;
        return null;
      });
    cache.set(key, entry);
    return entry;
  }, [getFullUrl]);

  // Download a media item at the chosen quality and hand it to the OS share
  // sheet. 'regular' uses the compressed tier the viewer already shows (small,
  // usually already cached → instant); 'full' reuses the chooser's background
  // prefetch — already finished means the sheet opens with NO overlay, still
  // in flight means we await that same download (never a second one) behind the
  // gather overlay, which is dismissed BEFORE the native sheet appears.
  const doShare = useCallback(async (media, quality) => {
    if (!media) return;
    const isFull = quality === 'full';
    let localUri = null; // tracked so we can delete the cached copy afterward
    let uri = null;
    try {
      if (isFull) {
        // Joins the in-flight prefetch, or starts one now (videos, which skip
        // the chooser, land here).
        const entry = prefetchFullForShare(media);
        if (entry?.uri) {
          uri = entry.uri;
        } else if (entry) {
          setSharePrepLabel(media.type === 'video' ? 'Preparing video…' : null);
          setShareProgress(0);
          shareCancelRef.current = entry.cancel || null;
          setSharePreparing(true);
          uri = await entry.promise;
          shareCancelRef.current = null;
          setSharePreparing(false);
          setShareProgress(null);
          setSharePrepLabel(null);
          if (entry.cancelled) return;      // user aborted — no sheet, no alert
          if (!uri) {                        // download genuinely failed
            Alert.alert('Error', 'Could not download this item to share.');
            return;
          }
        }
        localUri = uri;
      }

      if (!uri) {
        // 'regular', or the prefetch failed — download the chosen tier now.
        const srcPath = isFull
          ? (media.rawUrl || media.url)
          : (media.compressedUrl || media.thumbnailLgUrl || media.rawUrl || media.url);
        const url = getFullUrl(srcPath);
        const safeName = (media.filename || `shared_media_${media.id || 'item'}.jpg`)
          .replace(/[^\w.\-]/g, '_');
        localUri = `${FileSystem.cacheDirectory}${isFull ? 'full_' : 'reg_'}${safeName}`;
        if (isFull) setSharePreparing(true);
        ({ uri } = await FileSystem.downloadAsync(url, localUri));
        // Hide the gather overlay before presenting the OS sheet so the spinner
        // doesn't sit underneath it for the whole share interaction.
        if (isFull) setSharePreparing(false);
      }

      if (await Sharing.isAvailableAsync()) {
        // Let the gather overlay actually leave the screen first. It's an
        // in-tree View (not a Modal — see below), so one committed frame is
        // enough; presenting in the same tick as a teardown is how the sheet
        // used to silently never appear.
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        await Sharing.shareAsync(uri, {
          UTI: media.type === 'video' ? 'public.movie' : 'public.image',
          mimeType: media.type === 'video' ? 'video/mp4' : 'image/jpeg',
        });
      } else {
        Alert.alert('Error', 'Sharing is not available on this device');
      }
    } catch (error) {
      console.error('[MediaGallery] Share error:', error);
      Alert.alert('Error', 'Could not share this item.');
    } finally {
      if (isFull) {
        setSharePreparing(false);
        setShareProgress(null);
        setSharePrepLabel(null);
        shareCancelRef.current = null;
      }
      // The cached copy existed only to feed the share sheet — drop it now so
      // shares don't pile up GBs of duplicates in the cache directory. The
      // prefetch entry goes with it: keeping a uri that points at a deleted
      // file would make the NEXT share of this photo hand the sheet nothing.
      if (localUri) {
        const key = media.id ?? media.rawUrl ?? media.url;
        if (key) fullShareCacheRef.current.delete(key);
        try { await FileSystem.deleteAsync(localUri, { idempotent: true }); } catch (e) { /* ignore */ }
      }
    }
  }, [getFullUrl, prefetchFullForShare]);

  // ── Sharing a LINK instead of the bytes ───────────────────────────────────
  // The counterpart to doShare. Nothing leaves the phone: the server mints a
  // capability URL, and the recipient's chat app unfurls it into a preview —
  // a playing video, for a video. What this has to get right is the WAITING:
  // an unfurler caches whatever it finds on first sight, so the URL must not
  // reach the share sheet until the server's MP4 exists. See
  // services/mediaShareLinks.js.
  //
  // Warned once per session, not per share: a tailnet-only link is invisible
  // to everyone outside the tailnet, and there is no way to discover that from
  // the link itself — but someone deliberately sending to a family device
  // shouldn't have to dismiss the same alert every time.
  const tailnetWarnedRef = useRef(false);
  const doShareLink = useCallback(async (media) => {
    if (!media) return;
    const isVideo = media.type === 'video';
    let cancelled = false;
    try {
      setSharePrepLabel(isVideo ? 'Making it play in chat…' : 'Making a link…');
      setShareProgress(null);
      shareCancelRef.current = () => { cancelled = true; };
      setSharePreparing(true);

      const share = await prepareShareLink(api, media.id, {
        onProgress: (p) => setShareProgress(p),
        isCancelled: () => cancelled,
      });

      setSharePreparing(false);
      setShareProgress(null);
      setSharePrepLabel(null);
      shareCancelRef.current = null;
      if (cancelled || share.cancelled) return;

      // Both of these are "the link works, but not the way you'd assume".
      // Neither is a failure worth throwing away the work over, so each asks
      // rather than deciding.
      if (share.prepareFailed) {
        const send = await confirmAsync(
          'It won’t play inline',
          isVideo
            ? 'This video couldn’t be converted, so chat apps will show a link instead of a player. It still opens fine in a browser.'
            : 'This link still works, but it may show without a preview.',
          'Send anyway',
        );
        if (!send) return;
      }
      if (share.reach === 'tailnet' && !tailnetWarnedRef.current) {
        tailnetWarnedRef.current = true;
        const send = await confirmAsync(
          'Only works on your Tailscale network',
          'Turtle can’t see a public address right now, so anyone outside your tailnet will get a dead link. Turn on Tailscale Funnel to send this to the world.',
          'Send anyway',
        );
        if (!send) return;
      }

      // Same iOS trap the file path documents below: dismissing an overlay and
      // presenting the share sheet in one tick means the sheet never appears.
      // Let the overlay's removal commit first.
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      // iOS treats `url` as a first-class URL item, which is what makes
      // Messages insert it as a rich link. Android's sheet only reads
      // `message`, so the URL goes there instead — sending both on iOS
      // duplicates it in the bubble.
      await RNShareSheet.share(
        Platform.OS === 'ios'
          ? { url: share.url }
          : { message: share.url },
      );
    } catch (error) {
      console.error('[MediaGallery] Share-link error:', error);
      Alert.alert('Error', 'Could not create a link for this item.');
    } finally {
      setSharePreparing(false);
      setShareProgress(null);
      setSharePrepLabel(null);
      shareCancelRef.current = null;
    }
  }, [api]);

  // Tapping share opens the chooser — for videos too, now. They used to skip
  // straight to downloading the original, which is why the only thing a video
  // share could ever be was a multi-hundred-megabyte upload from the phone.
  // The chooser also doubles as the intent signal that starts pulling a
  // photo's original in the background while the options are being read.
  const handleShare = useCallback((target) => {
    const item = target && target.id ? target : selectedMedia;
    if (!item) return;
    setShareChooser(item);
    // Videos have no compressed tier to choose between, and their warm-up is
    // already handled by the dwell effect below — no point starting a second.
    if (item.type !== 'video') prefetchFullForShare(item);
  }, [selectedMedia, prefetchFullForShare]);

  // INSTANT-SHEET WARM-UP FOR VIDEOS.
  // The OS sheet can only be handed a file that already exists on disk, so
  // "instant" is always bought by starting the download earlier. Photos buy it
  // with the quality chooser (the original pulls while the user reads the two
  // options). A video has no compressed tier and no chooser, so the only
  // earlier signal is "the user is sitting on this video" — after a 1.2s dwell
  // we HEAD the original and, if it's a normal clip (<= 60MB), pull it in the
  // background. Tapping Share then finds the bytes already down and the sheet
  // opens with no overlay at all. Bigger files are left alone (a 500MB
  // speculative download on cellular is worse than a progress bar) — those
  // still download on demand behind the overlay, with a Cancel.
  // Swiping away cancels a warm-up the user never asked for.
  //
  // Keyed on a FIELD SNAPSHOT, not on selectedMedia itself: tagging or
  // favouriting the open video replaces that object, and re-running the effect
  // on it would cancel and re-issue the very download we're warming.
  const warmVideoTarget = useMemo(() => (
    selectedMedia?.type === 'video'
      ? {
          id: selectedMedia.id,
          type: 'video',
          rawUrl: selectedMedia.rawUrl,
          url: selectedMedia.url,
          filename: selectedMedia.filename,
        }
      : null
  ), [selectedMedia?.id, selectedMedia?.type, selectedMedia?.rawUrl, selectedMedia?.url, selectedMedia?.filename]);
  useEffect(() => {
    const media = warmVideoTarget;
    if (!media) return undefined;
    const key = media.id ?? media.rawUrl ?? media.url;
    if (!key || fullShareCacheRef.current.has(key)) return undefined;
    let cancelled = false;
    let started = null;
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(getFullUrl(media.rawUrl || media.url), { method: 'HEAD' });
        const len = Number(res.headers.get('content-length') || 0);
        if (cancelled || !res.ok || !len || len > VIDEO_SHARE_WARM_MAX_BYTES) return;
        started = prefetchFullForShare(media);
        if (cancelled) started?.cancel?.();
      } catch (e) {
        // Offline, or HEAD not answered — the on-demand path still works.
      }
    }, 1200);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      // Leave it alone if a share is actively awaiting this very download.
      if (started && !started.uri && shareCancelRef.current !== started.cancel) started.cancel?.();
    };
  }, [warmVideoTarget, getFullUrl, prefetchFullForShare]);


  // === GARBAGE COLLECTION ===
  // Leaving the gallery sweeps the throwaway temp dirs, leaked share files and
  // the RAM cache (the persistent disk cache is governed separately, on app
  // background — see utils/cacheManager). Centralized so there's one source of
  // truth for what's safe to delete.
  useEffect(() => {
    return () => { sweepTransientCaches(); };
  }, []);

  // Preload images for smoother scrolling
  const preloadThumbnails = useCallback((items) => {
    items.forEach(item => {
      if (item.thumbnailUrl) {
        const url = getFullUrl(item.thumbnailUrl);
        Image.prefetch(url).catch(() => {
          // Silently fail prefetch errors
        });
      }
    });
  }, [getFullUrl]);

  // Preload the first screenfuls ONCE per session. This used to re-run on
  // every currentItems change — every pagination append re-queued 150 native
  // prefetch calls for thumbnails the grid had long since cached, contending
  // bandwidth with the cells actually on screen.
  const prefetchedOnceRef = useRef(false);
  useEffect(() => {
    if (prefetchedOnceRef.current || currentItems.length === 0) return;
    prefetchedOnceRef.current = true;
    preloadThumbnails(currentItems.slice(0, 30));
  }, [currentItems, preloadThumbnails]);

  // Render grid item using memoized component
  // === RENDERERS ===
  // ONE ROW OF THE GRID, for its scroller (PhotoGrid/WindowedGrid), which asks
  // for each row it has mounted every time it renders. This function changes
  // identity when anything a row shows does (the photos, the selection, the
  // column count), and that is what has the scroller ask again. A row whose
  // own props did not move is then skipped by GridRow's memo, and a tile whose
  // own props did not move by GridItem's: a selection change renders the tiles
  // whose tick moved, a landed page the tiles whose photo arrived.
  //   • `slot` is the row's recycled React key; `top` and `rowHeight` are
  //     where it stands and how tall. The scroller's arithmetic, passed on.
  //   • The per-cell counter-flip lives on a wrapper View inside the row
  //     (PhotoGrid/GridRow), never on the tile itself and never on the row.
  const renderGridRow = useCallback((row, slot, top, rowHeight) => (
    <GridRow
      key={slot}
      row={row}
      top={top}
      height={rowHeight}
      cols={gridCols}
      items={uploadDisplayItems}
      selected={selectedGridItems}
      isSelectMode={isSelectMode}
      activeTab={activeTab}
      openViewer={openViewer}
      handleDelete={handleDelete}
      getFullUrl={getFullUrl}
      getBaseUrl={getBaseUrl}
      styles={styles}
      theme={theme}
      onToggleSelect={handleSelectPress}
      onTouchDown={onCellTouchDown}
      activeVideo={activeVideo}
      landedSlots={landedSlots}
      // Pinch-to-zoom columns: cell edge tracks the live column count.
      cellSize={width / gridCols - 0.5}
      registerCell={registerCell}
    />
  ), [gridCols, uploadDisplayItems, selectedGridItems, isSelectMode, activeTab, openViewer, handleDelete, getFullUrl, getBaseUrl, styles, theme, handleSelectPress, onCellTouchDown, registerCell, activeVideo, landedSlots]);

  // WHY DID THIS SCREEN RENDER? The first of these that is not the object it
  // was last render. Named for the telemetry (grid:render:<cause>), so the
  // quarter second a render costs can be traced to what asked for it.
  {
    const now = {
      sparseVersion, uploadItems, uploadTimeline, loading, refreshing, isPaginating,
      selectedMedia, isSelectMode, selectedGridItems, activeTab, hasMoreUploads,
      uploadOffset, uploadsTotal, facets, gridCols, theme, vaultHeaderH,
      mediaVersion, albumCovers, globalAlbums, filters,
    };
    const before = galleryRenderCauseRef.current.seen;
    let cause = before ? 'other' : 'first';
    if (before) {
      for (const name in now) {
        if (before[name] !== now[name]) { cause = name; break; }
      }
    }
    galleryRenderCauseRef.current = { seen: now, cause };
  }

  // Render empty state
  // Render empty state (Inverted grids need scaleY: -1 to render right-side up)
  const renderEmpty = () => (
    <View style={[styles.emptyContainer, styles.cellFlip]}>
      <Icon name={uploadsSearchQuery.trim() ? 'magnify-close' : 'image-off'} size={64} color={theme.colors.textMuted} />
      <Text style={[styles.emptyText, { color: theme.colors.textSecondary }]}>
        {uploadsSearchQuery.trim() ? `No matches for “${uploadsSearchQuery.trim()}”` : 'No uploads yet'}
      </Text>
      {activeTab === 'uploads' && !uploadsSearchQuery.trim() && (
        <Text style={[styles.emptySubtext, { color: theme.colors.textMuted }]}>
          Tap "Upload Photos" to add photos and videos
        </Text>
      )}
    </View>
  );

  // Keep the active-id store truthful for every way selectedMedia changes
  // outside the pager (open, close, tag/favourite spreads). PhotoViewer sets
  // it first at every page settle; this is the same id again, a no-op.
  useEffect(() => {
    viewerActiveStore.set(selectedMedia?.id ?? null);
  }, [selectedMedia, viewerActiveStore]);

  // HD warming, driven by where the viewer is parked. This effect is the HD
  // manager's scheduler: it decides WHEN photos warm (active first, ±1
  // neighbors a beat later, so the photo on screen wins the bandwidth race);
  // ensureViewerHd decides HOW (prefetch to disk cache, flag flipped only on
  // quiet frames). Fire-and-forget on back-out — bytes in the cache stay
  // useful next time.
  useEffect(() => {
    if (!selectedMedia?.id || !Array.isArray(viewerItems) || viewerItems.length === 0) return;
    const idx = viewerItems.findIndex(it => it && it.id === selectedMedia.id);
    if (idx < 0) return;
    // The ACTIVE photo warms immediately — a prefetch touches no view, so
    // there is nothing to defer for. There is no dwell any more: the dwell
    // existed to avoid loading HD into a VIEW during a pass-by, and the
    // manager's quiet-frame commit gives that guarantee for free (a pass-by
    // never gets a quiet frame on that photo, so the flag simply flips later,
    // for a cell that is by then showing a different photo — harmlessly).
    ensureViewerHd(viewerItems[idx]);
    // Neighbors (±1) warm a beat later so the active photo's request wins the
    // race for bandwidth. They mark ready as they land, which is what makes
    // swiping onto them show HD instantly — the iOS behaviour — instead of
    // paying a dwell + fetch after arrival.
    const neighbors = [
      viewerItems[idx - 1],
      viewerItems[idx + 1],
    ].filter(Boolean);
    const NEIGHBOR_PREFETCH_DELAY_MS = 250;
    const handle = setTimeout(() => {
      neighbors.forEach(ensureViewerHd); // skeleton/video filtering lives inside
    }, NEIGHBOR_PREFETCH_DELAY_MS);
    return () => clearTimeout(handle);
    // Key on selectedMedia?.id (not the full object) so tag/favorite
    // mutations that spread `setSelectedMedia(prev => ({...prev,tags}))`
    // don't re-fire the prefetch unnecessarily — they change the
    // reference but not the underlying photo.
  }, [selectedMedia?.id, viewerItems, ensureViewerHd]);

  // === SMART SYNC GALLERY RENDERER ===
  const renderLocalSyncGallery = () => (
    // pageSheet = native iOS card presentation with swipe-down-to-close (fires
    // onRequestClose). Android renders full-screen, so only it keeps the
    // status-bar inset (the iOS card already starts below the status bar).
    <Modal visible={localPickerVisible} animationType="slide" presentationStyle="pageSheet" onRequestClose={() => setLocalPickerVisible(false)}>
      <SafeAreaView style={[styles.container, { backgroundColor: theme.colors.background }]}>
        {/* The vault's header takes the Planner's groove: the same cut under
            every tab header in the app, rather than three tabs each with their
            own idea of what a separator is. The rule is the SIBLING below —
            `insetRule` is two borders a point apart and needs an element of its
            own; on the header itself it would draw across its top edge too. */}
        <View style={[styles.header, { paddingTop: Platform.OS === 'android' ? insets.top : 0, paddingBottom: 12 }]}>
          <TouchableOpacity onPress={() => setLocalPickerVisible(false)} style={styles.closeButton}>
            <Icon name="chevron-left" size={28} color={theme.colors.textPrimary} />
          </TouchableOpacity>
          <View style={styles.headerTitleContainer}>
            <Text style={[styles.headerTitle, { color: theme.colors.textPrimary }]}>
              {selectedLocalAssets.size} Selected
            </Text>
          </View>
          <TouchableOpacity onPress={handleSelectAllLocal}>
            <Text style={{ color: theme.colors.primary, fontSize: 16, fontWeight: '600' }}>
              {selectedLocalAssets.size === localAssets.length && localAssets.length > 0 ? 'Deselect All' : 'Select All'}
            </Text>
          </TouchableOpacity>
        </View>
        <View style={insetRule(theme)} />

        <FlatList {...SCROLL_INDICATOR}
          data={localAssets}
          keyExtractor={(item) => item.id}
          numColumns={3}
          onEndReached={() => fetchLocalMedia(true)}
          onEndReachedThreshold={0.5}
          extraData={selectedLocalAssets}
          renderItem={renderLocalAsset}
        />

        <View style={[styles.bottomContainer, { paddingBottom: insets.bottom + 16, paddingTop: 16, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.colors.border }]}>
          <TouchableOpacity
            style={[styles.uploadButton, { backgroundColor: selectedLocalAssets.size > 0 ? theme.colors.primary : theme.colors.surface }]}
            disabled={selectedLocalAssets.size === 0}
            onPress={queueSelectedForUpload}
          >
            <Icon name="cloud-upload" size={20} color={selectedLocalAssets.size > 0 ? theme.colors.background : theme.colors.textMuted} />
            <Text style={[styles.uploadButtonText, { color: selectedLocalAssets.size > 0 ? theme.colors.background : theme.colors.textMuted }]}>
              Sync {selectedLocalAssets.size} Items to Server
            </Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    </Modal>
  );

  // === NATIVE 1:1 SWIPE PAGINATION & UNDERLINE INDICATOR ===
  // pageScrollX itself is declared up with the chrome, which combines it with
  // the boards scroll on one native node.
  const tabWidth = (width - 32) / VAULT_TABS.length;
  const pagesScrollRef = useRef(null);
  const TABS = VAULT_TABS;

  // Push / pop the photos page. Opening sets the board first so the grid's
  // fetches start against the right filter on its first render.
  const openPhotosPage = useCallback((boardName) => {
    setSelectedAlbum(boardName || 'All');
    setPhotosOpen(true);
  }, []);

  /**
   * ── OPENING A BOARD THAT IS ACTUALLY A PLAYLIST ───────────────────────────
   *
   * Mark, 2026-12-17: a music album/board should be marked AND "opened and
   * played".
   *
   * Every board used to open the photo grid, because the pond models a
   * playlist and a board as the same tag and nothing here could tell them
   * apart. For a playlist that meant a wall of album sleeves with no transport
   * — the content was all there and none of it could be played. A music board
   * now crosses to the Music tab and lands on that playlist's own page, which
   * is the screen that was always the right answer.
   *
   * `musicBoardNames` is the set this decision reads. Derived from the models
   * rather than from `musicCounts` directly so the grid and the tap can never
   * disagree about what a board is: one of them deciding "music" while the
   * other says "photos" is exactly the bug being fixed.
   */
  const musicBoardNames = useMemo(() => {
    const names = new Set();
    for (const board of boardModels) if (board.isMusic) names.add(board.name);
    return names;
  }, [boardModels]);

  const [pendingPlaylist, setPendingPlaylist] = useState(null);
  // Stable, so MusicVault's acknowledging effect does not re-run on every
  // render of this very large component.
  const clearPendingPlaylist = useCallback(() => setPendingPlaylist(null), []);

  /**
   * The play key on a music board's cover.
   *
   * Pressing the board that is already playing PAUSES, rather than restarting
   * it from the top — the key shows a pause bar at that moment, and a control
   * that does not do what its glyph says is worse than no control.
   *
   * The queue is the board's own tracks, so skip walks the playlist instead of
   * wandering into the rest of the library (the same rule the playlist page
   * learned).
   */
  const playingBoard = useMemo(() => {
    if (!activeTrack?.mediaId || !isPlaying) return null;
    const row = [...(musicTracks || []), ...(musicRecordings || [])]
      .find((t) => String(t.id) === String(activeTrack.mediaId));
    if (!row) return null;
    for (const name of musicBoardNames) {
      if (tracksForBoard(name, [row]).length) return name;
    }
    return null;
  }, [activeTrack, isPlaying, musicTracks, musicRecordings, musicBoardNames]);

  const playBoard = useCallback((boardName) => {
    if (playingBoard === boardName) { togglePlayback(); return; }
    const rows = tracksForBoard(boardName, musicTracks, musicRecordings);
    if (!rows.length) return;
    playRows(rows, String(rows[0].id));
  }, [playingBoard, togglePlayback, musicTracks, musicRecordings, playRows]);

  /**
   * ── THE SAME THING FOR A BOARD SOMEBODY ELSE OWNS ────────────────────────
   *
   * The strip's rows come from `/shared-albums`; whether each one is music
   * comes from the music panel (see `sharedPlaylists`). Merged here, once, so
   * the mark on a card, the key on its cover and where its tap goes are all
   * reading one answer.
   */
  const sharedBoardModels = useMemo(() => {
    if (!sharedPlaylists.length) return sharedBoards;
    const facts = new Map(sharedPlaylists.map((row) => [String(row.shareId), row]));
    return sharedBoards.map((board) => {
      const found = facts.get(String(board.shareId));
      return found?.isMusic
        ? { ...board, isMusic: true, trackCount: found.trackCount }
        : board;
    });
  }, [sharedBoards, sharedPlaylists]);

  /**
   * Opening one: the shared-board page, or — when every item in it is audio —
   * the Music tab, landed on that playlist's own page.
   *
   * Raised as an OpenTarget rather than handed over as a prop, which is what
   * the owned-board tap does. A share is addressed by (owner, name) — two
   * members can each have shared a "Roadtrip" with me — and `sharedPlaylist`
   * is exactly that target, already understood by this component's router
   * (it switches tabs) and already consumed by the music panel (it opens the
   * playlist). This is the path a shared-playlist notification takes from the
   * bell, so a tap here and a tap there cannot drift apart.
   */
  const handleOpenSharedBoard = useCallback((board) => {
    if (board?.isMusic) {
      openTarget({ kind: 'sharedPlaylist', id: board.album, ownerId: board.ownerUserId });
      return;
    }
    setOpenSharedBoard(board);
  }, [openTarget]);

  /**
   * The play key on a shared music board, and which one is playing.
   *
   * Their tracks, not mine — the queue is the rows that came back with the
   * share, because the library on this phone does not contain them. Matched
   * by media id, the one thing a shared row and the player agree on.
   */
  const playingSharedBoard = useMemo(() => {
    if (!activeTrack?.mediaId || !isPlaying) return null;
    const id = String(activeTrack.mediaId);
    const row = sharedPlaylists.find(
      (share) => share.isMusic && (share.tracks || []).some((t) => String(t.id) === id),
    );
    return row ? String(row.shareId) : null;
  }, [activeTrack, isPlaying, sharedPlaylists]);

  const playSharedBoard = useCallback((shareId) => {
    if (playingSharedBoard === String(shareId)) { togglePlayback(); return; }
    const row = sharedPlaylists.find((share) => String(share.shareId) === String(shareId));
    const rows = row?.tracks || [];
    if (!rows.length) return;
    playRows(rows, String(rows[0].id));
  }, [playingSharedBoard, togglePlayback, sharedPlaylists, playRows]);
  const closePhotosPage = useCallback(() => {
    setPhotosOpen(false);
    setSelectedAlbum('All');
    setIsSelectMode(false);
    setIsUploadsSearchVisible(false);
    setUploadsSearchQuery('');
  }, []);
  // 'All' is the unfiltered library, which is exactly what the All Photos board
  // is. Declared here rather than beside allPhotosBoard so it sits AFTER
  // openPhotosPage — a const referenced before its declaration would throw.
  const openAllPhotos = useCallback(() => openPhotosPage('All'), [openPhotosPage]);

  // Pinterest-style underline: a bar the width of the ACTIVE label that slides
  // from title to title. Label widths are measured once by onLayout (text width
  // depends on font metrics and the user's font scale, so it can't be computed).
  // Until both are measured, fall back to a proportion of the tab slot so the
  // bar is never zero-width on first paint.
  const [tabLabelWidths, setTabLabelWidths] = useState({});
  const measureTabLabel = useCallback((tab, w) => {
    const next = Math.round(w);
    if (!next) return;
    // Functional update + no-op guard: onLayout fires on every re-measure
    // (rotation, font scale), and an unconditional setState here would loop.
    setTabLabelWidths((prev) => (prev[tab] === next ? prev : { ...prev, [tab]: next }));
  }, []);

  const fallbackLabelWidth = Math.min(tabWidth * 0.45, 72);
  const labelWidthFor = (tab) => tabLabelWidths[tab] || fallbackLabelWidth;

  // The bar's WIDTH is a plain style, not an animated one: pageScrollX is fed by
  // an Animated.event with useNativeDriver, and the native animated module only
  // handles transforms and opacity — interpolating `width` off it throws
  // "Style property 'width' is not supported by native animated module".
  // scaleX would be native-safe but scales the 2pt border radius with it, so the
  // rounded ends would smear into a lens. A single fixed width sized to the
  // widest label, moved by translateX, keeps both the native driver and the caps.
  const tabUnderlineWidth = Math.max(...TABS.map(labelWidthFor));
  const tabUnderlineX = pageScrollX.interpolate({
    inputRange: TABS.map((_, i) => i * width),
    outputRange: TABS.map((_, i) => tabWidth * (i + 0.5) - tabUnderlineWidth / 2), // centred under each tab
    extrapolate: 'clamp',
  });

  // IMPERATIVE TAB PRESS: We tell the ScrollView to move. 
  // Because the underline is bound to pageScrollX, the indicator slides automatically!
  const handleTabPress = useCallback((tab) => {
    const index = TABS.indexOf(tab);
    if (index < 0) return;

    // Re-tapping the active tab does nothing: both pages are lists that own
    // their own scroll, and the grid is no longer one of them.
    if (tab === pagerTab) return;

    // Leaving Files: drop any open folder pages. They're hoisted to the
    // gallery root (C1) and absolute-fill at zIndex 40, so a stale one would
    // otherwise linger on screen over Boards or Music.
    if (tab !== 'files') setFilesStack([]);

    // Native paging slide — starts instantly and runs buttery-smooth on the UI
    // thread (no JS-thread per-frame work to stutter it). Fire it FIRST and on
    // its own tick; the tab's heavier state work (grid active-tab gating +
    // fetchAlbums) is deferred to runAfterInteractions so the synchronous
    // re-render can't hold the scroll command back from flushing to native —
    // that hold-back was the "delay on press". Both pages are already mounted,
    // so nothing blanks: the destination just slides in, then its data work
    // runs once the slide has settled.
    if (pagesScrollRef.current) {
      pagesScrollRef.current.scrollTo({ x: index * width, animated: true });
    }
    InteractionManager.runAfterInteractions(() => {
      setPagerTab(tab);
    });
  }, [TABS, pagerTab, width]);

  /**
   * Opening a board: the photo grid, or — when every item in it is audio —
   * the Music tab, landed on that playlist's own page.
   *
   * DECLARED HERE, after `handleTabPress`, and not beside `openPhotosPage`
   * where the rest of the board handlers live: `handleTabPress` is in this
   * callback's dependency array, which is evaluated during render, so a
   * const referenced before its declaration would throw. The file already
   * learnt this once, three handlers up.
   */
  const openBoard = useCallback((boardName) => {
    if (boardName && musicBoardNames.has(boardName)) {
      setPendingPlaylist(boardName);
      handleTabPress('music');
      return;
    }
    openPhotosPage(boardName);
  }, [musicBoardNames, handleTabPress, openPhotosPage]);

  /**
   * ── ONE ITEM, BY ID, FROM A NOTIFICATION ──────────────────────────────────
   *
   * Mark, 2026-12-27: "on notification of download finished ... on click
   * redirect to that notification element, for a downloaded video let it be
   * viewing this element on its board."
   *
   * The notice carries an id and nothing else — it is written when the download
   * lands and read whenever you get to it — so the row is fetched here. The
   * fetch is also what makes this work for an item of ANY age: the viewer's
   * other way in resolves a tapped row by its index in the loaded page, which a
   * notice from last week could not count on.
   *
   * ITS BOARD GOES UP BEHIND IT, so closing the viewer leaves you where the
   * thing lives rather than back on whatever panel you came from. Its FIRST
   * tag: a downloaded row usually has exactly one, and with several there is
   * nothing on the notice that says which of them was meant.
   *
   * WHICH PLACE is utils/musicBoards.rowDestination — a track belongs on its
   * playlist and a video in the viewer, and that rule is readable (and tested)
   * without this file.
   *
   * Declared down here, with openBoard: a `const` referenced before its
   * declaration would throw, and the target effect above only CALLS this (it is
   * not in that effect's dependency list), which is the same arrangement the
   * handlers around it use.
   */
  const openMediaById = useCallback(async (mediaId) => {
    let item = null;
    try {
      const res = await api.get(`/media/${encodeURIComponent(mediaId)}/meta`);
      item = res?.media?.id ? res.media : null;
    } catch {
      // Deleted, never yours, or a pond too old to answer — all of which look
      // the same from here, and none of which is worth an error over the panel
      // the tap already opened.
    }
    if (!item) return;
    const first = tagsOf(item)[0];
    const where = rowDestination(item, {
      musicBoard: !!first && musicBoardNames.has(first),
    });
    handleTabPress(where.tab);
    if (where.tab === 'music') {
      // The photos page is an OVERLAY over the pager, so one left up from an
      // earlier visit would sit between you and the track's page. `openBoard`
      // is the one that lands on the playlist itself.
      setPhotosOpen(false);
      if (where.board) openBoard(where.board);
    } else if (where.board) {
      // openPhotosPage directly, not openBoard: the destination is already
      // decided here, and openBoard would send a video that happens to be
      // filed in a music board to the Music tab.
      openPhotosPage(where.board);
    } else {
      // Filed nowhere. The boards grid is the honest thing to leave behind
      // rather than whichever board was last open.
      setPhotosOpen(false);
    }
    if (where.viewer) openViewer(item, null);
  }, [api, musicBoardNames, openBoard, openPhotosPage, handleTabPress, openViewer]);

  // SWIPE END: The ScrollView tells React it finished moving.
  const commitTab = useCallback((index) => {
    const newTab = TABS[Math.max(0, Math.min(TABS.length - 1, index))];
    if (newTab && newTab !== pagerTab) setPagerTab(newTab);
  }, [pagerTab, TABS]);

  const handlePageSwipeEnd = useCallback((event) => {
    commitTab(Math.round(event.nativeEvent.contentOffset.x / width));
  }, [commitTab, width]);

  // Snappier loads: commit the landing tab the instant the finger LIFTS, rather
  // than waiting for the paging animation to settle (onMomentumScrollEnd). That
  // fires the new tab's work — fetchAlbums / the grid's active-tab gating —
  // ~one animation early, so the content is already arriving as the page slides
  // in. We predict the snap target from the release velocity (a flick that
  // hasn't crossed the half-way line still lands on the next page); momentum end
  // then re-commits authoritatively (idempotent — a no-op if we guessed right).
  const handlePageSwipeDragEnd = useCallback((event) => {
    const { contentOffset, velocity } = event.nativeEvent;
    const x = contentOffset.x;
    const v = (velocity && velocity.x) || 0;
    let index = Math.round(x / width);
    if (v > 0.1) index = Math.ceil(x / width);
    else if (v < -0.1) index = Math.floor(x / width);
    commitTab(index);
  }, [commitTab, width]);

  // === MEMOIZED STYLES ===
  const styles = useMemo(() => createStyles(theme), [theme]);

  return (
    <DevProfiler id="gallery">
    {/* The now-playing card renders into the host at the foot of this tree
        rather than where it lives (inside MusicVault, inside the pager).
        Paint order in RN is tree order, so a card two levels down cannot
        cover this screen's header however it is z-indexed — and the lift
        that used to fake it could only be applied once the drag ENDED,
        which is why the header sat on top of the card for the whole rise.
        See components/ScreenPortal. */}
    <ScreenPortalProvider>
    <View style={styles.container}>
      {/* Full-screen viewer & Modals */}
      <DevProfiler id="viewer">
        <PhotoViewer
          visible={selectedMedia !== null}
          items={viewerItems}
          initialIndex={viewerInitialIndex}
          origin={viewerOrigin}
          activeStore={viewerActiveStore}
          hdStore={viewerHdStore}
          dragStore={pagerDragStore}
          getFullUrl={getFullUrl}
          tagSuggestions={globalAlbums}
          onIndexSettled={handleViewerIndexSettled}
          onCommitTags={commitTags}
          onToggleFavourite={toggleFavourite}
          onShare={handleShare}
          onEditImage={openImageEditor}
          onBackIntercept={backOutOfViewerOverlay}
          onClosed={handleViewerClosed}
          measureCell={measureCell}
          theme={theme}
          insets={insets}
          bottomInset={tabBarH + 20}
        >
          {/* MediaGallery-owned overlays that must live INSIDE the viewer's
              Modal (a sibling Modal over an open one silently fails on iOS). */}
          {/* Share chooser — a link, or the bytes.

              These are genuinely different things, not two routes to one
              action, so the sheet names what each one costs. The link is
              first because it's the cheap one: nothing leaves the phone, the
              original stays full quality, and a video plays inside the
              conversation instead of arriving as a blue link.

              Modal portals above the viewer, so where it sits in the tree
              has no layout effect. */}
          <Modal
            visible={!!shareChooser}
            transparent
            animationType="fade"
            onRequestClose={() => setShareChooser(null)}
          >
            <Pressable style={styles.shareSheetBackdrop} onPress={() => setShareChooser(null)}>
              <Pressable style={styles.shareSheetCard} onPress={() => {}}>
                <Text style={styles.shareSheetTitle}>
                  {shareChooser?.type === 'video' ? 'Share video' : 'Share photo'}
                </Text>

                {/* Somebody in this pond, first — for them none of the three
                    below is the right answer. It is a message carrying this
                    item's media id: nothing downloads, nothing uploads, and
                    the copy that arrives is this one. */}
                <TouchableOpacity
                  style={styles.shareSheetOption}
                  activeOpacity={0.7}
                  testID="share-send-in-turtle"
                  onPress={() => { const m = shareChooser; setShareChooser(null); openSendInTurtle([m?.id]); }}
                >
                  <DirectMessageIcon size={22} color={theme.colors.accentSuccess || theme.colors.primary} />
                  <View style={styles.shareSheetOptionText}>
                    <Text style={styles.shareSheetOptionTitle}>Send in Turtle</Text>
                    <Text style={styles.shareSheetOptionSub}>
                      To someone in your pond · nothing leaves it
                    </Text>
                  </View>
                </TouchableOpacity>

                <TouchableOpacity
                  style={styles.shareSheetOption}
                  activeOpacity={0.7}
                  onPress={() => { const m = shareChooser; setShareChooser(null); doShareLink(m); }}
                >
                  <Icon name="link-variant" size={22} color={theme.colors.primary} />
                  <View style={styles.shareSheetOptionText}>
                    <Text style={styles.shareSheetOptionTitle}>Send a link</Text>
                    <Text style={styles.shareSheetOptionSub}>
                      {shareChooser?.type === 'video'
                        ? 'Plays right inside iMessage & WhatsApp · nothing uploads'
                        : 'Shows as a preview card · nothing uploads'}
                    </Text>
                  </View>
                </TouchableOpacity>

                {/* A video has no compressed tier to choose between — its
                    only file option is the original. */}
                {shareChooser?.type !== 'video' && (
                  <TouchableOpacity
                    style={styles.shareSheetOption}
                    activeOpacity={0.7}
                    onPress={() => { const m = shareChooser; setShareChooser(null); doShare(m, 'regular'); }}
                  >
                    <Icon name="image-outline" size={22} color={theme.colors.accentInk} />
                    <View style={styles.shareSheetOptionText}>
                      <Text style={styles.shareSheetOptionTitle}>Regular</Text>
                      <Text style={styles.shareSheetOptionSub}>Smaller file · sends instantly</Text>
                    </View>
                  </TouchableOpacity>
                )}

                <TouchableOpacity
                  style={styles.shareSheetOption}
                  activeOpacity={0.7}
                  onPress={() => { const m = shareChooser; setShareChooser(null); doShare(m, 'full'); }}
                >
                  <Icon
                    name={shareChooser?.type === 'video' ? 'movie-outline' : 'image-size-select-actual'}
                    size={22}
                    color={theme.colors.primary}
                  />
                  <View style={styles.shareSheetOptionText}>
                    <Text style={styles.shareSheetOptionTitle}>
                      {shareChooser?.type === 'video' ? 'Send the file' : 'Full resolution'}
                    </Text>
                    <Text style={styles.shareSheetOptionSub}>
                      {shareChooser?.type === 'video'
                        ? 'The original itself · uploads from here'
                        : `Original quality${shareChooser?.width && shareChooser?.height ? ` · ${shareChooser.width}×${shareChooser.height}` : ''}`}
                    </Text>
                  </View>
                </TouchableOpacity>

                <TouchableOpacity style={styles.shareSheetCancel} activeOpacity={0.7} onPress={() => setShareChooser(null)}>
                  <Text style={styles.shareSheetCancelText}>Cancel</Text>
                </TouchableOpacity>
              </Pressable>
            </Pressable>
          </Modal>
          {/* "Gathering data" overlay while the original downloads, then the OS
              share sheet takes over.

              IN-TREE View, NOT a Modal — and a direct child of the viewer, not
              of the (absolutely positioned, chrome-faded) bottom action bar. A
              second Modal over the open viewer Modal is the documented iOS
              trap: dismiss it and present UIActivityViewController in the same
              tick and the share sheet silently never appears. Videos hit that
              EVERY time — they skip the quality chooser, so their download is
              always still in flight when the sheet is asked for. That was the
              "sharing a video never prompts" bug. */}
          {sharePreparing && (
            // Pressable, not View: an in-tree overlay's taps would otherwise
            // bubble to the viewer's own tap handler (toggle chrome / dismiss)
            // underneath it. The Modal used to swallow them for us.
            <Pressable
              onPress={() => {}}
              style={[StyleSheet.absoluteFillObject, styles.sharePreparingBackdrop, { zIndex: 300 }]}
              testID="share-preparing-overlay"
            >
              <View style={styles.sharePreparingCard}>
                <ActivityIndicator size="large" color={theme.colors.primary} />
                <Text style={styles.sharePreparingText}>
                  {sharePrepLabel || 'Preparing full-resolution image…'}
                  {shareProgress != null ? `  ${Math.round(shareProgress * 100)}%` : ''}
                </Text>
                {!!shareCancelRef.current && (
                  <TouchableOpacity
                    onPress={() => { const c = shareCancelRef.current; shareCancelRef.current = null; c?.(); }}
                    activeOpacity={0.7}
                    hitSlop={HIT_SLOP_20}
                  >
                    <Text style={styles.shareSheetCancelText}>Cancel</Text>
                  </TouchableOpacity>
                )}
              </View>
            </Pressable>
          )}

          {/* The viewer's pencil key. INSIDE the viewer's Modal, like every
              other overlay here: the editor is an in-tree View, and no zIndex
              reaches across a Modal's own native window. Mounted at the screen
              root it opened faithfully — underneath the photo it was editing.
              It carries the highest zIndex in this Modal, so it covers the
              chrome and the sheets as well as the stage. */}
          <ImageEditor
            visible={!!editorItem}
            item={editorItem}
            api={api}
            getFullUrl={getFullUrl}
            colors={theme.colors}
            insets={insets}
            bottomInset={tabBarH}
            onClose={closeImageEditor}
            onSaved={(fields) => patchMediaLocally(editorItem?.id, fields)}
            onCreated={handleEditorCreated}
            // Titled by the tool that failed: "Could not rotate" over a failed
            // sticker cutout is a confusing thing to read.
            onError={(message, tool) => Alert.alert(
              tool === 'sticker' ? 'Could not make a sticker'
                : tool === 'draw' ? 'Could not save your drawing'
                  : 'Could not rotate',
              message,
            )}
          />

          {/* Send in Turtle, VIEWER side. The chooser that raises this sheet
              is itself in here, so the sheet has to be too: an in-tree View at
              the screen root cannot paint over a Modal however high its
              zIndex, because a Modal is its own native window. It opened
              faithfully under the photo it was sending — the same trap the
              editor above and the grid's gather overlay below document.

              Two copies, one state, and exactly one of them shown — see the
              root copy at the bottom of this file. */}
          {renderSendInTurtleSheet(!!selectedMedia)}
        </PhotoViewer>
      </DevProfiler>
      {renderLocalSyncGallery()}

      {/* Same gather overlay, grid side. The viewer's copy lives inside the
          viewer Modal and so can't paint over the grid — bulk share runs with
          the viewer CLOSED, which is why multi-select downloads used to churn
          for minutes with no feedback at all. */}
      {sharePreparing && !selectedMedia && (
        <Pressable
          onPress={() => {}}
          style={[StyleSheet.absoluteFillObject, styles.sharePreparingBackdrop, { zIndex: 300 }]}
          testID="share-preparing-overlay-grid"
        >
          <View style={styles.sharePreparingCard}>
            <ActivityIndicator size="large" color={theme.colors.primary} />
            <Text style={styles.sharePreparingText}>
              {sharePrepLabel || 'Preparing full-resolution image…'}
            </Text>
          </View>
        </Pressable>
      )}

      {/* Expanding Inline Bulk Console */}
      {isSelectMode && (
        <View
          // Sits ABOVE the floating tab bar — these are the bulk actions
          // (share / tag / delete) and they can't be scrolled out from under it.
          style={{ position: 'absolute', bottom: Math.max(insets.bottom + 24, tabBarH + 12), left: 16, right: 16, zIndex: 50 }}
          pointerEvents="box-none"
        >
          {(
            <View style={{ alignItems: 'center', gap: 10 }}>
            {/* Section Select toggle — tap first photo, tap last, fill between */}
            <TouchableOpacity
              testID="gallery-section-select"
              onPress={toggleRangeSelect}
              activeOpacity={0.8}
              style={[styles.selectBezel, {
                flexDirection: 'row', alignItems: 'center', gap: 8,
                paddingHorizontal: 16, paddingVertical: 9, borderRadius: 22,
                borderWidth: rangeSelectMode ? 1.5 : StyleSheet.hairlineWidth,
                borderColor: rangeSelectMode ? theme.colors.primary : (theme.mode === 'dark' ? 'rgba(255,255,255,0.15)' : theme.colors.border),
              }]}
            >
              <Icon name="unfold-more-horizontal" size={18} color={rangeSelectMode ? theme.colors.primary : theme.colors.textSecondary} />
              <Text style={{ color: rangeSelectMode ? theme.colors.primary : theme.colors.textSecondary, fontWeight: '600', fontSize: 13 }}>
                {rangeSelectMode
                  ? (rangeAnchorIdx == null ? 'Tap the first photo' : 'Now tap the last photo')
                  : 'Section Select'}
              </Text>
            </TouchableOpacity>

            <Animated.View style={[styles.selectBezel, styles.selectActions]}>
              {/* Live selection count — the bar's actions read against it. The
                  one child that does NOT flex: a number is as wide as it is,
                  and a badge that stretched would read as a fourth key. */}
              <View style={{
                minWidth: 26, height: 26, borderRadius: 13, paddingHorizontal: 7,
                alignItems: 'center', justifyContent: 'center',
                backgroundColor: selectedGridItems.size > 0 ? theme.colors.primary : (theme.mode === 'dark' ? 'rgba(255,255,255,0.12)' : 'rgba(0,0,0,0.08)'),
              }}>
                <Text style={{
                  fontSize: 13, fontWeight: '700',
                  color: selectedGridItems.size > 0 ? theme.colors.background : theme.colors.textMuted,
                }}>
                  {selectedGridItems.size}
                </Text>
              </View>
              <View style={styles.selectDivider} />
              <TouchableOpacity
                testID="gallery-share-button"
                accessibilityLabel="Share selected photos"
                style={[styles.selectAction, { opacity: selectedGridItems.size === 0 ? 0.5 : 1 }]}
                disabled={selectedGridItems.size === 0}
                onPress={() => {
                  const ids = Array.from(selectedGridItems);
                  if (ids.length === 0) return;
                  // Two genuinely different things, so the sheet names both.
                  // Sending inside the pond moves no bytes at all; the OS
                  // sheet downloads every original first.
                  Alert.alert(
                    ids.length === 1 ? 'Share this photo' : `Share ${ids.length} photos`,
                    undefined,
                    [
                      { text: 'Send in Turtle', onPress: () => openSendInTurtle(ids) },
                      { text: 'Share outside Turtle', onPress: () => { shareSelectionOutside(); } },
                      { text: 'Cancel', style: 'cancel' },
                    ],
                  );
                }}
              >
                <Icon name="share-variant" size={20} color={theme.colors.primary} />
                <Text style={[styles.selectActionLabel, { color: theme.colors.primary }]} numberOfLines={1}>
                  Share
                </Text>
              </TouchableOpacity>

              <View style={styles.selectDivider} />

              {/* ── One filing key, not two ───────────────────────────────
                  Tag and Album sat side by side here and wrote the SAME row:
                  an album on this pond IS a registered tag, so the only thing
                  that differed was the question each one asked. Two keys for
                  one write is two keys to choose between before you can do the
                  thing, and it cost the bar the width it needed to fit.

                  So this is the album picker, which asks the question people
                  actually have about a photo ("which album?") and makes the
                  album if the name is new — and the tag editor is the key in
                  ITS header, for the rarer job of taking a tag off or putting
                  several on. The common answer first, the full one behind it. */}
              <TouchableOpacity
                style={[styles.selectAction, { opacity: selectedGridItems.size === 0 ? 0.5 : 1 }]}
                disabled={selectedGridItems.size === 0}
                onPress={openAlbumPickerForSelection}
                accessibilityRole="button"
                accessibilityLabel="Add to an album, or edit tags"
                testID="selection-add-to-album"
              >
                <Icon name="image-plus" size={20} color={theme.colors.primary} />
                <Text style={[styles.selectActionLabel, { color: theme.colors.primary }]} numberOfLines={1}>
                  Album
                </Text>
              </TouchableOpacity>

              <View style={styles.selectDivider} />

              <TouchableOpacity
                style={[styles.selectAction, { opacity: selectedGridItems.size === 0 ? 0.5 : 1 }]}
                disabled={selectedGridItems.size === 0}
                onPress={() => {
                  Alert.alert(
                    'Delete Selected',
                    `Delete ${selectedGridItems.size} selected items?`,
                    [
                      { text: 'Cancel', style: 'cancel' },
                      { 
                        text: 'Delete',
                        style: 'destructive',
                        onPress: () => {
                          // Optimistic bulk delete: clear the items + selection
                          // from the UI instantly, then fire the deletes (6 in
                          // flight) in the background. Any that fail are restored
                          // to their original positions.
                          const ids = Array.from(selectedGridItems);
                          const idSet = new Set(ids);
                          const prevList = uploadItemsForDragRef.current || [];
                          const removed = []; // { item, idx } for rollback
                          prevList.forEach((it, idx) => { if (it && idSet.has(it.id)) removed.push({ item: it, idx }); });

                          setUploadItems(prev => prev.filter(item => !idSet.has(item.id)));
                          leaveSelectMode();

                          (async () => {
                            const failed = [];
                            for (let i = 0; i < ids.length; i += 6) {
                              const batch = ids.slice(i, i + 6);
                              const results = await Promise.all(batch.map(id =>
                                api.delete(`/media/${id}`).then(() => null).catch(() => id)
                              ));
                              for (const r of results) if (r) failed.push(r);
                            }
                            if (failed.length) {
                              const failedSet = new Set(failed);
                              const toRestore = removed
                                .filter(r => failedSet.has(r.item.id))
                                .sort((a, b) => a.idx - b.idx);
                              setUploadItems(prev => {
                                const next = prev.slice();
                                for (const { item, idx } of toRestore) {
                                  if (next.some(it => it && it.id === item.id)) continue;
                                  next.splice(Math.min(Math.max(idx, 0), next.length), 0, item);
                                }
                                return next;
                              });
                              Alert.alert('Some items not deleted', `${failed.length} item(s) could not be deleted and were restored.`);
                            }
                          })();
                        }
                      }
                    ]
                  );
                }}
              >
                <Icon name="trash-can-outline" size={20} color="#DC2626" />
                <Text style={[styles.selectActionLabel, { color: '#DC2626' }]} numberOfLines={1}>
                  Delete
                </Text>
              </TouchableOpacity>
            </Animated.View>
            </View>
          )}
        </View>
      )}

      {/* The pre-upload tag picker is the TagsSheet mounted at the screen root
          (see the bottom of this component) — one tag editor for the viewer,
          bulk tagging and uploads. */}

      {/* Keyboard Dismiss Button (iOS only) */}
      {Platform.OS === 'ios' && (
        <InputAccessoryView nativeID="uploadTagInputAccessory">
          <View style={[styles.keyboardAccessoryContainer, { backgroundColor: theme.colors.surfaceElevated }]}>
            <TouchableOpacity onPress={() => Keyboard.dismiss()} style={styles.keyboardAccessoryButton}>
              <Text style={[styles.keyboardAccessoryText, { color: theme.colors.primary }]}>Done</Text>
            </TouchableOpacity>
          </View>
        </InputAccessoryView>
      )}

      {/* 1. Main Content Area - Native Swipeable Pages */}
      <View style={StyleSheet.absoluteFill}>
        <Animated.ScrollView
          ref={pagesScrollRef}
          horizontal
          pagingEnabled
          bounces={false}
          showsHorizontalScrollIndicator={false}
          // The pager holds Boards, Music and Files, and the photos page
          // covers it when open, so paging is always free here.
          scrollEnabled
          onScroll={Animated.event(
            [{ nativeEvent: { contentOffset: { x: pageScrollX } } }],
            { useNativeDriver: true }
          )}
          scrollEventThrottle={16}
          onScrollEndDrag={handlePageSwipeDragEnd}
          onMomentumScrollEnd={handlePageSwipeEnd}
          // A ScrollView defaults to 'never', which spends the FIRST tap on any
          // descendant dismissing the keyboard and delivers nothing. That is
          // why leaving the board search took two presses — the back key inside
          // is not reachable on one tap while the field is focused, however the
          // page's own list is configured, because this pager swallows it
          // before the list is ever asked.
          keyboardShouldPersistTaps="handled"
          style={{ flex: 1, flexDirection: 'row' }}
        >
          

          {/* PAGE 1: BOARDS */}
          <View style={{ width, height: '100%' }}>
            {/* Indeterminate loading bar — a 3px monotone segment slides across
                in a loop since the album fetch has no byte-level progress to
                drive. Monochrome, keyed to the theme (white on dark, black on
                light) so it stays visible in both — the old hardcoded white
                vanished against the light background. Pinned just below the
                safe-area inset; only mounted while a fetch is in flight. */}
            {isAlbumsLoading && (
              <View
                pointerEvents="none"
                style={{
                  position: 'absolute',
                  top: insets.top,
                  left: 0,
                  right: 0,
                  height: 3,
                  backgroundColor: theme.mode === 'dark' ? 'rgba(255,255,255,0.10)' : 'rgba(0,0,0,0.08)',
                  overflow: 'hidden',
                  zIndex: 1000,
                }}
              >
                <Animated.View
                  style={{
                    height: 3,
                    width: '35%',
                    backgroundColor: theme.mode === 'dark' ? 'rgba(255,255,255,0.95)' : 'rgba(0,0,0,0.85)',
                    transform: [{
                      translateX: albumsLoadingAnim.interpolate({
                        inputRange: [0, 1],
                        outputRange: [-width * 0.35, width],
                      }),
                    }],
                  }}
                />
              </View>
            )}
            <PhotoVaultBoardsPage
              ref={albumsRef}
              boards={boardModels}
              allPhotos={allPhotosBoard}
              onOpenAllPhotos={openAllPhotos}
              // The canvases: the same vault media arranged by hand on the
              // desktop. A pushed page, like Photos is.
              onOpenCanvases={() => setCanvasesOpen(true)}
              // New album: name it, then pick what goes in it.
              onNewAlbum={startNewAlbum}
              loading={isAlbumsLoading}
              error={albumsLoadError}
              hasLoadedAlbums={hasLoadedAlbums}
              query={albumSearchQuery}
              sortMode={boardSortMode}
              theme={theme}
              topInset={vaultHeaderH || insets.top + 90}
              bottomInset={tabBarH}
              searchTopInset={insets.top}
              chromePx={vaultChromePx}
              // The raw offset, for the covers' parallax. `chromePx` above is
              // the same scroll clamped to the chrome's travel, so it stops a
              // header's height in and would park every drift.
              scrollY={albumsScrollAnim}
              onDockHeight={setBoardsDockH}
              resolveCoverUrl={getFullUrl}
              onQueryChange={setAlbumSearchQuery}
              onSortModeChange={setBoardSortMode}
              onAdd={() => handleUpload()}
              onRetry={fetchAlbums}
              onOpenBoard={openBoard}
              onPlayBoard={playBoard}
              playingBoard={playingBoard}
              onLongPressBoard={showAlbumOptions}
              onOpenShareInsights={setInsightsAlbumName}
              // The cog on each board's caption. ONE card for everything about
              // how a board is shared — it opens the same sheet the board menu's
              // Share entry does, so there is a single place for those settings
              // rather than one per entry point.
              onOpenShareSettings={setShareAlbumName}
              // Carrying `isMusic`, so a playlist somebody shared reads as one
              // and its tap crosses to Music instead of opening a photo grid.
              sharedBoards={sharedBoardModels}
              onOpenSharedBoard={handleOpenSharedBoard}
              onPlaySharedBoard={playSharedBoard}
              playingSharedBoard={playingSharedBoard}
              baseUrl={getBaseUrl?.()}
              onSearchActiveChange={setBoardSearchActive}
              onScroll={handleAlbumsScrollEvent}
              onContentSizeChange={(w, h) => {
                albumsContentH.current = h;
                albumsMaxScrollSv.value = Math.max(1, h - (albumsLayoutH.current || 1));
              }}
              onLayout={(event) => {
                albumsLayoutH.current = event.nativeEvent.layout.height;
                albumsMaxScrollSv.value = Math.max(
                  1,
                  (albumsContentH.current || 1) - albumsLayoutH.current,
                );
              }}
            />

            {/* Back to top. Inside the Boards page rather than over the pager,
                so it travels off with the page on a swipe to Music instead of
                hovering above a list it does not belong to.

                RIGHT-aligned, under the thumb. It sits BELOW the A–Z rail's
                grab area (the rail stops at tabBarH + 24, this sits at
                tabBarH + 12), so sharing the right edge with it costs nothing.

                GestureDetector, not TouchableOpacity, and that is the whole
                point of it: a Touchable needs the JS thread to grant it the
                responder, and mid-fling the JS thread is busy virtualizing rows
                — so the tap was simply dropped and the button only worked once
                the list had stopped. A gesture handler recognizes the tap
                NATIVELY and merely queues the callback, so a press lands while
                the page is still moving. */}
            <GestureDetector gesture={boardsTopTap}>
              <Animated.View
                pointerEvents={showBoardsTop ? 'auto' : 'none'}
                accessibilityRole="button"
                accessibilityLabel="Back to the top of your boards"
                style={{
                  position: 'absolute',
                  // Clears the floating dock — a control pinned under it can
                  // neither be tapped nor scrolled away from.
                  bottom: Math.max(insets.bottom + 24, tabBarH + 12),
                  right: 16,
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 6,
                  paddingVertical: 9,
                  paddingHorizontal: 16,
                  borderRadius: 22,
                  backgroundColor: theme.colors.primary,
                  shadowColor: '#000',
                  shadowOpacity: 0.3,
                  shadowRadius: 8,
                  shadowOffset: { width: 0, height: 3 },
                  elevation: 6,
                  opacity: boardsTopOpacity,
                  transform: [{ scale: boardsTopAnim.interpolate({ inputRange: [0, 1], outputRange: [0.8, 1] }) }],
                  zIndex: 60,
                }}
              >
                <Icon name="chevron-double-up" size={18} color={theme.colors.background} />
                <Text style={{ color: theme.colors.background, fontSize: 13, fontWeight: '700' }}>Top</Text>
              </Animated.View>
            </GestureDetector>
          </View>

          {/* PAGE 2: MUSIC — the audio slice of the same vault. It used to be a
              destination on a chooser screen; as a pager page it's one swipe
              from Boards. No onClose: there's nothing to go back to from a tab. */}
          <View style={{ width, height: '100%' }}>
            {/* Clear the vault header by its MEASURED height plus the same gap
                the Boards page leaves under the picker, so the two pages start
                at the same line and no track card slides under the tabs. */}
            <MusicVault
              chromePx={vaultChromePx}
              chromeScrollAnim={musicScrollAnim}
              // So its index rail exists only on this page. Both rails below
              // have had the equivalent since they were written; this page
              // did not, and a rail mounted over every tab is one mid-swipe
              // frame from being drawn on somebody else's.
              pageActive={pagerTab === 'music'}
              // NOT + VAULT_PICKER_GAP any more: the page applies the gap
              // itself now (under its search dock, the same way the Boards
              // page does), so adding it here too would double it.
              topInset={vaultHeaderH || insets.top + 90}
              bottomInset={tabBarH}
              // The bare safe area the page keeps once the vault header has
              // slid away; the difference is how far it lifts. Same contract as
              // the Boards and Files pages.
              searchTopInset={insets.top}
              query={musicSearchQuery}
              onQueryChange={setMusicSearchQuery}
              onSearchActiveChange={setMusicSearchActive}
              // A music board was tapped on the Boards page: this page opens
              // onto that playlist and clears the ask, so tapping the same
              // board again opens it again.
              openPlaylistName={pendingPlaylist}
              onPlaylistOpened={clearPendingPlaylist}
              // This panel works out which of the boards shared with me hold
              // audio (one listing per share, on mount). The Boards strip
              // draws the same shares and needs the same answer, so it is
              // reported up here rather than bought twice.
              onSharedPlaylists={setSharedPlaylists}
            />
          </View>

          {/* PAGE 3: FILES — the folder tree with documents (and any media).
              Same contract as MusicVault: clears the measured vault header. */}
          <View style={{ width, height: '100%' }}>
            <FilesVault
              // The chrome rides a native-driver Animated.event on this prop,
              // and lifts its own dock by the same node — otherwise the header
              // parks off screen above a page still reserving its height.
              chromePx={vaultChromePx}
              onScroll={Animated.event(
                [{ nativeEvent: { contentOffset: { y: filesScrollAnim } } }],
                { useNativeDriver: true },
              )}
              topInset={(vaultHeaderH || insets.top + 90) + VAULT_PICKER_GAP}
              bottomInset={tabBarH}
              // The bare safe area the page keeps once the vault header has
              // slid away; the difference is how far it lifts. Same contract as
              // the Boards page above.
              searchTopInset={insets.top}
              onSearchActiveChange={setFilesSearchActive}
              onOpenMedia={openViewerFromList}
              onBulkTag={openBulkTagsFor}
              onUploadHere={pickForFolder}
              getFullUrl={getFullUrl}
              base={(getMediaBaseUrl ? getMediaBaseUrl() : getBaseUrl()).replace(/\/api$/, '')}
              target={filesTarget}
              onTargetConsumed={() => setFilesTarget(null)}
              stack={filesStack}
              onStackChange={setFilesStack}
              onOpenShare={(s) => setFilesStack((st) => [...st, { share: s, folderId: s.folderId }])}
            />
          </View>

        </Animated.ScrollView>

        {/* Boards A-Z rail. The photo timeline's rail lives on the photos page
            itself (it is covered by that page when open), so this instance is
            always the alphabetical, top-down Boards one.

            ON THE BAR, like Music's. Mark, 2026-12-18: "unify both styles
            into one with best recommended for best practice." This list is
            sorted A–Z over 20+ boards and `albumsScrubData` has emitted
            letter marks with their fractions all along — it was already
            feeding the index bar's data shape into the hairline's dress, and
            getting a one-letter label in a bubble sized for "September" for
            it. Every LIST index in the vault is now the same object; the
            hairline is left where its own reasoning applies, which is over
            the photographs. */}
        {albumsScrubEnabled && (
          <TimelineScrubber
            scrollY={albumsScrollYSv}
            maxScroll={albumsMaxScrollSv}
            data={albumsScrubData}
            onJump={handleAlbumsScrubJump}
            inverted={false}
            topInset={(vaultHeaderH || insets.top + 54) + 8}
            bottomInset={Math.max(insets.bottom + 64, tabBarH + 24)}
            accent={theme.colors.primary}
            dark={theme.mode === 'dark'}
            indexBar
          />
        )}

      </View>

      {/* PHOTOS PAGE — the board's contents as a pushed page over the pager.
          overlay mode (not the Modal form) is required: the grid opens the
          viewer, the local picker and the share sheet as Modals, and iOS will
          not present a sibling Modal over an already-open one.

          The zIndex is load-bearing. The vault header (zIndex 20) and the notch
          shield (zIndex 30) are LATER siblings in this same container, so
          without it they paint over the page: you'd see the base header sitting
          on top of the page with the page's own header buried under it.
          box-none on the wrapper so that, when the page is closed and
          EdgeSwipePage renders nothing, this full-screen View doesn't swallow
          taps meant for the pager beneath. */}
      <View style={[StyleSheet.absoluteFillObject, { zIndex: 40 }]} pointerEvents="box-none">
      {/* The canvases. In the same over-the-pager layer as the photos page,
          and `overlay` for the same reason it is: this vault can itself be
          presented inside a Modal, and iOS will not put a second sibling
          Modal over an open one. */}
      <CanvasBoardsPage visible={canvasesOpen} onClose={() => setCanvasesOpen(false)} />

      {/* Choosing the photos for a new album. The vault's picker, not the
          phone's: the library is on the pond, and half of it was never on
          this phone at all. What comes back goes straight to the album sheet,
          which is where it gets its name. */}
      <VaultImagePicker
        visible={pickingForNewAlbum}
        onClose={() => setPickingForNewAlbum(false)}
        onPick={(items) => {
          setPickingForNewAlbum(false);
          openAlbumPickerFor(items);
        }}
        theme={theme}
        api={api}
        getFullUrl={getFullUrl}
        maxSelection={200}
      />

      {/* (The album picker is mounted at the SCREEN ROOT, with the tags sheet
          — see the bottom of this component. It used to sit here, one sibling
          ABOVE the photos page, so the page it was opened from painted over
          it.) */}
      <EdgeSwipePage overlay visible={photosOpen} onClose={closePhotosPage} swipeEnabled={!isSelectMode}>
        <View style={{ flex: 1, backgroundColor: theme.colors.background }}>
          {/* Photos page header — the board title, its edit menu and the photo
              actions that used to sit in the vault header. Same styling; the
              left slot is now the page-back affordance for this pushed page. */}
          <View
            style={[
              styles.floatingHeaderContainer,
              {
                paddingTop: insets.top,
                backgroundColor: theme.colors.background,
                borderBottomWidth: StyleSheet.hairlineWidth,
                borderBottomColor: theme.colors.border,
                zIndex: 20,
              },
            ]}
          >
          {/* Top Row: Title & Actions (Compact) */}
          <View style={[styles.header, { height: SCREEN_TITLE_ROW_H, paddingHorizontal: 16 }]}>
            {/* Back out of the pushed page — the tap equivalent of the
                left-edge swipe EdgeSwipePage provides. Deliberately NOT in the
                fixed 70pt headerLeft slot: that slot exists to keep a centred
                title centred, and it would strand the caret far from the board
                name. Here the caret reads as part of the title. */}
            <TouchableOpacity
              onPress={closePhotosPage}
              style={styles.headerBackInline}
              hitSlop={HIT_SLOP_10}
              accessibilityRole="button"
              accessibilityLabel="Back to boards"
            >
              <Icon name="chevron-left" size={28} color={theme.colors.textPrimary} />
            </TouchableOpacity>
  
            {/* Title — the open board's name, sitting directly after the caret.
                Falls back to "All Photos" for the unfiltered library. */}
            <View style={styles.headerTitleSlot}>
              {selectedAlbum !== 'All' ? (
                // Board detail header: name + live metadata (count / latest) with
                // the board's edit menu (rename / delete) one tap away — the same
                // context menu the Boards overview uses on long-press.
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <View style={{ flexShrink: 1 }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
                      <Text style={[styles.headerTitle, { color: theme.colors.textPrimary }]} numberOfLines={1}>
                        {selectedAlbum}
                      </Text>
                      {/* Published-state cue. Deliberately a small tinted globe
                          rather than a badge or a pill: it must be noticeable
                          when you look for it and silent when you don't. Tapping
                          it opens the same board menu, where the link lives. */}
                      {selectedAlbumIsLive && (
                        <TouchableOpacity
                          onPress={() => showAlbumOptions(selectedAlbum)}
                          hitSlop={HIT_SLOP_10}
                          accessibilityRole="button"
                          accessibilityLabel={`${selectedAlbum} is live on the web. Open board options`}
                        >
                          <Icon
                            name="web"
                            size={14}
                            color={theme.colors.accentSuccess || theme.colors.accentInk}
                          />
                        </TouchableOpacity>
                      )}
                    </View>
                    {!!albumCounts[selectedAlbum] && (
                      <Text style={{ fontSize: 11.5, color: theme.colors.textTertiary, marginTop: 1 }} numberOfLines={1}>
                        {/* While filtered, the count says so — otherwise a
                            board that shows 12 of its 87 photos looks broken. */}
                        {filtersDirty && uploadDisplayItems.length !== albumCounts[selectedAlbum]
                          ? `${uploadDisplayItems.length} of ${albumCounts[selectedAlbum]} items`
                          : `${albumCounts[selectedAlbum]} item${albumCounts[selectedAlbum] === 1 ? '' : 's'}`}
                        {albumLatestDates[selectedAlbum]
                          ? ` · ${new Date(albumLatestDates[selectedAlbum]).toLocaleDateString('en-US', { month: 'short', year: 'numeric' })}`
                          : ''}
                        {selectedAlbumIsLive ? ' · ' : ''}
                        {selectedAlbumIsLive ? (
                          <Text style={{ color: theme.colors.accentSuccess || theme.colors.accentInk }}>
                            on the web
                          </Text>
                        ) : null}
                      </Text>
                    )}
                  </View>
                  {/* SHARING, straight from the open board (Mark,
                      2026-12-30: the settings button should "also be on open
                      of the board itself"). The grid's panels carry a cog in
                      their corner; opening one lost it, and the way back to
                      the same card was through the menu beside this — two
                      taps and a guess, for the control the board's own tile
                      offers in one.

                      Its own glyph rather than a row in that menu: the cog
                      IS the affordance the owner is following in from, so it
                      has to look like the thing they just pressed. */}
                  <TouchableOpacity
                    testID="board-page-share-settings"
                    onPress={() => setShareAlbumName(selectedAlbum)}
                    hitSlop={HIT_SLOP_10}
                    accessibilityRole="button"
                    accessibilityLabel={`Sharing for ${selectedAlbum}`}
                  >
                    <Icon name="cog-outline" size={20} color={theme.colors.textMuted} />
                  </TouchableOpacity>
                  <TouchableOpacity
                    onPress={() => showAlbumOptions(selectedAlbum)}
                    hitSlop={HIT_SLOP_10}
                    accessibilityLabel={`Edit board ${selectedAlbum}`}
                  >
                    <Icon name="dots-horizontal-circle-outline" size={20} color={theme.colors.textMuted} />
                  </TouchableOpacity>
                </View>
              ) : (
                // Reached by opening the unfiltered library rather than a named
                // board — it's still a board's page, so it gets a board's title.
                <Text style={[styles.headerTitleLarge, { color: theme.colors.textPrimary }]} numberOfLines={1}>
                  <Text style={{ fontWeight: '100' }}>All </Text>
                  <Text style={{ fontWeight: '400' }}>Photos</Text>
                </Text>
              )}
            </View>
  
            <View style={[styles.headerRight, { justifyContent: 'center' }]}>
              {/* Uploads Action: Search & Select Buttons */}
              {/* Plain View, not Animated: these used to cross-fade with the
                  pager because the grid was a pager page. On its own page they
                  are simply always present. */}
              <View style={{
                position: 'absolute', right: 0,
                flexDirection: 'row', alignItems: 'center', gap: 16,
              }}>
                {/* Filter & arrange. This replaced a bare icon that flipped
                    between a camera and a clock: it changed the grid's order
                    with no word anywhere saying so, and read as a camera
                    button. Search folded in with it — one control for "what am
                    I looking at", rather than three unlabelled glyphs.
                    Long-press lands straight in the search field, so the most
                    common action still costs one gesture. */}
                <TouchableOpacity
                  testID="gallery-filter-toggle"
                  onPress={() => { setFilterSheetFocusSearch(false); setIsFilterSheetOpen(true); }}
                  onLongPress={() => { impactHaptic('medium'); setFilterSheetFocusSearch(true); setIsFilterSheetOpen(true); }}
                  delayLongPress={280}
                  hitSlop={HIT_SLOP_10}
                  accessibilityRole="button"
                  accessibilityLabel={filtersDirty
                    ? 'Filter and arrange. Filters are active. Long-press to search.'
                    : 'Filter and arrange. Long-press to search.'}
                >
                  <View>
                    <Icon
                      name="tune-variant"
                      size={24}
                      color={filtersDirty ? theme.colors.primary : theme.colors.textPrimary}
                    />
                    {/* Active-state dot. Density changes deliberately don't
                        light it — badging a viewing preference cries wolf. */}
                    {filtersDirty && (
                      <View style={{
                        position: 'absolute', top: -1, right: -2,
                        width: 7, height: 7, borderRadius: 4,
                        backgroundColor: theme.colors.primary,
                        borderWidth: 1.5, borderColor: theme.colors.background,
                      }} />
                    )}
                  </View>
                </TouchableOpacity>
                <TouchableOpacity
                  testID="gallery-select-toggle"
                  onPress={() => {
                    if (isSelectMode) { setBulkTagsOpen(false); leaveSelectMode(); }
                    else { setIsSelectMode(true); }
                  }}
                  hitSlop={HIT_SLOP_10}
                >
                  <Text style={{ color: theme.colors.primary, fontWeight: '600', fontSize: 15, letterSpacing: -0.3 }}>
                    {isSelectMode ? 'Cancel' : 'Select'}
                  </Text>
                </TouchableOpacity>
              </View>

            </View>
          </View>
  
          {/* Photos search */}
          <Animated.View style={{
            height: isUploadsSearchVisible ? 'auto' : 0,
            opacity: uploadsSearchAnim,
            overflow: 'hidden',
            marginHorizontal: 16,
            marginBottom: isUploadsSearchVisible ? 8 : 0,
            transform: [{
              translateY: uploadsSearchAnim.interpolate({
                inputRange: [0, 1],
                outputRange: [-20, 0]
              })
            }]
          }}>
            <View style={[styles.searchContainer, { 
              backgroundColor: theme.mode === 'dark' ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.05)',
              borderRadius: 10, paddingHorizontal: 10, paddingVertical: 6, flexDirection: 'row', alignItems: 'center' 
            }]}>
              <Icon name="magnify" size={18} color={theme.colors.textMuted} />
              <AppTextInput
                ref={searchInputRef}
                style={{ flex: 1, marginLeft: 6, color: theme.colors.textPrimary, fontSize: 15, padding: 0 }}
                value={uploadsSearchQuery}
                onChangeText={setUploadsSearchQuery}
                placeholder="Search photos, tags, text…"
                placeholderTextColor={theme.colors.textMuted}
                // Never steals focus: this bar now appears BECAUSE a query
                // exists, and the query is usually being typed in the sheet.
                autoFocus={false}
              />
              {/* Jump — leave the filter and scroll the full timeline to where this
                  tag clusters in time (uploads tab only, when a tag is typed). */}
              {activeTab === 'uploads' && uploadsSearchQuery.trim() !== '' && (
                <TouchableOpacity
                  onPress={handleLocateTag}
                  disabled={jumpBusy}
                  hitSlop={HIT_SLOP_10}
                  style={{ flexDirection: 'row', alignItems: 'center', gap: 3, marginRight: 8 }}
                  accessibilityLabel={`Jump to where ${uploadsSearchQuery.trim()} clusters in the timeline`}
                >
                  {jumpBusy ? (
                    <ActivityIndicator size="small" color={theme.colors.primary} />
                  ) : (
                    <>
                      <Icon name="calendar-search" size={16} color={theme.colors.primary} />
                      <Text style={{ color: theme.colors.primary, fontSize: 12, fontWeight: '700' }}>Jump</Text>
                    </>
                  )}
                </TouchableOpacity>
              )}
              <TouchableOpacity onPress={() => {
                setUploadsSearchQuery('');
                setIsUploadsSearchVisible(false);
              }}>
                <Icon name="close-circle" size={18} color={theme.colors.textMuted} />
              </TouchableOpacity>
            </View>
          </Animated.View>
  
          </View>

            <Animated.View
              style={{ width, height: '100%' }}
            >
              {/* Drag-select responder wraps ONLY the uploads grid: horizontal
                  drags (in select mode, started on a cell) range-select;
                  vertical swipes pass through and scroll normally. The
                  GestureDetector adds two-finger pinch → column count (needs two
                  pointers, so it never fights the one-finger pan/scroll). */}
              <GestureDetector gesture={gridPinch}>
              {/* overflow:hidden clips the grid while it's scaled past the
                  viewport — without it the enlarged cells paint over the header
                  and the tab bar mid-pinch. */}
              <View ref={gridWrapRef} style={{ flex: 1, overflow: 'hidden' }} {...gridDragResponder.panHandlers}>
              <Reanimated.View style={[{ flex: 1 }, gridPinchStyle]}>
              <WindowedGrid
                ref={gridRef}
                // THE GRID'S OWN SCROLLER (PhotoGrid/WindowedGrid; utils/gridWindow
                // has the why and the measurements). Every row is one known
                // height, so which rows are mounted is arithmetic on the scroll
                // offset: nothing is measured, nothing is rendered twice, and
                // every offset this screen computes (the scrubber, a jump, the
                // pinch anchor) is exact, because a row IS `width / gridCols`.
                rowCount={gridRowCount}
                rowHeight={width / gridCols}
                renderRow={renderGridRow}
                // Whatever changes identity when the photos do: it re-arms
                // onEndReached and has the viewable rows said again.
                dataKey={uploadDisplayItems}
                initialViewport={height}
                // Rows are mounted this far beyond the screen each way, so their
                // tiles resolve BEFORE they scroll into view (the iCloud feel).
                //
                // THREE QUARTERS OF A SCREEN each way, down from one and a half
                // (2026-12-26, measured on an iPhone 13). At 1.5 about 84 tiles
                // were mounted, and when a fling comes to rest every mounted
                // tile's thumbnail arrives and is put on screen within the same
                // few frames (a 300ms freeze of the UI thread, once per fling,
                // at the end). Mounting early is not what gets thumbnails here
                // ahead of the finger: prefetchNearbyThumbs warms a page either
                // side of the viewport by itself. So the overscan only has to
                // cover the tiles about to appear, and half of it does.
                overscan={Math.round(height * 0.75)}
                // Two rows at a time: a move of the window costs about the same
                // for one row as for two, so this is half the moves.
                stride={2}
                // Drag-to-dismiss the keyboard when scrolling the grid
                // while the per-tab search input is up.
                keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}
                keyboardShouldPersistTaps="handled"
                // --- DOUBLE-FLIP WORKAROUND ---
                // scaleY(-1): inverts vertically so newest sits at the BOTTOM
                // (load-newest-first pagination, scroll up for older — standard
                // photo-app vertical order).
                // scaleX(-1): ALSO mirror horizontally so within each row reading
                // goes OLD→NEW left-to-right and the newest photo lands
                // BOTTOM-RIGHT — i.e. the whole grid reads in English order
                // (oldest top-left → newest bottom-right), like every other photo
                // app. Each cell + the header/footer carry a matching scaleX(-1)
                // counter-flip (see PhotoGrid/GridRow / header / footer) so only
                // the cell POSITIONS mirror, not their contents. The drag-select
                // column math (applyDragRange) negates its X delta to match.
                // The scroller puts this on its OUTER view, as the list it
                // replaced did.
                style={styles.gridMirror}
                // ------------------------------
                // Inverted grid: paddingTop is the VISUAL BOTTOM. It reserves the
                // floating tab bar's height so the newest row can be scrolled
                // clear of the bar — a photo permanently pinned under it could
                // never be tapped, which is the whole point of the underlay
                // being allowed only on scrollable content.
                contentContainerStyle={[styles.gridContent, { paddingBottom: insets.top + 90, paddingTop: Math.max(insets.bottom + 16, tabBarH + 16) }]}
                showsVerticalScrollIndicator={false}
                onRefresh={handleRefresh}
                refreshing={refreshing}
                onEndReached={handleLoadMore}
                onEndReachedThreshold={2.5}
                // Feed the timeline scrubber: thumb position, month/year bubble,
                // and the scroll range it maps drags onto.
                onScroll={handleGridScrollTimed}
                // Settle triggers — resolve the resting viewport the moment
                // motion ends (drag release or momentum death), instead of
                // waiting for the next touch to generate a scroll event.
                onScrollEndDrag={handleGridDragEnd}
                onMomentumScrollEnd={handleGridScrollSettled}
                scrollEventThrottle={16}
                // Track the centermost video for the autoplay preview (committed
                // on settle by handleGridScrollSettled).
                onViewableRows={handleViewableRows}
                viewableFraction={0.65}
                minimumViewTime={120}
                onContentSizeChange={(w, h) => {
                  gridContentH.current = h;
                  maxScrollSv.value = Math.max(1, h - (gridLayoutH.current || 1));
                  // Consume a pending tag-jump now that the FULL timeline has laid
                  // out (this fires with the virtual content height, so the fraction
                  // maps to a real offset). virtualEnabledRef guards against firing
                  // while still filtered; defer the scroll one frame so it runs
                  // cleanly outside the layout pass.
                  if (pendingJumpRef.current != null && virtualEnabledRef.current) {
                    const frac = pendingJumpRef.current;
                    pendingJumpRef.current = null;
                    if (pendingJumpClearRef.current) { clearTimeout(pendingJumpClearRef.current); pendingJumpClearRef.current = null; }
                    requestAnimationFrame(() => handleScrubJump(frac));
                  }
                }}
                onLayout={(e) => {
                  const lh = e.nativeEvent.layout.height;
                  gridLayoutH.current = lh;
                  maxScrollSv.value = Math.max(1, (gridContentH.current || 1) - lh);
                }}
                empty={(!loading && !isPaginating && !refreshing) ? renderEmpty() : null}
                header={
                  <View style={{ transform: [{ scaleX: -1 }, { scaleY: -1 }] }}>
                    <View style={[styles.bottomContainer, { paddingBottom: 16 }]}>
                    <View style={styles.countContainer}>
                      <Text style={[styles.countText, { color: theme.colors.textSecondary }]}>
                        {activeTab === 'uploads' && shownTotal == null
                          ? ' '
                          : activeTab === 'uploads' && shownTotal > 0
                          ? `${shownTotal.toLocaleString()} ${shownTotal === 1 ? 'Item' : 'Items'}`
                          : photoCount > 0 && videoCount > 0
                            ? `${photoCount} Photos, ${videoCount} Videos`
                            : photoCount > 0 ? `${photoCount} ${photoCount === 1 ? 'Photo' : 'Photos'}`
                            : videoCount > 0 ? `${videoCount} ${videoCount === 1 ? 'Video' : 'Videos'}`
                            : '—'
                        }
                      </Text>
                    </View>
                    <View style={{ alignItems: 'center', width: '100%', marginTop: 8 }}>
                      <View style={{ flexDirection: 'row', gap: 12, width: '100%' }}>
                        <TouchableOpacity style={[styles.actionButton, { flex: 1, backgroundColor: theme.mode === 'dark' ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.04)' }]} onPress={() => handleUpload()} disabled={uploadBusy} activeOpacity={0.7}>
                          <View style={[styles.actionButtonIcon, { backgroundColor: theme.colors.primary + '20' }]}><Icon name="image-plus" size={18} color={theme.colors.primary} /></View>
                          <Text style={[styles.actionButtonText, { color: theme.colors.textPrimary }]}>Upload</Text>
                        </TouchableOpacity>
                        <TouchableOpacity style={[styles.actionButton, { flex: 1, backgroundColor: theme.mode === 'dark' ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.04)' }]} onPress={openLocalSyncGallery} disabled={uploadBusy} activeOpacity={0.7}>
                          <View style={[styles.actionButtonIcon, { backgroundColor: theme.colors.primary + '20' }]}><Icon name="folder-sync" size={18} color={theme.colors.primary} /></View>
                          <Text style={[styles.actionButtonText, { color: theme.colors.textPrimary }]}>Smart Sync</Text>
                        </TouchableOpacity>
                      </View>
                      {/* Live progress lives in the global VaultUploadPill. */}
                    </View>
                  </View>
                  </View>
                }
                footer={
                  <View style={{ transform: [{ scaleX: -1 }, { scaleY: -1 }] }}>
                    <View style={{ paddingTop: 16 }}>
                      {isPaginating && hasMoreUploads && (
                        <View style={styles.phantomSkeletonContainer}>
                          {[...Array(6)].map((_, i) => <ShimmerSkeleton key={`header-skel-${i}`} styles={styles} theme={theme} />)}
                        </View>
                      )}
                    </View>
                  </View>
                }
              />
              </Reanimated.View>
              </View>
              </GestureDetector>
  
            </Animated.View>
          {/* Photos scrubber — the base tree keeps its own instance for the
              Boards A-Z rail; this page is covered by the overlay, so it needs
              its own rail wired to the grid's shared values. */}
          {scrubEnabled && (
            <TimelineScrubber
              scrollY={scrollYSv}
              maxScroll={maxScrollSv}
              data={scrubberData}
              onJump={handleScrubJump}
              inverted
              topInset={(vaultHeaderH || insets.top + 54) + 8}
              // The rail's grab area has to end above the tab bar, or its lowest
              // stretch (newest photos) is untouchable.
              bottomInset={Math.max(insets.bottom + 64, tabBarH + 24)}
              accent={theme.colors.primary}
              dark={theme.mode === 'dark'}
            />
          )}

          {/* Jump-to-newest pill — bottom-CENTRE so it clears the right-edge
              scrubber. Only on the Photos tab; fades IN once scrolled a long way
              from the newest item and fades OUT when back near it (no abrupt pop).
              Tapping animates back to offset 0 (the visual bottom). */}
          {activeTab === 'uploads' && (
            <GridJumpPill
              wanted={gridJumpWanted}
              covered={gridJumpCovered}
              bottom={Math.max(insets.bottom + 24, tabBarH + 12)}
              theme={theme}
              onPress={() => {
                gridJumpingRef.current = true; // suppress re-show during the animation
                if (gridJumpIdleTimer.current) { clearTimeout(gridJumpIdleTimer.current); gridJumpIdleTimer.current = null; }
                try { gridRef.current?.scrollToOffset?.({ offset: 0, animated: true }); } catch (e) { /* mid-layout */ }
                gridJumpWanted.set(false);
              }}
            />
          )}

          {/* Filter & arrange. IN-TREE, inside the photos page — a sibling
              <Modal> over this already-presented EdgeSwipePage overlay renders
              nothing at all on iOS. */}
          <GalleryFilterSheet
            visible={isFilterSheetOpen}
            theme={theme}
            filters={filters}
            chips={filterChips}
            isDirty={filtersDirty}
            facets={facets}
            resultCount={uploadDisplayItems.length}
            totalCount={selectedAlbum === 'All'
              ? (uploadTimeline.total || shownTotal || 0)
              : albumCounts[selectedAlbum]}
            autoFocusSearch={filterSheetFocusSearch}
            // Clear the floating dock, not just the home indicator. This was
            // reserving insets.bottom only, so the dock sat over the tail of
            // the sheet and ate the LAYOUT row. tabBarH is dockOccupied() —
            // card + float gap + inset — and is 0 outside a tab (share target,
            // /vault), where insets.bottom is the right floor instead. The
            // extra 12 lifts the last row clear of the dock rather than
            // leaving it flush against its top edge.
            bottomInset={Math.max(tabBarH, insets.bottom) + 12}
            onChange={setFilters}
            onToggleTag={toggleTag}
            onClearChip={clearChip}
            onReset={resetFilters}
            onClose={() => { setIsFilterSheetOpen(false); setFilterSheetFocusSearch(false); }}
          />
        </View>
      </EdgeSwipePage>
      </View>

      {/* FILES FOLDER PAGES — pushed above the vault's own floating header,
          exactly like the photos page above (same zIndex 40, same box-none
          wrapper so a closed stack doesn't swallow taps meant for the pager).
          Rendered here — not inside FilesVault / the pager page — so the
          vault's opaque header can never paint over a folder page's own
          header (and swallow its taps), and the horizontal pager swipe can
          never reach past it to page the vault underneath. This is C1 from
          the final review: see the "zIndex is load-bearing" note above,
          which is the identical bug the photos page already solved. */}
      {filesStack.length > 0 && (
        <View style={[StyleSheet.absoluteFillObject, { zIndex: 40 }]} pointerEvents="box-none">
          {filesStack.map((level, i) => (level.share ? (
            /* A level inside a folder somebody shared with me. Same slot and
               same chrome as the folder pages beside it — the eye should not
               be able to tell — over a completely separate, read-only data
               path. See SharedFolderPage for why it is not FolderPage with a
               flag on it. */
            <SharedFolderPage
              key={`${level.share.shareId}-${level.folderId || 'root'}-${i}`}
              visible
              share={level.share}
              folderId={level.folderId}
              onClose={() => setFilesStack((s) => s.slice(0, -1))}
              onOpenFolder={(f) => setFilesStack((s) => [...s, { share: level.share, folderId: f.id }])}
              getFullUrl={getFullUrl}
              base={(getMediaBaseUrl ? getMediaBaseUrl() : getBaseUrl()).replace(/\/api$/, '')}
              theme={theme}
              topInset={0}
              bottomInset={tabBarH}
            />
          ) : (
            <FolderPage
              key={`${level.parent}-${i}`}
              visible
              parent={level.parent}
              onClose={() => setFilesStack((s) => s.slice(0, -1))}
              onOpenFolder={(f) => setFilesStack((s) => [...s, { parent: f.id }])}
              onOpenMedia={openViewerFromList}
              onBulkTag={openBulkTagsFor}
              onUploadHere={pickForFolder}
              onAddFromStorage={addFromStorageForFolder}
              getFullUrl={getFullUrl}
              base={(getMediaBaseUrl ? getMediaBaseUrl() : getBaseUrl()).replace(/\/api$/, '')}
              theme={theme}
              topInset={0}
              bottomInset={tabBarH}
            />
          )))}
        </View>
      )}

      {/* Notch Shield */}
      <View style={{ position: 'absolute', top: 0, left: 0, right: 0, height: insets.top, backgroundColor: theme.colors.background, zIndex: 30 }} />

      {/* 2. Compact Static Header.
          It SLIDES away while the boards page is being searched rather than
          unmounting — that is the whole difference between the field jumping
          to the top and gliding there. Staying mounted also keeps
          `vaultHeaderH` (and so every page's `topInset`) constant, so nothing
          below relayouts; the boards page lifts itself by the same distance on
          the same curve. Absolutely positioned, so this transform costs a
          composite and nothing else. */}
      <Animated.View
        pointerEvents={vaultHeaderCollapsed ? 'none' : 'auto'}
        onLayout={(e) => {
          const h = Math.round(e.nativeEvent.layout.height);
          if (h > 0 && h !== vaultHeaderH) setVaultHeaderH(h);
        }}
        style={[
          styles.floatingHeaderContainer,
          {
            paddingTop: insets.top,
            transform: [{
              // Two reasons the header leaves, on one node: a search taking
              // over (boardSearchAnim), and scrolling down the boards
              // (vaultChromePx). They ADD rather than fight — whichever
              // happens first moves it, and the second finds it already gone.
              // The chrome slide stops at the safe area so the notch strip
              // never shows bare page behind the clock.
              translateY: Animated.add(
                boardSearchAnim.interpolate({
                  inputRange: [0, 1],
                  outputRange: [0, -(vaultHeaderH || insets.top + 90)],
                }),
                // Pixels in, pixels out — negated and clamped to this
                // element's own travel, so the header stops when IT is hidden
                // even if the dock below it has further to go.
                vaultChromePx.interpolate({
                  inputRange: [0, Math.max(1, Math.max(0, (vaultHeaderH || insets.top + 90) - insets.top))],
                  outputRange: [0, -Math.max(0, (vaultHeaderH || insets.top + 90) - insets.top)],
                  extrapolate: 'clamp',
                }),
              ),
            }],
            // Gone before it has finished travelling: a header reading
            // "Media Vault" sliding up behind the notch shield is motion you
            // don't want to watch, you just want the room it was using.
            opacity: boardSearchAnim.interpolate({
              inputRange: [0, 0.55],
              outputRange: [1, 0],
              extrapolate: 'clamp',
            }),
            // Solid, not frosted. The header floats over the grid, and a blur
            // here meant photos smeared through the title and tab picker as
            // they scrolled under it — busy behind an area that has to stay
            // legible. The tab bar keeps its blur; that one sits over far less
            // content and reads as chrome.
            backgroundColor: theme.colors.background,
            zIndex: 20,
          }
        ]}
      >
        {/* The vault's own edge, and the app's one separator (STYLE-RULES §1).
            An absolute child pinned to this header's foot rather than a border
            on it: `insetRule` is TWO borders a point apart — a shadow with a
            highlight under it — and a border pair on the header itself would
            draw across its top edge too. Same arrangement the chat header uses. */}
        <View pointerEvents="none" style={[styles.vaultHeaderRule, insetRule(theme)]} />
        {/* Upload progress bar relocated to the bottom (just above the navbar) —
            see the root-level bar near the end of this render. */}

        {/* Top Row: the vault title. The board title, its edit menu and the
            photo actions live on the pushed photos page now, not here. */}
        <View style={[styles.header, { height: SCREEN_TITLE_ROW_H, paddingHorizontal: 16 }]}>
          {/* Only when the vault was opened as an overlay (from the Turtle
              chat), which passes onClose. As a tab there is nothing to go back
              to, so the title sits flush against the padding instead. */}
          {onClose ? (
            <TouchableOpacity
              onPress={onClose}
              style={styles.headerBackInline}
              hitSlop={HIT_SLOP_10}
              accessibilityRole="button"
              accessibilityLabel="Close the vault"
            >
              <Icon name="arrow-left" size={24} color={theme.colors.textPrimary} />
            </TouchableOpacity>
          ) : null}
          <View style={styles.headerTitleSlot}>
            <Text style={[styles.headerTitleLarge, { color: theme.colors.textPrimary }]} numberOfLines={1}>
              <Text style={{ fontWeight: '100' }}>Media </Text>
              <Text style={{ fontWeight: '400' }}>Vault</Text>
            </Text>
          </View>
        </View>

        {/* Bottom Row: Pinterest-style underline tabs. No track, no pill — just
            the labels with a short bar that slides from title to title. The bar
            is sized to the ACTIVE label (measured via onLayout) and interpolated
            off the same pageScrollX as before, so it still tracks the pager 1:1
            through a swipe instead of snapping at the end. */}
        {/* 34 → 42 with the labels at 17: the row's height is as much of the
            breathing room as the gaps in it, and the Planner's picker is set
            to the same numbers so the two headers read as one family — see its
            tabSegText for why the type came back down to 13. */}
        <View style={{ marginHorizontal: 16, marginBottom: 10, height: 40, flexDirection: 'row', position: 'relative' }}>
          {/* Animated Underline */}
          <Animated.View style={{
            position: 'absolute', bottom: 0, left: 0, height: 3,
            width: tabUnderlineWidth,
            // The highlight, not the ink — same as the Planner's bar.
            backgroundColor: theme.colors.accent || theme.colors.accentInfo,
            borderRadius: 2,
            transform: [{ translateX: tabUnderlineX }],
          }} />

          {TABS.map((tab, index) => {
            // Calculate exact opacity based on 1:1 scroll physics
            const inputRange = [(index - 1) * width, index * width, (index + 1) * width];
            const activeOp = pageScrollX.interpolate({ inputRange, outputRange: [0, 1, 0], extrapolate: 'clamp' });
            // 0.6 rather than 1 — an inactive tab is the same ink, plainly not the
            // one you are on. Matches the Planner's picker.
            const inactiveOp = pageScrollX.interpolate({ inputRange, outputRange: [0.6, 0, 0.6], extrapolate: 'clamp' });
            
            const label = VAULT_TAB_LABELS[tab] || tab;

            return (
              <TouchableOpacity
                key={tab}
                style={{ flex: 1, justifyContent: 'center', alignItems: 'center', zIndex: 1 }}
                onPress={() => handleTabPress(tab)}
              >
                {/* Active Bold Text — also the width source for the underline.
                    Measured on the ACTIVE copy because it's the bolder of the
                    two, so the bar never ends up narrower than the text it
                    sits under. */}
                <Animated.Text
                  onLayout={(e) => measureTabLabel(tab, e.nativeEvent.layout.width)}
                  style={{
                    position: 'absolute', fontSize: 13, letterSpacing: 0, fontWeight: '700',
                    color: theme.colors.textPrimary, opacity: activeOp,
                  }}
                >
                  {label}
                </Animated.Text>

                {/* Inactive Regular Text */}
                <Animated.Text style={{
                  fontSize: 13, letterSpacing: 0, fontWeight: '500',
                  color: theme.colors.textPrimary, opacity: inactiveOp
                }}>
                  {label}
                </Animated.Text>
              </TouchableOpacity>
            );
          })}
        </View>
      </Animated.View>

      {/* Upload progress lives in the app-root VaultUploadPill — shown on every
          screen, and when the user hides it, it COLLAPSES to a small chip
          (still visible here in the vault) rather than disappearing. So there's
          no separate vault strip to overlap the bulk-select console or jump on
          reveal. */}

      {/* Board menu — share / rename / delete. Both sheets are in-tree overlays,
          NOT Modals (the vault is already inside one, and a sibling Modal over
          an open Modal silently fails to appear on iOS), which means the
          floating dock draws over them: each reserves `tabBarH`. */}
      {/* SHARE INSIGHTS — pushed by the SHARED badge on a board card. Same
          overlay treatment and zIndex band as the photos page (it sits over the
          pager and under the two sheets, which are later siblings), and
          box-none so a closed page never eats taps meant for the grid. */}
      <View style={[StyleSheet.absoluteFillObject, { zIndex: 45 }]} pointerEvents="box-none">
        {/* A board I am on with other people, opened: what everyone put there,
            and, for whoever may add, the key that puts something of mine on it.
            getBaseUrl is for a phone photo's upload, which does not go through
            `api`. */}
        <SharedBoardPage
          visible={!!openSharedBoard}
          board={openSharedBoard}
          api={api}
          theme={theme}
          getFullUrl={getFullUrl}
          getBaseUrl={getBaseUrl}
          topInset={insets.top + 6}
          bottomInset={tabBarH}
          baseUrl={getBaseUrl?.()}
          onManagePeople={setShareAlbumName}
          onLeft={(left) => setSharedBoards((prev) => prev.filter((b) => boardKey(b) !== boardKey(left)))}
          onClose={() => {
            setOpenSharedBoard(null);
            // The owner may have revoked it while it was open, and leaving is
            // offered from inside the page — re-read so the strip agrees.
            refreshSharedBoards();
          }}
        />

        <ShareInsightsPage
          visible={!!insightsAlbumName}
          albumName={insightsAlbumName}
          api={api}
          theme={theme}
          topInset={insets.top + 6}
          bottomInset={tabBarH}
          onManageLinks={(name) => {
            setInsightsAlbumName(null);
            setShareAlbumName(name);
          }}
          onClose={() => {
            setInsightsAlbumName(null);
            // A link may have been revoked from the page's Manage action — the
            // badge must not keep claiming the board is shared.
            refreshLiveAlbums();
          }}
        />
      </View>

      <AlbumActionsSheet
        visible={!!albumMenuName}
        albumName={albumMenuName}
        subtitle={
          albumCounts[albumMenuName]
            ? `${albumCounts[albumMenuName]} item${albumCounts[albumMenuName] === 1 ? '' : 's'}`
            : 'Board'
        }
        colors={theme.colors}
        api={api}
        bottomInset={tabBarH}
        onShare={() => {
          const name = albumMenuName;
          setAlbumMenuName(null);
          setShareAlbumName(name);
        }}
        onRename={(newName) => {
          const oldName = albumMenuName;
          setAlbumMenuName(null);
          commitAlbumRename(oldName, newName);
        }}
        onDelete={() => {
          const name = albumMenuName;
          setAlbumMenuName(null);
          deleteAlbum(name);
        }}
        onClose={() => setAlbumMenuName(null)}
      />

      {/* Everything about who can see a board: pond members, and public links. */}
      <VaultShareSheet
        visible={!!shareAlbumName}
        subject={{ kind: 'album', id: shareAlbumName, name: shareAlbumName }}
        api={api}
        theme={theme}
        baseUrl={getBaseUrl?.()}
        bottomInset={tabBarH}
        onClose={() => {
          setShareAlbumName(null);
          // Creating or revoking a link happens only in here — re-read so the
          // board header's published cue matches what just changed. Giving a
          // board to a member happens in the same card, so the face stacks are
          // re-read on the same close.
          refreshLiveAlbums();
          refreshAlbumAccess();
        }}
      />

      {/* Bulk tags — the viewer's TagsSheet over the grid, for the whole
          selection. RULE (docs/STYLE-RULES.md §4): an open tags sheet sits
          above every other overlay on the screen — the selection bar, the
          filter sheet, the headers — so it mounts LAST in the screen root
          (ViewerSheet carries zIndex 1000), not inside the photos page. */}
      {/* Pre-upload tags: the SAME sheet. The tags chosen here go on every
          photo of the batch (executeUpload falls back to Phone Uploads when
          none is chosen). The old chip-input modal did not apply its tags
          reliably; this one commits through the same list the viewer and bulk
          tagging use. */}
      {uploadModalVisible && (
        <TagsSheet
          tags={selectedTags}
          suggestions={globalAlbums}
          onChange={setSelectedTags}
          // Drag-down / scrim = cancel (the batch is dropped). DONE = UPLOAD:
          // the header button proceeds with the batch and the chosen tags.
          onClose={dismissUploadModal}
          doneLabel={uploadBusy ? 'Busy' : 'Upload'}
          onDone={() => { if (!uploadBusy) { tapHaptic(); executeUpload(); } }}
          theme={theme}
          title={`Upload ${pendingBatchLabel}`}
          subtitle="Tags go on everything in this upload"
          bottomInset={Math.max(tabBarH, insets.bottom) + 12}
          footer={(
            <Pressable
              onPress={() => { if (!uploadBusy) { tapHaptic(); executeUpload(); } }}
              disabled={uploadBusy}
              accessibilityRole="button"
              accessibilityLabel={uploadBusy ? 'Upload running' : `Upload ${pendingBatchLabel}`}
              testID="upload-confirm"
              style={({ pressed }) => ({
                minHeight: 48,
                borderRadius: 24,
                alignItems: 'center',
                justifyContent: 'center',
                backgroundColor: '#ffffff',
                marginTop: 8,
                marginBottom: 8,
                opacity: uploadBusy ? 0.5 : (pressed ? 0.6 : 1),
              })}
            >
              <Text style={{ color: '#000000', fontSize: 16, fontWeight: '700' }} numberOfLines={1}>
                {uploadBusy ? 'Upload running…' : `Upload ${pendingBatchLabel}`}
              </Text>
            </Pressable>
          )}
        />
      )}
      {bulkTagsOpen && (
        <TagsSheet
          tags={bulkCommonTags}
          suggestions={globalAlbums}
          onChange={changeBulkTags}
          onClose={closeBulkTags}
          theme={theme}
          title="Tags"
          subtitle={`${bulkIdsRef.current.length} photo${bulkIdsRef.current.length === 1 ? '' : 's'} selected`}
          bottomInset={Math.max(tabBarH, insets.bottom) + 12}
        />
      )}

      {/* Which album? Opened from the selection bar and from the viewer, so —
          same rule as the tags sheet above (STYLE-RULES §4) — it is mounted at
          the SCREEN ROOT with its own zIndex, not beside the page that raised
          it. It used to sit one sibling above the photos page and was painted
          over by it: a sheet you press for and cannot see. */}
      {/* Send to somebody in the pond, GRID side. Mounted at the screen root
          in the top zIndex band so it covers the selection bar and the dock
          (STYLE-RULES §4) — and shown only while the viewer is DOWN, because
          the viewer's own copy (above, inside its Modal) is what covers it. */}
      {renderSendInTurtleSheet(!selectedMedia)}

      <AlbumPickerSheet
        visible={!!albumPickerFor}
        albums={albumNamesForPicker}
        count={(albumPickerFor || []).length}
        inAlbums={commonAlbums(albumPickerFor || [], tagsOf)}
        busy={albumPickerBusy}
        onPick={addToAlbum}
        onClose={closeAlbumPicker}
        onEditTags={editTagsFromAlbumPicker}
        bottomInset={Math.max(tabBarH, insets.bottom)}
        theme={theme}
      />
      {/* LAST, because "over everything" is the whole point. */}
      <ScreenPortalHost />
    </View>
    </ScreenPortalProvider>
    </DevProfiler>
  );
}

const createStyles = (theme) =>
  StyleSheet.create({
    // ── Share quality chooser + "gathering full-res" overlay ──
    shareSheetBackdrop: {
      flex: 1,
      backgroundColor: 'rgba(0,0,0,0.55)',
      justifyContent: 'flex-end',
      padding: 14,
    },
    shareSheetCard: {
      backgroundColor: theme.colors.surfaceElevated || theme.colors.surface,
      borderRadius: 18,
      padding: 10,
      paddingTop: 14,
      ...depth(theme, 'overlay'),
    },
    shareSheetTitle: {
      fontSize: 13,
      fontWeight: '600',
      color: theme.colors.textSecondary,
      textAlign: 'center',
      marginBottom: 8,
    },
    shareSheetOption: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 14,
      paddingVertical: 12,
      paddingHorizontal: 12,
      borderRadius: 12,
    },
    shareSheetOptionText: { flex: 1 },
    shareSheetOptionTitle: {
      fontSize: 16,
      fontWeight: '600',
      color: theme.colors.textPrimary,
    },
    shareSheetOptionSub: {
      fontSize: 12,
      color: theme.colors.textTertiary,
      marginTop: 1,
    },
    shareSheetCancel: {
      marginTop: 6,
      paddingVertical: 12,
      borderRadius: 12,
      alignItems: 'center',
      backgroundColor: theme.colors.surface,
      ...depth(theme, 'control'),
    },
    shareSheetCancelText: {
      fontSize: 15,
      fontWeight: '600',
      color: theme.colors.textSecondary,
    },
    sharePreparingBackdrop: {
      flex: 1,
      backgroundColor: 'rgba(0,0,0,0.55)',
      justifyContent: 'center',
      alignItems: 'center',
    },
    sharePreparingCard: {
      backgroundColor: theme.colors.surfaceElevated || theme.colors.surface,
      borderRadius: 16,
      paddingVertical: 24,
      paddingHorizontal: 32,
      alignItems: 'center',
      gap: 14,
      ...depth(theme, 'card'),
    },
    sharePreparingText: {
      fontSize: 14,
      color: theme.colors.textPrimary,
      fontWeight: '500',
    },
    // Like premiumBezel but THEME-AWARE — for floating chrome that sits over the
    // app's own surface (the grid), not over a photo. The dark premiumBezel is
    // correct over images (white icons), but unreadable in light mode over the
    // light grid; this matches the app's elevated surfaces in both modes.
    selectBezel: {
      // Pure monochrome, theme-adaptive: full black-on-white in light, full
      // white-on-black in dark. background is pure #000/#FFF; the hairline edge
      // keeps the pill separated from same-tone content behind it.
      backgroundColor: theme.colors.background,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: theme.mode === 'dark' ? 'rgba(255, 255, 255, 0.18)' : 'rgba(0, 0, 0, 0.18)',
      shadowColor: '#000',
      shadowOffset: { width: 0, height: 4 },
      shadowOpacity: theme.mode === 'dark' ? 0.3 : 0.14,
      shadowRadius: 8,
      elevation: 5,
    },
    // ── The bulk-action pill, and why it is measured rather than laid out ──
    //
    // It used to be alignSelf:'center' with every action at its natural width,
    // so the bar was as wide as its contents wanted to be and the phone had no
    // say — on a 390pt screen the count badge ran off the left edge and Delete
    // off the right, and the widest action (Delete) was the one you could not
    // read. A row that cannot fit cannot be fixed by making its padding
    // smaller; it has to be able to GIVE.
    //
    // So the pill stretches to the inset the wrapper gives it, and the actions
    // divide what is left between them equally. There is no width at which it
    // can overflow, and the one-line labels ellipsize rather than push.
    selectActions: {
      alignSelf: 'stretch',
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: 12,
      paddingVertical: 12,
      borderRadius: 30,
    },
    selectAction: {
      flex: 1,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 6,
      paddingHorizontal: 2,
    },
    selectActionLabel: { fontWeight: '700', fontSize: 14 },
    selectDivider: {
      width: 1, height: 20,
      backgroundColor: theme.colors.borderStrong,
      marginHorizontal: 2,
    },
    container: {
      flex: 1,
      backgroundColor: theme.colors.background,
    },
    // The floating header's own foot, where `insetRule` draws.
    vaultHeaderRule: { position: 'absolute', left: 0, right: 0, bottom: 0 },
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: 16,
      paddingTop: 0,
      paddingBottom: 8,
      borderBottomWidth: 0,
      backgroundColor: 'transparent',
    },
    headerLeft: {
      width: 70,
      alignItems: 'flex-start',
      justifyContent: 'center',
    },
    headerRight: {
      width: 70, // Equal width to headerLeft for true centering
      alignItems: 'flex-end',
      justifyContent: 'center',
    },
    iconButton: {
      width: 36,
      height: 36,
      borderRadius: 10,
      justifyContent: 'center',
      alignItems: 'center',
    },
    closeButton: {
      padding: 8,
      marginLeft: -8,
      width: 40,
    },
    headerTitle: {
      fontSize: 17,
      fontWeight: '700',
      letterSpacing: -0.3,
    },
    // Left-aligned title slot — fills the space between the (optional) back
    // button and the right-hand actions, anchoring the title to the left.
    headerTitleSlot: {
      flex: 1,
      alignItems: 'flex-start',
      justifyContent: 'center',
    },
    // Back caret on the photos page: sits immediately before the board name
    // rather than in the fixed-width headerLeft slot, so the two read as one
    // unit. Negative margin pulls it back to the container's padding edge.
    headerBackInline: {
      width: 30,
      height: 36,
      marginLeft: -8,
      marginRight: 2,
      alignItems: 'flex-start',
      justifyContent: 'center',
    },
    // Root vault heading — larger, hairline display weight to read as a
    // chapter heading rather than UI chrome. Per-word weights are applied
    // inline (Photos = 100, Vault = 400).
    // The app's screen title (utils/headerType). It was tuned alone at 22 and
    // read well alone — but the Planner sat at 20 and Notes at 28, and three
    // tabs at three sizes is the set looking like three apps. The two WEIGHTS
    // stay this header's own: hairline "Media", regular "Vault".
    headerTitleLarge: {
      ...SCREEN_TITLE,
    },
    headerTitleContainer: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
    },
    floatingHeaderContainer: {
      position: 'absolute',
      top: 0,
      left: 0,
      right: 0,
      paddingBottom: 8,
    },
    countContainer: {
      alignItems: 'center',
      justifyContent: 'center',
      paddingVertical: 16,
      backgroundColor: 'transparent',
    },
    countText: {
      fontSize: 13,
      fontWeight: '500',
      textAlign: 'center',
      letterSpacing: 0.5,
    },
    gridContent: {
      padding: 0,
      paddingBottom: 0,
    },
    // Per-cell counter-flip for the scaleX(-1)+scaleY(-1) mirrored grid (see the
    // grid list's DOUBLE-FLIP note). Hoisted to a StyleSheet constant so it's one
    // shared reference instead of a fresh {transform:[...]} object+array allocated
    // per cell per render in the hottest scroll path.
    cellFlip: { transform: [{ scaleX: -1 }, { scaleY: -1 }] },
    // One row of tiles (PhotoGrid/GridRow), placed by the grid's scroller at
    // its own top. NOT flipped: the row stays mirrored with the grid so its
    // first photo lands on the right; only the cells inside it are turned back.
    gridRow: { flexDirection: 'row', position: 'absolute', left: 0, right: 0 },
    // The grid's mirror (see the DOUBLE-FLIP note on the grid itself).
    gridMirror: { flex: 1, transform: [{ scaleX: -1 }, { scaleY: -1 }] },
    // NO `depth()` HERE, and that is a fix rather than an omission.
    //
    // It carried `depth(theme, 'control')` — a 3pt shadow — on every cell,
    // and the shadow could never be seen by anyone. Twice over: the tiles
    // butt together (THUMBNAIL_SIZE is width/3 − 0.5 with margin 0.25, so
    // the gap between two tiles is exactly 0.5pt and a 3pt blur falls under
    // the neighbour), and `overflow: 'hidden'` clips a layer's shadow away
    // on iOS regardless.
    //
    // It was not free, though. `depth()` returns {} unless the theme is
    // LIGHT, so in light mode every live cell carried a shadow with no
    // shadowPath — plus Android's `elevation: 1`, which is a render layer
    // each — and at `drawDistance: height * 1.5` there are ~45-50 of them
    // live at once. That light/dark asymmetry is the tell: if the grid
    // flings smoothly in dark mode and judders in light, this was why.
    thumbnailContainer: {
      width: THUMBNAIL_SIZE,
      height: THUMBNAIL_SIZE,
      margin: 0.25,
      borderRadius: 0,
      overflow: 'hidden',
      backgroundColor: theme.colors.surfaceElevated,
      borderWidth: 0,
    },
    thumbnail: {
      width: '100%',
      height: '100%',
    },
    failedThumbnail: {
      justifyContent: 'center',
      alignItems: 'center',
      backgroundColor: theme.colors.surfaceElevated,
    },
    failedText: {
      fontSize: 10,
      color: theme.colors.textMuted,
      marginTop: 4,
    },
    durationBadge: {
      position: 'absolute',
      bottom: 4,
      right: 4,
      backgroundColor: 'rgba(0,0,0,0.7)',
      paddingHorizontal: 5,
      paddingVertical: 2,
      borderRadius: 4,
      justifyContent: 'center',
      alignItems: 'center',
    },
    durationText: {
      color: '#fff',
      fontSize: 10,
      fontWeight: '600',
      letterSpacing: 0.5,
    },
    documentOverlay: {
      ...StyleSheet.absoluteFillObject,
      justifyContent: 'center',
      alignItems: 'center',
      backgroundColor: theme.colors.surfaceElevated,
    },
    emptyContainer: {
      flex: 1,
      justifyContent: 'center',
      alignItems: 'center',
      paddingVertical: 100,
    },
    emptyText: {
      fontSize: 18,
      fontWeight: '600',
      marginTop: 16,
    },
    emptySubtext: {
      fontSize: 14,
      marginTop: 8,
      textAlign: 'center',
      paddingHorizontal: 32,
    },
    bottomContainer: {
      paddingHorizontal: 16,
      paddingVertical: 0,
      paddingBottom: 0,
      backgroundColor: 'transparent',
      borderTopWidth: 0,
    },
    phantomSkeletonContainer: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      paddingHorizontal: 0,
      marginBottom: 16,
    },
    uploadButton: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      paddingVertical: 14,
      borderRadius: 12,
      gap: 8,
    },
    uploadButtonText: {
      color: '#fff',
      fontSize: 16,
      fontWeight: '600',
    },
    // New Action Button Styles (Premium)
    actionButton: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'flex-start',
      paddingVertical: 12,
      paddingHorizontal: 16,
      borderRadius: 14,
      gap: 12,
    },
    actionButtonIcon: {
      width: 36,
      height: 36,
      borderRadius: 10,
      justifyContent: 'center',
      alignItems: 'center',
    },
    actionButtonText: {
      fontSize: 15,
      fontWeight: '600',
    },
    searchContainer: {
      // Search container styles applied inline
    },
    // Full-screen viewer styles

    // (viewerScrollContent lived here for the old zoom ScrollView's
    // contentContainer. ZoomableView transforms in place, so it is gone.)
    // Upload modal styles
    uploadModalOverlay: {
      flex: 1,
      backgroundColor: 'rgba(0,0,0,0.5)',
      justifyContent: 'center',
      alignItems: 'center',
    },
    uploadModalContent: {
      width: width * 0.85,
      padding: 24,
      borderRadius: 16,
      elevation: 5,
      shadowColor: '#000',
      shadowOffset: { width: 0, height: 2 },
      shadowOpacity: 0.25,
      shadowRadius: 4,
    },
    uploadModalTitle: {
      fontSize: 18,
      fontWeight: 'bold',
      marginBottom: 16,
      textAlign: 'center',
    },
    uploadModalLabel: {
      fontSize: 14,
      marginBottom: 8,
    },
    quickSelectScroll: {
      flexGrow: 0,
      marginBottom: 16,
    },
    // NOTE: the five `tagAutocomplete*` keys used to be defined HERE as well as
    // further down this same object. A later duplicate key simply overwrites an
    // earlier one, so this copy never rendered — editing it (a bordered strip
    // with 16pt spacing) changed nothing on screen. Only the definitions below
    // are live; keep it that way.
    quickSelectChip: {
      paddingHorizontal: 12,
      paddingVertical: 6,
      borderRadius: 16,
      backgroundColor: 'rgba(0,0,0,0.05)',
      marginRight: 8,
    },
    quickSelectText: {
      fontSize: 13,
      color: theme.colors.textPrimary,
    },
    uploadModalButtons: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      gap: 12,
    },
    uploadModalButton: {
      flex: 1,
      paddingVertical: 12,
      borderRadius: 8,
      alignItems: 'center',
    },
    // Keyboard Accessory Styles (iOS)
    keyboardAccessoryContainer: {
      flexDirection: 'row',
      justifyContent: 'flex-end',
      paddingHorizontal: 16,
      paddingVertical: 10,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: 'rgba(0,0,0,0.1)',
    },
    keyboardAccessoryButton: {
      paddingHorizontal: 12,
      paddingVertical: 4,
    },
    keyboardAccessoryText: {
      fontSize: 16,
      fontWeight: '600',
    },
    // Progress Bar Styles
    // Chip Input Styles for Tag Editor
    chipInputContainer: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      alignItems: 'center',
      borderWidth: 1,
      borderRadius: 10,
      padding: 8,
      minHeight: 52,
      marginBottom: 16,
    },
    chip: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingVertical: 6,
      paddingHorizontal: 10,
      borderRadius: 16,
      marginRight: 6,
      marginBottom: 6,
      gap: 4,
    },
    chipText: {
      color: theme.colors.background,
      fontSize: 13,
      fontWeight: '600',
    },
    chipTextInput: {
      flex: 1,
      minWidth: 100,
      fontSize: 15,
      paddingVertical: 6,
      marginBottom: 6,
    },
    tagAutocompleteContainer: {
      marginBottom: 12,
    },
    tagAutocompleteLabel: {
      fontSize: 11,
      fontWeight: '500',
      textTransform: 'uppercase',
      letterSpacing: 0.5,
      marginBottom: 6,
    },
    tagAutocompleteScroll: {
      flexGrow: 0,
      maxHeight: 44,
    },
    tagAutocompleteChip: {
      paddingHorizontal: 12,
      paddingVertical: 8,
      borderRadius: 16,
      backgroundColor: theme.colors.surfaceElevated,
      marginRight: 8,
      borderWidth: 1,
      borderColor: theme.colors.border,
      ...depth(theme, 'raised'),
    },
    tagAutocompleteChipText: {
      fontSize: 13,
      fontWeight: '600',
      color: theme.colors.textPrimary,
    },
    // Large file warning badge
    largeFileBadge: {
      position: 'absolute',
      top: 4,
      left: 4,
      backgroundColor: 'rgba(220, 38, 38, 0.85)', // Red warning background
      paddingHorizontal: 4,
      paddingVertical: 2,
      borderRadius: 4,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 2,
    },
    largeFileText: {
      color: '#fff',
      fontSize: 9,
      fontWeight: 'bold',
      letterSpacing: 0.5,
    },
    // Reusable layout patterns (extracted from inline JSX)
    scrollHorizontal: {
      flexGrow: 0,
      maxHeight: 40,
    },
    // Metadata Drawer Styles
  });
