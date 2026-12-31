import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  View, Text, TouchableOpacity, FlatList, ActivityIndicator, StyleSheet, Pressable, Alert,
  Animated, Keyboard, ScrollView, useWindowDimensions,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { SCREEN_TITLE } from '../../../utils/headerType';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import * as FileSystem from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';
import { useSharedValue } from 'react-native-reanimated';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import { useTheme } from '../../../context/ThemeContext';
import { useDownloads } from '../../../context/DownloadsContext';
import { useMusicPlayer, useMusicProgress } from '../../../context/MusicPlayerContext';
import { useServer } from '../../../context/ServerContext';
import { useOpenTarget } from '../../../context/OpenTargetContext';
import { titleOf, sourceOf, resolveMediaUrl } from '../../../services/musicTrackMapper';
import { TAP_ONLY } from '../../../utils/pressBehavior';
import { tapHaptic } from '../../../utils/haptics';
import { matchesQuery } from '../../../utils/fuzzyMatch';
import { sendOrQueue, subscribe as subscribeOfflineQueue, loadQueue } from '../../../services/offlineQueue';
import {
  GUESTS_KEY, addGuest, decodeGuests, encodeGuests, forgetGuest, guestIdsFor,
  guestNames, guestPlaylistsOf, removeGuest,
} from '../../../services/playlistGuests';
import TrackActionsSheet from './TrackActionsSheet';
import PlaylistActionsSheet from './PlaylistActionsSheet';
import NowPlayingCard, { BUBBLE_MARGIN, BUBBLE_SIZE, restingBandOf } from './NowPlayingCard';
import FloatingBubble, { boundsFor } from '../../../components/FloatingBubble';
import { useMusicBall } from '../../../context/MusicBallContext';
import { andBarScroll, noteBarScroll } from '../../../utils/dockBar';
import { hasStrip, leavesMusic } from '../../../utils/musicMini';

/**
 * The focus chat head's own ground — a near-black that the accent can be
 * measured against. Two, because a break should not look like work.
 */
const FOCUS_BUBBLE_FOCUS = '#2A2320';
const FOCUS_BUBBLE_BREAK = '#1F3A2E';
import { AppPortal } from '../../../components/ScreenPortal';
import { tempoOf } from '../../../services/trackTempo';
import EdgeSwipePage from './EdgeSwipePage';
import TimelineScrubber, { INDEX_BAR_REACH, INDEX_HANDLE_REACH } from './TimelineScrubber';
import TranscriptionPanel from '../../../components/TranscriptionPanel';
import FaceStack from '../../../components/FaceStack';
import FollowAlongTranscript from '../../../components/FollowAlongTranscript';
import { getResult, statusOfError } from '../../../services/transcriptions';
import { getRecordings, loadRecordings, subscribeRecordings } from '../../../services/transcriptionStore';
import {
  TRANSCRIBED_PLAYLIST, pendingRowForMedia, transcribedMediaIds, transcriptRowForMedia,
} from '../../../utils/transcriptionRecordings';
import { captionAt } from '../../../utils/followAlong';
import {
  VOICE_RECORDINGS_LABEL, VOICE_RECORDINGS_TAG, recordingCountLabel, recordingPlaylistIndex,
  tagsWithVoiceRecording, tagsWithoutVoiceRecording, isVoiceRecording, audioTags,
} from '../../../utils/voiceRecordings';
// The vault's ONE search: the same pill, the same lift, the same result rows
// the Boards and Files tabs use. Music had no search at all, which meant the
// only route to a track was to scroll the whole library.
import { VaultFilterField, VaultResultRow, VaultSearchDock, useVaultSearch, PICKER_GAP } from './VaultSearchDock';
import { rankTracks, trackCountLabel } from './trackSearch';
// …and the same field's OTHER scope: the web. The library is still the
// default; see services/webMusicSearch for what a web result is and why it
// plays through the pond rather than from YouTube.
import SearchScopeToggle from './SearchScopeToggle';
import MusicWebResultRow from './MusicWebResultRow';
import MusicWebResultSkeleton from './MusicWebResultSkeleton';
import { preparingLabel } from '../../../services/preparingProgress';
import {
  LIBRARY_SCOPE, WEB_SCOPE, WEB_DEBOUNCE_MS,
  createRowWarmer, enqueueWebDownload, pondMessage, searchWebMusic, shouldSearchWeb,
  warmWebMusic, webPreviewRow, webRowId, webSearchStatus,
} from '../../../services/webMusicSearch';
import { SCROLL_INDICATOR } from '../../../utils/scrollIndicator';
import { mixHex, readableOn } from '../../../utils/accentColor';
import { useOfflineMusic } from '../../../utils/useOfflineMusic';
import { formatBytes } from '../../../services/musicOfflineStore';
import { rowOfflineAppearance } from './musicRowAppearance';
import { trackCoverUri } from './trackCover';
import PlaylistSleeve, { coversOfLists, playlistCovers } from './PlaylistSleeve';
import TrackSleeve from './TrackSleeve';
// Telling a shared PLAYLIST from a shared photo board: both arrive from
// `/api/shared-albums`, which has no idea music exists. The predicate and the
// all-or-nothing rule live with the one that answers the same question about
// your OWN boards, so the two pages can never disagree about what a board is.
import { isAudioRow, sharedBoardFacts } from '../../../utils/musicBoards';

// Tags double as playlists for audio: the vault already models "a named group of
// media" as a tag, so a music playlist is just a tag on an audio row.
//
// The parser itself lives in utils/voiceRecordings, which has to read the same
// column to answer "is this a recording" — two parsers for one JSON string is
// how the playlist a track shows and the section it lands in start disagreeing.
const tagsOf = audioTags;

// The music player's single tint. `accent` is the user's chosen highlight
// colour, folded into the palette by ThemeContext — so the player follows
// whatever the rest of the app is tinted with instead of being permanently
// green. accentInfo is the same value (ThemeContext repoints it) and is the
// fallback for any theme that predates `accent`.
const MUSIC_TINT = (c) => c.accent || c.accentInfo || c.primary;

/**
 * How much accent the little square behind a row's glyph carries. Named
 * because TWO things are derived from it — the tile's fill and the glyph's
 * colour — and the day they are worked out from different numbers is the day
 * the contrast guarantee below stops being a guarantee. '22' is this as hex.
 */
const ART_TINT_ALPHA = 0x22 / 255;

/**
 * How long the playing row takes to light up, and to let go.
 *
 * Out is slower than in, the same way the dock's press is: arriving somewhere
 * is a thing you did, leaving is a thing that stops, and a backdrop that
 * snapped away would pull the eye to the row you just left rather than the one
 * you chose. Both well inside the band where motion still reads as a response.
 */
/**
 * Secondary text and glyphs ON the playing row's dark panel.
 *
 * Fixed rather than taken from the theme, because the panel is fixed: in
 * LIGHT mode the row is the only dark surface on the page, so the theme's
 * tertiary tone (a grey chosen to sit on cream) would be all but invisible
 * on it. This is the same relationship to its own background that
 * `textTertiary` has to the page.
 */
const ON_DARK_DIM = 'rgba(255,255,255,0.62)';

const ROW_FADE_IN_MS = 160;
const ROW_FADE_OUT_MS = 260;

/**
 * THE PLAYING ROW'S BACKDROP — a dark panel that fades in under the track that
 * is actually playing.
 *
 * Its own component for one reason: it needs an animated value PER ROW, and
 * the rows are built inside a `renderItem` callback where a hook cannot go.
 * Without that, changing track could only cut — and a cut between two rows a
 * list apart reads as the list flickering rather than as the selection moving.
 *
 * `useNativeDriver`, so the fade runs on the UI thread and survives the JS
 * work a track change actually involves (the player starting, the artwork
 * resolving, the list re-rendering). An opacity is the one thing that can be
 * driven natively here; animating the COLOUR could not be.
 *
 * Drawn as the row's bottom-most layer — before the download's progress fill
 * and before the title — so everything else still paints over it.
 */
function PlayingRowBackdrop({ active, color }) {
  const fade = useRef(new Animated.Value(active ? 1 : 0)).current;
  // What `fade` was last told to be. The initial value already matches
  // `active`, so the first run of the effect below has nothing to do.
  const settledAt = useRef(active);
  useEffect(() => {
    /**
     * NOTHING TO ANIMATE ON MOUNT, and skipping it is the point.
     *
     * This effect fires once when the row mounts, where `active` is whatever
     * the value was constructed with — so it was starting a 260 ms native
     * animation from 0 to 0 for every row that scrolled into the window.
     * During a fling that is a new native animation per cell, several times a
     * second, all of them no-ops. The guard also covers a re-render that
     * changed nothing.
     */
    if (settledAt.current === active) return;
    settledAt.current = active;
    Animated.timing(fade, {
      toValue: active ? 1 : 0,
      duration: active ? ROW_FADE_IN_MS : ROW_FADE_OUT_MS,
      useNativeDriver: true,
    }).start();
  }, [active, fade]);
  return (
    <Animated.View
      testID="music-row-backdrop"
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[StyleSheet.absoluteFill, { backgroundColor: color, opacity: fade }]}
    />
  );
}

// Outbox key for a track rename — one pending rename per track, newest wins.
const renameKey = (id) => `media:${id}:originalName`;

// The two halves of the search field. Mine leads because it is both the
// default and the common errand; the web is the thing you reach for when
// what you have has already failed you.
//
// "My music" rather than "My library": this scope stopped being just the
// library when search started covering the tracks other people shared with
// me, and a label that says library over a result reading "From Michelle"
// is the control contradicting its own output.
const SEARCH_SCOPES = [
  {
    value: LIBRARY_SCOPE,
    label: 'My music',
    accessibilityLabel: 'Search my music and anything shared with me',
  },
  { value: WEB_SCOPE, label: 'Web', accessibilityLabel: 'Search the web for music' },
];

// "No web search is happening", as ONE value rather than a fresh object each
// time. The reset below returns this identity when it is already current, so
// React bails out instead of re-rendering — and a re-render of this page is
// not free: useFocusEffect refetches the library on each one.
const NO_WEB_SEARCH = { results: [], loading: false, error: null, searched: '' };

/**
 * When a row counts as being looked at.
 *
 * Half a row visible is "on screen" — a row the thumb is holding at the very
 * bottom edge is the next one you read. How long a scroll settles before the
 * pond hears about it is createRowWarmer's business.
 */
const VISIBLE_ROWS = { itemVisiblePercentThreshold: 50 };

/**
 * ONE separator, at module scope, for all nine lists on this page.
 *
 * `ItemSeparatorComponent={() => <View …/>}` reads as free and is not: the
 * arrow is a new component TYPE on every render of this page, and React
 * cannot reconcile two different types — it unmounts the old subtree and
 * mounts a new one. So every hairline in the mounted window was torn down
 * and rebuilt whenever anything on this page changed, which with ~130 rows
 * live is ~130 needless mount/unmount pairs per render.
 *
 * `styles` is declared at the foot of this file and read at RENDER time, not
 * at definition, so this sitting above it is fine.
 */
const TrackSeparator = () => <View style={styles.trackSep} />;

/**
 * ── HOW MUCH OF THE LIBRARY STAYS MOUNTED ────────────────────────────────
 *
 * Mark, 2026-12-10: scrolling here "is a bit jittery and it's almost like
 * it's missing some frames".
 *
 * A track row costs 12 native views (measured). FlatList's default
 * `windowSize` is 21 — twenty-one SCREENFULS, ten either side of the one you
 * are looking at (`windowSizeOrDefault`, VirtualizedListProps.js). A row is
 * 64pt, so a phone shows about eleven and the default window is ~230 rows:
 * for a library of 300 tracks that is essentially ALL of it mounted, ~2,800
 * views, every one walked on every layout pass and every re-render.
 *
 * 11 is five screens either side — still far more buffer than a fling can
 * outrun, and less than half the resident view count. Deliberately not
 * lower: the symptom being fixed is jitter, and a window so tight that a
 * fast fling outruns it trades jitter for blank rows, which is worse.
 */
const LIST_WINDOW = 11;
/**
 * …and until the page has been looked at once, the rows on the first screen.
 * The whole Library is mounted together, so opening Boards built 120 track rows
 * for somebody who may never come here, and every other page went on paying to
 * have them walked (see removeClippedSubviews below).
 */
const LIST_WINDOW_UNSEEN = 1;

/**
 * The gutter the rows keep on the RIGHT, where the duration and the ⋯ are.
 *
 * Tighter than the left (ROW_PAD_H, 16) on purpose. Mark asked three times
 * over 2026-12-25/26 for these two nearer the edge, and the thing holding
 * them out was never padding — it was the index rail, whose touch strip
 * takes a TAP as well as a drag (`onBegin` seeks on touch-down), so a ⋯
 * underneath it scrubbed the list instead of opening a menu. Every value
 * tried was a compromise between the two because they were stacked on the
 * same edge.
 *
 * They are not stacked any more. The rail's touch strip starts INBOARD
 * (TimelineScrubber's INDEX_RIGHT, 36) and grows inward from there, so the
 * outer 36pt is the row's alone and this can simply be the number he asked
 * for. Only the hairline is drawn out here, on the bezel itself.
 */
const ROW_EDGE_PAD = 12;
/** The space between a row's own children. Named because DUR_LANE counts it. */
const ROW_GAP = 12;
/** The ⋯ button's box: the 22pt glyph plus its own 2pt of leading padding. */
const MORE_BTN_W = 24;
/**
 * …and the DURATION's extra standoff, because it is the one thing in the row
 * the rail would otherwise be drawn straight through.
 *
 * The ⋯ is outboard of everything the rail draws inboard (ROW_EDGE_PAD +
 * MORE_BTN_W = 36, which is exactly where the touch strip starts) and needs
 * nothing. The duration lands right behind it: at the plain gap its right
 * edge is 48, and the rail's track and alphabet run 48 → 73, so every time
 * would be printed over — "59:59" with a letter in the middle of it. Mark's
 * standing rule is that nothing oversets its container, and "let the ⋯
 * overset" was not a licence for it.
 *
 * So the duration is pushed in past INDEX_BAR_REACH plus a little air. The
 * lane it leaves is where the rail is drawn, which is why the row looks
 * slightly airy there when the rail has faded — that gap is the rail's seat.
 */
const DUR_LANE = Math.max(0, (INDEX_BAR_REACH + 4) - (ROW_EDGE_PAD + MORE_BTN_W + ROW_GAP));
/**
 * ── THE SORT LINE KEEPS THE RAIL'S LANE TOO ──────────────────────────────
 *
 * The duration is not the only thing that sits under the rail: "277 tracks
 * · Recent" is the last line of the list's header, directly above the
 * first track, which is exactly where the rail now begins. Unlike the
 * duration — pushed in by DUR_LANE for the same reason — the sort key was
 * laid straight through it.
 *
 * The larger of the two dresses' reaches, because this line is shown in
 * both and the bar changes under it when you press the very control being
 * kept clear. It lands just inboard of where the durations end, so the
 * sort key reads as the head of that column rather than as something
 * pushed off the edge.
 *
 * The search dock does NOT take this lane. It sits above where the line
 * starts, so nothing of the rail is drawn across it, and Mark wants that
 * field edge to edge.
 */
const RAIL_LANE = Math.max(16, Math.max(INDEX_BAR_REACH, INDEX_HANDLE_REACH) + 4);
/**
 * The gutter every row in this file keeps, named because the rail clearance
 * is now expressed as "the gutter plus the strip" and the two have to agree.
 */
const ROW_PAD_H = 16;
/** A screenful and a bit, so the first paint is one batch rather than two. */
const LIST_INITIAL = 14;
/**
 * Cells mounted per batch while scrolling. The default 10 is tuned for cheap
 * rows; these carry an image, and a batch is put on screen in one frame, so a
 * big one is a dropped frame. Notes and Boards take 3; these rows are half as
 * tall, so a fling needs twice as many.
 */
const LIST_BATCH = 4;

const clearedWebSearch = (prev) => (
  prev.results.length || prev.loading || prev.error || prev.searched ? NO_WEB_SEARCH : prev
);

const fmtTime = (sec) => {
  if (!Number.isFinite(sec) || sec < 0) return '0:00';
  const s = Math.floor(sec);
  const m = Math.floor(s / 60);
  return `${m}:${String(s % 60).padStart(2, '0')}`;
};

/**
 * topInset — height to clear at the top. As a page of the vault's pager the
 * component sits UNDER that screen's absolutely-positioned header (title + the
 * Boards/Music picker), so the caller passes the header's measured height plus
 * the gap; without it the first track cards render behind the picker.
 *
 * onClose — only supplied when MusicVault is pushed as its own screen. In the
 * pager there is nothing to go back to and the vault header already names the
 * page, so the internal back/title row is omitted.
 */
/**
 * Track order inside a playlist: by TITLE, read the way a person reads it.
 *
 * `numeric` is the whole point — plain string order puts "No10" before "No9",
 * because '1' sorts before '9' one character at a time. With it, the run of
 * digits is compared as a number, so No01 … No09, No10, No11 come out in the
 * order the names obviously mean. `sensitivity: 'base'` so case and accents do
 * not split a run either.
 *
 * A playlist arrives in whatever order the library handed it over, which is
 * newest-first — right for a library, wrong for a CD whose tracks are numbered.
 */
const byTitleNatural = (a, b) => String(titleOf(a) || '')
  .localeCompare(String(titleOf(b) || ''), undefined, { numeric: true, sensitivity: 'base' });

