/**
 * NotesScreen — mobile parity for the web NotesScreen + chat /note /todo
 *
 * The Turtle data model treats notes and todos as the same `notes` table
 * with a `type` discriminator ('note' | 'todo') and a `done` flag. This
 * screen surfaces both kinds in a single timeline, with:
 *   • A 4-way swipeable tab bar: All / Notes / Todos / Feedback (feedback is a
 *     to-do carrying an app tag — see isFeedbackNote — so it shows on both
 *     Todos and its own tab)
 *   • Type-aware row rendering (todos get a tappable checkbox + strike
 *     through when done; plain notes get a paragraph icon)
 *   • A floating ＋ FAB that opens a slide-up composer modal
 *   • Long-press → delete confirm
 *
 * The aesthetic intentionally matches the rest of mobile (flat-black
 * surface cards, hairline borders, golden-ratio spacing) rather than
 * porting the web app's glass treatment wholesale — mobile reads more
 * cleanly with flat fills at typical viewing distance + brightness.
 *
 * Server endpoints (from web NotesScreen + /api/turtle/note(s)):
 *   GET    /turtle/notes?limit=&offset=
 *   POST   /turtle/note     { content, description?, tags?, type?, done? }
 *   PATCH  /turtle/notes/:id  { content?, description?, tags?, type?, done? }
 *   DELETE /turtle/notes/:id
 *
 * No optimistic merging yet — every mutation refreshes via refetch.
 * Notes are a low-traffic surface; the simpler code path wins.
 */
import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import {
  View,
  Text,
  Image,
  TouchableOpacity,
  TouchableWithoutFeedback,
  FlatList,
  ScrollView,
  Animated,
  useWindowDimensions,
  StyleSheet,
  Platform,
  ActivityIndicator,
  Alert,
  Keyboard,
  Linking,
  Modal,
  Share,
} from 'react-native';
import { depth, insetRule } from '../../utils/surfaceDepth';
// The card byline: the author's face first, then the people the note is shared
// with, overlapping behind. Its own file so it can be rendered in a test.
import NoteByline from './NoteByline';
import ClaudeWorkChip from './ClaudeWorkChip';
import { SCREEN_TITLE } from '../../utils/headerType';
import AppTextInput from '../../components/AppTextInput';
// expo-image for the link card's remote thumbnail (disk+memory cache + a soft
// fade-in), aliased so it doesn't clash with the RN <Image> used by NoteRow.
import { Image as ExpoImage } from 'expo-image';
// expo-video powers WhatsApp-style inline playback for shared DIRECT video links
// (.mp4/.mov/.webm). Embed-only sources (YouTube/Vimeo/TikTok) can't be streamed
// straight, so those open in their native app on tap instead.
import { VideoView } from 'expo-video';
import { useAppVideoPlayer } from '../../utils/useAppVideoPlayer';
// Reanimated drives the composer's keyboard-synced lift the SAME way the Turtle
// Claude session dock does (useAnimatedKeyboard → a compositor-only translateY
// worklet). This is why the composer is an in-tree overlay and NOT a <Modal>:
// useAnimatedKeyboard tracks the root window only, so it can't see the keyboard
// from inside a Modal's separate native window. See keyboard-sync-patterns.
import Reanimated, {
  useAnimatedStyle,
  useSharedValue,
  withTiming,
  withSpring,
  runOnJS,
  Easing as REasing,
} from 'react-native-reanimated';
import { useKeyboardFrame } from '../../utils/keyboardMotion';
// Composer pull-down-to-dismiss. The composer is IN-TREE (not a Modal), so the
// app's root GestureHandlerRootView already feeds this detector.
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { dockOccupied } from '../../components/tabBarLayout';
import EdgeSwipePage from '../TurtleScreen/components/EdgeSwipePage';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { LinearGradient } from 'expo-linear-gradient';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import { useTheme } from '../../context/ThemeContext';
// getApiAuthToken: the vault upload streams natively (expo-file-system's
// upload task), which never passes through the api wrapper or the patched
// fetch — so it has to carry the Bearer token by hand.
import { useServer, getApiAuthToken } from '../../context/ServerContext';
import { useSyncSignals } from '../../context/DownloadsContext';
import { useOpenTarget } from '../../context/OpenTargetContext';
import { useClaudeQueue } from '../../context/ClaudeQueueContext';
import { keyboardScrollProps } from '../../components/KeyboardSafeView';
import { DOUBLE_TAP, TAP_ONLY } from '../../utils/pressBehavior';
import { tapHaptic, impactHaptic } from '../../utils/haptics';
import { useScreenFocusRef } from '../../utils/useScreenFocusRef';
import { useKeyboardEvents } from '../../utils/keyboardEvents';
import { inkOn, mixHex, neutralInk } from '../../utils/accentColor';
// Tier-3 fuzzy fallback (trigram/Dice) for the header search — mirrors web.
import { fuzzyRank } from '../../utils/trigram';
import { noteShareText } from '../../utils/noteShareText';
import {
  adoptServerPinnedNotes, pinnedNotesKnown, sortPinnedFirst, toggleNotePin,
  unpinNote, usePinnedNoteIds,
} from '../../utils/pinnedNotes';
// Tab predicates + the feedback tag vocabulary (pure, unit-tested separately).
import { APP_TAGS, PLATFORM_TAGS, isFeedbackNote, matchesFilter, topicChipsFor } from './feedbackFilter';
/**
 * A note is RICH TEXT, and its links are links.
 *
 * Mark's to-do "Hyperlink in notes" (Turtle App · Mobile App): "make it
 * possible to have hyperlink in notes mobile and rich text."
 *
 * Nothing new had to be invented for it — chat replies have been drawn with
 * utils/markdownLite + components/MarkdownText since the Claude console
 * landed: bold, italic, strike, code, headings, lists, quotes, and both
 * `[label](url)` and bare URLs, as nested <Text> with no WebView and no
 * dependency. A note is a paragraph of someone's writing exactly as a reply
 * is. So notes are drawn with the same renderer, and the storage does not
 * change at all: the body is still plain text on the wire, which is what
 * keeps it readable on the web and in a share sheet.
 */
import * as Clipboard from 'expo-clipboard';
import MarkdownText from '../../components/MarkdownText';
import { insertLink, isUrlish, wrapSelection } from './richText';
// The three pages and the arithmetic the pager shares with its pill.
import {
  DEFAULT_NOTE_PAGE, NOTE_PAGES, NOTE_SEGMENTS, pageAtOffset, pageIndex,
} from './notePages';
// The note's own files — fetched from its media ids and shown in the note,
// matching the web reading pane. Tapping an image opens AttachmentViewer, which
// takes URLs and so never routes through the media vault.
import NoteAttachments from './NoteAttachments';
import AttachmentViewer from '../../components/AttachmentViewer';
import Grain from '../../components/Grain';

/**
 * The reading panel's corner — shared by the panel and by the Grain it
 * clips, which is the whole reason it is a constant: the tooth is an
 * absolutely-filled overlay, and a radius the two disagreed about would
 * show as four square flecks in the rounded corners.
 */
const PANEL_RADIUS = 18;

/**
 * The reading panel's fill in LIGHT mode, named because two things read it:
 * the panel itself, and the checkbox edge that has to be visible ON it.
 * Measuring a control against the page while it sits on the panel is the
 * mistake that puts an invisible glyph on a tinted tile — see readableOn.
 */
const PANEL_FILL_LIGHT = '#FCFBF9';

/** The surface a row actually sits on, which is what anything on it is measured against. */
const PANEL_SURFACE = (theme, isDark) => (isDark ? theme.colors.surface : PANEL_FILL_LIGHT);

/**
 * THE CHECKBOX'S THREE COLOURS, derived in one place.
 *
 * The box is drawn by the stylesheet and its tick is coloured in the JSX, so
 * without this the edge maths would exist twice and the ghost tick would be
 * mixed against a fill some other line had decided. Each is a function of the
 * surface the row actually sits on — see PANEL_SURFACE.
 */
const CHECKBOX_TINT = 0.12;
/** How far the placeholder tick is carried from the fill toward the edge. */
const GHOST_TICK = 0.35;

/** The outline. Conditioned to 3:1 so a pale or fluorescent accent is still a box. */
export const checkboxEdge = (theme, isDark) => (isDark
  ? theme.colors.borderStrong
  : neutralInk(theme.colors.accent, PANEL_SURFACE(theme, isDark), 3));

/** The body. Quiet on purpose: the tick is the signal, not the fill. */
export const checkboxFill = (theme, isDark) => mixHex(
  PANEL_SURFACE(theme, isDark), theme.colors.accent, CHECKBOX_TINT,
);

/**
 * THE PLACEHOLDER TICK — the shape of what a tap will do, drawn faintly in
 * the empty box. Mark, 2026-11-20.
 *
 * 0.35 of the way from the fill to the edge, chosen off a render of three
 * accents at three strengths: 0.25 disappears on a pastel, and by 0.50 the
 * box starts to read as already ticked, which is the one thing a
 * PLACEHOLDER must never do.
 */
export const checkboxGhost = (theme, isDark) => mixHex(
  checkboxFill(theme, isDark), checkboxEdge(theme, isDark), GHOST_TICK,
);

// Timeline thumbnails: which picture a row shows for its attachments, and the
// bulk resolver that gets the whole loaded page's thumbnails in one go.
import { rowThumb } from './attachments';
import useNoteThumbs from './useNoteThumbs';
// To-dos ARE tasks. The Todos tab is a view over the tasks table, not a second
// store beside it — see taskTodos for why, and for the inbox rule.
import {
  TODO_STATUS, TODO_STATUS_DEFAULT, TODO_STATUS_LABELS,
  inboxCountLabel, isInboxTodo, isTaskTodo, matchesTodoStatus, mergeNotesAndTasks,
  orderTodos, todoTaskPayload,
} from './taskTodos';
// Who else is on a to-do. The SAME picker the calendar's task form uses — a
// to-do written here is a task there, so the two must not offer two different
// ways to put somebody on one.
import PeoplePicker from '../TasksScreen/components/PeoplePicker';
import { useMyUserId } from '../../utils/usePondPeople';
// Adding files from the phone: the two pickers, the vault upload, and the
// rules about how many a note may carry.
import {
  MAX_NOTE_MEDIA, attachRoom, mergeMediaIds, pickNotePhotos, pickSystemFiles,
  removeMediaId, uploadNoteAttachment, uploadErrorMessage, uploadedName,
} from './noteAttach';
import { sendOrQueue } from '../../services/offlineQueue';
// Both of this screen's filters — kind and topic — behind the header's filter
// key. They used to be two rails of chips under the title; see the panel's own
// header for why they are not any more.
import NotesFilterPanel from './NotesFilterPanel';
import { SCROLL_INDICATOR } from '../../utils/scrollIndicator';

const FILTER_ALL = 'all';
const FILTER_NOTE = 'note';
const FILTER_TODO = 'todo';
// App feedback. NOT a note type — a tag shape (see isFeedbackNote): a to-do
// carrying an app tag, written either by the composer's Feedback mode or by the
// dev gesture probe. Its own tab so feedback stops hiding among real todos.
const FILTER_FEEDBACK = 'feedback';
// The order the kind chips read in, widest scope first.
const FILTER_ORDER = [FILTER_ALL, FILTER_NOTE, FILTER_TODO, FILTER_FEEDBACK];
// Chip labels, keyed by filter so adding a kind is one row here.
const FILTER_LABELS = { all: 'All', note: 'Notes', todo: 'Todos', feedback: 'Feedback' };
// Sentinel topic for notes that carry no tags (shown as its own "Untagged" chip).
const UNTAGGED = '__untagged__';
// Notes per request. Small enough that the first page paints in one round-trip,
// large enough that a normal screenful doesn't immediately ask for another.
const NOTES_PAGE = 60;

// Composer modes. 'feedback' persists as a to-do but auto-stamps an app tag
// ("Turtle App" / "Turtle 3D") + a platform tag (Turtle App only) so the cue
// rides along when the to-do is handed to the Claude session.
// APP_TAGS / PLATFORM_TAGS and the two tab predicates live in feedbackFilter.js
// so they can be unit-tested without stubbing this file's native import graph.

// Which composer mode a fresh capture starts in, by the KIND currently filtered
// to — capture with Todos chosen writes a to-do, with Notes chosen writes a
// note. 'all' has no kind of its own, so it keeps the historical to-do default.
// Keyed by filter, which is why it survived the tabs becoming chips: it always
// read the filter, never a page index.
const TAB_COMPOSER_MODE = { all: 'todo', note: 'note', todo: 'todo', feedback: 'feedback' };
// Off-screen start distance for the settings sheet before its real height is
// measured. Only has to be TALLER than the sheet — the first frames of the
// slide-in just begin a little further down.
const SHEET_FALLBACK_H = 900;
// The composer's bottom toolbar (button 34 + 10 padding top/bottom). The writing
// surface reserves this much on top of whatever's below it (dock or keyboard),
// so the last line of a note never ends up behind the toolbar.
const COMPOSER_TOOLBAR_H = 54;

// Derive browsable "topics" from note tags, mirroring the web NotesScreen: a
// topic is the segment BEFORE the first '/', so `moodboard/wedding` lives under
// the `moodboard` topic. A note counts once per distinct topic it touches.
// Selecting a topic later matches that topic AND its sub-topics. Pure JS.
function buildTopics(notes) {
  const map = new Map(); // topic -> number of notes touching it
  let untagged = 0;
  for (const n of notes) {
    const tags = Array.isArray(n.tags) ? n.tags : [];
    if (tags.length === 0) { untagged += 1; continue; }
    const seen = new Set();
    for (const tag of tags) {
      const root = String(tag).split('/')[0].trim();
      if (!root || seen.has(root)) continue;
      seen.add(root);
      map.set(root, (map.get(root) || 0) + 1);
    }
  }
  const topics = Array.from(map.entries())
    .map(([topic, count]) => ({ topic, count }))
    .sort((a, b) => a.topic.toLowerCase().localeCompare(b.topic.toLowerCase()));
  return { topics, untagged };
}

// The searchable board/topic universe: every tag PREFIX level gets its own
// entry ('a/b/c' yields 'a', 'a/b', 'a/b/c' — a note counts once per level it
// touches), then boards from the server's projects list that no note carries
// yet are merged in at count 0 (board = project = topic — interchangeable, so
// a brand-new board is still findable and selectable from Notes).
function buildSearchEntries(notes, boards) {
  const counts = new Map(); // full topic path -> notes touching it
  for (const n of notes) {
    const tags = Array.isArray(n.tags) ? n.tags : [];
    const seen = new Set();
    for (const tag of tags) {
      const parts = String(tag).split('/').map((s) => s.trim()).filter(Boolean);
      let path = '';
      for (const p of parts) {
        path = path ? `${path}/${p}` : p;
        if (seen.has(path)) continue;
        seen.add(path);
        counts.set(path, (counts.get(path) || 0) + 1);
      }
    }
  }
  const entries = Array.from(counts.entries())
    .map(([topic, count]) => ({ topic, count, sub: topic.includes('/') }));
  const have = new Set(entries.map((e) => e.topic.toLowerCase()));
  for (const b of Array.isArray(boards) ? boards : []) {
    const name = String(b || '').trim();
    if (name && !have.has(name.toLowerCase())) {
      have.add(name.toLowerCase());
      entries.push({ topic: name, count: 0, board: true });
    }
  }
  entries.sort((a, b) => a.topic.toLowerCase().localeCompare(b.topic.toLowerCase()));
  return entries;
}

// Everything-style instant matcher: case-insensitive, multi-term AND over
// headline + description + tags. Mirror of web matchesNoteSearch — this is
// Tier 1 (the client's already-loaded page of notes); Tier 2 is the server
// FTS merge and Tier 3 is the trigram fuzzy fallback, both wired below.
function matchesNoteSearch(n, query) {
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (terms.length === 0) return true;
  const hay = `${n.content || ''} ${n.description || ''} ${(n.tags || []).join(' ')}`.toLowerCase();
  return terms.every((t) => hay.includes(t));
}

// ── Shared-link note helpers ────────────────────────────────
// A share-to-Turtle of a URL lands as a note whose `content` IS the bare URL
// (the server unfurls it asynchronously into title/description/thumbnail). We
// detect that shape here to render a rich media card instead of a plain row.
const URL_RE = /^https?:\/\/\S+$/i;
function isSingleUrl(s) {
  const t = String(s || '').trim();
  return URL_RE.test(t) && !/\s/.test(t);
}
// A note is a "link card" when it's a plain note (not a to-do — those keep their
// checkbox row) whose whole body is a single URL.
function isLinkNote(note) {
  return note && (note.type || 'note') !== 'todo' && isSingleUrl(note.content);
}
function hostOf(url) {
  try { return new URL(String(url)).hostname.replace(/^www\./, ''); } catch { return ''; }
}
// Classify the media behind a URL so the card knows whether to show a play
// affordance, and whether it can play inline (direct file) or must hand off to
// the source app (embed-only platforms).
function classifyMedia(url) {
  const u = String(url || '').toLowerCase();
  if (/\.(mp4|mov|webm|m4v)(\?|#|$)/.test(u)) return 'video-direct';
  if (/(youtube\.com\/(watch|shorts|embed)|youtu\.be\/)/.test(u)) return 'video';
  if (/vimeo\.com\/\d/.test(u)) return 'video';
  if (/(tiktok\.com\/|instagram\.com\/(reel|p|tv)\/)/.test(u)) return 'video';
  if (/(facebook\.com\/(reel|watch|share\/r|[^/]+\/videos)|fb\.watch\/)/.test(u)) return 'video';
  return 'link';
}
// A recognisable glyph for the source (drawn on the host chip).
function sourceIcon(url) {
  const u = String(url || '').toLowerCase();
  if (/youtube\.com|youtu\.be/.test(u)) return 'youtube';
  if (/vimeo\.com/.test(u)) return 'vimeo';
  if (/tiktok\.com/.test(u)) return 'music-note';
  if (/instagram\.com/.test(u)) return 'instagram';
  if (/(facebook\.com|fb\.watch)/.test(u)) return 'facebook';
  if (/(twitter\.com|x\.com)/.test(u)) return 'twitter';
  if (/spotify\.com/.test(u)) return 'spotify';
  return 'web';
}

export default function NotesScreen() {
  // The tab bar floats over the page, so the list clears it itself.
  //
  // Measured with dockOccupied, NOT useBottomTabBarHeight(): the dock is a
  // floating CARD whose clearance is a margin (card + float gap + safe area),
  // and the hook only reports the card's own layout height. Reserving the hook's
  // value left the last note trapped under the dock — no scroll could bring it
  // clear, which is the one thing the underlay rule forbids.
  const insets = useSafeAreaInsets();
  const dockH = dockOccupied(insets.bottom);
  const { theme, isDark, grain } = useTheme();
  const { api, isConnected, getBaseUrl, getMediaBaseUrl } = useServer();
  // Cross-device change pings off the app-level socket (context/DownloadsContext).
  // Both matter here: this timeline is notes AND tasks.
  const { notesVersion, tasksVersion } = useSyncSignals();
  const { enqueueNote } = useClaudeQueue();
  const styles = useMemo(() => createStyles(theme, isDark), [theme, isDark]);
  // Stable identity, or FlatList tears down and rebuilds every separator in the
  // list on each render of this screen.
  const noteSeparator = useCallback(() => <View style={styles.noteSeparator} />, [styles]);

  // ── Pins ────────────────────────────────────────────────
  // The notes held at the top of the list, whatever the date says. Kept on the
  // device AND on the pond (utils/pinnedNotes says why both), so a pin is
  // instant here and still true on another phone.
  const pinnedIds = usePinnedNoteIds();
  const pinnedSet = useMemo(() => new Set(pinnedIds), [pinnedIds]);
  // A fresh install — or a second phone — learns its pins from the pond. One
  // GET, once, and a gap-fill only: it cannot overwrite pins this device
  // already has (see adoptServerPinnedNotes), so a pin made here seconds ago
  // never comes back undone by an answer that was already in flight.
  useEffect(() => {
    if (pinnedNotesKnown()) return undefined;
    let alive = true;
    api.get('/me')
      .then((r) => { if (alive) adoptServerPinnedNotes(r?.user?.settings); })
      .catch(() => { /* pins stay this device's own until the next open */ });
    return () => { alive = false; };
  }, [api]);

  // ── Data ────────────────────────────────────────────────
  // Two sources, ONE list. `notes` is the notes table (plain notes now — the
  // todo half of it moved), `tasks` is the tasks table, and `timeline` below
  // is what every filter, count and search on this screen actually reads.
  const [notes, setNotes] = useState([]);
  const [tasks, setTasks] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);

  // Every task, wearing the note shape the rows already render. Not paged:
  // /tasks returns the lot, which is what lets the Todos tab count and search
  // honestly instead of only over whatever has been scrolled into view.
  const timeline = useMemo(() => mergeNotesAndTasks(notes, tasks), [notes, tasks]);

  // Thumbnails for every attachment the loaded notes point at, resolved in a
  // couple of batched calls rather than per row — a row that fetched its own
  // would do it while the list is being flung. See useNoteThumbs.
  const noteThumbs = useNoteThumbs(notes);
  // Media bytes ride the probed HTTP/2 origin when there is one, same as the
  // gallery, so a thumbnail cached there is a cache hit here.
  const mediaOrigin = (getMediaBaseUrl ? getMediaBaseUrl() : getBaseUrl()).replace(/\/api$/, '');

  // ── UI state ────────────────────────────────────────────
  // The kind IS the page now (see notePages), so the screen opens on one.
  const [filter, setFilter] = useState(DEFAULT_NOTE_PAGE);
  // Completion scope, the Planner's own three keys. Defaults to OPEN, like the
  // Planner does: a ticked to-do is a thing you have finished thinking about,
  // and a list that leads with a month of them buries the ones still waiting.
  // Nothing is lost — "Done" and "Everything" are one tap away in the panel.
  const [todoStatus, setTodoStatus] = useState(TODO_STATUS_DEFAULT);
  // Topic browsing — null = all topics. Mirrors the web Topics sidebar; ANDs with
  // the type filter above. A topic = the parent segment of a `parent/child` tag.
  const [selectedTopic, setSelectedTopic] = useState(null);
  // Board/topic search sheet (the Topic section's magnify key in the filter
  // panel — it used to sit at the head of the topic rail).
  const [topicSearchOpen, setTopicSearchOpen] = useState(false);
  // The filter panel behind the header's filter key. Both filters live in it
  // now; the two chip rails they used to ride on are gone.
  const [filterOpen, setFilterOpen] = useState(false);
  // Boards from the server's projects list (board = project = topic), merged
  // into the search sheet so boards with no notes yet are still selectable.
  const [boards, setBoards] = useState([]);
  const [composerOpen, setComposerOpen] = useState(false);
  // The note currently being edited (null = the composer is in "create" mode).
  const [editingNote, setEditingNote] = useState(null);

  // Header search (top-right magnify → expandable bar). `search` drives the
  // 3-tier live filter below; `serverMatches` holds the Tier-2 FTS results for
  // the current query; `noteIndex` is the Tier-1/3 client-side index (id+text
  // over ALL notes, not just the loaded page) fetched once on mount.
  const [search, setSearch] = useState('');
  // Mirrored for loadMoreNotes, which must not re-create itself (and re-arm the
  // list's onEndReached) on every keystroke.
  const searchRef = useRef(search);
  searchRef.current = search;
  const [searchOpen, setSearchOpen] = useState(false);
  const [serverMatches, setServerMatches] = useState([]);
  const noteIndex = useRef([]);
  const searchInputRef = useRef(null);
  // A search is RUNNING, which is not the same as the bar being open: an open
  // field with nothing typed in it is still the whole timeline. This is what
  // puts the share key on each row (see NoteRow), so it has to mean "these rows
  // are results" — an empty bar would put a send key on every note you own.
  const searchActive = search.trim().length > 0;

  // ── Fetch list ──────────────────────────────────────────
  // Newest-first: the server's GET /notes already orders DESC by
  // createdAt so we render exactly what comes back.
  // Paged instead of one 200-row shot: the first screenful lands in one small
  // round-trip and the rest streams in as you scroll. The old single request
  // both delayed first paint on a big library and silently truncated at 200 —
  // note 201 simply did not exist in the app.
  const notesOffsetRef = useRef(0);
  const hasMoreNotesRef = useRef(true);
  const loadingMoreRef = useRef(false);      // in-flight guard; a fast scroll fires onEndReached repeatedly
  const [loadingMore, setLoadingMore] = useState(false);
  // Server-side totals for the filter tabs; null until the first response.
  const [serverCounts, setServerCounts] = useState(null);

  // `silent` re-reads without touching `loading` — which drives the pull-to-
  // refresh spinner and the cold skeleton. A socket ping or a return to the app
  // must not flash the spinner: nobody pulled, and a spinner that appears by
  // itself reads as the list reloading under you.
  const refresh = useCallback(async ({ silent = false } = {}) => {
    if (!isConnected) return;
    if (!silent) setLoading(true);
    setError(null);
    try {
      // Both halves of the timeline, in parallel. The tasks call is the one
      // that makes every calendar task a to-do here; it is unpaged and small
      // next to the media the app moves elsewhere.
      const [res, taskRows] = await Promise.all([
        api.get(`/turtle/notes?limit=${NOTES_PAGE}&offset=0`),
        api.get('/tasks').catch(() => null),
      ]);
      if (Array.isArray(taskRows)) setTasks(taskRows);
      if (res?.success && Array.isArray(res.notes)) {
        setNotes(res.notes);
        notesOffsetRef.current = res.notes.length;
        // The endpoint returns no total, so a short page is the end signal.
        hasMoreNotesRef.current = res.notes.length === NOTES_PAGE;
      }
    } catch (e) {
      // A silent re-read that fails changes nothing on screen, so it says
      // nothing: the rows already painted are still the best answer we have.
      if (!silent) setError(e.message || 'Failed to load notes');
    } finally {
      if (!silent) setLoading(false);
    }
  }, [api, isConnected]);

  // Authoritative tab counts, refreshed alongside the first page and after any
  // mutation that changes the totals. Cheap: one grouped COUNT server-side.
  const refreshCounts = useCallback(async () => {
    if (!isConnected) return;
    try {
      const res = await api.get('/turtle/notes/counts');
      if (res?.success) {
        setServerCounts({
          all: res.all || 0,
          note: res.note || 0,
          todo: res.todo || 0,
          // Only trust a number: a server that predates the feedback count
          // sends nothing, and `undefined` is the cue to count loaded rows.
          feedback: typeof res.feedback === 'number' ? res.feedback : undefined,
        });
      }
    } catch {
      // Non-fatal — the tabs fall back to counting the loaded rows.
    }
  }, [api, isConnected]);

  const loadMoreNotes = useCallback(async () => {
    if (!isConnected || loadingMoreRef.current || !hasMoreNotesRef.current) return;
    // Search runs against the server index + the full note set (see
    // visibleNotes), so paging the browse list underneath it would fetch rows
    // nobody is looking at.
    if (searchRef.current.trim()) return;
    loadingMoreRef.current = true;
    setLoadingMore(true);
    try {
      const res = await api.get(`/turtle/notes?limit=${NOTES_PAGE}&offset=${notesOffsetRef.current}`);
      if (res?.success && Array.isArray(res.notes)) {
        hasMoreNotesRef.current = res.notes.length === NOTES_PAGE;
        setNotes((prev) => {
          // Dedupe by id: a note created (or deleted) between pages shifts the
          // window, so the same row can arrive twice.
          const seen = new Set(prev.map((n) => n.id));
          const fresh = res.notes.filter((n) => n && !seen.has(n.id));
          notesOffsetRef.current = prev.length + fresh.length;
          return fresh.length ? [...prev, ...fresh] : prev;
        });
      }
    } catch {
      // Non-fatal: the page stays where it is and the next scroll retries.
    } finally {
      loadingMoreRef.current = false;
      setLoadingMore(false);
    }
  }, [api, isConnected]);

  useEffect(() => { void refresh(); void refreshCounts(); }, [refresh, refreshCounts]);

  // ── CROSS-DEVICE NOTE SYNC ────────────────────────────────────────────────
  // `notes:changed` fires whenever a note of mine (or one I am on) is written
  // from anywhere; `tasks:changed` matters here too, because this timeline's
  // to-dos ARE tasks and `refresh` reads both halves. Neither ping carries the
  // row — deliberately, so it cannot go stale — so the reaction is a silent
  // re-read of page one plus the counts. Before this there was no realtime path
  // at all: a note captured on the desktop did not exist on the phone until the
  // list was pulled by hand.
  //
  // Page one only: the paged tail is rebuilt from offset 0 by `refresh`, so a
  // note inserted at the top cannot desynchronise the window.
  //
  // Keyed on the COUNTERS alone, with the loaders read through refs: putting
  // `refresh` in the deps would fire this every time the api identity changed
  // (a reconnect), doubling the load the effect above already does.
  const notesSyncFirstRef = useRef(true);
  const notesSyncRef = useRef({ refresh, refreshCounts });
  notesSyncRef.current = { refresh, refreshCounts };
  // …and only while this tab is the one on screen. Tabs stay mounted, and the
  // counters move for every task ticked and every note saved anywhere — the
  // pond pings the device that made the change too — so this was two requests
  // and a list rebuild behind whichever tab you were actually on. Off screen
  // the change is remembered; arriving back settles it.
  const notesStaleRef = useRef(false);
  const runNotesSync = useCallback(() => {
    notesStaleRef.current = false;
    void notesSyncRef.current.refresh({ silent: true });
    void notesSyncRef.current.refreshCounts();
  }, []);
  const notesFocused = useScreenFocusRef({
    // At once, not after a pause: the request is the cheap half, and its
    // answer lands after the page has turned anyway. A note written on
    // another tab should be here as near to arrival as the pond allows.
    onFocus: () => { if (notesStaleRef.current) runNotesSync(); },
  });
  useEffect(() => {
    if (notesSyncFirstRef.current) { notesSyncFirstRef.current = false; return; }
    if (!notesFocused.current) { notesStaleRef.current = true; return; }
    runNotesSync();
  }, [notesVersion, tasksVersion, notesFocused, runNotesSync]);

  // ── Mutations ───────────────────────────────────────────
  // OFFLINE-FIRST (services/offlineQueue): every write updates the list NOW
  // and goes through sendOrQueue. Reached the pond → refresh to the server's
  // truth. Pond unreachable → the write is parked in the outbox (replayed on
  // reconnect / foreground by ServerContext's auto-flush) and the optimistic
  // row simply stays; nothing is reverted, no toast. Only a permanent 4xx
  // ("this will never work") reverts and alerts.
  /**
   * A to-do written here is a TASK, created in the tasks table.
   *
   * No due date: capture is the point, and deciding when is a separate act you
   * do on the calendar. That is what puts it in the inbox.
   */
  const createTodo = async ({ content, description, tags, mediaIds, involvedUsers, readOnly }) => {
    const payload = todoTaskPayload({ content, description, tags, mediaIds, involvedUsers, readOnly });
    if (!payload.title) return false;
    // Optimistic: the row exists on screen before the pond answers, keyed by a
    // local id the reconcile below replaces.
    const localId = `local_${Date.now()}`;
    setTasks((cur) => [{
      id: localId, title: payload.title, description: payload.description,
      tags: payload.tags, completed: false, createdAt: Date.now(),
      dueDate: null, itemType: 'task', meta: payload.meta || {}, pending: true,
      // Carried onto the optimistic row so the byline shows the people it was
      // just given, instead of blanking until the refresh lands.
      involvedUsers: payload.involvedUsers || [],
      readOnly: !!payload.readOnly,
    }, ...cur]);
    try {
      const r = await sendOrQueue(api, {
        method: 'post', path: '/tasks/single', body: payload, label: 'todo',
      });
      if (r.queued) return true; // parked; the local row stands until the flush
      if (r.result?.success !== false) {
        await refresh();
        return true;
      }
      setTasks((cur) => cur.filter((t) => t.id !== localId));
      return false;
    } catch (e) {
      setTasks((cur) => cur.filter((t) => t.id !== localId));
      Alert.alert('Could not save that to-do', e.message || String(e));
      return false;
    }
  };

  const createNote = async ({ content, description, type, tags, mediaIds }) => {
    if (!content.trim()) return false;
    const body = {
      // The files the composer uploaded while this note was being written.
      // They are already in the vault; this is the link.
      mediaIds: mediaIds || [],
      // Send BOTH field names: the server's POST handler historically reads
      // `note` (the web chat /note path), so sending only `content` made it
      // reject with "content required". `content` is kept for forward-compat
      // with the updated server that accepts either.
      note: content.trim(),
      content: content.trim(),
      description: description?.trim() || '',
      type: type || 'note',
      tags: tags || [],
      done: false,
    };
    // A local row so the note exists on screen before (or without) the pond.
    const localId = `local_${Date.now()}`;
    const nowIso = new Date().toISOString();
    setNotes((cur) => [{ id: localId, ...body, pending: true, created_at: nowIso, updated_at: nowIso }, ...cur]);
    try {
      const r = await sendOrQueue(api, { method: 'post', path: '/turtle/note', body, label: 'note' });
      if (r.queued) return true; // parked; the local row stands until the flush + next refresh
      if (r.result?.success !== false) {
        await refresh();
        void refreshCounts();
        return true;
      }
      setNotes((cur) => cur.filter((n) => n.id !== localId));
      return false;
    } catch (e) {
      setNotes((cur) => cur.filter((n) => n.id !== localId));
      Alert.alert('Could not create note', e.message || String(e));
      return false;
    }
  };

  /** Edit a to-do — a PATCH on the task it is. */
  const editTodo = async (id, { content, description, tags, mediaIds, involvedUsers, readOnly }, prevMeta) => {
    const payload = todoTaskPayload({ content, description, tags, mediaIds, involvedUsers, readOnly }, prevMeta);
    if (!payload.title) return false;
    let before = null;
    setTasks((cur) => cur.map((t) => {
      if (t.id !== id) return t;
      before = t;
      return { ...t, title: payload.title, description: payload.description, tags: payload.tags,
        meta: payload.meta || t.meta,
        // Only when the composer sent a list. Defaulting to [] here would wipe
        // the people off a task whenever a participant edited its text.
        involvedUsers: payload.involvedUsers || t.involvedUsers,
        readOnly: payload.readOnly === undefined ? t.readOnly : payload.readOnly };
    }));
    try {
      const r = await sendOrQueue(api, {
        method: 'patch', path: `/tasks/${id}`, body: payload, key: `task:${id}`, label: 'todo edit',
      });
      if (r.queued) return true;
      if (r.result?.success !== false) { await refresh(); return true; }
      if (before) setTasks((cur) => cur.map((t) => (t.id === id ? before : t)));
      return false;
    } catch (e) {
      if (before) setTasks((cur) => cur.map((t) => (t.id === id ? before : t)));
      Alert.alert('Could not update that to-do', e.message || String(e));
      return false;
    }
  };

  // Edit an existing note/todo via PATCH. The PATCH handler reads `content`
  // (consistent with what we send here), so no dual-field dance is needed.
  const editNote = async (id, { content, description, type, tags, mediaIds }) => {
    if (!content.trim()) return false;
    const body = {
      content: content.trim(),
      description: description?.trim() || '',
      type: type || 'note',
      tags: tags || [],
    };
    // Only when the composer actually knows the list. `mediaIds` REPLACES the
    // stored one server-side, so sending [] for a caller that never tracked
    // attachments would strip a note's files on an ordinary text edit.
    if (Array.isArray(mediaIds)) body.mediaIds = mediaIds;
    let before = null;
    setNotes((cur) => cur.map((n) => {
      if (n.id !== id) return n;
      before = n;
      return { ...n, ...body, updated_at: new Date().toISOString() };
    }));
    try {
      const r = await sendOrQueue(api, { method: 'patch', path: `/turtle/notes/${id}`, body, key: `note:${id}`, label: 'note edit' });
      if (r.queued) return true;
      if (r.result?.success !== false) {
        await refresh();
        void refreshCounts();
        return true;
      }
      if (before) setNotes((cur) => cur.map((n) => (n.id === id ? before : n)));
      return false;
    } catch (e) {
      if (before) setNotes((cur) => cur.map((n) => (n.id === id ? before : n)));
      Alert.alert('Could not update note', e.message || String(e));
      return false;
    }
  };

  /**
   * Link (or unlink) a SAVED note's attachments, the moment they change.
   *
   * Not on Done, unlike every other field the composer edits. Attaching is an
   * action with a progress bar, not a text edit: the file is already in the
   * vault and the user has watched a thumbnail appear. Holding that link until
   * Done would mean tapping back silently unpicks a photo that visibly landed.
   *
   * The optimistic list update is what makes the timeline's thumbnail follow
   * along without waiting for a refresh.
   */
  const persistNoteMedia = useCallback(async (id, mediaIds) => {
    // An optimistic local row has no id on the pond yet — its attachments ride
    // along in the create instead (see createNote), so there is nothing to
    // PATCH and a request here would 404.
    if (!id || String(id).startsWith('local_')) return;
    // A to-do's attachments live in its task's meta, not in a notes column.
    const asTask = tasks.find((t) => t.id === id);
    if (asTask) {
      const meta = { ...(asTask.meta && typeof asTask.meta === 'object' ? asTask.meta : {}), mediaIds };
      setTasks((cur) => cur.map((t) => (t.id === id ? { ...t, meta } : t)));
      try {
        await sendOrQueue(api, {
          method: 'patch', path: `/tasks/${id}`, body: { meta },
          key: `task-media:${id}`, label: 'todo attachments',
        });
      } catch (e) {
        Alert.alert('Could not save the attachment', e.message || String(e));
      }
      return;
    }
    setNotes((cur) => cur.map((n) => (n.id === id ? { ...n, mediaIds } : n)));
    try {
      await sendOrQueue(api, {
        method: 'patch',
        path: `/turtle/notes/${id}`,
        body: { mediaIds },
        // Keyed separately from 'note:<id>' so a queued text edit and a queued
        // attachment change don't overwrite each other in the outbox.
        key: `note-media:${id}`,
        label: 'note attachments',
      });
    } catch (e) {
      Alert.alert('Could not save the attachment', e.message || String(e));
    }
  }, [api, tasks]);

  const toggleDone = async (note) => {
    // Optimistic flip: update local state before the network call so the
    // checkbox feels responsive. On a PERMANENT error, roll back THIS note
    // functionally (no stale `notes` closure — so a memoized NoteRow holding
    // an old handler still rolls back correctly). Offline → the flip stays and
    // the outbox replays it; repeated flips collapse to the last one.
    // Which table this row lives in decides the endpoint. A to-do is a task,
    // so ticking one here ticks it on the calendar — that is the whole point.
    if (isTaskTodo(note)) {
      setTasks((cur) => cur.map((t) => (t.id === note.id ? { ...t, completed: !note.done } : t)));
      try {
        await sendOrQueue(api, {
          method: 'patch', path: `/tasks/${note.id}`, body: { completed: !note.done },
          key: `task-done:${note.id}`, label: 'todo done',
        });
      } catch (e) {
        setTasks((cur) => cur.map((t) => (t.id === note.id ? { ...t, completed: !!note.done } : t)));
        Alert.alert('Could not update', e.message || String(e));
      }
      return;
    }
    setNotes((cur) => cur.map((n) => (n.id === note.id ? { ...n, done: !n.done } : n)));
    try {
      await sendOrQueue(api, { method: 'patch', path: `/turtle/notes/${note.id}`, body: { done: !note.done }, key: `note-done:${note.id}`, label: 'note done' });
    } catch (e) {
      setNotes((cur) => cur.map((n) => (n.id === note.id ? { ...n, done: note.done } : n)));
      Alert.alert('Could not update', e.message || String(e));
    }
  };

  // Raw delete (no confirm) — the action sheet below is the deliberate step.
  const performDelete = async (note) => {
    // A deleted note takes its pin with it — the one case where a pin goes
    // without being unpinned. Only once the delete has actually landed: a pin
    // dropped up front would be lost for good by a delete that then failed and
    // put the note back.
    const dropPin = () => { if (pinnedSet.has(String(note.id))) void unpinNote(note.id, api); };
    if (isTaskTodo(note)) {
      const before = tasks.find((t) => t.id === note.id);
      setTasks((cur) => cur.filter((t) => t.id !== note.id));
      try {
        await sendOrQueue(api, {
          method: 'delete', path: `/tasks/${note.id}`,
          key: `task-delete:${note.id}`, label: 'todo delete',
        });
        dropPin();
      } catch (e) {
        if (before) setTasks((cur) => (cur.some((t) => t.id === note.id) ? cur : [before, ...cur]));
        Alert.alert('Delete failed', e.message || String(e));
      }
      return;
    }
    setNotes((cur) => cur.filter((n) => n.id !== note.id));
    try {
      const r = await sendOrQueue(api, { method: 'delete', path: `/turtle/notes/${note.id}`, key: `note-delete:${note.id}`, label: 'note delete' });
      dropPin();
      // Totals changed — the tabs read the server count, not the loaded rows.
      if (!r.queued) void refreshCounts();
    } catch (e) {
      setNotes((cur) => (cur.some((n) => n.id === note.id) ? cur : [note, ...cur]));
      Alert.alert('Delete failed', e.message || String(e));
    }
  };

  // Single tap → open the note/todo straight in the editor composer.
  const openEditNote = useCallback((note) => {
    setEditingNote(note);
    setComposerOpen(true);
  }, []);

  // A note handed over from elsewhere (global search) opens in the composer
  // exactly as a tap here would; the loaded row wins over the handed hit.
  const { pending: pendingTarget, clear: clearTarget } = useOpenTarget();
  useEffect(() => {
    if (!pendingTarget || pendingTarget.kind !== 'note') return;
    const found = (notes || []).find((n) => n && n.id === pendingTarget.id);
    clearTarget();
    openEditNote(found || pendingTarget.item);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingTarget]);

  // Long-press menu: choose to Edit or Delete the note/todo.
  // Hand the note's words to the OS share sheet as plain text, so it can go out
  // as an ordinary message on anything installed — no link back into the pond,
  // nothing the recipient needs an account for. See utils/noteShareText.js for
  // what gets included and why tags don't.
  const shareNoteAsText = useCallback(async (note) => {
    const message = noteShareText(note);
    // An empty note would open a sheet that can only send nothing.
    if (!message) return;
    try {
      await Share.share({ message });
    } catch {
      /* the user backed out of the sheet — nothing to report */
    }
  }, []);

  /**
   * Pin this note to the top of the list, or let it back into the timeline.
   *
   * The write is local-first (see utils/pinnedNotes), so the row has already
   * moved by the time the pond hears about it — and a pin made with no pond in
   * reach still holds on this phone.
   */
  const togglePin = useCallback(async (note) => {
    if (!note?.id) return;
    impactHaptic('light');
    await toggleNotePin(note.id, api);
  }, [api]);

  const showNoteActions = (note) => {
    const pinned = pinnedSet.has(String(note.id));
    Alert.alert(
      note.type === 'todo' ? 'Todo' : 'Note',
      note.content?.slice(0, 80) || '',
      [
        { text: 'Edit', onPress: () => { setEditingNote(note); setComposerOpen(true); } },
        // Above Share and Delete: it is the action you will reach for most on a
        // note you are holding, and the only one of the three that is reversible
        // with the same press.
        { text: pinned ? 'Unpin from top' : 'Pin to top', onPress: () => togglePin(note) },
        { text: 'Share as text', onPress: () => shareNoteAsText(note) },
        { text: 'Delete', style: 'destructive', onPress: () => performDelete(note) },
        { text: 'Cancel', style: 'cancel' },
      ],
    );
  };

  // Push a todo to the Claude queue (drained from the Turtle tab's Claude
  // session). Lives here on the Notes page rather than the Tasks/calendar
  // screen, per the workflow.
  const sendTodoToClaude = useCallback(async (note) => {
    try {
      await enqueueNote(note);
      Alert.alert(
        'Queued for Claude',
        `"${(note.content || 'Todo').slice(0, 60)}" was added to the Claude queue. It runs once a Claude session is active — and keeps going even if you close the app.`,
      );
    } catch (e) {
      Alert.alert('Could not queue', e?.message || 'Failed to reach the server.');
    }
  }, [enqueueNote]);

  // ── Filtering ───────────────────────────────────────────
  // Topics derived from tags (parent of `parent/child`); drives the topic rail.
  const topicTree = useMemo(() => buildTopics(notes), [notes]);

  // Boards fetch — on connect, because the rail now mirrors the tasks tab's
  // board list 1:1 (not just note-derived topics). Kept in the deps:
  // topicSearchOpen, so opening the sheet refreshes it; it's one tiny GET.
  useEffect(() => {
    if (!isConnected) return;
    let cancelled = false;
    (async () => {
      try {
        const r = await api.get('/projects');
        if (!cancelled && Array.isArray(r)) {
          setBoards(r.filter((n) => typeof n === 'string' && n.trim()));
        }
      } catch { /* rail + sheet still work from note tags alone */ }
    })();
    return () => { cancelled = true; };
  }, [topicSearchOpen, isConnected, api]);

  // The index of every note's text — not just the loaded page — so a search can
  // reach notes the page never held.
  //
  // Fetched on FIRST SEARCH rather than on mount. It is read by exactly one
  // consumer, the Tier-3 fuzzy fallback below, and that only runs when Tiers 1
  // and 2 both came back empty. Meanwhile it is the joint-slowest call this
  // screen makes: prod telemetry puts /api/turtle/notes/index at p95 3,495ms,
  // level with the note list itself. Loading it eagerly spent that on every
  // visit to Notes for a value the overwhelming majority of visits never read.
  //
  // Firing on ANY query, rather than waiting for a Tier-1/2 miss, is deliberate:
  // it warms in parallel with the debounced server FTS, so by the time the
  // fallback needs it it is usually already there. The cost lands on the first
  // search of a session, which is already the slowest one.
  const noteIndexLoading = useRef(false);
  useEffect(() => {
    if (!isConnected || !search.trim() || noteIndexLoading.current) return;
    noteIndexLoading.current = true;
    api.get('/turtle/notes/index')
      .then((r) => { noteIndex.current = r.index || []; })
      // Cleared so a failed fetch is retried on the next keystroke instead of
      // leaving Tier 3 permanently empty for the rest of the session.
      .catch(() => { noteIndexLoading.current = false; });
  }, [search, isConnected, api]);

  // Tier 2 debounced server FTS — catches matches beyond the loaded page.
  useEffect(() => {
    const q = search.trim();
    if (!q) { setServerMatches([]); return; }
    // Don't fire a doomed request while disconnected — leave serverMatches
    // empty so the Tier-3 fuzzy fallback still gets a chance over the index.
    if (!isConnected) { setServerMatches([]); return; }
    const h = setTimeout(() => {
      api.get(`/turtle/notes/search?q=${encodeURIComponent(q)}`)
        .then((r) => setServerMatches(r.notes || []))
        .catch(() => setServerMatches([]));
    }, 300);
    return () => clearTimeout(h);
  }, [search, api, isConnected]);

  // Rail chips = note-derived topics MERGED with every server board (count 0
  // while no note carries it yet) — so the Notes rail lists the same boards
  // the tasks tab does, browsable before their first note.
  const railTopics = useMemo(() => {
    const have = new Set(topicTree.topics.map((t) => t.topic));
    const extras = boards
      .filter((b) => !have.has(b))
      .map((b) => ({ topic: b, count: 0 }));
    if (extras.length === 0) return topicTree.topics;
    return [...topicTree.topics, ...extras]
      .sort((a, b) => a.topic.toLowerCase().localeCompare(b.topic.toLowerCase()));
  }, [topicTree, boards]);

  // Under Feedback the chips narrow to the four stamps a feedback row can
  // carry; every other kind browses the whole universe. See topicChipsFor.
  const panelTopics = useMemo(() => topicChipsFor(filter, notes, railTopics), [filter, notes, railTopics]);

  // Create a board (project) from the topic search sheet. Optimistic: the
  // chip appears + filters immediately; the POST persists in the background
  // and rolls back on failure. '/' is refused — it's the sub-topic separator.
  const createBoardFromSearch = useCallback((name) => {
    const trimmed = String(name || '').trim();
    if (!trimmed || trimmed.includes('/')) return;
    setTopicSearchOpen(false);
    setBoards((prev) => (prev.includes(trimmed) ? prev : [...prev, trimmed]));
    setSelectedTopic(trimmed);
    api.post('/projects/add', { name: trimmed }).catch(() => {
      setBoards((prev) => prev.filter((b) => b !== trimmed));
      setSelectedTopic((cur) => (cur === trimmed ? null : cur));
    });
  }, [api]);

  // Full searchable universe for the sheet: tag prefixes + server boards.
  const searchEntries = useMemo(
    () => (topicSearchOpen ? buildSearchEntries(notes, boards) : []),
    [topicSearchOpen, notes, boards],
  );

  // Header search — Everything-style 3-tier live filter. No query → every
  // loaded note. Otherwise: Tier 1 (instant substring match over the loaded
  // page) UNION Tier 2 (server FTS results, which can include notes beyond the
  // loaded page/limit) deduped by id. If that union is empty, fall back to
  // Tier 3 — trigram/Dice fuzzy ranking over the full noteIndex, mapped back
  // to whatever note objects are on hand (loaded page first, then serverMatches).
  const visibleNotes = useMemo(() => {
    const q = search.trim();
    // `timeline`, not `notes`: a to-do is a task now, and a search that could
    // not reach them would silently stop finding half of what this screen shows.
    if (!q) return timeline;
    const byId = new Map();
    for (const n of timeline) if (matchesNoteSearch(n, q)) byId.set(n.id, n);
    for (const n of serverMatches) if (!byId.has(n.id)) byId.set(n.id, n);
    if (byId.size > 0) return Array.from(byId.values());
    // Tier 3 fallback. KNOWN LIMITATION: fuzzyRank ranks ids over the FULL
    // noteIndex (every note), but we can only RENDER a note we actually have
    // in hand — the loaded page + serverMatches. Tier 3 only runs when Tier 2
    // returned zero hits, so serverMatches is empty here too, making the pool
    // effectively just the loaded page (limit=200). A fuzzy candidate whose id
    // falls outside that page ranks but has no Note object to render, so it's
    // silently dropped. Left as-is rather than adding an id-fetch — acceptable
    // for the current small-notes quick-capture scale; revisit with an
    // id-fetch endpoint if notes volume grows large.
    const ids = new Set(fuzzyRank(q, noteIndex.current));
    if (ids.size === 0) return [];
    const pool = new Map();
    for (const n of timeline) pool.set(n.id, n);
    for (const n of serverMatches) pool.set(n.id, n);
    return Array.from(ids).map((id) => pool.get(id)).filter(Boolean);
  }, [timeline, search, serverMatches]);

  // Visible list ANDs the type filter (All/Notes/Todos) with the topic filter.
  // Topic match is "exact topic OR a sub-topic of it" (e.g. selecting `moodboard`
  // also shows `moodboard/wedding`) — same predicate as the web NotesScreen.
  //
  // Deliberately WITHOUT the search query, unlike `listFor` below: this is the
  // number the header and the filter panel's footer state — how much the two
  // FILTERS leave — and a live search has its own visible feedback.
  const visible = useMemo(() => {
    let list = timeline;
    if (filter !== FILTER_ALL) list = list.filter((n) => matchesFilter(n, filter));
    if (todoStatus !== 'all') list = list.filter((n) => matchesTodoStatus(n, todoStatus));
    if (selectedTopic === UNTAGGED) {
      list = list.filter((n) => !Array.isArray(n.tags) || n.tags.length === 0);
    } else if (selectedTopic) {
      const sel = selectedTopic;
      list = list.filter((n) => Array.isArray(n.tags)
        && n.tags.some((t) => t === sel || String(t).startsWith(sel + '/')));
    }
    return list;
  }, [timeline, filter, todoStatus, selectedTopic]);

  // Tab counts. The list is paged, so counting loaded rows undercounts until
  // the whole library has been scrolled — the server's grouped COUNT is the
  // authority. Loaded rows are the fallback until it lands (and if it fails),
  // so the tabs are never blank.
  const counts = useMemo(() => {
    // The TODO tallies are local and exact: /tasks is unpaged, so every to-do
    // is already in hand. The server's grouped COUNT is no longer the
    // authority for them — it counts the notes table, which is precisely the
    // place to-dos no longer live — so only its `note` figure is used, and
    // only because the notes list itself is still paged.
    let todo = 0;
    let feedback = 0;
    let localNotes = 0;
    for (const n of timeline) {
      // Counted through the SAME status scope the list is drawn through. A
      // badge that tallies rows the chip beside it will not show is worse than
      // no badge: it reads as a list that failed to load the rest.
      if (!matchesTodoStatus(n, todoStatus)) continue;
      if ((n.type || 'note') === 'todo') {
        todo += 1;
        if (isFeedbackNote(n)) feedback += 1;
      } else {
        localNotes += 1;
      }
    }
    // The server's figure counts the notes table, which carries no completion
    // to scope by — every plain note is open, so it survives "Open" whole and
    // "Done" leaves none of it. Only then is it still the better number.
    const note = todoStatus === 'done'
      ? 0
      : (typeof serverCounts?.note === 'number' ? serverCounts.note : localNotes);
    return { all: note + todo, note, todo, feedback };
  }, [timeline, serverCounts, todoStatus]);

  // ── What the header says, and what the filter key is holding ─────────────
  // The two filters used to state themselves by being on screen: two rails of
  // chips, one lit in each. With the rails behind a key, the TITLE has to carry
  // the answer — a silently narrowed list with nothing saying so is the one
  // thing this change must not cost.
  // The kind is WHERE YOU ARE, not a narrowing of where you are: there is no
  // such thing as clearing it, and counting it as an active filter would make
  // the header claim a filter on every page of the screen.
  const kindScoped = false;
  const topicScoped = !!selectedTopic;
  // Open-only is the resting state of this list, not something done TO it, so
  // it neither lights the key nor adds to its badge — the same rule the
  // Planner's own status keys follow. Done / Everything do both.
  const statusScoped = todoStatus !== TODO_STATUS_DEFAULT;
  const activeFilterCount = (kindScoped ? 1 : 0) + (statusScoped ? 1 : 0) + (topicScoped ? 1 : 0);
  const kindLabel = FILTER_LABELS[filter] || filter;
  const topicLabel = !selectedTopic
    ? null
    : selectedTopic === UNTAGGED ? 'Untagged' : selectedTopic;
  // The title's second half. Never blank and never a bare sentinel: with
  // nothing on it reads "All", which is a scope, not a truncation.
  const scopeLabel = [
    kindScoped ? kindLabel : null,
    statusScoped ? TODO_STATUS_LABELS[todoStatus] : null,
    topicLabel,
  ].filter(Boolean).join(' · ') || 'All';
  // The one tally on the screen, so it has to be the best number available for
  // what is actually being shown. Without a topic that is the KIND's count,
  // which is the server's grouped COUNT for notes and an exact local tally for
  // to-dos — the notes list is paged, so counting loaded rows would undercount
  // until the whole library had been scrolled. With a topic there is no server
  // figure to ask for, so it falls back to the rows in hand.
  const scopeCount = topicScoped ? visible.length : (counts[filter] ?? visible.length);

  // How many to-dos are still in the inbox — open, and not on a day yet. This
  // is the number the Todos tab exists to drive down.
  const inboxCount = useMemo(
    () => timeline.reduce((n, t) => n + (isInboxTodo(t) ? 1 : 0), 0),
    [timeline],
  );

  // Unique tags already used across all notes/todos, so the composer can offer
  // them as tap-to-select chips (rather than making the user retype/remember a
  // tag's exact spelling). Sorted case-insensitively for a stable list.
  const allTags = useMemo(() => {
    const set = new Set();
    for (const n of notes) {
      if (!Array.isArray(n.tags)) continue;
      for (const t of n.tags) {
        const s = (t || '').trim();
        if (s) set.add(s);
      }
    }
    return Array.from(set).sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()));
  }, [notes]);

  // ── The list's two filters ───────────────────────────────────────────────
  // `filter` is the KIND (all / notes / todos / feedback) and `selectedTopic`
  // is the board. Both are chips over ONE list now; the four-page pager that
  // used to carry the kind — and the underline, the label measuring and the
  // scroll-driven interpolations that kept it in step — went with it.
  /**
   * ── THE THREE PAGES ────────────────────────────────────────────────────
   *
   * Mark, 2026-11-18: "similar to planner page have three tabs that can be
   * translate moved from one tab to the next that is split between to-do,
   * notes, feedback."
   *
   * Built the planner's way (screens/TasksScreen/index): three pages side by
   * side in a paging ScrollView, with the live offset on an Animated.Value so
   * the pill tracks the swipe 1:1 rather than snapping after it. `filter` is
   * still the kind — it is threaded through the composer, the counts and the
   * empty states — and the pager is now the only thing that sets it.
   */
  const pagerRef = useRef(null);
  const pagerScrollX = useRef(new Animated.Value(0)).current;
  /**
   * The page box.
   *
   * WIDTH is seeded from the window so the three pages have a real width on
   * the very first paint — before onLayout, `'100%'` inside a horizontal
   * scroller resolves against the content view and all three would stack at
   * the wrong size for one frame.
   *
   * HEIGHT is measured, and it has to be: each page holds a FlatList, and a
   * list inside a ScrollView needs a bounded height or it has nothing to
   * scroll within (the planner's pager carries the same note).
   */
  const { width: windowWidth } = useWindowDimensions();
  const [pagerBox, setPagerBox] = useState({ width: windowWidth, height: 0 });
  const pagerWidth = pagerBox.width;
  /**
   * The tab track's width, measured.
   *
   * The pill's slot is a fraction of the track and its travel is in POINTS —
   * `translateX` takes numbers, so the control cannot express "one third of
   * myself" the way a width can. Until the layout lands the pill has no
   * width and does not move, which is correct for a screen nobody has seen.
   */
  /**
   * EACH TAB'S MEASURED BOX.
   *
   * Mark, 2026-11-18: these tabs should be "the same style as the tabs in
   * planner with the underline and same translation and active animation and
   * style". So this is the planner's control, not a copy of its look: the bar
   * is sized to the tab it is under, and a tab's width is not computable
   * (font metrics, the icon and the user's font scale all land in it), so
   * every tab reports its own.
   */
  const [tabLayouts, setTabLayouts] = useState({});
  const measureTab = useCallback((kind, x, w) => {
    const nx = Math.round(x);
    const nw = Math.round(w);
    if (!nw) return;
    // Functional update + no-op guard: onLayout fires on every re-measure
    // (rotation, font scale), and an unconditional setState here would loop.
    setTabLayouts((prev) => {
      const cur = prev[kind];
      if (cur && cur.x === nx && cur.width === nw) return prev;
      return { ...prev, [kind]: { x: nx, width: nw } };
    });
  }, []);
  const filterRef = useRef(filter);
  filterRef.current = filter;
  /**
   * THE BAR'S TWO ENDS, both as transforms.
   *
   * The native animated module handles transforms and opacity only, so
   * `width` is out: the bar is 1pt wide and SCALED to the live tab, and the
   * translate places its left edge. Derived from the segment list rather
   * than written out per page — a hand-listed range is exactly what breaks,
   * silently and by parking the bar under the wrong label, the day a tab is
   * added.
   */
  const tabFallback = (i) => ({ x: i * 110, width: 84 });
  const tabBoxes = NOTE_SEGMENTS.map((seg, i) => tabLayouts[seg.kind] || tabFallback(i));
  const pageStops = NOTE_SEGMENTS.map((_, i) => i * (pagerWidth || 1));
  const tabUnderlineX = pagerScrollX.interpolate({
    inputRange: pageStops,
    outputRange: tabBoxes.map((b) => b.x),
    extrapolate: 'clamp',
  });
  const tabUnderlineScale = pagerScrollX.interpolate({
    inputRange: pageStops,
    outputRange: tabBoxes.map((b) => b.width),
    extrapolate: 'clamp',
  });

  /** Tap a tab → set the kind AND glide to its page. */
  const goToPage = useCallback((kind) => {
    setFilter(kind);
    if (pagerWidth > 0) {
      pagerRef.current?.scrollTo({ x: pageIndex(kind) * pagerWidth, y: 0, animated: true });
    }
  }, [pagerWidth]);
  /**
   * Settle after a swipe → adopt the page we landed on.
   *
   * No re-scroll here, so it cannot fight goToPage's programmatic one.
   */
  const onPagerSettle = useCallback((e) => {
    const kind = pageAtOffset(e.nativeEvent.contentOffset.x, pagerWidth);
    setFilter((prev) => (prev === kind ? prev : kind));
  }, [pagerWidth]);
  /**
   * Seeded ONCE, imperatively, on the first layout that reports a width — and
   * NOT with a `contentOffset` prop: rebuilding that object each render makes
   * RN re-apply it to the native ScrollView, which on Android yanks the
   * scroll back mid-swipe on any unrelated re-render. The planner's note on
   * the same line has the history.
   */
  const pagerSeeded = useRef(false);
  useEffect(() => {
    // Gated on a measured HEIGHT as well: a scroll issued against content the
    // native view has not sized yet is silently dropped, which would leave the
    // pill on one page and the pager on another.
    if (pagerSeeded.current || !(pagerBox.width > 0) || !(pagerBox.height > 0)) return;
    pagerSeeded.current = true;
    const x = pageIndex(filterRef.current) * pagerBox.width;
    if (x <= 0) return;
    const raf = requestAnimationFrame(() => {
      pagerRef.current?.scrollTo({ x, y: 0, animated: false });
    });
    return () => cancelAnimationFrame(raf);
  }, [pagerBox.width, pagerBox.height]);

  // The list: search filter (Tier 1-3, see visibleNotes) + the kind filter +
  // the active topic filter. Notes are few. Still takes the kind as an ARGUMENT
  // rather than reading `filter` — the counts row calls it once per kind.
  const listFor = useCallback((filterKey) => {
    let list = visibleNotes;
    if (filterKey !== FILTER_ALL) list = list.filter((n) => matchesFilter(n, filterKey));
    if (todoStatus !== 'all') list = list.filter((n) => matchesTodoStatus(n, todoStatus));
    if (selectedTopic === UNTAGGED) {
      list = list.filter((n) => !Array.isArray(n.tags) || n.tags.length === 0);
    } else if (selectedTopic) {
      const sel = selectedTopic;
      list = list.filter((n) => Array.isArray(n.tags)
        && n.tags.some((t) => t === sel || String(t).startsWith(sel + '/')));
    }
    // The to-do tabs lead with the INBOX. A dated task you will meet again on
    // the calendar, on the day it matters; an undated one you will only ever
    // meet here, so sorting it below a month of scheduled work is how an inbox
    // becomes a place things go to be forgotten.
    // Pinned notes come last in this pipeline and first on the screen: a pin
    // outranks both the inbox-first rule and the date, which is the whole
    // point of one. Within the pinned group the tab's own order is kept.
    const ordered = (filterKey === FILTER_TODO || filterKey === FILTER_FEEDBACK)
      ? orderTodos(list)
      : list;
    return sortPinnedFirst(ordered, pinnedSet);
  }, [visibleNotes, todoStatus, selectedTopic, pinnedSet]);
  const renderPageBody = (filterKey) => {
    const data = listFor(filterKey);
    // Empty state now rides as ListEmptyComponent so the scrolling header
    // (ListHeaderComponent) still shows above it — an empty tab keeps its
    // banner/pill/rail instead of collapsing to a bare centred message.
    const emptyIcon = todoStatus === 'done' ? 'check-circle-outline'
      : filterKey === FILTER_FEEDBACK ? 'message-text-outline'
        : filterKey === FILTER_TODO ? 'checkbox-blank-outline'
          : 'note-text-outline';
    // Under a status scope the emptiness is the SCOPE'S, not the library's —
    // "No todos yet" over a Done filter tells you the opposite of the truth
    // when there are fifty open ones a tap away.
    const emptyTitle = todoStatus === 'done' ? 'Nothing finished here yet'
      : filterKey === FILTER_FEEDBACK ? 'No feedback yet'
        : filterKey === FILTER_TODO ? 'No todos yet'
          : filterKey === FILTER_NOTE ? 'No notes yet'
            : 'Nothing here yet';
    const empty = (
      <View style={styles.center}>
        <Icon name={emptyIcon} size={36} color={theme.colors.textMuted} />
        <Text style={styles.emptyTitle}>{emptyTitle}</Text>
        <Text style={styles.emptyHint}>
          {todoStatus === 'done'
            ? 'Tick something off, or switch Status to Open in the filters.'
            : filterKey === FILTER_FEEDBACK
              // The other writer is the dev gesture probe, which posts here too —
              // worth saying, because that's where probe findings now land.
              ? 'Tap ＋ to write app feedback. The gesture probe files its findings here too.'
              : 'Tap ＋ to add one, or use /note · /todo in Turtle chat.'}
        </Text>
      </View>
    );
    return (
      <FlatList {...SCROLL_INDICATOR}
        data={data}
        keyExtractor={(item) => item.id}
        style={{ flex: 1 }}
        // paddingBottom clears the floating tab dock, which reserves no space
        // for itself. +28 keeps the last card a comfortable gap clear rather
        // than resting right on the dock's top edge.
        contentContainerStyle={[styles.list, { paddingBottom: dockH + 28 }, data.length === 0 && { flexGrow: 1 }]}
        // The chrome is fixed above the pager, so the only thing that rides
        // here is the inbox line — and only on the to-do tabs, where it names
        // what the tab is for: the things captured but not yet given a day.
        ListHeaderComponent={
          (filterKey === FILTER_TODO || filterKey === FILTER_FEEDBACK) && inboxCountLabel(inboxCount)
            ? <Text style={styles.inboxLine}>{inboxCountLabel(inboxCount)} · schedule one on the Tasks tab</Text>
            : null
        }
        // The line BETWEEN two notes, and the only thing that separates them
        // now that neither is a card. It is the app's one separator — the same
        // groove cut under a tab header — so the timeline is made of a rule the
        // rest of the app already uses rather than of a shape of its own.
        //
        // A separator rather than a bottom border on the row, because that is
        // what insetRule requires: the groove is two hairlines a point apart
        // and IS the element, so on a container it would draw across the top of
        // every row as well. FlatList also gets this right at the ends for
        // free — no line above the first note or below the last.
        ItemSeparatorComponent={noteSeparator}
        // flexGrow still lets the empty state centre in the space below it.
        ListEmptyComponent={empty}
        ListFooterComponent={loadingMore ? (
          <View style={styles.listFooter}>
            <ActivityIndicator size="small" color={theme.colors.textMuted} />
          </View>
        ) : null}
        refreshing={loading}
        onRefresh={refresh}
        // Pull the next page a screenful early so the list rarely shows the
        // spinner. Each filter tab drives the same shared browse list, so
        // whichever page you're scrolling extends it for all three.
        onEndReached={loadMoreNotes}
        onEndReachedThreshold={0.6}
        // iOS walks every mounted row of every list on each commit, whichever
        // tab is showing. A row off screen is one rectangle test with this.
        removeClippedSubviews
        // The thumbnail batch lands AFTER the rows are mounted, and `data` does
        // not change when it does — without this the pictures would wait for
        // some unrelated re-render to appear.
        extraData={noteThumbs}
        {...keyboardScrollProps}
        renderItem={({ item }) => {
          if (isLinkNote(item)) {
            // Shared-link / media note → the rich WhatsApp-style card. Tapping the
            // card opens the original; a pencil opens the composer to edit the
            // (auto-unfurled) description. It already shows the unfurled
            // preview image, so it needs no attachment thumbnail of its own.
            return (
              <LinkNoteCard
                note={item}
                onEdit={openEditNote}
                onLongPress={showNoteActions}
                onShareAsText={shareNoteAsText}
                showShare={searchActive}
                pinned={pinnedSet.has(String(item.id))}
                onTogglePin={togglePin}
                theme={theme}
                isDark={isDark}
              />
            );
          }
          // Scalars, not the lookup: the row is memoized, and handing it a Map
          // that is replaced on every batch would re-render every row in the
          // list each time any one note's thumbnail arrived.
          const attach = rowThumb(mediaOrigin, item, noteThumbs);
          return (
            <NoteRow
              note={item}
              onPress={openEditNote}
              onToggleDone={toggleDone}
              onLongPress={showNoteActions}
              onSendToClaude={sendTodoToClaude}
              onShareAsText={shareNoteAsText}
              showShare={searchActive}
              pinned={pinnedSet.has(String(item.id))}
              onTogglePin={togglePin}
              attachThumb={attach?.uri || null}
              attachCount={attach?.count || 0}
              theme={theme}
              isDark={isDark}
            />
          );
        }}
      />
    );
  };

  // ── Header ──────────────────────────────────────────────
  // Layered subtle gradient under the header — borrows the web app's
  // "accent glow at the top" idiom and adapts it to mobile (single
  // linear gradient, small accent alpha, fades to background).
  const headerGradient = isDark
    ? ['rgba(74,222,128,0.06)', 'rgba(74,222,128,0.02)', 'transparent']
    : ['rgba(34,197,94,0.06)', 'rgba(34,197,94,0.02)', 'transparent'];

  // Header chrome — one row now: the title, which STATES the active filters,
  // and the two keys that change them. It is rendered ONCE, as a direct child
  // of the screen (not the list's header), so it stays put while the notes
  // scroll under it.
  //
  // What was here: two horizontally-scrolling rails of chips, the kinds above
  // the topics. They cost a third of the screen to show options nobody was
  // using, and they still hid things — a topic past the right edge was as
  // invisible as one behind a key. Both filters live in NotesFilterPanel now,
  // the same shape the Planner's do, and the only chips left on the header are
  // the ACTIVE ones (see the active-filters bar below).
  const renderChrome = () => (
    <View style={styles.chrome}>
      <View style={styles.header}>
        {/* The title is also a key, exactly as the Planner's is: it names the
            scope, so it should be a way to change it. The chevron is the only
            mark that says so — a disclosure, not a third control competing
            with the two on the right. */}
        {/* THE TITLE PICKS THE BOARD; the key on the right does the filters.
            They both opened the filter panel, so the scope the title names was
            changed three taps inside a sheet about something else — and the
            board list, which is the long one, was the part buried. Straight to
            the searchable list now, the way the Planner's title key goes
            straight to its boards. */}
        <TouchableOpacity
          style={styles.headerTitleKey}
          onPressIn={() => tapHaptic()}
          onPress={() => setTopicSearchOpen(true)}
          activeOpacity={0.7}
          accessibilityRole="button"
          accessibilityLabel={`Notes, ${scopeLabel}. Choose a board or topic.`}
          testID="notes-scope-key"
        >
          <Text style={styles.title} numberOfLines={1}>
            {/* Two weights, the Planner's exactly: the constant half in bold,
                the half that actually varies in a hairline. What you are
                filtered TO is the part worth reading. */}
            <Text style={styles.titleStrong}>Notes </Text>
            <Text style={styles.titleScope}>{`• ${scopeLabel}`}</Text>
          </Text>
          <Icon name="chevron-down" size={17} color={theme.colors.textTertiary} />
        </TouchableOpacity>
        {/* The count of what the filters leave, not of everything — with the
            rails gone this number is the only tally on screen, so it has to be
            the one that matches the rows below it. */}
        <Text style={styles.titleCount} testID="notes-scope-count">{scopeCount}</Text>
        <View style={{ flex: 1 }} />
        <TouchableOpacity
          onPressIn={() => tapHaptic()}
          onPress={() => {
            const next = !searchOpen;
            setSearchOpen(next);
            if (!next) setSearch('');
            else setTimeout(() => searchInputRef.current?.focus?.(), 50);
          }}
          accessibilityLabel="Search notes and to-dos"
          accessibilityRole="button"
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          style={[styles.headerKey, searchOpen && styles.headerKeyLit]}
          testID="notes-search-key"
        >
          <Icon name="magnify" size={20} color={searchOpen ? theme.colors.background : theme.colors.textSecondary} />
        </TouchableOpacity>
        <TouchableOpacity
          onPressIn={() => tapHaptic()}
          onPress={() => setFilterOpen(true)}
          accessibilityLabel={activeFilterCount ? `Filters, ${activeFilterCount} active` : 'Filters'}
          accessibilityRole="button"
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          style={[styles.headerKey, activeFilterCount > 0 && styles.headerKeyLit]}
          testID="notes-filter-key"
        >
          <Icon
            name="filter-variant"
            size={20}
            color={activeFilterCount > 0 ? theme.colors.background : theme.colors.textSecondary}
          />
          {activeFilterCount > 0 && (
            <View style={styles.headerFilterBadge}>
              <Text style={styles.headerFilterBadgeText}>{activeFilterCount}</Text>
            </View>
          )}
        </TouchableOpacity>
      </View>
      {/* NO rule here. Mark, 2026-11-18: "put the ridge line underneath the
          tabs" — and the tabs are part of this header, so the groove belongs
          under the pair of them rather than between them. Exactly where the
          planner cuts its own (screens/TasksScreen/index). */}
    </View>
  );

  return (
    /**
     * The hood by the HOOK, not by `<SafeAreaView>`.
     *
     * They look interchangeable and are not: the library's SafeAreaView is a
     * NATIVE view that measures the window for itself, so it is the one way of
     * clearing the status bar in this app that cannot be told the hood has
     * grown. It has — `components/FocusChrome` adds the focus bar's height to
     * the top inset for the whole app while a block is running, which is what
     * brings every other page down by it — and this root was the only page
     * inside the navigator still asking the window instead of the context. It
     * drew its title under the countdown.
     */
    <View
      style={[
        styles.root,
        { paddingTop: insets.top, paddingLeft: insets.left, paddingRight: insets.right },
      ]}
    >
      <LinearGradient
        colors={headerGradient}
        style={styles.headerGradient}
        pointerEvents="none"
      />

      {/* Header chrome — FIXED, exactly like the Media Vault: the title and its
          two keys stay put while only the list below translates. It used to
          ride as each page's ListHeaderComponent, so all three copies swiped
          sideways with the pager and scrolled away with the notes. Rendered
          once here instead of three times inside the pages. */}
      {renderChrome()}

      {/* Expandable search bar — Everything-style live filter over the current
          kind/topic view; see visibleNotes + matchesNoteSearch above. BELOW the
          header, not above it: it is opened by a key on the header and it
          narrows the list under it, so a field that appeared above the title
          belonged to neither. */}
      {searchOpen && (
        <View style={[styles.searchBar, { borderColor: theme.colors.border, backgroundColor: theme.colors.surface }]}>
          <Icon name="magnify" size={18} color={theme.colors.textMuted} />
          <AppTextInput
            ref={searchInputRef}
            style={[styles.searchInput, { color: theme.colors.textPrimary }]}
            value={search}
            onChangeText={setSearch}
            placeholder="Search notes & to-dos"
            placeholderTextColor={theme.colors.textMuted}
            returnKeyType="search"
            autoCorrect={false}
            autoCapitalize="none"
          />
          {search.length > 0 && (
            <TouchableOpacity onPress={() => setSearch('')} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
              <Icon name="close" size={18} color={theme.colors.textMuted} />
            </TouchableOpacity>
          )}
        </View>
      )}

      {/* ACTIVE FILTERS — and only the active ones. This is what is left of the
          two rails: the chips that are doing something stay on the header, the
          dozens that are not went into the panel. Tapping one clears it, which
          is the whole reason a lit chip beats a line of text here. */}
      {activeFilterCount > 0 && (
        <View style={styles.activeFiltersBar} testID="notes-active-filters">
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.activeFiltersTrack}>
            {kindScoped && (
              <ActiveFilterChip
                label={kindLabel}
                icon="shape-outline"
                onClear={() => setSelectedTopic(null)}
                accessibilityLabel={`Clear the ${kindLabel} filter`}
                testID="notes-clear-kind"
                theme={theme}
                isDark={isDark}
              />
            )}
            {topicScoped && (
              <ActiveFilterChip
                label={topicLabel}
                icon={selectedTopic === UNTAGGED ? 'tag-off-outline' : 'folder-outline'}
                onClear={() => setSelectedTopic(null)}
                accessibilityLabel={`Clear the ${topicLabel} topic`}
                testID="notes-clear-topic"
                theme={theme}
                isDark={isDark}
              />
            )}
          </ScrollView>
        </View>
      )}

      {/* THE TABS — the planner's control, with three segments.
          Mark, 2026-11-18: "the same style as the tabs in planner with the
          underline and same translation and active animation and style."

          Both ends of the bar's move are TRANSFORMS, which is what keeps it
          on the native driver: it is 1pt wide and scaled to the live tab's
          measured width, with its origin on the left so the translate places
          its left edge. Square ends, deliberately — scaleX on a rounded bar
          smears the caps into a lens. */}
      {!error && (
        <View style={styles.tabTrack} testID="notes-tabs">
          <Animated.View
            pointerEvents="none"
            style={[
              styles.tabUnderline,
              { transform: [{ translateX: tabUnderlineX }, { scaleX: tabUnderlineScale }] },
            ]}
          />
          {NOTE_SEGMENTS.map((seg, i) => {
            // 1:1 scroll physics: full strength on its own page, nothing on
            // either neighbour, cross-faded across the swipe between.
            const inputRange = [(i - 1) * pagerWidth, i * pagerWidth, (i + 1) * pagerWidth];
            const activeOp = pagerScrollX.interpolate({ inputRange, outputRange: [0, 1, 0], extrapolate: 'clamp' });
            // 0.6, not 1: an inactive tab is still legible, still the same
            // ink, just plainly not the one you are on.
            const inactiveOp = pagerScrollX.interpolate({ inputRange, outputRange: [0.6, 0, 0.6], extrapolate: 'clamp' });
            return (
              <TouchableOpacity
                key={seg.kind}
                // The TAB is measured, not its label: the bar underlines the
                // whole thing, icon included.
                onLayout={(e) => measureTab(seg.kind, e.nativeEvent.layout.x, e.nativeEvent.layout.width)}
                style={[styles.tabSeg, i === NOTE_SEGMENTS.length - 1 && styles.tabSegLast]}
                onPressIn={() => tapHaptic()}
                onPress={() => goToPage(seg.kind)}
                activeOpacity={0.8}
                accessibilityRole="tab"
                accessibilityState={{ selected: filter === seg.kind }}
                accessibilityLabel={`${seg.label}${counts[seg.kind] ? `, ${counts[seg.kind]}` : ''}`}
                testID={`notes-tab-${seg.kind}`}
              >
                {/* Two stacked rows. Cross-fading opacities beats recolouring:
                    an opacity rides the native driver, a colour does not. The
                    ACTIVE row is absolute so the pair never affect each
                    other's layout, and the INACTIVE one — the lighter weight —
                    is what sizes the tab, so its width does not jump by a
                    point as the weight cross-fades under it. */}
                <Animated.View style={[styles.tabSegRow, styles.tabSegRowActive, { opacity: activeOp }]}>
                  <Icon name={seg.icon} size={13} color={theme.colors.textPrimary} />
                  <Text style={[styles.tabSegText, styles.tabSegTextActive]} numberOfLines={1}>{seg.label}</Text>
                </Animated.View>
                <Animated.View style={[styles.tabSegRow, { opacity: inactiveOp }]}>
                  <Icon name={seg.icon} size={13} color={theme.colors.textPrimary} />
                  <Text style={[styles.tabSegText, styles.tabSegTextInactive]} numberOfLines={1}>{seg.label}</Text>
                </Animated.View>
              </TouchableOpacity>
            );
          })}
        </View>
      )}
      {/* The header's edge: the app's one groove (insetRule), under the title
          and the tabs together. It is drawn whether or not the tabs are —
          without it an error state would lose the line that ends the header. */}
      <View style={styles.headerRule} />

      {/* Body — THREE PAGES, swiped between (Mark, 2026-11-18). The chrome
          above is rendered once and stays put; only the lists translate. */}
      {error ? (
        <View style={styles.center}>
          <Icon name="cloud-off-outline" size={32} color={theme.colors.textMuted} />
          <Text style={styles.errorText}>{error}</Text>
          <TouchableOpacity onPress={refresh} style={styles.retryBtn}>
            <Text style={styles.retryBtnText}>Retry</Text>
          </TouchableOpacity>
        </View>
      ) : loading && notes.length === 0 ? (
        <View style={styles.center}>
          <ActivityIndicator color={theme.colors.primary} />
        </View>
      ) : (
        <Animated.ScrollView
          ref={pagerRef}
          horizontal
          pagingEnabled
          showsHorizontalScrollIndicator={false}
          // The pages' own gestures are vertical (each is a FlatList), so a
          // horizontal page-swipe never fights them.
          style={{ flex: 1 }}
          onLayout={(e) => {
            const { width, height } = e.nativeEvent.layout;
            setPagerBox((prev) => (
              prev.width === width && prev.height === height ? prev : { width, height }
            ));
          }}
          onScroll={Animated.event(
            [{ nativeEvent: { contentOffset: { x: pagerScrollX } } }],
            { useNativeDriver: true },
          )}
          scrollEventThrottle={16}
          onMomentumScrollEnd={onPagerSettle}
          testID="notes-pager"
        >
          {NOTE_PAGES.map((kind) => (
            <View key={kind} style={{ width: pagerBox.width, height: pagerBox.height || undefined }}>
              {/* THE READING SURFACE. Mark, 2026-11-19, with Apple Notes
                  beside it: "make the notes list more easy to read with
                  more bold easy to read headers and margins between each
                  and light colour but keep the grain effect."

                  ONE panel under the whole list, not a card per row —
                  STYLE-RULES §8 still holds, and Apple's own reference is
                  one grouped surface with hairlines inside it rather than
                  a stack of tiles. So the rows still meet and the groove
                  still separates them; what changed is the paper they are
                  written on.

                  And it is PAPER, which is the whole reason the grain is
                  on it: a flat near-white rectangle on a warm page reads
                  as plastic, and the tooth is what makes a lighter surface
                  look lit rather than cut out. */}
              <View style={styles.readingPanel}>
                <Grain level={grain} fine radius={PANEL_RADIUS} />
                {renderPageBody(kind)}
              </View>
            </View>
          ))}
        </Animated.ScrollView>
      )}

      {/* FAB */}
      <TouchableOpacity
        accessibilityLabel="Add note"
        // Pinned control: nothing can scroll it out from under the dock, so it
        // must clear the dock's REAL occupancy (same dockOccupied as the list) —
        // the hook's smaller number left it half-covered by the card.
        style={[styles.fab, { bottom: dockH + 20 }]}
        onPressIn={() => tapHaptic()}
        onPress={() => { setEditingNote(null); setComposerOpen(true); }}
        activeOpacity={0.85}
      >
        <Icon name="plus" size={28} color={inkOn(theme.colors.accent)} />
      </TouchableOpacity>

      {/* Both filters, in one place. The header's key and its title open it;
          the two rails that used to state them are gone. */}
      <NotesFilterPanel
        visible={filterOpen}
        onClose={() => setFilterOpen(false)}
        theme={theme}
        isDark={isDark}
        // The KIND is the tabs' now (Mark, 2026-11-18): a page you swipe to
        // cannot also be a chip in a sheet, or the two disagree about which
        // page you are on. The sheet keeps what the tabs do not say — the
        // status scope and the topic.
        counts={counts}
        statuses={TODO_STATUS}
        statusLabels={TODO_STATUS_LABELS}
        status={todoStatus}
        statusDefault={TODO_STATUS_DEFAULT}
        onStatusChange={setTodoStatus}
        topics={panelTopics}
        selectedTopic={selectedTopic}
        onSelectTopic={setSelectedTopic}
        untaggedKey={UNTAGGED}
        untaggedCount={filter === 'feedback' ? 0 : topicTree.untagged}
        // The sheet is a Modal, so it renders over this panel rather than
        // under it — the panel stays open behind, and a pick lands on it.
        onOpenTopicSearch={() => setTopicSearchOpen(true)}
        matchCount={scopeCount}
        // Clear puts status back to OPEN, not to Everything: clearing a filter
        // restores the default, and showing finished work is not it.
        onClearAll={() => {
          // NOT back to a kind: the kind is where you are standing, and
          // clearing the filters must not move you to another page.
          setTodoStatus(TODO_STATUS_DEFAULT);
          setSelectedTopic(null);
        }}
      />

      {/* Board/topic search — full-screen picker over every topic, sub-topic
          and server board; selecting filters the list like a filter-chip tap. */}
      <TopicSearchSheet
        visible={topicSearchOpen}
        entries={searchEntries}
        totalNotes={notes.length}
        untagged={topicTree.untagged}
        selectedTopic={selectedTopic}
        onSelect={(topic) => { setSelectedTopic(topic); setTopicSearchOpen(false); }}
        onCreate={createBoardFromSearch}
        onClose={() => setTopicSearchOpen(false)}
        theme={theme}
        isDark={isDark}
      />

      {/* Composer — create OR edit (initialNote drives which). A new capture
          inherits the ACTIVE topic (board) as a pre-seeded, removable tag chip
          — app-wide rule: sub-elements created under an active board belong
          to it. */}
      <ComposerModal
        visible={composerOpen}
        initialNote={editingNote}
        initialMode={TAB_COMPOSER_MODE[filter] || 'todo'}
        activeTopic={selectedTopic && selectedTopic !== UNTAGGED ? selectedTopic : null}
        allTags={allTags}
        // Read from the same set the list sorts by, so the glyph in the note
        // is showing the pin, not a copy of it: unpin from the list's long
        // press while the note is open and the icon here empties too.
        pinned={!!editingNote && pinnedSet.has(String(editingNote.id))}
        onTogglePin={editingNote ? () => togglePin(editingNote) : undefined}
        onClose={() => { setComposerOpen(false); setEditingNote(null); }}
        onSubmit={async (payload) => {
          // Which store a save lands in follows the KIND the composer settled
          // on, not which tab it was opened from: write a to-do and it is a
          // task, on the calendar, whatever page you started from. Editing
          // keeps the row where it already lives.
          const isTodoKind = payload.type === 'todo';
          let ok;
          if (editingNote) {
            ok = isTaskTodo(editingNote)
              ? await editTodo(editingNote.id, payload, editingNote.__meta)
              : await editNote(editingNote.id, payload);
          } else {
            ok = isTodoKind ? await createTodo(payload) : await createNote(payload);
          }
          if (ok) { setComposerOpen(false); setEditingNote(null); }
        }}
        onPersistMedia={persistNoteMedia}
        theme={theme}
        isDark={isDark}
      />
    </View>
  );
}