export default function MusicVault({
  onClose, topInset = 0, bottomInset = 0, chromePx, chromeScrollAnim,
  /**
   * IS THIS PAGE THE ONE ON SCREEN.
   *
   * Only the index rail reads it, and only to not exist while you are
   * looking at Boards or Files. Both of the gallery's own rails have had
   * this condition since they were written (`pagerTab === 'albums'`,
   * `activeTab === 'uploads'`) and this one never did — so the Music page's
   * rail was mounted and live over every tab in the vault, which is one
   * mid-swipe frame away from being drawn on somebody else's page. Defaults
   * TRUE so a caller that does not pass it (the tests, and any future host)
   * gets the rail rather than silently losing it.
   */
  pageActive = true,
  // Search, on the same contract the Boards and Files pages use: the query is
  // the vault's (so it survives a swipe away and back), and searchTopInset is
  // the bare safe area left once the vault header has stood down — the
  // difference between the two insets is how far this page lifts.
  query = '', onQueryChange, searchTopInset, onSearchActiveChange,
  // Reported up so the host can lift this page over its own header while the
  // now-playing panel is open — see the note by nowPlayingOpen.
  onNowPlayingChange,
  /**
   * OPEN STRAIGHT ONTO ONE PLAYLIST, asked for from outside.
   *
   * The Boards grid can now tell that a board is entirely music and sends you
   * here instead of into a photo grid (utils/musicBoards). It arrives as a
   * NAME rather than as a call into this page's state because the two pages
   * are siblings in a pager — the host owns which one is showing, and a
   * handle reaching sideways into a sibling's internals is the thing that
   * makes a pager impossible to follow.
   *
   * The host clears it through `onPlaylistOpened`, so re-tapping the same
   * board opens it again rather than the prop sticking at a name this page
   * has already honoured.
   */
  openPlaylistName = null,
  onPlaylistOpened,
  /**
   * (rows) => void — every board shared with me that holds audio, each one
   * carrying its tracks and whether it is ENTIRELY music (`isMusic`).
   *
   * Reported up because the Boards page needs the same answer for its
   * "Shared with you" strip and this page has already bought it: see the
   * effect that calls this.
   */
  onSharedPlaylists,
}) {
  const { theme, isDark, soundwave, grain, musicMini } = useTheme();
  // Where this page leaves what only it knows, for the root-level panel
  // and ball to read. Null outside the provider — which is how this page's
  // own tests mount without one.
  const musicSeam = useMusicBall();
  // Read inside the blur teardown, which must not be rebuilt every time
  // either of these changes — a focus effect that re-runs is a focus
  // effect that fires its teardown, and this one has a side effect.
  const nowTrackRef = useRef(null);
  const musicBubbleRef = useRef(true);
  // …and the seam itself, for the same reason: see the focus effect.
  const seamRef = useRef(null);
  seamRef.current = musicSeam;
  const c = theme.colors;
  const insets = useSafeAreaInsets();
  const {
    tracks,
    // Audio filed OUT of the library: it is not in `tracks`, so it is not in
    // the play-all queue either (MusicPlayerContext says why that is the right
    // place for the rule). Named apart from the transcription `recordings`
    // state below, which is a list of JOBS and a different thing entirely.
    // Defaulted: this page is mounted against a mocked provider in tests, and
    // a consumer that hard-crashes on an older provider shape is a consumer
    // that cannot be dropped into one.
    recordings: voiceRecordings = [],
    loading,
    ready,
    error,
    setupError,
    activeTrack,
    isPlaying,
    preparing,
    preparingPct,
    preparingStalled,
    // Playback stopped on its own — see services/musicAutoResume.js. Defaulted
    // for the same reason as `recordings`: this page is mounted against mocked
    // providers that predate the field.
    interrupted = null,
    resumeInterrupted,
    playMedia,
    playRows,
    renameInQueue,
    togglePlayback,
    previous,
    next,
    seekTo,
    refreshLibrary,
    retrySetup,
  } = useMusicPlayer();
  const { api, getBaseUrl, getMediaBaseUrl, isConnected } = useServer();
  // Ids removed locally by a delete that hasn't round-tripped yet. Deleting is
  // optimistic (app-wide rule): the row leaves the list on the tap and only
  // comes back if the server rejects it.
  const [removedIds, setRemovedIds] = useState(() => new Set());
  // Locally-applied renames, id → new originalName. Same optimistic rule as the
  // delete above: the new name is on screen the instant it's typed, the PATCH
  // rides behind it. Entries stay after the refresh lands (they then match the
  // server value, so there's no flash); only a failed write clears one.
  const [renamedNames, setRenamedNames] = useState(() => new Map());
  /**
   * A–Z OR NEWEST FIRST, and why the library now has the choice.
   *
   * Mark, 2026-12-17, asked for the music rail to be "the alphabet in thin
   * white letters in a black backdrop index bar". An alphabet printed down
   * the side of a list is an INDEX: 'M' means "M is here". The library
   * arrived in the pond's order — newest upload first — and on that list the
   * letters are not anywhere, they are everywhere: 300 tracks make 170 runs
   * of a shared initial, so a letter column over it would be decoration that
   * lies when you drag it.
   *
   * So the index came with a sort — but it no longer DICTATES one. Mark,
   * 2026-12-18: "let most recent be the default." It is the order the server
   * hands the library over in (`order=desc&sortBy=upload`), it is the order
   * the Files tab and the photo grid are both already in, and it is what you
   * want from a library you are adding to. A–Z is one tap away and says so
   * on the row above the list.
   *
   * What made A–Z the default before was that the rail only had an index in
   * that order and fell back to a different-looking one otherwise. It does
   * not any more: the bar is the bar in both, and what changes is only what
   * is printed on it. See musicScrubData.
   */
  const [sortAZ, setSortAZ] = useState(false);
  const visibleTracks = useMemo(() => {
    let list = removedIds.size ? tracks.filter((t) => !removedIds.has(String(t.id))) : tracks;
    if (renamedNames.size) {
      list = list.map((t) => {
        const next = renamedNames.get(String(t.id));
        return next && next !== t.originalName ? { ...t, originalName: next } : t;
      });
    }
    // A COPY before sorting: `tracks` is the player context's own array and
    // sorting in place would reorder the queue under everything else reading
    // it. byTitleNatural is the app's existing title order, so the library
    // and a playlist page agree about what A–Z means.
    return sortAZ ? [...list].sort(byTitleNatural) : list;
  }, [tracks, removedIds, renamedNames, sortAZ]);

  // Renames that are still sitting in the offline outbox are re-applied here on
  // mount — that's what makes an offline edit survive an app restart: the queue
  // entry IS the record of it, and the vault paints from it until it lands.
  // Merge-only (never removes): an entry leaving the queue means it was SENT,
  // and dropping the override in that instant would flash the old name back
  // before the library refresh arrives.
  useEffect(() => {
    loadQueue().catch(() => {});
    return subscribeOfflineQueue((entries) => {
      const parked = [];
      const parkedDeletes = [];
      entries.forEach((e) => {
        const rename = /^media:(.+):originalName$/.exec(e?.key || '');
        if (rename && e?.body?.originalName) parked.push([rename[1], e.body.originalName]);
        const del = /^media:(.+):delete$/.exec(e?.key || '');
        if (del) parkedDeletes.push(del[1]);
      });
      if (parked.length) {
        setRenamedNames((prev) => {
          const fresh = parked.filter(([id, name]) => prev.get(id) !== name);
          if (!fresh.length) return prev;
          const next = new Map(prev);
          fresh.forEach(([id, name]) => next.set(id, name));
          return next;
        });
      }
      // A delete parked before the app was killed: keep the row hidden rather
      // than resurrecting it for the seconds between launch and flush.
      if (parkedDeletes.length) {
        setRemovedIds((prev) => {
          const fresh = parkedDeletes.filter((id) => !prev.has(id));
          if (!fresh.length) return prev;
          const next = new Set(prev);
          fresh.forEach((id) => next.add(id));
          return next;
        });
      }
    });
  }, []);
  /**
   * The web result currently being previewed, if any.
   *
   * Declared up here with the rest of the page's state because `nowTrack`
   * below needs it, and a `const` referenced above its declaration is a TDZ
   * crash rather than an undefined. Set by previewWeb, further down.
   */
  const [previewRow, setPreviewRow] = useState(null);
  const current = visibleTracks.findIndex(
    (item) => String(item.id) === String(activeTrack?.mediaId)
  );
  /**
   * What the transport bar is for.
   *
   * The library first, by INDEX, exactly as before. The fallback is a web
   * preview: it is deliberately not in `visibleTracks` (nothing is kept, so
   * there is no row to be in), which left the one thing playing with no
   * pause button on the page — only the lock screen's.
   */
  const previewing = !!previewRow && String(previewRow.id) === String(activeTrack?.mediaId);
  const nowTrack = current >= 0 ? visibleTracks[current] : (previewing ? previewRow : null);
  // Skip walks the QUEUE, and a preview's queue is one track long. Derived
  // rather than read off `current` directly: at -1 (nothing of mine playing)
  // "next" would otherwise test as enabled and skip into silence.
  const canPrev = ready && current > 0;
  const canNext = ready && current >= 0 && current < visibleTracks.length - 1;
  // The same sentence the tapped ROW shows — built in one place, so one wait
  // cannot read as two different numbers on the same screen.
  const waitingLabel = preparingLabel(preparingPct, { stalled: preparingStalled });
  /**
   * THE SENTENCE FOR AUDIO THAT STOPPED BY ITSELF.
   *
   * Mark, 2026-11-18: background playback "stops playing after a few minutes".
   * The resume ladder (services/musicAutoResume.js) is what gets the music
   * back; this is what the bar says while it tries, and what it says when it
   * cannot. Silence with no explanation was most of why that bug read as
   * mysterious rather than as a network fault.
   */
  const interruptedLabel = !interrupted
    ? null
    : interrupted.exhausted
      ? (interrupted.retryable === false
        ? 'This track could not be played'
        : 'Connection lost - tap to resume')
      : 'Connection lost - reconnecting...';
  /**
   * THE BAR, OPENED OUT.
   *
   * Mark, 2026-11-18: tapping what is playing should "open as a panel with
   * the album and proper slider element and navigation buttons". The strip at
   * the bottom stays exactly as it is — it is the right thing while you are
   * doing something else — and this is the same transport given the screen.
   * Nothing new plays: every control in the panel is the handler the bar's
   * own key calls.
   */
  // Which end the unified card is at. It no longer OPENS the panel — the card
  // is always mounted while a track is loaded and drags between the strip and
  // the full panel on one value (see NowPlayingCard). This is just the mirror
  // the rest of the page needs.
  // Which end the root-level panel is at. Read from the shared seam now
  // that the card is mounted at the app root rather than here — this page
  // is a reader of it, not its owner.
  const nowPlayingOpen = !!musicSeam?.expanded;
  // The vault above us has to know: its header is a later sibling and paints
  // over this whole page, so the panel can only be on top if the PAGER is
  // lifted while it is open. Reported rather than assumed — the gallery is
  // not the only host this page has, and the others have no header to beat.
  //
  // Reported to the host for whatever else it wants to know, but NOT to lift
  // anything any more: the card is portalled over this screen's header from
  // the first frame of the drag (see the mount at the root). The lift it used
  // to need could only be applied once the gesture ENDED, which is why the
  // header sat on top of the card for the whole rise.
  useEffect(() => {
    onNowPlayingChange?.(nowPlayingOpen);
    return () => onNowPlayingChange?.(false);
  }, [nowPlayingOpen, onNowPlayingChange]);
  // Nothing to open onto once the music stops.
  // Nothing to be open onto once the music stops — and the panel at the
  // root unmounts itself with the track, so this page only has to stop
  // reporting an open panel to its host.
  /**
   * HOW FAST THE TRACK IS, so the turtle nods in time with it.
   *
   * One GET per recording, and only for the one that is playing — the pond
   * analyses the file once and writes the answer to the row, so this is a
   * number arriving a moment after the music does. Nothing is retried, a
   * pond that does not know the route yet simply answers nothing, and the
   * card is built to nod at its own pace meanwhile.
   */
  const [nowBpm, setNowBpm] = useState(null);
  useEffect(() => {
    const id = nowTrack?.id;
    setNowBpm(null);
    if (!id || !api) return undefined;
    let alive = true;
    tempoOf(api, id).then((bpm) => { if (alive) setNowBpm(bpm); });
    return () => { alive = false; };
  }, [nowTrack?.id, api]);

  /**
   * The cover, at the size the panel wants it.
   *
   * `thumbnailLgUrl` first: the small one is a list thumbnail and is visibly
   * soft at 300pt. Most rows in this vault have NEITHER — a voice memo, a
   * file off a phone — and the panel draws its own empty frame for that
   * rather than being handed a placeholder to stretch.
   */
  /**
   * ── WHAT THIS PAGE TELLS THE ROOT-LEVEL PANEL ──────────────────────────
   *
   * Mark, 2026-11-27, Option B. The panel is assembled from
   * MusicPlayerContext at the app root; these are the four things that
   * context cannot know, because they are about THIS page's list rather
   * than about the player:
   *
   *   · which row of the FILTERED list is playing — so, whether there is a
   *     previous or a next one to skip to;
   *   · the artwork URL, resolved against the media base;
   *   · the follow-along caption;
   *   · the track's tempo, for the turtle's nod.
   *
   * Scalars only, and compared field by field inside `publishNowPlaying`:
   * this page re-renders on every scroll frame and every keystroke in its
   * search field, and a new object each time would re-render every consumer
   * of that context — TurtleScreen included.
   */
  /**
   * ── ONLY WHILE THIS PAGE IS THE ONE ON SCREEN ───────────────────────
   *
   * Mark, 2026-11-27: the global panel stopped him changing tabs, and the
   * answer he asked for was to keep it simple — the player lives in Music,
   * and the ball redirects here.
   *
   * So the panel renders where this publish reaches it and nowhere else,
   * and the publish is gated on FOCUS rather than on mount for the same
   * reason the composer hitbox is: the tab navigator keeps a screen alive
   * once it has been opened, so clearing on unmount would never fire and
   * the panel would follow you to every other tab anyway.
   */
  const [vaultFocused, setVaultFocused] = useState(false);
  useFocusEffect(useCallback(() => {
    setVaultFocused(true);
    return () => {
      setVaultFocused(false);
      /**
       * LEAVING THE TAB BALLS THE PLAYER.
       *
       * Mark, 2026-11-27: "on navbar change of tab just make the music
       * widget turn into a bubble". The panel only renders where this
       * page is publishing, so without this it would simply vanish on the
       * way out and the music would be playing with nothing on screen
       * saying so. Turning it into the ball is the honest handover: the
       * same object, in the form that belongs on every other tab.
       *
       * Only when there IS something to ball, and only when the floating
       * player is switched on — otherwise the setting would be overruled
       * by a tab change.
       */
      if (nowTrackRef.current && musicBubbleRef.current) seamRef.current?.setBalled?.(true);
    };
    /**
     * NO DEPENDENCIES, and that is the whole of a bug worth remembering.
     *
     * It was [musicSeam] — the context VALUE, which changes whenever
     * anything in it does. Tapping the ball sets `balled` false, that
     * changes the value, the value changes this callback, and
     * useFocusEffect re-runs a changed callback by FIRING ITS TEARDOWN
     * first. The teardown balls the player. So the bar opened and snapped
     * straight back into the bubble, every time.
     *
     * The teardown has a side effect, so this callback must only ever be
     * rebuilt by a real focus change. Everything it reads comes through a
     * ref.
     */
  }, []));

  // Kept current for the blur teardown above.
  nowTrackRef.current = nowTrack;
  musicBubbleRef.current = leavesMusic(musicMini);

  const publishNowPlaying = musicSeam?.publishNowPlaying;
  const setOptionsHandler = musicSeam?.setOptionsHandler;
  const setCaptionHandler = musicSeam?.setCaptionHandler;

  /**
   * Where media lives, as a STRING rather than as two functions.
   *
   * Every row of the list resolves a cover against it, so it has to be
   * something a `useCallback` can depend on without being rebuilt — and it
   * was being recomputed from the same two getters in three places.
   */
  const mediaBase = useMemo(
    () => (getMediaBaseUrl ? getMediaBaseUrl() : getBaseUrl?.() || '').replace(/\/api$/, ''),
    [getMediaBaseUrl, getBaseUrl],
  );

  /**
   * REAL ARTWORK FIRST. `artworkUrl` is the cover the file came with; the
   * thumbnails are something the pond MADE, and for an audio row that came
   * from a video what it made is the first frame — often black. The order
   * used to be the other way round, so a track with a genuine cover was
   * showing a generated one over the top of it.
   *
   * Through `trackCoverUri` since 2026-12-10, which is also what stops this
   * panel drawing the pond's 720-byte BLACK placeholder for the 290 tracks
   * in this library that have no cover at all. NowPlayingCard's own
   * `isEmptyFrame` check could not catch those: they have no blurhash, and
   * that function answers "not black" when it cannot tell.
   */
  const nowArtwork = useMemo(
    () => trackCoverUri(nowTrack, mediaBase, { large: true }),
    [nowTrack, mediaBase],
  );

  /**
   * THE POND READS SIT ABOVE THE SHEET, because the sheet resolves against
   * them: a ⋯ tapped on a track somebody shared with me has to find that track
   * somewhere, and `visibleTracks` is my library only. Declaration order is
   * load-bearing here for the reason written above the guest map — a const
   * read from above its own declaration arrives as `undefined` under this
   * transform rather than throwing.
   */
  // Two reads, both one-per-library rather than one-per-row: who has each of
  // MY tracks (keyed by track id, for the face stacks), and the tracks other
  // people have given ME.
  const [trackAccess, setTrackAccess] = useState(() => ({}));
  const [pondTracks, setPondTracks] = useState([]);
  const [sharedOpen, setSharedOpen] = useState(false);

  const refreshPondTracks = useCallback(async () => {
    const [mine, theirs] = await Promise.allSettled([
      api.get('/track-access/mine'),
      api.get('/shared-tracks'),
    ]);
    // Each half stands on its own: a failure must leave what was already drawn
    // rather than claim a track is shared with nobody.
    if (mine.status === 'fulfilled' && mine.value?.tracks && typeof mine.value.tracks === 'object') {
      setTrackAccess(mine.value.tracks);
    }
    if (theirs.status === 'fulfilled' && Array.isArray(theirs.value?.tracks)) {
      setPondTracks(theirs.value.tracks);
    }
  }, [api]);
  useEffect(() => { refreshPondTracks(); }, [refreshPondTracks]);

  // The track whose "⋯" was tapped (null = sheet closed). Held by ID and
  // re-resolved from the live list, so a library refresh mid-sheet can't leave
  // the sheet acting on a stale row.
  const [sheetId, setSheetId] = useState(null);
  /**
   * The playlist the ⋯ was tapped INSIDE, if any.
   *
   * Mark, 2026-11-18: "give the option to remove items from playlist". The
   * sheet can take a track off any playlist it is on, but the one you are
   * standing in is the one you almost always mean — so the sheet is told
   * which that is and names it on its first page.
   */
  const [sheetFrom, setSheetFrom] = useState(null);
  /** Open the ⋯ card, optionally remembering the playlist it came from. */
  const openSheet = useCallback((id, from = null) => {
    setSheetFrom(from);
    setSheetId(String(id));
  }, []);
  const [sheetBusy, setSheetBusy] = useState(false);
  const sheetTrack = useMemo(
    // The library first, then the recordings: the ⋯ menu is reachable from
    // inside the Voice recordings folder, and those tracks are deliberately
    // NOT in the library. Resolving against the library alone is how that menu
    // silently opens nothing — which would make the folder a one-way trip,
    // since "Move back to music" lives in it.
    () => visibleTracks.find((t) => String(t.id) === String(sheetId))
      || voiceRecordings.find((t) => String(t.id) === String(sheetId))
      // …and the tracks other people gave me. Since 2026-11-18 a shared row
      // has a ⋯ of its own (it can go on my playlists), and resolving against
      // my library alone is how that button opens nothing at all.
      || pondTracks.find((t) => String(t.id) === String(sheetId))
      || null,
    [visibleTracks, voiceRecordings, pondTracks, sheetId]
  );
  const closeSheet = useCallback(() => { setSheetId(null); setSheetFrom(null); }, []);
  /**
   * Is the ⋯ open on a track that is NOT mine?
   *
   * Decided by which list it came out of rather than by a field on the row:
   * `pondTracks` is, by construction, exactly the tracks another member has
   * given me (GET /api/shared-tracks). Everything the sheet may offer turns on
   * this — see what is and is not handed to it below.
   */
  const sheetForeign = useMemo(
    () => !!sheetId
      && !tracks.some((t) => String(t.id) === String(sheetId))
      && !voiceRecordings.some((t) => String(t.id) === String(sheetId))
      && pondTracks.some((t) => String(t.id) === String(sheetId)),
    [sheetId, tracks, voiceRecordings, pondTracks]
  );

  // Measured height of the pinned transport bar, used as the list's bottom
  // padding so the last track can always scroll clear of it. MEASURED, not a
  // constant: the bar is seek strip + times + controls + a dock-clearing
  // paddingBottom that varies with the device's safe area, and the 150pt guess
  // this replaced was ~80pt short — the final row sat under the player with no
  // way to scroll it out.
  /**
   * What the bar occupies at the foot of this page.
   *
   * It used to be reported by the card's own `onBandHeight`. The card is
   * mounted at the app root now and no longer reports to this page, so this
   * is the card's OWN arithmetic instead (`restingBandOf`) — the same
   * function the fallback already used, which is why this is a
   * simplification rather than a guess. Zero when nothing is playing.
   */
  // With the bar over the dock there is no player strip on this page: the bar
  // is the same one every page has, and its room is already in `bottomInset`.
  const strip = !!nowTrack && hasStrip(musicMini);
  const nowBarH = strip
    ? restingBandOf(Math.max(insets.bottom, bottomInset))
    : 0;

  // ── A–Z scrub rail ─────────────────────────────────────────────────────────
  // The rail used to belong to the Boards page only, so swiping to Music left
  // you with no way to move through a few hundred tracks except flicking. Music
  // now carries its own, driven by this list's own scroll.
  const listRef = useRef(null);
  const musicContentH = useRef(0);
  const musicLayoutH = useRef(0);
  const musicScrollY = useSharedValue(0);
  // ── The vault header goes up with the page ────────────────────────────────
  // A SECOND scroll value, RN Animated rather than Reanimated: musicScrollY
  // above drives the scrubber, but the header node it would have to share is
  // RN Animated's and the two libraries cannot drive one node. So the native
  // event feeds this one and keeps `handleMusicScroll` as its JS listener —
  // one scroll, two readers, neither reaching across libraries.
  const [dockH, setDockH] = useState(0);
  const chromeShift = useMemo(() => (chromePx && dockH > 0
    ? { transform: [{ translateY: chromePx.interpolate({ inputRange: [0, dockH], outputRange: [0, -dockH], extrapolate: 'clamp' }) }] }
    : null), [chromePx, dockH]);
  // The dock's measured height, reserved by every list as top padding so the
  // dock can float over them and leave without the rows jumping up.
  const listTopPad = dockH || (topInset + PICKER_GAP);
  /**
   * ── WHERE THE TRACKS ACTUALLY START ───────────────────────────────────
   *
   * Mark, 2026-12-26: "let the gradient and index scroll bar line be
   * underneath transcript to start from there."
   *
   * The dock is not the only thing above the first track: Voice
   * recordings, On this device, Playlists, Shared with you, Transcribe and
   * the sort line are all in the list's HEADER, and the rail's cover only
   * knew about the dock — so the line began beside Voice recordings and
   * ran down a stack of destinations it does not index. Measured rather
   * than counted, because four of those six rows are conditional.
   *
   * ±1 guard, as with dockH: this is set from inside the header's own
   * layout, so an unguarded write is a render per measurement pass.
   */
  const [headRowsH, setHeadRowsH] = useState(0);
  const onHeadRowsLayout = useCallback((e) => {
    const h = Math.round(e.nativeEvent.layout.height);
    if (h > 0) setHeadRowsH((prev) => (Math.abs(prev - h) >= 1 ? h : prev));
  }, []);
  // The first track's upper edge, at rest. Where BOTH dresses of the rail
  // begin — see headStart, and TimelineScrubber for the two ways they get
  // there from the one band they share.
  const trackTopPx = listTopPad + headRowsH;
  /**
   * …AND THE NODE THAT CARRIES IT OFF. The header rows scroll 1:1 with
   * the content, so the head rides the list's OWN scroll — not
   * `chromePx`, which stops at the chrome's travel and would leave the
   * rail's top parked on rows that had already gone. Clamped at zero on
   * the left so a rubber-band overscroll cannot drive the head PAST the
   * first track and the rail overshoot downward.
   */
  const headRide = useMemo(() => (chromeScrollAnim
    ? chromeScrollAnim.interpolate({ inputRange: [0, 1], outputRange: [0, 1], extrapolateLeft: 'clamp' })
    : null), [chromeScrollAnim]);
  const musicMaxScroll = useSharedValue(1);

  // Group the list into runs of the same initial. `starts` follows the list's
  // REAL order either way, so the bubble names the right letter at any sort.
  //
  // `yearMarks` — the letters PRINTED down the rail — are emitted only when
  // the list is sorted A–Z, and that condition is the whole honesty of the
  // index bar. On the newest-first order the same letters recur all the way
  // down (170 runs over 300 tracks), so a fixed column of them would point
  // at places those tracks are not. Unsorted, the rail falls back to the
  // hairline it has always been: a clean track whose bubble names the letter
  // you are over, which is true in any order.
  const musicScrubData = useMemo(() => {
    const total = visibleTracks.length;
    if (total < 2) return { starts: [], labels: [], countLabels: [], total: 0, yearMarks: [] };
    /**
     * NEWEST-FIRST: the groups are MONTHS and nothing is printed.
     *
     * The rail is the same bar in both orders — one object, one motion, one
     * readout — and the only thing that changes is whether it carries a
     * column. Here it cannot: the letters are everywhere, and a month is a
     * word, not a glyph a 21pt bar can print. So the bar runs bare, the mark
     * rides the scroll, and the readout names the month you are over, which
     * is the thing that is true in this order.
     *
     * `uploadDate` is on every row because these ARE gallery rows — the
     * library is one `/media/gallery?kind=audio&order=desc&sortBy=upload`
     * call (MusicPlayerContext.refreshLibrary), so the date the list is
     * ordered by is already in hand and nothing has to be fetched for this.
     */
    if (!sortAZ) {
      const starts = []; const labels = []; const counts = [];
      let lastKey = null;
      for (let i = 0; i < total; i++) {
        const raw = visibleTracks[i] && visibleTracks[i].uploadDate;
        const d = raw ? new Date(raw) : null;
        const ok = d && !Number.isNaN(d.getTime());
        const key = ok ? `${d.getFullYear()}-${d.getMonth()}` : '';
        if (key !== lastKey) {
          lastKey = key;
          starts.push(i);
          labels.push(ok ? d.toLocaleDateString('en-US', { month: 'short', year: 'numeric' }) : '');
          counts.push(0);
        }
        counts[counts.length - 1] += 1;
      }
      return {
        starts,
        labels,
        countLabels: counts.map((n) => `${n} track${n === 1 ? '' : 's'}`),
        total,
        yearMarks: [],
      };
    }
    const letterOf = (row) => {
      const ch = String(titleOf(row) || '').trim().charAt(0).toUpperCase();
      return ch >= 'A' && ch <= 'Z' ? ch : '#';
    };
    const starts = []; const labels = []; const counts = []; const marks = [];
    let last = null;
    for (let i = 0; i < total; i++) {
      const L = letterOf(visibleTracks[i]);
      if (L !== last) {
        last = L;
        starts.push(i);
        labels.push(L);
        counts.push(0);
        // Real letters only. The '#' group (numbers, punctuation, anything
        // that is not A–Z) still drives the bubble, but printing it on the
        // bar would put a glyph that is not a letter at the top of an
        // alphabet. VISUAL fraction, top-down: this list is not inverted.
        if (L >= 'A' && L <= 'Z') marks.push({ year: L, frac: i / Math.max(1, total - 1) });
      }
      counts[counts.length - 1] += 1;
    }
    return {
      starts,
      labels,
      countLabels: counts.map((n) => `${n} track${n === 1 ? '' : 's'}`),
      total,
      yearMarks: marks,
    };
  }, [visibleTracks, sortAZ]);

  // A rail over a handful of tracks is noise — same threshold the Boards rail
  // uses — and only on the page you are looking at; see `pageActive`.
  const musicScrubEnabled = pageActive && visibleTracks.length >= 20;
  // Once looked at, the rows stay: coming back must not rebuild them.
  const seen = useRef(pageActive);
  if (pageActive) seen.current = true;



  const handleMusicScroll = useCallback((e) => {
    const ne = e && e.nativeEvent;
    if (!ne) return;
    if (ne.contentSize?.height) musicContentH.current = ne.contentSize.height;
    if (ne.layoutMeasurement?.height) musicLayoutH.current = ne.layoutMeasurement.height;
    musicScrollY.value = (ne.contentOffset && ne.contentOffset.y) || 0;
    // ONE write per frame, not two. Each `sv.value =` from the JS thread is
    // its own job posted to the UI thread, and this one almost never changes
    // — the content and viewport heights only move on a relayout. Reading
    // `.value` from JS is a local read and costs nothing, so the guard is
    // free and halves the per-frame traffic.
    const nextMax = Math.max(1, musicContentH.current - musicLayoutH.current);
    if (musicMaxScroll.value !== nextMax) musicMaxScroll.value = nextMax;
  }, [musicScrollY, musicMaxScroll]);

  /**
   * The library list's scroll: drives the header natively AND keeps feeding the
   * scrubber through the JS listener. `chromeScroll` is the same event for the
   * other three lists, which have no scrubber to feed — attaching the listener
   * there would push the WRONG list's offsets into the scrubber's shared value.
   */
  const chromeScrollMain = useMemo(() => (chromeScrollAnim
    ? Animated.event([{ nativeEvent: { contentOffset: { y: chromeScrollAnim } } }], { useNativeDriver: true, listener: andBarScroll(handleMusicScroll) })
    : andBarScroll(handleMusicScroll)), [chromeScrollAnim, handleMusicScroll]);
  const chromeScroll = useMemo(() => (chromeScrollAnim
    ? Animated.event([{ nativeEvent: { contentOffset: { y: chromeScrollAnim } } }], { useNativeDriver: true, listener: noteBarScroll })
    : noteBarScroll), [chromeScrollAnim]);

  // Plain top-down list, so the drag fraction maps straight to a scroll offset.
  const handleMusicScrubJump = useCallback((dataFrac) => {
    const f = Math.min(1, Math.max(0, dataFrac));
    const offset = f * Math.max(1, musicContentH.current - musicLayoutH.current);
    musicScrollY.value = offset;
    try {
      listRef.current?.scrollToOffset?.({ offset, animated: false });
    } catch (err) { /* mid-layout — the next jump lands */ }
  }, [musicScrollY]);

  /**
   * DECLARED ABOVE `playlists` AND `tracksInPlaylist`, WHICH BOTH READ IT.
   *
   * Not a style choice: babel's transform leaves a `const` read from above its
   * declaration as `undefined` rather than throwing, so a guest map declared
   * further down this body arrives as undefined and takes the whole page out
   * on its first render with "cannot read properties of undefined". This app
   * has shipped that bug once already (see TasksScreen's markUp note).
   */
  /**
   * SOMEBODY ELSE'S TRACKS, ON MY PLAYLISTS.
   *
   * Mark, 2026-11-18: "make it possible to add shared with me tracks to my
   * personal playlists". It cannot be a tag — `PUT /media/:id/tags` ends
   * `AND user_id IS ?`, and my filing has no business landing on another
   * member's library row — so the membership is mine and lives in my own
   * settings blob. See services/playlistGuests for the whole argument.
   */
  const [guests, setGuests] = useState(() => new Map());
  /**
   * NOTHING MAY BE SAVED BEFORE THE FIRST LOAD LANDS.
   *
   * The blob is one column rewritten whole, and the initial state is empty:
   * one stray write before the read returns replaces every playlist the user
   * has. A ref, because the writers are callbacks that would otherwise close
   * over the value as it was when they were made.
   */
  const guestsLoadedRef = useRef(false);
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const me = await api.get('/me');
        if (!alive) return;
        const loaded = decodeGuests(me?.user?.settings?.[GUESTS_KEY] ?? me?.settings?.[GUESTS_KEY]);
        guestsLoadedRef.current = true;
        // Only when there is something, so the common case — nobody has put a
        // shared track on a playlist — costs no re-render at all. A new empty
        // Map is a new identity, and this page re-reads its library on every
        // render it is focused for.
        if (loaded.size) setGuests(loaded);
      } catch (e) {
        // Leave the flag down: a failed read must not be followed by a write
        // that treats "I could not find out" as "there was nothing".
        console.warn('[MusicVault] playlist guests load failed:', e?.message || e);
      }
    })();
    return () => { alive = false; };
  }, [api]);

  /** Persist the guest map. Optimistic like every other write on this page. */
  const saveGuests = useCallback((next) => {
    setGuests(next);
    if (!guestsLoadedRef.current) return;
    sendOrQueue(api, {
      method: 'patch',
      path: '/me/settings',
      body: { [GUESTS_KEY]: encodeGuests(next) },
      // Keyed: this is a whole-key replacement, so collapsing two saves into
      // the later one loses nothing — unlike a tag write, which carries a list
      // it computed at the time.
      key: `music:${GUESTS_KEY}`,
      label: 'Playlist',
    }).catch((e) => {
      console.warn('[MusicVault] playlist guests save failed:', e?.message || e);
    });
  }, [api]);

  // Playlists are derived from the AUDIO library's own tags, not the global
  // album list — so the picker offers music playlists rather than every photo
  // board in the vault. No extra request: the rows already carry their tags.
  // Built as name → tracks in ONE pass, because both consumers (the picker's
  // name list and the playlists page's rows) need it and walking the library
  // twice for the same data is wasteful on a 300-track page.
  const playlistIndex = useMemo(() => {
    const byName = new Map();
    for (const t of visibleTracks) {
      for (const tag of tagsOf(t)) {
        const list = byName.get(tag);
        if (list) list.push(t);
        else byName.set(tag, [t]);
      }
    }
    return byName;
  }, [visibleTracks]);
  // ── Transcription ──────────────────────────────────────────────────────────
  // The recordings list, subscribed to here because THREE things on this page
  // read it: the Transcribed playlist, the ⋯ menu's label for a track that
  // already has one (or is mid-job), and the follow-along under the transport.
  // Seeded from the store's CURRENT value rather than from []: subscribing
  // publishes immediately, and starting empty would mean a second render (and
  // a second library refresh, since this page refreshes on focus) for a list
  // that was already in memory.
  const [recordings, setRecordings] = useState(getRecordings);
  useEffect(() => {
    loadRecordings().catch(() => {});
    return subscribeRecordings(setRecordings);
  }, []);
  const transcribedIds = useMemo(() => transcribedMediaIds(recordings), [recordings]);
  const transcribeSubtitle = useMemo(() => {
    const running = recordings.filter((r) => !['completed', 'failed', 'cancelled'].includes(r.status));
    if (running.length === 1) return `${running[0].name} · in progress`;
    if (running.length > 1) return `${running.length} in progress`;
    if (transcribedIds.size) {
      return `${transcribedIds.size} track${transcribedIds.size === 1 ? '' : 's'} transcribed`;
    }
    return 'Turn a recording into text you can follow';
  }, [recordings, transcribedIds]);

  const playlists = useMemo(
    () => {
      const names = Array.from(playlistIndex.keys());
      // The Transcribed playlist is offered as soon as this phone has
      // transcribed something, without waiting for the tag write to land — and
      // it survives that write failing. The tag is still written (see
      // services/transcribedPlaylist) so the playlist is real on the pond too;
      // when both exist, this is the same name and the index below merges them.
      if (transcribedIds.size && !names.includes(TRANSCRIBED_PLAYLIST)) {
        names.push(TRANSCRIBED_PLAYLIST);
      }
      // …and the ones that exist ONLY as shared tracks. Putting a track
      // somebody gave me onto a brand-new playlist leaves no tagged row of
      // mine to derive the name from, and a playlist you just made that is
      // not in the list reads as the add having failed.
      const lower = new Set(names.map((n) => n.toLowerCase()));
      for (const name of guestNames(guests)) {
        if (!lower.has(name.toLowerCase())) { names.push(name); lower.add(name.toLowerCase()); }
      }
      return names.sort((a, b) => a.localeCompare(b));
    },
    [playlistIndex, transcribedIds, guests]
  );

  /**
   * One playlist's tracks: my tagged ones, plus the shared ones I put on it.
   *
   * Two sources because a playlist has two kinds of member — a tag on a row of
   * mine, and an id in my own settings pointing at somebody else's row (see
   * services/playlistGuests). They sort together into one list, because to the
   * person looking at it there is one playlist.
   *
   * A guest whose share has been revoked simply does not resolve and is left
   * out; `leaveSharedTrack` forgets it properly, and this is what keeps the
   * list honest in between.
   */
  const tracksInPlaylist = useCallback((name) => {
    const tagged = playlistIndex.get(name) || [];
    const ids = guestIdsFor(guests, name);
    const seen = new Set(tagged.map((t) => String(t.id)));
    const invited = ids.length
      ? pondTracks.filter((t) => ids.includes(String(t.id)) && !seen.has(String(t.id)))
      : [];
    // A NEW array — `playlistIndex`'s own is shared, and sorting in place would
    // reorder it under every other reader.
    if (name !== TRANSCRIBED_PLAYLIST) {
      return [...tagged, ...invited].sort(byTitleNatural);
    }
    for (const t of invited) seen.add(String(t.id));
    const derived = visibleTracks.filter(
      (t) => transcribedIds.has(String(t.id)) && !seen.has(String(t.id)),
    );
    return [...tagged, ...invited, ...derived].sort(byTitleNatural);
  }, [playlistIndex, visibleTracks, transcribedIds, guests, pondTracks]);

  /**
   * SHARING A WHOLE PLAYLIST, and the playlists I have already shared.
   *
   * Mark, 2026-11-18: "allow to share entire playlists with other users in the
   * pond". No new endpoint: a playlist is a tag and so is a photo board, and
   * `server/routes/albumAccess.js` says in as many words that this is why the
   * phone can hang a share button off a playlist. The grant is the NAME, so a
   * track added tomorrow is already shared and one revoke takes it all back.
   */
  const [playlistSheet, setPlaylistSheet] = useState(null);
  /** name (lowercased) → the people who have it. ONE request for the page. */
  const [playlistAccess, setPlaylistAccess] = useState(() => ({}));
  const refreshPlaylistAccess = useCallback(async () => {
    try {
      const res = await api.get('/album-access/mine');
      if (!res?.albums || typeof res.albums !== 'object') return;
      // Empty-to-empty is not a change. A fresh object is a new identity, and
      // this page re-reads its library on every render it is focused for — so
      // the common case (nothing shared) must cost no render at all.
      setPlaylistAccess((prev) => (
        Object.keys(prev).length === 0 && Object.keys(res.albums).length === 0 ? prev : res.albums
      ));
    } catch (e) {
      // The rows just say nothing about sharing. "Shared with nobody" and
      // "could not ask" are different claims and only one of them is true.
    }
  }, [api]);

  /**
   * Playlists somebody else shared with ME.
   *
   * The receiving end of the same share, through the same pair of endpoints
   * the photo vault's shared boards use. Filtered to the ones that actually
   * hold audio: `/shared-albums` is every board shared with me, and a holiday
   * photo album has no business in the music tab.
   */
  const [sharedPlaylists, setSharedPlaylists] = useState([]);
  const [openSharedPlaylist, setOpenSharedPlaylist] = useState(null);
  const [sharedPlaylistTracks, setSharedPlaylistTracks] = useState([]);
  const [sharedPlaylistBusy, setSharedPlaylistBusy] = useState(false);
  const refreshSharedPlaylists = useCallback(async () => {
    let albums = [];
    try {
      const res = await api.get('/shared-albums');
      albums = Array.isArray(res?.albums) ? res.albums : [];
    } catch (e) {
      return;
    }
    // One request per board to find out whether it is music, run together
    // rather than in series — there are a handful of these, not hundreds, and
    // the alternative is a list that appears a board at a time.
    const checked = await Promise.all(albums.map(async (album) => {
      try {
        const items = await api.get(`/shared-albums/${album.shareId}/items?limit=200`);
        const audio = (Array.isArray(items?.items) ? items.items : []).filter(isAudioRow);
        if (!audio.length) return null;
        // ANY audio earns a row on this page — a board half of photographs
        // still has songs in it, and this is the only screen that can play
        // them. `isMusic` is the stricter question (is it ENTIRELY music),
        // and it is the one the Boards strip reads before it sends a tap
        // over here instead of into the photo grid.
        return { ...album, tracks: audio, ...sharedBoardFacts(audio.length, album.count) };
      } catch (e) {
        return null;
      }
    }));
    const next = checked.filter(Boolean);
    // Same rule as above: empty-to-empty is not a change.
    setSharedPlaylists((prev) => (prev.length === 0 && next.length === 0 ? prev : next));
  }, [api]);
  useEffect(() => {
    refreshPlaylistAccess();
    refreshSharedPlaylists();
  }, [refreshPlaylistAccess, refreshSharedPlaylists]);

  /**
   * TELL THE HOST WHAT THESE ARE.
   *
   * The Boards page draws the same shares in its "Shared with you" strip and
   * cannot work out which of them are music on its own: that answer costs a
   * listing request per share, and this page has already paid for it on
   * mount. So it is reported up rather than asked for twice — the strip marks
   * a playlist, plays it, and sends a tap here instead of into a photo grid.
   *
   * Mount, not focus: this page is a sibling in the vault's pager and is
   * mounted whichever tab is showing, so the strip is marked without anyone
   * ever opening Music.
   */
  useEffect(() => {
    onSharedPlaylists?.(sharedPlaylists);
  }, [sharedPlaylists, onSharedPlaylists]);

  /**
   * Open one, from the copy already in hand — no second request to wait on.
   *
   * BOTH LEVELS, for the same reason the owned-playlist effect below raises
   * both: this page is nested INSIDE the Playlists page, so setting it while
   * that page is closed renders nothing at all. Tapped from the list that
   * lives on the Playlists page it made no difference — that page was
   * already up — but asked for from OUTSIDE (a shared board tapped in the
   * Boards strip, a shared-playlist notice tapped in the bell) it landed you
   * on the music library with nothing opened, which is exactly what Mark saw
   * on 2026-12-17: "redirect music playlist from shared with me in the album
   * boards goes to general music but not the shared playlist itself".
   *
   * Raising the page under it is also what makes Back mean something: it
   * lands on the list of playlists rather than dumping you out of the stack.
   */
  const openShared = useCallback((album) => {
    setPlaylistsOpen(true);
    setOpenSharedPlaylist(album);
    setSharedPlaylistTracks(album.tracks || []);
  }, []);

  /**
   * A shared-playlist NOTICE, tapped in the bell: open that playlist.
   *
   * Consumed here rather than by the vault that renders this panel, because
   * what has to happen is this component's own state: `refreshSharedPlaylists`
   * is what sorts the pond's one endpoint into playlists and photo boards, and
   * the row it found is the one with the tracks on it.
   *
   * The Boards strip raises this same target when a shared board that is
   * entirely music is tapped, so both ways in land on exactly this effect.
   *
   * The target is matched on (OWNER, NAME) for the same reason the vault's own
   * resolver is: two members can both have shared a "Roadtrip" with you.
   *
   * It waits for the list. The share is usually seconds old, so the first pass
   * through here often runs before `refreshSharedPlaylists` has caught up —
   * the effect re-runs when it does, and the target is only cleared once the
   * playlist has actually been opened. The ONE case that must not hang on
   * forever is a target this panel does not own, which is why it leaves
   * anything but its own kind alone.
   */
  const { pending: pendingTarget, clear: clearTarget } = useOpenTarget();
  useEffect(() => {
    if (!pendingTarget || pendingTarget.kind !== 'sharedPlaylist') return;
    const owner = String(pendingTarget.ownerId || '');
    const name = String(pendingTarget.id || '').toLowerCase();
    const row = sharedPlaylists.find((a) => (
      (!owner || String(a.ownerUserId || '') === owner)
      && String(a.album || '').toLowerCase() === name
    ));
    if (!row) return;
    clearTarget();
    openShared(row);
  }, [pendingTarget, sharedPlaylists, clearTarget, openShared]);

  /** Hand a shared playlist back. The recipient's half of the same revoke. */
  const leaveSharedPlaylist = useCallback((album) => {
    Alert.alert(
      `Leave “${album.album}”?`,
      `It will disappear from your music. ${album.ownerName || 'The owner'} can always share it again.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Leave',
          style: 'destructive',
          onPress: async () => {
            setSharedPlaylistBusy(true);
            try {
              const res = await api.delete(`/album-access/${album.shareId}`);
              if (!res?.success) throw new Error(res?.error || 'Could not leave');
              setOpenSharedPlaylist(null);
              setSharedPlaylists((prev) => prev.filter((a) => a.shareId !== album.shareId));
            } catch (e) {
              Alert.alert('Could not leave', e?.message || 'Please try again.');
            } finally {
              setSharedPlaylistBusy(false);
            }
          },
        },
      ],
    );
  }, [api]);

  // ── Playlists page ─────────────────────────────────────────────────────────
  // Pushed over the library as an EdgeSwipePage (the app's push-page primitive),
  // so it arrives from the right and a left-edge swipe takes you back to all
  // songs — the same back gesture every other pushed page in the app uses.
  // `openPlaylist` is the second level: null = the list of playlists, a name =
  // that playlist's tracks.
  // ── Sharing a track inside the pond ──────────────────────────────────────
  // ── Kept on this device ────────────────────────────────────────────────
  // The store lives outside React (services/musicOfflineStore), so a download
  // keeps running when the vault unmounts; this is only the subscription.
  const offline = useOfflineMusic();
  const [downloadsOpen, setDownloadsOpen] = useState(false);
  /**
   * Everything with a copy on the phone, drawn from all three lists.
   *
   * The library, the recordings folder and the tracks other people shared are
   * separate lists on purpose, but a download does not care which one it came
   * from — and a downloaded track that appeared in none of them would be bytes
   * on the phone with nothing on screen able to remove them.
   */
  const downloadedTracks = useMemo(() => {
    const seen = new Set();
    const out = [];
    for (const row of [...tracks, ...voiceRecordings, ...pondTracks]) {
      const id = String(row?.id);
      if (seen.has(id) || !offline.downloaded.has(id)) continue;
      seen.add(id);
      out.push(row);
    }
    return out;
  }, [tracks, voiceRecordings, pondTracks, offline.downloaded]);

  /**
   * A compact signature of everything the offline UI draws from.
   *
   * FlatList cells are pure: a download finishing, a percentage ticking, or
   * the pond going away repaints nothing unless the list is told the data
   * behind its rows has moved. Every list that draws tracks keys on this.
   * Progress is rounded to whole percents so the signature changes a hundred
   * times across a download, not thousands.
   */
  const offlineSignature = useMemo(() => {
    const parts = [isConnected ? 'on' : 'off', String(offline.downloaded.size)];
    for (const [id, v] of offline.inFlight) {
      parts.push(`${id}@${Math.round((v?.progress || 0) * 100)}`);
    }
    for (const id of offline.failed.keys()) parts.push(`${id}!`);
    return parts.join(',');
  }, [isConnected, offline.downloaded, offline.inFlight, offline.failed]);

  /**
   * Hold the offline slot open on every row, or on none of them.
   *
   * All-or-nothing rather than per-row: the slot exists to keep the duration
   * column straight, and a slot that appears only where there is a tick is
   * precisely what knocked it crooked. On a library with nothing downloaded
   * the rows give the 28pt back to the title instead.
   */
  const reserveOfflineSlot = offline.downloaded.size > 0
    || offline.inFlight.size > 0
    || offline.failed.size > 0;

  // Tapping the glyph on a row: the one control, cycling through the three
  // states rather than three separate buttons on a phone-width row.
  const toggleOffline = useCallback((row) => {
    tapHaptic();
    const status = offline.statusOf(row?.id);
    if (status.state === 'downloading') { offline.cancel(row?.id); return; }
    if (status.state === 'done') { offline.remove(row?.id); return; }
    offline.download(row);
  }, [offline]);

  // ── Playlists INSIDE Voice recordings ──────────────────────────────────
  //
  // A recording is an audio row carrying the `Voice recordings` tag (see
  // utils/voiceRecordings). Its OTHER tags are playlists, exactly as they are
  // for music — so organising recordings needs no new concept and no server
  // change, only a list built from the rows this folder already holds.
  //
  // Built from `voiceRecordings` and NOT from the library's playlistIndex,
  // which is deliberately computed from the music rows alone. The grouping
  // itself (and the reserved-tag exclusion) is in utils/voiceRecordings,
  // beside the rule that decides what a recording is.
  const recordingIndex = useMemo(
    () => recordingPlaylistIndex(voiceRecordings),
    [voiceRecordings]
  );

  const recordingPlaylists = useMemo(
    () => Array.from(recordingIndex.keys()).sort((a, b) => a.localeCompare(b)),
    [recordingIndex]
  );

  const recordingsInPlaylist = useCallback(
    // A new array: the index's own is shared, and sorting in place would
    // reorder it under every other reader.
    (name) => (recordingIndex.get(name) || []).slice().sort(byTitleNatural),
    [recordingIndex]
  );

  /** Which half of the Voice recordings page is showing. */
  const [recordingsTab, setRecordingsTab] = useState('recordings');
  /** Level 2 inside the Playlists tab: a name, or null for the list of them. */
  const [openRecordingPlaylist, setOpenRecordingPlaylist] = useState(null);
  const openRecordingPlaylistRows = openRecordingPlaylist
    ? recordingsInPlaylist(openRecordingPlaylist)
    : [];
  // A playlist whose last recording was moved back to music stops existing —
  // and leaving the page open on it would strand you on a list that can never
  // refill. Same reasoning as the music playlist page's own empty state.
  useEffect(() => {
    if (openRecordingPlaylist && !recordingIndex.has(openRecordingPlaylist)) {
      setOpenRecordingPlaylist(null);
    }
  }, [openRecordingPlaylist, recordingIndex]);

  // The Voice recordings section — a pushed page like Playlists, holding the
  // audio that is NOT in the library.
  const [recordingsOpen, setRecordingsOpen] = useState(false);
  const [playlistsOpen, setPlaylistsOpen] = useState(false);
  const [openPlaylist, setOpenPlaylist] = useState(null);
  /**
   * NARROWING THE PLAYLIST LIST. Mark, 2026-11-23: "under playlist on the top
   * have a search your playlists search bar like in the music tracks list
   * panel."
   *
   * A FILTER, not the vault's search MODE: VaultSearchDock lifts a whole page
   * and replaces what is under it, which is right for a tab and far too much
   * for a pushed list that is already only playlists. VaultFilterField is the
   * dock's own field standing still — same pill, same geometry, no lift — so
   * the two read as the same app.
   *
   * It matches with the app's fuzzy matcher (utils/fuzzyMatch), the one
   * Settings uses, so "pope" finds "Pope Shenouda / CD1" and a typo still
   * lands.
   */
  const [playlistQuery, setPlaylistQuery] = useState('');
  const shownPlaylists = useMemo(
    () => (playlistQuery.trim() ? playlists.filter((name) => matchesQuery(playlistQuery, name)) : playlists),
    [playlists, playlistQuery],
  );
  // The ones somebody shared with me narrow too — they are playlists on this
  // page like any other, and a filter that skipped them would hide the row you
  // were looking for behind a header that still said "Shared with you".
  const shownSharedPlaylists = useMemo(
    () => (playlistQuery.trim()
      ? sharedPlaylists.filter((a) => matchesQuery(playlistQuery, `${a.album} ${a.ownerName || ''}`))
      : sharedPlaylists),
    [sharedPlaylists, playlistQuery],
  );

  const closePlaylists = useCallback(() => {
    setPlaylistsOpen(false);
    setOpenPlaylist(null);
    // The shared one too. It is nested in this page, so closing this page
    // takes it off screen either way — but leaving it SET means the next
    // visit to Playlists opens straight into somebody else's playlist
    // instead of the list you asked for.
    setOpenSharedPlaylist(null);
    // Leaving the page forgets the filter: coming back to a list that is
    // silently a third of its real length, with a field you have scrolled
    // past, is the worst kind of empty state.
    setPlaylistQuery('');
  }, []);
  const openPlaylistTracks = openPlaylist ? tracksInPlaylist(openPlaylist) : [];

  /**
   * The host asked for a playlist by name (a music board was tapped in the
   * Boards grid).
   *
   * Both levels are raised at once — the playlists page AND the playlist
   * itself — because the ask is "open THIS one", and landing on the list with
   * the destination somewhere in it would be a worse answer than the photo
   * grid it replaced.
   *
   * Matched case-insensitively against the real playlist names: the board
   * name comes from the pond's album registry, which is COLLATE NOCASE, so
   * 'deep work' and 'Deep Work' are the same playlist and only one spelling
   * is a key in this page's index.
   */
  useEffect(() => {
    if (!openPlaylistName) return;
    const wanted = String(openPlaylistName).trim().toLowerCase();
    const match = playlists.find((name) => String(name).trim().toLowerCase() === wanted);
    if (match) {
      setPlaylistsOpen(true);
      setOpenPlaylist(match);
    }
    // Acknowledged either way. A name this library does not know (its tracks
    // are past the library's page size) must not stay pending and fire the
    // moment an unrelated refresh brings it in.
    onPlaylistOpened?.();
  }, [openPlaylistName, playlists, onPlaylistOpened]);

  // ── The transcription page ─────────────────────────────────────────────────
  // The panel (source picker + WhisperX options + the job list) lives behind
  // its own row in the library, pushed like Playlists is. `autoSendTrack` is
  // set when the page was opened FROM a track's ⋯ menu, which sends that track
  // as soon as the pond has said what its options are.
  const [transcribeOpen, setTranscribeOpen] = useState(false);
  const [autoSendTrack, setAutoSendTrack] = useState(null);
  const openTranscribe = useCallback((track = null) => {
    // The ⋯ menu is reachable from INSIDE a playlist, and an EdgeSwipePage is
    // a Modal: iOS silently never presents a second sibling Modal over an open
    // one, so the playlist pages stand down before this one comes up. (The
    // page underneath is the library, which is where Back should land anyway.)
    setOpenPlaylist(null);
    setPlaylistsOpen(false);
    setAutoSendTrack(track);
    setTranscribeOpen(true);
  }, []);
  const closeTranscribe = useCallback(() => {
    setTranscribeOpen(false);
    setAutoSendTrack(null);
  }, []);

  useFocusEffect(
    useCallback(() => {
      refreshLibrary();
    }, [refreshLibrary])
  );

  // Play by ITEM, not by list index: the same row renderer serves the full
  // library and a playlist, and an index only means something in the list it
  // came from.
  const playTrack = useCallback(
    // `queue` is only passed for rows the player's own library does not hold —
    // the tracks other people have shared. Left out, playMedia builds the queue
    // from my library exactly as before.
    (item, queue) => {
      if (item?.id == null) return;
      if (queue) playRows(queue, String(item.id));
      else playMedia(String(item.id));
    },
    [playMedia, playRows]
  );

  /**
   * Hand a shared track back. The recipient's half of DELETE /track-access/:id
   * — the same endpoint, the same id, that the owner revokes with.
   */
  const leaveSharedTrack = useCallback((item) => {
    Alert.alert(
      `Leave “${titleOf(item)}”?`,
      `It will disappear from your music. ${item.ownerName || 'The owner'} can always share it again.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Leave',
          style: 'destructive',
          onPress: async () => {
            // Optimistic, with revert — the row goes on the tap.
            const before = pondTracks;
            setPondTracks((prev) => prev.filter((t) => t.shareId !== item.shareId));
            try {
              const res = await api.delete(`/track-access/${item.shareId}`);
              if (!res?.success) throw new Error(res?.error || 'Could not leave');
            } catch (e) {
              setPondTracks(before);
              Alert.alert('Could not leave', e?.message || 'Please try again.');
            }
          },
        },
      ],
    );
  }, [api, pondTracks]);

  // ── Track actions (the ⋯ sheet) ────────────────────────────────────────────

  // Play, or pause if this row is already the one playing — the sheet's first
  // row mirrors whatever the transport would do for this track.
  const sheetPlay = useCallback(() => {
    const item = sheetTrack;
    closeSheet();
    if (!item || !ready) return;
    if (String(item.id) === String(activeTrack?.mediaId)) togglePlayback();
    else playMedia(String(item.id));
  }, [sheetTrack, ready, activeTrack, togglePlayback, playMedia, closeSheet]);

  // Pull the audio file into the cache and hand it to the OS share sheet, then
  // drop the copy — same shape as the photo vault's share, so repeated shares
  // don't pile up duplicates in the cache directory.
  const sheetShare = useCallback(async () => {
    const item = sheetTrack;
    if (!item) return;
    const url = resolveMediaUrl(item.rawUrl || item.url, mediaBase);
    if (!url) {
      Alert.alert('Share', 'That track has no downloadable file.');
      return;
    }
    setSheetBusy(true);
    let localUri = null;
    try {
      const safeName = (item.filename || `track_${item.id}.mp3`).replace(/[^\w.\-]/g, '_');
      localUri = `${FileSystem.cacheDirectory}shared_${item.id}_${safeName}`;
      const { uri } = await FileSystem.downloadAsync(url, localUri);
      closeSheet();
      if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(uri, { UTI: 'public.audio', mimeType: item.mimeType || 'audio/mpeg' });
      } else {
        Alert.alert('Share', 'Sharing is not available on this device.');
      }
    } catch (e) {
      console.warn('[MusicVault] share failed:', e?.message || e);
      Alert.alert('Share', 'Could not prepare that track.');
    } finally {
      setSheetBusy(false);
      if (localUri) FileSystem.deleteAsync(localUri, { idempotent: true }).catch(() => {});
    }
  }, [sheetTrack, mediaBase, closeSheet]);

  // Rename = patch the row's originalName, which is the label titleOf() reads.
  // The file on disk is untouched (that's `filename`), so this is a pure
  // metadata edit. The extension is carried over from the old name because
  // titleOf strips a trailing extension for display — dropping it would make
  // "Take.Five" render as "Take" on the next load.
  // Offline-safe: sendOrQueue tries the PATCH now and parks it in the durable
  // outbox if the pond can't be reached, so a rename on the subway survives
  // both the dead network AND an app restart — it's replayed on reconnect. Only
  // a PERMANENT failure (a 4xx: gone, not yours) rejects and reverts.
  const sheetRename = useCallback(
    (name) => {
      const item = sheetTrack;
      const clean = String(name || '').trim();
      if (!item || !clean) return;
      const id = String(item.id);
      const prevName = item.originalName || item.filename || '';
      const ext = (String(prevName).match(/\.[a-z0-9]{2,5}$/i) || [''])[0];
      const nextName = clean.endsWith(ext) ? clean : `${clean}${ext}`;
      if (nextName === prevName) { closeSheet(); return; }

      closeSheet();
      setRenamedNames((prev) => new Map(prev).set(id, nextName));
      // …and the LOCK SCREEN, which the lists cannot reach. Optimistic with
      // them: if the PATCH fails the revert below puts the list back, and the
      // next play rebuilds the queue from the server's name anyway.
      renameInQueue(id, titleOf({ originalName: nextName }));
      sendOrQueue(api, {
        method: 'patch',
        path: `/media/${id}`,
        body: { originalName: nextName },
        // Rename it three times offline and only the last one is sent.
        key: renameKey(id),
        label: `Rename “${clean}”`,
      })
        .then(({ queued }) => { if (!queued) refreshLibrary(); })
        .catch((e) => {
          console.warn('[MusicVault] rename failed:', e?.message || e);
          setRenamedNames((prev) => {
            const next = new Map(prev);
            next.delete(id);
            return next;
          });
          Alert.alert('Rename', 'Could not rename that track.');
        });
    },
    [sheetTrack, api, refreshLibrary, closeSheet, renameInQueue]
  );

  // Playlists are tags, and the tags endpoint REPLACES the list — so send the
  // union of what the row already has plus the new name. Closes immediately and
  // persists in the background; offline it parks in the outbox, and only a
  // permanent failure alerts + refreshes the true state back.
  //
  // NOT keyed: each add carries the full tag list it computed at the time, so
  // collapsing two adds would silently drop the first playlist.
  const sheetAddToPlaylist = useCallback(
    (name) => {
      const item = sheetTrack;
      const clean = String(name || '').trim();
      if (!item || !clean) return;
      closeSheet();
      // NOT MINE → my own settings, not their tags. The tag write would answer
      // 404 (it is scoped to the owner) and, if it did not, it would put my
      // playlist's name on another member's library row.
      if (sheetForeign) {
        const { guests: next, added, full } = addGuest(guests, clean, String(item.id));
        if (full) {
          Alert.alert('Playlist', `That playlist is full — ${clean} cannot take any more shared tracks.`);
          return;
        }
        if (added) saveGuests(next);
        return;
      }
      const next = Array.from(new Set([...tagsOf(item), clean]));
      sendOrQueue(api, {
        method: 'put',
        path: `/media/${item.id}/tags`,
        body: { tags: next },
        label: `Add to ${clean}`,
      })
        .then(({ queued }) => { if (!queued) refreshLibrary(); })
        .catch((e) => {
          console.warn('[MusicVault] playlist add failed:', e?.message || e);
          Alert.alert('Playlist', `Could not add “${titleOf(item)}” to ${clean}.`);
          refreshLibrary();
        });
    },
    [sheetTrack, api, refreshLibrary, closeSheet, sheetForeign, guests, saveGuests]
  );

  /**
   * ⋯ → Remove this track from a playlist.
   *
   * Mark, 2026-11-18: "give the option to remove items from playlist". There
   * was none: the picker drew a playlist the track was already on as a ticked,
   * DISABLED row, so a track filed into the wrong playlist stayed there.
   *
   * The mirror image of the add — a playlist is a tag, so taking a track off
   * one is a tag write with that name removed. Same optimism for the same
   * reason: closes immediately, parks in the outbox offline, and only a
   * permanent failure says so and refreshes the truth back.
   *
   * It does NOT delete anything. The track stays in the vault and on its other
   * playlists, which is why it is not drawn in the destructive colour.
   */
  const sheetRemoveFromPlaylist = useCallback(
    (name) => {
      const item = sheetTrack;
      const clean = String(name || '').trim();
      if (!item || !clean) return;
      closeSheet();
      if (sheetForeign) {
        const { guests: next, removed } = removeGuest(guests, clean, String(item.id));
        if (removed) saveGuests(next);
        return;
      }
      const lower = clean.toLowerCase();
      // Case-insensitively, because that is how the picker matched it in the
      // first place (utils/playlistSearch) — a tag that differs only in case
      // is the same playlist to everything the user can see.
      const next = tagsOf(item).filter((t) => String(t).trim().toLowerCase() !== lower);
      sendOrQueue(api, {
        method: 'put',
        path: `/media/${item.id}/tags`,
        body: { tags: next },
        label: `Remove from ${clean}`,
      })
        .then(({ queued }) => { if (!queued) refreshLibrary(); })
        .catch((e) => {
          console.warn('[MusicVault] playlist remove failed:', e?.message || e);
          Alert.alert('Playlist', `Could not take “${titleOf(item)}” out of ${clean}.`);
          refreshLibrary();
        });
    },
    [sheetTrack, api, refreshLibrary, closeSheet, sheetForeign, guests, saveGuests]
  );

  /**
   * ⋯ → Move to / out of Voice recordings.
   *
   * The same single write a playlist add is — the tags endpoint REPLACES the
   * list, so what goes up is the row's own tags with this one added or taken
   * off. What makes it more than a playlist is where the tag is read: the
   * library is built without these rows (MusicPlayerContext), so the move
   * takes the track out of the music list AND out of the play queue in one go.
   *
   * The refresh is what moves the row on screen, so there is no optimistic
   * copy to keep in step here: one list owns the answer.
   */
  const sheetToggleRecording = useCallback(() => {
    const item = sheetTrack;
    if (!item) return;
    const filed = isVoiceRecording(item);
    closeSheet();
    const next = filed ? tagsWithoutVoiceRecording(item) : tagsWithVoiceRecording(item);
    sendOrQueue(api, {
      method: 'put',
      path: `/media/${item.id}/tags`,
      body: { tags: next },
      label: filed ? 'Move back to music' : `Move to ${VOICE_RECORDINGS_LABEL}`,
    })
      .then(({ queued }) => { if (!queued) refreshLibrary(); })
      .catch((e) => {
        console.warn('[MusicVault] recordings move failed:', e?.message || e);
        Alert.alert(
          VOICE_RECORDINGS_LABEL,
          filed
            ? `Could not move “${titleOf(item)}” back to your music.`
            : `Could not move “${titleOf(item)}” to ${VOICE_RECORDINGS_LABEL}.`,
        );
        refreshLibrary();
      });
  }, [sheetTrack, api, refreshLibrary, closeSheet]);

  // ⋯ → Transcribe. Opens the transcription page with this track queued: the
  // options and the job list are the same ones the library's own Transcribe
  // row shows, so there is one place where a transcription is watched no
  // matter which door started it.
  // What the ⋯ menu's Transcribe row should say for THIS track: there is
  // nothing to do yet, one is running, or it already has one (which is a
  // re-transcribe — a bigger model, or speakers separated this time).
  const sheetTranscriptState = useMemo(() => {
    const id = sheetTrack?.id;
    if (!id) return 'none';
    if (pendingRowForMedia(recordings, id)) return 'running';
    return transcribedIds.has(String(id)) ? 'done' : 'none';
  }, [sheetTrack?.id, recordings, transcribedIds]);

  const sheetTranscribe = useCallback(() => {
    const item = sheetTrack;
    closeSheet();
    if (item) openTranscribe(item);
  }, [sheetTrack, closeSheet, openTranscribe]);

  const sheetDelete = useCallback(() => {
    const item = sheetTrack;
    if (!item) return;
    const id = String(item.id);
    Alert.alert(
      'Delete track',
      `Remove “${titleOf(item)}” from the library? This cannot be undone.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: () => {
            closeSheet();
            // Optimistic: hide it now, un-hide only if the server REFUSES it.
            // Offline is not a refusal — the delete parks in the outbox and the
            // row stays gone, which is what the user asked for.
            setRemovedIds((prev) => new Set(prev).add(id));
            sendOrQueue(api, {
              method: 'delete',
              path: `/media/${id}`,
              key: `media:${id}:delete`,
              label: `Delete “${titleOf(item)}”`,
            })
              .then(({ queued }) => { if (!queued) refreshLibrary(); })
              .catch((e) => {
                console.warn('[MusicVault] delete failed:', e?.message || e);
                setRemovedIds((prev) => {
                  const next = new Set(prev);
                  next.delete(id);
                  return next;
                });
                Alert.alert('Delete', 'Could not delete that track.');
              });
          },
        },
      ]
    );
  }, [sheetTrack, api, refreshLibrary, closeSheet]);

  // ── Follow-along ───────────────────────────────────────────────────────────
  // The transcript of whatever is PLAYING, fetched when the track changes to
  // one this phone has transcribed. Not persisted: a transcript can be large,
  // it lives on the pond, and the only moment it is wanted is this one. Kept
  // in a per-job cache so skipping back and forth between two transcribed
  // tracks doesn't re-fetch either of them.
  const nowRow = useMemo(
    () => transcriptRowForMedia(recordings, nowTrack?.id),
    [recordings, nowTrack?.id],
  );
  const [transcript, setTranscript] = useState(null);
  const [transcriptError, setTranscriptError] = useState(null);
  const [transcriptLoading, setTranscriptLoading] = useState(false);
  const [followOpen, setFollowOpen] = useState(false);
  const transcriptCache = useRef(new Map());

  useEffect(() => {
    const jobId = nowRow?.id;
    if (!jobId) { setTranscript(null); setTranscriptError(null); return undefined; }
    const cached = transcriptCache.current.get(jobId);
    if (cached) { setTranscript(cached); setTranscriptError(null); return undefined; }
    let cancelled = false;
    setTranscriptLoading(true);
    setTranscriptError(null);
    (async () => {
      try {
        const result = await getResult(api, jobId);
        const turns = (Array.isArray(result?.turns) ? result.turns : [])
          .filter((t) => t && String(t.text || '').trim());
        if (cancelled) return;
        transcriptCache.current.set(jobId, turns);
        setTranscript(turns);
      } catch (error) {
        if (cancelled) return;
        setTranscript(null);
        // A completed job whose artifact aged out is the expected version of
        // this, and it is not the same sentence as "something broke".
        setTranscriptError(statusOfError(error) === 404
          ? 'The pond no longer keeps this transcript.'
          : 'Could not read that transcript.');
      } finally {
        if (!cancelled) setTranscriptLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [nowRow?.id, api]);

  // The line being spoken, for the one-line caption on the transport bar.
  //
  // Worked out by <LiveCaption/> at the foot of this file, which is the thing
  // that follows the playhead. This page hears about it only when the LINE
  // changes — every few seconds — where reading the playhead here re-rendered
  // all of it twice a second for as long as anything played.
  const [caption, setCaption] = useState('');
  useEffect(() => { if (!transcript) setCaption(''); }, [transcript]);
  const hasFollowAlong = !!nowRow && (transcriptLoading || !!transcript || !!transcriptError);

  // ── GLYPHS YOU CAN ACTUALLY SEE ────────────────────────────────────────
  //
  // The highlight colour is the user's, and a pale one used to disappear:
  // an accent glyph on a tile tinted with that same accent is two shades of
  // one hue, and with a pale lemon over a cream page it is three near-
  // identical creams. Mark's screenshot of the Media Vault had four rows
  // whose icons were simply not there.
  //
  // So the glyph is measured against the surface it ACTUALLY sits on and
  // taken deeper (or lighter, on a dark page) only as far as it needs to go
  // to clear WCAG's 3:1 floor for non-text content. Hue and saturation are
  // kept, so it stays the colour that was chosen — see readableOn.
  //
  // Two surfaces, because there are two places an accent glyph lands: the
  // tinted tile beside a row, and the page itself (the transport's play key,
  // the "has a transcript" mark). A colour pale enough to vanish on one is
  // usually pale enough to vanish on the other.
  const glyphInk = useMemo(() => {
    const accent = MUSIC_TINT(c);
    const page = c.background;
    return {
      onTile: readableOn(accent, mixHex(page, accent, ART_TINT_ALPHA)),
      onPage: readableOn(accent, page),
    };
  }, [c]);

  // Track-row styles hoisted out of renderTrack — the old inline objects
  // allocated five styles per row whenever the rows re-rendered (play/pause,
  // track change). Theme-keyed; active/idle title is a precomputed pair.
  const trackStyles = useMemo(() => {
    const accent = MUSIC_TINT(c);
    return StyleSheet.create({
      artTint: { backgroundColor: accent + '22' },  // ART_TINT_ALPHA
      // Rounded on the picture itself rather than by clipping the tile:
      // `styles.art` is shared with the Voice recordings / Playlists / Shared
      // rows above the list, and giving all of them overflow:'hidden' to clip
      // one of them is how an unrelated row loses a shadow later.
      artImage: { borderRadius: 10 },
      // Only ever under the PAUSE glyph on the playing row. Dark enough that
      // one white glyph reads over a white sleeve, light enough that the
      // cover is still obviously the cover.
      artScrim: { backgroundColor: 'rgba(0,0,0,0.45)', borderRadius: 10 },
      body: { flex: 1 },
      titleActive: { fontSize: 15, fontWeight: '600', color: accent },
      titleIdle: { fontSize: 15, fontWeight: '600', color: c.textPrimary },
      source: { fontSize: 12, color: c.textTertiary, marginTop: 1 },
      sourceActive: { fontSize: 12, color: ON_DARK_DIM, marginTop: 1 },
      // Durations line up as a column. Two things are needed and neither is
      // optional: a fixed width (so the left edges agree, not just the right
      // ones) and tabular figures (so "1:40" and "154:33" use the same digit
      // width). Sized for six characters — fmtTime is m:ss, so even a
      // ten-hour recording reads "600:00".
      duration: {
        fontSize: 12, color: c.textTertiary,
        width: 48, textAlign: 'right', fontVariant: ['tabular-nums'],
      },
      durationActive: {
        fontSize: 12, color: ON_DARK_DIM,
        width: 48, textAlign: 'right', fontVariant: ['tabular-nums'],
      },
      // A fixed slot, held open on EVERY row once anything in the library is
      // downloaded — not just the rows that have a tick. Rendering it only
      // where there is something to show is what made the durations ragged:
      // a row with a tick pushed its duration 28pt left of the rows without.
      offlineBtn: { width: 28, alignItems: 'center', justifyContent: 'center' },

      // ── The order of the library, said once above the first track ─────
      // A caption line, not a card: it reports (the count) and offers one
      // switch. Aligned to the same 16pt gutter the rows keep, so the count
      // starts on the column the track titles do.
      sortRow: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        paddingLeft: 16,
        // Not 16: the rail's head cover ends on this row. See RAIL_LANE.
        paddingRight: RAIL_LANE,
        paddingTop: 14,
        paddingBottom: 8,
      },
      sortCount: { fontSize: 11.5, fontWeight: '600', letterSpacing: 0.4, color: c.textTertiary },
      sortKey: { flexDirection: 'row', alignItems: 'center', gap: 5 },
      sortKeyText: { fontSize: 12, fontWeight: '600', color: c.textSecondary },

      // ── Downloading, as the row filling up ────────────────────────────
      // The bar is the row's own background rather than a widget on it: the
      // thing being downloaded IS the row, and a progress element sitting in
      // the layout would have to push the title or the duration aside to find
      // room. Absolutely positioned and drawn first, so every later sibling
      // paints over it.
      progressFill: {
        position: 'absolute', left: 0, top: 0, bottom: 0,
        backgroundColor: accent + '2e',
      },
      // Finished, and the row keeps a tint so "kept" is legible at a glance
      // down a long list — in dark mode a LIGHTER wash, because a darker one
      // against a dark background is invisible.
      keptRow: { backgroundColor: isDark ? accent + '1f' : accent + '14' },
      // No pond, and no copy here: the row cannot play. Dimmed as a whole
      // rather than hidden — the library is still the library, and a track
      // that silently vanished would read as lost rather than out of reach.
      unreachableRow: { opacity: 0.38 },

      // ── The row that is PLAYING ───────────────────────────────────────
      // A dark panel, so the one track that is playing is a block you can
      // find scrolling past rather than a line of coloured text. The accent
      // title and the accent glyph already sit on it and both read well on
      // something this dark.
      //
      // The dark theme's own warm near-black in light mode, rather than a new
      // colour: the app has a ladder of these already and the dock is made of
      // one. In dark mode the page IS near-black, so the row has to go the
      // other way to be found at all — surfaceHighlight is the token for
      // exactly that, "this is the selected one".
      playingRow: { backgroundColor: isDark ? c.surfaceHighlight : '#1C1817' },
    });
  }, [c, isDark]);

  // ── Search ────────────────────────────────────────────────────────────
  // What one track looks like to the matcher. Built here, not in trackSearch,
  // because only this file knows about the local rename overrides and that a
  // tag IS a playlist.
  const describeTrack = useCallback(
    // A shared track's "source" is WHO gave it to you. That is the thing you
    // remember about someone else's music — "the one Michelle sent" — so the
    // owner's name is matchable text, not just a caption on the row.
    (row) => ({
      title: titleOf(row),
      source: row?.shareId != null ? `From ${row.ownerName || 'your pond'}` : sourceOf(row),
      tags: tagsOf(row),
    }),
    [],
  );

  /**
   * WHAT SEARCH LOOKS THROUGH: my library AND the tracks other people shared.
   *
   * They are separate lists everywhere else on this screen — separate fetches,
   * separate pages, different actions — and for browsing that is right. For
   * SEARCH it was just a hole: a track someone shared with you was reachable
   * only by remembering it was shared, opening that page, and reading down it.
   * Typing its name found nothing, which reads as "you do not have it".
   *
   * Deduped by media id, mine winning, for the case where the same file is
   * both in my library and shared to me — one row, and the one with the full
   * set of actions.
   */
  const searchPool = useMemo(() => {
    if (!pondTracks.length) return visibleTracks;
    const mine = new Set(visibleTracks.map((t) => String(t.id)));
    return [...visibleTracks, ...pondTracks.filter((t) => !mine.has(String(t.id)))];
  }, [visibleTracks, pondTracks]);

  const matchedTracks = useMemo(
    () => rankTracks(searchPool, query, describeTrack),
    [searchPool, query, describeTrack],
  );
  const lift = Math.max(0, topInset - (searchTopInset ?? topInset));
  const search = useVaultSearch({
    query,
    items: matchedTracks,
    onQueryChange: onQueryChange || (() => {}),
    onSearchActiveChange,
    lift,
    // No key beside the field on this tab, so the pill is the width of the
    // page. Mark, 2026-12-26, of the refresh key that used to be there:
    // "it does not match the aesthetic of the app … make the search bar be
    // full width". The library refreshes itself on arrival; a key that
    // re-fetches what you are already looking at was a developer's button.
    fullWidth: true,
  });
  const { searching, displayQuery, displayItems: displayTracks } = search;

  // ── …and the web ──────────────────────────────────────────────────────
  const [scope, setScope] = useState(LIBRARY_SCOPE);
  const webScope = scope === WEB_SCOPE;
  const [web, setWeb] = useState(NO_WEB_SEARCH);
  // videoId → 'sending' | 'queued' | 'failed'. Held HERE rather than in the
  // row so it survives the list re-rendering around it, and so a result that
  // scrolls away and back still reads as already on its way.
  const [webDownloads, setWebDownloads] = useState({});

  /**
   * Leaving search puts the scope back to the library.
   *
   * The scope is a property of the search you are doing, not a setting: coming
   * back to the Music tab tomorrow and finding the field pointed at YouTube —
   * with no results under it, because the query went too — would read as the
   * tab being broken rather than as a remembered preference.
   */
  useEffect(() => {
    if (searching) return;
    setScope(LIBRARY_SCOPE);
    setWeb(clearedWebSearch);
  }, [searching]);

  /**
   * The web search itself: debounced, and last-one-wins.
   *
   * A generation counter rather than an aborted request, because `api.get`
   * owns its own AbortController (for its timeout) and does not take a signal.
   * The effect of an abandoned reply is the same either way — it is dropped —
   * and the pond coalesces identical queries in flight, so the cost of not
   * cancelling is bounded there rather than guessed at here.
   */
  const webRunRef = useRef(0);
  // Set by onSearchSubmit below, read and cleared by the effect: this one
  // search is not debounced. See there.
  const webAsapRef = useRef(false);
  // `displayQuery`, NOT `query`: cancelling empties the live query on the
  // first frame while the page is still gliding down (see useVaultSearch), and
  // keying off that would clear the results out from under an animation this
  // page goes to some length to keep still. The frozen copy does not change
  // during the glide, so the effect does not re-run at all.
  const typed = displayQuery.trim();
  useEffect(() => {
    if (!searching || !webScope) return undefined;
    if (!shouldSearchWeb(typed)) {
      setWeb(clearedWebSearch);
      return undefined;
    }
    const run = ++webRunRef.current;
    setWeb((prev) => ({ ...prev, loading: true, error: null }));
    // The wait is for a thumb that is still typing. A submit has already
    // waited for that thumb to stop, so it skips it — 700ms of nothing after
    // a deliberate Enter reads as the key not having worked.
    const wait = webAsapRef.current ? 0 : WEB_DEBOUNCE_MS;
    webAsapRef.current = false;
    const timer = setTimeout(async () => {
      try {
        const { results } = await searchWebMusic(api, typed);
        if (webRunRef.current !== run) return;
        setWeb({ results, loading: false, error: null, searched: typed });
      } catch (e) {
        if (webRunRef.current !== run) return;
        setWeb({
          results: [],
          loading: false,
          // The pond's own words where it has them — "this pond cannot search
          // the web" and "could not reach YouTube" are different problems and
          // only one of them is worth retrying. A 404 means this pond predates
          // the feature, which no amount of retyping will fix.
          error: /API 404/.test(e?.message || '')
            ? 'This pond needs an update before it can search the web.'
            : (pondMessage(e) || 'Could not search YouTube just now.'),
          searched: typed,
        });
      }
    }, wait);
    return () => clearTimeout(timer);
  }, [api, searching, webScope, typed]);

  /**
   * ── ENTER: when my music does not have it, the web is asked ──────────────
   *
   * Mark, 2026-12-30: "if the music is not in the music automatically have it
   * search on web tab on press of enter and close keyboard".
   *
   * Both halves of this field were already here; what was missing was the
   * handover between them. Typing the name of a song you do not own filters
   * your library down to nothing, and the only thing telling you what to do
   * next is a word in a toggle you have to notice. Enter is the key you press
   * when what is on screen is not the answer you wanted, so it is the key that
   * moves the scope.
   *
   * It only ever moves TOWARDS the web, and only from a query the web can
   * actually be asked:
   *   • matches on screen — Enter keeps them. Flipping scope over rows you
   *     just asked for throws away the thing you were looking at;
   *   • already on the web — there is nowhere further to go;
   *   • still loading the library — an empty match set means nothing yet, and
   *     flipping on it would hide a library that was about to arrive;
   *   • too short to search with — `webSearchStatus` would only answer "Keep
   *     typing…", which is a worse place to be stranded than your own library.
   *
   * The keyboard goes down either way, which is the other half of the ask. It
   * costs nothing: focus is only HALF of search mode (see useVaultSearch), so
   * the results stay up and gain the half screen the keyboard was covering.
   */
  const onSearchSubmit = useCallback(() => {
    Keyboard.dismiss();
    if (webScope || loading) return;
    if (!shouldSearchWeb(typed) || displayTracks.length) return;
    webAsapRef.current = true;
    setScope(WEB_SCOPE);
  }, [webScope, loading, typed, displayTracks.length]);

  /**
   * ── Warming the rows you are looking at ──────────────────────────────────
   *
   * A web row cannot play until the pond has turned the video into a playable
   * URL, which takes a second or two and cannot be started by the phone. The
   * pond warms a search's first few rows by itself; past that it is guessing,
   * and this is the part that is not a guess — the rows on screen.
   *
   * Three things keep it from being chatter:
   *   • `askedRef` remembers what the pond has been told, for this result set.
   *     Scrolling fires a viewability change per row that crosses the line, and
   *     a row that crosses it four times is still one video;
   *   • a short timer coalesces a flick of the thumb into one request;
   *   • nothing is awaited and nothing is shown. It is a hint.
   */
  // `api` through a ref, and the warmer built once: FlatList refuses a new
  // onViewableItemsChanged after mount ("Changing onViewableItemsChanged on
  // the fly is not supported"), so the callback it is handed has to outlive
  // every render.
  const apiRef = useRef(api);
  apiRef.current = api;
  const warmerRef = useRef(null);
  if (!warmerRef.current) {
    warmerRef.current = createRowWarmer({ send: (ids) => warmWebMusic(apiRef.current, ids) });
  }
  const onRowsVisible = useRef((info) => warmerRef.current.onVisible(info)).current;

  useEffect(() => { warmerRef.current.reset(); }, [web.searched, web.results]);
  useEffect(() => () => warmerRef.current.cancel(), []);

  /**
   * Preview a result — play it, keeping nothing.
   *
   * `playRows` with a one-row queue, which is what a preview is: skip would
   * otherwise walk into my library from a track that is not in it. The row is
   * remembered so the transport bar can name what is playing (see nowTrack) —
   * the player knows the id `yt:…` and nothing else about it.
   */
  const previewWeb = useCallback((result) => {
    const row = webPreviewRow(result, getBaseUrl());
    if (!row) return;
    Keyboard.dismiss();
    setPreviewRow(row);
    playRows([row], row.id);
  }, [getBaseUrl, playRows]);

  /** Download a result: its ordinary watch URL, to the queue that has always
   *  taken shared links. The DownloadsPill reports the rest, app-wide. */
  const downloadWeb = useCallback(async (result) => {
    setWebDownloads((prev) => ({ ...prev, [result.videoId]: 'sending' }));
    try {
      await enqueueWebDownload(api, result);
      setWebDownloads((prev) => ({ ...prev, [result.videoId]: 'queued' }));
    } catch (e) {
      setWebDownloads((prev) => ({ ...prev, [result.videoId]: 'failed' }));
      Alert.alert('Could not start that download', pondMessage(e) || 'The pond did not take the link.');
    }
  }, [api]);

  /**
   * What a list on this page must keep clear at its foot.
   *
   * With a track loaded that is the TRANSPORT BAR, whose own measured height
   * already includes the padding lifting it over the floating dock — so
   * reserving the bar reserves both. With nothing playing there is no bar,
   * and the dock is what is left to clear.
   *
   * The fallback covers the frame before the bar has reported itself, and it
   * is the CARD'S OWN arithmetic rather than a number typed here — it used to
   * be a flat 150, which on a notched phone was ninety points short, so the
   * last track in the library sat behind the bar until something forced a
   * re-render.
   */
  const listPadBottom = strip
    ? (nowBarH || restingBandOf(Math.max(insets.bottom, bottomInset))) + 16
    : Math.max(insets.bottom, bottomInset) + 24;

  /**
   * …and the LIBRARY list needs the lift on top of that.
   *
   * The lifting layer is permanently `lift` taller than the page — its
   * negative bottom margin is static, so the rise into search is a pure
   * transform. Any list inside it therefore hangs that far BELOW the screen,
   * and its last `lift` points of content can never be scrolled into view:
   * the end of the music list stuck behind the player and the dock, however
   * far you pulled. The Files page is built from this same template and has
   * always added it; this one never did.
   *
   * The pushed pages below are not in that layer and must NOT add it.
   */
  const libraryPadBottom = listPadBottom + lift;

  /**
   * One track row, for the library and for every page that lists tracks.
   *
   * `queue` is for a list the PLAYER does not own — the voice recordings,
   * which are deliberately not in its library (see MusicPlayerContext). Left
   * out, the queue is built from the library exactly as before, so a tap in
   * the library still walks the library.
   */
  const renderTrack = useCallback(({ item, queue, onOptions }) => {
    // Active is decided by the PLAYING id, not by list position, so the same row
    // highlights correctly in the library and inside a playlist.
    const active = String(item.id) === String(activeTrack?.mediaId);
    // A track with a transcript reads along as it plays, so the row says so —
    // otherwise the only way to find out is to play it and notice.
    const hasTranscript = transcribedIds.has(String(item.id));
    const offlineState = offline.statusOf(item.id);
    const look = rowOfflineAppearance(offlineState, isConnected);
    const { kept, unreachable } = look;
    // The album sleeve, where the track has one. Null for most of this
    // library, and trackCover explains at length why that cannot be read off
    // the thumbnail URL — the pond serves a 200-byte black square for every
    // row it never made a picture for.
    const cover = trackCoverUri(item, mediaBase);
    return (
      <TouchableOpacity
        {...TAP_ONLY}
        activeOpacity={0.7}
        // Dimmed but NOT disabled, deliberately. `isConnected` is the pond's
        // last health check, and it starts false on a cold boot and goes
        // false on any blip — gating the tap on it would make the entire
        // library untappable for the moment before the first check lands, and
        // leave it that way on a false negative. Dimming is a hint about what
        // will probably happen; the player already says so properly when a
        // stream really cannot be reached.
        disabled={!ready}
        accessibilityHint={unreachable ? 'Not on this device, and the pond is not reachable' : undefined}
        onPress={() => playTrack(item, queue)}
        style={[
          styles.row,
          kept && trackStyles.keptRow,
          unreachable && trackStyles.unreachableRow,
        ]}
      >
        {/* The playing row's dark panel, fading in and out as the track
            changes. First, so it is the layer everything else sits on —
            including the download fill below, which has to stay legible over
            it. */}
        <PlayingRowBackdrop
          active={active}
          color={trackStyles.playingRow.backgroundColor}
        />
        {/* The download, filling the row from the left. Drawn before anything
            else so the title, duration and buttons all paint over it. */}
        {look.fillPercent > 0 ? (
          <View
            testID={`music-progress-${item.id}`}
            pointerEvents="none"
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
            style={[trackStyles.progressFill, { width: `${look.fillPercent}%` }]}
          />
        ) : null}
        {/* THE SLEEVE. The tinted square is drawn either way — under a cover
            as well as instead of one — so a sleeve with transparency, or one
            still loading, has something behind it that belongs on this row
            rather than a hole. Same reasoning as the now-playing card's. */}
        {/* THE SLEEVE. The tinted square is drawn either way — under a cover
            as well as instead of one — so a sleeve with transparency, or one
            still loading, has something behind it that belongs on this row
            rather than a hole. Same reasoning as the now-playing card's.
            What goes INSIDE it is shared with the search row (TrackSleeve),
            which is how the two stopped disagreeing about whether a track
            has art. */}
        <View style={[styles.art, trackStyles.artTint]}>
          <TrackSleeve
            cover={cover}
            active={active}
            isPlaying={isPlaying}
            size={20}
            activeInk={glyphInk.onTile}
            idleInk={c.textSecondary}
            testID={`music-cover-${item.id}`}
          />
        </View>
        <View style={trackStyles.body}>
          <Text style={active ? trackStyles.titleActive : trackStyles.titleIdle} numberOfLines={1}>
            {titleOf(item)}
          </Text>
          <Text
            style={active ? trackStyles.sourceActive : trackStyles.source}
            numberOfLines={1}
          >
            {sourceOf(item) || 'Audio'}
          </Text>
        </View>
        {hasTranscript ? (
          <Icon
            name="text-box-check-outline"
            size={16}
            color={active ? ON_DARK_DIM : c.textTertiary}
            accessibilityLabel="Has a transcript"
          />
        ) : null}
        {/* Who this track is shared with, inside the pond. Same treatment as a
            photo board's caption — a stack that says "this left your library"
            without opening anything. Sized to a fixed slot so a long title
            cannot push it off the row. */}
        {(trackAccess[String(item.id)] || []).length ? (
          <FaceStack
            people={trackAccess[String(item.id)]}
            available={56}
            size={16}
            theme={theme}
            baseUrl={getBaseUrl?.()}
          />
        ) : null}
        {/* Kept on this device, to the LEFT of the duration — the duration is
            the column the eye runs down, so nothing variable belongs between
            it and the ⋯ button.

            The slot is held open on every row once anything is downloaded, so
            a row with a tick and a row without still agree on where the
            duration starts. No percentage here any more: the row itself is
            the progress bar, and a number beside a bar measuring the same
            thing is one of them too many. What stays is the stop target. */}
        {reserveOfflineSlot ? (
          offlineState.state === 'absent' ? (
            <View style={trackStyles.offlineBtn} />
          ) : (
            <TouchableOpacity
              accessibilityRole="button"
              accessibilityLabel={
                offlineState.state === 'done' ? `${titleOf(item)} is on this device. Remove it`
                  : offlineState.state === 'downloading'
                    ? `Downloading ${titleOf(item)}, ${Math.round((offlineState.progress || 0) * 100)} percent. Stop`
                    : `Download of ${titleOf(item)} failed. Try again`
              }
              hitSlop={{ top: 12, bottom: 12, left: 8, right: 8 }}
              onPress={() => toggleOffline(item)}
              style={trackStyles.offlineBtn}
            >
              <Icon
                name={offlineState.state === 'failed' ? 'alert-circle-outline'
                  : offlineState.state === 'downloading' ? 'close-circle-outline'
                  : 'check-circle'}
                size={16}
                color={offlineState.state === 'failed' ? (c.accentError || c.textTertiary) : glyphInk.onPage}
              />
            </TouchableOpacity>
          )
        ) : null}

        {/* Always rendered, even with no duration to show: an empty slot keeps
            the column straight where a missing one would pull the rows below
            it out of line. */}
        <Text style={active ? trackStyles.durationActive : trackStyles.duration}>
          {item.duration ? fmtTime(item.duration) : ''}
        </Text>
        {/* Per-track options. Its own touchable so it doesn't start playback —
            hitSlop widens the 24pt glyph to a comfortable target without
            stealing the row's tap area. */}
        <TouchableOpacity
          accessibilityRole="button"
          accessibilityLabel={`Options for ${titleOf(item)}`}
          hitSlop={{ top: 12, bottom: 12, left: 12, right: 8 }}
          // `onOptions` is for a row on a PUSHED page. It used to exist because
          // the sheet could not paint over one (each page is a Modal) and so
          // every page stood itself down to show the menu — throwing you back
          // to the library to answer it. Now the sheet is drawn INSIDE the open
          // page (see `sheetLayer`) and this is only about CONTEXT: which
          // playlist you were in, so the card can offer to take the track out
          // of it.
          onPress={() => (onOptions ? onOptions(String(item.id)) : setSheetId(String(item.id)))}
          style={styles.moreBtn}
        >
          <Icon name="dots-horizontal" size={22} color={active ? ON_DARK_DIM : c.textTertiary} />
        </TouchableOpacity>
      </TouchableOpacity>
    );
  }, [c, trackStyles, activeTrack, isPlaying, playTrack, ready, transcribedIds, trackAccess, theme, getBaseUrl, mediaBase, offline, toggleOffline, isConnected, reserveOfflineSlot]);



  /**
   * One search result, in the vault's shared row.
   *
   * Rows, not the library's own cards, for the reason VaultResultRow
   * documents: while searching you are looking for ONE thing by name, and a
   * column of names is what you can run your eye down. The options key comes
   * along — renaming or filing a track is often exactly why you went looking
   * for it.
   */
  const renderSearchRow = useCallback(({ item }) => {
    const active = String(item.id) === String(activeTrack?.mediaId);
    const playlists = tagsOf(item);
    // THE SLEEVE, same as the library row's. Mark, 2026-12-11: "why on
    // search for music the thumbnails dont show" — because this renderer is
    // not that one, and when covers landed on 2026-12-10 only the library
    // row was told. `trackCoverUri` is null for a track the pond never made
    // a picture for, and the glyph is still the answer for those.
    const cover = trackCoverUri(item, mediaBase);
    // Someone else's track, reached through search rather than through the
    // Shared-with-you page. It has to SAY so and it has to behave the way it
    // does over there, or search becomes a back door into a row that looks
    // like mine and is not.
    const shared = item.shareId != null;
    const meta = [
      shared ? `From ${item.ownerName || 'your pond'}` : (sourceOf(item) || 'Audio'),
      item.duration ? fmtTime(item.duration) : null,
      shared ? null : (playlists.length ? playlists.slice(0, 2).join(' · ') : null),
    ].filter(Boolean).join(' · ');
    return (
      // ── Why the inset is HERE, and not in the shared row ──────────────
      // VaultResultRow is paddingHorizontal: 2, which is right: the other
      // nine surfaces that use it pad at the CONTAINER level instead
      // (FilesVault's styles.rows, the photo boards page's content, the
      // people picker's panel — all 16). Music is the odd one out, because
      // its search rows share one FlatList with the library rows, and those
      // carry their own 16. Padding that list would double-indent the
      // library; raising the shared row would double-indent the other nine.
      //
      // 14 here plus the row's own 2 is 16 — the same inset as a library
      // row, and the same as the hairline between them (styles.trackSep is
      // marginHorizontal: 16), which is what the rows were failing to line
      // up with.
      <View style={styles.searchRowInset}>
      <VaultResultRow
        theme={theme}
        name={titleOf(item)}
        meta={meta}
        accessibilityLabel={`Play ${titleOf(item)}`}
        // The shared LIST is the queue for a shared track, exactly as on its
        // own page: Next walks the other things that were shared with me
        // rather than jumping into my library, which the player does not even
        // hold this track in.
        onPress={() => { Keyboard.dismiss(); playTrack(item, shared ? pondTracks : undefined); }}
        // The slot already clips and rounds (VaultSearchDock's `rowCover`),
        // so the sleeve just fills it. The TINT goes on the slot rather than
        // inside, so a cover with transparency — or one still loading — has
        // the row's own colour behind it instead of a hole.
        leadingStyle={cover ? undefined : trackStyles.artTint}
        leading={(
          <TrackSleeve
            cover={cover}
            active={active}
            isPlaying={isPlaying}
            size={22}
            activeInk={MUSIC_TINT(c)}
            idleInk={c.textSecondary}
            testID={`search-cover-${item.id}`}
          />
        )}
        trailing={(
          // The ⋯ sheet used to be built only from MY library — rename,
          // delete, share with the pond — none of which is mine to do on
          // someone else's track, so a shared row got a leave-only key. The
          // sheet now withholds those rows for a foreign track and keeps the
          // two that ARE mine: my playlists, and handing it back.
          shared ? (
            <TouchableOpacity
              testID={`search-shared-options-${item.shareId}`}
              accessibilityRole="button"
              accessibilityLabel={`Options for ${titleOf(item)}`}
              hitSlop={{ top: 12, bottom: 12, left: 12, right: 8 }}
              onPress={() => openSheet(item.id)}
              style={styles.moreBtn}
            >
              <Icon name="dots-horizontal" size={22} color={c.textTertiary} />
            </TouchableOpacity>
          ) : (
            <TouchableOpacity
              accessibilityRole="button"
              accessibilityLabel={`Options for ${titleOf(item)}`}
              hitSlop={{ top: 12, bottom: 12, left: 12, right: 8 }}
              onPress={() => setSheetId(String(item.id))}
              style={styles.moreBtn}
            >
              <Icon name="dots-horizontal" size={22} color={active ? ON_DARK_DIM : c.textTertiary} />
            </TouchableOpacity>
          )
        )}
        />
      </View>
    );
    // `mediaBase` and `trackStyles` are in here because the sleeve reads
    // them: left out, a row memoised before the server base resolved would
    // keep resolving its cover against nothing.
  }, [theme, c, activeTrack, isPlaying, playTrack, pondTracks, openSheet, mediaBase, trackStyles]);

  /** One web result. Tap previews, the key downloads — see MusicWebResultRow. */
  const renderWebRow = useCallback(({ item }) => {
    const active = webRowId(item.videoId) === String(activeTrack?.mediaId);
    return (
      <MusicWebResultRow
        result={item}
        theme={theme}
        tint={c.accentInk || MUSIC_TINT(c)}
        playing={active}
        // Only the row that was actually tapped waits — see `preparing` in
        // MusicPlayerContext for what the player is doing while it does, and
        // preparingProgress.js for how much of the percentage is measured.
        preparing={active && preparing}
        // Only the waiting row gets the ticking number. Handing it to all
        // fifteen would re-render the whole list seven times a second for a
        // percentage fourteen of them do not draw — React.memo can only skip a
        // row whose props actually held still.
        preparingPct={active ? preparingPct : 0}
        preparingStalled={active && preparingStalled}
        downloadState={webDownloads[item.videoId] || 'idle'}
        onPreview={() => previewWeb(item)}
        onDownload={() => downloadWeb(item)}
      />
    );
  }, [theme, c, activeTrack, preparing, preparingPct, preparingStalled,
    webDownloads, previewWeb, downloadWeb]);

  /**
   * The search header: the scope toggle, then one line about what is below it.
   *
   * Both scopes get the toggle — it is how you get BACK to your library as
   * much as how you leave it — and both get a status line in the same place,
   * so switching does not move the first row.
   */
  const searchHeader = useCallback(() => (
    <View style={styles.searchHeader}>
      <View style={styles.scopeToggle}>
        <SearchScopeToggle
          value={scope}
          options={SEARCH_SCOPES}
          onChange={setScope}
          theme={theme}
          testID="music-search-scope"
        />
      </View>
      {/* ONE line, always. "Searching YouTube for “<a long query>”…" wraps to
          two lines where "12 results on YouTube" does not, so without this the
          whole list below shifts up by a line at the exact moment the results
          arrive — the jump being designed out here. */}
      <Text style={[styles.resultCount, { color: c.textTertiary }]} numberOfLines={1}>
        {webScope
          ? webSearchStatus({
            query: displayQuery, loading: web.loading, error: web.error,
            results: web.results, searched: web.searched,
          })
          : trackCountLabel(displayTracks.length)}
      </Text>
    </View>
  ), [scope, theme, c, webScope, web, displayQuery, displayTracks.length]);

  // The library's two destination rows, pinned above the tracks: Playlists and
  // Transcribe. Not tracks — same row metrics so they read as part of the
  // list, with a chevron marking each as a push rather than a play.
  const playlistsArt = useMemo(() => coversOfLists([...playlistIndex.values()], mediaBase), [playlistIndex, mediaBase]);
  const sharedArt = useMemo(() => playlistCovers(pondTracks, mediaBase), [pondTracks, mediaBase]);
  const headerRows = useCallback(() => (
    // A View rather than a fragment, for one reason: it is what the index
    // rail measures to know where the first track begins. See trackTopPx.
    <View testID="music-header-rows" onLayout={onHeadRowsLayout}>
      {/* ── Voice recordings ───────────────────────────────────────────────
          A FOLDER, not a playlist: what is in here is not in the library
          above it and not in the queue press-play builds, which is the whole
          point — your own voice should not turn up between two songs. The
          only way to it is this row.

          Always shown, even empty, unlike "Shared with you": this one is a
          destination you file things INTO, so it has to be visible before it
          has anything in it, and its subtitle says how to put something
          there. */}
      <TouchableOpacity
        {...TAP_ONLY}
        testID="music-voice-recordings-row"
        activeOpacity={0.7}
        accessibilityRole="button"
        accessibilityLabel={`${VOICE_RECORDINGS_LABEL}, ${voiceRecordings.length}`}
        onPress={() => { tapHaptic(); setRecordingsOpen(true); }}
        style={styles.row}
      >
        <View style={[styles.art, trackStyles.artTint]}>
          <Icon name="microphone" size={22} color={glyphInk.onTile} />
        </View>
        <View style={trackStyles.body}>
          <Text style={trackStyles.titleIdle} numberOfLines={1}>{VOICE_RECORDINGS_LABEL}</Text>
          <Text style={trackStyles.source} numberOfLines={1}>
            {voiceRecordings.length === 0
              ? 'Empty — move one here from its ⋯ menu'
              : `${recordingCountLabel(voiceRecordings.length)} · kept out of your music`}
          </Text>
        </View>
        <Icon name="chevron-right" size={22} color={c.textTertiary} />
      </TouchableOpacity>

      {/* ── On this device ────────────────────────────────────────────────
          A destination like the two around it, and absent until something is
          kept — an empty "On this device" is a promise of a feature rather
          than a place to go, the same reasoning as "Shared with you" below.
          The subtitle carries the size, because the only question anyone asks
          of downloads is how much room they are taking. */}
      {offline.downloaded.size > 0 ? (
        <TouchableOpacity
          {...TAP_ONLY}
          testID="music-downloads-row"
          activeOpacity={0.7}
          accessibilityRole="button"
          accessibilityLabel={`On this device, ${offline.downloaded.size}`}
          onPress={() => { tapHaptic(); setDownloadsOpen(true); }}
          style={styles.row}
        >
          <View style={[styles.art, trackStyles.artTint]}>
            <Icon name="cloud-check-outline" size={22} color={glyphInk.onTile} />
          </View>
          <View style={trackStyles.body}>
            <Text style={trackStyles.titleIdle} numberOfLines={1}>On this device</Text>
            <Text style={trackStyles.source} numberOfLines={1}>
              {`${offline.downloaded.size} track${offline.downloaded.size === 1 ? '' : 's'} · ${formatBytes(offline.totalBytes)} · plays with no pond`}
            </Text>
          </View>
          <Icon name="chevron-right" size={22} color={c.textTertiary} />
        </TouchableOpacity>
      ) : null}

      <TouchableOpacity
        {...TAP_ONLY}
        activeOpacity={0.7}
        accessibilityRole="button"
        accessibilityLabel={`Playlists, ${playlists.length}`}
        onPress={() => { tapHaptic(); setPlaylistsOpen(true); }}
        style={styles.row}
      >
        {playlistsArt.length ? <PlaylistSleeve name="Playlists" covers={playlistsArt} /> : (
          <View style={[styles.art, trackStyles.artTint]}>
            <Icon name="playlist-music" size={22} color={glyphInk.onTile} />
          </View>
        )}
        <View style={trackStyles.body}>
          <Text style={trackStyles.titleIdle} numberOfLines={1}>Playlists</Text>
          <Text style={trackStyles.source} numberOfLines={1}>
            {playlists.length === 0
              ? 'None yet — add a track from its ⋯ menu'
              : `${playlists.length} playlist${playlists.length === 1 ? '' : 's'}`}
          </Text>
        </View>
        <Icon name="chevron-right" size={22} color={c.textTertiary} />
      </TouchableOpacity>

      {/* Tracks other people gave me. A destination row like Playlists above,
          and ABSENT entirely when nobody has shared anything — an empty
          "Shared with you" on a pond where this has never happened is a
          promise of a feature rather than a place to go. */}
      {pondTracks.length ? (
        <TouchableOpacity
          {...TAP_ONLY}
          testID="music-shared-with-you"
          activeOpacity={0.7}
          accessibilityRole="button"
          accessibilityLabel={`Shared with you, ${pondTracks.length} ${pondTracks.length === 1 ? 'track' : 'tracks'}`}
          onPress={() => { tapHaptic(); setSharedOpen(true); }}
          style={styles.row}
        >
          {sharedArt.length ? <PlaylistSleeve name="Shared with you" covers={sharedArt} /> : (
            <View style={[styles.art, trackStyles.artTint]}>
              <Icon name="account-music" size={22} color={glyphInk.onTile} />
            </View>
          )}
          <View style={trackStyles.body}>
            <Text style={trackStyles.titleIdle} numberOfLines={1}>Shared with you</Text>
            <Text style={trackStyles.source} numberOfLines={1}>
              {`${pondTracks.length} track${pondTracks.length === 1 ? '' : 's'} from your pond`}
            </Text>
          </View>
          <Icon name="chevron-right" size={22} color={c.textTertiary} />
        </TouchableOpacity>
      ) : null}

      {/* Transcribe — the same panel Settings has, in the tab where the audio
          actually is. Its subtitle is the one thing worth saying about the
          jobs from out here: whether anything is running. */}
      <TouchableOpacity
        {...TAP_ONLY}
        activeOpacity={0.7}
        accessibilityRole="button"
        accessibilityLabel="Transcribe audio"
        testID="music-transcribe-row"
        onPress={() => { tapHaptic(); openTranscribe(null); }}
        style={styles.row}
      >
        <View style={[styles.art, trackStyles.artTint]}>
          {/* A nib with a written stroke under it — a scribe taking it down,
              which is what this does. It also stays clear of the text-box
              family this screen uses for the transcript ITSELF (the caption
              strip, and the marker on a track that has one): the pen is the
              act, the page is the result.
              (`text-to-speech`, which this started as, was the wrong way
              round: that glyph is a mouth emitting sound.) */}
          <Icon name="signature-freehand" size={22} color={glyphInk.onTile} />
        </View>
        <View style={trackStyles.body}>
          <Text style={trackStyles.titleIdle} numberOfLines={1}>Transcribe</Text>
          <Text style={trackStyles.source} numberOfLines={1}>
            {transcribeSubtitle}
          </Text>
        </View>
        <Icon name="chevron-right" size={22} color={c.textTertiary} />
      </TouchableOpacity>

      {/* ── HOW THE LIBRARY IS ORDERED ──────────────────────────────────────
          The last thing before the first track, because it is about the
          tracks and nothing above it. A–Z is the default: it is the order the
          index bar down the right indexes, and without it those letters point
          nowhere (see musicScrubData). This is the visible half of that — the
          rail changed the order, so something on screen has to say so and let
          you put it back. */}
      <View style={trackStyles.sortRow}>
        <Text style={trackStyles.sortCount} numberOfLines={1}>
          {`${visibleTracks.length} track${visibleTracks.length === 1 ? '' : 's'}`}
        </Text>
        <TouchableOpacity
          {...TAP_ONLY}
          testID="music-sort-toggle"
          accessibilityRole="button"
          accessibilityState={{ selected: sortAZ }}
          accessibilityLabel={sortAZ ? 'Sorted A to Z. Switch to newest first' : 'Sorted newest first. Switch to A to Z'}
          hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
          onPress={() => { tapHaptic(); setSortAZ((prev) => !prev); }}
          style={trackStyles.sortKey}
        >
          <Icon
            name={sortAZ ? 'sort-alphabetical-ascending' : 'clock-outline'}
            size={14}
            color={c.textSecondary}
          />
          <Text style={trackStyles.sortKeyText}>{sortAZ ? 'A–Z' : 'Recent'}</Text>
        </TouchableOpacity>
      </View>
    </View>
  ), [c, trackStyles, playlists.length, playlistsArt, sharedArt, openTranscribe, transcribeSubtitle, pondTracks.length,
    voiceRecordings.length, offline.downloaded.size, offline.totalBytes,
    sortAZ, visibleTracks.length, onHeadRowsLayout]);

  /** A playlist's picture, from the covers of the songs on it. */
  const sleeveOf = useCallback((name, rows, size = 44) => (
    <PlaylistSleeve
      name={name}
      covers={playlistCovers(rows, mediaBase)}
      size={size}
      radius={size < 40 ? 8 : 10}
    />
  ), [mediaBase]);

  const renderPlaylistRow = useCallback(({ item }) => {
    // Through the same accessor the page below uses, so a playlist's count and
    // its contents can't disagree — Transcribed is partly derived from the
    // local jobs list rather than wholly from tags.
    const rows = tracksInPlaylist(item);
    const count = rows.length;
    // Keyed lowercase, which is how the server keys its own answer (a board
    // name is matched COLLATE NOCASE everywhere).
    const people = playlistAccess[String(item).toLowerCase()] || [];
    const shared = people.length === 1
      ? people[0].name
      : people.length > 1 ? `${people.length} people` : '';
    return (
      <TouchableOpacity
        {...TAP_ONLY}
        activeOpacity={0.7}
        accessibilityRole="button"
        accessibilityLabel={`${item}, ${count} track${count === 1 ? '' : 's'}`}
        onPress={() => { tapHaptic(); setOpenPlaylist(item); }}
        style={styles.row}
      >
        {sleeveOf(item, rows)}
        <View style={trackStyles.body}>
          <Text style={trackStyles.titleIdle} numberOfLines={1}>{item}</Text>
          <Text style={trackStyles.source} numberOfLines={1}>
            {`${count} track${count === 1 ? '' : 's'}`}
            {/* Who has it, on the row — so "have I already given this to
                Michelle?" is answered without opening anything. */}
            {shared ? ` · shared with ${shared}` : ''}
          </Text>
        </View>
        {/* Mark, 2026-11-18: "allow to share entire playlists with other users
            in the pond". A playlist is a tag and so is a photo board, so this
            is the pond's existing album share with a music label on it. */}
        <TouchableOpacity
          testID={`playlist-options-${item}`}
          accessibilityRole="button"
          accessibilityLabel={`Share ${item} in your pond`}
          hitSlop={{ top: 12, bottom: 12, left: 12, right: 8 }}
          onPress={() => { tapHaptic(); setPlaylistSheet(item); }}
          style={styles.moreBtn}
        >
          <Icon name="account-multiple-plus-outline" size={21} color={c.textTertiary} />
        </TouchableOpacity>
        <Icon name="chevron-right" size={22} color={c.textTertiary} />
      </TouchableOpacity>
    );
  }, [c, trackStyles, tracksInPlaylist, playlistAccess, sleeveOf]);

  /**
   * One playlist of recordings. Its own row rather than reusing the music
   * one, because the count means something different — "4 recordings", not
   * "4 tracks" — and the folder's own glyph is what says you are still
   * inside Voice recordings and not in the music playlists.
   */
  const renderRecordingPlaylistRow = useCallback(({ item }) => {
    const rows = recordingsInPlaylist(item);
    const count = rows.length;
    return (
      <TouchableOpacity
        {...TAP_ONLY}
        activeOpacity={0.7}
        accessibilityRole="button"
        accessibilityLabel={`${item}, ${recordingCountLabel(count)}`}
        onPress={() => { tapHaptic(); setOpenRecordingPlaylist(item); }}
        style={styles.row}
      >
        {sleeveOf(item, rows)}
        <View style={trackStyles.body}>
          <Text style={trackStyles.titleIdle} numberOfLines={1}>{item}</Text>
          <Text style={trackStyles.source} numberOfLines={1}>{recordingCountLabel(count)}</Text>
        </View>
        <Icon name="chevron-right" size={22} color={c.textTertiary} />
      </TouchableOpacity>
    );
  }, [c, trackStyles, recordingsInPlaylist, sleeveOf]);

  /** The Recordings / Playlists switch at the top of the folder. */
  const renderRecordingsTabs = useCallback(() => (
    <View style={styles.tabBar}>
      {[
        { key: 'recordings', label: recordingCountLabel(voiceRecordings.length) },
        {
          key: 'playlists',
          label: `${recordingPlaylists.length} playlist${recordingPlaylists.length === 1 ? '' : 's'}`,
        },
      ].map((t) => {
        const on = recordingsTab === t.key;
        return (
          <TouchableOpacity
            key={t.key}
            {...TAP_ONLY}
            accessibilityRole="tab"
            accessibilityState={{ selected: on }}
            accessibilityLabel={t.key === 'recordings' ? 'Recordings' : 'Playlists'}
            onPress={() => { tapHaptic(); setRecordingsTab(t.key); }}
            style={[styles.tab, {
              borderColor: on ? MUSIC_TINT(c) : c.border || c.textTertiary,
              backgroundColor: on ? `${MUSIC_TINT(c)}1f` : 'transparent',
            }]}
          >
            {/* The COUNT is the label. "Recordings (12)" and a tab that says
                "Recordings" next to a page already titled Voice recordings is
                the same word three times; the number is the part that is
                actually worth reading. */}
            <Text style={[styles.tabLabel, { color: on ? c.accentInk || MUSIC_TINT(c) : c.textSecondary }]}>
              {t.label}
            </Text>
          </TouchableOpacity>
        );
      })}
    </View>
  ), [c, recordingsTab, voiceRecordings.length, recordingPlaylists.length]);

  /**
   * WHERE THE ⋯ CARD IS DRAWN.
   *
   * Mark, 2026-11-18: it must be on top "even when you are within an overlay
   * inset like a playlist overlay". It never was, and the app had grown three
   * workarounds for it: every list on a pushed page CLOSED that page before
   * showing the menu, so the ⋯ inside Playlists, Downloads and Voice
   * recordings threw you back to the library to answer it.
   *
   * The reason is that each full-screen page is a real <Modal> (EdgeSwipePage)
   * and NO z-index reaches across one — a later sibling of the modal still
   * draws underneath it. So the card is not a sibling of the pages any more:
   * it is a child of whichever one is on top, and the sheet's own zIndex (400)
   * takes it over the nested in-tree page layer at 150.
   *
   * One element, placed once. Only one of these pages is ever open at a time
   * (they are all opened from the library), and the ladder makes that an
   * assumption with a defined answer rather than a race.
   */
  const sheetLayer = playlistsOpen ? 'playlists'
    : recordingsOpen ? 'recordings'
      : downloadsOpen ? 'downloads'
        : sharedOpen ? 'shared'
          : 'root';

  /**
   * The per-track options card, as a card that rises from the bottom edge.
   *
   * Built here and rendered in exactly ONE of the places below — see
   * `sheetLayer`. An in-tree overlay rather than a Modal because the vault
   * itself can be inside one (the chat's vault overlay), and on iOS a second
   * sibling Modal over an open one silently never appears.
   */
  /**
   * ── WHERE IT IS MOUNTED, AND WHY THAT MOVES ──────────────────────────
   *
   * Normally in the page, under whichever of its overlays is up (see
   * `sheetLayer`). But when the PLAYER is open it has to appear over THAT,
   * and the player is mounted at the app root so it can paint over the dock
   * — which nothing inside a screen can reach. So in that one state the
   * sheet's output goes up to the app's portal host instead, leaving its
   * state, its pages and its handlers exactly where they are.
   *
   * One home at a time, never both: two mounts would be two sheets with two
   * sets of internal state, and the one you were typing a new playlist name
   * into would be whichever React happened to put second.
   */
  const actionsSheet = (
        <TrackActionsSheet
          visible={!!sheetTrack}
          track={sheetTrack}
          title={sheetTrack ? titleOf(sheetTrack) : ''}
          subtitle={sheetTrack ? (sourceOf(sheetTrack) || 'Audio') : ''}
          cover={sheetTrack ? trackCoverUri(sheetTrack, mediaBase) : null}
          isActive={!!sheetTrack && String(sheetTrack.id) === String(activeTrack?.mediaId)}
          isPlaying={isPlaying}
          // A recording is offered the playlists that exist INSIDE its folder,
          // not the music ones. Tags are global, so either list would "work" —
          // but suggesting your albums while filing a sermon is how a recording
          // ends up tagged into a music playlist it can never be seen in (the
          // library's playlist index is built from music rows only).
          // …and never for a FOREIGN track: the owner's own "Voice recordings"
          // tag would send my shared-track filing into their folder's list.
          playlists={!sheetForeign && sheetTrack && isVoiceRecording(sheetTrack)
            ? recordingPlaylists : playlists}
          sleeveFor={(name) => sleeveOf(name, (!sheetForeign && sheetTrack && isVoiceRecording(sheetTrack)
            ? recordingIndex : playlistIndex).get(name), 32)}
          // The reserved tag is never a playlist. Left in, it would show as one
          // the recording is "already on" — and the sheet draws those as a tick,
          // one tap from a write that silently moves the recording back into the
          // music library. That is what "Move back to music" is for, with a
          // label saying so.
          // A SHARED track's playlists are the ones I put it on, which live in
          // my own settings rather than in its tags — the owner's filing is
          // theirs (services/playlistGuests).
          currentPlaylists={!sheetTrack
            ? []
            : sheetForeign
              ? guestPlaylistsOf(guests, String(sheetTrack.id))
              : tagsOf(sheetTrack).filter((t) => String(t).trim().toLowerCase() !== VOICE_RECORDINGS_TAG.toLowerCase())}
          busy={sheetBusy}
          transcriptState={sheetTranscriptState}
          onPlay={sheetPlay}
          onAddToPlaylist={sheetAddToPlaylist}
          // The playlist the ⋯ was tapped inside, and the write that takes the
          // track out of one. A ticked row in the picker removes rather than
          // being inert, and the first page names this one outright.
          inPlaylist={sheetFrom}
          onRemoveFromPlaylist={sheetRemoveFromPlaylist}
          isRecording={!sheetForeign && !!sheetTrack && isVoiceRecording(sheetTrack)}
          offlineState={sheetTrack ? offline.statusOf(sheetTrack.id).state : 'absent'}
          offlineProgress={sheetTrack ? (offline.statusOf(sheetTrack.id).progress || 0) : 0}
          {...(sheetForeign ? {} : {
            // OWNER-ONLY, and WITHHELD rather than disabled: a row that is not
            // mine to use is better absent than greyed out, and every one of
            // these would fail at the server anyway — rename, delete and the
            // tag writes are all scoped to the owner of the row. What a track
            // somebody shared with me keeps is Play, my own playlists (which
            // live in my settings, not its tags), and giving it back.
            onShare: sheetShare,
            onRename: sheetRename,
            onToggleRecording: sheetToggleRecording,
            onTranscribe: sheetTranscribe,
            onDelete: sheetDelete,
            onToggleOffline: sheetTrack ? () => toggleOffline(sheetTrack) : undefined,
            api,
          })}
          onLeave={sheetForeign && sheetTrack ? () => leaveSharedTrack(sheetTrack) : undefined}
          onClose={closeSheet}
          bottomInset={Math.max(insets.bottom, bottomInset)}
          colors={c}
          baseUrl={getBaseUrl?.()}
          // A grant or a revoke changes the face count on the row behind — and
          // the strip of tracks OTHER people have shared, if that just changed
          // hands too.
          onPondChanged={refreshPondTracks}
        />
  );


  /**
   * ── PUBLISHED TO THE ROOT-LEVEL PANEL ────────────────────────────────
   *
   * Everything the player context cannot work out for itself. Written on
   * every render, but `publishNowPlaying` compares field by field and says
   * nothing when nothing moved — which matters, because this page renders
   * on every scroll frame and every keystroke in its search field.
   */
  const nowCaption = hasFollowAlong
    ? (transcriptError
      || (transcriptLoading ? 'Fetching the transcript…' : (caption || 'Transcript')))
    : null;
  useEffect(() => {
    if (!publishNowPlaying) return undefined;
    /**
     * ── BEING ON SCREEN AND KNOWING THE TRACK ARE TWO THINGS ───────────
     *
     * Mark, 2026-11-27: "the widget does not show up when it is a song
     * shared with me".
     *
     * This used to publish only when `nowTrack` resolved, and `nowTrack`
     * is this page's own `visibleTracks[current]` — MY library. A track
     * somebody shared with me is not in it, so it came out null, nothing
     * was published, and the panel's very EXISTENCE was gated on that.
     * The same held for anything else started by a path this list does not
     * account for, which is why the search results behaved the same way.
     *
     * So what is published while this page is focused is always an object.
     * It says "the music page is on screen" by existing, and the fields
     * are whatever this page happens to know — null where it does not.
     * NowPlayingBar already falls back to the player for every one of
     * them, which is the whole point of the seam.
     *
     * The skip keys default to LIVE rather than dead: with no row in this
     * list there is no end of a queue to be at, and the player's own
     * previous/next are the authority. A dead key is a worse lie than a
     * live one that does nothing.
     */
    publishNowPlaying(vaultFocused ? {
      title: nowTrack ? titleOf(nowTrack) : null,
      subtitle: nowTrack
        ? (interruptedLabel || (preparing ? waitingLabel : (sourceOf(nowTrack) || 'Audio')))
        : null,
      artworkUri: nowTrack ? nowArtwork : null,
      artworkBlurhash: nowTrack && !nowTrack.artworkUrl ? nowTrack.blurhash : null,
      canPrev: nowTrack ? canPrev : true,
      canNext: nowTrack ? canNext : true,
      toggleLabel: nowTrack
        ? (interruptedLabel
          ? 'Resume playback'
          : preparing ? waitingLabel : isPlaying ? 'Pause' : 'Play')
        : null,
      caption: nowCaption,
      bpm: nowBpm,
      tint: MUSIC_TINT(c),
    } : null);
    return undefined;
    // NO DEPENDENCY ARRAY, deliberately: this runs after every render and
    // `publishNowPlaying` decides whether anything actually changed. A dep
    // list here would be a dozen entries that must be kept in step with
    // the object above, and the comparison already does that job properly.
  });

  /**
   * …and the clear is its OWN effect, on unmount only.
   *
   * It was the teardown of the effect above, which has no dependency array
   * — so React ran it between every pair of renders. That published null,
   * which changed the stored value, which bumped the version, which
   * re-rendered, which published the object again. An infinite loop that
   * ran the test runner out of heap rather than failing an assertion.
   */
  useEffect(() => () => publishNowPlaying?.(null), [publishNowPlaying]);

  // The one handler the panel cannot rebuild from the player context.
  useEffect(() => {
    if (!setCaptionHandler) return undefined;
    setCaptionHandler(() => setFollowOpen(true));
    return () => setCaptionHandler(null);
  }, [setCaptionHandler]);

  /**
   * ── THE ⋯ ON THE OPEN PLAYER ─────────────────────────────────────────
   *
   * Mark, 2026-12-04: "for music in mobile in full screen have a three dot
   * button for options for the active track and let the options be overlayed
   * over the fullscreen music widget".
   *
   * The card is mounted at the APP root so it can paint over the dock, and
   * this page is a screen under the navigator — so the key lives out there
   * and the menu behind it lives in here, where the playlists, the sharing,
   * the renaming and the deleting already are. The seam is the one the
   * caption handler already uses: the vault registers a function while it is
   * mounted, and away from this tab there is nothing registered and the card
   * draws no key at all.
   *
   * The SHEET then has to appear over the card, which nothing inside a
   * screen can do — see the AppPortal it is mounted through below.
   */
  const activeId = activeTrack?.mediaId;
  useEffect(() => {
    if (!setOptionsHandler) return undefined;
    if (!activeId) { setOptionsHandler(null); return undefined; }
    setOptionsHandler(() => openSheet(activeId));
    return () => setOptionsHandler(null);
  }, [setOptionsHandler, activeId, openSheet]);
  return (
    <View style={{ flex: 1, backgroundColor: c.background }}>
    {/* The lifting layer. Permanently `lift` taller than the page (the negative
        bottom margin is static), so the rise into search is a pure transform
        with nothing underneath it to re-lay out — same construction as the
        Boards page, on the same shared timings. */}
    <Animated.View style={[{ flex: 1, marginBottom: -lift }, search.liftStyle]}>
      {/* The dock, above the list rather than inside it: in the list's header
          the field would be a child of whichever list is mounted, and swapping
          the library rows for result rows would tear the focused TextInput out
          mid-keystroke. */}
      {/* Floating, so it can leave with the vault header. Absolute and opaque:
          the lists reserve its height as top padding, so at rest nothing has
          moved and the rows simply pass under it as it goes. NOT a translate on
          the wrapper — that would carry dock and list together and move content
          at 2x the scroll. */}
      <Animated.View
        testID="music-chrome-dock"
        pointerEvents="box-none"
        onLayout={(e) => {
          const h = Math.round(e.nativeEvent.layout.height);
          if (h > 0) setDockH((prev) => (Math.abs(prev - h) >= 1 ? h : prev));
        }}
        // The field and its refresh key stop where the rail's lane starts —
        // The field runs to both margins: nothing stands beside it any more,
        // and the rail no longer MASKS its head, it just starts lower down
        // (TimelineScrubber's headStart). So there is nothing up here for a
        // lane to protect.
        style={[styles.dockFloat, { paddingTop: topInset + PICKER_GAP, paddingHorizontal: 16, paddingBottom: 10, backgroundColor: c.background }, chromeShift]}
      >
        <VaultSearchDock
          search={search}
          theme={theme}
          placeholder="Search your music"
          accessibilityLabel="Search your music"
          cancelLabel="Cancel music search"
          clearLabel="Clear music search"
          // No key beside the field — see `fullWidth` on useVaultSearch above.
          // Nothing arrives here from a picker (music comes by sharing a link),
          // and refresh was a developer's button on a list that already
          // reloads itself when you come back to it.
          onChangeText={onQueryChange}
          // Enter hands a query my music could not answer to the web, and puts
          // the keyboard away either way — see onSearchSubmit.
          onSubmitEditing={onSearchSubmit}
          testIDPrefix="music-search"
        />
        {/* The dissolve under the dock. Rows do not stop at the dock's edge,
            they fade out into it — which is what makes the chrome read as
            sitting over the page rather than as a lid clamped on top of it.
            Ramps to the page's own colour: the vault carries no wash, so that
            is plainly theme.colors.background here (NOT pageColor, which is
            the Planner's washed black and would be a shade light on this page).
            #RRGGBBAA — the same colour at zero alpha, so it fades to nothing
            rather than through grey. */}
        <LinearGradient
          pointerEvents="none"
          colors={[c.background, `${c.background}00`]}
          style={styles.dockFade}
        />
      </Animated.View>
      {onClose ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingTop: insets.top + 6, paddingBottom: 8, paddingHorizontal: 10 }}>
          <TouchableOpacity onPress={onClose} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }} style={{ width: 36, height: 36, alignItems: 'center', justifyContent: 'center' }} accessibilityLabel="Back">
            <Icon name="chevron-left" size={28} color={c.textPrimary} />
          </TouchableOpacity>
          <Text style={{ ...SCREEN_TITLE, fontWeight: '700', color: c.textPrimary }}>
            Music
          </Text>
        </View>
      ) : null}

      {error ? (
        <View style={[styles.error, { borderColor: c.border, backgroundColor: c.surfaceElevated }]}>
          <Text style={{ color: c.textSecondary }}>{error}</Text>
          {setupError ? (
            <TouchableOpacity
              accessibilityRole="button"
              onPress={retrySetup}
              style={{ marginTop: 8, alignSelf: 'flex-start' }}
            >
              <Text style={{ color: c.accentInk || MUSIC_TINT(c), fontWeight: '700' }}>
                Retry player
              </Text>
            </TouchableOpacity>
          ) : null}
        </View>
      ) : null}

      {loading && visibleTracks.length === 0 ? (
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
          <ActivityIndicator color={c.textSecondary} />
        </View>
      ) : visibleTracks.length === 0 && !searching ? (
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 32 }}>
          <Icon name="music-off" size={40} color={c.textTertiary} />
          <Text style={{ color: c.textSecondary, marginTop: 12, textAlign: 'center' }}>
            No music yet. Share a track (SoundCloud etc.) to the Download board and it lands here.
          </Text>
        </View>
      ) : (
        <Animated.FlatList {...SCROLL_INDICATOR}
          /**
           * ONE SCROLL BAR, NOT TWO. Mark, 2026-12-17: "consolidate the
           * scroll bar to match its theme."
           *
           * iOS draws its own grey indicator one point off the right edge —
           * directly under the index bar, which is itself a scrollbar with
           * the letters on it. Two bars in the same 22 points, one of them
           * un-themeable. While the index bar is up this list keeps the one
           * you can read; with it down (newest-first) the system bar is the
           * only indicator the hairline rail has, so it stays.
           *
           * `showsVerticalScrollIndicator={false}` is the documented
           * exception in utils/scrollIndicator — spreading SCROLL_INDICATOR
           * above and then turning the bar off is the combination the scan
           * expects, not a contradiction.
           */
          showsVerticalScrollIndicator={!musicScrubEnabled}
          // Named so a test can drive a real scroll at it — the rail's
          // band grows off this list's offsets and nothing else.
          testID="music-library-list"
          ref={listRef}
          // Searching swaps BOTH the data and the row — the library's cards for
          // the vault's result rows. `displayItems` rather than the matches
          // directly: during a cancel it is the frozen copy, so the rows do not
          // change under a page that is still gliding back down.
          // Three cases now, not two: the library browsing, the library
          // searched, and the web searched. The web's rows are not media rows
          // and have no `id`, so the key comes off the video.
          data={searching ? (webScope ? web.results : displayTracks) : visibleTracks}
          keyExtractor={(t) => String(t.id ?? t.videoId)}
          renderItem={searching ? (webScope ? renderWebRow : renderSearchRow) : renderTrack}
          onScroll={chromeScrollMain}
          scrollEventThrottle={16}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          // While searching the scope toggle and the count replace the
          // Playlists row: they are the one thing worth saying about a result
          // set, and a destination row in the middle of matches is something
          // to tap by accident.
          ListHeaderComponent={searching ? searchHeader : headerRows}
          // Which rows are being looked at — the pond resolves those, so the
          // tap that follows plays at once. See warmRows. Both props are
          // mount-stable on purpose: FlatList will not take a new one.
          onViewableItemsChanged={onRowsVisible}
          viewabilityConfig={VISIBLE_ROWS}
          // Nothing to add in the WEB scope: the header's status line already
          // says which of "keep typing", "searching", "nothing found" and
          // "this pond needs an update" is true, and saying it twice over an
          // empty list reads as two different failures.
          // Three empties, not two. The WEB scope still says nothing when a
          // search has FINISHED and found nothing — the header's status line
          // covers that, and saying it twice reads as two failures — but while
          // the first search is in flight it shows placeholder rows, so the
          // list has the same shape before and after the results land.
          // (A refined search keeps the previous rows, so this is only ever
          // the first search of a session.)
          ListEmptyComponent={
            searching && webScope && web.loading ? (
              <MusicWebResultSkeleton theme={theme} />
            ) : searching && !webScope ? (
              <Text style={[styles.resultCount, { color: c.textTertiary }]}>
                Nothing matches “{displayQuery.trim()}”.
              </Text>
            ) : null
          }
          extraData={`${current}:${isPlaying}:${ready}:${playlists.length}:${searching}:${scope}:${offlineSignature}`}
          // The transport bar, the dock, AND the lift — see libraryPadBottom.
          // listTopPad is the FLOATING DOCK's room, and this is the only list
          // under it — the pushed pages (playlists, voice recordings, shared)
          // each carry their own back header and no dock, so reserving it
          // there was a screen of nothing under their titles.
          // NOTHING stands off the rail here any more. It used to need a
          // right inset so a row's ⋯ was not under the index's touch strip;
          // the bar has moved inboard instead (TimelineScrubber's
          // INDEX_RIGHT) and its strip grows inward from there, so the edge
          // is the rows' and each row keeps its own ROW_EDGE_PAD.
          contentContainerStyle={{
            paddingTop: listTopPad,
            paddingBottom: libraryPadBottom,
          }}
          ItemSeparatorComponent={TrackSeparator}
          // See LIST_WINDOW: the library is the only list here long enough for
          // the defaults to matter, and it is the one Mark is scrolling.
          windowSize={seen.current ? LIST_WINDOW : LIST_WINDOW_UNSEEN}
          // The window's other half: iOS walks every mounted row of every list
          // on each commit, and a row that is off screen is now one rectangle
          // test. The Boards page has had this since 2026-12-30.
          removeClippedSubviews
          initialNumToRender={LIST_INITIAL}
          maxToRenderPerBatch={LIST_BATCH}
          // NO `getItemLayout`, and that is a decision rather than an
          // oversight. The rows ARE a fixed 64pt, so it is tempting — it
          // would drop the per-cell measurement entirely. But VirtualizedList
          // reads those offsets against the whole content, and this list's
          // header is a variable number of destination rows (Voice
          // recordings, Playlists, Shared with you, Transcribe, Downloads —
          // each conditional) over a `paddingTop` that tracks the floating
          // dock's measured height. An offset table that disagrees with the
          // real layout does not degrade, it puts the scroll position and the
          // index rail in the wrong place. Measure the header first if this
          // is ever worth revisiting.
        />
      )}
    </Animated.View>

      {/* The transport is no longer a strip of its own. It is the bottom
          band of NowPlayingCard, mounted at the root below: one card that
          drags between the strip and the full panel on one value. */}

      {/* A–Z scrub rail for the track list — the Music page's own, so the rail
          no longer vanishes when you swipe over from Boards.

          ── THE LINE RUNS THE WHOLE LIST; THE LETTERED PANEL DOES NOT ────
          It ran the whole edge for a day (2026-12-25) and Mark sent it
          back the same day: "dont make the scroll edge bar be full height."
          What was wrong with it was a 21pt BLACK SLAB down the page, and
          the fix then was to bound both dresses — which left the thing the
          old note here predicted: a dead strip at the top of the rail with
          tracks beside it that the rail did not reach, growing to the full
          height of the header as it slid away.

          Mark, 2026-12-26: "the track index rail line should start at the
          top of the first track upper edge and on scroll down should be
          visible full height to top edge of screen as a fixed rail along
          tracks but gradient tapper off behind the dock navbar overlay."

          The two dresses answered that differently for a day — the line
          running the whole edge, the panel staying in its clear band —
          and 2026-12-27 ends the split: "match the height extents and
          gradients of the recents rail to the alphabetical rail." One
          band now, the panel's, with the line's own head riding inside
          it. See the props below.

          Mark, later the same day: "let the gradient and index scroll bar
          line be underneath transcript to start from there." The first
          track, then — not the first ROW. Voice recordings, Playlists,
          Shared with you and Transcribe are destinations in the list's
          header, and a track index that starts beside them claims to
          index them. So the line begins at trackTopPx.

          And it BEGINS there rather than being hidden to there. This was
          a cover for a day — a band of page colour over the rail's head —
          and a cover is a thing painted over whatever is behind it, which
          up here is the rows and the search field. See the block by
          HEAD_FADE for what replaced it. */}
      {musicScrubEnabled && (
        <TimelineScrubber
          scrollY={musicScrollY}
          maxScroll={musicMaxScroll}
          data={musicScrubData}
          onJump={handleMusicScrubJump}
          inverted={false}
          /**
           * ── ONE BAND, BOTH ORDERS ────────────────────────────────────
           *
           * Mark, 2026-12-27: "match the height extents and gradients of
           * the recents rail to the alphabetical rail."
           *
           * They were two different rails wearing the same name. The
           * lettered panel sat in a clear band — 8pt under the vault
           * header, stopping above the now-playing bar, hard rounded caps
           * at both ends. The line ran from the SAFE AREA (107pt higher,
           * under the status bar) down past its own travel to the foot of
           * the screen, tapering out behind the dock. Switching the sort
           * changed the length of the scrollbar, which is not something a
           * sort is allowed to do.
           *
           * So the band is one band, and the taper under the dock is one
           * taper — it was the line's alone for a day, which is half of
           * what made the two different lengths.
           *
           * …AND BOTH BEGIN ON THE FIRST TRACK. Mark, 2026-12-27: "let
           * the alphabetical scroll index rail start from underneath
           * transcript similar to the recent rail bar scroll bar", then
           * "stretch out as needed to fill full height on scroll up".
           *
           * So the band is the WHOLE of it, in both orders, and where
           * each dress actually starts drawing inside it is headStart's
           * job — a transform for the line, a stepped layout for the
           * panel, because an alphabet cannot be cut without being laid
           * out again. See TimelineScrubber.
           */
          topInset={topInset + 8}
          bottomInset={(nowBarH || Math.max(insets.bottom, bottomInset)) + 12}
          /**
           * …AND IT IS DRAWN PAST THAT, TO THE FOOT OF THE SCREEN.
           *
           * Mark, 2026-12-27: "on scroll down let the index scroll rail
           * stretch out in the height direction all the way down to the
           * bottom." Started at the first track and stopped above the
           * dock, the rail had become a short bar floating in the middle
           * of the right-hand edge.
           *
           * The same number as the bound above, which is what makes it
           * exact: everything that MARKS a position — the travel, the
           * letters, the grab — still stops where it stopped, and the bar
           * alone carries on under the dock and ramps out there. A line
           * that ends in mid-air reads as a line that was cut; one that
           * fades under the dock reads as a line the dock sits on.
           *
           * Both dresses, unlike the day this first shipped: see the
           * taper's own note in TimelineScrubber for why the lettered
           * slab is allowed one now.
           */
          bottomTail={(nowBarH || Math.max(insets.bottom, bottomInset)) + 12}
          // Where the rail begins INSIDE that band, and the node that
          // walks it up. BOTH dresses now — the scrubber picks the means
          // from which one it is wearing.
          //
          // The FIRST TRACK, not the foot of the dock — the destination
          // rows (Voice recordings … Transcribe) are above the tracks and
          // are not what this rail indexes. See trackTopPx, and headRide
          // for why it rides the list's own scroll rather than the
          // chrome's node.
          //
          // NOT while searching: the whole page is lifted by `lift` then,
          // on the search's own value rather than on the scroll, so an
          // edge riding either would sit on rows that have already gone.
          // `offset` may be null — only the LINE rides it. The panel's head
          // is stepped off the scrollY the rail already has.
          headStart={!searching && dockH > 0 && headRowsH > 0
            ? { y: trackTopPx, offset: headRide }
            : null}
          accent={MUSIC_TINT(c)}
          dark={theme.mode === 'dark'}
          // The black bar in BOTH orders — one scroller, so switching the
          // sort changes what is printed on it and nothing else. The letters
          // still only appear while the list is in the order they claim;
          // that is `yearMarks`, not this. See musicScrubData.
          indexBar
          // …and in the other order the readout is a month, which is a word.
          dateReadout={!sortAZ}
        />
      )}

      {/* Tracks other people gave me, pushed over the library like Playlists.
          Read-only: a track share is 'view', so the row plays and that is all
          — no rename, no playlist filing, no delete. Leave is the recipient's
          half of the same revoke the owner has. */}
      <EdgeSwipePage visible={sharedOpen} onClose={() => setSharedOpen(false)}>
        <View style={{ flex: 1, backgroundColor: c.background, paddingTop: insets.top + 6 }}>
          <View style={styles.pageHeader}>
            <TouchableOpacity
              accessibilityRole="button"
              accessibilityLabel="Back to all songs"
              hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
              onPress={() => { tapHaptic(); setSharedOpen(false); }}
              style={styles.pageBackBtn}
            >
              <Icon name="chevron-left" size={28} color={c.textPrimary} />
            </TouchableOpacity>
            <Text style={[styles.pageTitle, { color: c.textPrimary }]} numberOfLines={1}>
              Shared with you
            </Text>
          </View>

          <Animated.FlatList {...SCROLL_INDICATOR}
            onScroll={chromeScroll}
            scrollEventThrottle={16}
            data={pondTracks}
            keyExtractor={(t) => String(t.shareId)}
            contentContainerStyle={{ paddingBottom: listPadBottom }}
            ItemSeparatorComponent={TrackSeparator}
            extraData={`${current}:${isPlaying}:${ready}:${offlineSignature}`}
            ListEmptyComponent={(
              <View style={styles.pageEmpty}>
                <Icon name="account-music-outline" size={40} color={c.textTertiary} />
                <Text style={{ color: c.textSecondary, marginTop: 12, textAlign: 'center' }}>
                  Nothing yet. A track someone in your pond shares with you lands here.
                </Text>
              </View>
            )}
            renderItem={({ item }) => {
              const active = String(item.id) === String(activeTrack?.mediaId);
              return (
                <TouchableOpacity
                  {...TAP_ONLY}
                  testID={`shared-track-${item.shareId}`}
                  activeOpacity={0.7}
                  disabled={!ready}
                  // The whole list is the queue, so skip moves through the
                  // other shared tracks rather than jumping back into mine.
                  onPress={() => playTrack(item, pondTracks)}
                  style={styles.row}
                >
                  <View style={[styles.art, trackStyles.artTint]}>
                    <TrackSleeve
                      cover={trackCoverUri(item, mediaBase)}
                      active={active}
                      isPlaying={isPlaying}
                      size={20}
                      activeInk={c.accentInk || MUSIC_TINT(c)}
                      idleInk={c.textSecondary}
                      testID={`shared-cover-${item.id}`}
                    />
                  </View>
                  <View style={trackStyles.body}>
                    <Text style={active ? trackStyles.titleActive : trackStyles.titleIdle} numberOfLines={1}>
                      {titleOf(item)}
                    </Text>
                    <Text style={trackStyles.source} numberOfLines={1}>
                      {`From ${item.ownerName}`}
                    </Text>
                  </View>
                  {item.duration ? <Text style={trackStyles.duration}>{fmtTime(item.duration)}</Text> : null}
                  {/* A ⋯, where there used to be a leave-only key.
                      Mark, 2026-11-18: a track somebody gave me can go on my
                      own playlists now, so there is more than one thing to do
                      with it — and Leave is still in the card, which is where
                      everything else about a track already lives. */}
                  <TouchableOpacity
                    testID={`shared-track-options-${item.shareId}`}
                    accessibilityRole="button"
                    accessibilityLabel={`Options for ${titleOf(item)}`}
                    hitSlop={{ top: 12, bottom: 12, left: 12, right: 8 }}
                    onPress={() => openSheet(item.id)}
                    style={styles.moreBtn}
                  >
                    <Icon name="dots-horizontal" size={22} color={c.textTertiary} />
                  </TouchableOpacity>
                </TouchableOpacity>
              );
            }}
          />
        </View>
      {/* The ⋯ card, drawn INSIDE this page because the page is a Modal. */}
      {!nowPlayingOpen && sheetLayer === 'shared' && actionsSheet}
      </EdgeSwipePage>

      {/* ── Voice recordings, pushed over the library ───────────────────────
          The folder's own page, and the ONLY way to these tracks: they are not
          in the library list and not in the queue it plays. A tap here plays
          them as their own queue (`playRows` via renderTrack's `queue`), so
          Next walks the recordings and never wanders into the music.

          Each row keeps its ⋯ menu, which is where "Move back to music" is —
          a folder you cannot take something out of is a trap. */}
      {/* Everything kept on the phone. A page rather than a filter on the
          library, matching Voice recordings and Playlists — and it is the one
          list that still reads correctly with no pond at all. */}
      <EdgeSwipePage visible={downloadsOpen} onClose={() => setDownloadsOpen(false)}>
        <View style={{ flex: 1, backgroundColor: c.background, paddingTop: insets.top + 6 }}>
          <View style={styles.pageHeader}>
            <TouchableOpacity
              accessibilityRole="button"
              accessibilityLabel="Back to all songs"
              hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
              onPress={() => { tapHaptic(); setDownloadsOpen(false); }}
              style={styles.pageBackBtn}
            >
              <Icon name="chevron-left" size={28} color={c.textPrimary} />
            </TouchableOpacity>
            <Text style={[styles.pageTitle, { color: c.textPrimary }]} numberOfLines={1}>
              On this device
            </Text>
            {downloadedTracks.length ? (
              <TouchableOpacity
                accessibilityRole="button"
                accessibilityLabel="Remove every download"
                hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                onPress={() => {
                  tapHaptic();
                  // Confirmed, because it is the only control here that can
                  // undo an hour of downloading in one tap. The wording says
                  // the tracks themselves are safe — this is the one place
                  // someone could reasonably fear it means "delete my music".
                  Alert.alert(
                    'Remove downloads?',
                    `${downloadedTracks.length} track${downloadedTracks.length === 1 ? '' : 's'} (${formatBytes(offline.totalBytes)}) will be removed from this phone. They stay in the pond.`,
                    [
                      { text: 'Keep them', style: 'cancel' },
                      { text: 'Remove', style: 'destructive', onPress: () => { offline.clear(); setDownloadsOpen(false); } },
                    ]
                  );
                }}
                style={styles.pageBackBtn}
              >
                <Icon name="delete-outline" size={22} color={c.textTertiary} />
              </TouchableOpacity>
            ) : null}
          </View>
          <Animated.FlatList {...SCROLL_INDICATOR}
            onScroll={chromeScroll}
            scrollEventThrottle={16}
            testID="music-downloads-list"
            data={downloadedTracks}
            keyExtractor={(t) => String(t.id)}
            renderItem={({ item }) => renderTrack({
              item,
              queue: downloadedTracks,
              onOptions: (id) => openSheet(id),
            })}
            extraData={`${current}:${isPlaying}:${ready}:${downloadedTracks.length}:${offlineSignature}`}
            contentContainerStyle={{ paddingBottom: listPadBottom }}
            ItemSeparatorComponent={TrackSeparator}
            ListEmptyComponent={(
              <View style={styles.pageEmpty}>
                <Icon name="cloud-off-outline" size={40} color={c.textTertiary} />
                <Text style={{ color: c.textSecondary, marginTop: 12, textAlign: 'center' }}>
                  Nothing is kept here yet. Open a track's ⋯ menu and choose
                  “Keep on this device” — it will play with no pond to reach.
                </Text>
              </View>
            )}
          />
        </View>
      {/* The ⋯ card, drawn INSIDE this page because the page is a Modal. */}
      {!nowPlayingOpen && sheetLayer === 'downloads' && actionsSheet}
      </EdgeSwipePage>

      {/* Voice recordings. Two views of ONE folder, switched by the tabs
          under the title: the flat list of everything filed here, and the
          same recordings grouped by their other tags. A playlist opens as a
          level-2 overlay, exactly as a music playlist does. */}
      <EdgeSwipePage
        visible={recordingsOpen}
        onClose={() => setRecordingsOpen(false)}
        // While a playlist is open on top, the parent's back-swipe must not
        // fire underneath it — one drag would otherwise close both levels.
        swipeEnabled={!openRecordingPlaylist}
      >
        <View style={{ flex: 1, backgroundColor: c.background, paddingTop: insets.top + 6 }}>
          <View style={styles.pageHeader}>
            <TouchableOpacity
              accessibilityRole="button"
              accessibilityLabel="Back to all songs"
              hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
              onPress={() => { tapHaptic(); setRecordingsOpen(false); }}
              style={styles.pageBackBtn}
            >
              <Icon name="chevron-left" size={28} color={c.textPrimary} />
            </TouchableOpacity>
            <Text style={[styles.pageTitle, { color: c.textPrimary }]} numberOfLines={1}>
              {VOICE_RECORDINGS_LABEL}
            </Text>
          </View>

          {/* Only once something is filed. An empty folder has one thing to
              say — how to put something in it — and a pair of tabs reading
              "0 recordings / 0 playlists" above that is noise. */}
          {voiceRecordings.length > 0 ? renderRecordingsTabs() : null}

          {recordingsTab === 'playlists' ? (
            <Animated.FlatList {...SCROLL_INDICATOR}
              onScroll={chromeScroll}
              scrollEventThrottle={16}
              testID="voice-recording-playlists-list"
              data={recordingPlaylists}
              keyExtractor={(name) => name}
              renderItem={renderRecordingPlaylistRow}
              extraData={`${recordingPlaylists.length}:${voiceRecordings.length}`}
              contentContainerStyle={{ paddingBottom: listPadBottom }}
              ItemSeparatorComponent={TrackSeparator}
              ListEmptyComponent={(
                <View style={styles.pageEmpty}>
                  <Icon name="playlist-music-outline" size={40} color={c.textTertiary} />
                  <Text style={{ color: c.textSecondary, marginTop: 12, textAlign: 'center' }}>
                    No playlists in here yet. Open a recording's ⋯ menu and use
                    “Add to playlist” — the name you give it becomes a group in
                    this folder, kept apart from your music playlists.
                  </Text>
                </View>
              )}
            />
          ) : (
            <Animated.FlatList {...SCROLL_INDICATOR}
              onScroll={chromeScroll}
              scrollEventThrottle={16}
              testID="voice-recordings-list"
              data={voiceRecordings}
              keyExtractor={(t) => String(t.id)}
              renderItem={({ item }) => renderTrack({
                item,
                queue: voiceRecordings,
                onOptions: (id) => openSheet(id),
              })}
              extraData={`${current}:${isPlaying}:${ready}:${voiceRecordings.length}:${offlineSignature}`}
              contentContainerStyle={{ paddingBottom: listPadBottom }}
              ItemSeparatorComponent={TrackSeparator}
              ListEmptyComponent={(
                <View style={styles.pageEmpty}>
                  <Icon name="microphone-outline" size={40} color={c.textTertiary} />
                  <Text style={{ color: c.textSecondary, marginTop: 12, textAlign: 'center' }}>
                    Nothing filed here yet. Open a track's ⋯ menu in your music and
                    move it to {VOICE_RECORDINGS_LABEL} — it leaves the library and
                    stops playing with everything else.
                  </Text>
                </View>
              )}
            />
          )}

          {/* Level 2: one playlist's recordings. An overlay page so the back
              swipe returns to the playlist list rather than all the way out,
              same as the music playlists page. */}
          <EdgeSwipePage overlay visible={!!openRecordingPlaylist} onClose={() => setOpenRecordingPlaylist(null)}>
            <View style={{ flex: 1, backgroundColor: c.background, paddingTop: insets.top + 6 }}>
              <View style={styles.pageHeader}>
                <TouchableOpacity
                  accessibilityRole="button"
                  accessibilityLabel="Back to recording playlists"
                  hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                  onPress={() => { tapHaptic(); setOpenRecordingPlaylist(null); }}
                  style={styles.pageBackBtn}
                >
                  <Icon name="chevron-left" size={28} color={c.textPrimary} />
                </TouchableOpacity>
                <Text style={[styles.pageTitle, { color: c.textPrimary }]} numberOfLines={1}>
                  {openRecordingPlaylist || ''}
                </Text>
              </View>
              <Animated.FlatList {...SCROLL_INDICATOR}
                onScroll={chromeScroll}
                scrollEventThrottle={16}
                testID="voice-recording-playlist-tracks"
                data={openRecordingPlaylistRows}
                keyExtractor={(t) => String(t.id)}
                // The queue is THIS playlist, so skip walks the group you
                // opened rather than every recording you have.
                renderItem={({ item }) => renderTrack({
                  item,
                  queue: openRecordingPlaylistRows,
                  onOptions: (id) => openSheet(id, openRecordingPlaylist),
                })}
                extraData={`${current}:${isPlaying}:${ready}:${openRecordingPlaylistRows.length}:${offlineSignature}`}
                contentContainerStyle={{ paddingBottom: listPadBottom }}
                ItemSeparatorComponent={TrackSeparator}
              />
            </View>
          </EdgeSwipePage>
        </View>
      {/* The ⋯ card, drawn INSIDE this page because the page is a Modal. */}
      {!nowPlayingOpen && sheetLayer === 'recordings' && actionsSheet}
      </EdgeSwipePage>

      {/* Playlists, pushed over the library. Level 1 lists the playlists; level
          2 lists one playlist's tracks. A left-edge swipe backs out — from a
          playlist to the playlist list, and from there to all songs — matching
          every other pushed page in the app. */}
      <EdgeSwipePage
        visible={playlistsOpen}
        onClose={closePlaylists}
        // While a playlist is open on top, the parent's back-swipe must not fire
        // underneath it — otherwise one drag would close BOTH levels at once.
        // A SHARED playlist is the same second level and was missed here: a
        // back-swipe out of one closed the Playlists page with it.
        swipeEnabled={!openPlaylist && !openSharedPlaylist}
      >
        <View style={{ flex: 1, backgroundColor: c.background, paddingTop: insets.top + 6 }}>
          <View style={styles.pageHeader}>
            <TouchableOpacity
              accessibilityRole="button"
              accessibilityLabel="Back to all songs"
              hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
              onPress={() => { tapHaptic(); closePlaylists(); }}
              style={styles.pageBackBtn}
            >
              <Icon name="chevron-left" size={28} color={c.textPrimary} />
            </TouchableOpacity>
            <Text style={[styles.pageTitle, { color: c.textPrimary }]} numberOfLines={1}>Playlists</Text>
          </View>

          {/* Narrow the list. Pinned under the title rather than floating over
              it: this page has no chrome to hide and nothing scrolls behind
              the field, so a dock would be motion for its own sake. */}
          <View style={styles.playlistFilter}>
            <VaultFilterField
              value={playlistQuery}
              onChangeText={setPlaylistQuery}
              placeholder="Search your playlists"
              accessibilityLabel="Search your playlists"
              clearLabel="Clear the playlist search"
              theme={theme}
              testIDPrefix="playlist-filter"
            />
          </View>

          <Animated.FlatList {...SCROLL_INDICATOR}
            onScroll={chromeScroll}
            scrollEventThrottle={16}
            data={shownPlaylists}
            keyExtractor={(name) => name}
            renderItem={renderPlaylistRow}
            contentContainerStyle={{ paddingBottom: listPadBottom }}
            ItemSeparatorComponent={TrackSeparator}
            /* PLAYLISTS SOMEBODY ELSE GAVE ME, above my own. The receiving
               end of the share — without this the feature would be write-only
               and the pond would be granting access to a screen that does not
               exist. Above rather than below because it is the part you did
               not already know about. */
            ListHeaderComponent={shownSharedPlaylists.length ? (
              <View testID="music-shared-playlists">
                <Text style={[styles.sectionLabel, { color: c.textTertiary }]}>Shared with you</Text>
                {shownSharedPlaylists.map((album) => (
                  <TouchableOpacity
                    key={album.shareId}
                    {...TAP_ONLY}
                    activeOpacity={0.7}
                    accessibilityRole="button"
                    accessibilityLabel={`${album.album}, from ${album.ownerName}`}
                    testID={`shared-playlist-${album.shareId}`}
                    onPress={() => { tapHaptic(); openShared(album); }}
                    style={styles.row}
                  >
                    {sleeveOf(album.album, album.tracks)}
                    <View style={trackStyles.body}>
                      <Text style={trackStyles.titleIdle} numberOfLines={1}>{album.album}</Text>
                      <Text style={trackStyles.source} numberOfLines={1}>
                        {`${album.tracks.length} track${album.tracks.length === 1 ? '' : 's'} · from ${album.ownerName}`}
                      </Text>
                    </View>
                    <Icon name="chevron-right" size={22} color={c.textTertiary} />
                  </TouchableOpacity>
                ))}
                <Text style={[styles.sectionLabel, { color: c.textTertiary }]}>Yours</Text>
              </View>
            ) : null}
            ListEmptyComponent={(() => {
              // A FILTER that found nothing is not an empty library, and
              // telling somebody to go and make a playlist when they have
              // fifteen is the kind of empty state that reads as a bug.
              if (playlistQuery.trim()) {
                // …and if the shared section above still has matches, there is
                // nothing empty on this page at all.
                if (shownSharedPlaylists.length) return null;
                return (
                  <View style={styles.pageEmpty}>
                    <Icon name="magnify" size={40} color={c.textTertiary} />
                    <Text style={{ color: c.textSecondary, marginTop: 12, textAlign: 'center' }}>
                      {`No playlist matches “${playlistQuery.trim()}”.`}
                    </Text>
                  </View>
                );
              }
              return (
                <View style={styles.pageEmpty}>
                  <Icon name="playlist-music-outline" size={40} color={c.textTertiary} />
                  <Text style={{ color: c.textSecondary, marginTop: 12, textAlign: 'center' }}>
                    No playlists yet. Open a track's ⋯ menu and add it to one.
                  </Text>
                </View>
              );
            })()}
          />

          {/* One playlist's tracks — its OWN pushed page, nested INSIDE this one
              rather than being a second state of it. That's what makes the
              back-swipe work at this level too: a committed swipe animates the
              page off and calls onClose, so a level that shares its parent's
              page would animate out and then have nothing left to show.
              `overlay` is required for the nesting — iOS won't present a second
              sibling Modal over an open one. */}
          <EdgeSwipePage overlay visible={!!openPlaylist} onClose={() => setOpenPlaylist(null)}>
            <View style={{ flex: 1, backgroundColor: c.background, paddingTop: insets.top + 6 }}>
              <View style={styles.pageHeader}>
                <TouchableOpacity
                  accessibilityRole="button"
                  accessibilityLabel="Back to playlists"
                  hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                  onPress={() => { tapHaptic(); setOpenPlaylist(null); }}
                  style={styles.pageBackBtn}
                >
                  <Icon name="chevron-left" size={28} color={c.textPrimary} />
                </TouchableOpacity>
                {!!openPlaylist && <View style={styles.pageSleeve}>{sleeveOf(openPlaylist, openPlaylistTracks, 36)}</View>}
                <Text style={[styles.pageTitle, { color: c.textPrimary }]} numberOfLines={1}>
                  {openPlaylist || ''}
                </Text>
              </View>
              <Animated.FlatList {...SCROLL_INDICATOR}
            onScroll={chromeScroll}
            scrollEventThrottle={16}
                data={openPlaylistTracks}
                keyExtractor={(t) => String(t.id)}
                // THE PLAYLIST IS THE QUEUE. Handed `renderTrack` bare, FlatList
                // calls it with {item, index} and no `queue` — so playTrack fell
                // through to playMedia, which builds the queue from the whole
                // library. Tapping track 3 of a CD then played the library from
                // track 3 onward and wandered out of the playlist at its end.
                // Voice recordings always passed its own rows for this reason;
                // this list is the one that did not.
                renderItem={({ item }) => renderTrack({
                  item,
                  queue: openPlaylistTracks,
                  // Which playlist the ⋯ came from, so its first page can
                  // offer to take the track out of THIS one by name.
                  onOptions: (id) => openSheet(id, openPlaylist),
                })}
                extraData={`${activeTrack?.mediaId}:${isPlaying}:${ready}:${offlineSignature}`}
                contentContainerStyle={{ paddingBottom: listPadBottom }}
                ItemSeparatorComponent={TrackSeparator}
              />
            </View>
          </EdgeSwipePage>
        </View>
          {/* ONE SHARED PLAYLIST, opened. Nested inside this page exactly as a
              playlist of mine is, and read-only for the same reason the photo
              vault's shared boards are: an album share carries 'view' and the
              pond stores nothing else. The one thing you may do is hand it
              back. */}
          <EdgeSwipePage overlay visible={!!openSharedPlaylist} onClose={() => setOpenSharedPlaylist(null)}>
            <View style={{ flex: 1, backgroundColor: c.background, paddingTop: insets.top + 6 }}>
              <View style={styles.pageHeader}>
                <TouchableOpacity
                  accessibilityRole="button"
                  accessibilityLabel="Back to playlists"
                  hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                  onPress={() => { tapHaptic(); setOpenSharedPlaylist(null); }}
                  style={styles.pageBackBtn}
                >
                  <Icon name="chevron-left" size={28} color={c.textPrimary} />
                </TouchableOpacity>
                {!!openSharedPlaylist && (
                  <View style={styles.pageSleeve}>{sleeveOf(openSharedPlaylist.album, openSharedPlaylist.tracks, 36)}</View>
                )}
                <Text style={[styles.pageTitle, { color: c.textPrimary }]} numberOfLines={1}>
                  {openSharedPlaylist?.album || ''}
                </Text>
                <TouchableOpacity
                  testID="shared-playlist-leave"
                  accessibilityRole="button"
                  accessibilityLabel={`Leave ${openSharedPlaylist?.album || 'this playlist'}`}
                  hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                  disabled={sharedPlaylistBusy}
                  onPress={() => openSharedPlaylist && leaveSharedPlaylist(openSharedPlaylist)}
                  style={styles.pageBackBtn}
                >
                  <Icon name="exit-to-app" size={22} color={c.textTertiary} />
                </TouchableOpacity>
              </View>
              <Animated.FlatList {...SCROLL_INDICATOR}
                onScroll={chromeScroll}
                scrollEventThrottle={16}
                data={sharedPlaylistTracks}
                keyExtractor={(t) => String(t.id)}
                // THIS playlist is the queue, so Next walks the tracks you
                // were given rather than wandering into my library — which the
                // player does not even hold these in.
                renderItem={({ item }) => renderTrack({
                  item,
                  queue: sharedPlaylistTracks,
                  onOptions: (id) => openSheet(id, openSharedPlaylist?.album || null),
                })}
                extraData={`${activeTrack?.mediaId}:${isPlaying}:${ready}`}
                contentContainerStyle={{ paddingBottom: listPadBottom }}
                ItemSeparatorComponent={TrackSeparator}
                ListHeaderComponent={(
                  <Text style={[styles.sectionLabel, { color: c.textTertiary }]}>
                    {`From ${openSharedPlaylist?.ownerName || 'the pond'}`}
                  </Text>
                )}
              />
            </View>
          </EdgeSwipePage>

          {/* Who has one of MY playlists, and giving it to somebody. In here
              because this page is a Modal and the sheet has to be its child
              to paint over it (the same rule the ⋯ card follows). */}
          <PlaylistActionsSheet
            visible={!!playlistSheet}
            name={playlistSheet}
            trackCount={playlistSheet ? tracksInPlaylist(playlistSheet).length : 0}
            sleeve={playlistSheet ? sleeveOf(playlistSheet, tracksInPlaylist(playlistSheet)) : null}
            guestCount={playlistSheet ? guestIdsFor(guests, playlistSheet).length : 0}
            api={api}
            baseUrl={getBaseUrl?.()}
            colors={c}
            bottomInset={Math.max(insets.bottom, bottomInset)}
            onClose={() => setPlaylistSheet(null)}
            onChanged={refreshPlaylistAccess}
          />
      {/* The ⋯ card, drawn INSIDE this page because the page is a Modal. */}
      {!nowPlayingOpen && sheetLayer === 'playlists' && actionsSheet}
      </EdgeSwipePage>

      {/* ── Transcribe, pushed over the library ─────────────────────────────
          The Settings card, verbatim, in the tab where the audio is: source
          picker, the pond's own WhisperX options (model, speakers, language),
          and the list of jobs. Opened from the library's Transcribe row, or
          from a track's ⋯ with that track already on its way. */}
      <EdgeSwipePage visible={transcribeOpen} onClose={closeTranscribe}>
        <View style={{ flex: 1, backgroundColor: c.background, paddingTop: insets.top + 6 }}>
          <View style={styles.pageHeader}>
            <TouchableOpacity
              accessibilityRole="button"
              accessibilityLabel="Back to all songs"
              hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
              onPress={() => { tapHaptic(); closeTranscribe(); }}
              style={styles.pageBackBtn}
            >
              <Icon name="chevron-left" size={28} color={c.textPrimary} />
            </TouchableOpacity>
            <Text style={[styles.pageTitle, { color: c.textPrimary }]} numberOfLines={1}>
              Transcribe
            </Text>
          </View>
          <ScrollView {...SCROLL_INDICATOR}
            contentContainerStyle={{ padding: 16, paddingBottom: listPadBottom + 8 }}
            keyboardShouldPersistTaps="handled"
          >
            <TranscriptionPanel
              active={transcribeOpen}
              autoSend={autoSendTrack}
              onAutoSendHandled={() => setAutoSendTrack(null)}
            />
          </ScrollView>
        </View>
      </EdgeSwipePage>

      {/* ── Follow along ────────────────────────────────────────────────────
          The playing track's transcript, with the line being spoken outlined
          as it is said. Tapping a line seeks there. */}
      <EdgeSwipePage visible={followOpen} onClose={() => setFollowOpen(false)}>
        <View style={{ flex: 1, backgroundColor: c.background, paddingTop: insets.top + 6 }}>
          <View style={styles.pageHeader}>
            <TouchableOpacity
              accessibilityRole="button"
              accessibilityLabel="Back to all songs"
              hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
              onPress={() => { tapHaptic(); setFollowOpen(false); }}
              style={styles.pageBackBtn}
            >
              <Icon name="chevron-left" size={28} color={c.textPrimary} />
            </TouchableOpacity>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={[styles.pageTitle, { color: c.textPrimary }]} numberOfLines={1}>
                {nowTrack ? titleOf(nowTrack) : 'Transcript'}
              </Text>
            </View>
            <TouchableOpacity
              accessibilityRole="button"
              accessibilityLabel={isPlaying ? 'Pause' : 'Play'}
              onPress={togglePlayback}
              disabled={!ready}
              hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
              style={styles.pageBackBtn}
            >
              <Icon name={isPlaying ? 'pause-circle' : 'play-circle'} size={32} color={glyphInk.onPage} />
            </TouchableOpacity>
          </View>
          <FollowAlongLive
            turns={transcript}
            onSeek={seekTo}
            loading={transcriptLoading}
            error={transcriptError}
            theme={theme}
            contentInsetBottom={Math.max(insets.bottom, bottomInset)}
            testID="follow-along"
          />
        </View>
      </EdgeSwipePage>

      {!nowPlayingOpen && sheetLayer === 'root' && actionsSheet}

      {/* …and over the OPEN PLAYER, which is out at the app root. Renders
          nothing here: the element goes up to <AppPortalHost /> in App.js,
          which is the last thing in the whole tree. */}
      {nowPlayingOpen ? <AppPortal id="music-track-options">{actionsSheet}</AppPortal> : null}

      {/* THE CARD IS NOT DRAWN HERE ANY MORE.

          Mark, 2026-11-27: the now-playing panel should be on top of the
          navbar on every tab, not only this one. Nothing inside a screen
          can paint over the dock — it is a sibling of the screen in the
          navigator — so the panel moved to the app's root
          (components/NowPlayingBar) along with the ball.

          What this page does instead is ENRICH it: the four things the
          player context cannot know — which row of the FILTERED list this
          is, the artwork resolved against the media base, the follow-along
          caption and the tempo — published while this tab is on screen.
          See the effect by `publishNowPlaying` above. */}

      {/* ── THE SECOND CHAT HEAD ─────────────────────────────────────────
          Mark, 2026-11-26: "make another bubble also if there is a focus
          session ongoing".

          `pomodoroView` is the app-level socket's own copy of the timer,
          skew-corrected and already stripped of a dismissed ended-card
          (context/DownloadsContext, utils/pomodoroState) — so this needs
          no API read of its own and cannot disagree with the Focus page
          or the Live Activity about when the block ends.

          stackIndex 1 parks it ABOVE the music bubble rather than on top
          of it. The two do not collide with each other, only with the
          navbar and the walls; two bodies is a different simulation and
          this one is an experiment. */}
      <FocusBubble bottomInset={Math.max(insets.bottom, bottomInset)} topInset={insets.top} />
      {transcript ? <LiveCaption transcript={transcript} onChange={setCaption} /> : null}
    </View>
  );
}

/**
 * Which line of the transcript is being spoken — and nothing on screen.
 *
 * Mounted only while there is a transcript to follow. It reads the playhead
 * (twice a second) so the page above does not have to, and reports upward
 * only when the answer is a different line; React drops a `setState` with
 * the same string, so most readings end here.
 */
function LiveCaption({ transcript, onChange }) {
  const { position } = useMusicProgress();
  const line = useMemo(
    () => (transcript ? captionAt(transcript, position) : ''),
    [transcript, position],
  );
  useEffect(() => { onChange(line); }, [line, onChange]);
  return null;
}

/** The follow-along page's transcript, fed the playhead from here rather than
 *  through the page that hosts it — for the same reason as LiveCaption. */
function FollowAlongLive(props) {
  const { position } = useMusicProgress();
  return <FollowAlongTranscript {...props} position={position} />;
}

/**
 * The focus block, as a chat head.
 *
 * Its own component so the countdown's once-a-second tick re-renders a
 * 62pt circle rather than the whole vault — the library list underneath is
 * hundreds of rows, and a timer that re-rendered it every second would be
 * the most expensive clock in the app.
 */
function FocusBubble({ topInset, bottomInset }) {
  const { pomodoroView } = useDownloads();
  const navigation = useNavigation();
  const win = useWindowDimensions();
  const theme = useTheme();
  const live = pomodoroView?.status === 'active' ? pomodoroView : null;

  // Re-rendered on a tick only while there is something to count.
  const [, bump] = useState(0);
  useEffect(() => {
    if (!live) return undefined;
    const id = setInterval(() => bump((n) => n + 1), 1000);
    return () => clearInterval(id);
  }, [live]);

  const { bounds, dock } = useMemo(() => boundsFor({
    width: win.width,
    height: win.height,
    topInset,
    // `bottomInset` reaching this component is already dockOccupied — see
    // the call site, which passes `Math.max(insets.bottom, bottomInset)`
    // where the outer one is `tabBarH`.
    dockRoom: bottomInset,
    size: BUBBLE_SIZE,
    margin: BUBBLE_MARGIN,
  }), [win.width, win.height, topInset, bottomInset]);

  const open = useCallback(() => { navigation.navigate('Tasks'); }, [navigation]);

  if (!live) return null;

  const left = Math.max(0, live.endsAt - Date.now());
  const mins = Math.floor(left / 60000);
  const secs = Math.floor((left % 60000) / 1000);
  // Minutes while there are minutes, then seconds — the same shape a
  // kitchen timer uses, and the only one that fits legibly in a circle.
  const face = mins > 0 ? `${mins}` : `${secs}`;
  const unit = mins > 0 ? 'min' : 'sec';
  const isBreak = live.mode === 'break';
  // The bubble carries its OWN ground, so the ink is measured against that
  // rather than against the page token: a pale or fluorescent accent is
  // perfectly readable on this near-black circle and `accentInk` would
  // darken it for a cream background that is nowhere near it. See
  // utils/accentColor — a caller that knows the composited surface is
  // allowed to measure, and this one knows it exactly.
  const ground = isBreak ? FOCUS_BUBBLE_BREAK : FOCUS_BUBBLE_FOCUS;
  const ink = readableOn(theme?.colors?.accent || '#FACC15', ground);

  return (
    <FloatingBubble
      visible
      size={BUBBLE_SIZE}
      bounds={bounds}
      obstacle={dock}
      stackIndex={1}
      onPress={open}
      style={{
        backgroundColor: ground,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: 'rgba(255,255,255,0.16)',
      }}
      testID="focus-bubble"
    >
      <Text style={[styles.focusBubbleFace, { color: ink }]}>
        {face}
      </Text>
      <Text style={styles.focusBubbleUnit}>{unit}</Text>
    </FloatingBubble>
  );
}

const styles = StyleSheet.create({
  // The floating search dock. zIndex so it paints over the lists it is
  // stacked with rather than relying on tree order.
  dockFloat: { position: 'absolute', left: 0, right: 0, top: 0, zIndex: 5 },
  // The focus chat head's face: the number big enough to read at a glance
  // from across a desk, the unit small enough to be a footnote to it.
  focusBubbleFace: { fontSize: 22, fontWeight: '800', letterSpacing: -0.5, lineHeight: 25 },
  focusBubbleUnit: { fontSize: 9.5, fontWeight: '700', letterSpacing: 0.4, color: 'rgba(255,255,255,0.55)' },
  // Hangs BELOW the dock (negative bottom) so it dissolves the page under it
  // without eating into the dock's own room.
  dockFade: { position: 'absolute', left: 0, right: 0, bottom: -14, height: 14 },
  row: { flexDirection: 'row', alignItems: 'center', gap: ROW_GAP, paddingLeft: ROW_PAD_H, paddingRight: ROW_EDGE_PAD, paddingVertical: 10 },
  // Hairline grey rule on the row's own gutters, so it starts where the
  // titles do and ends where the ⋯ does rather than hanging off either.
  trackSep: { height: StyleSheet.hairlineWidth, marginLeft: ROW_PAD_H, marginRight: ROW_EDGE_PAD, backgroundColor: 'rgba(142,142,147,0.4)' },
  // "6 tracks" / "Nothing matches …", above the result rows.
  resultCount: { fontSize: 12, fontWeight: '700', paddingHorizontal: 18, paddingTop: 2, paddingBottom: 10 },
  // The search header: the scope toggle, then the status line. 16 to line the
  // toggle's box up with the rows beneath it and the dock's field above.
  searchHeader: { paddingTop: 2 },
  scopeToggle: { paddingHorizontal: 16, paddingBottom: 8 },
  // `marginLeft` widens the gap on the DURATION's side only, so the time
  // clears the bar's lane while the ⋯ stays out at the edge. See DUR_LANE.
  moreBtn: { paddingLeft: 2, paddingVertical: 2, marginLeft: DUR_LANE },
  // 14 + the shared result row's own 2 = 16, the inset every other row and
  // hairline on this screen uses. See the note in renderSearchRow for why
  // this lives here rather than on the row or the list.
  searchRowInset: { paddingHorizontal: 14 },
  pageHeader: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 10, paddingBottom: 10 },
  pageBackBtn: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
  pageTitle: { flex: 1, fontSize: 22, fontWeight: '600' },
  pageSleeve: { marginRight: 6 },
  // The filter's gutter: the list's own horizontal rhythm, with air under it
  // so the first row is not crowded against the field.
  playlistFilter: { paddingHorizontal: 16, paddingBottom: 10 },
  pageEmpty: { alignItems: 'center', justifyContent: 'center', padding: 32, paddingTop: 80 },
  // The two groups on the Playlists page: the ones somebody gave me, and mine.
  // Aligned with a row's text, not with its glyph, so it reads as a heading
  // over the column rather than as another row.
  sectionLabel: {
    fontSize: 11.5, fontWeight: '700', letterSpacing: 0.6, textTransform: 'uppercase',
    paddingHorizontal: 16, paddingTop: 14, paddingBottom: 6,
  },
  // The Recordings / Playlists switch. A segmented control rather than two
  // pushed pages: these are two views of the SAME folder, and making one of
  // them a destination you navigate into would imply it holds different
  // things. Inset 16 to sit on the rows' own left edge.
  tabBar: { flexDirection: 'row', gap: 6, paddingHorizontal: 16, paddingBottom: 10 },
  tab: {
    paddingHorizontal: 14, paddingVertical: 7, borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
  },
  tabLabel: { fontSize: 13, fontWeight: '700' },
  art: { width: 44, height: 44, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  error: { marginHorizontal: 16, marginBottom: 8, borderWidth: StyleSheet.hairlineWidth, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 8 },
});