// ── Filter pill ────────────────────────────────────────────
function FilterPill({ label, active, count, onPress, theme, isDark }) {
  // Build the style set once per render (was 8× StyleSheet.create per pill).
  const ps = pillStyles(theme, isDark);
  return (
    <TouchableOpacity
      onPress={onPress}
      activeOpacity={0.75}
      style={[ps.pill, active && ps.pillActive]}
    >
      <Text style={[ps.pillLabel, active && ps.pillLabelActive]} numberOfLines={1}>
        {label}
      </Text>
      <View style={[ps.pillCount, active && ps.pillCountActive]}>
        <Text style={[ps.pillCountText, active && ps.pillCountTextActive]} numberOfLines={1}>
          {count}
        </Text>
      </View>
    </TouchableOpacity>
  );
}

const pillStyles = (theme, isDark) => StyleSheet.create({
});

// ── Active-filter chip ──────────────────────────────────────
// The ONLY chip left on the header, and it is only ever drawn for a filter that
// is on. The rails this replaces drew every option all the time and lit the
// chosen one; this draws the chosen one and nothing else, so the row is empty
// whenever nothing is narrowing the list.
//
// It is always lit, so it has no inactive state — what a filter chip usually
// says by being dim, this one says by not being here. The × is the whole point
// of it being a chip rather than a line of text: the thing that tells you the
// list is narrowed is the thing that widens it.
function ActiveFilterChip({ label, icon, onClear, theme, isDark, testID, accessibilityLabel }) {
  const s = activeChipStyles(theme, isDark);
  return (
    <TouchableOpacity
      onPressIn={() => tapHaptic()}
      onPress={onClear}
      activeOpacity={0.75}
      style={s.chip}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel || `Clear ${label}`}
      testID={testID}
    >
      {!!icon && <Icon name={icon} size={13} color={theme.colors.accentInk} />}
      <Text style={s.label} numberOfLines={1}>{label}</Text>
      <Icon name="close" size={14} color={theme.colors.accentInk} />
    </TouchableOpacity>
  );
}

const activeChipStyles = (theme, isDark) => StyleSheet.create({
  // A soft accentInfo tint (mobile has NO accentPrimary; accentInfo is the blue
  // we use). Same fill the lit chips in the filter panel carry, so a filter
  // looks the same wherever you meet it.
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    height: 30,
    borderRadius: 15,
    backgroundColor: theme.colors.accentInfo + (isDark ? '2E' : '1F'),
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: theme.colors.accentInfo + '66',
    ...depth(theme, 'control'),
  },
  label: {
    fontSize: 13,
    fontWeight: '600',
    color: theme.colors.accentInk,
    maxWidth: 200,
  },
});

// ── Board/topic search sheet ────────────────────────────────
// Full-screen searchable picker over the whole board/topic universe: every
// tag prefix level (topics AND sub-topics, with live note counts) plus server
// boards that carry no notes yet. Top-anchored input, so the keyboard never
// covers it — no keyboard-sync machinery needed. Selecting behaves exactly
// like tapping a rail chip (prefix-matching filter), then the sheet closes.
function TopicSearchSheet({ visible, entries, totalNotes, untagged, selectedTopic, onSelect, onCreate, onClose, theme, isDark }) {
  const [q, setQ] = useState('');
  const s = useMemo(() => topicSearchStyles(theme, isDark), [theme, isDark]);
  // Inset via the hook, NOT <SafeAreaView>: the native SafeAreaView measures
  // the Modal's own window and resolves to 0 there, putting the search bar
  // under the notch. The hook reads the root provider through the React tree,
  // which stays correct inside Modals (same pattern as ConversationsOverlay).
  const insets = useSafeAreaInsets();

  // Fresh query every open — reopening shouldn't resurrect a stale filter.
  useEffect(() => { if (visible) setQ(''); }, [visible]);

  const needle = q.trim().toLowerCase();
  const matches = needle
    ? entries.filter((e) => e.topic.toLowerCase().includes(needle))
    : entries;
  const showAll = !needle || 'all topics'.includes(needle);
  const showUntagged = untagged > 0 && (!needle || 'untagged'.includes(needle));

  // "Create board" appears whenever the typed name isn't already a board or
  // topic (and is a legal board name — no '/', that's the sub-topic
  // separator). Selecting it creates the project optimistically upstream.
  const createName = q.trim();
  const canCreate = !!createName
    && !createName.includes('/')
    && !entries.some((e) => e.topic.toLowerCase() === createName.toLowerCase());

  const rows = [
    ...(showAll ? [{ key: '__all__', label: 'All Topics', icon: 'asterisk', count: totalNotes, value: null }] : []),
    ...matches.map((e) => ({
      key: e.topic,
      label: e.topic,
      icon: e.board ? 'folder-outline' : e.sub ? 'subdirectory-arrow-right' : 'pound',
      count: e.count,
      value: e.topic,
    })),
    ...(showUntagged ? [{ key: UNTAGGED, label: 'Untagged', icon: 'tag-off-outline', count: untagged, value: UNTAGGED }] : []),
    ...(canCreate ? [{ key: '__create__', label: `Create board "${createName}"`, icon: 'plus-circle-outline', count: '', create: true, name: createName }] : []),
  ];

  return (
    // pageSheet = native iOS card presentation: swipe the sheet down to close
    // (fires onRequestClose), exactly like every stock iOS modal. Android
    // renders it full-screen, so it keeps the real status-bar inset.
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <View style={s.root}>
        <View style={[s.searchRow, { paddingTop: Platform.OS === 'android' ? insets.top + 14 : 14 }]}>
          <View style={s.searchBox}>
            <Icon name="magnify" size={20} color={theme.colors.accentInk} />
            <AppTextInput
              style={s.searchInput}
              placeholder="Search boards & topics"
              placeholderTextColor={theme.colors.textMuted}
              value={q}
              onChangeText={setQ}
              autoFocus
              autoCapitalize="none"
              autoCorrect={false}
              returnKeyType="search"
            />
            {q.length > 0 && (
              <TouchableOpacity onPress={() => setQ('')} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
                <Icon name="close-circle" size={18} color={theme.colors.textMuted} />
              </TouchableOpacity>
            )}
          </View>
          <TouchableOpacity onPress={onClose} hitSlop={{ top: 8, bottom: 8, left: 4, right: 4 }}>
            <Text style={s.cancel}>Cancel</Text>
          </TouchableOpacity>
        </View>

        {rows.length === 0 ? (
          <View style={s.empty}>
            <Icon name="tag-search-outline" size={36} color={theme.colors.textMuted} />
            <Text style={s.emptyText}>No boards or topics match "{q.trim()}".</Text>
          </View>
        ) : (
          <FlatList {...SCROLL_INDICATOR}
            data={rows}
            keyExtractor={(r) => r.key}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="on-drag"
            contentContainerStyle={{ paddingBottom: 32 }}
            renderItem={({ item }) => {
              const active = !item.create && selectedTopic === item.value;
              return (
                <TouchableOpacity
                  onPressIn={() => tapHaptic()}
                  onPress={() => (item.create ? onCreate?.(item.name) : onSelect(item.value))}
                  style={[s.row, active && s.rowActive]}
                  accessibilityRole="button"
                  accessibilityLabel={item.create ? item.label : `Filter by ${item.label}`}
                >
                  <View style={[s.rowIcon, active && s.rowIconActive]}>
                    <Icon
                      name={item.icon}
                      size={16}
                      color={item.create ? theme.colors.accentInk : active ? theme.colors.accentInk : theme.colors.textSecondary}
                    />
                  </View>
                  <Text
                    style={[s.rowLabel, (active || item.create) && s.rowLabelActive]}
                    numberOfLines={1}
                  >
                    {item.label}
                  </Text>
                  <Text style={s.rowCount}>{item.count}</Text>
                  {active && <Icon name="check" size={18} color={theme.colors.accentInk} />}
                </TouchableOpacity>
              );
            }}
          />
        )}
      </View>
    </Modal>
  );
}

const topicSearchStyles = (theme, isDark) => StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: theme.colors.background,
  },
  // paddingTop comes inline: insets.top (notch clearance) + breathing room.
  searchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 16,
    paddingBottom: 10,
  },
  searchBox: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    height: 42,
    borderRadius: 12,
    backgroundColor: theme.colors.surface,
    borderWidth: 1.5,
    borderColor: theme.colors.accentInfo + '55',
    ...depth(theme, 'control'),
  },
  searchInput: {
    flex: 1,
    fontSize: 15,
    color: theme.colors.textPrimary,
    paddingVertical: 0,
  },
  cancel: {
    fontSize: 15,
    fontWeight: '500',
    color: theme.colors.accentInk,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 11,
  },
  rowActive: {
    backgroundColor: theme.colors.accentInfo + (isDark ? '14' : '0D'),
  },
  rowIcon: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: theme.colors.surface,
    ...depth(theme, 'control'),
  },
  rowIconActive: {
    backgroundColor: theme.colors.accentInfo + '22',
  },
  rowLabel: {
    flex: 1,
    fontSize: 15,
    fontWeight: '500',
    color: theme.colors.textPrimary,
  },
  rowLabelActive: {
    color: theme.colors.accentInk,
    fontWeight: '600',
  },
  rowCount: {
    fontSize: 13,
    fontWeight: '600',
    color: theme.colors.textMuted,
  },
  empty: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
    padding: 32,
  },
  emptyText: {
    fontSize: 14,
    color: theme.colors.textSecondary,
    textAlign: 'center',
  },
});

// ── Note row ────────────────────────────────────────────────
function NoteRowImpl({ note, onPress, onToggleDone, onLongPress, onSendToClaude, onShareAsText, showShare = false, pinned = false, onTogglePin, attachThumb, attachCount = 0, theme, isDark }) {
  const isTodo = note.type === 'todo';
  const isDone = !!note.done;
  // Has Claude got this one? The server owns the value and only ever sets it
  // on a to-do it was handed (ClaudeWorkChip renders nothing for anything
  // else), so a pond that predates the field simply has no chip. A finished
  // note arrives with this cleared and `done` true — the tick IS the ending,
  // so a done row never also wears a status.
  const claudeWork = !isDone ? note.claudeStatus : null;
  const styles = noteRowStyles(theme, isDark);
  const { getBaseUrl } = useServer();
  // A shared-link note has a cached preview thumbnail (relative server path);
  // resolve it to an absolute URI — getBaseUrl() ends in /api, strip that first.
  const thumbUri = note.thumbUrl
    ? (/^https?:\/\//i.test(note.thumbUrl)
        ? note.thumbUrl
        : `${getBaseUrl().replace('/api', '')}${note.thumbUrl}`)
    : null;
  return (
    <TouchableOpacity
      {...TAP_ONLY}
      activeOpacity={0.8}
      // Single tap opens the note/todo for editing right away. Long-press still
      // opens the action sheet (kept as the path to Delete).
      onPress={() => onPress(note)}
      onLongPress={() => onLongPress(note)}
      delayLongPress={350}
      style={styles.row}
    >
      {/* The row's top line: the key, the note's words, and whatever trailing
          furniture this note has earned — a thumbnail, a share key, a Claude
          key. The footer is NOT in here, and that is the point; see below. */}
      <View style={styles.main}>
        {/* Leading icon — checkbox (todo) or note glyph */}
        {isTodo ? (
          <TouchableOpacity
            onPressIn={() => tapHaptic()}
            onPress={() => onToggleDone(note)}
            hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
            style={[styles.checkbox, isDone && styles.checkboxDone]}
          >
            {/* ALWAYS DRAWN — faintly when the todo is open, which is the
                "placeholder checkmark": the box shows the shape of what a
                tap will do instead of being an empty square you have to
                know about. See checkboxGhost for why it is 0.35 and not
                more; a placeholder that reads as ticked is worse than none.

                A ticked todo stays GREEN — that box is a done state, not a
                selection, so it keeps its own colour whatever the accent is;
                the tick is inked against THAT fill. */}
            <Icon
              name="check"
              size={13}
              color={isDone ? inkOn(theme.colors.accentSuccess) : checkboxGhost(theme, isDark)}
            />
          </TouchableOpacity>
        ) : (
          <View style={styles.noteIcon}>
            <Icon name="text" size={14} color={theme.colors.textMuted} />
          </View>
        )}

        <View style={styles.body}>
          {/* Who shared it — automatic avatar + name at the top of the card. */}
          {/* Clamped to the two lines this row has always had — but drawn,
              so a bold word is bold and a link is a link you can reach from
              the list rather than only after opening the note. */}
          <MarkdownText
            text={note.content}
            numberOfLines={2}
            theme={theme}
            style={StyleSheet.flatten([styles.content, isDone && styles.contentDone])}
            testID="note-row-content"
          />
          {note.description ? (
            <MarkdownText
              text={note.description}
              numberOfLines={2}
              theme={theme}
              style={StyleSheet.flatten(styles.description)}
            />
          ) : null}
          {thumbUri ? (
            <Image source={{ uri: thumbUri }} style={styles.linkThumb} resizeMode="cover" />
          ) : null}
          {/* The tag row carries the Claude chip too, FIRST — a note's state is
              what you are scanning for on a queued list, and it is drawn even
              on a note with no tags at all (the row is rendered when either
              has something to say). */}
          {(claudeWork || (Array.isArray(note.tags) && note.tags.length > 0)) && (
            <View style={styles.tagRow}>
              {claudeWork && <ClaudeWorkChip status={claudeWork} theme={theme} />}
              {(Array.isArray(note.tags) ? note.tags : []).slice(0, 4).map((t) => (
                <View key={t} style={styles.tag}>
                  <Text style={styles.tagText} numberOfLines={1}>{t}</Text>
                </View>
              ))}
              {Array.isArray(note.tags) && note.tags.length > 4 && (
                <Text style={styles.moreTags}>+{note.tags.length - 4}</Text>
              )}
            </View>
          )}
        </View>

        {/* What this note has attached, at a glance while scrolling past it.
            A trailing square rather than a full-width strip on purpose: the row
            heights stay even down the list, so the timeline still reads as a
            list of notes and not as a gallery. The picture is the note's first
            IMAGE (see rowThumb) — that's what you recognise it by.

            The frame is drawn from `attachCount` alone, so it is there from the
            first frame, before any thumbnail has resolved and for a note that
            carries only documents. The paperclip is what it holds until a
            picture arrives, and forever if none can. */}
        {attachCount > 0 && (
          <View style={styles.attachThumb}>
            {attachThumb ? (
              <ExpoImage
                testID={`note-row-thumb-${note.id}`}
                source={{ uri: attachThumb }}
                style={StyleSheet.absoluteFill}
                contentFit="cover"
                transition={140}
                cachePolicy="memory-disk"
              />
            ) : (
              <Icon name="paperclip" size={16} color={theme.colors.textMuted} />
            )}
            {/* How many files in all, not how many pictures — "2 more things are
                in here" is the useful thing, and the note itself lists them. */}
            {attachCount > 1 && (
              <View style={styles.attachBadge}>
                <Text style={styles.attachBadgeText}>{attachCount}</Text>
              </View>
            )}
          </View>
        )}

        {/* The pin, on the note it is holding up.
            A marker AND the way back: the long press that pinned it can unpin
            it, but a pin you can see and cannot release reads as something the
            app did to you rather than something you did. Shown only when
            pinned — an empty pin outline on every row would be a column of
            buttons nobody asked for. */}
        {pinned && (
          <TouchableOpacity
            onPressIn={() => tapHaptic()}
            onPress={() => onTogglePin?.(note)}
            disabled={!onTogglePin}
            hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
            style={styles.pinBtn}
            accessibilityRole="button"
            accessibilityLabel="Unpin from the top"
            testID={`note-row-pin-${note.id}`}
          >
            <Icon name="pin" size={15} color={theme.colors.accentPrimary} />
          </TouchableOpacity>
        )}

        {/* Share as text — a key on the row itself, not just in the long-press
            sheet, and only while a SEARCH is running. Searching is the "find the
            thing and send it" flow, so that is where a one-tap send earns the
            width; in an ordinary scroll down the timeline it would be a button on
            every row that most rows never need. The sheet still has it either way.

            Sits BEFORE the Claude key so the destructive-free actions read
            left-to-right in the order you'd reach for them, and so a to-do's two
            keys don't swap places depending on whether a search is open. */}
        {showShare && onShareAsText && (
          <TouchableOpacity
            onPressIn={() => tapHaptic()}
            onPress={() => onShareAsText(note)}
            hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
            style={styles.shareBtn}
            accessibilityLabel="Share as text"
            testID={`note-row-share-${note.id}`}
          >
            <Icon name="share-variant" size={17} color={theme.colors.textSecondary} />
          </TouchableOpacity>
        )}

        {/* Send-to-Claude — todos only. Queues this item for the Turtle-tab
            Claude session to work through.

            GONE WHILE CLAUDE ALREADY HAS IT: the chip in the body is the
            answer to "what is happening to this note", and leaving the key
            there would offer the one action that must not be taken twice —
            a second copy of the same prompt, queued behind the first. */}
        {isTodo && onSendToClaude && !claudeWork && (
          <TouchableOpacity
            onPressIn={() => impactHaptic('medium')}
            onPress={() => onSendToClaude(note)}
            hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
            style={styles.sendBtn}
            accessibilityLabel="Send to Claude"
          >
            <Icon name="robot-outline" size={18} color={theme.colors.accentInk} />
          </TouchableOpacity>
        )}
      </View>

      {/* The footer: when it was written on the left, WHO wrote it on the
          right. The byline sits at the end of the card rather than the top
          because the note's own words are what you are scanning for — the
          people are the signature under it, not the headline over it.

          IT IS A SIBLING OF THE TOP LINE, NOT A CHILD OF THE BODY COLUMN, and
          that is what actually pins the faces. Inside the body, the row's right
          edge was the body's right edge — which moves inward by a thumbnail
          here and by a Claude key there, so the one thing you track down a list
          landed at a different x on almost every card. Out here the right edge
          is the CARD's, which every card has in the same place.

          The left inset keeps the stamp under the note's first word rather than
          under the checkbox, which is the only thing the body column was buying
          this row. */}
      <View style={styles.footer}>
        <Text style={styles.timestamp}>
          {formatRelativeTime(note.createdAt)}
        </Text>
        <NoteByline note={note} style={styles.footerByline} />
      </View>
    </TouchableOpacity>
  );
}

// Memoized so a row re-renders only when its own note data or the light/dark
// mode changes — not on every NotesScreen re-render (filter taps, composer
// open/close, etc.). Callback props are recreated each render but behaviorally
// identical (Notes uses functional setState, so there's no stale-closure risk).
const NoteRow = React.memo(NoteRowImpl, (prev, next) =>
  prev.note === next.note && prev.isDark === next.isDark
  // Both scalars, and both arrive LATE: the thumbnail batch resolves after the
  // rows are already on screen. Leave them out of the comparison and the
  // picture never appears until something else happens to invalidate the row.
  && prev.attachThumb === next.attachThumb && prev.attachCount === next.attachCount
  // Must be compared, for the same reason: it flips when the search field gains
  // or loses its first character, and nothing else about the row changes with
  // it. Left out, the share key would only appear on rows that happened to
  // re-render for some other reason — which looks exactly like a broken button.
  && prev.showShare === next.showShare
  // And the pin, for exactly that reason once more: pinning changes the LIST's
  // order but not the note object, so without this the row would move to the
  // top still wearing no pin.
  && prev.pinned === next.pinned,
);

/**
 * The leading key's column — the checkbox on a to-do, the glyph on a note.
 *
 * Named because THREE things have to agree on it: both keys, and the footer's
 * left inset, which exists only to step over this column so the timestamp lands
 * under the note's first word. A literal in the third place is how that quietly
 * stops lining up.
 */
const ICON_COL = 22;

/**
 * The BOX, which is smaller than the column it sits in. Separate from
 * ICON_COL on purpose: that one is a layout agreement between three
 * places, and this is just how big the square looks.
 */
const CHECK_BOX = 20;

/** The space between that column and the note's words. */
const ICON_GAP = 12;

/**
 * A note is a ROW ON THE PAGE, not a card.
 *
 * It was a card: its own fill, a border all the way round, a corner radius, a
 * shadow and a gap to the next one. Six pieces of chrome per note, repeated
 * down a list of six hundred, all of them saying the same thing — "this note
 * ends here" — which one line between two rows says on its own.
 *
 * So the chrome is gone and the line does the work. It is the GROOVE the rest
 * of the app separates with (`insetRule`, drawn by the list's separator), the
 * same cut that sits under a tab header, so the timeline is made of the app's
 * one separator instead of a shape of its own.
 *
 * What is left here is spacing. A row with no border needs its own breathing
 * room, which is why the vertical padding grows as the card's margin goes: the
 * gap between two notes is now INSIDE them.
 */
const noteRowStyles = (theme, isDark) => StyleSheet.create({
  row: {
    // Taller than the card's 12 was. A card's gap did part of this job from
    // outside; with the gap gone the row has to hold it itself, or two notes
    // sit a hairline apart and the groove has nothing to separate.
    //
    // 14 → 18 (Mark, 2026-11-19: "margins between each"). A list of six
    // hundred is read by scanning the titles, and four points of air either
    // side of each is what lets the eye land on one instead of on a block of
    // text. It is the only thing here that costs rows-per-screen, which is
    // why it is four rather than the eight Apple's own list uses.
    paddingVertical: 18,
    // NO horizontal padding. The card had 14 of its own INSIDE the list's 16,
    // which was right when there was an edge at 16 for it to sit in from. With
    // the card gone that is 30pt of gutter marked by nothing, and the note's
    // first word hangs a finger's width inside the header's title. The list's
    // own padding is the margin now, and the header is at 16 too.
  },
  // The card's top line. Was the card itself, until the footer moved out of the
  // body column to put the byline on the card's own right edge.
  main: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: ICON_GAP,
  },
  /**
   * THE BOX YOU HAVE TO FIND AND HIT.
   *
   * Four passes, and this is where it landed (Mark, 2026-11-19 → 20):
   *   · "a different color if the highlight color is too light" → the edge
   *     is conditioned to 3:1, which is what makes it visible at all;
   *   · "more elegant and premium looking" → a body, not a wireframe;
   *   · "a hairline thin box no border radius" → the stroke;
   *   · "a bit smaller and border radius the edges and give it an infill
   *     and placeholder checkmark" → this.
   *
   * SMALLER WITHOUT MOVING THE COLUMN. 20 inside the 22 the column is, with
   * a point of margin each side — ICON_COL is agreed on by three things
   * (both leading keys and the footer's inset, see its own note), so
   * shrinking it would step the timestamp out from under the note's first
   * word and misalign a to-do against a note in the same list.
   */
  checkbox: {
    width: CHECK_BOX,
    height: CHECK_BOX,
    // Keeps the leading column exactly ICON_COL wide while the box inside
    // it is smaller — (22 − 20) / 2.
    marginHorizontal: (ICON_COL - CHECK_BOX) / 2,
    borderRadius: 5,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: checkboxEdge(theme, isDark),
    backgroundColor: checkboxFill(theme, isDark),
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 2,
  },
  checkboxDone: {
    backgroundColor: theme.colors.accentSuccess,
    borderColor: theme.colors.accentSuccess,
  },
  noteIcon: {
    width: ICON_COL,
    height: ICON_COL,
    borderRadius: 6,
    backgroundColor: theme.colors.surfaceElevated,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 2,
    ...depth(theme, 'control'),
  },
  sendBtn: {
    alignSelf: 'flex-start',
    marginTop: 2,
    marginLeft: 8,
    padding: 4,
  },
  // Same box as sendBtn, so a to-do carrying both keys spaces them evenly and a
  // note carrying only this one sits where the Claude key would have.
  shareBtn: {
    alignSelf: 'flex-start',
    marginTop: 2,
    marginLeft: 8,
    padding: 4,
  },
  // The same column the share and Claude keys use, so a row's trailing keys
  // line up down the list however many of them a given note has earned.
  pinBtn: {
    alignSelf: 'flex-start',
    marginTop: 2,
    marginLeft: 8,
    padding: 4,
  },
  body: { flex: 1, minWidth: 0 },
  // THE HEADER OF THE ROW, and the thing the list is scanned by. 15/500 was
  // a line of body text that happened to be first; at 16.5/700 it is a
  // title, and the description under it becomes the second thing rather
  // than a continuation. The negative tracking is what stops a bold 16.5
  // reading wider than the line beneath it.
  content: {
    fontSize: 16.5,
    fontWeight: '700',
    color: theme.colors.textPrimary,
    lineHeight: 22,
    letterSpacing: -0.1,
  },
  contentDone: {
    color: theme.colors.textMuted,
    textDecorationLine: 'line-through',
  },
  // Half a point up with the title, so the gap between the two sizes stays
  // the same ratio and the second line does not turn into fine print.
  description: {
    fontSize: 13.5,
    color: theme.colors.textSecondary,
    marginTop: 5,
    lineHeight: 19,
  },
  // Attached-media thumbnail, trailing edge. Aligned to the row's top like the
  // checkbox and the send button, so a two-line note and a ten-line one hang
  // their thumbnails on the same line.
  attachThumb: {
    width: 46,
    height: 46,
    borderRadius: 8,
    marginLeft: 10,
    marginTop: 2,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: theme.colors.surfaceElevated,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: theme.colors.border,
    ...depth(theme, 'control'),
  },
  // Sits ON the picture, so it needs its own contrast rather than the theme's
  // — a light scrim would vanish against a bright photo.
  attachBadge: {
    position: 'absolute',
    right: 2,
    bottom: 2,
    minWidth: 16,
    height: 16,
    paddingHorizontal: 4,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(0,0,0,0.62)',
  },
  attachBadgeText: {
    fontSize: 10,
    fontWeight: '700',
    color: '#fff',
  },
  // Cached link-preview thumbnail for a shared-link note.
  linkThumb: {
    marginTop: 6,
    width: '100%',
    height: 110,
    borderRadius: 8,
    backgroundColor: theme.colors.surfaceElevated,
    ...depth(theme, 'control'),
  },
  tagRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 6,
  },
  tag: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 6,
    backgroundColor: isDark ? 'rgba(96,165,250,0.12)' : 'rgba(59,130,246,0.10)',
  },
  tagText: {
    fontSize: 10,
    fontWeight: '500',
    color: isDark ? '#93c5fd' : '#1d4ed8',
    letterSpacing: 0.2,
  },
  moreTags: {
    fontSize: 10,
    color: theme.colors.textMuted,
    alignSelf: 'center',
  },
  timestamp: {
    fontSize: 10,
    color: theme.colors.textMuted,
    letterSpacing: 0.2,
  },
  // The stamp and the byline share one baseline at the bottom of the card. The
  // marginTop that used to be on the stamp lives here, so the two cannot drift
  // apart. `flex-end` rather than `space-between`: with the byline shrinking,
  // space-between would leave the stamp stranded mid-row on a narrow card.
  //
  // The left inset is the leading key's column stepped over by hand. This row
  // spans the whole card now — that is what puts the faces on the card's right
  // edge — and without the inset the timestamp would slide left to sit under
  // the checkbox instead of under the note's first word.
  footer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 6,
    paddingLeft: ICON_COL + ICON_GAP,
  },
  // Pushed to the right edge, and allowed to narrow — the author's name
  // ellipsizes rather than shoving the stamp off the other end.
  footerByline: {
    marginLeft: 'auto',
    flexShrink: 1,
  },
});

// ── Link / media card ───────────────────────────────────────
// The "special card" for a shared-link note: a big thumbnail (with a play
// overlay for video sources), the unfurled headline + description, the source
// host, and two actions — open the original, or edit the description. This is
// the mobile answer to WhatsApp's rich link preview.
//
// Inline playback rules (best-effort, honest about platform limits):
//   • DIRECT video files (.mp4/.mov/.webm) → play right in the card via
//     expo-video when the play button is tapped.
//   • Embed-only sources (YouTube/Vimeo/TikTok/Instagram) can't be streamed
//     from their page URL, so tapping opens them in their native app — exactly
//     what WhatsApp does for a YouTube link.
function InlineVideo({ uri, style }) {
  // A dedicated component so useVideoPlayer only ever instantiates a decoder for
  // a card the user actually pressed play on (mounted on demand), never for the
  // whole list. Native controls give scrub / pause / fullscreen for free.
  const player = useAppVideoPlayer(uri, (p) => {
    try { p.loop = false; p.play(); } catch (_) { /* player may not be ready */ }
  });
  return (
    <VideoView style={style} player={player} contentFit="contain" nativeControls />
  );
}

function LinkNoteCardImpl({ note, onEdit, onLongPress, onShareAsText, showShare = false, pinned = false, onTogglePin, theme, isDark }) {
  const styles = linkCardStyles(theme, isDark);
  const { getBaseUrl } = useServer();
  const url = String(note.content || '').trim();
  const media = classifyMedia(url);
  // The backend resolves a shared link to a directly-playable video FILE
  // (note.videoUrl) whenever it can — that's what plays inline via expo-video.
  // An embed-only source (YouTube/Facebook, note.embedUrl) can't be streamed
  // without a WebView, so those hand off to the source app (as WhatsApp does on
  // mobile). A URL that merely *looks* like a video keeps the ▶ until the async
  // unfurl lands (or fails to find) a playable file.
  const playableFile = note.videoUrl || (media === 'video-direct' ? url : null);
  const isVideo = !!playableFile || note.mediaType === 'video' || media === 'video' || media === 'video-direct';
  const host = hostOf(url) || note.siteName || '';
  // Headline: prefer the unfurled og:title, then the site name, then the bare
  // host — never leave the card showing a naked URL as its title.
  const title = (note.title && note.title.trim())
    || (note.siteName && note.siteName.trim())
    || host
    || url;
  // Resolve the cached thumbnail (relative server path) to an absolute URI, the
  // same way NoteRow does — getBaseUrl() ends in /api, strip that first.
  const thumbUri = note.thumbUrl
    ? (/^https?:\/\//i.test(note.thumbUrl)
        ? note.thumbUrl
        : `${getBaseUrl().replace('/api', '')}${note.thumbUrl}`)
    : null;

  const [playing, setPlaying] = useState(false);

  const openOriginal = useCallback(() => {
    impactHaptic('light');
    Linking.openURL(url).catch(() => Alert.alert('Could not open link', url));
  }, [url]);

  // Tap the media: a playable file plays inline; anything else (embed-only video
  // or a plain link) opens the source app.
  const onMediaPress = useCallback(() => {
    if (playableFile) { impactHaptic('light'); setPlaying(true); return; }
    openOriginal();
  }, [playableFile, openOriginal]);

  return (
    <View style={styles.row}>
      {/* Who shared it — automatic avatar + name strip at the top of the card
          (above the media, like a social post header). */}
      {/* Media region — thumbnail, inline player, or a graceful fallback while
          the unfurl is still pending (no thumb yet). */}
      <TouchableOpacity
      {...TAP_ONLY}
        activeOpacity={0.92}
        onPress={onMediaPress}
        onLongPress={() => onLongPress(note)}
        delayLongPress={350}
      >
        <View style={styles.mediaWrap}>
          {playing && playableFile ? (
            <InlineVideo uri={playableFile} style={styles.media} />
          ) : thumbUri ? (
            <ExpoImage
              source={{ uri: thumbUri }}
              style={styles.media}
              contentFit="cover"
              transition={160}
            />
          ) : (
            <View style={[styles.media, styles.mediaFallback]}>
              <Icon
                name={isVideo ? 'play-circle-outline' : 'link-variant'}
                size={34}
                color={theme.colors.textMuted}
              />
            </View>
          )}

          {/* Play overlay — shown for any video source until it's playing. */}
          {isVideo && !playing && (
            <View pointerEvents="none" style={styles.playOverlay}>
              <View style={styles.playBtn}>
                <Icon name="play" size={26} color="#fff" style={{ marginLeft: 2 }} />
              </View>
            </View>
          )}

          {/* Source chip — sits on the media, bottom-left, like a platform badge. */}
          {!!host && (
            <View pointerEvents="none" style={styles.hostChip}>
              <Icon name={sourceIcon(url)} size={11} color="#fff" />
              <Text style={styles.hostChipText} numberOfLines={1}>{host}</Text>
            </View>
          )}
        </View>
      </TouchableOpacity>

      {/* Text region — headline + description; tapping opens the original. */}
      <TouchableOpacity
      {...TAP_ONLY}
        activeOpacity={0.8}
        onPress={openOriginal}
        onLongPress={() => onLongPress(note)}
        delayLongPress={350}
        style={styles.textWrap}
      >
        <Text style={styles.title} numberOfLines={2}>{title}</Text>
        {note.description ? (
          <MarkdownText
            text={note.description}
            numberOfLines={3}
            theme={theme}
            style={StyleSheet.flatten(styles.desc)}
          />
        ) : null}

        {Array.isArray(note.tags) && note.tags.length > 0 && (
          <View style={styles.tagRow}>
            {note.tags.slice(0, 4).map((t) => (
              <View key={t} style={styles.tag}>
                <Text style={styles.tagText} numberOfLines={1}>{t}</Text>
              </View>
            ))}
            {note.tags.length > 4 && (
              <Text style={styles.moreTags}>+{note.tags.length - 4}</Text>
            )}
          </View>
        )}

        <View style={styles.footer}>
          <Text style={styles.timestamp}>{formatRelativeTime(note.createdAt)}</Text>
          {/* Who shared it, at the end of the card like the plain note row —
              just inside the action keys, which keep the actual corner. */}
          <NoteByline note={note} style={styles.footerByline} />
          <View style={styles.actions}>
            {/* The pin — marker and release, same as the plain note row. */}
            {pinned && (
              <TouchableOpacity
                onPressIn={() => tapHaptic()}
                onPress={() => onTogglePin?.(note)}
                disabled={!onTogglePin}
                hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                style={styles.actionBtn}
                accessibilityRole="button"
                accessibilityLabel="Unpin from the top"
                testID={`link-card-pin-${note.id}`}
              >
                <Icon name="pin" size={16} color={theme.colors.accentPrimary} />
              </TouchableOpacity>
            )}
            {/* Edit — opens the composer to add to / rewrite the description that
                was auto-created from the link's metadata. */}
            <TouchableOpacity
              onPressIn={() => tapHaptic()}
              onPress={() => onEdit(note)}
              hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
              style={styles.actionBtn}
              accessibilityLabel="Edit description"
            >
              <Icon name="pencil-outline" size={17} color={theme.colors.textSecondary} />
            </TouchableOpacity>
            {/* Share as text — while a search is running, same as NoteRow. A
                forwarded article is the case this whole feature exists for, so
                the link card gets the key too rather than making the one note
                shape you most want to send be the one that needs a long-press. */}
            {showShare && onShareAsText && (
              <TouchableOpacity
                onPressIn={() => tapHaptic()}
                onPress={() => onShareAsText(note)}
                hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                style={styles.actionBtn}
                accessibilityLabel="Share as text"
                testID={`link-card-share-${note.id}`}
              >
                <Icon name="share-variant" size={17} color={theme.colors.textSecondary} />
              </TouchableOpacity>
            )}
            {/* Open the original link. */}
            <TouchableOpacity
              onPressIn={() => tapHaptic()}
              onPress={openOriginal}
              hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
              style={styles.actionBtn}
              accessibilityLabel="Open original"
            >
              <Icon name="open-in-new" size={17} color={theme.colors.accentInk} />
            </TouchableOpacity>
          </View>
        </View>
      </TouchableOpacity>
    </View>
  );
}

// Memoized on the same terms as NoteRow — re-render only when the note object or
// the colour scheme changes, not on every screen re-render.
const LinkNoteCard = React.memo(LinkNoteCardImpl, (prev, next) =>
  prev.note === next.note && prev.isDark === next.isDark
  // As on NoteRow: this flips with the search field, and nothing else about the
  // card changes with it, so leaving it out would strand the key off-screen.
  && prev.showShare === next.showShare
  // And the pin, which moves the card without changing the note object.
  && prev.pinned === next.pinned,
);

const linkCardStyles = (theme, isDark) => StyleSheet.create({
  // A row on the page like the plain note, not a card: no fill, no border, no
  // shadow, no gap — the list's groove separates it from the next one. What
  // keeps its corners is the MEDIA, which is clipped by its own block below.
  row: {
    paddingVertical: 14,
  },
  // What shows while the thumbnail is still loading, and behind one that never
  // arrives. It carries the rounding the card used to give it, and clips the
  // picture to it.
  mediaWrap: {
    width: '100%',
    aspectRatio: 16 / 9,
    backgroundColor: theme.colors.surfaceElevated,
    borderRadius: 12,
    overflow: 'hidden',
    position: 'relative',
  },
  media: {
    ...StyleSheet.absoluteFillObject,
    width: '100%',
    height: '100%',
  },
  mediaFallback: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  playOverlay: {
    ...StyleSheet.absoluteFillObject,
    alignItems: 'center',
    justifyContent: 'center',
  },
  playBtn: {
    width: 54,
    height: 54,
    borderRadius: 27,
    backgroundColor: 'rgba(0,0,0,0.55)',
    borderWidth: 1.5,
    borderColor: 'rgba(255,255,255,0.85)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  hostChip: {
    position: 'absolute',
    left: 8,
    bottom: 8,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    maxWidth: '80%',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    backgroundColor: 'rgba(0,0,0,0.6)',
  },
  hostChipText: {
    fontSize: 11,
    fontWeight: '600',
    color: '#fff',
    letterSpacing: 0.2,
  },
  textWrap: {
    paddingHorizontal: 14,
    paddingTop: 10,
    paddingBottom: 12,
  },
  title: {
    fontSize: 15,
    fontWeight: '600',
    color: theme.colors.textPrimary,
    lineHeight: 20,
  },
  desc: {
    fontSize: 13,
    color: theme.colors.textSecondary,
    marginTop: 4,
    lineHeight: 18,
  },
  tagRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 8,
  },
  tag: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 6,
    backgroundColor: isDark ? 'rgba(96,165,250,0.12)' : 'rgba(59,130,246,0.10)',
  },
  tagText: {
    fontSize: 10,
    fontWeight: '500',
    color: isDark ? '#93c5fd' : '#1d4ed8',
    letterSpacing: 0.2,
  },
  moreTags: {
    fontSize: 10,
    color: theme.colors.textMuted,
    alignSelf: 'center',
  },
  footer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 10,
  },
  // Takes the slack between the stamp and the keys, and narrows before it
  // pushes either of them anywhere.
  footerByline: {
    marginLeft: 'auto',
    flexShrink: 1,
  },
  timestamp: {
    fontSize: 10,
    color: theme.colors.textMuted,
    letterSpacing: 0.2,
  },
  actions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  actionBtn: {
    padding: 6,
    borderRadius: 8,
  },
});

// ── Composer modal ──────────────────────────────────────────
function ComposerModal({
  visible, initialNote, initialMode = 'todo', activeTopic = null, allTags = [],
  // Is the note being edited pinned to the top of the list, and the way to
  // change that. The same pair the rows take (NoteRow, LinkNoteCard), from the
  // same store — so the pin here and the pin in the list are one state, not
  // two that have to be kept in step.
  pinned = false, onTogglePin,
  onClose, onSubmit, onPersistMedia, theme, isDark,
}) {
  const [content, setContent] = useState('');
  const [description, setDescription] = useState('');
  /**
   * WRITING RICH TEXT WITHOUT KNOWING MARKDOWN.
   *
   * Mark's to-do "Hyperlink in notes": notes are drawn with markdown now, so
   * the composer grew the three keys that write it — bold, italic and a link
   * — plus a way to see the result. See screens/NotesScreen/richText for what
   * each key does to the string, and why each hands back a selection.
   *
   * The body's live selection, as a REF and as state: the ref is what the
   * keys read (they must not re-render the field on every caret move), and
   * the state is the controlled `selection` prop that puts the caret back
   * where a key says it belongs.
   */
  const bodySelRef = useRef({ start: 0, end: 0 });
  const [bodySelection, setBodySelection] = useState(null);
  const [preview, setPreview] = useState(false);
  // The edit a key makes: the new text, and the caret that goes with it.
  const applyBodyEdit = useCallback(({ text, selection }) => {
    setDescription(text);
    bodySelRef.current = selection;
    setBodySelection(selection);
  }, []);
  /**
   * The link key. One tap when there is a URL on the clipboard, which is the
   * common case — you copied a link and came here to put it somewhere.
   */
  const onLinkKey = useCallback(async () => {
    tapHaptic();
    let url = null;
    try {
      const clip = await Clipboard.getStringAsync();
      if (isUrlish(clip)) url = clip;
    } catch (e) {
      // No clipboard permission, no clipboard: the placeholder path still
      // works, and it is the one that does not depend on anything.
    }
    applyBodyEdit(insertLink(descriptionRef.current || '', bodySelRef.current, url));
  }, [applyBodyEdit]);
  // Composer mode: 'note' | 'todo' | 'feedback'. To-do is the default for a new
  // capture; 'feedback' additionally reveals the platform selector below.
  const [mode, setMode] = useState('todo');
  const [app, setApp] = useState('turtle-app');
  const [platform, setPlatform] = useState('web');
  // Tags are now a selected SET (chips) plus a draft for the tag being typed,
  // instead of one comma-separated string — so existing tags can be tapped to
  // add, and selected ones tapped to remove.
  const [tags, setTags] = useState([]);
  const [tagDraft, setTagDraft] = useState('');
  const [busy, setBusy] = useState(false);
  // Who else is on this to-do, as pond user ids. Only a TO-DO has them: it is a
  // task, and participants are a task's idea — a plain note is shared a
  // different way and does not go near the tasks endpoint.
  const [involvedUsers, setInvolvedUsers] = useState([]);
  // Has the owner closed this to-do to the people on it? Default false, which
  // is also the pond's default — being put on something means being able to
  // work on it, and this is the exception.
  const [readOnly, setReadOnly] = useState(false);
  // The note's attachments, as vault media ids. Seeded from the note being
  // edited and appended to as uploads land — the strip below renders whatever
  // is in here, so a picture appears the moment the vault has it.
  const [mediaIds, setMediaIds] = useState([]);
  // Uploads in flight or failed: [{ key, name, pct, error }]. They live beside
  // mediaIds rather than in it, because a file that has not landed has no id.
  const [uploads, setUploads] = useState([]);
  // Read by the upload loop, which runs across awaits and must see the LIVE
  // list rather than the one captured when the picker opened.
  const mediaIdsRef = useRef([]);
  const uploadsRef = useRef([]);
  uploadsRef.current = uploads;
  // Same reason: a file picked after a tag was typed should still carry it.
  const tagsRef = useRef(tags);
  tagsRef.current = tags;
  const { api, getBaseUrl } = useServer();
  const meId = useMyUserId();
  /**
   * May this composer offer to change who is on the task?
   *
   * WHO IS ON A TASK IS THE OWNER'S TO SET — the pond's tasks route lists
   * `involvedUsers` among its owner-only keys and silently drops it from a
   * participant's PATCH, reporting it back as `ignored`. So a participant
   * editing a to-do shared with them would get a people control that looked
   * live, accepted a change, saved without error and changed nothing.
   *
   * An unresolved `meId` counts as allowed. It resolves from a cache that is
   * usually already warm, and hiding the control from the owner for a frame is
   * worse than briefly showing one whose change the pond would have ignored.
   */
  const taskOwnerId = isTaskTodo(initialNote) ? (initialNote?.sharedBy?.userId || null) : null;
  const mayEditPeople = !taskOwnerId || !meId || taskOwnerId === meId;
  const styles = composerStyles(theme, isDark);
  // The page runs edge to edge, so it owns its own status-bar clearance.
  const insets = useSafeAreaInsets();

  // The live keyboard height as a UI-thread shared value — the SAME primitive the
  // Turtle session dock rides. Driving the sheet's translateY straight off this
  // (a compositor-only transform, no relayout) is what makes the composer track
  // the keyboard frame-for-frame, in perfect lockstep, exactly like the session
  // card — including the interactive swipe-down dismiss.
  const keyboard = useKeyboardFrame();
  // How much room the floating tab dock ACTUALLY takes (card + float gap + safe
  // area). Everything pinned to this page's bottom edge — the toolbar and the
  // settings panel — rests above it, and the keyboard lift cancels exactly that
  // resting clearance. dockOccupied, NOT useBottomTabBarHeight(): the hook
  // reports only the card's own height, so anything positioned from it lands
  // under the dock — which is what buried the settings panel's Done button.
  const dockH = dockOccupied(insets.bottom);

  // Which option group the settings panel is showing (null = panel closed).
  // Everything that isn't the note itself — kind, feedback target, tags — lives
  // behind the gear now, so the writing surface is just paper.
  const [settingsOpen, setSettingsOpen] = useState(false);
  // A tapped attachment → the in-note image viewer. `{ images, index }` | null.
  // The state lives HERE rather than inside NoteAttachments because the viewer
  // is an absolute overlay: mounted inside the scrolling paper it would be
  // positioned against the scroll CONTENT, so it has to be a child of the page.
  const [viewer, setViewer] = useState(null);
  const openViewer = useCallback((images, index) => {
    if (!images || images.length === 0) return;
    Keyboard.dismiss();
    setViewer({ images, index });
  }, []);
  const closeViewer = useCallback(() => setViewer(null), []);

  // ── Attachments ───────────────────────────────────────────
  // One place that commits a new attachment list: it moves the ref (which the
  // loop reads), the state (which the strip renders) and, for a note that
  // already exists on the pond, the note itself. See persistNoteMedia for why
  // that last one does not wait for Done.
  const commitMediaIds = useCallback((ids) => {
    mediaIdsRef.current = ids;
    setMediaIds(ids);
    if (initialNote?.id) onPersistMedia?.(initialNote.id, ids);
  }, [initialNote, onPersistMedia]);

  /**
   * Upload picked files, one at a time, attaching each as it lands.
   *
   * Sequential on purpose. Three photos uploading at once compete for the same
   * uplink and all three finish later than the first would have alone — and
   * this is a foreground action the user is watching, so the first thumbnail
   * appearing quickly is worth more than the batch finishing marginally sooner.
   * A failure is left ON SCREEN as a row with its reason rather than thrown:
   * one bad file must not take the others down with it.
   */
  const runUploads = useCallback(async (assets) => {
    const uploadUrl = `${getBaseUrl()}/media/upload`;
    const token = getApiAuthToken();
    for (let i = 0; i < assets.length; i++) {
      const asset = assets[i];
      const key = `${asset.uri}#${i}`;
      setUploads((u) => [...u, { key, name: asset.fileName, pct: 0, error: null }]);
      try {
        const media = await uploadNoteAttachment({
          uploadUrl,
          token,
          asset,
          tags: tagsRef.current,
          onProgress: (pct) => setUploads((u) => u.map((x) => (x.key === key ? { ...x, pct } : x))),
        });
        setUploads((u) => u.filter((x) => x.key !== key));
        const { ids } = mergeMediaIds(mediaIdsRef.current, [media.id]);
        commitMediaIds(ids);
        // The vault names a file after the multipart part, which is the file
        // URI's basename — a picker UUID for a photo, a staging copy's
        // timestamped name for a document. Neither is what the user chose, and
        // the chip in the note shows exactly this. Best-effort, and only when
        // it actually differs: a rename that fails costs a wrong label, not an
        // attachment.
        if (asset.fileName && uploadedName(asset.uri) !== asset.fileName) {
          api.patch(`/media/${media.id}`, { originalName: asset.fileName })
            .catch(() => { /* the file is attached; its label is cosmetic */ });
        }
      } catch (e) {
        const message = uploadErrorMessage(e);
        setUploads((u) => u.map((x) => (x.key === key ? { ...x, error: message } : x)));
      }
    }
  }, [api, getBaseUrl, commitMediaIds]);

  /** Room left, counting what is already in flight so two picks can't overfill. */
  const roomLeft = () => attachRoom(mediaIdsRef.current.length + uploadsRef.current.length);
  const noRoom = () => {
    Alert.alert('That’s the limit', `A note can carry up to ${MAX_NOTE_MEDIA} files.`);
  };

  const addPhotos = useCallback(async () => {
    tapHaptic();
    const room = roomLeft();
    if (room <= 0) { noRoom(); return; }
    Keyboard.dismiss();
    try {
      const picked = await pickNotePhotos({ room });
      if (picked.status !== 'picked') return;
      await runUploads(picked.assets);
    } catch (e) {
      Alert.alert('Could not open your photos', e?.message || 'The picker did not open.');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [runUploads]);

  const addFiles = useCallback(async () => {
    tapHaptic();
    const room = roomLeft();
    if (room <= 0) { noRoom(); return; }
    Keyboard.dismiss();
    let picked;
    try {
      picked = await pickSystemFiles();
    } catch (e) {
      Alert.alert('Could not open your files', e?.message || 'The file browser did not open.');
      return;
    }
    if (picked.status === 'canceled') return;
    if (picked.status === 'unavailable') {
      // The npm package is in this bundle but the native module is not — i.e.
      // an OTA update landed on a binary built before it was added.
      Alert.alert(
        'Not in this build yet',
        'Picking from phone storage needs the next app build. Until it lands, open the file in your Files app and share it to Turtle.',
      );
      return;
    }
    const skippedNames = picked.skipped.map((s) => s.fileName).join(', ');
    if (picked.status === 'empty') {
      Alert.alert('Nothing to add', `Turtle can’t attach ${skippedNames || 'that'} to a note.`);
      return;
    }
    await runUploads(picked.files.slice(0, room).map((f) => ({
      uri: f.path,
      fileName: f.fileName,
      mimeType: f.mimeType,
    })));
    if (picked.skipped.length > 0) {
      Alert.alert('Some files skipped', `${skippedNames} can’t be attached to a note.`);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [runUploads]);

  /**
   * Unlink an attachment. The note stops carrying it; the vault keeps it.
   *
   * Deleting the media outright would be the wrong default — the same photo
   * can be in an album, or attached to another note — and this is an undo for
   * a mis-pick, not a delete button.
   */
  const removeAttachment = useCallback((item) => {
    Alert.alert(
      'Remove from note?',
      `${item?.name || 'This file'} stays in your vault — it just won’t be attached here.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Remove',
          style: 'destructive',
          onPress: () => commitMediaIds(removeMediaId(mediaIdsRef.current, item.id)),
        },
      ],
    );
  }, [commitMediaIds]);

  const dismissUpload = useCallback((key) => {
    setUploads((u) => u.filter((x) => x.key !== key));
  }, []);
  // Imperative focus: autoFocus fires on mount (before the page has slid in),
  // which pops the keyboard early and ruins the "arrive together" feel. We focus
  // on the next frame instead so the keyboard rises in step with the slide.
  const contentRef = useRef(null);

  // On open, prefill from the note being edited (or clear for a new one), so
  // a cancelled draft never leaks into the next open.
  useEffect(() => {
    if (visible) {
      setContent(initialNote?.content || '');
      setDescription(initialNote?.description || '');
      // Editing keeps the note's real kind; a fresh capture inherits the KIND OF
      // THE TAB it was started from (Notes tab → note, Todos tab → to-do), the
      // same "context you're standing in wins" rule as the active-topic tag.
      setMode(initialNote ? (initialNote.type === 'todo' ? 'todo' : 'note') : initialMode);
      setApp('turtle-app');
      setPlatform('web');
      // A fresh capture inherits the active topic (board) as a pre-selected
      // chip — visible and removable, so the inheritance is never silent.
      setTags(Array.isArray(initialNote?.tags)
        ? initialNote.tags.filter(Boolean)
        : (activeTopic ? [activeTopic] : []));
      setTagDraft('');
      setBusy(false);
      setSettingsOpen(false);
      setViewer(null);
      // A fresh capture starts with nothing attached; an edit starts with
      // whatever the note already carries. The ref is seeded too — the upload
      // loop reads it, and it runs before any re-render has happened.
      const seeded = Array.isArray(initialNote?.mediaIds)
        ? initialNote.mediaIds.filter(Boolean).map(String)
        : [];
      mediaIdsRef.current = seeded;
      setMediaIds(seeded);
      setUploads([]);
      // The people already on the task being edited; nobody, for a new one.
      setInvolvedUsers(Array.isArray(initialNote?.involvedUsers)
        ? initialNote.involvedUsers.filter((x) => typeof x === 'string' && x)
        : []);
      setReadOnly(!!initialNote?.readOnly);
    }
  }, [visible, initialNote, initialMode, activeTopic]);

  // EdgeSwipePage owns the slide-in, the mount/unmount and the swipe-back, so
  // the composer no longer runs its own reveal animation, backdrop dim or
  // pull-down-to-dismiss. All that's left here is WHEN to raise the keyboard:
  // a fresh capture is a "start typing now" action, so it focuses as the page
  // arrives; opening an EXISTING note is "read it first", so it stays quiet
  // until the user taps into a field.
  useEffect(() => {
    if (visible && !initialNote) {
      const id = setTimeout(() => contentRef.current?.focus(), 260);
      return () => clearTimeout(id);
    }
    if (!visible) Keyboard.dismiss();
    return undefined;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);

  const closePage = useCallback(() => {
    Keyboard.dismiss();
    onClose?.();
  }, [onClose]);

  // Settled keyboard state on the JS thread — used ONLY to bound the scroll
  // area's height (below) so a long note can't shove the card's top (title,
  // mode toggles) off-screen with no way back. The smooth frame-for-frame lift
  // still rides the UI-thread shared value; this is just a height cap. iOS reads
  // the will* events so the cap is already in place as the sheet rises.
  const [kb, setKb] = useState({ visible: false, height: 0 });
  const kbVisibleRef = useRef(false);
  kbVisibleRef.current = kb.visible;

  // ── The caret stays above the keyboard ───────────────────
  // The body is ONE long multiline input (scrollEnabled={false}) inside the
  // page's ScrollView, so nothing native keeps the caret in view: write past the
  // fold and the line you're typing slides under the keyboard. Two halves fix it:
  //   1. the scroll area reserves the keyboard's height at its bottom (below), so
  //      the text CAN be scrolled clear of it — iOS Notes' "push it all the way
  //      up" feel instead of a dead 120pt pad;
  //   2. whenever the content grows while the caret sits at the END of the body
  //      (what writing normally is), we ride the scroll to the bottom, so the
  //      live line is always the one you can see.
  // Caret mid-note is left alone — auto-scrolling then would yank the page away
  // from where the user is editing.
  const scrollRef = useRef(null);
  const bodyFocusedRef = useRef(false);
  const caretAtEndRef = useRef(true);
  const descriptionRef = useRef('');
  descriptionRef.current = description;
  const keepCaretVisible = useCallback(() => {
    if (!bodyFocusedRef.current || !caretAtEndRef.current) return;
    requestAnimationFrame(() => scrollRef.current?.scrollToEnd({ animated: true }));
  }, []);

  // Heard only while the Notes tab is the focused one (utils/keyboardEvents):
  // this editor is always mounted, and it used to re-render whenever the
  // keyboard opened anywhere in the app.
  useKeyboardEvents(
    (e) => {
      setKb({ visible: true, height: e.endCoordinates?.height || 0 });
      // The reserved room lands with this state, so the scroll can only follow on
      // a later frame — after the taller content is laid out.
      setTimeout(keepCaretVisible, 60);
    },
    () => setKb({ visible: false, height: 0 }),
  );
  // Double-tap the page to TOGGLE the keyboard — closed → focus the note body,
  // open → dismiss. A quick, low-effort open/close that coexists with scrolling
  // (a scroll moves; a double-tap is stationary) and with the buttons (they
  // only need a single tap).
  const toggleKeyboard = useCallback(() => {
    if (kbVisibleRef.current) Keyboard.dismiss();
    else contentRef.current?.focus();
  }, []);
  const doubleTap = useMemo(() => Gesture.Tap()
    .numberOfTaps(2)
    // The limits are the point, not decoration. This gesture sits on the
    // page's SCROLLER: with the library's defaults — half a second between
    // touches and no limit at all on how far either travels — two scroll
    // flicks ARE a double tap, and reading down a long note popped the
    // keyboard open underneath you. DOUBLE_TAP is the app's answer to "two
    // touches, quick, and still"; utils/pressBehavior says why each number.
    .maxDuration(DOUBLE_TAP.maxDuration)
    .maxDelay(DOUBLE_TAP.maxDelay)
    .maxDistance(DOUBLE_TAP.maxDistance)
    .onEnd(() => { 'worklet'; runOnJS(toggleKeyboard)(); }), [toggleKeyboard]);

  // The page is full-screen and its body scrolls, so only the bottom TOOLBAR
  // has to move with the keyboard. Same expression as every other keyboard lift
  // in the app (keyboardHeight − the resting bottom clearance), read off the
  // UI-thread shared value so it tracks frame-for-frame.
  const toolbarLift = useAnimatedStyle(() => {
    'worklet';
    return { transform: [{ translateY: -Math.max(keyboard.height.value - dockH, 0) }] };
  });

  // ── Settings sheet motion ────────────────────────────────
  // The panel slides UP from below the screen edge and slides back DOWN on
  // close, so it has to outlive `settingsOpen` for the exit — `sheetMounted`
  // is what's actually rendered, and only drops after the closing timing lands.
  // `sheetProgress`: 1 = fully off-screen below, 0 = seated.
  const [sheetMounted, setSheetMounted] = useState(false);
  const sheetProgress = useSharedValue(1);
  const sheetHeight = useSharedValue(SHEET_FALLBACK_H);
  useEffect(() => {
    if (settingsOpen) {
      setSheetMounted(true);
      sheetProgress.value = withTiming(0, { duration: 280, easing: REasing.out(REasing.cubic) });
      return;
    }
    sheetProgress.value = withTiming(1, { duration: 200, easing: REasing.in(REasing.cubic) }, (finished) => {
      'worklet';
      if (finished) runOnJS(setSheetMounted)(false);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settingsOpen]);

  // One style, two jobs: the open/close slide AND the keyboard lift (they both
  // write translateY, so they cannot be two stacked styles — the later one would
  // replace the earlier one's transform outright).
  const settingsPanelStyle = useAnimatedStyle(() => {
    'worklet';
    const lift = Math.max(keyboard.height.value - dockH, 0);
    return { transform: [{ translateY: sheetProgress.value * sheetHeight.value - lift }] };
  });
  const settingsScrimStyle = useAnimatedStyle(() => {
    'worklet';
    return { opacity: 1 - sheetProgress.value };
  });

  // Add a tag (typed or tapped), de-duped and trimmed; clears the draft.
  const addTag = (raw) => {
    const t = (raw || '').trim();
    if (!t) return;
    setTags((cur) => (cur.includes(t) ? cur : [...cur, t]));
    setTagDraft('');
  };
  const removeTag = (t) => setTags((cur) => cur.filter((x) => x !== t));

  // Existing tags not already selected, narrowed and ranked against whatever
  // is half-typed in the draft — with nothing typed this is just the full
  // tap-to-add list, exactly as before.
  //
  // Ranking, best first: an exact match, then tags STARTING with the query,
  // then tags merely containing it; ties break on where the match landed, then
  // on brevity ("2023" should beat "2023-holiday-photos" for "2023"), then
  // alphabetically so the order is stable rather than dependent on fetch order.
  const tagQuery = tagDraft.trim().toLowerCase();
  const suggestions = useMemo(() => {
    const available = (allTags || []).filter((t) => !tags.includes(t));
    if (!tagQuery) return available;
    return available
      .map((t) => {
        const at = t.toLowerCase().indexOf(tagQuery);
        if (at === -1) return null;
        const rank = t.toLowerCase() === tagQuery ? 0 : at === 0 ? 1 : 2;
        return { t, rank, at };
      })
      .filter(Boolean)
      .sort(
        (a, b) =>
          a.rank - b.rank ||
          a.at - b.at ||
          a.t.length - b.t.length ||
          a.t.localeCompare(b.t),
      )
      .map((s) => s.t);
  }, [allTags, tags, tagQuery]);

  // Offer to create only when the draft can't already be satisfied — an exact
  // hit in the suggestions, or a tag that's on the note already. Compared
  // case-insensitively so typing "Egypt" under an existing "egypt" offers the
  // existing one rather than a near-duplicate.
  const canCreateTag =
    tagQuery.length > 0 &&
    !(allTags || []).some((t) => t.toLowerCase() === tagQuery) &&
    !tags.some((t) => t.toLowerCase() === tagQuery);

  // Defined once, placed twice — it leads the row when nothing matched and
  // trails it when something did (see the render), and duplicating the markup
  // for that is how the two copies drift apart.
  const createTagChip = (
    <TouchableOpacity
      onPress={() => addTag(tagDraft)}
      activeOpacity={0.7}
      style={[styles.suggestChip, styles.createChip]}
      accessibilityLabel={`Create new tag ${tagDraft.trim()}`}
    >
      <Icon name="tag-plus" size={12} color={theme.colors.accentInk} />
      <Text style={[styles.suggestChipText, styles.createChipText]} numberOfLines={1}>
        New tag “{tagDraft.trim()}”
      </Text>
    </TouchableOpacity>
  );

  const handleSubmit = async () => {
    if (!content.trim()) return;
    setBusy(true);
    // Fold any half-typed tag still in the draft into the selection so it's
    // not silently dropped on Save.
    const finalTags = [...tags];
    const pending = tagDraft.trim();
    if (pending && !finalTags.includes(pending)) finalTags.push(pending);
    // Feedback persists as a to-do and gets the Turtle 3D + platform tags
    // (case-insensitive dedupe so we don't double-stamp).
    if (mode === 'feedback') {
      for (const t of [APP_TAGS[app], ...(app === 'turtle-app' ? [PLATFORM_TAGS[platform]] : [])]) {
        if (!finalTags.some((x) => x.toLowerCase() === t.toLowerCase())) finalTags.push(t);
      }
    }
    const type = mode === 'note' ? 'note' : 'todo';
    // mediaIds rides along for BOTH paths. An existing note has already had
    // them persisted as they landed (see commitMediaIds), so this is a no-op
    // there; a brand-new note has no id to persist against, so the create is
    // the only chance to link what was uploaded while it was being written.
    await onSubmit({
      content,
      description,
      type,
      tags: finalTags,
      mediaIds: mediaIdsRef.current,
      // Sent only when this composer was actually offering the control. Absent
      // means "leave the task's people alone" — sending [] from a participant's
      // edit, or from a plain note, would read as "take everyone off".
      ...(type === 'todo' && mayEditPeople ? { involvedUsers, readOnly } : null),
    });
    setBusy(false);
  };

  // A pushed PAGE, sliding in from the right. `overlay` keeps it IN-TREE rather
  // than in a Modal's separate native window — that's non-negotiable here,
  // because useAnimatedKeyboard cannot see the keyboard from inside a Modal, and
  // the toolbar's frame-for-frame lift depends on it.
  return (
    // swipeEnabled is off while the viewer is up for the reason EdgeSwipePage
    // documents: a left-edge drag would otherwise leak through the in-tree
    // overlay and close the whole note from under the picture.
    <EdgeSwipePage overlay visible={visible} onClose={closePage} swipeEnabled={!settingsOpen && !viewer}>
      <View style={styles.page}>
        {/* Nav bar — iOS Notes' shape: back on the left, the note's actions on
            the right. No title: the note's own first line is the title. */}
        <View style={[styles.navBar, { paddingTop: insets.top + 6 }]}>
          <TouchableOpacity
            onPress={closePage}
            hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
            style={styles.navBack}
            accessibilityRole="button"
            accessibilityLabel="Back to notes"
          >
            <Icon name="chevron-left" size={30} color={theme.colors.accentInk} />
          </TouchableOpacity>
          <View style={{ flex: 1 }} />
          {/* The pin, where the note itself is — pinning used to live only in
              the list's long press, which you cannot reach while you are
              reading the thing you want to keep at the top.

              Only for a note that EXISTS: a pin is a note id in a list of
              them, and a capture still being written has no id to put there.
              It appears the moment the note is saved and reopened. */}
          {onTogglePin && initialNote?.id ? (
            <TouchableOpacity
              onPress={onTogglePin}
              hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
              style={styles.navIconBtn}
              testID="note-pin"
              accessibilityRole="button"
              // The label says what the press will DO, not what the note is —
              // the filled glyph already carries the state for everyone else.
              accessibilityLabel={pinned ? 'Unpin from top' : 'Pin to top'}
            >
              <Icon
                name={pinned ? 'pin' : 'pin-outline'}
                size={20}
                color={pinned ? (theme.colors.accentInk) : theme.colors.textSecondary}
              />
            </TouchableOpacity>
          ) : null}
          <TouchableOpacity
            onPress={() => { tapHaptic(); Keyboard.dismiss(); setSettingsOpen(true); }}
            hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
            style={styles.navIconBtn}
            accessibilityRole="button"
            accessibilityLabel="Note settings"
          >
            <Icon name="tune-variant" size={20} color={theme.colors.textSecondary} />
          </TouchableOpacity>
          <TouchableOpacity
            onPressIn={() => impactHaptic('medium')}
            onPress={() => { Keyboard.dismiss(); handleSubmit(); }}
            disabled={busy || !content.trim()}
            style={styles.navDone}
            accessibilityRole="button"
            accessibilityLabel="Save note"
          >
            {busy
              ? <ActivityIndicator color={theme.colors.accentInk} />
              : <Text style={[styles.navDoneText, !content.trim() && styles.navDoneDisabled]}>Done</Text>}
          </TouchableOpacity>
        </View>

        {/* The paper. Two plain inputs, no boxes or labels — the first line is
            the title, everything under it is the body, exactly like iOS Notes.
            The kind chip under the title is the only chrome, so you can still
            see at a glance whether you're writing a note or a to-do. */}
        <GestureDetector gesture={doubleTap}>
          <ScrollView
            ref={scrollRef}
            style={{ flex: 1 }}
            // The bottom reserve is whatever is actually covering the page's
            // bottom edge — the floating dock when the keyboard is down, the
            // keyboard itself when it's up — plus the toolbar that rides on top
            // of it. That's what lets the last line be scrolled clear of the
            // keyboard instead of being stuck behind it.
            contentContainerStyle={[
              styles.pageBody,
              { paddingBottom: (kb.visible ? kb.height : dockH) + COMPOSER_TOOLBAR_H + 24 },
            ]}
            onContentSizeChange={keepCaretVisible}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}
            showsVerticalScrollIndicator={false}
          >
            <TouchableOpacity
              onPress={() => { tapHaptic(); Keyboard.dismiss(); setSettingsOpen(true); }}
              activeOpacity={0.7}
              style={styles.kindChip}
              accessibilityRole="button"
              accessibilityLabel={`Kind: ${mode}. Tap to change.`}
            >
              <Icon
                name={mode === 'note' ? 'text' : mode === 'feedback' ? 'message-text-outline' : 'checkbox-marked-circle-outline'}
                size={12}
                color={theme.colors.textSecondary}
              />
              <Text style={styles.kindChipText}>
                {mode === 'feedback' ? 'Feedback' : mode === 'todo' ? 'To-do' : 'Note'}
              </Text>
              {tags.length > 0 && <Text style={styles.kindChipText}>· {tags.length} tag{tags.length === 1 ? '' : 's'}</Text>}
            </TouchableOpacity>

            <AppTextInput
              ref={contentRef}
              placeholder={mode === 'note' ? 'Title' : mode === 'feedback' ? 'Feedback for Claude' : 'Buy milk'}
              placeholderTextColor={theme.colors.textPlaceholder}
              value={content}
              onChangeText={setContent}
              style={styles.titleInput}
              multiline
              scrollEnabled={false}
            />

            {/* The note's files, above the body — the same order the web
                reading pane uses, so a note opened on either surface reads the
                same way. Renders nothing for a note that carries none (and for
                a brand-new capture, which has no id to carry them under yet). */}
            <NoteAttachments
              mediaIds={mediaIds}
              theme={theme}
              isDark={isDark}
              onOpenImage={openViewer}
              onRemove={removeAttachment}
            />

            {/* Files still on their way up (and the ones that didn't make it).
                Separate from the strip above because a file with no id yet is
                not something the note can point at — it is an action in
                progress, and it reads as one. */}
            {uploads.length > 0 && (
              <View style={styles.uploadList}>
                {uploads.map((u) => (
                  <View key={u.key} style={styles.uploadRow}>
                    {u.error
                      ? <Icon name="alert-circle-outline" size={15} color={theme.colors.accentError} />
                      : <ActivityIndicator size="small" color={theme.colors.textTertiary} />}
                    <Text style={styles.uploadName} numberOfLines={1}>{u.name}</Text>
                    <Text style={[styles.uploadStatus, u.error && styles.uploadError]} numberOfLines={1}>
                      {u.error || `${u.pct}%`}
                    </Text>
                    {u.error && (
                      <TouchableOpacity
                        onPress={() => dismissUpload(u.key)}
                        hitSlop={{ top: 10, bottom: 10, left: 8, right: 10 }}
                        accessibilityRole="button"
                        accessibilityLabel={`Dismiss ${u.name}`}
                      >
                        <Icon name="close" size={15} color={theme.colors.textMuted} />
                      </TouchableOpacity>
                    )}
                  </View>
                ))}
              </View>
            )}

            {/* PREVIEW — the note as it will read, with its links live.
                A flip rather than a split view: a phone has one column, and
                showing the markup beside the result halves both. */}
            {preview ? (
              <View style={styles.bodyPreview} testID="note-body-preview">
                {description.trim() ? (
                  <MarkdownText text={description} theme={theme} style={StyleSheet.flatten(styles.bodyInput)} />
                ) : (
                  <Text style={[styles.bodyInput, { color: theme.colors.textPlaceholder }]}>
                    Nothing written yet.
                  </Text>
                )}
              </View>
            ) : (
            <AppTextInput
              placeholder="Start writing…"
              placeholderTextColor={theme.colors.textPlaceholder}
              value={description}
              onChangeText={setDescription}
              style={styles.bodyInput}
              multiline
              scrollEnabled={false}
              onFocus={() => { bodyFocusedRef.current = true; keepCaretVisible(); }}
              onBlur={() => { bodyFocusedRef.current = false; }}
              // "Is the caret at the end of the note?" — the one condition under
              // which auto-scrolling to the bottom is what the user wants.
              selection={bodySelection || undefined}
              onSelectionChange={(e) => {
                const sel = e.nativeEvent?.selection || {};
                caretAtEndRef.current = sel.start === sel.end && sel.end >= (descriptionRef.current?.length || 0);
                bodySelRef.current = { start: sel.start, end: sel.end };
                // Released once the field has taken it: a controlled
                // selection that never lets go pins the caret and the field
                // becomes impossible to type in.
                if (bodySelection) setBodySelection(null);
              }}
            />
            )}
          </ScrollView>
        </GestureDetector>

        {/* Bottom toolbar — rides the keyboard, so the dismiss key is always to
            hand while writing (the multiline inputs take Return as a newline,
            so there's no other way down). */}
        <Reanimated.View style={[styles.toolbar, { bottom: dockH }, toolbarLift]} pointerEvents="box-none">
          {/* Two doors rather than one menu: a phone has exactly two places a
              file can come from, and naming them both costs one icon and saves
              a tap. Photos is images only — see pickNotePhotos for why — and
              Files is everything else the vault will take. */}
          <TouchableOpacity
            onPress={addPhotos}
            style={styles.toolbarBtn}
            accessibilityRole="button"
            accessibilityLabel="Add photos"
          >
            <Icon name="image-outline" size={21} color={theme.colors.textSecondary} />
          </TouchableOpacity>
          <TouchableOpacity
            onPress={addFiles}
            style={styles.toolbarBtn}
            accessibilityRole="button"
            accessibilityLabel="Add files"
          >
            <Icon name="paperclip" size={20} color={theme.colors.textSecondary} />
          </TouchableOpacity>

          {/* ── RICH TEXT, AND LINKS ──────────────────────────────────────
              Mark's to-do "Hyperlink in notes". The markup has always been
              readable (notes are drawn with markdownLite now); these are so
              you do not have to know it. They act on the BODY, which is
              where a note's writing is — the title above is one line and a
              bold title is a heading nobody asked for.

              Hidden while previewing: a formatting key over a field you
              cannot see would edit text you are not looking at. */}
          {!preview && (
            <>
              <TouchableOpacity
                onPress={() => {
                  tapHaptic();
                  applyBodyEdit(wrapSelection(descriptionRef.current || '', bodySelRef.current, '**'));
                }}
                style={styles.toolbarBtn}
                accessibilityRole="button"
                accessibilityLabel="Bold"
                testID="note-bold"
              >
                <Icon name="format-bold" size={21} color={theme.colors.textSecondary} />
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() => {
                  tapHaptic();
                  applyBodyEdit(wrapSelection(descriptionRef.current || '', bodySelRef.current, '_'));
                }}
                style={styles.toolbarBtn}
                accessibilityRole="button"
                accessibilityLabel="Italic"
                testID="note-italic"
              >
                <Icon name="format-italic" size={21} color={theme.colors.textSecondary} />
              </TouchableOpacity>
              <TouchableOpacity
                onPress={onLinkKey}
                style={styles.toolbarBtn}
                accessibilityRole="button"
                accessibilityLabel="Add a link"
                testID="note-link"
              >
                <Icon name="link-variant" size={20} color={theme.colors.textSecondary} />
              </TouchableOpacity>
            </>
          )}
          <TouchableOpacity
            onPress={() => { tapHaptic(); setPreview((on) => !on); }}
            style={styles.toolbarBtn}
            accessibilityRole="button"
            accessibilityState={{ selected: preview }}
            accessibilityLabel={preview ? 'Back to writing' : 'Preview'}
            testID="note-preview"
          >
            <Icon
              name={preview ? 'pencil-outline' : 'eye-outline'}
              size={20}
              color={preview ? theme.colors.accentInk : theme.colors.textSecondary}
            />
          </TouchableOpacity>
          <View style={{ flex: 1 }} />
          <TouchableOpacity
            onPress={Keyboard.dismiss}
            style={styles.toolbarBtn}
            accessibilityRole="button"
            accessibilityLabel="Dismiss keyboard"
          >
            <Icon name="keyboard-close" size={20} color={theme.colors.textSecondary} />
          </TouchableOpacity>
        </Reanimated.View>

        {/* SETTINGS — everything that isn't the note. An in-page panel (not a
            second Modal: iOS won't show one over an open one) holding the kind
            toggle, the feedback target and the tags.

            The panel's SURFACE runs all the way to the screen's bottom edge —
            it passes under the floating dock rather than stopping short of it,
            so there's no strip of dimmed page showing between the two. Its
            CONTENT still clears the dock: the scroll body carries dockH of
            bottom padding, so the Done button never lands under the dock. */}
        {sheetMounted && (
          <View style={styles.settingsLayer} pointerEvents={settingsOpen ? 'auto' : 'none'}>
            <TouchableWithoutFeedback onPress={() => setSettingsOpen(false)} accessible={false}>
              <Reanimated.View style={[styles.settingsScrim, settingsScrimStyle]} />
            </TouchableWithoutFeedback>
            {/* Slides up/down on open/close, and rides the keyboard on the same
                shared value as the toolbar — the tag field lives in here, so
                without the lift the panel would be covered the moment you typed
                a tag. Its measured height IS the slide distance. */}
            <Reanimated.View
              style={[styles.settingsPanel, settingsPanelStyle]}
              onLayout={(e) => { sheetHeight.value = e.nativeEvent.layout.height; }}
            >
              <View style={styles.settingsHeader}>
                <Text style={styles.settingsTitle}>Note settings</Text>
                <TouchableOpacity
                  onPress={() => setSettingsOpen(false)}
                  hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                  accessibilityRole="button"
                  accessibilityLabel="Close note settings"
                >
                  <Icon name="close" size={22} color={theme.colors.textSecondary} />
                </TouchableOpacity>
              </View>
              <ScrollView
                contentContainerStyle={[styles.settingsBody, { paddingBottom: 28 + dockH }]}
                keyboardShouldPersistTaps="handled"
                showsVerticalScrollIndicator={false}
              >
          {/* Mode toggle — note / todo / feedback */}
          <View style={styles.typeToggle}>
            {[
              { key: 'note', label: 'Note', icon: 'text' },
              { key: 'todo', label: 'Todo', icon: 'checkbox-marked-circle-outline' },
              { key: 'feedback', label: 'Feedback', icon: 'message-text-outline' },
            ].map((opt) => {
              const active = mode === opt.key;
              return (
                <TouchableOpacity
                  key={opt.key}
                  onPress={() => setMode(opt.key)}
                  style={[styles.typeOpt, active && styles.typeOptActive]}
                >
                  <Icon name={opt.icon} size={14} color={active ? (inkOn(theme.colors.accent)) : theme.colors.textSecondary} />
                  <Text style={[styles.typeOptText, active && styles.typeOptTextActive]}>
                    {opt.label}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>

          {/* Feedback app — Turtle App vs Turtle 3D. Stamped as a tag so it cues
              the Claude session when the to-do is sent over. */}
          {mode === 'feedback' && (
            <View style={styles.typeToggle}>
              {[
                { key: 'turtle-app', label: 'Turtle App', icon: 'application' },
                { key: 'turtle-3d', label: 'Turtle 3D', icon: 'cube-outline' },
              ].map((opt) => {
                const active = app === opt.key;
                return (
                  <TouchableOpacity
                    key={opt.key}
                    onPress={() => setApp(opt.key)}
                    style={[styles.typeOpt, active && styles.typeOptActive]}
                  >
                    <Icon name={opt.icon} size={14} color={active ? (inkOn(theme.colors.accent)) : theme.colors.textSecondary} />
                    <Text style={[styles.typeOptText, active && styles.typeOptTextActive]}>
                      {opt.label}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>
          )}

          {/* Platform sub-selector — only for the Turtle App (web vs mobile). */}
          {mode === 'feedback' && app === 'turtle-app' && (
            <View style={styles.typeToggle}>
              {[
                { key: 'web', label: PLATFORM_TAGS.web, icon: 'web' },
                { key: 'mobile', label: PLATFORM_TAGS.mobile, icon: 'cellphone' },
              ].map((opt) => {
                const active = platform === opt.key;
                return (
                  <TouchableOpacity
                    key={opt.key}
                    onPress={() => setPlatform(opt.key)}
                    style={[styles.typeOpt, active && styles.typeOptActive]}
                  >
                    <Icon name={opt.icon} size={14} color={active ? (inkOn(theme.colors.accent)) : theme.colors.textSecondary} />
                    <Text style={[styles.typeOptText, active && styles.typeOptTextActive]}>
                      {opt.label}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>
          )}

          {/* Who else is on it. TO-DOS ONLY: a to-do written here IS a task on
              the calendar, and participants are a task's idea — reminders go
              to them, it lands on their list, and the pond notifies whoever is
              newly added. A plain note has no such row to write to.

              Hidden outright for a participant rather than shown disabled: the
              pond ignores an involvedUsers change from anyone but the owner, so
              a live-looking control here would save cleanly and do nothing. */}
          {mode === 'todo' && mayEditPeople && (
            <View style={styles.peopleBox}>
              <Text style={styles.peopleLabel}>People on this to-do</Text>
              <PeoplePicker
                selected={involvedUsers}
                onChange={setInvolvedUsers}
                // Pond members only. A GUEST is a name and a phone number that
                // rides in the task's meta and gets its reminder as a text —
                // real, but it belongs with the reminder settings that make it
                // mean anything, and those live on the calendar's form.
                allowGuests={false}
              />
              {/* The owner's opt-out, and only worth showing once somebody is
                  actually on it — a lock on a to-do nobody shares is a control
                  that cannot do anything.

                  Phrased as what it TAKES AWAY rather than as "read only":
                  the default is that the people on a to-do work on it, so the
                  switch is the exception and should read like one. */}
              {involvedUsers.length > 0 && (
                <TouchableOpacity
                  onPress={() => { tapHaptic(); setReadOnly((v) => !v); }}
                  activeOpacity={0.75}
                  style={styles.lockRow}
                  accessibilityRole="switch"
                  accessibilityState={{ checked: readOnly }}
                  accessibilityLabel="Only I can edit this to-do"
                >
                  <Icon
                    name={readOnly ? 'lock-outline' : 'lock-open-variant-outline'}
                    size={16}
                    color={readOnly ? theme.colors.accentInk : theme.colors.textTertiary}
                  />
                  <Text style={styles.lockText} numberOfLines={2}>
                    {readOnly
                      ? 'Only you can edit this — they can still see and tick it'
                      : 'They can edit this to-do'}
                  </Text>
                </TouchableOpacity>
              )}
            </View>
          )}

          {/* Tags — selected chips + inline new-tag input, then a row of the
              existing tags to tap and add. */}
          <View style={styles.tagBox}>
            <View style={styles.tagChipsWrap}>
              {tags.map((t) => (
                <TouchableOpacity
                  key={t}
                  onPress={() => removeTag(t)}
                  activeOpacity={0.7}
                  style={styles.selectedTag}
                  accessibilityLabel={`Remove tag ${t}`}
                >
                  <Text style={styles.selectedTagText} numberOfLines={1}>{t}</Text>
                  <Icon name="close" size={12} color={isDark ? '#93c5fd' : '#1d4ed8'} />
                </TouchableOpacity>
              ))}
              <AppTextInput
                placeholder={tags.length ? 'Add tag' : 'Tags'}
                placeholderTextColor={theme.colors.textPlaceholder}
                value={tagDraft}
                // A trailing comma commits the tag (matches the old comma
                // convention); otherwise it's just the in-progress draft.
                onChangeText={(text) => (text.endsWith(',') ? addTag(text.slice(0, -1)) : setTagDraft(text))}
                onSubmitEditing={() => addTag(tagDraft)}
                style={styles.tagInput}
                autoCapitalize="none"
                returnKeyType="done"
                // Keep focus after committing so several tags can be added in
                // a row without re-tapping the field.
                blurOnSubmit={false}
              />
            </View>

            {(suggestions.length > 0 || canCreateTag) && (
              <>
                <Text style={styles.tagSuggestLabel}>
                  {!tagQuery
                    ? 'Existing tags'
                    : suggestions.length
                    ? 'Matches'
                    : 'No matching tag'}
                </Text>
                <ScrollView
                  horizontal
                  nestedScrollEnabled
                  showsHorizontalScrollIndicator={false}
                  keyboardShouldPersistTaps="handled"
                  contentContainerStyle={styles.tagSuggestRow}
                >
                  {/* Create leads ONLY when nothing matched. With matches
                      present the best one has to be leftmost — that's the whole
                      point of ranking them — so create moves to the tail, still
                      one tap away. It vanishes entirely on an exact hit, so the
                      same keystrokes can't yield two near-identical tags. */}
                  {canCreateTag && suggestions.length === 0 && createTagChip}
                  {suggestions.map((t) => (
                    <TouchableOpacity
                      key={t}
                      onPress={() => addTag(t)}
                      activeOpacity={0.7}
                      style={styles.suggestChip}
                      accessibilityLabel={`Add tag ${t}`}
                    >
                      <Icon name="plus" size={12} color={theme.colors.textMuted} />
                      <Text style={styles.suggestChipText} numberOfLines={1}>{t}</Text>
                    </TouchableOpacity>
                  ))}
                  {canCreateTag && suggestions.length > 0 && createTagChip}
                </ScrollView>
              </>
            )}
          </View>

          {/* No Save here — the page's nav bar owns it, so the settings panel
              is purely "how is this note filed" and closing it returns you to
              the writing surface with the choice already applied. */}
          <TouchableOpacity
            onPress={() => setSettingsOpen(false)}
            style={styles.settingsDone}
            accessibilityRole="button"
            accessibilityLabel="Apply settings"
          >
            <Text style={styles.settingsDoneText}>Done</Text>
          </TouchableOpacity>
              </ScrollView>
            </Reanimated.View>
          </View>
        )}

        {/* The image viewer — last child of the PAGE, so it paints over the
            paper, the toolbar and the settings layer alike. It takes URLs and
            nothing else, so opening a note's screenshot never loads the vault,
            never leaves the Notes tab, and works for media the gallery has
            never paged in. */}
        <AttachmentViewer
          visible={!!viewer}
          images={viewer?.images || []}
          index={viewer?.index || 0}
          onClose={closeViewer}
        />
      </View>
    </EdgeSwipePage>
  );
}

const composerStyles = (theme, isDark) => StyleSheet.create({
  // The pushed page. EdgeSwipePage supplies the slide + the swipe-back; this is
  // just its opaque contents.
  page: { flex: 1, backgroundColor: theme.colors.background },
  // iOS Notes' nav bar: back on the left, actions on the right, no title.
  navBar: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 8,
    paddingBottom: 6,
    gap: 4,
  },
  navBack: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
  navIconBtn: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
  navDone: { paddingHorizontal: 10, paddingVertical: 6, minWidth: 56, alignItems: 'flex-end' },
  navDoneText: { fontSize: 16, fontWeight: '700', color: theme.colors.accentInk },
  navDoneDisabled: { color: theme.colors.textMuted },
  // The paper. Generous side margins and no field chrome — the inputs ARE the
  // page, the way a note looks in iOS Notes.
  // paddingBottom is supplied inline — it tracks the keyboard (see the ScrollView).
  pageBody: { paddingHorizontal: 20, paddingTop: 4 },
  // The one bit of chrome on the paper: what this note will be filed as. Tapping
  // it is a second door into the settings panel.
  kindChip: {
    flexDirection: 'row', alignItems: 'center', gap: 5, alignSelf: 'flex-start',
    paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999,
    backgroundColor: theme.colors.surfaceElevated,
    marginBottom: 10,
    ...depth(theme, 'control'),
  },
  kindChipText: { fontSize: 11, fontWeight: '600', color: theme.colors.textSecondary },
  titleInput: {
    fontSize: 26, fontWeight: '700', lineHeight: 32,
    color: theme.colors.textPrimary,
    padding: 0, marginBottom: 8,
  },
  // The preview stands in the body field's place, so it has to take the same
  // room — a flip that changed the sheet's height would be a flip that moved
  // everything under it.
  bodyPreview: { minHeight: 90, paddingTop: 4 },
  bodyInput: {
    fontSize: 17, lineHeight: 24,
    color: theme.colors.textPrimary,
    padding: 0, minHeight: 200,
  },
  // Rides the keyboard; parked at the page's bottom edge when it's down.
  toolbar: {
    position: 'absolute', left: 0, right: 0, bottom: 0,
    flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end',
    paddingHorizontal: 16, paddingVertical: 10,
    borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.colors.border,
    backgroundColor: theme.colors.background,
  },
  toolbarBtn: { width: 40, height: 34, alignItems: 'center', justifyContent: 'center' },
  // Files on their way into the vault. A row per file, above the body.
  uploadList: { gap: 6, marginBottom: 14 },
  uploadRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 10,
    backgroundColor: theme.colors.surfaceElevated,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: theme.colors.border,
  },
  // flexShrink + one line: a long filename ellipsizes instead of pushing the
  // percentage off the row's right edge.
  uploadName: { flex: 1, flexShrink: 1, fontSize: 13, color: theme.colors.textSecondary },
  uploadStatus: { fontSize: 12, fontWeight: '600', color: theme.colors.textTertiary, flexShrink: 1 },
  uploadError: { color: theme.colors.accentError },
  // Settings — an in-page layer, not a Modal (iOS won't present one over the
  // page's own). Scrim + a card anchored to the bottom.
  settingsLayer: { ...StyleSheet.absoluteFillObject, justifyContent: 'flex-end', zIndex: 20 },
  // The scrim covers the WHOLE layer including the dock strip the panel leaves
  // clear, so tapping anywhere off the panel still dismisses it.
  settingsScrim: { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(0,0,0,0.45)' },
  settingsPanel: {
    maxHeight: '82%',
    // Bottom-anchored sheet: square at the bottom because that edge IS the
    // screen's edge (the surface runs under the floating dock), rounded on top.
    backgroundColor: theme.colors.background,
    borderTopLeftRadius: 20, borderTopRightRadius: 20,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderLeftWidth: StyleSheet.hairlineWidth,
    borderRightWidth: StyleSheet.hairlineWidth,
    borderColor: theme.colors.border,
    paddingTop: 14,
  },
  settingsHeader: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: 20, paddingBottom: 12,
  },
  settingsTitle: { fontSize: 17, fontWeight: '700', color: theme.colors.textPrimary },
  settingsBody: { paddingHorizontal: 20, paddingBottom: 28 },
  settingsDone: {
    marginTop: 18, alignSelf: 'stretch', alignItems: 'center',
    paddingVertical: 13, borderRadius: 14,
    backgroundColor: theme.colors.accent || theme.colors.accentInfo,
  },
  settingsDoneText: { fontSize: 15, fontWeight: '800', color: inkOn(theme.colors.accent) },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 14,
  },
  title: {
    fontSize: 18,
    fontWeight: '700',
    color: theme.colors.textPrimary,
  },
  typeToggle: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 14,
  },
  typeOpt: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 100,
    backgroundColor: theme.colors.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: theme.colors.border,
    ...depth(theme, 'control'),
  },
  typeOptActive: {
    backgroundColor: theme.colors.accent,
    borderColor: theme.colors.accent,
  },
  typeOptText: {
    fontSize: 13,
    fontWeight: '500',
    color: theme.colors.textSecondary,
  },
  typeOptTextActive: {
    color: inkOn(theme.colors.accent),
    fontWeight: '600',
  },
  input: {
    backgroundColor: theme.colors.surface,
    color: theme.colors.textPrimary,
    fontSize: 15,
    padding: 12,
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: theme.colors.border,
    marginBottom: 10,
    minHeight: 44,
    ...depth(theme, 'control'),
  },
  inputDescription: { minHeight: 60 },
  // Scrollable body content — a hair of bottom padding so the Save row doesn't
  // sit flush against the sheet's bottom edge when the note is short.
  scrollBody: { paddingBottom: 4 },
  // Tag editor — a bordered box holding the selected-tag chips + the inline
  // new-tag input, with the existing-tag suggestions scrolling underneath.
  // Same box as the tags below it — two settings of the same rank, so they read
  // as a pair rather than as one setting and one feature.
  peopleBox: {
    backgroundColor: theme.colors.surface,
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: theme.colors.border,
    paddingHorizontal: 10,
    paddingVertical: 8,
    marginBottom: 10,
    ...depth(theme, 'card'),
  },
  lockRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 8,
    paddingTop: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: theme.colors.border,
  },
  lockText: { flex: 1, fontSize: 12, color: theme.colors.textSecondary },
  peopleLabel: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.4,
    textTransform: 'uppercase',
    color: theme.colors.textTertiary,
    marginBottom: 6,
  },
  tagBox: {
    backgroundColor: theme.colors.surface,
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: theme.colors.border,
    paddingHorizontal: 10,
    paddingVertical: 8,
    marginBottom: 10,
    ...depth(theme, 'card'),
  },
  tagChipsWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 6,
    minHeight: 28,
  },
  selectedTag: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
    backgroundColor: isDark ? 'rgba(96,165,250,0.16)' : 'rgba(59,130,246,0.12)',
    maxWidth: 160,
  },
  selectedTagText: {
    fontSize: 12,
    fontWeight: '500',
    color: isDark ? '#93c5fd' : '#1d4ed8',
    letterSpacing: 0.2,
  },
  tagInput: {
    flexGrow: 1,
    flexShrink: 1,
    minWidth: 90,
    fontSize: 14,
    color: theme.colors.textPrimary,
    paddingVertical: 2,
  },
  tagSuggestLabel: {
    fontSize: 10,
    fontWeight: '600',
    color: theme.colors.textMuted,
    letterSpacing: 0.4,
    textTransform: 'uppercase',
    marginTop: 10,
    marginBottom: 6,
  },
  tagSuggestRow: {
    flexDirection: 'row',
    gap: 8,
    paddingRight: 4,
  },
  suggestChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 100,
    backgroundColor: theme.colors.surfaceElevated,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: theme.colors.border,
    maxWidth: 160,
    ...depth(theme, 'raised'),
  },
  suggestChipText: {
    fontSize: 12,
    fontWeight: '500',
    color: theme.colors.textSecondary,
  },
  // The create-a-tag chip. Same shape as a suggestion so the row reads as one
  // list, but accent-tinted because it's the one chip that WRITES a new tag
  // rather than picking an existing one.
  // Border and text only — no tinted fill. `accent` is the user's configurable
  // Highlight colour, so a hardcoded rgba wash would drift out of step the
  // moment they change it; the surrounding chip fill still applies.
  createChip: {
    borderColor: theme.colors.accent || theme.colors.accentInfo,
    maxWidth: 200,
  },
  createChipText: {
    color: theme.colors.accentInk,
    fontWeight: '600',
  },
  submitRow: { marginTop: 6, flexDirection: 'row', justifyContent: 'flex-end', alignItems: 'center', gap: 8 },
  dismissBtn: {
    paddingHorizontal: 10,
    paddingVertical: 10,
    borderRadius: 100,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: theme.colors.border,
  },
  // The composer's Save key and the compose FAB below are the app's own action
  // colour, not a success state — they take the highlight colour, and their ink
  // is derived from it so a pale accent still carries a legible label.
  submit: {
    paddingHorizontal: 20,
    paddingVertical: 10,
    borderRadius: 100,
    backgroundColor: theme.colors.accent,
  },
  submitDisabled: {
    opacity: 0.4,
  },
  submitText: {
    color: inkOn(theme.colors.accent),
    fontSize: 14,
    fontWeight: '700',
    letterSpacing: 0.2,
  },
});

// ── Time helper ─────────────────────────────────────────────
function formatRelativeTime(ms) {
  if (typeof ms !== 'number') return '';
  const delta = Date.now() - ms;
  if (delta < 60_000) return 'just now';
  const min = Math.floor(delta / 60_000);
  if (min < 60) return `${min}m ago`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}h ago`;
  const day = Math.floor(hr / 24);
  if (day < 7) return `${day}d ago`;
  return new Date(ms).toLocaleDateString();
}

// ── Outer styles ────────────────────────────────────────────
const createStyles = (theme, isDark) => StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: theme.colors.background,
  },
  /**
   * The page the notes are written on.
   *
   * LIGHTER than the page in light mode — which is the one direction this
   * palette has no token for, because every named surface here is DARKER
   * than the background (see LIGHT_THEME: #EEECE9, #E7E5E2 …). The theme's
   * own note says a white-card system would be a different design system
   * and would land on every surface at once; this is deliberately not that
   * — one near-white panel, on one screen, with no shadow, so nothing else
   * has to be re-tuned around it.
   *
   * In DARK mode the direction is already available and already named:
   * `surface` is a lit rung above the black page, so the same intent — a
   * reading surface standing off the page — costs no new colour there.
   *
   * Square at the bottom on purpose: the list runs under the floating dock
   * and a rounded foot would be a corner nobody ever sees, cutting the
   * final row short for it.
   */
  readingPanel: {
    flex: 1,
    marginHorizontal: 10,
    borderTopLeftRadius: PANEL_RADIUS,
    borderTopRightRadius: PANEL_RADIUS,
    overflow: 'hidden',
    backgroundColor: PANEL_SURFACE(theme, isDark),
  },
  // The groove between two notes. A View whose ONLY job is to be the two
  // hairlines insetRule draws — it takes no height of its own, because the
  // borders already give it exactly the height it should have.
  //
  // It sits inside the list's own padding, so it already runs exactly the width
  // of the written lines — margin of its own would pull it in from the text it
  // separates and read as a frame around the list rather than a score in the
  // page.
  noteSeparator: {
    ...insetRule(theme),
  },
  headerGradient: {
    position: 'absolute',
    top: 0, left: 0, right: 0,
    height: 200,
  },
  // ONE row: the title-as-key, its count, then the search and filter keys hard
  // right. Centred, not baseline-aligned — the keys are 36pt boxes now, and a
  // baseline row hangs them off the title's feet.
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    // 16px matches the note rows so the title isn't over-indented.
    paddingHorizontal: 16,
    // The keys are 36pt tall and set the row's height; 8 either side is what
    // keeps the title clear of the rule without the band reading as a gap.
    paddingTop: 8,
    paddingBottom: 8,
    gap: 6,
  },
  // The app's one separator, under every screen header (STYLE-RULES §1). Its
  // own element because it is TWO lines — see `insetRule`.
  headerRule: insetRule(theme),
  // ── The tabs ──────────────────────────────────────────────────────────
  // The planner's control (screens/TasksScreen/index), three segments wide.
  // Mark, 2026-11-18: the same underline, translation, active animation and
  // style — so these are its measurements, not a second set that looks near
  // enough.
  tabTrack: {
    paddingHorizontal: 16,
    height: 40,
    flexDirection: 'row',
    alignItems: 'stretch',
    position: 'relative',
    // The breath between the underline and the groove below it. The planner
    // carries the same 10 on its tab scroller; without it the bar and the
    // rule sit on top of each other and the header reads as one thick line.
    marginBottom: 10,
  },
  tabUnderline: {
    position: 'absolute',
    bottom: 0,
    // ONE POINT wide, scaled to the live tab. Square, and not as a
    // compromise: scaleX on a rounded bar stretches the caps into a lens.
    //
    // left:0, NOT the track's padding: a tab's measured `x` already includes
    // the container's padding (Yoga gives a child's layout.x from the
    // parent's border box), so adding it again would park the bar one margin
    // to the right of the tab it belongs under.
    left: 0,
    width: 1,
    height: 2.5,
    transformOrigin: 'left',
    // THE highlight, not the ink: the bar is the one thing here that says
    // which page you are on, and the accent is what says 'active' everywhere
    // else in the app.
    backgroundColor: theme.colors.accent || theme.colors.accentInfo,
  },
  // Sized to its own content, with the gap AFTER it. The gap is the only
  // thing separating two tabs, so it does all the work of telling them apart.
  tabSeg: { justifyContent: 'center', alignItems: 'center', marginRight: 30, zIndex: 1 },
  tabSegLast: { marginRight: 0 },
  tabSegRow: {
    flexDirection: 'row',
    alignItems: 'center',
    // Tighter than the gap BETWEEN tabs, by a wide margin: an icon and its
    // word have to read as one thing, or the eye counts six items in the row
    // instead of three.
    gap: 4,
  },
  tabSegRowActive: { position: 'absolute' },
  tabSegText: { fontSize: 13, letterSpacing: 0 },
  tabSegTextActive: { fontWeight: '700', color: theme.colors.textPrimary },
  // The SAME ink as the active label — the opacity above is what separates
  // them. A second, dimmer colour under a 60% opacity compounds into a smudge.
  tabSegTextInactive: { fontWeight: '500', color: theme.colors.textPrimary },
  // The title AS a key: the label and its disclosure on one line. It SHRINKS
  // (rather than flexing) so the count stays beside the words instead of being
  // pushed to the far edge — but a long topic still ellipsizes rather than
  // shoving a control off the screen (STYLE-RULES §2).
  headerTitleKey: {
    flexShrink: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
  },
  // The app's screen title (utils/headerType) — Notes was the size every other
  // header has come to match, so it reads from the token rather than being it.
  // The two WEIGHTS are the Planner's: the constant half strong, the half that
  // varies (the active filters) hairline-thin.
  title: {
    flexShrink: 1,
    ...SCREEN_TITLE,
    color: theme.colors.textPrimary,
  },
  titleStrong: { fontWeight: '700' },
  titleScope: { fontWeight: '200', color: theme.colors.textSecondary },
  titleCount: {
    fontSize: 14,
    fontWeight: '500',
    color: theme.colors.textMuted,
    fontVariant: ['tabular-nums'],
  },
  // The two header keys — search and filter. The Planner's exactly, down to the
  // lit state: a key that is holding something inverts rather than tinting.
  headerKey: {
    width: 36,
    height: 36,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerKeyLit: {
    backgroundColor: theme.colors.textPrimary,
  },
  headerFilterBadge: {
    position: 'absolute',
    top: -2,
    right: -2,
    backgroundColor: theme.colors.accentError,
    borderRadius: 9,
    minWidth: 16,
    height: 16,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 3,
  },
  headerFilterBadgeText: {
    color: '#FFFFFF',
    fontSize: 10,
    fontWeight: 'bold',
  },
  searchBar: { flexDirection: 'row', alignItems: 'center', gap: 8, marginHorizontal: 16, marginTop: 8, marginBottom: 2, paddingHorizontal: 12, height: 40, borderRadius: 12, borderWidth: 1 },
  searchInput: { flex: 1, fontSize: 15, paddingVertical: 0 },
  // The active filters, and only them. Drawn at all only when one is on, so an
  // unfiltered list gives the whole band back to the notes — which is most of
  // what removing the two rails was for.
  activeFiltersBar: {
    paddingTop: 12,
  },
  activeFiltersTrack: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 16,
  },
  // 14, not 16: the reading panel is inset 10 from the page, so the written
  // line would otherwise start 26 in and the header above it at 16.
  list: {
    paddingHorizontal: 14,
    // The gap between the chrome and the first card. It used to come from the
    // topic rail's bottom padding; with the rails gone the list has to carry
    // its own, or an unfiltered timeline starts flush against the rule.
    paddingTop: 12,
    paddingBottom: 100,
  },
  // What the Todos tab is for, said once at the top of it.
  inboxLine: {
    fontSize: 11.5,
    fontWeight: '600',
    color: theme.colors.textTertiary,
    paddingBottom: 10,
    paddingHorizontal: 2,
  },
  // Spinner shown while the next page of notes is in flight.
  listFooter: {
    paddingVertical: 18,
    alignItems: 'center',
  },
  // Wraps the header chrome when it rides as the list's ListHeaderComponent.
  // The list's contentContainer adds 16px horizontal padding to every child
  // (header included); this negative margin cancels it so the banner / pill /
  // rail span edge-to-edge and their own paddings position exactly as they did
  // when the chrome was a fixed overlay.
  // The negative margin here used to cancel the list's paddingHorizontal:16
  // back out, because the chrome rode inside the list as its header. It is a
  // direct child of the screen now, so it must not pull itself off the edges —
  // its own rows carry their insets.
  chrome: {},
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 24,
    gap: 12,
  },
  emptyTitle: {
    fontSize: 15,
    fontWeight: '600',
    color: theme.colors.textSecondary,
  },
  emptyHint: {
    fontSize: 12,
    color: theme.colors.textMuted,
    textAlign: 'center',
    lineHeight: 18,
  },
  errorText: {
    fontSize: 13,
    color: theme.colors.accentError,
    textAlign: 'center',
  },
  retryBtn: {
    marginTop: 6,
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 100,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: theme.colors.border,
  },
  retryBtnText: {
    fontSize: 13,
    color: theme.colors.textSecondary,
    fontWeight: '500',
  },
  fab: {
    position: 'absolute',
    right: 18,
    bottom: 24,
    width: 56,
    height: 56,
    borderRadius: 28,
    // The one big round key on the page: the app's own colour, not a green that
    // reads as "done" on a button that CREATES something.
    backgroundColor: theme.colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: isDark ? 0.5 : 0.18,
    shadowRadius: 8,
    elevation: 6,
  },
});
