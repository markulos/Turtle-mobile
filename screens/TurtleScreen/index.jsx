import React, { useState, useCallback, useEffect, useRef, useMemo } from 'react';
import {
  Animated,
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  ScrollView,
  Platform,
  Pressable,
  Keyboard,
  Modal,
  LayoutAnimation,
  UIManager,
  Share,
  Alert,
  ActivityIndicator,
  Vibration,
  useWindowDimensions,
} from 'react-native';
import { depth, insetRule } from '../../utils/surfaceDepth';
import AppTextInput from '../../components/AppTextInput';
import Reanimated, {
  useAnimatedStyle,
  useSharedValue,
} from 'react-native-reanimated';
import { keyboardLift, useKeyboardFrame } from '../../utils/keyboardMotion';
import { Image } from 'expo-image';
import * as ImagePicker from 'expo-image-picker';
import * as ImageManipulator from 'expo-image-manipulator';
// `/legacy`: the same entry point the vault's download paths use. The new
// filesystem API is a different shape, and one screen disagreeing with the
// rest about which one it means is how you get a working build and a crash on
// the one code path nobody opened.
import * as FileSystem from 'expo-file-system/legacy';
import * as Contacts from 'expo-contacts';
import * as Haptics from 'expo-haptics';
// NOTE: expo-clipboard is resolved lazily at call time (see copyInviteLink) — it
// ships a native module that only exists in a dev build compiled after the dep
// was added, so a static top-level import crashes older binaries on load.
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { FlashList } from '@shopify/flash-list';
import { BlurView } from 'expo-blur';
import DownWash from '../../components/DownWash';
import { frostBorderColor, FROST_OVERLAP, blurProps, frostOverlayColor } from '../../utils/frostedChat';
import { tapHaptic, impactHaptic, notifyHaptic } from '../../utils/haptics';
import { dockOccupied } from '../../components/tabBarLayout';
import { useDockInset } from '../../utils/focusChromeShare';
import { bothRefs, useFrontHeader, useSlidingChatHeader } from '../../utils/slidingHeader';
import { useRestAtNewest } from '../../utils/restAtNewest';
import { useMusicBall } from '../../context/MusicBallContext';

/**
 * The composer's own side inset — `inputArea`'s marginHorizontal, named so
 * the rect published to the music ball and the card it describes cannot
 * drift apart. See the `onLayout` on `composer-card`.
 */
const COMPOSER_SIDE_INSET = 10;
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import { useTheme } from '../../context/ThemeContext';
import { accentFrostInk, inkOn } from '../../utils/accentColor';
import { useServer } from '../../context/ServerContext';
import { useAuth } from '../../context/AuthContext';
import AnimalAvatar from '../../components/AnimalAvatar';
import { CLAUDE_MARK_LEVEL, CLAUDE_MARK_NIGHT, ledgeOffset } from '../../components/ClaudeTurtleMark';
import ClaudeTurtleBuddy, { TYPING_LINGER_MS } from '../../components/ClaudeTurtleBuddy';
import Grain from '../../components/Grain';
import { navBlockSurface } from '../../components/navSurface';
import TypingIndicator from '../../components/TypingIndicator';
import MarkdownText from '../../components/MarkdownText';
import CopyKey from '../../components/CopyKey';
import { generatedName } from '../../utils/avatar';
import { useMyAvatarAnimal } from '../../utils/avatarChoice';
import { useCommandBus } from '../../context/CommandBusContext';
import { useOpenTarget } from '../../context/OpenTargetContext';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import { sendOrQueue } from '../../services/offlineQueue';
import VaultOverlay from './components/VaultOverlay';
import FocusLogMessage from './components/FocusLogMessage';
import ChatJumpKey from './components/ChatJumpKey';
import { createLiveValue } from '../../utils/liveValue';
import { chatRowShape } from '../../utils/chatRowShape';
import PomodoroSettings from './components/PomodoroSettings';
import MediaGallery from './components/MediaGallery';
import MediaLightbox from '../../components/MediaLightbox';
import VaultImagePicker from './components/VaultImagePicker';
import { usePomodoroSocket } from './hooks/usePomodoroSocket';
import {
  activeIdentity, endedIdentity, focusLogLine, focusNavParams, isFreshEnd, withoutFocusLogs,
} from '../../utils/focusLog';
import useFocusPlan from '../../utils/useFocusPlan';
import { useClaudeSession } from './hooks/useClaudeSession';
import { useTerminalSession } from './hooks/useTerminalSession';
import ClaudeConsole, { CONSOLE_FADE_MS, MIN_PANEL_HEIGHT, COMPACT_MAX_HEIGHT } from './components/ClaudeConsole';
import ClaudeBackdrop from './components/ClaudeBackdrop';
import ClaudeSessionControls from './components/ClaudeSessionControls';
import TerminalConsole from './components/TerminalConsole';
import { useScreenInsets } from '../../utils/focusChromeShare';
import FriendCard from './components/FriendCard';
import EdgeSwipePage from './components/EdgeSwipePage';
import ConversationsOverlay from './components/ConversationsOverlay';
import GlobalSearchPage from './components/GlobalSearchPage';
import ChatComposer from '../../components/ChatComposer';
import SentRise from '../../components/SentRise';
import { justMade } from '../../utils/sentMotion';
import LinkDesktop from './components/LinkDesktop';
import ErrorBoundary from '../../components/ErrorBoundary';
import ApiProposalCard from '../../components/ApiProposalCard';
import { readProposal, requestPath, summarise } from '../../utils/apiProposal';
import { CHAT_TIMEOUT_MS } from '../../utils/chatTimeout';
import { stopPrompt } from '../../utils/claudeStopPrompt';
import ChatBlocks from '../../components/ChatBlocks';
import { blocksCoverProposal, drawableBlocks } from '../../utils/chatBlocks';
// SettingsScreen used to be its own tab. We surface it from inside
// the Turtle page now via the top-right gear icon — the tab bar
// shed a slot, and Settings reads more like a "preferences sheet"
// of the Turtle home than a peer destination.
import SettingsScreen from '../SettingsScreen';
import { SCROLL_INDICATOR } from '../../utils/scrollIndicator';
import { displayPath } from '../../utils/mediaDisplay';

const turtleIcon = require('../../assets/turtle-icon.png');
// The startup/brand turtle logo, reused as an extremely faint watermark behind
// the chat (WhatsApp-style background). Tinted to the theme's text colour so it
// reads as a subtle silhouette on both light and dark backgrounds.
const turtleLogo = require('../../assets/turtle-logo.png');

// A short confirm-buzz. Prefers an expo-haptics impact (a crisp tap); falls back
// to the always-available RN Vibration so it still buzzes on any build/device.
// Never throws — a missing haptics module or vibrator must not break the gesture.
function confirmBuzz() {
  try {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {
      try { Vibration.vibrate(20); } catch (e) { /* no vibrator */ }
    });
  } catch (e) {
    try { Vibration.vibrate(20); } catch (e2) { /* no vibrator */ }
  }
}

// Enable LayoutAnimation on Android so the chat's bottom inset eases smoothly
// when the bottom dock resizes (e.g. the Claude console expanding/collapsing)
// instead of snapping. (ClaudeConsole enables this too; the call is idempotent.)
if (Platform.OS === 'android' && UIManager.setLayoutAnimationEnabledExperimental) {
  UIManager.setLayoutAnimationEnabledExperimental(true);
}

// Regex to match /vault command (with optional quoted password)
const VAULT_COMMAND_REGEX = /^\/vault(?:\s+"([^"]*)")?$/;

// How many images one Claude turn may carry from the composer. Matches the
// server's own cap on `claude:input` — the socket refuses a payload over 12 MB
// outright, and eight 1568px JPEGs sit comfortably under that. Enforced here
// too so the user is stopped at the picker rather than by a dropped message.
const MAX_COMPOSER_IMAGES = 8;

// Default durations (in minutes)
const DEFAULT_FOCUS_MINUTES = 25;
const DEFAULT_BREAK_MINUTES = 5;

const HEADER_HEIGHT = 60;
const DEBUG_TOGGLE_HEIGHT = 44;
// SEED for the chat header's content-row height (below the safe-area inset).
// The real value is MEASURED at runtime (chatHeaderH) and is what everything
// keys off — this is only the first-frame guess before onLayout lands. It used
// to be the authority, which meant any over-estimate became permanent dead space
// under the header: the gap above the Claude console read wider than the one
// below it, even though both are one PANEL_GAP by construction.
const CHAT_HEADER_BAR_HEIGHT = 68; // top pad 10 + row 44 + bottom pad 14
// A "swift pull down" on the transcript: at least this far, at least this fast
// (points per millisecond — a flick, not a scroll).
// Claude's mark where it hangs over the header's inner ridge: wide enough to
// read as a face with two hands, small enough to clear the row above it.
// How wide Claude's mark is drawn in the header. It shares the corner with
// nothing now (the brand turtle stands down for it), so it is sized to the
// corner rather than to the gap beside something else — 44 was what fitted
// UNDER the turtle, and at that width the drawing read as a squiggle.
// The art is ~2.3:1, so this is about 35pt tall: a touch over half of it
// above the ridge, the fingers draped below.
const CLAUDE_PEEK_WIDTH = 80;

// The header's own bottom padding — the gap between the identity row and the
// header's edge rule. Named because it is the same in and out of a Claude
// session: the header is one row either way, so the line under the title is
// in one place whether a session is open or not.
const HEADER_PAD_BOTTOM = 14;
// …and its top padding, under the status bar. The title, the ridge and
// Claude's mark all sit this much lower than the safe-area edge: without it
// the mark's head stood right against the clock. The same in and out of a
// session, so nothing on the header moves when one starts.
const HEADER_PAD_TOP = 10;

// THE RIDGE — the rule Claude's mark hangs over in a session. One point, in a
// text tone: at hairline weight in the accent-tinted `border` colour it was
// drawn and could not be seen on a phone at all (Mark's screenshot,
// 2026-11-15, shows a header with no line in it).
const CLAUDE_RIDGE_WEIGHT = 1;
// Air between the title and the ridge either side of it. The rule stops short
// of the words and picks up again after them — it never runs through them.
const CLAUDE_RIDGE_GAP = 8;
// The header's gutter and the identity bar's own inset: what the ridge has to
// undo to reach the screen's edges. Named because three styles depend on them.
const HEADER_GUTTER = 12;
const IDENTITY_INSET = 4;
// One row height, session or not. Out of a session the search key (44pt) set
// it; in one nothing did, so the row shrank to its text and everything hung
// off it — the title, the seam under it — sat a few points higher than it
// does outside a session.
const HEADER_ROW_MIN_HEIGHT = 44;
/**
 * A local message's id. Module scope because three different places in this
 * screen need one — two of them had their own identical copy, and the third
 * (the line a finished focus block leaves) found neither of them in scope.
 */
const generateId = () => (Date.now() + Math.random()).toString();
const SWIFT_PULL_MIN_DY = 48;
const SWIFT_PULL_MIN_SPEED = 1.2;
// (The chat header's blur bands + fade-out scrim are gone: the header is OPAQUE
// now, so there is nothing behind it to frost and no fade to describe. Its
// depth comes from an accent wash, a gloss and a drop shadow — see the render
// site and styles.chatHeader / headerEdge.)
// Frozen at module scope: FlashList treats this as layout configuration, and an
// object literal in the render body hands it a new identity on EVERY render of
// this screen — which includes every keystroke in the composer and every frame
// the dock settles after the keyboard opens.
const CHAT_MAINTAIN_POSITION = {
  startRenderingFromBottom: true,
  autoscrollToBottomThreshold: 0.2,
};

// Format a completion epoch (ms) for the "finished" banner. Same-day shows just
// the clock time ("3:45 PM"); an older completion (e.g. finished while the app
// was closed) also shows the date so the timestamp isn't misleading.
function formatFinishedAt(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  const now = new Date();
  const time = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const sameDay = d.toDateString() === now.toDateString();
  return sameDay ? time : `${d.toLocaleDateString([], { month: 'short', day: 'numeric' })} ${time}`;
}

// Claude models offered by the composer's long-press picker. `value` is the
// CLI `--model` alias (or null for the server/CLI default); aliases resolve to
// the latest of each tier server-side, so nothing here needs version bumps.
const CLAUDE_MODELS = [
  { value: null, label: 'Default', sub: "Server's configured model" },
  { value: 'opus', label: 'Opus', sub: 'Most capable' },
  { value: 'sonnet', label: 'Sonnet', sub: 'Balanced' },
  { value: 'haiku', label: 'Haiku', sub: 'Fastest' },
];

export default function TurtleScreen() {
  const {
    theme,
    // The dock's own three, so the composer lands on whatever the nav bar
    // landed on and keeps tracking it (components/navSurface), and the one
    // grain slider that dusts every textured surface in the app.
    dockTheme: dockThemeKey, dockStyle, dockColor, grain,
  } = useTheme();
  const { height: windowHeight, width: windowWidth } = useWindowDimensions();
  const { api, isConnected, getBaseUrl, serverIP } = useServer();
  // Identity for the header bar: the server profile's name/avatar when set,
  // otherwise the deterministic animal name + silhouette (see utils/avatar), so
  // the bar is never blank and never needs an upload. Declared AFTER useServer —
  // it reads api/getBaseUrl.
  const [selfProfile, setSelfProfile] = useState(null);
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const r = await api.get('/me');
        if (alive && r?.user) setSelfProfile(r.user);
      } catch { /* offline / older server — the generated identity stands */ }
    })();
    return () => { alive = false; };
  }, [api]);
  // The animal this person picked for themselves, so the header disc and the
  // generated name here agree with the Profile card rather than showing the
  // assigned animal next to a chosen one.
  const myAnimal = useMyAvatarAnimal();
  const { token, authIdentity } = useAuth();
  const selfName = selfProfile?.displayName?.trim()
    || generatedName(authIdentity || 'anon', myAnimal);
  const selfAvatarUrl = selfProfile?.avatarUrl
    ? (selfProfile.avatarUrl.startsWith('/')
      ? `${getBaseUrl().replace(/\/api$/, '')}${selfProfile.avatarUrl}`
      : selfProfile.avatarUrl)
    : null;
  const navigation = useNavigation();
  /**
   * THE COMPOSER WEARS THE NAV BAR, IN LIGHT MODE.
   *
   * Mark, 2026-11-18: "let the chat box orchestrator have the same backdrop
   * theme as the Nafar and let it be fine grain." The composer was a frosted
   * near-white card floating a few points above a dark dock — two materials,
   * one above the other, in the one place on the screen where your eye is
   * already going. Now it is the dock's material with the dock's tooth on it.
   *
   * LIGHT ONLY, because that is what was asked for and because it is where
   * the mismatch was: in dark mode the frost is already the same family as
   * the bar, and swapping it for an opaque band would cost the see-through
   * that makes the chat read under the composer.
   *
   * Resolved through navBlockSurface rather than copied: the bar's colour is
   * three settings deep and any of them can change while the app is open.
   */
  const composerSkin = useMemo(
    () => (theme.mode === 'dark' ? null : navBlockSurface(
      { dockTheme: dockThemeKey, dockStyle, dockColor },
      theme.colors.background,
    )),
    [theme.mode, dockThemeKey, dockStyle, dockColor, theme.colors.background],
  );
  /**
   * …AND THE INK COMES WITH IT.
   *
   * Every glyph and every line inside that card was picked for a near-white
   * page. On a dark band they are invisible — §1, and the mistake this app
   * has shipped twice. One derived theme, handed to the shared composer and
   * to the session's keys, so there is no call site left to forget.
   */
  const composerTheme = useMemo(() => (composerSkin ? {
    ...theme,
    colors: {
      ...theme.colors,
      background: composerSkin.fill,
      surface: composerSkin.chip,
      surfaceElevated: composerSkin.chip,
      surfaceHighlight: composerSkin.chip,
      border: composerSkin.edge,
      borderStrong: composerSkin.ridge,
      textPrimary: composerSkin.ink,
      textSecondary: composerSkin.sub,
      textTertiary: composerSkin.muted,
      textMuted: composerSkin.muted,
      // The accent is a FILL and `accentInk` is the ink for it (§10) — but
      // that ink was conditioned for the cream page. On this band the raw
      // accent is the readable one, which is the same answer the dock's own
      // glyphs get.
      accentInk: theme.colors.accent,
    },
  } : theme), [composerSkin, theme]);
  const composerInk = composerTheme.colors;
  /**
   * A chip ON the band is a wash of the band's own ink — never a page colour.
   * `actionCircle` is `surfaceElevated`, which is a near-white disc: on this
   * backdrop it is a row of bright coins, and the glyph inside it would be
   * white on near-white. The exact shape of the bug navSurface's own note
   * records from the profile band.
   */
  const composerChip = composerSkin
    ? { backgroundColor: composerSkin.chip, shadowOpacity: 0 }
    : null;
  /**
   * THE SLASH LIST'S INK — measured against the band it actually sits on.
   *
   * Mark, 2026-12-10: "if the backdrop is darker, let the / suggested commands
   * be white otherwise make it a darker hue of the highlight colour."
   *
   * The list is drawn INSIDE the composer card, so the surface is that card's
   * fill — the dock's band in light mode, the dark frost in dark — never the
   * page. The list was reading the PAGE's textPrimary, which is how near-black
   * monospace ended up on a dark teal band: §1 again, in the one component the
   * composerTheme above was built to stop it happening in.
   *
   * `accentFrostInk` is already the one definition of exactly Mark's rule —
   * white on anything that can hold it, and on a pale band the highlight
   * colour taken down in lightness (same hue, same saturation) until it clears
   * 4.5:1. It only needed to be told which surface to measure.
   */
  const composerSurface = composerSkin ? composerSkin.fill : theme.colors.background;
  const slashInk = useMemo(
    () => accentFrostInk(theme.colors.accent || theme.colors.accentInfo, { surface: composerSurface }),
    [theme.colors.accent, theme.colors.accentInfo, composerSurface],
  );
  const insets = useSafeAreaInsets();
  // For a window that covers the bars on top of the page (the terminal).
  const screenInsets = useScreenInsets();
  /**
   * ── THE COMPOSER'S HITBOX LIVES AND DIES WITH THE TAB ──────────────────
   *
   * The music ball floats over every tab and bounces off the furniture, and
   * the composer is furniture — but only while you are looking at it.
   *
   * Mark, 2026-11-27: "if the orchestrator is not there on the page don't
   * let the collide hitbox be there also."
   *
   * Clearing it on UNMOUNT is not enough, and that was the bug: the tab
   * navigator keeps a screen mounted once it has been opened, so leaving
   * the Turtle tab never unmounts this and the rect stayed registered. The
   * ball then bounced off an invisible message box on Notes, on Tasks, on
   * the Media vault — everywhere, for the rest of the session.
   *
   * So it is published on FOCUS and cleared on blur. `useFocusEffect`
   * rather than `useIsFocused` deliberately: it is already imported here,
   * every test that mocks the navigator already provides it, and the
   * publish/clear pair is exactly its shape.
   *
   * `publishSolid` is null outside the provider, which is how this screen's
   * own tests mount without one.
   */
  const { publishSolid } = useMusicBall() || {};
  /** The last rect the composer measured, whether or not anyone wanted it. */
  const composerRectRef = useRef(null);
  const composerVisibleRef = useRef(false);
  useFocusEffect(
    useCallback(() => {
      composerVisibleRef.current = true;
      publishSolid?.('composer', composerRectRef.current);
      return () => {
        composerVisibleRef.current = false;
        publishSolid?.('composer', null);
      };
    }, [publishSolid]),
  );
  // Measured height of the floating bottom dock (cards + frosted composer).
  // It's an absolute overlay over the full-height message list, so we inset
  // the list by this height — the newest message rests just clear of the dock
  // while older messages scroll UNDER the composer's blur (Telegram frosted
  // bar). Seeded so there's no first-frame overlap before onLayout measures.
  const [dockHeight, setDockHeight] = useState(72);
  // The Claude console sizes itself to the room left between the chat header and
  // the composer. To do that robustly it needs to know what ELSE the dock holds:
  // anything stacked ABOVE it (a pomodoro card) and BELOW it (queue/finished
  // banners + the composer). We measure those two groups and feed the heights
  // down, so the console always fits — no matter which cards happen to be up.
  // MEASURED height of the chat header (safe-area inset included — its
  // paddingTop is inside the box). CHAT_HEADER_BAR_HEIGHT is only the seed: the
  // identity row's real height depends on the avatar, two text lines and the
  // device's font scale, and every point the constant over-guesses shows up as
  // dead space between the header and whatever sits under it — which is why the
  // gap above the Claude console read wider than the one below it.
  const [chatHeaderH, setChatHeaderH] = useState(0);
  // Nothing is stacked above the console any more: the one thing that ever was
  // (the finished-block card) is a chat message now. See the dock below.
  const [dockBelowConsole, setDockBelowConsole] = useState(120); // banners + composer
  // True while the keyboard is mid-show/hide. The dock's onLayout normally fires
  // a LayoutAnimation when its height changes (Claude console expand/collapse),
  // but during a keyboard transition the console height is ALREADY animating on
  // the UI thread (useAnimatedKeyboard, frame-synced with this column's lift) —
  // a competing JS-thread LayoutAnimation makes the panel jump. Gate it off
  // while the keyboard animates so the Reanimated motion runs alone.
  const kbAnimatingRef = useRef(false);
  // Last dock height measured WHILE the keyboard was animating. The Claude
  // console shrinks its height on the UI thread every keyboard frame, so the
  // dock's onLayout fires every frame too — pushing setDockHeight (→ FlashList
  // paddingBottom → a full JS-thread list relayout) on EVERY frame, which
  // stutters against the smooth Reanimated lift. We stash the value here and
  // skip the state update during the transition, then flush it once when the
  // keyboard settles (see the keyboard listener effect). null = nothing pending.
  const pendingDockHeightRef = useRef(null);
  // NOTE: useBottomTabBarHeight() is deliberately NOT used for any geometry
  // here. The dock is a floating card whose clearance is a MARGIN, which that
  // hook reports ambiguously — every surface in this screen measures the dock
  // with dockOccupied() instead (see tabBarLayout). The Claude console used to
  // subtract it ON TOP of the composer group's own dock clearance, which double
  // counted ~70pt and left that much dead space under the chat header.

  // Chat state
  const [messages, setMessages] = useState([]);
  const [inputText, setInputText] = useState('');
  // "Scroll to latest" pill for the chat. The list is inverted, so offset 0 is
  // the newest message (visual bottom); we show the pill once the user has
  // scrolled a screenful up into history.
  // A live value, not state: ChatJumpKey is its one reader.
  const [chatJumpWanted] = useState(() => createLiveValue(false));

  // The chat list's data. Filtered live while the user is typing a `/search`
  // command, otherwise the full message set. Memoized so we don't rebuild the
  // array (and re-render the whole list) on every unrelated render — only when
  // messages or the search query actually change.
  const visibleMessages = useMemo(() => {
    const query = inputText.toLowerCase();
    if (!query.startsWith('/search ')) return messages;
    const searchStr = query.replace('/search ', '').trim();
    if (!searchStr) return messages;
    const searchTerms = searchStr.split(/\s+/);
    return messages.filter((msg) => {
      const messageText = (msg.text || '').toLowerCase();
      return searchTerms.every((term) => messageText.includes(term));
    });
  }, [messages, inputText]);

  // FlashList v2 dropped the `inverted` prop. We keep `messages` newest-first
  // internally (so every `[newMsg, ...prev]` prepend + history append still
  // works), and render a CHRONOLOGICAL copy (oldest → newest) so the newest
  // message sits at the BOTTOM like iMessage/Instagram. v2's
  // maintainVisibleContentPosition keeps this smooth (starts at the bottom,
  // auto-scrolls on new messages, holds position when older history loads up top).
  const chronologicalMessages = useMemo(
    () => visibleMessages.slice().reverse(),
    [visibleMessages],
  );

  // Toggle the "scroll to latest" pill. Chronological list → the newest message
  // is at the BOTTOM. Rules: (1) only once scrolled a LOT up into history (~a
  // full screen), and (2) only while the user is moving DOWN, toward the latest
  // — scrolling up into history keeps it hidden so it never sits in the way.
  const lastChatOffsetY = useRef(0);
  // Keyboard dismissal from the transcript: NOT the proportional "interactive"
  // drag (any downward scroll used to start pulling the keyboard down) — the
  // list scrolls freely with the keyboard up, and only a SWIFT pull DOWN
  // (finger moving down fast, i.e. toward older messages) closes it.
  const chatDragStartRef = useRef({ y: 0, t: 0 });
  const handleChatDragBegin = useCallback((e) => {
    chatDragStartRef.current = { y: e?.nativeEvent?.contentOffset?.y ?? 0, t: Date.now() };
  }, []);
  const handleChatDragEnd = useCallback((e) => {
    const y = e?.nativeEvent?.contentOffset?.y ?? 0;
    const { y: y0, t: t0 } = chatDragStartRef.current;
    const dy = y0 - y; // > 0 → finger pulled DOWN
    const dt = Math.max(1, Date.now() - t0);
    const v = e?.nativeEvent?.velocity?.y;
    const speed = v != null ? Math.abs(v) : dy / dt; // points per ms
    if (dy > SWIFT_PULL_MIN_DY && speed > SWIFT_PULL_MIN_SPEED) Keyboard.dismiss();
  }, []);
  const chatJumpingRef = useRef(false); // true during a tap-to-latest animation
  const handleChatScroll = useCallback((e) => {
    const ne = e?.nativeEvent;
    const offsetY = ne?.contentOffset?.y ?? 0;
    const viewH = ne?.layoutMeasurement?.height ?? 0;
    const contentH = ne?.contentSize?.height ?? 0;
    const distanceFromBottom = contentH - viewH - offsetY;
    const delta = offsetY - lastChatOffsetY.current; // >0 = scrolling down (toward latest)
    lastChatOffsetY.current = offsetY;

    // While we're animating to the bottom from a tap, keep it hidden until we
    // arrive (otherwise the downward auto-scroll would re-trigger "show").
    if (chatJumpingRef.current) {
      if (distanceFromBottom < 80) chatJumpingRef.current = false;
      chatJumpWanted.set(false);
      return;
    }

    const farEnough = distanceFromBottom > Math.max(viewH * 0.9, 450);
    let want;
    if (!farEnough) want = false;        // near the latest → hide
    else if (delta > 1) want = true;     // scrolling down toward latest → show
    else if (delta < -1) want = false;   // scrolling up into history → hide
    else return;                         // negligible movement → leave as-is
    chatJumpWanted.set(want);
  }, [chatJumpWanted]);

  const scrollChatToLatest = useCallback(() => {
    chatJumpingRef.current = true; // suppress re-show during the downward animation
    try { scrollViewRef.current?.scrollToEnd?.({ animated: true }); } catch (e) { /* mid-layout */ }
    chatJumpWanted.set(false);
  }, [chatJumpWanted]);
  // Commands pushed from the global CommandConsole (long-press the Turtle tab).
  const { pending: pendingCommand, clear: clearPendingCommand } = useCommandBus();
  // Image queued for the NEXT Claude message (sent into the session as a
  // base64 block). { base64, mediaType, uri } | null.
  // Images queued for the NEXT Claude message (sent as base64 blocks). A LIST:
  // a turn can carry several pictures, and the two that matter — "here are the
  // three screenshots" — are useless one at a time.
  //   [{ base64, mediaType, uri }]
  const [claudeImages, setClaudeImages] = useState([]);
  // Long-pressing the composer's attached-image thumb opens it full-screen, so
  // you can actually check what you're about to send instead of judging it at
  // 64pt. Holds the URI being previewed (the attachment itself is untouched).
  const [composerPreviewUri, setComposerPreviewUri] = useState(null);
  // The vault grid the image key can pick from, and the spinner while the
  // chosen photo is pulled down and re-encoded (a display variant over a slow
  // pond is a second or two, and a composer that does nothing for that long
  // reads as a dropped tap).
  const [showVaultPicker, setShowVaultPicker] = useState(false);
  const [vaultPickBusy, setVaultPickBusy] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [debugMode, setDebugMode] = useState(false);
  const [debugLogs, setDebugLogs] = useState([]);
  
  // History pagination state
  const [historyOffset, setHistoryOffset] = useState(0);
  const [hasMoreHistory, setHasMoreHistory] = useState(true);
  const [isLoadingHistory, setIsLoadingHistory] = useState(false);
  // Set when the FIRST page of history fails, cleared the moment one lands.
  // Drives the inline retry strip below the header.
  const [historyError, setHistoryError] = useState(null);
  
  // Vault overlay state
  const [isVaultOpen, setIsVaultOpen] = useState(false);
  const [vaultPassword, setVaultPassword] = useState(null);
  
  // Photo Gallery state
  const [isGalleryOpen, setIsGalleryOpen] = useState(false);
  const [galleryAutoUpload, setGalleryAutoUpload] = useState(false);
  
  /**
   * Server-as-source-of-truth pomodoro timer (mirrors web app). The hook
   * returns the active/ended state and exposes start/durations helpers.
   *
   * ── THE RUNNING BLOCK IS NOT THIS SCREEN'S ANY MORE ──────────────────
   *
   * It was a band on this header from 2026-12-02 ("the countdown belongs in
   * the chat header, full width, above the title, reading like a Live
   * Activity"). Mark, 2026-12-09: the same band, on EVERY page. So it is app
   * chrome now — `components/FocusChrome`, above the navigator, drawing the
   * same `focusCardFor` card off the same shared read — and this screen draws
   * no copy of its own. Two of them is one timer with two readings, which is
   * the thing utils/pomodoroState exists to prevent.
   *
   * What is still this screen's is the block that is OVER: a line in the
   * transcript (see below), because it is a thing that happened at a time,
   * which is what the chat is a list of.
   */
  const pomodoro = usePomodoroSocket(serverIP);

  /**
   * ── A FINISHED BLOCK IS A LINE IN THE CHAT ───────────────────────────
   *
   * Mark, 2026-12-04: "let the break completed notification in the chat
   * appear in the main chat as a timestamp log as a simple message and don't
   * show it in the Claude log chat (remove this overlay notification style)".
   *
   * So the ended state no longer draws anything in the dock. It posts one
   * message and is then DISMISSED, which is what stops the pond's replay of
   * it on the next socket connect from posting it twice (the dismissal is
   * remembered across reloads — context/DownloadsContext). `logged` is the
   * same guard for the span inside one run, before the dismissal has settled
   * back through the shared view.
   *
   * A STALE completion is dismissed WITHOUT a line. Reconnecting after an
   * hour in a pocket replays a block that ended long ago, and writing that
   * into the bottom of this afternoon's conversation would be a log entry at
   * the wrong time — see isFreshEnd.
   */
  const loggedEndRef = useRef(null);
  useEffect(() => {
    const state = pomodoro.state;
    if (!state || state.status === 'active') return;
    const id = endedIdentity(state);
    if (!id || loggedEndRef.current === id) return;
    loggedEndRef.current = id;

    if (isFreshEnd(state)) {
      const line = focusLogLine(state);
      if (line) {
        setMessages((prev) => [{
          id: generateId(),
          type: 'focusLog',
          focusLine: line,
          sender: 'system',
          timestamp: new Date(line.endedAt).toISOString(),
          text: '',
        }, ...prev]);
      }
    }
    // Either way the ended state has been dealt with: nothing draws it now,
    // and leaving it undismissed would have the pond offering it again on
    // every reconnect for the rest of the day.
    pomodoro.dismiss();
  }, [pomodoro.state, pomodoro.dismiss]);

  /**
   * ── A NEW BLOCK CLEARS THE LAST ONE'S LINE ───────────────────────────
   *
   * Mark, 2026-12-10: "on starting a new focus session of any kind (break or
   * focus) let any past notification in chat be automatically dismissed."
   *
   * The line is a log while the block it describes is the last thing that
   * happened. The moment the next one starts it stops being that: the two
   * keys under it offer a decision already made, and the card sits in the
   * conversation answering a question nobody is asking.
   *
   * Keyed on the RUNNING block's identity, not on `status === 'active'`. The
   * state object arrives on every tick and on every reconnect; reacting to
   * the status alone would re-run this on each of them, and the filter would
   * keep handing the list a new array. One clear per block.
   *
   * It also catches the case Mark's screenshot shows, where the block was
   * started from somewhere else entirely — the planner, the widget, the Lock
   * Screen — and the chat was never told.
   */
  const clearedForRef = useRef(null);
  useEffect(() => {
    const id = activeIdentity(pomodoro.state);
    if (!id) { clearedForRef.current = null; return; }
    if (clearedForRef.current === id) return;
    clearedForRef.current = id;
    // `withoutFocusLogs` returns the SAME array when there is nothing to take
    // out, so a block starting over an empty chat does not re-render it.
    setMessages(withoutFocusLogs);
  }, [pomodoro.state]);

  /** A key under a logged block: the planner's Focus page, carrying the mode
   *  and (for a focus block) the last session's task. Nothing starts here. */
  const openFocusPlanner = useCallback((mode) => {
    navigation.navigate('Tasks', focusNavParams(mode));
  }, [navigation]);

  // ── Claude Code CLI session ──────────────────────────────────────────
  // `/claude` opens a persistent Claude session (Max/Pro subscription) on
  // the server, running in the turtle-app dir. While claudeUiMode is set,
  // plain messages route to Claude instead of the chat AI.
  // The hook owns the streamed transcript; the dedicated ClaudeConsole
  // panel (rendered above the input) shows it directly, so live output
  // always appears instead of relying on the chat message list.
  const claude = useClaudeSession(serverIP, token);

  // Leaving the Turtle chat (tab blur / unmount) auto-suspends the Claude live
  // log: it pauses the per-chunk stream AND unloads the transcript from the
  // frontend, so a running session stops draining CPU/memory while you're on
  // another tab. The session keeps running + buffering server-side; returning
  // shows it paused, and tapping Live retrieves it from the buffer. suspend()
  // self-guards (no-op unless a session is live).
  const claudeSuspendRef = useRef(claude.suspend);
  claudeSuspendRef.current = claude.suspend;
  useFocusEffect(
    useCallback(() => () => { claudeSuspendRef.current?.(); }, []),
  );

  const {
    mode: claudeUiMode,        // null | 'session' | 'login'
    active: claudeActive,
    busy: claudeBusy,          // a turn is in flight
    startedAt: claudeStartedAt, // when it started, for the stop question
    model: claudeModel,        // selected model alias (null = CLI default)
    setModel: setClaudeModel,  // set by the long-press model picker
    send: claudeSend,
    start: claudeStart,
    startAdmin: claudeStartAdmin,
    stop: claudeStop,
    login: claudeLogin,
    loginInput: claudeLoginInput,
    loginStop: claudeLoginStop,
    close: claudeClose,
    queue: claudeQueue,         // server-side task queue (mirrored from sockets)
    completedQueue: claudeCompletedQueue, // finished queued tasks (+ finish time)
    clearQueue: clearClaudeQueue,
  } = claude;

  // Stopping is not pausing: the pond kills the CLI process and the next
  // session starts from nothing. The Stop key sits a finger's width from
  // Pause in the console header, so it asks first and says what it costs —
  // a different sentence mid-turn, where work in flight dies too. Typed
  // `/claude stop` is NOT routed through here: words are intent.
  const requestClaudeStop = useCallback(() => {
    const q = stopPrompt({ active: claudeActive, busy: claudeBusy, startedAt: claudeStartedAt, now: Date.now() });
    if (!q) { claudeStop(); return; }
    Alert.alert(q.title, q.body, [
      { text: 'Keep running', style: 'cancel' },
      { text: 'Stop session', style: 'destructive', onPress: claudeStop },
    ]);
  }, [claudeActive, claudeBusy, claudeStartedAt, claudeStop]);

  // Most-recently finished queued task, shown as a dismissable "✓ finished at …"
  // banner. Cleared when the user dismisses it or a new task starts working
  // (tracked by id so a fresh completion re-shows). null = nothing to show.
  const [dismissedDoneId, setDismissedDoneId] = useState(null);
  const lastCompleted = (claudeCompletedQueue && claudeCompletedQueue.length > 0)
    ? claudeCompletedQueue[claudeCompletedQueue.length - 1]
    : null;
  const showDoneBanner = !!lastCompleted
    && lastCompleted.id !== dismissedDoneId
    && !claudeBusy; // hide while a newer task is actively working

  // Long-press the robot icon to reveal this Claude model picker. Aliases map
  // to the latest of each tier server-side (the CLI resolves 'opus'/'sonnet'/
  // 'haiku'), so we never hardcode a version that could be retired.
  const [showModelPicker, setShowModelPicker] = useState(false);

  // ── To-do → Claude queue ─────────────────────────────────────────────
  // The queue now lives SERVER-SIDE: the server feeds the next task to the
  // session itself whenever a turn finishes, so pending tasks keep getting
  // worked even with the app closed. This screen just displays the queue
  // (mirrored via `claude.queue`) and offers Start/Clear — no client draining.

  // Remote shell on the server (PowerShell/bash). Same bridge pattern as
  // Claude; renders in the TerminalConsole panel.
  const terminal = useTerminalSession(serverIP, token);
  const {
    open: terminalOpen,
    send: terminalSend,
    start: terminalStart,
    stop: terminalStop,
    close: terminalClose,
  } = terminal;
  // The terminal opens full-screen (vintage CRT) by default; the expand/
  // collapse control toggles to a compact card.
  const [terminalFullscreen, setTerminalFullscreen] = useState(true);

  // Keyboard mode for the composer during a Claude / terminal session.
  // 'code'   → no auto-capitalize / auto-correct / spellcheck, so commands,
  //            code, and paths type exactly as written.
  // 'normal' → sentence-case + autocorrect (the everyday chat keyboard).
  // Defaults to 'code' because a coding session is the common case; the
  // user picks via the keyboard toggle next to the input.
  const [keyboardMode, setKeyboardMode] = useState('code');

  // ── Sticky-above-keyboard composer ───────────────────────────────────
  // We want the input pinned EXACTLY on the keyboard's top edge with no gap,
  // tracking it frame-by-frame — including the interactive swipe-down drag,
  // which the old keyboardWillShow/Hide timer couldn't follow. Reanimated's
  // useAnimatedKeyboard exposes the live keyboard height as a shared value,
  // so we drive the container's bottom padding straight from it on the UI
  // thread. When the keyboard is dismissed the padding eases back to rest on
  // the safe-area line — max() so the pill never dips under the home
  // indicator / gesture bar.
  //
  // Applied on BOTH platforms: under Expo SDK 54's mandatory edge-to-edge,
  // the window no longer auto-resizes for the keyboard (decorFitsSystemWindows
  // is false), and useAnimatedKeyboard consumes the IME inset itself — so
  // Android must move the composer via this padding too, not rely on
  // adjustResize. The inputArea below therefore contributes no bottom inset.
  // THE keyboard, as utils/keyboardMotion reports it: on iOS one spring
  // started the instant the keyboard starts — the keyboard's own — rather
  // than a position read back a frame late (the owner picked this one on
  // the phone, 2026-11-19). Every lift below reads this ONE value.
  const keyboard = useKeyboardFrame();
  // The resting gap under the composer — applied as the frosted BlurView's
  // own paddingBottom (see the inputArea render below), so the bar's blur+tint
  // fills the margin instead of leaving bare chat showing through. Static, so
  // it never animates and stays identical whether the keyboard is open or closed.
  // The console sits FLUSH on top of this now (it is a backdrop, not a card),
  // so this is the composer→dock and composer→keyboard distance.
  const COMPOSER_MARGIN = 8;
  // The lift MUST cancel exactly what the composer's margin reserves. That
  // margin is dockOccupied (card + float gap + safe area); subtracting the
  // navigator's smaller tabBarHeight instead left the difference — ~40pt — as a
  // permanent gap over the keyboard, which is why 2pt never appeared.
  const dockInset = useDockInset();
  const dockH = dockOccupied(dockInset);
  // Where the header's bottom edge actually is. Falls back to the seed for the
  // single frame before onLayout lands.
  const headerBottom = chatHeaderH || (insets.top + CHAT_HEADER_BAR_HEIGHT);
  // NOTE: the composer and the Claude console keep their own 10/8pt side
  // margins — deliberately WIDER than the tab dock capsule under them, which
  // hugs the centred tab cluster (~28pt in). Narrowing the cards to the
  // capsule's edges was tried and reverted: the cards read better full-width.
  // True whenever the Claude console is on screen (a live session OR the login
  // flow).
  const inClaudeSession = !!claudeUiMode;
  // The header goes up as the conversation is read back down, and is always
  // there at the newest message (utils/scrollChrome, chatChromeNode). It stays
  // put in a Claude session, whose console hangs from its bottom edge.
  const slide = useSlidingChatHeader({ rows: headerBottom - insets.top, pinned: inClaudeSession });
  useFrontHeader(slide.hidden);
  // Only once it has begun to go: at rest the header's own wash runs up behind
  // the clock, and a flat strip over it would cut that off.
  const hoodOpacity = useMemo(() => slide.hidden.interpolate({
    inputRange: [0, 12], outputRange: [0, 1], extrapolate: 'clamp',
  }), [slide.hidden]);
  /**
   * IS SOMEBODY TYPING RIGHT NOW — which is what the mark in the corner reads
   * to drop his head to the line — and, on the notes header, to jump up
   * over the ledge at all (ClaudeTurtleBuddy).
   *
   * A keystroke sets it and a quiet `TYPING_LINGER_MS` clears it, rather than
   * "the box is not empty": a draft left on screen would hold him head-down
   * for ever, and clearing on every keystroke would bob him between words.
   * The timer is a ref so re-renders mid-sentence do not restart it.
   */
  const [claudeTyping, setClaudeTyping] = useState(false);
  const typingTimer = useRef(null);
  useEffect(() => () => { if (typingTimer.current) clearTimeout(typingTimer.current); }, []);
  const markTyping = useCallback(() => {
    setClaudeTyping(true);
    if (typingTimer.current) clearTimeout(typingTimer.current);
    typingTimer.current = setTimeout(() => setClaudeTyping(false), TYPING_LINGER_MS);
  }, []);

  // A live session wears Claude's mark; the sign-in step is not Claude yet.
  const claudeMarkShown = inClaudeSession && claudeUiMode !== 'login';
  /**
   * THE MARK AND ITS RIDGE ARE THE HEADER — in a session and out of one.
   *
   * Notes to self used to wear a 22pt turtle logo in this corner and no rule
   * at all, so starting a session swapped one corner for another and drew a
   * line across the header. Mark, 2026-11-16: put the drawing in Notes to
   * self "instead of the logo and also have the line there too". One header,
   * one mark, in both states — which is also the strongest possible form of
   * the thing he has asked for three times: the ridge does not move.
   *
   * Only the SIGN-IN step goes without. There is nobody there yet.
   */
  const markShown = claudeUiMode !== 'login';
  /**
   * …but he is only UP when there is something to be up for. In a session he
   * is up throughout. On the notes header he waits behind the ledge and jumps
   * when you start typing — which is the whole of the idea: an empty corner,
   * and then somebody looking over the edge at what you are writing.
   */
  const markUp = claudeMarkShown || claudeTyping;
  // ── Claude console room ───────────────────────────────────────────────────
  // The tallest the console may be with the keyboard DOWN: EVERYTHING from the
  // chat header down to the top of the composer group. Deliberately
  // keyboard-INDEPENDENT — the console shrinks itself by the live lift on the
  // UI thread (see its animatedPanelStyle), and the dock reserves a FIXED slot
  // of this size so nothing in the dock, the chat list or the composer
  // re-lays-out while the keyboard moves.
  //
  // It used to subtract two PANEL_GAPs, one of headroom under the header and
  // one for the console's own margin above the composer. Both are gone with
  // the card (2026-11-22): the console is a BACKDROP over the chat region now,
  // and breathing room at the edges is exactly what made it read as a window
  // floating over the chat instead of a layer covering it.
  const consoleExpandedMax = Math.max(
    MIN_PANEL_HEIGHT,
    windowHeight - headerBottom - dockBelowConsole,
  );
  // Whether the console is opened to full height. Lives HERE (not inside the
  // console) because the dock's reserved slot has to match the state — a slot
  // sized for the expanded panel would leave a dead, chat-blocking band above a
  // collapsed one.
  /**
   * THE CONSOLE OUTLIVES THE SESSION BY ONE FADE.
   *
   * `claudeUiMode` going null IS the session ending, and dropping the console
   * on that frame is a backdrop that vanishes — there is nothing left to
   * animate. So it is held for the length of the fade: `lastConsoleMode` keeps
   * the mode it was in (the console still needs to know whether it was a login
   * or a session while it leaves), and `visible` is what drives the opacity.
   *
   * The same shape EdgeSwipePage uses for its exit, and for the same reason.
   */
  const [consoleMounted, setConsoleMounted] = useState(!!claudeUiMode);
  const lastConsoleMode = useRef(claudeUiMode);
  if (claudeUiMode) lastConsoleMode.current = claudeUiMode;
  useEffect(() => {
    if (claudeUiMode) { setConsoleMounted(true); return undefined; }
    const id = setTimeout(() => setConsoleMounted(false), CONSOLE_FADE_MS);
    return () => clearTimeout(id);
  }, [claudeUiMode]);

  const [claudeExpanded, setClaudeExpanded] = useState(true);
  // Every new session opens expanded. The state used to live in the console and
  // reset on unmount; now that it's hoisted it has to be reset explicitly, or a
  // session minimized last time would come back collapsed.
  useEffect(() => {
    if (inClaudeSession) setClaudeExpanded(true);
  }, [inClaudeSession]);
  // No PANEL_GAP any more: the console is a BACKDROP flush to the composer, not
  // a card floating above it, so the slot is exactly the height it draws.
  const consoleSlotHeight =
    claudeExpanded ? consoleExpandedMax : Math.min(COMPACT_MAX_HEIGHT, consoleExpandedMax);
  // There was a `sessionSV` here — a UI-thread mirror of inClaudeSession whose
  // only job was to hand the keyboard lift between the column and the dock in
  // one frame, so the composer did not jump when a session minimised. With one
  // lift that never leaves the dock there is nothing to hand off, so it is
  // gone. (The bug it guarded against is worth remembering if a second lift is
  // ever added back: swapping an animated style for `null` in a style array
  // does not reliably clear the last-committed transform.)
  /**
   * ── ONE THING MOVES, AND IT IS EVERYTHING UNDER THE HEADER ───────────────
   *
   * Mark, 2026-12-10: "the chatbox push up on keyboard come up is so broken —
   * rewrite that logic all together and match it to keyboard behaviour found
   * in messaging and the claude chat orchestrator."
   *
   * That rewrite replaced three cancelling worklets — the whole column lifted,
   * the header translated back by exactly the same amount to undo it, and an
   * atomic hand-off between the two gated on a shared bool (`sessionSV`) — with
   * ONE. All of that stands. What it got wrong was WHICH ONE: it left the lift
   * on the dock alone and held the transcript still.
   *
   * Mark, 2026-12-22, with a screenshot of Notes to self: "why … pushes the
   * orchestrator up but the messages in the chat don't go up with it?" They
   * don't, and the composer rising on its own lands it on top of the newest
   * message — exactly what the shot shows.
   *
   * Messaging was never the surface that holds its list still: FriendChatPage
   * lifts ONE column carrying the conversation AND the composer
   * (`style={[s.column, keyboardRide]}`), which is why the newest line there
   * stays over the composer with no scroll of its own. This now matches it.
   *
   * So: one transform, on one node — `chatRide`, which holds the transcript,
   * the jump pill, the session backdrop and the dock. Everything below the
   * header rides together, rigidly, on the keyboard's own spring; nothing is
   * laid out again while it moves. The header is not in it and has no keyboard
   * style at all — not "a style that computes zero", none — so there is
   * nothing to cancel and nothing to hand off.
   *
   * Two views given the same style are two things that can settle at
   * different times, so the dock does NOT keep a lift of its own: it is inside
   * the ride, at `bottom: 0` of a node that is the full height of the screen,
   * which puts it exactly where its own transform used to. The console's
   * height arithmetic (`dockLiftBase`) is unchanged for the same reason.
   *
   * What rises out of the top is the OLDEST message, which is the right end to
   * lose — the transcript rests against the composer, not against the header.
   * Same trade messaging makes.
   *
   * `keyboardLift` rather than the hand-rolled `Math.max(kb - dockH, 0)` for
   * the same reason every other surface uses it: it is the one definition of
   * "pushed by the keyboard's edge", it eases in a gap larger than the rest,
   * and it is the curve the owner picked off the phone.
   */
  const keyboardRide = useAnimatedStyle(() => {
    'worklet';
    // `dockH` is how far the dock already sits above the bottom, so the
    // keyboard has to climb past that before it carries anything; progress 1
    // because COMPOSER_MARGIN is smaller than dockH, so there is no shortfall
    // to ease in. Compositor-only: the chat slides rigidly, no relayout.
    return {
      transform: [{ translateY: -keyboardLift(keyboard.height.value, 1, dockH, COMPOSER_MARGIN) }],
    };
  }, [dockH]);


  // Flag the keyboard-transition window so the dock's onLayout suppresses its
  // LayoutAnimation while the console height animates on the UI thread (see
  // kbAnimatingRef). Clear a beat after the reported duration so a quick toggle
  // right after the keyboard settles still animates normally.
  useEffect(() => {
    const showEvt = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvt = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    let clearTimer = null;
    const mark = (e) => {
      kbAnimatingRef.current = true;
      if (clearTimer) clearTimeout(clearTimer);
      clearTimer = setTimeout(() => {
        kbAnimatingRef.current = false;
        // Apply the final dock height that the per-frame onLayouts deferred, in
        // ONE commit now that the keyboard has settled — so the chat list's
        // bottom inset matches the console's resting (shrunk/grown) height
        // without the per-frame relayout storm during the transition.
        const pending = pendingDockHeightRef.current;
        pendingDockHeightRef.current = null;
        if (pending != null) {
          LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
          setDockHeight((prev) => (prev === pending ? prev : pending));
        }
      }, (e?.duration || 250) + 80);
    };
    const s = Keyboard.addListener(showEvt, mark);
    const h = Keyboard.addListener(hideEvt, mark);
    return () => { s.remove(); h.remove(); if (clearTimer) clearTimeout(clearTimer); };
  }, []);

  const [showSettings, setShowSettings] = useState(false);
  // Distinct from `showSettings` above (which gates PomodoroSettings).
  // `showAppSettings` controls the full Settings page that used to
  // live on its own tab — now reached via the gear icon top-right.
  const [showAppSettings, setShowAppSettings] = useState(false);
  // Friends (org members) overlay — list + lookup, reached from the chat's
  // top-left people icon. Loaded once on open; the search box filters locally.
  const [showFriends, setShowFriends] = useState(false);
  // Conversation boards — messenger-style inbox of per-board threads, reached
  // from the forum icon next to Friends. Sibling of the Friends page (only one
  // of the two Modals is ever open at a time).
  const [showConversations, setShowConversations] = useState(false);
  // Board to land on when the conversations inbox opens from a search hit.
  const [conversationsBoard, setConversationsBoard] = useState(null);
  // Global search (one box: boards, tasks, notes, photos) — the header's
  // magnifier and the /search command open it; a hit is handed to the owning
  // tab through the OpenTarget bus.
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchSeed, setSearchSeed] = useState('');
  const { open: openTarget } = useOpenTarget();
  const openGlobalSearch = useCallback((seed = '') => {
    setSearchSeed(seed);
    setSearchOpen(true);
  }, []);
  const handleSearchOpen = useCallback((target) => {
    setSearchOpen(false);
    if (!target) return;
    if (target.kind === 'board') {
      setConversationsBoard(target.id);
      setShowConversations(true);
      return;
    }
    if (target.kind === 'media' || target.kind === 'document' || target.kind === 'folder') setIsGalleryOpen(false); // the Photos tab's gallery takes it
    openTarget(target);
    const tab = target.kind === 'task' ? 'Tasks' : target.kind === 'note' ? 'Notes' : 'Photos';
    navigation.navigate(tab);
  }, [openTarget, navigation]);
  // "Link a desktop" QR scanner (approve a Turtle desktop app to sign in as you).
  const [showLinkDesktop, setShowLinkDesktop] = useState(false);
  const [friends, setFriends] = useState([]);
  // Tapped member → their profile card (avatar, name, number, stats). Stacks
  // over the Friends sheet; null = closed.
  const [selectedFriend, setSelectedFriend] = useState(null);
  const [pendingInvites, setPendingInvites] = useState([]);
  // Join-by-knocking: strangers who found the pond by name and asked to join.
  // Owner-only endpoint — non-owners just see an empty list.
  const [knockRequests, setKnockRequests] = useState([]);
  const [friendsLoading, setFriendsLoading] = useState(false);
  const [friendQuery, setFriendQuery] = useState('');
  // Reusable fetch so both the initial open AND a post-invite refresh
  // pull the same friends + pending lists without duplicating logic.
  const loadFriends = useCallback(async () => {
    setFriendsLoading(true);
    try {
      const r = await api.get('/friends');
      setFriends(Array.isArray(r?.friends) ? r.friends : []);
      setPendingInvites(Array.isArray(r?.pending) ? r.pending : []);
    } catch {
      setFriends([]);
      setPendingInvites([]);
    } finally {
      setFriendsLoading(false);
    }
    // Isolated so a 403 (non-owner) or failure can't affect the friends list.
    try {
      const jr = await api.get('/join-requests');
      setKnockRequests(Array.isArray(jr?.pending) ? jr.pending : []);
    } catch {
      setKnockRequests([]);
    }
  }, [api]);

  // Optimistic per the app-wide rule: the row leaves NOW; failure reloads truth.
  const decideKnock = useCallback((id, verb) => {
    setKnockRequests((rs) => rs.filter((x) => x.id !== id));
    api.post(`/join-requests/${id}/${verb}`, {}).catch(() => loadFriends());
  }, [api, loadFriends]);
  // Owner-gated: pull dev accounts + the fixed code from the invites endpoint
  // (requireOwner). Success → this user is the owner, show the block; 403 →
  // hide it. Never throws (swallowed) so a non-owner's Friends sheet is clean.
  const loadDevAccounts = useCallback(async () => {
    try {
      const r = await api.get('/auth/invites');
      setIsOwner(true);
      setDevAccounts(Array.isArray(r?.devAccounts) ? r.devAccounts : []);
      if (r?.devCode) setDevCode(String(r.devCode));
    } catch {
      setIsOwner(false);
      setDevAccounts([]);
    }
  }, [api]);
  const openFriends = useCallback(async () => {
    setShowFriends(true);
    setDevNote(null);
    await Promise.all([loadFriends(), loadDevAccounts()]);
  }, [loadFriends, loadDevAccounts]);

  const addDevAccount = useCallback(async (rawPhone) => {
    const phone = normalizePhone(rawPhone);
    if (!phone || phone.replace(/\D/g, '').length < 5) {
      setDevNote({ type: 'err', text: 'Enter a valid phone number.' });
      return;
    }
    setDevBusy(true);
    setDevNote(null);
    try {
      const r = await api.post('/auth/dev-accounts', { phone });
      setDevPhone('+1 ');
      setDevNote({ type: 'ok', text: `${phone} can sign in with code ${r?.code || devCode} — no SMS.` });
      await loadDevAccounts();
    } catch (e) {
      const m = e?.message || '';
      const forbidden = /\b403\b/.test(m) || /owner only/i.test(m);
      setDevNote({
        type: 'err',
        text: forbidden
          ? 'Only the pond owner can add developer accounts.'
          : (m.replace(/^API Error \d+:\s*/, '').slice(0, 140) || 'Could not add that developer account.'),
      });
    } finally {
      setDevBusy(false);
    }
  }, [api, normalizePhone, loadDevAccounts, devCode]);

  // Assign a developer account straight from a member's profile card (vs the
  // sheet's text field). Surfaces feedback via Alert since the card is its own
  // surface; refreshes the list so the card's isDevAccount prop flips.
  const assignDevFromCard = useCallback(async (phone) => {
    const norm = normalizePhone(phone);
    if (!norm) return;
    try {
      const r = await api.post('/auth/dev-accounts', { phone: norm });
      await loadDevAccounts();
      Alert.alert('Developer account', `${norm} can now sign in with code ${r?.code || devCode} — no SMS.`);
    } catch (e) {
      const m = e?.message || '';
      const forbidden = /\b403\b/.test(m) || /owner only/i.test(m);
      Alert.alert(
        'Developer account',
        forbidden
          ? 'Only the pond owner can add developer accounts.'
          : (m.replace(/^API Error \d+:\s*/, '').slice(0, 140) || 'Could not add that developer account.'),
      );
    }
  }, [api, normalizePhone, loadDevAccounts, devCode]);

  const removeDevAccount = useCallback((phone) => {
    Alert.alert(
      'Remove developer account',
      `${phone} will no longer be able to sign in with the developer code.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Remove',
          style: 'destructive',
          onPress: async () => {
            try {
              await api.delete('/auth/dev-accounts/' + encodeURIComponent(phone));
              await loadDevAccounts();
            } catch (e) {
              Alert.alert('Remove', e?.message || 'Could not remove that developer account.');
            }
          },
        },
      ],
    );
  }, [api, loadDevAccounts]);

  // Mint a Discord-style invite link (7-day default, unlimited uses) and hand
  // it to the OS share sheet. The deep link carries the SERVER ADDRESS too, so
  // a fresh install that taps it is fully configured — server + code in one
  // tap. Owner-only server-side; non-owners get the friendly note.
  const [inviteLinkBusy, setInviteLinkBusy] = useState(false);
  const shareInviteLink = useCallback(async () => {
    if (inviteLinkBusy) return;
    setInviteLinkBusy(true);
    try {
      const [link, orgResp] = await Promise.all([
        api.post('/auth/invite-links', {}),
        api.get('/org').catch(() => null),
      ]);
      const pondName = orgResp?.org?.name || 'my pond';
      // Prefer the server's http landing URL — tappable in every messenger,
      // and it fires the turtle:// deep link (server + code) itself.
      const joinUrl = link.joinUrl || `turtle://join/${link.code}?server=${serverIP}`;
      await Share.share({
        message:
          `Come join "${pondName}" on Turtle 🐢\n\n` +
          `Tap on your phone: ${joinUrl}\n\n` +
          `Invite code ${link.codePretty} · expires in 7 days.`,
      });
    } catch (e) {
      const msg = /403|owner only/i.test(String(e?.message))
        ? 'Only the pond owner can create invite links.'
        : (e?.message || 'Could not create the invite link.');
      Alert.alert('Invite link', msg);
    } finally {
      setInviteLinkBusy(false);
    }
  }, [api, serverIP, inviteLinkBusy]);

  // ── Invite a friend ──────────────────────────────────────────────
  // Two entry points feed the same POST /api/auth/invites: a manual
  // phone field and the device contact picker. Inviting is owner-only
  // server-side; a non-owner gets a friendly note rather than a crash.
  const [inviteOpen, setInviteOpen] = useState(false);
  const [invitePhone, setInvitePhone] = useState('+1 '); // NA-only for now → prefill +1
  const [inviteBusy, setInviteBusy] = useState(false);
  // { type: 'ok' | 'err', text } — small inline banner under the field.
  const [inviteNote, setInviteNote] = useState(null);
  // { phone, joinUrl } for the last invite — surfaces a copy/share card so the
  // owner can send the link by hand when the auto-SMS doesn't land. Null hides it.
  const [inviteResult, setInviteResult] = useState(null);
  const [inviteCopied, setInviteCopied] = useState(false);

  // ── Developer accounts (owner-only) ──────────────────────────────
  // Owner-added phones that sign in with the fixed devCode and NO SMS —
  // for testing on numbers that can't receive OTP. Mirrors the web
  // OrgPanel block. Gated by simply trying GET /auth/invites: it's
  // requireOwner server-side, so a 200 means the current user is the
  // owner (and carries devAccounts + devCode); a 403 hides the block.
  const [isOwner, setIsOwner] = useState(false);
  const [devAccounts, setDevAccounts] = useState([]);
  const [devCode, setDevCode] = useState('11111');
  const [devPhone, setDevPhone] = useState('+1 ');
  const [devBusy, setDevBusy] = useState(false);
  const [devNote, setDevNote] = useState(null); // { type: 'ok'|'err', text }

  // Strip a contact/manual number down to the digits (and a single
  // leading +) the server stores. Keeps matching with invited_phones
  // / users.phone consistent regardless of how the contact app
  // formatted it ("(415) 555-0100" → "+4155550100" / "4155550100").
  const normalizePhone = useCallback((raw) => {
    const s = String(raw || '').trim();
    if (!s) return '';
    const plus = s.startsWith('+') ? '+' : '';
    return plus + s.replace(/[^\d]/g, '');
  }, []);

  const inviteByPhone = useCallback(async (rawPhone) => {
    const phone = normalizePhone(rawPhone);
    if (!phone || phone.replace(/\D/g, '').length < 5) {
      setInviteNote({ type: 'err', text: 'Enter a valid phone number.' });
      return;
    }
    setInviteBusy(true);
    setInviteNote(null);
    setInviteResult(null);
    setInviteCopied(false);
    try {
      // The endpoint adds them to the invite list AND returns a per-invitee
      // joinUrl (whether or not the auto-text landed) — we surface that link so
      // the owner can copy/send it by hand.
      const resp = await api.post('/auth/invites', { phone });
      const joinUrl = resp?.joinUrl || null;
      setInvitePhone('');
      setInviteNote({
        type: 'ok',
        text: resp?.smsSent
          ? `Invited ${phone} — they got a tap-to-join text.`
          : `Invited ${phone} — the auto-text didn't land. Copy the link below and send it yourself.`,
      });
      if (joinUrl) setInviteResult({ phone, joinUrl });
      // Surface them immediately in the pending list, then reconcile.
      setPendingInvites((prev) =>
        prev.some((p) => p.phone === phone) ? prev : [{ phone }, ...prev],
      );
      await loadFriends();
    } catch (e) {
      // requireOwner → 403 for non-owners. The api client folds the status
      // into the Error message ("API Error 403: …"), so match on that.
      const m = e?.message || '';
      const isForbidden = /\b403\b/.test(m) || /owner only/i.test(m);
      setInviteNote({
        type: 'err',
        text: isForbidden
          ? 'Only the pond owner can invite new turtles.'
          : 'Could not send that invite. Check the number and try again.',
      });
    } finally {
      setInviteBusy(false);
    }
  }, [api, normalizePhone, loadFriends]);

  // Copy the last invitee's join link to the clipboard so the owner can paste
  // it into iMessage/WhatsApp themselves. Brief "Copied!" confirmation.
  const copyInviteLink = useCallback(async () => {
    if (!inviteResult?.joinUrl) return;
    // Resolve expo-clipboard lazily: it's a NATIVE module that only exists in a
    // dev build compiled after the dep was added. Requiring it at call time (vs
    // a top-level import) lets a binary that predates it degrade to the OS share
    // sheet instead of crashing the whole app on load.
    let clip = null;
    try { clip = require('expo-clipboard'); } catch { /* not in this build */ }
    if (clip?.setStringAsync) {
      try {
        await clip.setStringAsync(inviteResult.joinUrl);
        setInviteCopied(true);
        setTimeout(() => setInviteCopied(false), 1800);
        return;
      } catch { /* clipboard present but failed — fall through to share */ }
    }
    // No clipboard module in this build: hand the link to the OS share sheet.
    try { await Share.share({ message: inviteResult.joinUrl }); } catch { /* dismissed */ }
  }, [inviteResult]);

  // Hand the invitee's join link to the OS share sheet (iMessage, WhatsApp, …).
  const shareInviteResult = useCallback(async () => {
    if (!inviteResult?.joinUrl) return;
    try {
      await Share.share({
        message: `You're invited to my Turtle pond 🐢 Tap to join: ${inviteResult.joinUrl}`,
      });
    } catch { /* user dismissed the sheet — nothing to do */ }
  }, [inviteResult]);

  // Open the native contact picker, pull the first phone number off
  // the chosen contact, and pre-fill it into the invite field (the
  // user confirms with the Invite button). presentContactPickerAsync
  // uses the OS picker, so we don't need full READ_CONTACTS up front;
  // we still request permission as a fallback for older platforms.
  const pickContactToInvite = useCallback(async () => {
    setInviteNote(null);
    try {
      // Native OS contact picker — iOS & Android. It manages its own
      // limited-access permission, so we don't need full READ_CONTACTS up
      // front. If the build somehow lacks it, tell the user rather than
      // guessing a contact for them.
      if (typeof Contacts.presentContactPickerAsync !== 'function') {
        setInviteNote({ type: 'err', text: 'Contact picker isn\'t available on this device — type the number instead.' });
        setInviteOpen(true);
        return;
      }
      const contact = await Contacts.presentContactPickerAsync();
      if (!contact) return; // user cancelled the picker
      const numbers = contact.phoneNumbers || [];
      const first = numbers.find((n) => n?.number || n?.digits);
      const number = first?.number || first?.digits;
      if (!number) {
        setInviteNote({ type: 'err', text: `${contact.name || 'That contact'} has no phone number.` });
        return;
      }
      setInviteOpen(true);
      setInvitePhone(normalizePhone(number));
    } catch (e) {
      setInviteNote({ type: 'err', text: 'Could not open contacts.' });
    }
  }, [normalizePhone]);
  // Resolve a member's avatar into a full URL. A server-relative path
  // ('/api/avatars/…') gets the server origin prepended; absolute URLs pass
  // through; null → caller falls back to the role glyph. Shared by the friend
  // rows and the profile card.
  const serverBase = (getBaseUrl() || '').replace(/\/api$/, '');
  const friendAvatarUri = (f) =>
    f?.avatarUrl ? (f.avatarUrl.startsWith('/') ? `${serverBase}${f.avatarUrl}` : f.avatarUrl) : null;

  const _fq = friendQuery.trim().toLowerCase();
  const filteredFriends = _fq
    ? friends.filter((f) => (f.displayName && f.displayName.toLowerCase().includes(_fq)) || (f.phone && f.phone.toLowerCase().includes(_fq)))
    : friends;
  const filteredPending = _fq
    ? pendingInvites.filter((p) => p.phone && p.phone.toLowerCase().includes(_fq))
    : pendingInvites;
  // Project sharing: tap a friend to open a picker of YOUR projects; sharing is
  // view-only (POST /api/shares). sharesOut tracks what you've already shared.
  const [shareTarget, setShareTarget] = useState(null);
  const [myProjects, setMyProjects] = useState([]);
  const [sharesOut, setSharesOut] = useState([]);
  const [shareBusy, setShareBusy] = useState(false);
  const refreshShares = useCallback(async () => {
    try { const sh = await api.get('/shares'); setSharesOut(Array.isArray(sh?.out) ? sh.out : []); } catch { /* keep last */ }
  }, [api]);
  const openShare = useCallback(async (friend) => {
    setShareTarget(friend);
    setShareBusy(true);
    try {
      const [pj, sh] = await Promise.all([api.get('/projects'), api.get('/shares')]);
      setMyProjects(Array.isArray(pj) ? pj.filter(Boolean) : []);
      setSharesOut(Array.isArray(sh?.out) ? sh.out : []);
    } catch {
      setMyProjects([]); setSharesOut([]);
    } finally {
      setShareBusy(false);
    }
  }, [api]);
  const doShare = useCallback(async (project) => {
    if (!shareTarget) return;
    setShareBusy(true);
    try { await api.post('/shares', { itemType: 'project', itemId: project, withUserId: shareTarget.id }); await refreshShares(); }
    catch { /* surfaced by no state change */ } finally { setShareBusy(false); }
  }, [api, shareTarget, refreshShares]);
  const unShare = useCallback(async (shareId) => {
    setShareBusy(true);
    try { await api.delete(`/shares/${shareId}`); await refreshShares(); }
    catch { /* keep */ } finally { setShareBusy(false); }
  }, [api, refreshShares]);
  const sharedWithTarget = shareTarget ? sharesOut.filter((s) => s.withUserId === shareTarget.id) : [];
  const durations = pomodoro.durations || { focus: DEFAULT_FOCUS_MINUTES, break: DEFAULT_BREAK_MINUTES };
  
  // Slash command autocomplete state
  const [slashCommands, setSlashCommands] = useState([]);
  const [showAutocomplete, setShowAutocomplete] = useState(false);
  const [autocompleteSuggestions, setAutocompleteSuggestions] = useState([]);
  
  const inputRef = useRef(null);
  const scrollViewRef = useRef(null);
  const chatListRef = useMemo(() => bothRefs(slide.list, scrollViewRef), [slide.list]);
  useRestAtNewest(scrollViewRef, messages.length);

  // Fetch slash commands on mount
  useEffect(() => {
    const fetchSlashCommands = async () => {
      try {
        const response = await api.get('/turtle/commands');
        if (response.success) {
          setSlashCommands(response.commands || []);
        }
      } catch (error) {
        console.log('[Turtle] Failed to fetch slash commands:', error);
        // Fallback commands if server fails
        setSlashCommands([
          { command: '/note ', description: 'Save a quick note (#tag for board)' },
          { command: '/todo ', description: 'Add a todo (#tag for board)' },
          { command: '/pomodoro focus', description: 'Start 25m focus timer' },
          { command: '/pomodoro break', description: 'Start 5m break timer' },
          { command: '/pomodoro stop', description: 'Stop active timer' },
          { command: '/pomodoro stats', description: 'Show pomodoro stats' },
          { command: '/pomodoro settings', description: 'Adjust timer durations' },
          { command: '/photos', description: 'Open the Library' },
          { command: '/photos upload', description: 'Upload photos to the Library' },
          { command: '/vault', description: 'Open Password Vault' },
        ]);
      }
    };
    
    fetchSlashCommands();
  }, [api]);

  // Fetch chat history with lazy loading for inverted FlatList
  const fetchChatHistory = useCallback(async (isLoadMore = false) => {
    // Prevent overlapping fetches or fetching when we've hit the end
    if (isLoadingHistory || (!hasMoreHistory && isLoadMore)) return;

    try {
      setIsLoadingHistory(true);
      const currentOffset = isLoadMore ? historyOffset : 0;
      
      const res = await api.get(`/turtle/chat/history?limit=50&offset=${currentOffset}`);
      
      if (res && res.success) {
        setHistoryError(null);
        // DO NOT .reverse() - Keep newest messages first for inverted list
        const formattedMessages = res.messages
          // Board-scoped conversation turns (source 'app' + a board) live in
          // their board thread (ConversationsOverlay), not the main chat.
          // Inbound SHARES keep their board and still show here — they're
          // notifications ("shared X to BoardY"), and their source is the
          // share channel, never 'app'.
          .filter(msg => !(msg.board && msg.source === 'app'))
          .map(msg => ({
          id: msg._id,
          text: msg.text,
          timestamp: msg.createdAt,
          sender: msg.user._id === 1 ? 'user' : 'assistant',
          isTelegram: msg.source === 'telegram',
          // The interactive board this reply carried, stored server-side with
          // the message so its buttons are still there after a reload rather
          // than living only in the response that first delivered them.
          blocks: drawableBlocks(msg.blocks),
        }));

        // APPEND older messages to the end of the array (visually the top of
        // the screen). Offset/hasMore track RAW server rows (pre-filter) so
        // paging never skips or stalls.
        setMessages(prev => isLoadMore ? [...prev, ...formattedMessages] : formattedMessages);
        setHistoryOffset(currentOffset + 50);
        setHasMoreHistory(res.messages.length === 50);
      }
    } catch (error) {
      console.error('[TurtleChat] Failed to load history:', error);
      // Surface it. This used to log and nothing else, so a failed first page
      // left an empty chat with no explanation and no way to retry short of
      // leaving the tab — which is exactly what "failed to load" looks like to
      // a user. Only the FIRST page reports; a failed older-page fetch just
      // leaves the history where it is and retries on the next scroll.
      if (!isLoadMore) setHistoryError(error?.message || 'Could not reach the pond');
    } finally {
      setIsLoadingHistory(false);
    }
  }, [historyOffset, hasMoreHistory, isLoadingHistory, api]);

  // Pomodoro start/stop are emitted to the server; the synthetic timer card
  // (rendered below) reflects whatever the server reports for this session.
  // Since stop/complete acknowledgements come back through the socket, we
  // don't need to optimistically push system messages here.
  // The account's saved lengths, and where today sits in the cycle. Shared
  // with the desktop through users.settings — see utils/focusPlan.
  const focus = useFocusPlan();

  const handleStartTimer = useCallback((mode) => {
    // Name the minutes: the saved plan, and the long break on every fourth
    // finished session. Without this the server uses its own in-memory pair,
    // which does not survive a restart.
    pomodoro.start(mode, focus.minutesFor(mode));
  }, [pomodoro, focus]);

  /**
   * Stop whatever block is running — what `/pomodoro stop` does. (The bar's
   * own Stop key is FocusChrome's, which posts the same thing.)
   *
   * REST, not the `pomodoro-stop` socket emit this used to send: that emit
   * only ever reached the pond's OWN pomodoro, so once the countdown started
   * drawing task-linked blocks too (Mark: "any type of focus session") its
   * Stop would have been a dead button on half of them. `/pomodoro/stop`
   * cancels whichever timer is live, task-linked first — the same precedence
   * `focusCardFor` uses to decide what to draw — and bridges back over the
   * socket, so the planner's ring and the Lock Screen card go at the same
   * moment.
   */
  const handleStopTimer = useCallback(async () => {
    try {
      await api.post('/pomodoro/stop', {});
    } catch {
      // Offline. The pond still holds the block; the next read says so.
    }
  }, [api]);

  const handleCloseSettings = useCallback(() => {
    setShowSettings(false);
  }, []);

  const handleSaveSettings = useCallback(({ focusMinutes, breakMinutes, longBreakMinutes, longBreakEvery }) => {
    // Saved to the ACCOUNT, which is what makes it survive a pond restart
    // and show up on the desktop; the socket call keeps the server's
    // in-memory pair in step for anything that starts a timer without
    // naming a length.
    const saved = focus.save({
      focus: focusMinutes,
      break: breakMinutes,
      longBreak: longBreakMinutes,
      longBreakEvery,
    });
    pomodoro.updateDurations(saved.focus, saved.break);
    const longPart = saved.longBreakEvery > 0
      ? ` / ${saved.longBreak}m long every ${saved.longBreakEvery}`
      : ' / no long breaks';
    setMessages(prev => [{
      id: generateId(),
      text: `⚙️ Pomodoro settings updated: ${saved.focus}m focus / ${saved.break}m break${longPart}`,
      sender: 'system',
      timestamp: new Date().toISOString(),
    }, ...prev]);
  }, [pomodoro]);

  // Auto-hide the autocomplete whenever the input no longer starts with "/".
  // Covers every clear path (sending a slash command, manual erase, etc.)
  // without sprinkling setShowAutocomplete(false) at every site.
  useEffect(() => {
    if (!inputText.startsWith('/')) {
      setShowAutocomplete(false);
    }
  }, [inputText]);

  // Handle input changes for autocomplete
  const handleInputChange = (text) => {
    setInputText(text);
    markTyping();
    
    // Show autocomplete when typing /
    if (text.startsWith('/')) {
      const query = text.toLowerCase();
      const suggestions = [];
      
      slashCommands.forEach(cmd => {
        // Match command (server returns flat list like "/pomodoro focus")
        if (cmd.command.toLowerCase().startsWith(query)) {
          suggestions.push({
            text: cmd.command,
            description: cmd.description,
          });
        }
      });
      
      setAutocompleteSuggestions(suggestions);
      setShowAutocomplete(suggestions.length > 0);
    } else {
      setShowAutocomplete(false);
    }
  };

  // Apply autocomplete suggestion
  const applySuggestion = (suggestion) => {
    setInputText(suggestion.text + ' ');
    setShowAutocomplete(false);
    inputRef.current?.focus();
  };

  // Fetch history once on mount. Runs a SINGLE time (empty deps):
  // fetchChatHistory's identity changes after the first page loads (its deps
  // include historyOffset/hasMoreHistory), so depending on it here previously
  // re-fired a redundant page-0 refetch on every offset change.
  useEffect(() => {
    fetchChatHistory(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const addDebugLog = useCallback((stage, data) => {
    if (!debugMode) return;
    const logEntry = {
      id: Date.now().toString() + Math.random(),
      stage,
      data,
      timestamp: new Date().toLocaleTimeString(),
    };
    setDebugLogs(prev => [...prev, logEntry]);
    console.log(`[Turtle Debug] ${stage}:`, data);
  }, [debugMode]);

  const clearDebugLogs = () => setDebugLogs([]);

  // Handle opening vault with password
  const handleOpenVault = useCallback((password) => {
    console.log('[Turtle] Opening vault...');
    setVaultPassword(password);
    setIsVaultOpen(true);
  }, []);

  // Handle closing vault
  const handleCloseVault = useCallback(() => {
    console.log('[Turtle] Closing vault...');
    setIsVaultOpen(false);
    setVaultPassword(null);
  }, []);

  // Pick + attach an image to the next Claude message. Resizes to Claude's
  // recommended long-edge max (1568px) and JPEG-compresses so the base64
  // payload that rides the socket into the session stays small.
  // One place that turns ANY local image file into the attachment shape the
  // session sends: a JPEG no wider than Claude's 1568px, base64'd. Both
  // sources below end here, so the phone's camera roll and the vault produce
  // byte-identical attachments.
  const attachLocalImage = useCallback(async (uri, width) => {
    const actions = width && width > 1568 ? [{ resize: { width: 1568 } }] : [];
    const out = await ImageManipulator.manipulateAsync(uri, actions, {
      compress: 0.7,
      format: ImageManipulator.SaveFormat.JPEG,
      base64: true,
    });
    if (!out.base64) return;
    // Appends, and the cap is enforced HERE as well as at each picker: the two
    // sources can be used one after the other, so neither of them alone knows
    // how full the composer already is.
    setClaudeImages((prev) => (
      prev.length >= MAX_COMPOSER_IMAGES
        ? prev
        : [...prev, { base64: out.base64, mediaType: 'image/jpeg', uri: out.uri }]
    ));
  }, []);

  const pickFromCameraRoll = useCallback(async () => {
    try {
      const room = MAX_COMPOSER_IMAGES - claudeImages.length;
      if (room <= 0) { Alert.alert('That’s the limit', `You can attach up to ${MAX_COMPOSER_IMAGES} images to one message.`); return; }
      const res = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        quality: 1,
        // The system picker enforces the remaining room itself, so the user is
        // told before choosing rather than after.
        allowsMultipleSelection: room > 1,
        selectionLimit: room,
      });
      if (res.canceled || !res.assets?.length) return;
      // Sequential, not Promise.all: each one is a decode + re-encode of a
      // full-size photo, and running eight of those at once is how you get the
      // OS to kill the app for memory on an older phone.
      for (const asset of res.assets.slice(0, room)) {
        await attachLocalImage(asset.uri, asset.width);
      }
    } catch (e) {
      addDebugLog('Error', `Image pick failed: ${e.message}`);
    }
  }, [addDebugLog, attachLocalImage, claudeImages.length]);

  /**
   * A photo chosen out of the Turtle vault.
   *
   * The DISPLAY derivative, not the original: the server already keeps a
   * ~1600px variant, which is a hair over what Claude accepts and orders of
   * magnitude smaller than a 25MB raw. It has to come down to a file before
   * ImageManipulator can touch it — that library reads local paths, and
   * handing it an http URL is the kind of thing that works on one platform.
   */
  const pickFromVault = useCallback(async (picked) => {
    setShowVaultPicker(false);
    const items = (Array.isArray(picked) ? picked : [picked]).filter((it) => it?.id);
    if (!items.length) return;
    try {
      setVaultPickBusy(true);
      const base = getBaseUrl().replace(/\/api$/, '');
      // One at a time, and a failure on one does not lose the others: a pond
      // that drops a connection halfway through five photos should still
      // attach the four that arrived.
      let failed = 0;
      for (const item of items.slice(0, MAX_COMPOSER_IMAGES)) {
        try {
          const dl = await FileSystem.downloadAsync(
            `${base}${displayPath(item.id)}`,
            `${FileSystem.cacheDirectory}claude-attach-${item.id}.jpg`,
          );
          if (!dl?.uri) throw new Error('download failed');
          await attachLocalImage(dl.uri, item.width);
        } catch (e) {
          failed += 1;
          addDebugLog('Error', `Vault image pick failed: ${e.message}`);
        }
      }
      if (failed) {
        Alert.alert(
          failed === items.length ? 'Could not attach those photos' : 'Some photos didn’t attach',
          `${failed} of ${items.length} could not be fetched from your pond. Check the connection and try again.`,
        );
      }
    } finally {
      setVaultPickBusy(false);
    }
  }, [addDebugLog, attachLocalImage, getBaseUrl]);

  // The image key asks WHERE first. The phone's camera roll is not the only
  // library the user has — the vault is on the server, holds what the pond
  // uploaded, and may hold photos this phone has never had.
  const pickClaudeImage = useCallback(() => {
    Alert.alert('Attach a photo', undefined, [
      { text: 'Turtle photos', onPress: () => setShowVaultPicker(true) },
      { text: 'Phone library', onPress: () => { pickFromCameraRoll(); } },
      { text: 'Cancel', style: 'cancel' },
    ]);
  }, [pickFromCameraRoll]);

  // Send message handler
  const sendMessage = useCallback(async (overrideText) => {

    // overrideText (a string) lets the global CommandConsole inject a command
    // through this exact pipeline. The send button passes a press event (not a
    // string), so only honour a real string override; otherwise use the input.
    const injected = typeof overrideText === 'string' ? overrideText : null;
    const baseText = injected != null ? injected : inputText;

    // A Claude image with no caption is still sendable (image-only turn).
    const claudeImageReady = claudeUiMode === 'session' && claudeImages.length > 0;
    if ((!baseText.trim() && !claudeImageReady) || !isConnected) {
      addDebugLog('Error', 'Missing input or connection');
      return;
    }

    const currentInput = baseText.trim();

    // Best-practice mobile chat UX: dismiss the keyboard the moment the user
    // sends so the response (or pomodoro card) is visible without manual tap.
    // Covers every command path below since they all go through this function.
    Keyboard.dismiss();
    setShowAutocomplete(false);
    
    // ===== COMMAND INTERCEPTION (BEFORE AI) =====

    // /terminal — open a remote shell on the server (PowerShell/bash) and
    // run commands. Output + the working dir stream into the TerminalConsole.
    //   /terminal stop  → close the shell
    const terminalCmd = currentInput.match(/^\/terminal\b\s*(.*)$/is);
    if (terminalCmd) {
      const rest = (terminalCmd[1] || '').trim();
      setInputText('');
      if (/^(stop|exit|quit|close|end)$/i.test(rest)) {
        terminalStop();
        return;
      }
      claudeClose(); // mutually exclusive panels — hide Claude if it's open
      setTerminalFullscreen(true); // open full-screen
      if (rest) terminalSend(rest); // lazily opens the shell server-side
      else terminalStart();
      return; // STOP HERE — handled by the Terminal console
    }

    // While the terminal is open, a plain message is a shell command.
    if (terminalOpen && !currentInput.startsWith('/')) {
      setInputText('');
      terminalSend(currentInput);
      return; // STOP HERE — run as a command, not the chat AI
    }

    // /claude — open or talk to a persistent Claude Code session running in
    // the turtle-app dir on your Max/Pro subscription. Subcommands:
    //   /claude login  → sign in from the chat
    //   /claude stop   → end the session (or cancel a sign-in)
    // While a session is open, plain messages route to Claude until stop.
    const claudeCmd = currentInput.match(/^\/claude\b\s*(.*)$/is);
    if (claudeCmd) {
      const rest = (claudeCmd[1] || '').trim();
      setInputText('');
      if (/^(stop|exit|quit|end)$/i.test(rest)) {
        if (claudeUiMode === 'login') claudeLoginStop();
        else claudeStop();
        return;
      }
      if (/^login$/i.test(rest)) {
        terminalClose();
        claudeLogin();          // streams the sign-in URL into the console
        return;
      }
      // /claude admin <password> — full-access session (password gate + JWT).
      const adminMatch = rest.match(/^admin\b\s*(.*)$/is);
      if (adminMatch) {
        terminalClose();
        claudeStartAdmin((adminMatch[1] || '').trim()); // password sent, not echoed
        return;
      }
      terminalClose();          // mutually exclusive panels — hide the terminal
      if (rest) { const imgs = claudeImages; setClaudeImages([]); claudeSend(rest, imgs); } // lazily opens the session
      else claudeStart();
      return; // STOP HERE — handled by the Claude console
    }

    // While signing in, a plain message is the pasted OAuth code.
    if (claudeUiMode === 'login' && !currentInput.startsWith('/')) {
      setInputText('');
      claudeLoginInput(currentInput);
      return; // STOP HERE — routed to the sign-in flow
    }

    // While a Claude session is open, plain messages go to it — with an
    // optional attached image, sent as a base64 block into the session.
    if (claudeUiMode === 'session' && !currentInput.startsWith('/')) {
      setInputText('');
      const imgs = claudeImages;
      setClaudeImages([]);
      claudeSend(currentInput, imgs);
      return; // STOP HERE — routed to Claude, not the chat AI
    }

    // Check for /vault command
    const vaultMatch = currentInput.match(VAULT_COMMAND_REGEX);
    if (vaultMatch) {
      const password = vaultMatch[1] || null;
      
      setMessages(prev => [{
        id: generateId(),
        text: currentInput,
        sender: 'user',
        timestamp: new Date().toISOString(),
      }, ...prev]);
      
      setInputText('');
      handleOpenVault(password);
      
      setMessages(prev => [{
        id: generateId(),
        text: '🔐 Opening Password Vault...',
        sender: 'system',
        timestamp: new Date().toISOString(),
      }, ...prev]);
      
      return; // STOP HERE - don't send to AI
    }

    // /search <text> — the global search page, seeded with the text (typing
    // it still filters the transcript live; sending it searches everything).
    if (currentInput.toLowerCase().startsWith('/search')) {
      const seed = currentInput.slice(7).trim();
      setInputText('');
      Keyboard.dismiss();
      openGlobalSearch(seed);
      return;
    }

    // Check for /pomodoro commands
    if (currentInput === '/pomodoro focus' || currentInput.startsWith('/pomodoro focus ')) {
      
      setMessages(prev => [{
        id: generateId(),
        text: currentInput,
        sender: 'user',
        timestamp: new Date().toISOString(),
      }, ...prev]);
      
      setInputText('');
      handleStartTimer('focus');
      
      return; // STOP HERE - don't send to AI
    }
    
    if (currentInput === '/pomodoro break' || currentInput.startsWith('/pomodoro break ')) {
      
      setMessages(prev => [{
        id: generateId(),
        text: currentInput,
        sender: 'user',
        timestamp: new Date().toISOString(),
      }, ...prev]);
      
      setInputText('');
      handleStartTimer('break');
      
      return; // STOP HERE - don't send to AI
    }
    
    if (currentInput === '/pomodoro stop') {
      
      setMessages(prev => [{
        id: generateId(),
        text: currentInput,
        sender: 'user',
        timestamp: new Date().toISOString(),
      }, ...prev]);
      
      setInputText('');
      handleStopTimer();
      
      return; // STOP HERE - don't send to AI
    }
    
    if (currentInput === '/pomodoro settings') {

      setMessages(prev => [{
        id: generateId(),
        text: currentInput,
        sender: 'user',
        timestamp: new Date().toISOString(),
      }, ...prev]);

      setInputText('');
      setShowSettings(true);

      setMessages(prev => [{
        id: generateId(),
        text: '⚙️ Opening Pomodoro settings...',
        sender: 'system',
        timestamp: new Date().toISOString(),
      }, ...prev]);

      return; // STOP HERE - don't send to AI
    }

    if (currentInput === '/pomodoro stats') {

      setMessages(prev => [{
        id: generateId(),
        text: currentInput,
        sender: 'user',
        timestamp: new Date().toISOString(),
      }, ...prev]);

      setInputText('');

      try {
        const stats = await api.get(
          `/pomodoro/stats?sessionId=${encodeURIComponent(pomodoro.sessionId)}&limit=200`
        );
        setMessages(prev => [{
          id: generateId(),
          type: 'stats',
          stats,
          sender: 'system',
          timestamp: new Date().toISOString(),
          text: '',
        }, ...prev]);
      } catch (err) {
        setMessages(prev => [{
          id: generateId(),
          text: `⚠️ Could not load stats: ${err && err.message ? err.message : err}`,
          sender: 'system',
          timestamp: new Date().toISOString(),
        }, ...prev]);
      }

      return; // STOP HERE - don't send to AI
    }
    
    // Check for /photos commands
    if (currentInput === '/photos') {
      
      setMessages(prev => [{
        id: generateId(),
        text: currentInput,
        sender: 'user',
        timestamp: new Date().toISOString(),
      }, ...prev]);
      
      setInputText('');
      setIsLoading(false);
      setIsGalleryOpen(true);
      
      setMessages(prev => [{
        id: generateId(),
        text: '📸 Opening the Library...',
        sender: 'system',
        timestamp: new Date().toISOString(),
      }, ...prev]);
      
      return; // STOP HERE - don't send to AI
    }
    
    // Check for /photos upload command - opens gallery in upload mode
    if (currentInput === '/photos upload') {
      
      setMessages(prev => [{
        id: generateId(),
        text: currentInput,
        sender: 'user',
        timestamp: new Date().toISOString(),
      }, ...prev]);
      
      setInputText('');
      setIsLoading(false);
      // Open gallery and trigger upload immediately
      setGalleryAutoUpload(true);
      setIsGalleryOpen(true);
      
      setMessages(prev => [{
        id: generateId(),
        text: '📸 Opening the Library for upload...',
        sender: 'system',
        timestamp: new Date().toISOString(),
      }, ...prev]);
      
      return; // STOP HERE - don't send to AI
    }
    
    // /note <text> — create a plain note via /api/turtle/note. The
    // server-side handler is shared with the web app's /note slash
    // command and the share extension (when text is shared without an
    // image). We support an optional project-tag suffix with `#tag`
    // patterns, matching the web command's syntax.
    // Examples:
    //   /note Buy more filament #3D PRINT
    //   /note Remember to email Sarah
    {
      const m = currentInput.match(/^\/note\s+(.+)$/i);
      if (m) {
        const raw = m[1].trim();
        // Pull out any #tag tokens. Stop at the first non-tag word so a
        // hashtag in the middle of a sentence isn't accidentally consumed.
        const tags = [];
        const content = raw.replace(/(^|\s)#([\w\-][\w\- ]*?)(?=$|\s#)/g, (full, lead, tag) => {
          tags.push(tag.trim());
          return '';
        }).trim();

        setMessages(prev => [{
          id: generateId(),
          text: currentInput,
          sender: 'user',
          timestamp: new Date().toISOString(),
        }, ...prev]);
        setInputText('');
        setIsLoading(false);

        try {
          // Through the outbox: offline, the note is parked and lands on reconnect.
          const r = await sendOrQueue(api, { method: 'post', path: '/turtle/note', label: 'note', body: {
            content: content || raw,
            description: '',
            type: 'note',
            tags,
            done: false,
          } });
          const res = r.queued ? { success: true } : r.result;
          setMessages(prev => [{
            id: generateId(),
            text: res?.success === false
              ? `⚠️ Could not save: ${res?.error || 'unknown error'}`
              : `📝 Note saved${r.queued ? ' (offline · will sync)' : ''}${tags.length ? ` · tags: ${tags.join(', ')}` : ''}`,
            sender: 'system',
            timestamp: new Date().toISOString(),
          }, ...prev]);
        } catch (e) {
          setMessages(prev => [{
            id: generateId(),
            text: `⚠️ Could not save note: ${e.message || e}`,
            sender: 'system',
            timestamp: new Date().toISOString(),
          }, ...prev]);
        }
        return;
      }
    }

    // /todo <text> — same as /note but creates a todo (type='todo'),
    // surfaced separately in the NotesScreen filter. Same #tag suffix
    // support.
    {
      const m = currentInput.match(/^\/todo\s+(.+)$/i);
      if (m) {
        const raw = m[1].trim();
        const tags = [];
        const content = raw.replace(/(^|\s)#([\w\-][\w\- ]*?)(?=$|\s#)/g, (full, lead, tag) => {
          tags.push(tag.trim());
          return '';
        }).trim();

        setMessages(prev => [{
          id: generateId(),
          text: currentInput,
          sender: 'user',
          timestamp: new Date().toISOString(),
        }, ...prev]);
        setInputText('');
        setIsLoading(false);

        try {
          // Through the outbox: offline, the todo is parked and lands on reconnect.
          const r = await sendOrQueue(api, { method: 'post', path: '/turtle/note', label: 'todo', body: {
            content: content || raw,
            description: '',
            type: 'todo',
            tags,
            done: false,
          } });
          const res = r.queued ? { success: true } : r.result;
          setMessages(prev => [{
            id: generateId(),
            text: res?.success === false
              ? `⚠️ Could not save: ${res?.error || 'unknown error'}`
              : `✅ Todo added${r.queued ? ' (offline · will sync)' : ''}${tags.length ? ` · tags: ${tags.join(', ')}` : ''}`,
            sender: 'system',
            timestamp: new Date().toISOString(),
          }, ...prev]);
        } catch (e) {
          setMessages(prev => [{
            id: generateId(),
            text: `⚠️ Could not save todo: ${e.message || e}`,
            sender: 'system',
            timestamp: new Date().toISOString(),
          }, ...prev]);
        }
        return;
      }
    }

    // ===== END COMMAND INTERCEPTION =====

    // Add user message to chat
    const userMessage = {
      id: generateId(),
      text: currentInput,
      sender: 'user',
      timestamp: new Date().toISOString(),
    };

    setMessages(prev => [userMessage, ...prev]);
    setInputText('');
    setIsLoading(true);
    clearDebugLogs();

    try {
      addDebugLog('AI Request', `Sending: "${currentInput}"`);
      
      // Prepare chat history
      const chatHistoryArray = messages
        .filter(msg => msg.sender === 'user' || msg.sender === 'assistant')
        .slice(0, 10) // Grab 10 newest
        .reverse() // Flip chronological for AI context
        .map(msg => ({
          role: msg.sender === 'user' ? 'user' : 'assistant',
          content: msg.text
        }));
      
      // Send to AI
      const aiResponse = await api.post('/turtle/chat', {
        message: currentInput,
        history: chatHistoryArray,
      }, {}, { timeoutMs: CHAT_TIMEOUT_MS });

      const { reply, intent, blocks } = aiResponse;
      const board = drawableBlocks(blocks);

      // Add AI reply, with whatever interactive cards it carried.
      setMessages(prev => [{
        id: generateId(),
        text: reply || 'Command processed.',
        sender: 'assistant',
        timestamp: new Date().toISOString(),
        blocks: board,
      }, ...prev]);

      // A proposed call against Turtle's own API. It must not auto-run — the
      // whole point of a proposal is that the person decides. It becomes a
      // card. (The encrypted auto-execute path that used to sit behind this
      // is gone: the server's /api/execute was removed with it, 2026-09-10.)
      // The server emits a proposed write BOTH ways — as an `intent` (this
      // card, which is all this app used to understand) and as a `call` action
      // inside the board. That is deliberate: the web app renders only blocks,
      // and the two clients ship on different days. Now that this app draws
      // blocks too, showing both would put two buttons on screen for one
      // change, and a user cannot tell whether pressing both does it twice. The
      // block wins — it is the one that names the real effect underneath it.
      const proposal = readProposal(intent);
      if (proposal && blocksCoverProposal(board, proposal)) {
        // Already on screen as a button. Nothing more to add.
      } else if (proposal) {
        setMessages(prev => [{
          id: generateId(),
          type: 'apiProposal',
          proposal,
          sender: 'system',
          timestamp: new Date().toISOString(),
        }, ...prev]);

      }
    } catch (error) {
      console.error('[AI Chat] Error:', error);
      setMessages(prev => [{
        id: generateId(),
        text: `⚠️ ${error.message}`,
        sender: 'error',
        timestamp: new Date().toISOString(),
      }, ...prev]);
    } finally {
      setIsLoading(false);
    }
  }, [inputText, claudeImages, isConnected, getBaseUrl, api, messages, token, debugMode, addDebugLog, handleOpenVault, handleStartTimer, handleStopTimer, durations, claudeUiMode, claudeSend, claudeStart, claudeStartAdmin, claudeStop, claudeLogin, claudeLoginInput, claudeLoginStop, claudeClose, terminalOpen, terminalSend, terminalStart, terminalStop, terminalClose]);

  // Consume a command pushed from the global CommandConsole. Fires once per
  // dispatch through the same send pipeline as typing it; waits for the
  // connection so an early dispatch isn't dropped.
  useEffect(() => {
    if (pendingCommand && isConnected) {
      sendMessage(pendingCommand);
      clearPendingCommand();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingCommand, isConnected]);

  // Memoized — this is a ~93-key StyleSheet.create; rebuilding it on every
  // render (i.e. every keystroke) was pure waste. theme is identity-stable
  // per ThemeContext; insets changes only on rotation/inset changes.
  const styles = useMemo(() => createStyles(theme, insets), [theme, insets]);
  // Padding is layout-affecting, so a fresh object per render makes FlashList
  // re-measure the list on renders that changed nothing about it. Only these
  // three values matter; dockHeight is already gated to one update after the
  // keyboard settles rather than one per frame.
  const chatContentStyle = useMemo(() => ({
    // Chronological (non-inverted) list: paddingTop reserves room for the chat
    // header bar above; paddingBottom is clearance under the composer dock so
    // the newest message isn't hidden behind it.
    paddingHorizontal: theme.spacing.sm,
    paddingTop: headerBottom,
    paddingBottom: dockHeight,
  }), [theme.spacing.sm, headerBottom, dockHeight]);

  // Stable chat renderItem — an inline arrow gave the FlashList a NEW
  // renderItem identity every render (every keystroke), defeating the
  // ViewHolder's built-in memo and re-rendering every visible message row.
  /**
   * Run a proposal the user approved.
   *
   * Dispatched through the same `api` wrapper every other screen uses, so it
   * carries the session token and the same base URL — the assistant gets no
   * privileged channel of its own. The resolved string is what the card shows;
   * a throw is what it shows as a failure, message and all.
   */
  const runProposal = useCallback(async (proposal) => {
    const send = api[proposal.method.toLowerCase()];
    if (typeof send !== 'function') throw new Error(`Can't send a ${proposal.method} request.`);
    const path = requestPath(proposal);
    // GET and DELETE take no body in this wrapper; the rest do.
    const result = proposal.body && (proposal.method !== 'DELETE')
      ? await send(path, proposal.body)
      : await send(path);
    // Deliberately no chat refresh here: the only loader on this screen
    // reloads the transcript from the server, which would replace the local
    // message list and take this card — and its result — with it.
    return typeof result?.message === 'string' ? result.message : `${summarise(proposal)} — done.`;
  }, [api]);

  /**
   * An `ask` button types for the user.
   *
   * Routed through the same `sendMessage` a typed message uses (it already
   * takes an override string for the global command console), so the turn is
   * indistinguishable from one they wrote themselves — same history, same
   * interception, same log.
   */
  const askAsUser = useCallback((text) => {
    const trimmed = String(text || '').trim();
    if (trimmed) sendMessage(trimmed);
  }, [sendMessage]);

  /** An `open` button jumps to a tab. Unmapped screens never reach here —
   *  `tabForScreen` returns null and the button reports it instead. */
  const navigateFromBlock = useCallback((tab, params) => {
    tapHaptic();
    navigation.navigate(tab, params || undefined);
  }, [navigation]);

  const renderMessage = useCallback(({ item: message }) => {
    if (message.type === 'apiProposal' && message.proposal) {
      // Guarded because the proposal is model-supplied: its shape is validated
      // by readProposal, but "validated" and "renders" are different claims,
      // and a bad card must not take the whole transcript down with it.
      return (
        <ErrorBoundary label="This proposal" compact>
          <ApiProposalCard
            proposal={message.proposal}
            theme={theme}
            onConfirm={runProposal}
          />
        </ErrorBoundary>
      );
    }

    let textToRender = message.text;
    let extractedImage = null;
    const match = message.text?.match(/\[IMG:(.+?)\]/);
    if (match) {
      extractedImage = match[1];
      textToRender = message.text.replace(match[0], '').trim();
    }

    if (message.type === 'stats' && message.stats) {
      return (
        <View style={styles.timerBubble}>
          <PomodoroStatsCard stats={message.stats} theme={theme} />
        </View>
      );
    }

    // A focus block that finished. Full width rather than a bubble: nobody
    // said it — it is the pond reporting a thing that happened at a time.
    if (message.type === 'focusLog' && message.focusLine) {
      return (
        <FocusLogMessage
          line={message.focusLine}
          onPick={openFocusPlanner}
          theme={theme}
        />
      );
    }

    // Robust URL generation that handles trailing slashes and double '/api'.
    const buildImageUrl = (filename) => {
      const base = getBaseUrl().replace(/\/+$/, '').replace(/\/api$/, '');
      return `${base}/api/media/raw/${filename}`;
    };

    // The reply's interactive board, drawn UNDER the bubble rather than inside
    // it. A bubble is capped at 80% and gets tighter with every nested view; a
    // form in there would be unusable. Sitting below at 92% matches
    // ApiProposalCard, which is the other thing on this screen asking to be
    // read before it is pressed.
    const board = message.sender === 'assistant' ? drawableBlocks(message.blocks) : [];

    // TWO WAYS TO TAKE THE WORDS, because they answer different questions.
    //
    // LONG-PRESS is the platform's own text selection — handles, a magnifier,
    // the system Copy — so you can lift a sentence out of an answer, or one
    // line of a list, rather than the whole message. It comes from `selectable`
    // on the text itself (see MarkdownText), not from a handler here.
    //
    // THE KEY beside the timestamp takes the whole message in one tap, which
    // is the common case and used to be what long-press did. The two could not
    // both be long-press: selectable text consumes the gesture, and the one
    // that had to become visible is the one nothing on screen announced
    // (STYLE-RULES: a gesture alone is half a feature).
    const bubble = (
      <SentRise
        id={message.id}
        fresh={message.sender === 'user' && justMade(message.timestamp)}
        style={[
        styles.messageBubble,
        message.isWelcome ? styles.welcomeBubble :
        message.sender === 'user' ? styles.userBubble :
        message.sender === 'error' ? styles.errorBubble : styles.serverBubble,
        // Telegram Style: If there's an image, remove padding so it sits flush to the edges
        extractedImage && { paddingVertical: 4, paddingHorizontal: 4 }
      ]}>
        {extractedImage && (
          <Image
            source={{ uri: buildImageUrl(extractedImage) }}
            style={{
              width: 240,
              aspectRatio: 1,
              borderRadius: 10, // Inner radius slightly tighter than outer bubble
              marginBottom: textToRender ? 6 : 0,
              backgroundColor: 'rgba(0,0,0,0.1)'
            }}
            contentFit="cover"
            cachePolicy="memory-disk"
            // The bubble's row is recycled by the list: without a key the
            // previous message's picture shows here until this one arrives.
            recyclingKey={extractedImage}
          />
        )}
        {textToRender ? (
          message.sender === 'user' ? (
            <Text
              // Your own messages select too: the commonest thing to lift out
              // of a transcript is the prompt you typed, to send again.
              selectable
              style={[
                styles.messageText,
                styles.userText,
                // Re-inject padding for text if it was removed by the image container
                extractedImage && { paddingHorizontal: 8, paddingBottom: 4 }
              ]}
            >
              {textToRender}
            </Text>
          ) : (
            // Turtle's replies carry Markdown (headings, lists, code, bold…);
            // render it instead of showing the raw markers.
            <View style={extractedImage ? { paddingHorizontal: 8, paddingBottom: 4 } : null}>
              <MarkdownText
                text={textToRender}
                theme={theme}
                insideScroller
                style={[styles.messageText, message.isWelcome ? styles.welcomeText : styles.serverText]}
              />
            </View>
          )
        ) : null}
        {!message.isWelcome && (
          <View style={[
            styles.messageMeta,
            // Adjust the row's position if inside a photo bubble
            extractedImage && { paddingHorizontal: 8, paddingBottom: 2 }
          ]}>
            {/* The whole message, in one tap. Beside the timestamp because
                that corner is already the bubble's margin — the words keep
                the full width, and nothing floats over the text it copies.
                Icon only: a "Copy" label next to a 10pt time would be the
                loudest thing in the bubble. */}
            {textToRender ? (
              <CopyKey
                text={textToRender}
                label={false}
                size={12}
                color={theme.colors.textMuted}
                doneColor={theme.colors.accentSuccess || theme.colors.textMuted}
                accessibilityLabel="Copy this message"
                testID="chat-copy-message"
              />
            ) : null}
            <Text style={styles.timestamp}>
              {new Date(message.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
            </Text>
          </View>
        )}
        {message.isTelegram && (
          <View style={{ backgroundColor: 'rgba(0, 136, 204, 0.8)', borderRadius: 4, paddingHorizontal: 5, paddingVertical: 2, marginTop: 6, alignSelf: 'flex-end', ...(extractedImage && { marginRight: 6, marginBottom: 4 }) }}>
            <Text style={{ fontSize: 9, color: '#fff', fontWeight: 'bold' }}>TG</Text>
          </View>
        )}
      </SentRise>
    );

    if (!board.length) return bubble;

    return (
      <View>
        {bubble}
        {/* The board is the least trustworthy thing this screen renders — a
            structure the assistant composed, rebuilt server-side but still
            arbitrary in its depth and values. drawableBlocks drops kinds it
            does not know; this catches the ones it DOES know that still fail to
            draw. The bubble stays either way, so the reply survives its board. */}
        <ErrorBoundary label="This board" compact>
          <ChatBlocks
            blocks={board}
            theme={theme}
            api={api}
            onAsk={askAsUser}
            onNavigate={navigateFromBlock}
          />
        </ErrorBoundary>
      </View>
    );
  }, [styles, theme, getBaseUrl, runProposal, api, askAsUser, navigateFromBlock, openFocusPlanner]);

  // Smoothly ease the chat layout whenever a top-of-chat element is added or
  // removed (the queued-task banner, the finished banner, or the pomodoro card).
  // Without this the messages list snaps to its new height the instant the
  // banner mounts, so the session view briefly collides with / is overset by the
  // absolute header. Diffing a signature DURING render schedules the animation
  // for THIS commit — a useEffect would fire one commit too late and miss the
  // first appearance (the exact case the user hit).
  //
  // ABOVE the gallery's early return, and it has to stay there: it used to sit
  // below, so opening the gallery rendered this component with one hook fewer
  // than the render before it. React takes the whole screen down for that
  // ("Rendered fewer hooks than during the previous render") — a crash sitting
  // one tap away the entire time. Scanned for now, see
  // utils/__tests__/hooksAfterReturn.scan.test.js.
  // The running focus block used to be a third flag here: it was a band on
  // this header and so it changed the MEASURED header height. It is app chrome
  // now (components/FocusChrome), which animates the top inset for the whole
  // app — including this header — so the flag would be a second animation laid
  // over the first. The finished block was a flag here too, for the card above
  // the composer; it is a row inside the list now, and the list animates its
  // own insertions.
  const chatTopLayoutSig = `${claudeQueue.length > 0}|${showDoneBanner}`;
  const prevChatTopLayoutSig = useRef(chatTopLayoutSig);
  if (prevChatTopLayoutSig.current !== chatTopLayoutSig) {
    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    prevChatTopLayoutSig.current = chatTopLayoutSig;
  }

  // Show Media Gallery overlay when open
  if (isGalleryOpen) {
    return (
      <View style={[styles.container, { flex: 1 }]}>
        <MediaGallery 
          onClose={() => {
            setIsGalleryOpen(false);
            setGalleryAutoUpload(false);
          }} 
          autoUpload={galleryAutoUpload}
        />
      </View>
    );
  }


  return (
    <Reanimated.View
      // Column lift is ALWAYS attached; the worklet itself returns 0 in a Claude
      // session (where the background must stay static and the dock lifts
      // instead). Gating inside the worklet — not by swapping for null here —
      // avoids a stale transform sticking on the session→chat handoff.
      style={[styles.container, { flex: 1 }]}
    >
      {/* Faint turtle watermark — a WhatsApp-style chat backdrop. First child
          so it sits behind everything; the inverted message list above is
          transparent, so it shows through softly between bubbles. Tinted +
          extremely low opacity so it never competes with the messages. */}
      <View pointerEvents="none" style={styles.chatWatermarkWrap}>
        <Image
          source={turtleLogo}
          style={styles.chatWatermark}
          contentFit="contain"
          tintColor={theme.colors.textPrimary}
        />
      </View>

      {/* Chat header bar — the self-chat identity (avatar + name) and Search on
          one solid bar pinned to the top, plus a SECOND row of Claude session
          controls while a session is open. Replaces the old free-floating
          corner icons + bare safe-area tint strip. It overlays the inverted
          message list (WhatsApp-style — messages scroll beneath it); the list
          gets a matching top inset (CHAT_HEADER_BAR_HEIGHT) so the oldest
          visible message clears the bar. zIndex stays 101 (below the vault
          overlay at 200, so the vault still covers the header). */}
      <Animated.View
        // The measured height feeds the transcript's top padding, the Claude
        // console's room math and the history strip — so all three sit exactly
        // one gap below the header's REAL bottom edge instead of below an
        // estimate. onLayout reports layout height, so the counter-lift
        // transform above doesn't skew it.
        onLayout={(e) => {
          const h = Math.round(e.nativeEvent.layout.height);
          if (h > 0) setChatHeaderH((prev) => (prev === h ? prev : h));
        }}
        style={[
          styles.chatHeader,
          { paddingTop: insets.top + HEADER_PAD_TOP, transform: [{ translateY: Animated.multiply(slide.hidden, -1) }] },
        ]}
      >
        {/* OPAQUE surface, built in layers rather than a flat fill — the chat no
            longer reads through it, so the depth has to come from the header
            itself. Blur is gone with the transparency (there is nothing behind
            it to frost any more):
              1) the opaque base   — styles.chatHeader's backgroundColor
              2) accent wash       — the user's tint, strongest at the status bar
              3) gloss             — a light sheen over the top, the same polish
                                     the Claude console's glass carries
              4) accent hairline   — the bottom edge (see styles.headerEdge)
            All four are bounded to 100% height so nothing overflows, which lets
            the header keep a real drop shadow instead of clipping it. */}
        <DownWash
          colors={[
            (theme.colors.accent || theme.colors.accentInfo) + '24',
            (theme.colors.accent || theme.colors.accentInfo) + '0A',
            'transparent',
          ]}
          locations={[0, 0.55, 1]}
        />
        <DownWash
          colors={theme.mode === 'dark'
            ? ['rgba(255,255,255,0.10)', 'rgba(255,255,255,0.03)', 'transparent']
            : ['rgba(255,255,255,0.55)', 'rgba(255,255,255,0.16)', 'transparent']}
          locations={[0, 0.5, 1]}
          style={styles.headerGloss}
        />
        <View pointerEvents="none" style={styles.headerEdge} />

        {/* The running focus block used to be a full-bleed band here, above
            the title. It is on EVERY page now (components/FocusChrome), which
            reaches this header the same way it reaches the rest of the app:
            through the top inset this header already pads itself by. */}

        {/* SELF-CHAT IDENTITY BAR.
            This header used to carry Friends, Conversations, Link-desktop and
            Settings. All four now live on the Profile tab, so the chat reads as
            a conversation with YOURSELF rather than a toolbar: your avatar and
            name, tapping through to the profile.

            The turtle mark's long-press — the hidden route into the server
            terminal — is preserved on this row, since nothing else exposes it.

            Height is unchanged (CHAT_HEADER_BAR_HEIGHT), which the transcript's
            top padding and the history-error strip both depend on. */}
        {/* Row 1 — identity. Row 2 (below, session only) carries the Claude
            controls, so the title never has to share this row with them: the
            single-row card header they used to live on truncated the title to
            "Claude x Turtle | Ad…". */}
        <View style={styles.headerTopRow}>
        <TouchableOpacity
          style={[styles.identityBar, claudeMarkShown && styles.identityBarOnRidge]}
          activeOpacity={0.7}
          onPress={() => { tapHaptic(); navigation.navigate('Profile'); }}
          delayLongPress={400}
          onLongPress={() => {
            confirmBuzz();
            claudeClose();
            setTerminalFullscreen(true);
            terminalStart();
          }}
          accessibilityRole="button"
          accessibilityLabel="Your profile"
          accessibilityHint="Opens your profile. Long-press to open the server terminal."
        >
          {/* Avatar in an accent ring, with a live presence dot on its corner —
              the same language the Claude console's status pill uses, so the
              chat's connection state is legible without a banner. In a Claude
              session there is NO ring: Claude's mark is not an avatar in a
              circle, it hangs over the ridge under this row (see the peek
              below), and the title stands on its own. Signing in keeps the
              ring and its door glyph. */}
          {!claudeMarkShown && (
          <View style={styles.identityAvatarWrap}>
            <View style={styles.identityAvatarRing}>
              {inClaudeSession ? (
                claudeUiMode === 'login' ? (
                  <Icon
                    name="login-variant"
                    size={20}
                    color={theme.colors.accentInk}
                  />
                ) : null
              ) : selfAvatarUrl ? (
                <Image
                  source={{ uri: selfAvatarUrl }}
                  style={styles.identityAvatarImg}
                  contentFit="cover"
                  cachePolicy="memory-disk"
                  transition={150}
                />
              ) : (
                <AnimalAvatar id={authIdentity || 'anon'} size={30} animal={myAnimal} />
              )}
            </View>
            <View
              style={[
                styles.identityDot,
                { backgroundColor: isConnected ? (theme.colors.accentSuccess || '#4ADE80') : theme.colors.accentWarning },
              ]}
            />
          </View>
          )}

          {/* Name over a live status line. In a Claude session the handle is the
              session itself — "Claude x Turtle", with "| Admin" appended in the
              warning accent for an elevated session (the two-weight treatment
              the console card used to carry). Outside a session it's you, over
              a subtitle of whatever the chat is doing right now. */}
          {/* THE RIDGE, in two pieces with the title standing in the gap: a
              short lead-in from the screen's edge here, and the long run
              after the title (below) that carries on under Claude's hands
              to the far edge. The bar centres its children, so the title's
              middle and the rule are the same line without measuring
              either. Nothing is painted behind the words to hide a line —
              there is no line there to hide. */}
          {/* Only in a session: this short stub runs from the screen's edge to
              the title, through the space the avatar vacates. On the notes
              header the avatar is still there and the ridge starts after the
              name — the line that matters is the long run below, which is the
              ledge the hands hold. */}
          {claudeMarkShown && <View pointerEvents="none" style={styles.claudeRidgeLead} />}
          {/* One style OR the other — never the ridge style layered over
              identityText. That one carries `flex: 1`, and in Yoga a
              `flex: 1` still in the merged style turns `flexBasis: 'auto'`
              into a basis of ZERO: the title was laid out 0pt wide and the
              header shipped with no name in it (a browser does the
              opposite, which is why the mock-up looked right). */}
          <View style={markShown ? styles.identityTextOnRidge : styles.identityText}>
            {inClaudeSession ? (
              <Text style={styles.identityName} numberOfLines={1}>
                {claudeUiMode === 'login' ? 'Claude sign-in' : (
                  <>
                    <Text style={styles.identityNameThin}>Claude x Turtle</Text>
                    {claude.admin ? <Text style={styles.identityNameAdmin}> | Admin</Text> : null}
                  </>
                )}
              </Text>
            ) : (
              <Text style={styles.identityName} numberOfLines={1}>{selfName}</Text>
            )}
            <Text style={styles.identitySub} numberOfLines={1}>
              {!isConnected ? 'Offline'
                : inClaudeSession
                  ? (claudeUiMode === 'login' ? 'Signing in…' : claude.admin ? 'Admin session' : 'Claude session')
                  : claudeBusy ? 'Claude is working…' : 'Notes to self'}
            </Text>
          </View>
          {markShown && (
            <View pointerEvents="none" style={styles.claudeRidge} testID="claude-ridge" />
          )}

          {/* The 22pt turtle logo that used to sit here is gone: the drawing
              over the ridge IS the brand mark now, in both states, and two
              marks in one corner left neither of them room. See `markShown`. */}
        </TouchableOpacity>
        {/* Search used to sit here, as a sibling of the identity bar. It is
            in the composer's top-right corner now (Mark, 2026-11-16) — the
            same corner a session's controls take, so that corner means the
            same thing in both states and this row is the mark's alone. */}

        {/* Claude's mark, OVER THE LEDGE. The ridge (inside the identity bar,
            above) is the row's centre line; the mark is hung from that line
            by its own ledge — the height the sketch was drawn to hang over —
            so the face is above the rule and the fingers come down across
            it. It is AFTER the ridge in the tree and its hands are filled
            with the header's own colour, so the rule passes UNDER them: he
            is holding on to the ledge, not drawn on top of a line.

            The title is centred on the same line, so the name and the
            drawing are level by construction.

            HE TAKES THE TAP HIMSELF (Mark, 2026-11-16). It used to fall
            through to the identity bar and open Profile, which is a door
            nobody was aiming for when they prodded a drawing — the rest of
            the bar still opens it. Poked, he rocks; poked once too often he
            goes off the ledge and climbs back (components/turtlePoke). */}
        {markShown && (
          <>
            <View style={styles.claudePeek} testID="claude-mark-peek">
              {/* ALIVE: he breathes, blinks and looks about; for as long as a
                  turn is in flight he THINKS, with one finger at the corner
                  of his mouth and his eyes rolled up and away.

                  WHEN HE IS UP depends on whose header it is. A Claude
                  session: the moment it starts, and for the whole of it. The
                  NOTES TO SELF header: not at all, until you type — and then
                  he jumps up over the ledge to see what you are writing, and
                  sinks back when you stop. */}
              <ClaudeTurtleBuddy
                size={CLAUDE_PEEK_WIDTH}
                pokeable
                up={markUp}
                // …and he only THINKS inside the log. A turn can still be in
                // flight after you close it (the pond keeps working, which is
                // what the subtitle says), and the thinking pose then belongs
                // to a conversation that is no longer on screen — on the
                // Notes to self header he reads what you are writing instead.
                // Mark, 2026-11-18: the hand was being left behind on this
                // page. ClaudeTurtleBuddy drops the pose for a figure that is
                // down as well, so neither half can strand it.
                thinking={claudeBusy && claudeMarkShown}
                // …and while you are writing to him he reads the line
                // instead: eyes down, head dipped after them.
                typing={claudeTyping}
                // Turned so both hands rest on the ridge. As drawn, the left
                // one droops below the rule and the right barely reaches it.
                tilt={CLAUDE_MARK_LEVEL}
                // LIGHT: the felt-pen drawing — orange line, hands filled
                // with the header's own colour so the ridge passes under
                // them. DARK (Mark, 2026-11-15): a white figure with a black
                // line — face and hands solid white, eyes and smile black.
                color={theme.mode === 'dark' ? CLAUDE_MARK_NIGHT.line : undefined}
                handFill={theme.mode === 'dark' ? CLAUDE_MARK_NIGHT.fill : theme.colors.background}
                faceFill={theme.mode === 'dark' ? CLAUDE_MARK_NIGHT.fill : 'none'}
              />
            </View>
          </>
        )}
        </View>

        {/* NO second row. The session's controls used to sit here, which
            made the header a row taller in a session than out of one — so
            its edge, and everything hung from it, jumped the moment a
            session opened. They are in the composer's top-right corner now
            (see the topSlot below), and the header is ONE height always:
            the line under the title is in the same place, open or closed. */}
      </Animated.View>
      <Animated.View
        pointerEvents="none"
        testID="chat-header-hood"
        style={[styles.headerHood, { height: slide.hood, opacity: hoodOpacity }]}
      />

      {/* History failed to load — an inline strip under the header rather than
          an alert, so it never blocks a chat that is otherwise usable (you can
          still send; the socket delivers new messages regardless). Disappears
          the moment a page lands. */}
      {historyError && messages.length === 0 && (
        <View style={[styles.historyErrorStrip, { top: headerBottom }]}>
          <Icon name="cloud-off-outline" size={16} color={theme.colors.textTertiary} />
          <Text style={styles.historyErrorText} numberOfLines={2}>
            Couldn’t load chat history.
          </Text>
          <TouchableOpacity
            onPress={() => { setHistoryError(null); fetchChatHistory(false); }}
            hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
            accessibilityRole="button"
            accessibilityLabel="Retry loading chat history"
          >
            <Text style={styles.historyErrorRetry}>Retry</Text>
          </TouchableOpacity>
        </View>
      )}

      {/* Friends — a pushed PAGE (slides in from the right; swipe the left edge
          to go back to the Turtle tab), org members + a search box + invites. */}
      <EdgeSwipePage visible={showFriends} onClose={() => setShowFriends(false)}>
        <View style={{ flex: 1 }}>
          <View style={[styles.settingsSheetHeader, { paddingTop: insets.top + 6, justifyContent: 'flex-start', alignItems: 'center' }]}>
            <TouchableOpacity
              onPress={() => setShowFriends(false)}
              hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
              style={styles.settingsCloseButton}
              accessibilityLabel="Back"
            >
              <Icon name="chevron-left" size={28} color={theme.colors.textPrimary} />
            </TouchableOpacity>
            <Text style={{ fontSize: 17, fontWeight: '700', color: theme.colors.textPrimary }}>Friends</Text>
          </View>

          <View style={{ paddingHorizontal: 16, paddingBottom: 10, gap: 10 }}>
            {/* Prominent search — bigger, accent-ringed, with a clearer
                placeholder so looking someone up is the obvious first action. */}
            <View style={styles.friendSearchBox}>
              <Icon name="magnify" size={20} color={theme.colors.accentInk} />
              <AppTextInput
                style={styles.friendSearchInput}
                placeholder="Search friends by name or number"
                placeholderTextColor={theme.colors.textTertiary}
                value={friendQuery}
                onChangeText={setFriendQuery}
                autoCapitalize="none"
                autoCorrect={false}
              />
              {friendQuery.length > 0 && (
                <TouchableOpacity onPress={() => setFriendQuery('')} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
                  <Icon name="close-circle" size={18} color={theme.colors.textTertiary} />
                </TouchableOpacity>
              )}
            </View>

            {/* Invite row — pick from the phone's contacts, or punch in a
                number by hand. Both feed POST /api/auth/invites (owner-only;
                non-owners get a friendly note). */}
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <TouchableOpacity
                style={styles.inviteContactsBtn}
                onPress={pickContactToInvite}
                activeOpacity={0.85}
                accessibilityLabel="Invite a friend from your contacts"
              >
                <Icon name="account-box-multiple-outline" size={18} color="#fff" />
                <Text style={styles.inviteContactsText}>Invite from contacts</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.inviteManualBtn, inviteOpen && { borderColor: theme.colors.accentInfo }]}
                onPress={() => { setInviteOpen((v) => !v); setInviteNote(null); }}
                activeOpacity={0.7}
                accessibilityLabel="Invite by typing a phone number"
              >
                <Icon name="dialpad" size={18} color={theme.colors.textSecondary} />
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.inviteManualBtn, inviteLinkBusy && { opacity: 0.5 }]}
                onPressIn={() => tapHaptic()}
                onPress={shareInviteLink}
                disabled={inviteLinkBusy}
                activeOpacity={0.7}
                accessibilityLabel="Share an invite link"
              >
                <Icon name="link-variant" size={18} color={theme.colors.textSecondary} />
              </TouchableOpacity>
            </View>

            {/* Manual phone entry — revealed by the dialpad button. */}
            {inviteOpen && (
              <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
                <View style={[styles.friendSearchBox, { flex: 1, height: 44 }]}>
                  <Icon name="phone-plus-outline" size={18} color={theme.colors.textTertiary} />
                  <AppTextInput
                    style={styles.friendSearchInput}
                    placeholder="Phone, e.g. +1 415 555 0100"
                    placeholderTextColor={theme.colors.textTertiary}
                    value={invitePhone}
                    onChangeText={setInvitePhone}
                    keyboardType="phone-pad"
                    autoCorrect={false}
                    onSubmitEditing={() => inviteByPhone(invitePhone)}
                  />
                </View>
                <TouchableOpacity
                  style={[styles.inviteSendBtn, inviteBusy && { opacity: 0.6 }]}
                  disabled={inviteBusy}
                  onPressIn={() => impactHaptic('medium')}
                  onPress={() => inviteByPhone(invitePhone)}
                  activeOpacity={0.85}
                >
                  <Text style={styles.inviteSendText}>{inviteBusy ? '…' : 'Invite'}</Text>
                </TouchableOpacity>
              </View>
            )}

            {/* Inline result banner — ok (green) or error (red). */}
            {inviteNote && (
              <View
                style={[
                  styles.inviteNote,
                  inviteNote.type === 'ok'
                    ? { backgroundColor: 'rgba(52,199,89,0.12)' }
                    : { backgroundColor: 'rgba(255,69,58,0.12)' },
                ]}
              >
                <Icon
                  name={inviteNote.type === 'ok' ? 'check-circle' : 'alert-circle'}
                  size={15}
                  color={inviteNote.type === 'ok' ? '#34c759' : '#ff453a'}
                />
                <Text style={[styles.inviteNoteText, { color: theme.colors.textSecondary }]}>{inviteNote.text}</Text>
              </View>
            )}

            {/* Copy/share the just-created invitee link — lets the owner send it
                by hand when the auto-text didn't land. */}
            {inviteResult && (
              <View style={styles.inviteLinkCard}>
                <Text style={[styles.inviteLinkLabel, { color: theme.colors.textTertiary }]}>
                  Invite link for {inviteResult.phone}
                </Text>
                <Text
                  style={[styles.inviteLinkUrl, { color: theme.colors.textSecondary }]}
                  numberOfLines={1}
                  ellipsizeMode="middle"
                >
                  {inviteResult.joinUrl}
                </Text>
                <View style={{ flexDirection: 'row', gap: 8, marginTop: 8 }}>
                  <TouchableOpacity
                    style={[styles.inviteSendBtn, { flex: 1, flexDirection: 'row', justifyContent: 'center', gap: 6 }, inviteCopied && { backgroundColor: '#34c759' }]}
                    onPressIn={() => tapHaptic()}
                    onPress={copyInviteLink}
                    activeOpacity={0.85}
                  >
                    <Icon name={inviteCopied ? 'check' : 'content-copy'} size={16} color="#fff" />
                    <Text style={styles.inviteSendText}>{inviteCopied ? 'Copied!' : 'Copy link'}</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[styles.inviteManualBtn, { width: 'auto', paddingHorizontal: 14, flexDirection: 'row', gap: 6 }]}
                    onPress={shareInviteResult}
                    activeOpacity={0.7}
                  >
                    <Icon name="share-variant" size={16} color={theme.colors.textSecondary} />
                    <Text style={{ color: theme.colors.textSecondary, fontWeight: '600' }}>Share</Text>
                  </TouchableOpacity>
                </View>
              </View>
            )}
          </View>

          <ScrollView {...SCROLL_INDICATOR} style={{ flex: 1 }} contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 32 }}>
            {friendsLoading ? (
              <Text style={styles.friendEmpty}>Loading…</Text>
            ) : filteredFriends.length === 0 && filteredPending.length === 0 ? (
              <Text style={styles.friendEmpty}>
                {friendQuery
                  ? 'No matches.'
                  : 'No turtles in your pond yet. The owner can invite people by phone in Settings → your Pond.'}
              </Text>
            ) : (
              <>
                {filteredFriends.map((f) => {
                  const uri = friendAvatarUri(f);
                  return (
                  <TouchableOpacity key={f.id} style={styles.friendRow} activeOpacity={0.6} onPress={() => setSelectedFriend(f)} accessibilityLabel={`Open ${f.displayName || f.phone || 'member'}'s profile`}>
                    <View style={styles.friendAvatar}>
                      {uri ? (
                        <Image source={{ uri }} style={styles.friendAvatarImg} contentFit="cover" transition={120} />
                      ) : (
                        <Icon
                          name={f.role === 'owner' ? 'crown-outline' : 'account'}
                          size={18}
                          color={f.role === 'owner' ? '#f5a623' : theme.colors.textSecondary}
                        />
                      )}
                    </View>
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Text style={styles.friendName} numberOfLines={1}>{f.displayName || f.phone || 'Member'}</Text>
                      <Text style={styles.friendSub} numberOfLines={1}>
                        {f.role === 'owner' ? 'Owner' : 'Member'}
                        {f.joined ? '' : ' · not signed in yet'}
                        {f.displayName && f.phone ? ` · ${f.phone}` : ''}
                      </Text>
                    </View>
                    <Icon name="chevron-right" size={20} color={theme.colors.textTertiary} />
                  </TouchableOpacity>
                  );
                })}
                {/* Join requests (knocks). Message is attacker-authored text —
                    rendered plain, never linkified. Approve/deny inline. */}
                {knockRequests.length > 0 && <Text style={styles.friendSectionLabel}>Join requests</Text>}
                {knockRequests.map((r) => (
                  <View key={`knock-${r.id}`} style={styles.friendRow}>
                    <View style={styles.friendAvatar}>
                      <Icon name="hand-wave-outline" size={18} color={theme.colors.accentInk} />
                    </View>
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Text style={styles.friendName} numberOfLines={1}>{r.phone}</Text>
                      {r.message ? (
                        <Text style={styles.friendSub} numberOfLines={2}>{r.message}</Text>
                      ) : (
                        <Text style={styles.friendSub}>Asked to join</Text>
                      )}
                    </View>
                    <TouchableOpacity
                      onPressIn={() => impactHaptic('medium')}
                      onPress={() => decideKnock(r.id, 'approve')}
                      style={{ padding: 8 }}
                      accessibilityLabel={`Approve join request from ${r.phone}`}
                    >
                      <Icon name="check-circle" size={24} color={theme.colors.accentSuccess} />
                    </TouchableOpacity>
                    <TouchableOpacity
                      onPressIn={() => impactHaptic('light')}
                      onPress={() => decideKnock(r.id, 'deny')}
                      style={{ padding: 8 }}
                      accessibilityLabel={`Deny join request from ${r.phone}`}
                    >
                      <Icon name="close-circle-outline" size={24} color={theme.colors.textTertiary} />
                    </TouchableOpacity>
                  </View>
                ))}
                {filteredPending.length > 0 && <Text style={styles.friendSectionLabel}>Invited (pending)</Text>}
                {filteredPending.map((p) => (
                  <TouchableOpacity
                    key={`pending-${p.phone}`}
                    style={styles.friendRow}
                    activeOpacity={0.6}
                    onPress={() => setSelectedFriend({ phone: p.phone, pending: true, invitedAt: p.invitedAt, joined: false, role: 'member' })}
                    accessibilityLabel={`Open invite status for ${p.phone}`}
                  >
                    <View style={styles.friendAvatar}>
                      <Icon name="clock-outline" size={18} color={theme.colors.textTertiary} />
                    </View>
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Text style={styles.friendName} numberOfLines={1}>{p.phone}</Text>
                      <Text style={styles.friendSub}>Invited — hasn't joined yet</Text>
                    </View>
                    <Icon name="chevron-right" size={20} color={theme.colors.textTertiary} />
                  </TouchableOpacity>
                ))}
              </>
            )}

            {/* Developer accounts — owner only. Phones that sign in with the
                fixed code + no SMS, for testing numbers that can't get OTP. */}
            {isOwner && (
              <View style={{ marginTop: 18 }}>
                <Text style={styles.friendSectionLabel}>Developer accounts</Text>
                <Text style={[styles.inviteNoteText, { color: theme.colors.textTertiary, marginLeft: 2, marginBottom: 10 }]}>
                  Test logins that sign in with code {devCode} and no SMS.
                </Text>

                <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
                  <View style={[styles.friendSearchBox, { flex: 1, height: 44 }]}>
                    <Icon name="account-cog-outline" size={18} color={theme.colors.textTertiary} />
                    <AppTextInput
                      style={styles.friendSearchInput}
                      placeholder="Phone, e.g. +1 415 555 0100"
                      placeholderTextColor={theme.colors.textTertiary}
                      value={devPhone}
                      onChangeText={setDevPhone}
                      keyboardType="phone-pad"
                      autoCorrect={false}
                      onSubmitEditing={() => addDevAccount(devPhone)}
                    />
                  </View>
                  <TouchableOpacity
                    style={[styles.inviteSendBtn, devBusy && { opacity: 0.6 }]}
                    disabled={devBusy}
                    onPressIn={() => impactHaptic('medium')}
                    onPress={() => addDevAccount(devPhone)}
                    activeOpacity={0.85}
                  >
                    <Text style={styles.inviteSendText}>{devBusy ? '…' : 'Add'}</Text>
                  </TouchableOpacity>
                </View>

                {devNote && (
                  <View
                    style={[
                      styles.inviteNote,
                      devNote.type === 'ok'
                        ? { backgroundColor: 'rgba(52,199,89,0.12)' }
                        : { backgroundColor: 'rgba(255,69,58,0.12)' },
                    ]}
                  >
                    <Icon
                      name={devNote.type === 'ok' ? 'check-circle' : 'alert-circle'}
                      size={15}
                      color={devNote.type === 'ok' ? '#34c759' : '#ff453a'}
                    />
                    <Text style={[styles.inviteNoteText, { color: theme.colors.textSecondary }]}>{devNote.text}</Text>
                  </View>
                )}

                {devAccounts.length === 0 ? (
                  <Text style={[styles.friendEmpty, { textAlign: 'left', paddingVertical: 12 }]}>
                    No developer accounts yet.
                  </Text>
                ) : (
                  devAccounts.map((d) => (
                    <View key={`dev-${d.phone}`} style={styles.friendRow}>
                      <View style={styles.friendAvatar}>
                        <Icon name="account-cog" size={18} color={theme.colors.accentInk} />
                      </View>
                      <View style={{ flex: 1, minWidth: 0 }}>
                        <Text style={styles.friendName} numberOfLines={1}>{d.label || d.phone}</Text>
                        <Text style={styles.friendSub} numberOfLines={1}>
                          Developer · code {devCode}{d.label ? ` · ${d.phone}` : ''}
                        </Text>
                      </View>
                      <TouchableOpacity
                        onPressIn={() => notifyHaptic('warning')}
                        onPress={() => removeDevAccount(d.phone)}
                        hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                        accessibilityLabel={`Remove developer account ${d.phone}`}
                      >
                        <Icon name="trash-can-outline" size={18} color={theme.colors.accentError} />
                      </TouchableOpacity>
                    </View>
                  ))
                )}
              </View>
            )}
          </ScrollView>

          {/* Member profile — a page that slides in OVER the friends list. It
              lives INSIDE the Friends page (overlay) on purpose: a second
              sibling Modal won't present over the first on iOS. */}
          <FriendCard
            friend={selectedFriend}
            serverBase={serverBase}
            onClose={() => setSelectedFriend(null)}
            onShare={(f) => openShare(f)}
            isOwner={isOwner}
            devCode={devCode}
            isDevAccount={
              !!selectedFriend?.phone &&
              devAccounts.some((d) => normalizePhone(d.phone) === normalizePhone(selectedFriend.phone))
            }
            onAssignDev={assignDevFromCard}
            onRemoveDev={removeDevAccount}
          />

          {/* Share-a-project — a page over the profile. Also an `overlay` nested
              in the Friends tree (a sibling Modal won't present over the others
              on iOS). Lists your projects; tap to share view-only / un-share. */}
          <EdgeSwipePage overlay visible={!!shareTarget} onClose={() => setShareTarget(null)}>
            <View style={{ flex: 1, paddingTop: insets.top + 6 }}>
              <View style={[styles.settingsSheetHeader, { justifyContent: 'flex-start', alignItems: 'center' }]}>
                <TouchableOpacity onPress={() => setShareTarget(null)} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }} style={styles.settingsCloseButton} accessibilityLabel="Back">
                  <Icon name="chevron-left" size={28} color={theme.colors.textPrimary} />
                </TouchableOpacity>
                <Text style={{ fontSize: 17, fontWeight: '700', color: theme.colors.textPrimary, flex: 1 }} numberOfLines={1}>
                  Share with {shareTarget?.displayName || shareTarget?.phone || 'friend'}
                </Text>
              </View>
              <Text style={[styles.friendSub, { paddingHorizontal: 20, marginBottom: 8 }]}>
                Pick a board to share, view-only. They'll see its tasks in their planner.
              </Text>
              <ScrollView {...SCROLL_INDICATOR} style={{ flex: 1 }} contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 32 }}>
                {myProjects.length === 0 ? (
                  <Text style={styles.friendEmpty}>{shareBusy ? 'Loading…' : 'You have no boards to share yet.'}</Text>
                ) : (
                  myProjects.map((proj) => {
                    const shared = sharedWithTarget.find((s) => s.project === proj);
                    return (
                      <View key={proj} style={styles.friendRow}>
                        <View style={styles.friendAvatar}>
                          <Icon name="folder-outline" size={18} color={theme.colors.textSecondary} />
                        </View>
                        <Text style={[styles.friendName, { flex: 1 }]} numberOfLines={1}>{proj}</Text>
                        {shared ? (
                          <TouchableOpacity disabled={shareBusy} onPressIn={() => notifyHaptic('warning')} onPress={() => unShare(shared.id)} style={[styles.shareChip, { backgroundColor: theme.colors.surfaceElevated }]}>
                            <Icon name="check" size={15} color="#34c759" />
                            <Text style={[styles.shareChipText, { color: theme.colors.textSecondary }]}>Shared</Text>
                          </TouchableOpacity>
                        ) : (
                          <TouchableOpacity disabled={shareBusy} onPressIn={() => tapHaptic()} onPress={() => doShare(proj)} style={[styles.shareChip, { backgroundColor: theme.colors.primary || '#0a84ff' }]}>
                            <Icon name="account-plus-outline" size={15} color="#fff" />
                            <Text style={[styles.shareChipText, { color: '#fff' }]}>Share</Text>
                          </TouchableOpacity>
                        )}
                      </View>
                    );
                  })
                )}
              </ScrollView>
            </View>
          </EdgeSwipePage>
        </View>
      </EdgeSwipePage>

      {/* Conversation boards — messenger inbox of per-board threads (list +
          board conversation with board-scoped Turtle AI). Sibling Modal of the
          Friends page; never open at the same time as it. */}
      <GlobalSearchPage
        visible={searchOpen}
        initialQuery={searchSeed}
        onClose={() => setSearchOpen(false)}
        onOpen={handleSearchOpen}
      />

      <ConversationsOverlay
        visible={showConversations}
        initialBoard={conversationsBoard}
        onClose={() => { setShowConversations(false); setConversationsBoard(null); }}
        onOpenClaude={() => {
          // The dedicated "Claude" inbox entry → close the inbox + open the
          // Claude coding session in the main chat (reuses the existing
          // session machinery; input then routes straight to Claude).
          setShowConversations(false);
          terminalClose();
          if (claudeUiMode !== 'session') claudeStart();
          setTimeout(() => inputRef.current?.focus(), 80);
        }}
      />

      {/* Link a desktop — scan the QR the Turtle desktop app shows to sign it in. */}
      <LinkDesktop visible={showLinkDesktop} onClose={() => setShowLinkDesktop(false)} />

      {/* Full-screen Settings sheet — slides up from the bottom on
          tap of the gear above. Wrapping the screen in a Modal keeps
          its own scroll / safe-area handling intact and ensures the
          Turtle page underneath stays mounted (chat history, pomodoro
          socket, etc. aren't torn down when you dip into Settings). */}
      <Modal
        visible={showAppSettings}
        animationType="slide"
        presentationStyle="pageSheet"
        onRequestClose={() => setShowAppSettings(false)}
      >
        <View style={{ flex: 1, backgroundColor: theme.colors.background }}>
          {/* iOS pageSheet already sits below the status bar, so the full
              safe-area inset here just bloated the top. Use a small fixed
              pad on iOS; Android renders the Modal full-screen so it still
              needs the real status-bar inset. */}
          {/* Carries the title now. SettingsScreen used to render its own
              "Settings" heading; that produced two stacked titles wherever a
              host already had one, so the hosts own it. The empty slot mirrors
              the close button's width so the title centres on the sheet. */}
          <View style={[styles.settingsSheetHeader, styles.settingsSheetHeaderTitled, { paddingTop: Platform.OS === 'android' ? insets.top + 6 : 12 }]}>
            <View style={styles.settingsCloseButton} />
            <Text style={styles.settingsSheetTitle}>Settings</Text>
            <TouchableOpacity
              onPress={() => setShowAppSettings(false)}
              hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
              style={styles.settingsCloseButton}
              accessibilityLabel="Close settings"
            >
              <Icon name="close" size={22} color={theme.colors.textPrimary} />
            </TouchableOpacity>
          </View>
          {/* `active` gates the Settings screen's live polling (e.g. the
              AI Sidecar status card) to only while this sheet is open, so
              we don't poll the server every 10 s for the app's whole life. */}
          <SettingsScreen active={showAppSettings} />
        </View>
      </Modal>

      {/* ── THE RIDE ──────────────────────────────────────────────────────
          Everything under the header, on ONE keyboard transform: the
          transcript, the jump pill, the session backdrop and the dock. They
          move as one object, so the newest message keeps its place above the
          composer instead of being covered by it (see keyboardRide above).
          Full height, so the dock's `bottom: 0` lands where it always did. */}
      <Reanimated.View style={[styles.chatRide, keyboardRide]} testID="chat-ride">

      {/* Messages (Inverted Physics) — FlashList for windowed, recycled rows.
          FlashList ignores a `style` prop, so the flex:1 sizing that used to
          live on the list now lives on this wrapper View. */}
      <View style={styles.messagesContainer}>
      <FlashList
        ref={chatListRef}
        contentContainerStyle={chatContentStyle}
        showsVerticalScrollIndicator={false}
        // FlashList v2 has no `inverted`; this keeps the newest message pinned to
        // the bottom like every messenger. Starts rendering from the bottom, and
        // auto-scrolls to the newest message when one arrives and the user is
        // already near the bottom (won't yank them up while reading history).
        maintainVisibleContentPosition={CHAT_MAINTAIN_POSITION}
        // Instagram / iMessage-style keyboard handling:
        //   - "interactive" on iOS lets the keyboard slide down proportionally
        //     as the user drags the message list, then snap closed.
        //   - "on-drag" on Android dismisses on the first scroll gesture
        //     (Android doesn't support "interactive").
        //   - "handled" persistence ensures taps on TouchableOpacity (avatars,
        //     the autocomplete suggestions, etc.) still register, while taps
        //     on plain message background dismiss the keyboard.
        // 'none': the transcript scrolls freely with the keyboard up. A swift
        // pull DOWN closes it (handleChatDragEnd); a tap on the background
        // still does ("handled" persistence keeps taps on rows alive).
        keyboardDismissMode="none"
        keyboardShouldPersistTaps="handled"
        onScrollBeginDrag={handleChatDragBegin}
        onScrollEndDrag={handleChatDragEnd}
        onScroll={handleChatScroll}
        scrollEventThrottle={16}
        data={chronologicalMessages}
        keyExtractor={(item) => item.id}
        // A row is only ever reused for a message of the same shape. In one
        // pool, a reply's Markdown was torn down to show a prompt and built
        // again for the next reply, all the way up the history.
        getItemType={chatRowShape}
        // Older history lives at the TOP now, so load more when the user nears
        // the start of the list (MVCP holds their scroll position when it lands).
        onStartReached={() => {
          if (hasMoreHistory && !isLoadingHistory) fetchChatHistory(true);
        }}
        onStartReachedThreshold={0.5}
        ListFooterComponent={
          isLoading ? (
            <View style={styles.loadingBubble}>
              <TypingIndicator theme={theme} />
            </View>
          ) : null
        }
        ListEmptyComponent={
          <View style={styles.emptyState}>
            <Image source={turtleIcon} style={styles.watermarkImage} contentFit="contain" />
            <Text style={styles.emptyTitle}>Chat with Turtle</Text>
            <Text style={styles.emptyText}>Ask me anything about your tasks, passwords, or just chat!</Text>
            <Text style={styles.emptyHintLabel}>TRY A COMMAND</Text>
            <View style={styles.emptyHints}>
              {[
                { cmd: '/note', desc: 'Save a quick note' },
                { cmd: '/pomodoro focus', desc: 'Start a 25m focus timer' },
                { cmd: '/pomodoro stats', desc: 'See your focus stats' },
                { cmd: '/photos', desc: 'Open the Library' },
              ].map((h) => (
                <View style={styles.emptyHintRow} key={h.cmd}>
                  <Text style={styles.commandHint}>{h.cmd}</Text>
                  <Text style={styles.emptyHintDesc}>{h.desc}</Text>
                </View>
              ))}
            </View>
          </View>
        }
        renderItem={renderMessage}
      />
      </View>

      {/* Scroll-to-latest pill — floats just above the composer dock, bottom
          right, only once scrolled a long way up into history. Fades in/out with
          scroll (no scroll → fades away). Tapping animates back to the newest. */}
      <ChatJumpKey
        wanted={chatJumpWanted}
        bottom={dockHeight + 12}
        theme={theme}
        onPress={scrollChatToLatest}
      />

      {/* THE SESSION'S SCRIM, under everything below the chat header —
          composer and dock included. Rendered HERE, immediately before the
          dock, because RN paints siblings in tree order: the dock that
          follows draws over it, so the composer and the log sit ON the
          backdrop while the chat behind is pushed back. Mounted for as long
          as the console is, so it can fade out rather than vanish. */}
      {consoleMounted && (
        <ClaudeBackdrop visible={!!claudeUiMode} top={headerBottom} theme={theme} />
      )}

      {/* Bottom dock — the cards + the frosted composer, floated as ONE
          absolute overlay pinned to the bottom edge. The message list runs
          FULL height behind it, so chat reads through the composer's blur
          (true Telegram frosted bar). Its measured height insets the list. */}
      <Reanimated.View
        // NO keyboard transform of its own: the dock is inside the ride (see
        // keyboardRide), which carries it and the transcript together. It had
        // one until 2026-12-22, and a composer that rises alone is a composer
        // that lands on the newest message.
        // bottom: 0 — the card clearance is applied ONCE, by the composer's own
        // marginBottom (dockOccupied + COMPOSER_MARGIN) further down. Reserving
        // it here as well double-counted it and left the composer floating a
        // card's height too high.
        style={styles.bottomDock}
        onLayout={(e) => {
          const h = Math.round(e.nativeEvent.layout.height);
          if (h === dockHeight) return;
          // During a keyboard transition the console height animates on the UI
          // thread, firing this onLayout every frame. Updating dockHeight here
          // would relayout the FlashList on every frame (the stutter). The whole
          // column translates rigidly during the keyboard motion, so the list's
          // padding doesn't need to change mid-flight anyway — stash the latest
          // height and let the keyboard-settle handler apply it once at the end.
          if (kbAnimatingRef.current) {
            pendingDockHeightRef.current = h;
            return;
          }
          // The dock height feeds the inverted chat list's bottom inset
          // (contentContainerStyle paddingTop). When the dock resizes — most
          // notably the Claude console expanding/collapsing — animate that
          // inset so the messages slide in step with the panel instead of
          // snapping/"refreshing". BUT not during a keyboard transition: there
          // the console height is already animating on the UI thread in lockstep
          // with the column lift, and a competing JS LayoutAnimation makes the
          // panel jump (the "keyboard-open translation" bug). Let Reanimated own
          // that motion; only animate the inset for discrete resizes.
          if (!kbAnimatingRef.current) {
            LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
          }
          setDockHeight(h);
        }}
      >

      {/* NOTHING FOR A FINISHED BLOCK LIVES HERE ANY MORE. It used to be a
          card with a Dismiss on it, pinned above the composer — which meant
          pinned on top of whatever was in the dock, the Claude console
          included. Mark, 2026-12-04: "don't show it in the Claude log chat
          (remove this overlay notification style) and let it just be a
          message in the main chat". It is a line in the transcript now
          (FocusLogMessage), posted by the effect above. The RUNNING countdown
          is a band at the top of every page (components/FocusChrome). */}

      {/* Live Claude session console — renders the streamed transcript
          directly from hook state (reliable, unlike interleaving into the
          chat list). Sits above the input like the pomodoro card. */}
      {consoleMounted && (
        // FIXED-height slot, bottom-anchored. The console's own height animates
        // INSIDE it as the keyboard moves, so the dock's layout — and therefore
        // the chat list's inset, the composer's position and every onLayout in
        // this subtree — stays completely still through the transition. Before
        // this the panel's per-frame height change resized the dock itself,
        // firing onLayout (and a JS-thread relayout of the FlashList) on every
        // frame of the lift: the stutter.
        //
        // box-none so the empty band left above a shrunk panel doesn't swallow
        // taps meant for the chat behind it.
        <View
          pointerEvents="box-none"
          style={{ height: consoleSlotHeight, justifyContent: 'flex-end' }}
        >
        <ClaudeConsole
          transcriptStore={claude.transcriptStore}
          // Bumped when the chat is left, so a scrollback grown to hundreds
          // of rows does not stay mounted for the rest of the app's life.
          logEpoch={claude.logEpoch}
          // The pond holds the rest of the log; the console asks for it a
          // page at a time once it runs out of lines it already has.
          logHasMore={claude.logHasMore}
          onLoadEarlier={claude.loadEarlierLog}
          active={claudeActive}
          live={claude.live}
          // Only for the paused banner's tap-to-resume — the Live toggle itself
          // is in the composer's corner now (ClaudeSessionControls).
          onToggleLive={claude.toggleLive}
          mode={claudeUiMode || lastConsoleMode.current}
          // The session itself. The console stays mounted past it to fade out,
          // so this is what tells it to leave.
          visible={!!claudeUiMode}
          permissions={claude.permissions}
          onRespondPermission={claude.respondPermission}
          questions={claude.questions}
          onRespondQuestion={claude.respondQuestion}
          // Still needed for the height animation (the toggle that drives it
          // moved to the composer).
          expanded={claudeExpanded}
          // Pass the SAME keyboard tracker that lifts the dock, so the console's
          // height shrink stays frame-locked to that lift (a separate
          // useAnimatedKeyboard inside the console desynced during a mid-session
          // keyboard open, sliding its top under the chat header).
          keyboard={keyboard}
          // The console shrinks by exactly what the dock rises, so it needs the
          // same baseline the lift worklet subtracts (dockOccupied).
          dockLiftBase={dockH}
          // Tallest allowed with the keyboard down — the measured room between
          // the chat header and the composer (see consoleExpandedMax). Always
          // the EXPANDED ceiling, never the collapsed one: the panel interpolates
          // compact → this on toggle, and clamping it to the compact size while
          // collapsing would snap the panel instantly while the slot around it
          // was still easing down.
          maxHeight={consoleExpandedMax}
        />
        </View>
      )}

      {/* Live remote-shell console — shows the working dir + streamed output. */}
      {terminalOpen && (
        <TerminalConsole
          transcript={terminal.transcript}
          active={terminal.active}
          busy={terminal.busy}
          cwd={terminal.cwd}
          fullscreen={terminalFullscreen}
          onToggleFullscreen={() => setTerminalFullscreen((f) => !f)}
          onStop={terminalStop}
          onClose={terminalClose}
          onSend={terminalSend}
          insets={screenInsets}
        />
      )}

      {/* Everything BELOW the Claude console — the queue/finished banners and
          the composer. Wrapped in one measuring View so the console knows how
          much room this group takes from below it (it rests on the keyboard when
          open), and can size itself to exactly the space that remains. */}
      <View
        onLayout={(e) => {
          const h = Math.round(e.nativeEvent.layout.height);
          setDockBelowConsole((prev) => (prev === h ? prev : h));
        }}
      >
      {/* Claude task queue banner — tasks pushed from the to-do list waiting
          to run. Drains automatically (one per turn) once a session is live
          and idle. Shows a Start button when no session is running yet, and
          a clear-all. */}
      {claudeQueue.length > 0 && (
        <View style={styles.claudeQueueBanner}>
          <Icon name="robot-outline" size={16} color={theme.colors.textPrimary} />
          <Text style={styles.claudeQueueBannerText} numberOfLines={1}>
            {claudeQueue.length} task{claudeQueue.length > 1 ? 's' : ''} queued
            {claudeBusy
              ? ' · Claude is working…'
              : claudeActive
                ? ' · sending…'
                : ' · Start (read/plan) or ⚡ Admin (run)'}
          </Text>
          {!claudeActive && (
            <>
              <TouchableOpacity
                onPressIn={() => tapHaptic()}
                onPress={() => claudeStart()}
                style={styles.claudeQueueStartBtn}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              >
                <Text style={styles.claudeQueueStartText}>Start</Text>
              </TouchableOpacity>
              {/* Admin = --dangerously-skip-permissions, so queued tasks can
                  actually edit/run with no approval gates (the gates aren't
                  approvable on mobile). Needs the admin password, so we just
                  prefill the existing /claude admin command and focus the
                  composer — the user finishes it and sends. Nothing stored. */}
              <TouchableOpacity
                onPress={() => {
                  setInputText('/claude admin ');
                  setTimeout(() => inputRef.current?.focus(), 0);
                }}
                style={styles.claudeQueueAdminBtn}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              >
                <Text style={styles.claudeQueueAdminText}>⚡ Admin</Text>
              </TouchableOpacity>
            </>
          )}
          <TouchableOpacity
            onPressIn={() => tapHaptic()}
            onPress={clearClaudeQueue}
            style={styles.claudeQueueClearBtn}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            accessibilityLabel="Clear Claude queue"
          >
            <Icon name="close" size={16} color={theme.colors.textSecondary} />
          </TouchableOpacity>
        </View>
      )}

      {/* "Finished" banner — when Claude completes a queued task, show what it
          was and WHEN it finished (the timestamp the server stamps on each
          completion). Persists after the queue empties so you can see the last
          result; dismiss with the ✕. */}
      {showDoneBanner && (
        <View style={styles.claudeDoneBanner}>
          <Icon name="check-circle-outline" size={16} color="#4ADE80" />
          <Text style={styles.claudeDoneBannerText} numberOfLines={1}>
            Finished “{lastCompleted.label}” · {formatFinishedAt(lastCompleted.finishedAt)}
          </Text>
          <TouchableOpacity
            onPress={() => setDismissedDoneId(lastCompleted.id)}
            style={styles.claudeQueueClearBtn}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            accessibilityLabel="Dismiss finished-task notice"
          >
            <Icon name="close" size={16} color={theme.colors.textSecondary} />
          </TouchableOpacity>
        </View>
      )}

      {/* Input Area — a Telegram-style frosted composer bar. It's a translucent
          blurred SURFACE (not the old solid bar): the chat messages slide UNDER
          it (FROST_OVERLAP) and read softly through the blur. Its rounded top
          corners lift it off the flat tab navbar below as a distinct bar, and
          the actual text field is a rounded pill floating inside it (inputWrapper).
          Shares its blur look with the Claude console via ../../utils/frostedChat
          so the two boxes match exactly.
            1) BlurView   — the frosted glass (blurs the chat behind it)
            2) frost tint — a translucent colour so it reads as a real surface
          Both are absolute layers behind the content; overflow:hidden +
          the rounded top corners clip them to the bar shape. */}
      {/* Rests ABOVE the floating tab bar. The composer is pinned — it can't be
          scrolled out from under the bar the way the transcript can — so its
          margin carries the bar's height. This is also what the keyboard lift
          has always assumed: it moves the composer by
          (keyboardHeight − tabBarHeight), which only lands correctly if the
          resting position clears the dock.

          The clearance is computed from the dock's OWN constants
          (dockOccupied = card + float gap + safe area) rather than
          useBottomTabBarHeight(), which over-reported for the margin-based
          floating card and left a visibly wide gap. Now the composer sits
          exactly COMPOSER_MARGIN above the card's top edge. */}
      <View
        style={[
          styles.inputArea,
          { marginBottom: dockH + COMPOSER_MARGIN },
          composerSkin && { backgroundColor: composerSkin.fill, borderColor: composerSkin.edge },
        ]}
        testID="composer-card"
        /**
         * ── TELL THE MUSIC BALL WHERE THIS IS ──────────────────────────
         *
         * Mark, 2026-11-27: "make the music ball also collide with any
         * orchestrator message box". The ball lives at the app's root and
         * has no way to see inside a screen, so the screen says.
         *
         * COMPUTED, not measured in the window. `onLayout` gives this view's
         * box relative to its parent, which is several levels below the
         * screen — but the two numbers that place it are already known
         * exactly: it is inset 10 either side, and its foot sits
         * `dockOccupied + COMPOSER_MARGIN` above the bottom of the screen
         * (that is the `marginBottom` above). Only the HEIGHT has to be
         * measured, and that is what this hands back.
         *
         * At rest, which is when it matters. The keyboard lifts the
         * composer and this does not follow it up — while you are typing
         * you are not throwing a ball around, and a measure-on-every-
         * keyboard-frame would cost more than the case is worth.
         */
        onLayout={(e) => {
          const h = e.nativeEvent.layout.height;
          const foot = windowHeight - (dockH + COMPOSER_MARGIN);
          const rect = {
            left: COMPOSER_SIDE_INSET,
            right: windowWidth - COMPOSER_SIDE_INSET,
            top: foot - h,
            bottom: foot,
          };
          // Remembered either way, so the focus effect above has something
          // to publish the next time this tab comes back — but only handed
          // over while this screen is the one on screen. A background tab
          // still lays out on a rotation, and that must not put a hitbox
          // on top of whatever you are actually looking at.
          composerRectRef.current = rect;
          if (composerVisibleRef.current) publishSolid?.('composer', rect);
        }}
      >
        {/* The frost is the DARK mode's material: a blur under an opaque band
            is a blur nobody can see, and paying for it every frame of a
            keyboard animation would be the worst kind of invisible. */}
        {!composerSkin && (
          <>
            <BlurView pointerEvents="none" style={StyleSheet.absoluteFill} {...blurProps(theme)} />
            <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: frostOverlayColor(theme) }]} />
          </>
        )}
        {/* FINE grain, as asked: the lighter dusting, not the metal weight
            the profile's band wears. This card is small and close to the
            thumb, and the coarse tooth reads as noise at that distance. One
            slider still moves it, and Off is off. */}
        {composerSkin && <Grain fine level={grain} radius={28} />}
        {/* Autocomplete Dropdown */}
        {showAutocomplete && (
          <View style={[
            styles.autocompleteContainer,
            composerSkin && { borderBottomColor: composerSkin.edge },
          ]}>
            <ScrollView {...SCROLL_INDICATOR}
              style={styles.autocompleteScroll}
              keyboardShouldPersistTaps="handled"
            >
              {autocompleteSuggestions.map((suggestion, index) => (
                <TouchableOpacity
                  key={index}
                  style={[
                    styles.autocompleteItem,
                    // A page hairline on the band is the same bug as the ink:
                    // a dark line on a dark fill is not an edge.
                    composerSkin && { borderBottomColor: composerSkin.edge },
                  ]}
                  onPress={() => applySuggestion(suggestion)}
                >
                  <Text style={[styles.autocompleteCommand, { color: slashInk }]}>{suggestion.text}</Text>
                  {/* The description is the same ink stepped back, not a page
                      grey: a neutral label on a coloured band reads as
                      disabled, and on the dark band it was the least legible
                      thing in the list. */}
                  <Text style={[styles.autocompleteDescription, { color: slashInk, opacity: 0.68 }]}>
                    {suggestion.description}
                  </Text>
                </TouchableOpacity>
              ))}
            </ScrollView>
          </View>
        )}

        {/* Composer body — the SHARED ChatComposer in `bare` mode: it renders
            only the top slot + input + actions + send, INSIDE this inputArea's
            existing frost + autocomplete + keyboard-sync margin (bare avoids a
            second frosted card). Same component every board conversation uses,
            so the main chat and board chats are literally one composer. */}
        <ChatComposer
          bare
          theme={composerTheme}
          inputRef={inputRef}
          value={inputText}
          onChangeText={handleInputChange}
          onSend={sendMessage}
          canSend={(inputText.trim() || (claudeUiMode === 'session' && claudeImages.length > 0)) && isConnected}
          disabled={!isConnected}
          placeholder={terminalOpen ? 'Run a command…' : claudeUiMode === 'login' ? 'Paste sign-in code…' : claudeUiMode === 'session' ? 'Message Claude…' : 'Message...'}
          inputProps={{
            autoComplete: 'off',
            textContentType: 'none',
            spellCheck: false,
            // Code keyboard (no autocap) only in the coding contexts.
            autoCapitalize: (claudeUiMode === 'session' || claudeUiMode === 'login' || terminalOpen) && keyboardMode === 'code' ? 'none' : 'sentences',
          }}
          topSlot={
            // A STACK, not one row: attached thumbs get a line of their own
            // UNDER the bot slot and the session controls. One row cannot
            // hold all three — laid out in Yoga at 390pt, three thumbs plus
            // the controls pushed the controls back over the bot slot.
            <View style={styles.composerTopStack}>
              {/* THE CONTROLS ROW IS FIRST in the stack, so the bot slot and
                  the session's keys hold the composer's top corners whatever
                  else is attached. They used to come after the thumb rail,
                  which pushed Live/Stop/collapse half a panel down the moment
                  an image was added — the one place they must not move, since
                  Stop is what you reach for in a hurry (Mark, 2026-11-16). */}
              <View style={styles.composerTopRow}>
              {/* Bot slot — opens/hides the Claude session; long-press = model picker. */}
              <TouchableOpacity
                style={[styles.botSlot, composerChip, claudeUiMode === 'session' && styles.botSlotActive]}
                onPressIn={() => tapHaptic()}
                onPress={() => {
                  if (claudeUiMode === 'session') { claudeClose(); }
                  else { terminalClose(); claudeStart(); setTimeout(() => inputRef.current?.focus(), 60); }
                }}
                onLongPress={() => setShowModelPicker(true)}
                delayLongPress={350}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                accessibilityRole="button"
                accessibilityLabel={claudeUiMode === 'session' ? 'Hide Claude session' : 'Open Claude session'}
                accessibilityHint="Long-press to choose the Claude model"
              >
                <Icon name="robot-outline" size={17} color={claudeUiMode === 'session' ? (theme.mode === 'dark' ? '#FACC15' : '#FACC15') : composerInk.textMuted} />
              </TouchableOpacity>
              {/* The live session's controls — status, Live, Stop, expand,
                  hide — in the TOP-RIGHT CORNER of the composer, beside
                  the bot slot that opened the session. They were a second
                  row on the chat header. */}
              {/* NOTES TO SELF: search everything, hard right. It was in the
                  chat header, which in a session belongs to the title, the
                  ridge and the mark — so out of a session it held a key that
                  had nowhere to go in one. Here it takes the corner the
                  session's controls take, which makes that corner one place
                  rather than two: whatever this composer can do right now. */}
              {!inClaudeSession && (
                <View style={styles.composerSearch}>
                  <TouchableOpacity
                    onPressIn={() => tapHaptic()}
                    onPress={() => openGlobalSearch('')}
                    activeOpacity={0.6}
                    hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                    accessibilityRole="button"
                    accessibilityLabel="Search everything"
                    testID="header-search"
                  >
                    {/* 18, not the header's 24: it sits beside the bot slot's
                        17pt glyph now, and the hit area is the hitSlop's. */}
                    <Icon name="magnify" size={18} color={composerInk.textPrimary} />
                  </TouchableOpacity>
                </View>
              )}
              {inClaudeSession && (
                <ClaudeSessionControls
                  compact
                  // On the band, so its keys are the band's ink rather than
                  // the page's — the same derived theme the composer uses.
                  ink={composerInk}
                  style={styles.composerControls}
                  mode={claudeUiMode}
                  active={claudeActive}
                  busy={claudeBusy}
                  live={claude.live}
                  onToggleLive={claude.toggleLive}
                  onStop={() => { if (claudeUiMode === 'login') claudeLoginStop(); else requestClaudeStop(); }}
                  expanded={claudeExpanded}
                  onToggleExpanded={() => setClaudeExpanded((e) => !e)}
                  onClose={claudeClose}
                />
              )}
              </View>

              {/* The header's own edge, and the top of the photos band. */}
              {claudeImages.length > 0 && (
                <View pointerEvents="none" style={styles.composerTopRule} />
              )}
              {claudeImages.length > 0 && (
                // A RAIL ON ITS OWN ROW, under the keys. Eight 64pt thumbs do
                // not fit a phone, so it scrolls — and `alignSelf: stretch`
                // (composerThumbRail) is what guarantees it takes the whole
                // line rather than coming to rest beside the controls, which
                // is the arrangement Mark called out.
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  keyboardShouldPersistTaps="handled"
                  style={styles.composerThumbRail}
                  contentContainerStyle={styles.composerThumbRailContent}
                >
                  {claudeImages.map((img, index) => (
                    <View key={img.uri} style={{ position: 'relative' }}>
                      {/* ONE TAP opens it full screen (Mark, 2026-11-16).
                          It was a long press, on the theory that a stray tap
                          taking over the screen mid-sentence was worse than
                          no preview — but the thumb is 64pt of picture with
                          its own X in the corner for removing it, so there
                          is nothing else a tap on it could have meant, and a
                          hidden gesture on the only control that shows you
                          what you attached is a preview nobody finds. */}
                      <TouchableOpacity
                        onPress={() => {
                          tapHaptic();
                          // The keyboard floats ABOVE any in-app overlay, so it
                          // has to go before a full-screen view means anything.
                          // The draft text is untouched — only focus is dropped.
                          Keyboard.dismiss();
                          setComposerPreviewUri(img.uri);
                        }}
                        activeOpacity={0.85}
                        accessibilityRole="imagebutton"
                        accessibilityLabel={`Attached image ${index + 1} of ${claudeImages.length}`}
                        accessibilityHint="Opens it full screen"
                      >
                        <Image source={{ uri: img.uri }} style={styles.composerThumb} contentFit="cover" />
                      </TouchableOpacity>
                      <TouchableOpacity
                        onPress={() => setClaudeImages((prev) => prev.filter((p) => p.uri !== img.uri))}
                        hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                        style={[styles.composerThumbX, composerChip]}
                        accessibilityLabel={`Remove attached image ${index + 1}`}
                      >
                        <Icon name="close" size={14} color={composerInk.textPrimary} />
                      </TouchableOpacity>
                    </View>
                  ))}
                </ScrollView>
              )}
            </View>
          }
          actions={
            <>
              {claudeUiMode === 'session' && (
                <TouchableOpacity style={[styles.actionCircle, composerChip]} onPressIn={() => tapHaptic()} onPress={pickClaudeImage} accessibilityRole="button" accessibilityLabel="Attach an image to send to Claude">
                  <Icon name="image-outline" size={14} color={claudeImages.length ? '#4ADE80' : composerInk.textPrimary} />
                </TouchableOpacity>
              )}
              {(claudeUiMode === 'session' || claudeUiMode === 'login' || terminalOpen) && (
                <TouchableOpacity style={[styles.actionCircle, composerChip]} onPress={() => setKeyboardMode((m) => (m === 'code' ? 'normal' : 'code'))} accessibilityRole="button" accessibilityLabel={`Keyboard: ${keyboardMode === 'code' ? 'Code' : 'Normal'}. Tap to switch.`}>
                  <Icon name={keyboardMode === 'code' ? 'code-tags' : 'keyboard-outline'} size={13} color={keyboardMode === 'code' ? '#4ADE80' : composerInk.textPrimary} />
                </TouchableOpacity>
              )}
              {/* @ — board conversations inbox. */}
              <TouchableOpacity style={[styles.actionCircle, composerChip]} onPressIn={() => tapHaptic()} onPress={() => setShowConversations(true)} accessibilityRole="button" accessibilityLabel="Open board conversations">
                <Icon name="at" size={14} color={composerInk.textPrimary} />
              </TouchableOpacity>
              {/* # — slash-commands: prefill "/" so the autocomplete opens. */}
              <TouchableOpacity style={[styles.actionCircle, composerChip]} onPressIn={() => tapHaptic()} onPress={() => { handleInputChange('/'); setTimeout(() => inputRef.current?.focus(), 0); }} accessibilityRole="button" accessibilityLabel="Show commands">
                <Icon name="pound" size={14} color={composerInk.textPrimary} />
              </TouchableOpacity>
            </>
          }
        />
      </View>
      </View>{/* /below-console measuring wrapper */}
      </Reanimated.View>{/* /bottom dock */}

      </Reanimated.View>{/* /the ride */}

      {/* Vault Overlay — wrapped in EdgeSwipePage (overlay form: it's in-tree
          over the chat, and a sibling Modal wouldn't present on iOS anyway) so
          the standard left-edge back-swipe closes it like every pushed page.
          Closing this way only navigates back; the lock state is untouched.
          The zIndex-200 shell restores the vault's stacking: its own root's
          zIndex now lives INSIDE the wrapper subtree, so without this the
          chat header (zIndex 101) would paint (and steal touches) on top.
          box-none keeps the always-mounted shell from intercepting anything
          while the vault is closed. */}
      <View style={[StyleSheet.absoluteFill, { zIndex: 200, elevation: 200 }]} pointerEvents="box-none">
        <EdgeSwipePage overlay visible={isVaultOpen} onClose={handleCloseVault}>
          {isVaultOpen && (
            <VaultOverlay
              initialPassword={vaultPassword}
              onClose={handleCloseVault}
            />
          )}
        </EdgeSwipePage>
      </View>

      {/* Pomodoro Settings Modal */}
      <PomodoroSettings
        visible={showSettings}
        onClose={handleCloseSettings}
        onSave={handleSaveSettings}
        initialFocusMinutes={focus.plan.focus}
        initialBreakMinutes={focus.plan.break}
        initialLongBreakMinutes={focus.plan.longBreak}
        initialLongBreakEvery={focus.plan.longBreakEvery}
        finishedToday={focus.done}
      />

      {/* The vault as a photo source for the composer, alongside the phone's
          own library. In-tree overlay (not a Modal) so it presents over the
          chat's other overlays on iOS. */}
      <VaultImagePicker
        visible={showVaultPicker}
        onClose={() => setShowVaultPicker(false)}
        onPick={pickFromVault}
        maxSelection={Math.max(1, MAX_COMPOSER_IMAGES - claudeImages.length)}
        theme={theme}
        api={api}
        getFullUrl={(path) => `${getBaseUrl().replace(/\/api$/, '')}${path || ''}`}
      />

      {/* Fetching + re-encoding the chosen vault photo. Blocks the screen on
          purpose: the next thing the user does is send, and sending before the
          attachment lands would send the message without it. */}
      {vaultPickBusy && (
        <View style={styles.vaultPickBusy} pointerEvents="auto">
          <ActivityIndicator size="large" color={theme.colors.textPrimary} />
          <Text style={styles.vaultPickBusyText}>Attaching photo…</Text>
        </View>
      )}

      {/* Full view of the composer's attached image — held open from the
          thumb. Same in-tree lightbox the board timeline uses (an absolute
          overlay, not a Modal: it has to sit above the chat's own overlays,
          which a sibling Modal wouldn't on iOS). */}
      <MediaLightbox
        visible={!!composerPreviewUri}
        uri={composerPreviewUri}
        onClose={() => setComposerPreviewUri(null)}
      />

      {/* Claude model picker — revealed by long-pressing the robot icon. */}
      <Modal
        visible={showModelPicker}
        transparent
        animationType="fade"
        onRequestClose={() => setShowModelPicker(false)}
      >
        <TouchableOpacity
          style={styles.modelPickerBackdrop}
          activeOpacity={1}
          onPress={() => setShowModelPicker(false)}
        >
          {/* onStartShouldSetResponder absorbs taps on the card so they don't
              bubble to the backdrop and close it. */}
          <View style={styles.modelPickerCard} onStartShouldSetResponder={() => true}>
            <View style={styles.modelPickerHandle} />
            <Text style={styles.modelPickerTitle}>Claude model</Text>
            {CLAUDE_MODELS.map((m) => {
              const selected = (claudeModel || null) === m.value;
              return (
                <TouchableOpacity
                  key={m.label}
                  style={styles.modelRow}
                  activeOpacity={0.7}
                  onPress={() => {
                    setClaudeModel(m.value);
                    setShowModelPicker(false);
                    // Apply now if a non-admin session is live (restart with the
                    // new model). Admin needs the password, so it just takes
                    // effect the next time an admin session is opened.
                    if (claudeUiMode === 'session' && !claude.admin) {
                      claudeStop();
                      setTimeout(() => claudeStart(m.value), 200);
                    }
                  }}
                >
                  <View style={{ flex: 1 }}>
                    <Text style={styles.modelRowLabel}>{m.label}</Text>
                    <Text style={styles.modelRowSub}>{m.sub}</Text>
                  </View>
                  {selected && <Icon name="check" size={18} color={theme.colors.accentInk} />}
                </TouchableOpacity>
              );
            })}
            <Text style={styles.modelPickerHint}>
              Applies when a session starts. A running session restarts on the new
              model; admin sessions pick it up next time you open one.
            </Text>
          </View>
        </TouchableOpacity>
      </Modal>
    </Reanimated.View>
  );
}

const createStyles = (theme, insets) =>
  StyleSheet.create({
    // Light mode premium bezel override - ONLY for light mode
    // Dark mode premium bezel override - matches MediaGallery like/share container
    container: {
      flex: 1,
      // Chat surface: pure white on light, pure black on dark (rather than the
      // theme's off-white/near-black background). The faint turtle watermark +
      // transparent message list render on top, so this is the base colour the
      // whole chat reads against.
      backgroundColor: theme.mode === 'dark' ? '#000000' : '#FFFFFF',
    },
    // ── Claude model picker (long-press the robot icon) ──────────────────
    modelPickerBackdrop: {
      flex: 1,
      backgroundColor: 'rgba(0,0,0,0.5)',
      justifyContent: 'flex-end',
    },
    modelPickerCard: {
      backgroundColor: theme.colors.surface,
      borderTopLeftRadius: 20,
      borderTopRightRadius: 20,
      paddingHorizontal: 16,
      paddingTop: 10,
      paddingBottom: 32,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderColor: theme.colors.border,
    },
    modelPickerHandle: {
      alignSelf: 'center',
      width: 38,
      height: 4,
      borderRadius: 2,
      backgroundColor: theme.colors.borderStrong,
      marginBottom: 12,
    },
    modelPickerTitle: {
      fontSize: 16,
      fontWeight: '700',
      color: theme.colors.textPrimary,
      marginBottom: 4,
      paddingHorizontal: 4,
    },
    modelRow: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingVertical: 12,
      paddingHorizontal: 4,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: theme.colors.border,
    },
    modelRowLabel: {
      fontSize: 15,
      fontWeight: '600',
      color: theme.colors.textPrimary,
    },
    modelRowSub: {
      fontSize: 12,
      color: theme.colors.textTertiary,
      marginTop: 2,
    },
    modelPickerHint: {
      fontSize: 11,
      color: theme.colors.textMuted,
      marginTop: 12,
      paddingHorizontal: 4,
      lineHeight: 16,
    },
    // Faint chat backdrop — centers the turtle logo over the whole screen.
    chatWatermarkWrap: {
      ...StyleSheet.absoluteFillObject,
      zIndex: 0,
      alignItems: 'center',
      justifyContent: 'center',
    },
    chatWatermark: {
      width: '66%',
      aspectRatio: 1,
      // Extremely faint — barely perceptible, like WhatsApp's chat pattern.
      opacity: 0.05,
    },
    // Top chat header bar — Friends · Turtle brand · Settings, on one solid
    // surface pinned to the top. Overlays the inverted message list (the list
    // reserves a matching top inset). zIndex 101 keeps it above the chat but
    // below the vault overlay (200).
    chatHeader: {
      position: 'absolute',
      top: 0,
      left: 0,
      right: 0,
      zIndex: 101,
      // A COLUMN of rows, not a single row: the identity row sits on top, and a
      // Claude session adds its control row underneath (see headerTopRow /
      // history). One row could not hold the title AND the live/Stop/
      // expand cluster without truncating the title.
      flexDirection: 'column',
      alignItems: 'stretch',
      paddingHorizontal: HEADER_GUTTER,
      // The bar reaches DOWN to meet its content rather than stopping short and
      // leaving black-on-black dead space above the Claude console. With the
      // height now measured, this padding is the header's real bottom edge —
      // and the console's backdrop starts exactly there.
      paddingBottom: HEADER_PAD_BOTTOM,
      // OPAQUE base. The page colour, so the header reads as the top of the
      // page rather than a separate slab; the accent wash + gloss layered over
      // it at the render site are what give it depth, and the drop shadow below
      // is what separates it from the transcript scrolling underneath.
      backgroundColor: theme.colors.background,
      // overflow must stay VISIBLE for the shadow to render — every layer inside
      // is bounded to 100% height, so nothing spills.
      shadowColor: '#000',
      shadowOpacity: theme.mode === 'dark' ? 0.45 : 0.12,
      shadowRadius: 12,
      shadowOffset: { width: 0, height: 4 },
      elevation: 8,
    },
    // What is left when the header has gone up: the strip under the clock.
    headerHood: {
      position: 'absolute', top: 0, left: 0, right: 0, zIndex: 102, elevation: 9,
      backgroundColor: theme.colors.background,
    },
    // Bottom edge: a hairline washed with the accent, matching how ThemeContext
    // tints every other rule in the app. Now that the header is opaque it needs
    // a defined edge again — but a soft accent line, not the flat white rule
    // this had before the header was reworked.
    // The same cut every other tab header carries (`insetRule`), so the three
    // headers agree about what a separator is. The accent line it replaces was
    // this header's alone — a soft coloured rule nothing else in the app had,
    // which read as decoration rather than as an edge.
    //
    // Absolute at the header's foot, and the rule brings its own borders: no
    // `height`, because the two lines ARE the element.
    headerEdge: {
      position: 'absolute', left: 0, right: 0, bottom: 0,
      ...insetRule(theme),
    },
    // The self-chat identity bar that replaced the header's control cluster:
    // avatar + name, left-aligned, filling the header row. Height comes from
    // the row's content and the header's own paddingBottom, so
    // CHAT_HEADER_BAR_HEIGHT — which the transcript's top padding and the
    // history-error strip both key off — is unchanged.
    // Soft light sheen over the header's upper third — absolute, so it overlays
    // the blur + scrim without taking layout space.
    headerGloss: {
      position: 'absolute', top: 0, left: 0, right: 0, height: '55%',
    },
    // The header's first row: identity (+ the search button outside a session).
    headerTopRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      // The same height in and out of a session (see the constant): the
      // title, and the seam hung off this row's bottom, do not shift when a
      // session starts.
      minHeight: HEADER_ROW_MIN_HEIGHT,
    },
    // OVER THE LEDGE. Out of the flow, so the identity bar (and the ridge in
    // it) runs the full width underneath; hung from the row's centre line by
    // the mark's own ledge, so that line passes just under the chin and
    // through the hands. Both numbers come from the art.
    //
    // The face stands a couple of points above the row — the header keeps
    // its overflow visible, and there is nothing up there but the status
    // bar's margin.
    claudePeek: {
      position: 'absolute',
      top: '50%',
      marginTop: -ledgeOffset(CLAUDE_PEEK_WIDTH),
      // Half a gutter in from the row: the mark is the last thing on it, and
      // a full one left it looking parked rather than placed.
      right: theme.spacing.lg / 2,
    },
    // THE RIDGE, long run: from just after the title to the far edge of the
    // SCREEN — the negative margin undoes the bar's inset and the header's
    // gutter — passing under the mark on the way. It is a flex child of the
    // identity bar, which centres it, so it is the line the title is centred
    // on without anything being measured.
    //
    // minWidth is the room the mark needs plus one gap of visible rule
    // before it: a long title gives way (it ellipsizes) rather than running
    // under the drawing.
    claudeRidge: {
      flexGrow: 1,
      flexShrink: 0,
      flexBasis: 0,
      minWidth: HEADER_GUTTER + theme.spacing.lg / 2 + CLAUDE_PEEK_WIDTH + CLAUDE_RIDGE_GAP,
      marginRight: -(HEADER_GUTTER + IDENTITY_INSET),
      height: CLAUDE_RIDGE_WEIGHT,
      backgroundColor: theme.colors.textTertiary,
      opacity: 0.7,
    },
    // …and its lead-in: from the screen's left edge to one gap short of the
    // title. Absolute, so the title does not move over to make room for it.
    claudeRidgeLead: {
      position: 'absolute',
      left: -HEADER_GUTTER,
      width: HEADER_GUTTER + IDENTITY_INSET - CLAUDE_RIDGE_GAP,
      top: '50%',
      marginTop: -CLAUDE_RIDGE_WEIGHT / 2,
      height: CLAUDE_RIDGE_WEIGHT,
      backgroundColor: theme.colors.textTertiary,
      opacity: 0.7,
    },
    // While the ridge is up the bar holds only the title and the rule, and
    // the space between them is the ridge's gap, the same as the lead-in's.
    identityBarOnRidge: { gap: CLAUDE_RIDGE_GAP },
    // …and the title takes only the width of its words, so the rule can
    // start where they end. (Outside a session it fills the row.)
    //
    // Used INSTEAD of identityText, not on top of it, and with no `flex` or
    // `flexBasis` of its own: left alone, the basis is the content — the
    // words. It may shrink (a long title ellipsizes before it reaches the
    // mark) and that is all it says. Checked in the real Yoga engine:
    // title 172pt wide, its middle, the ridge and the mark's ledge all on
    // one line.
    identityTextOnRidge: { flexShrink: 1, minWidth: 0 },
    // The session's controls, in the composer's top row: everything after
    // the bot slot is theirs, packed to the trailing corner. minWidth 0 so
    // the cluster can give way (its status pill shrinks) instead of pushing
    // the row wider than the panel.
    //
    // NOT `flex: 1`: that is a basis of zero, and the cluster must start from
    // the width of its own buttons and only then give way.
    composerControls: { flexGrow: 1, flexShrink: 1, minWidth: 0 },
    // The search key in that same corner out of a session: takes the rest of
    // the row and pushes its one glyph to the trailing edge, which is how the
    // controls pack themselves (ClaudeSessionControls' rowCompact).
    composerSearch: { flexGrow: 1, flexShrink: 1, minWidth: 0, alignItems: 'flex-end' },
    // The composer's top zone as a stack: the thumb rail (when there are
    // attachments) over the bot-slot row.
    composerTopStack: { flex: 1, minWidth: 0, gap: 10 },
    /**
     * THE CONTROLS HEADER — a band the full width of the composer.
     *
     * `alignSelf: stretch` is explicit rather than inherited: the stack's
     * default cross-axis alignment is what was giving the rail its own
     * width, and leaving this row to chance is how the two ended up looking
     * like one line with things on it. Mark, 2026-11-16: "let this row be
     * underneath a full orchestrator width of Claude controls header
     * buttons."
     */
    composerTopRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 14,
      alignSelf: 'stretch',
    },
    /**
     * …and the line under it, so the header and the photos are plainly two
     * bands rather than one crowded one. Full-bleed across the composer's
     * own padding — it divides two REGIONS of the panel (STYLE-RULES §8) —
     * and only drawn when there is something under it to divide.
     */
    composerTopRule: {
      height: StyleSheet.hairlineWidth,
      marginHorizontal: -16,
      backgroundColor: theme.colors.borderNeutral,
      opacity: 0.8,
    },
    identityBar: {
      flex: 1,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      paddingVertical: 2,
      paddingHorizontal: IDENTITY_INSET,
    },
    identityAvatarWrap: { width: 34, height: 34 },
    // Accent ring around the avatar, matching the profile card's treatment.
    identityAvatarRing: {
      width: 34, height: 34, borderRadius: 17,
      borderWidth: 1.5,
      borderColor: theme.colors.accent || theme.colors.accentInfo,
      alignItems: 'center', justifyContent: 'center',
      overflow: 'hidden',
    },
    // Presence dot. The border is the header's own colour so the dot reads as
    // punched out of the avatar rather than stuck on top of it.
    identityDot: {
      position: 'absolute', right: -1, bottom: -1,
      width: 11, height: 11, borderRadius: 6,
      borderWidth: 2,
      borderColor: theme.colors.background,
    },
    identityAvatarImg: {
      width: 30, height: 30, borderRadius: 15,
      backgroundColor: theme.colors.surfaceElevated,
      ...depth(theme, 'control'),
    },
    identityText: { flex: 1, minWidth: 0 },
    identityName: {
      fontSize: 16,
      fontWeight: '700',
      color: theme.colors.textPrimary,
      flexShrink: 1,
    },
    // Two-weight session title: "Claude x Turtle" hairline-thin, then "| Admin"
    // in the warning accent, so an elevated session reads at a glance without a
    // separate badge. Nested <Text> inherits size/colour from identityName.
    identityNameThin: { fontWeight: '200' },
    identityNameAdmin: { fontWeight: '500', color: theme.colors.accentWarning },
    identitySub: {
      fontSize: 11,
      color: theme.colors.textTertiary,
      marginTop: 1,
    },
    // Trailing brand mark — small and muted, so it anchors the row without
    // competing with the name.
    // Equal-width side clusters flanking the flex:1 title, so the brand stays
    // dead-centre even though the left holds two icons and the right one.
    headerSideWrap: {
      width: 80,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
    },
    // Soft translucent disc behind each header icon so it reads against either
    // theme — same treatment the old floating corner buttons used.
    headerIconButton: {
      width: 36,
      height: 36,
      borderRadius: 18,
      backgroundColor: 'rgba(127,127,127,0.12)',
      alignItems: 'center',
      justifyContent: 'center',
    },
    // Centred brand lockup (logo + wordmark). flex:1 between the two equal-width
    // (36px) side buttons, so it sits dead-centre without absolute positioning.
    headerTitleWrap: {
      flex: 1,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 6,
    },
    headerLogo: {
      width: 22,
      height: 22,
    },
    friendSearchBox: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      paddingHorizontal: 14,
      height: 50,
      borderRadius: 14,
      backgroundColor: theme.colors.surfaceElevated,
      borderWidth: 1.5,
      borderColor: theme.colors.accentInfo + '55',
      ...depth(theme, 'control'),
    },
    friendSearchInput: {
      flex: 1,
      fontSize: 16,
      color: theme.colors.textPrimary,
      paddingVertical: 0,
    },
    inviteContactsBtn: {
      flex: 1,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 7,
      height: 44,
      borderRadius: 12,
      backgroundColor: theme.colors.accentInfo,
    },
    inviteContactsText: {
      fontSize: 14,
      fontWeight: '700',
      color: inkOn(theme.colors.accentInfo),
    },
    inviteManualBtn: {
      width: 44,
      height: 44,
      borderRadius: 12,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: theme.colors.surfaceElevated,
      borderWidth: 1,
      borderColor: theme.colors.border,
      ...depth(theme, 'control'),
    },
    inviteSendBtn: {
      paddingHorizontal: 18,
      height: 44,
      borderRadius: 12,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: theme.colors.accentInfo,
    },
    inviteSendText: {
      fontSize: 14,
      fontWeight: '700',
      color: inkOn(theme.colors.accentInfo),
    },
    inviteNote: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 7,
      paddingHorizontal: 12,
      paddingVertical: 9,
      borderRadius: 10,
    },
    inviteNoteText: {
      flex: 1,
      fontSize: 12.5,
      lineHeight: 17,
    },
    inviteLinkCard: {
      backgroundColor: theme.colors.surfaceElevated,
      borderWidth: 1,
      borderColor: theme.colors.border,
      borderRadius: 12,
      padding: 12,
      ...depth(theme, 'card'),
    },
    inviteLinkLabel: {
      fontSize: 11,
      fontWeight: '600',
      textTransform: 'uppercase',
      letterSpacing: 0.4,
      marginBottom: 4,
    },
    inviteLinkUrl: {
      fontSize: 13,
    },
    friendEmpty: {
      fontSize: 14,
      color: theme.colors.textTertiary,
      textAlign: 'center',
      marginTop: 32,
      lineHeight: 20,
      paddingHorizontal: 24,
    },
    friendSectionLabel: {
      fontSize: 12,
      fontWeight: '700',
      color: theme.colors.textSecondary,
      marginTop: 18,
      marginBottom: 6,
      textTransform: 'uppercase',
      letterSpacing: 0.5,
    },
    friendRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      paddingVertical: 10,
      borderBottomWidth: 0.5,
      borderBottomColor: theme.colors.border,
    },
    friendAvatar: {
      width: 38,
      height: 38,
      borderRadius: 19,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: theme.colors.surfaceElevated,
      overflow: 'hidden',
      ...depth(theme, 'control'),
    },
    friendAvatarImg: {
      width: 38,
      height: 38,
      borderRadius: 19,
    },
    friendName: {
      fontSize: 15,
      fontWeight: '600',
      color: theme.colors.textPrimary,
    },
    friendSub: {
      fontSize: 12,
      color: theme.colors.textTertiary,
      marginTop: 1,
    },
    shareChip: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
      paddingHorizontal: 12,
      paddingVertical: 7,
      borderRadius: 16,
    },
    shareChipText: {
      fontSize: 13,
      fontWeight: '600',
    },
    // Header strip inside the Settings modal — just holds the close
    // affordance. Keeps the page-sheet feeling like a sheet rather
    // than a hard-edged screen takeover.
    settingsSheetHeader: {
      flexDirection: 'row',
      justifyContent: 'flex-end',
      paddingHorizontal: 12,
      paddingBottom: 6,
      backgroundColor: theme.colors.background,
    },
    // Titled variant: space-between + equal edge slots centres the title, and
    // the hairline replaces the one the removed in-page header used to draw.
    settingsSheetHeaderTitled: {
      justifyContent: 'space-between',
      alignItems: 'center',
      paddingBottom: 12,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: theme.colors.border,
    },
    settingsSheetTitle: {
      fontSize: 18,
      fontWeight: '700',
      color: theme.colors.textPrimary,
    },
    settingsCloseButton: {
      width: 36,
      height: 36,
      borderRadius: 18,
      alignItems: 'center',
      justifyContent: 'center',
    },
    watermarkImage: {
      width: 200,
      height: 200,
      opacity: 0.55,
    },
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      paddingVertical: theme.spacing.md,
      paddingHorizontal: theme.spacing.lg,
      borderBottomWidth: 0.5,
      borderBottomColor: theme.colors.border,
      backgroundColor: theme.colors.surface,
      height: HEADER_HEIGHT,
    },
    headerTitle: {
      fontSize: 18,
      fontWeight: '600',
      color: theme.colors.textPrimary,
      marginLeft: theme.spacing.xs,
    },
    // Inline "history didn't load" strip, pinned just under the chat header.
    historyErrorStrip: {
      position: 'absolute',
      left: 12,
      right: 12,
      zIndex: 100,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      paddingHorizontal: 12,
      paddingVertical: 8,
      borderRadius: 12,
      backgroundColor: theme.colors.surfaceElevated,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: theme.colors.border,
      ...depth(theme, 'card'),
    },
    historyErrorText: { flex: 1, fontSize: 13, color: theme.colors.textSecondary },
    historyErrorRetry: { fontSize: 13, fontWeight: '700', color: theme.colors.accentInk },
    // Everything under the header, on one keyboard transform. Full height, so
    // the dock inside it keeps resolving `bottom: 0` against the screen.
    chatRide: {
      flex: 1,
    },
    messagesContainer: {
      flex: 1,
    },
    // The floating bottom dock: cards + frosted composer, pinned full-width to
    // the bottom edge so the message list runs behind it (chat shows through
    // the composer blur). Owns the below-composer gap that used to live on the
    // root's paddingBottom.
    bottomDock: {
      position: 'absolute',
      left: 0,
      right: 0,
      bottom: 0,
    },
    messagesContent: {
      flexGrow: 1,
      paddingHorizontal: theme.spacing.sm,
      // Inverted list: paddingTop renders at the VISUAL BOTTOM (nearest the
      // composer). FROST_OVERLAP is the clearance that keeps the newest message
      // resting just clear of the full-width frosted composer bar (so it slides
      // under and reads through the blur, Telegram-style, without being cut off).
      paddingTop: FROST_OVERLAP,
    },
    emptyState: {
      flex: 1,
      justifyContent: 'center',
      alignItems: 'center',
      paddingVertical: 100,
      // No transform — the list renders chronologically (not inverted), so the
      // empty state is naturally upright.
    },
    emptyTitle: {
      fontSize: 20,
      fontWeight: '600',
      color: theme.colors.textPrimary,
      marginBottom: theme.spacing.xs,
    },
    emptyText: {
      fontSize: 14,
      color: theme.colors.textSecondary,
      textAlign: 'center',
      paddingHorizontal: theme.spacing.xl,
    },
    commandHint: {
      fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
      backgroundColor: theme.colors.surfaceElevated,
      paddingHorizontal: 6,
      paddingVertical: 2,
      borderRadius: 4,
      color: theme.colors.textPrimary,
      ...depth(theme, 'raised'),
    },
    emptyHintLabel: {
      fontSize: 10,
      fontWeight: '600',
      letterSpacing: 1,
      color: theme.colors.textMuted,
      marginTop: theme.spacing.lg,
      marginBottom: theme.spacing.sm,
    },
    emptyHints: {
      alignSelf: 'center',
    },
    emptyHintRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      marginTop: 8,
    },
    emptyHintDesc: {
      fontSize: 12,
      color: theme.colors.textTertiary,
    },
    messageBubble: {
      maxWidth: '80%',
      paddingVertical: 8, // Tighter vertical padding
      paddingHorizontal: 12, // Tighter horizontal padding
      borderRadius: 14, // Modern, squarer Apple/Telegram radius
      marginBottom: theme.spacing.xs,
    },
    timerBubble: {
      alignSelf: 'flex-start',
      marginBottom: theme.spacing.sm,
    },
    welcomeBubble: {
      alignSelf: 'center',
      backgroundColor: 'transparent',
      paddingVertical: theme.spacing.lg,
      paddingHorizontal: theme.spacing.md,
    },
    userBubble: {
      alignSelf: 'flex-end',
      backgroundColor: '#0084FF',
      borderBottomRightRadius: 4,
    },
    serverBubble: {
      alignSelf: 'flex-start',
      backgroundColor: theme.colors.surfaceElevated,
      borderBottomLeftRadius: 4,
    },
    errorBubble: {
      alignSelf: 'flex-start',
      backgroundColor: 'rgba(255, 69, 58, 0.2)',
      borderBottomLeftRadius: 4,
    },
    messageText: {
      fontSize: 15,
      lineHeight: 20,
    },
    welcomeText: {
      fontSize: 15,
      lineHeight: 20,
      color: theme.colors.textSecondary,
      textAlign: 'center',
      fontWeight: 'bold',
    },
    userText: {
      color: '#fff',
    },
    serverText: {
      color: theme.colors.textPrimary,
    },
    // The bubble's bottom corner: the copy key and the time, on one row. The
    // row carries the alignment the timestamp used to carry alone.
    messageMeta: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      marginTop: 4,
      alignSelf: 'flex-end',
    },
    timestamp: {
      fontSize: 10,
      color: theme.colors.textMuted,
    },
    loadingBubble: {
      alignSelf: 'flex-start',
      paddingHorizontal: theme.spacing.md,
      paddingVertical: theme.spacing.xs,
      marginBottom: theme.spacing.sm,
    },
    claudeQueueBanner: {
      flexDirection: 'row',
      alignItems: 'center',
      marginHorizontal: 12,
      marginBottom: 6,
      paddingVertical: 8,
      paddingHorizontal: 12,
      borderRadius: 12,
      backgroundColor: theme.colors.surfaceElevated,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: theme.colors.border,
      ...depth(theme, 'raised'),
    },
    claudeQueueBannerText: {
      flex: 1,
      marginLeft: 8,
      fontSize: 13,
      color: theme.colors.textSecondary,
    },
    claudeQueueStartBtn: {
      paddingHorizontal: 12,
      paddingVertical: 5,
      borderRadius: 14,
      backgroundColor: '#4ADE80',
      marginLeft: 8,
    },
    claudeQueueStartText: {
      fontSize: 12,
      fontWeight: '700',
      color: '#0b3d1e',
    },
    claudeQueueAdminBtn: {
      paddingHorizontal: 12,
      paddingVertical: 5,
      borderRadius: 14,
      borderWidth: 1,
      borderColor: '#facc15',
      marginLeft: 6,
    },
    claudeQueueAdminText: {
      fontSize: 12,
      fontWeight: '700',
      color: '#facc15',
    },
    claudeQueueClearBtn: {
      marginLeft: 8,
      padding: 2,
    },
    // "Finished" banner — mirrors the queue banner but with a green success
    // accent edge, so a completed task reads distinctly from pending ones.
    claudeDoneBanner: {
      flexDirection: 'row',
      alignItems: 'center',
      marginHorizontal: 12,
      marginBottom: 6,
      paddingVertical: 8,
      paddingHorizontal: 12,
      borderRadius: 12,
      backgroundColor: theme.colors.surfaceElevated,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: theme.colors.border,
      borderLeftWidth: 3,
      borderLeftColor: '#4ADE80',
      ...depth(theme, 'raised'),
    },
    claudeDoneBannerText: {
      flex: 1,
      marginLeft: 8,
      fontSize: 13,
      color: theme.colors.textSecondary,
    },
    inputArea: {
      // Telegram-style frosted composer: a TRANSPARENT container whose surface
      // is the BlurView + frost tint rendered behind it (absolute layers). The
      // chat scrolls under it and reads softly through the blur — the "see-
      // through" look. Rounded TOP corners lift it off the flat, opaque tab
      // navbar below so it reads as a distinct bar (the navbar shares the
      // screen bg + has no top border, so the frost contrast + this curve are
      // what separate the two).
      backgroundColor: 'transparent',
      // Reference-style FLOATING CARD: fully rounded (not an edge-to-edge
      // bar), lifted off the screen edges so the chat reads around it.
      marginHorizontal: 10,
      borderRadius: 28,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: frostBorderColor(theme),
      paddingTop: 6,
      // Clip the BlurView + tint to the rounded card shape.
      overflow: 'hidden',
      // The gap down to the navbar is applied inline at the render site as
      // COMPOSER_MARGIN (now a margin — it's OUTSIDE the floating card).
    },
    // ── Composer card zones (reference aesthetic) ─────────────────────
    // Top zone: attached-image thumb + the dashed bot slot, mirroring the
    // reference's header row.
    composerTopZone: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 14,
      paddingHorizontal: 16,
      paddingTop: 10,
    },
    composerThumb: {
      width: 64,
      height: 64,
      borderRadius: 18,
      backgroundColor: theme.colors.surfaceElevated,
      ...depth(theme, 'control'),
    },
    // The rail of attached thumbs. `flexShrink: 1` so it gives way to the bot
    // slot beside it rather than pushing it off the composer, and the vertical
    // padding is the room the X badges need to hang outside their thumbs
    // without being clipped by the scroll view.
    composerThumbRail: {
      // On a line of its own under the keys (see composerTopStack). A
      // horizontal ScrollView defaults to flexGrow 1, which in a column is
      // HEIGHT — hence flexGrow 0.
      flexGrow: 0,
      flexShrink: 1,
      // …and the full width of that line, explicitly. Without it the rail is
      // only as wide as its content and reads as another thing on the keys'
      // row rather than as a row of its own.
      alignSelf: 'stretch',
      marginVertical: -8,
    },
    composerThumbRailContent: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      paddingVertical: 8,
      paddingRight: 6,
    },
    // Above the vault picker's own overlay (1100) — it is dismissed the moment
    // a photo is chosen, but the spinner has to outrank whatever is left.
    vaultPickBusy: {
      ...StyleSheet.absoluteFillObject,
      zIndex: 1200,
      elevation: 1200,
      alignItems: 'center',
      justifyContent: 'center',
      gap: 14,
      backgroundColor: theme.mode === 'dark' ? 'rgba(0,0,0,0.6)' : 'rgba(255,255,255,0.72)',
    },
    vaultPickBusyText: {
      fontSize: 14,
      fontWeight: '600',
      color: theme.colors.textPrimary,
    },
    // X badge on the thumb — its own dark disc, like the reference.
    composerThumbX: {
      position: 'absolute',
      top: -6,
      right: -6,
      width: 24,
      height: 24,
      borderRadius: 12,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: theme.mode === 'dark' ? 'rgba(20,21,24,0.95)' : 'rgba(255,255,255,0.97)',
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: frostBorderColor(theme),
    },
    // The dashed "add a bot" circle — IS the Claude session toggle. Dashed
    // while idle, solid + tinted while a session is live.
    botSlot: {
      width: 36,
      height: 36,
      borderRadius: 18,
      alignItems: 'center',
      justifyContent: 'center',
      borderWidth: 1.5,
      borderStyle: 'dashed',
      borderColor: theme.mode === 'dark' ? 'rgba(255,255,255,0.28)' : 'rgba(0,0,0,0.22)',
    },
    botSlotActive: {
      borderStyle: 'solid',
      // Active Claude session = yellow highlight. Vivid gold (yellow-400) pops
      // on the dark/black surface; a muted deeper gold (yellow-600) stays
      // readable on white without being harsh on the eyes.
      borderColor: theme.mode === 'dark' ? '#FACC15' : '#CA8A04',
      backgroundColor: theme.mode === 'dark' ? 'rgba(250,204,21,0.14)' : 'rgba(202,138,4,0.10)',
    },
    // Bottom action row: circular buttons left, round send right.
    composerActions: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 7,
      paddingHorizontal: 12,
      paddingTop: 8,
      paddingBottom: 12,
    },
    actionCircle: {
      width: 29,
      height: 29,
      borderRadius: 14.5,
      alignItems: 'center',
      justifyContent: 'center',
      // Opaque so the buttons pop off the translucent frosted card behind them.
      backgroundColor: theme.colors.surfaceElevated,
      // Soft drop shadow.
      shadowColor: '#000',
      shadowOffset: { width: 0, height: 2 },
      shadowOpacity: theme.mode === 'dark' ? 0.35 : 0.18,
      shadowRadius: 6,
      elevation: 4,
    },
    sendCircle: {
      width: 34,
      height: 34,
      borderRadius: 17,
      alignItems: 'center',
      justifyContent: 'center',
      // Opaque so the button pops off the translucent frosted card behind it.
      backgroundColor: theme.colors.surfaceElevated,
      // Soft drop shadow.
      shadowColor: '#000',
      shadowOffset: { width: 0, height: 2 },
      shadowOpacity: theme.mode === 'dark' ? 0.35 : 0.18,
      shadowRadius: 6,
      elevation: 4,
    },
    sendCircleArmed: {
      backgroundColor: theme.mode === 'dark' ? '#FFFFFF' : '#111111',
    },
    // The big bare input — large light type straight on the card (no pill),
    // like the reference's "Put me in a selfie with".
    input: {
      fontSize: 16,
      fontWeight: '600',
      lineHeight: 20,
      color: theme.colors.textPrimary,
      paddingHorizontal: 18,
      paddingTop: 12,
      paddingBottom: 4,
      maxHeight: 85,
      backgroundColor: 'transparent',
    },
    // Slash-command list — NOT a separate inset card. Transparent so the
    // composer's frosted glass shows straight through it, making the list read
    // as part of the chatbox. A hairline frost border underneath divides it
    // from the input row below.
    autocompleteContainer: {
      backgroundColor: 'transparent',
      maxHeight: 200,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: frostBorderColor(theme),
    },
    autocompleteScroll: {
      maxHeight: 200,
    },
    autocompleteItem: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: 16,
      paddingVertical: 12,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: frostBorderColor(theme),
    },
    // Both inks are set at the call site from `slashInk` — the page's own
    // textPrimary/textMuted were what made this list unreadable on the
    // composer's band, so they are deliberately not repeated here.
    autocompleteCommand: {
      fontSize: 15,
      fontWeight: '600',
      fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
    },
    autocompleteDescription: {
      fontSize: 12,
    },
  });

// ---------------------------------------------------------------------------
// PomodoroStatsCard — chat bubble that shows aggregated stats (today, week,
// all-time), a last-7-days focus bar chart, and the most recent sessions.
// A mobile-appropriate slice of the web PomodoroStatsScreen dashboard:
// plain Views for the chart (no SVG / native deps), touch-friendly (no hover).
// ---------------------------------------------------------------------------
const STATS_CHART_H = 56; // px — bar track height; shared by the height calc + style

const PomodoroStatsCard = React.memo(function PomodoroStatsCard({ stats, theme }) {
  // React.memo: stats + theme are referentially stable, so this card (which
  // runs a StyleSheet.create + a 7-day chart derivation) now skips re-render
  // entirely when the parent chat list re-renders. Styles memo must sit ABOVE
  // the early return (hooks can't follow one).
  const styles = useMemo(() => createStatsStyles(theme), [theme]);
  if (!stats) return null;

  // ── Last-7-days focus chart + insights, derived from stats.recent ──
  // Each recent row carries { mode, status, startedAt, actualDuration };
  // bucket the trailing 7 days (ending today) by start date.
  const DAY3 = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const recent = Array.isArray(stats.recent) ? stats.recent : [];
  const startToday = new Date();
  startToday.setHours(0, 0, 0, 0);
  const windowStart = startToday.getTime() - 6 * 86400000;
  const days = [];
  for (let i = 0; i < 7; i++) {
    const d = new Date(windowStart + i * 86400000);
    days.push({ label: DAY3[d.getDay()], focusMin: 0 });
  }
  let last7Focus = 0;
  let last7Completed = 0;
  for (const s of recent) {
    if (s.mode !== 'focus') continue;
    const idx = Math.floor((s.startedAt - windowStart) / 86400000);
    if (idx < 0 || idx > 6) continue;
    days[idx].focusMin += (s.actualDuration || 0) / 60;
    last7Focus += 1;
    if (s.status === 'completed') last7Completed += 1;
  }
  const totalMin = Math.round(days.reduce((a, d) => a + d.focusMin, 0));
  const maxMin = Math.max(1, ...days.map((d) => d.focusMin));
  const peakIdx = days.reduce((mi, d, i) => (d.focusMin > days[mi].focusMin ? i : mi), 0);
  const completionRate = last7Focus > 0 ? Math.round((last7Completed / last7Focus) * 100) : 0;
  const avgMin = last7Completed > 0 ? Math.round(totalMin / last7Completed) : 0;
  const showChart = totalMin > 0;
  const accent = theme.colors.accentInfo || '#7dd3fc';

  const fmtDuration = (sec) => (sec >= 60 ? `${Math.round(sec / 60)} min` : `${sec}s`);
  const fmtRecent = (ms) =>
    new Date(ms).toLocaleString(undefined, {
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    });

  const renderBucket = (label, data) => (
    <View style={styles.bucket} key={label}>
      <Text style={styles.bucketLabel}>{label}</Text>
      <Text style={styles.bucketCount}>
        {data.focusCompleted}
        <Text style={styles.bucketTomato}> 🍅</Text>
      </Text>
      <Text style={styles.bucketSubline}>
        {data.focusMinutes} min focus
        {data.focusStopped > 0 ? ` · ${data.focusStopped} stopped` : ''}
      </Text>
      <Text style={styles.bucketSublineMuted}>
        {data.breakCompleted} breaks · {data.breakMinutes} min
      </Text>
    </View>
  );

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <Text style={styles.headerEmoji}>📊</Text>
        <Text style={styles.headerTitle}>Pomodoro stats</Text>
      </View>

      <View style={styles.bucketsRow}>
        {renderBucket('Today', stats.today)}
        {renderBucket('This week', stats.thisWeek)}
        {renderBucket('All time', stats.allTime)}
      </View>

      {showChart && (
        <View style={styles.chartSection}>
          <View style={styles.chartHeader}>
            <Text style={styles.recentLabel}>Last 7 days</Text>
            <Text style={styles.chartTotal}>{totalMin} min focus</Text>
          </View>
          <View style={styles.chartRow}>
            {days.map((d, i) => {
              const h =
                d.focusMin > 0
                  ? Math.max(4, Math.round((d.focusMin / maxMin) * STATS_CHART_H))
                  : 0;
              return (
                <View style={styles.chartCol} key={i}>
                  <View style={styles.chartBarTrack}>
                    {h > 0 && (
                      <View
                        style={[
                          styles.chartBar,
                          { height: h, backgroundColor: accent, opacity: i === peakIdx ? 1 : 0.4 },
                        ]}
                      />
                    )}
                  </View>
                  <Text style={styles.chartDayLabel}>{d.label}</Text>
                </View>
              );
            })}
          </View>
          <Text style={styles.insightLine}>
            {completionRate}% completed · avg {avgMin} min · peak {days[peakIdx].label}
          </Text>
        </View>
      )}

      {stats.recent && stats.recent.length > 0 ? (
        <View>
          <Text style={styles.recentLabel}>Recent sessions</Text>
          {stats.recent.slice(0, 6).map((s) => {
            const isCompleted = s.status === 'completed';
            return (
              <View style={styles.recentRow} key={s.id}>
                <Text style={styles.recentMode}>{s.mode === 'focus' ? '🍅' : '☕'}</Text>
                <View
                  style={[
                    styles.recentStatusPill,
                    {
                      backgroundColor: isCompleted ? 'rgba(74,222,128,0.12)' : 'rgba(248,113,113,0.12)',
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.recentStatusText,
                      { color: isCompleted ? theme.colors.accentSuccess : theme.colors.accentError },
                    ]}
                  >
                    {isCompleted ? 'done' : 'stopped'}
                  </Text>
                </View>
                <Text style={styles.recentTime}>{fmtRecent(s.endedAt)}</Text>
                <Text style={styles.recentDuration}>{fmtDuration(s.actualDuration)}</Text>
              </View>
            );
          })}
        </View>
      ) : (
        <Text style={styles.emptyHint}>
          No sessions logged yet — start a focus timer with /pomodoro focus.
        </Text>
      )}
    </View>
  );
});

const createStatsStyles = (theme) =>
  StyleSheet.create({
    container: {
      backgroundColor: theme.colors.surfaceElevated,
      borderRadius: 16,
      padding: 14,
      minWidth: 240,
      maxWidth: 320,
      ...depth(theme, 'card'),
    },
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      marginBottom: 10,
    },
    headerEmoji: { fontSize: 18 },
    headerTitle: { fontWeight: '600', color: theme.colors.textPrimary, fontSize: 14 },
    bucketsRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 14,
      marginBottom: 12,
    },
    bucket: {
      minWidth: 90,
    },
    bucketLabel: {
      fontSize: 10,
      textTransform: 'uppercase',
      letterSpacing: 0.6,
      color: theme.colors.textMuted,
      marginBottom: 2,
    },
    bucketCount: {
      fontSize: 22,
      fontWeight: '700',
      fontVariant: ['tabular-nums'],
      // mobile theme has no accentPrimary — use accentInfo (see memory)
      color: theme.colors.accentInk || '#7dd3fc',
    },
    bucketTomato: { fontSize: 11, fontWeight: '400', color: theme.colors.textMuted },
    bucketSubline: { fontSize: 11, color: theme.colors.textPrimary, opacity: 0.85 },
    bucketSublineMuted: { fontSize: 11, color: theme.colors.textMuted, marginTop: 1 },
    recentLabel: {
      fontSize: 10,
      textTransform: 'uppercase',
      letterSpacing: 0.6,
      color: theme.colors.textMuted,
      marginBottom: 6,
    },
    recentRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      paddingVertical: 4,
      paddingHorizontal: 6,
      backgroundColor: 'rgba(255,255,255,0.03)',
      borderRadius: 6,
      marginBottom: 4,
    },
    recentMode: { fontSize: 14, width: 18 },
    recentStatusPill: {
      paddingHorizontal: 6,
      paddingVertical: 1,
      borderRadius: 4,
    },
    recentStatusText: {
      fontSize: 10,
      fontWeight: '500',
    },
    recentTime: { flex: 1, fontSize: 12, color: theme.colors.textPrimary, opacity: 0.85 },
    recentDuration: {
      fontSize: 12,
      color: theme.colors.textMuted,
      fontVariant: ['tabular-nums'],
    },
    chartSection: { marginBottom: 12 },
    chartHeader: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      marginBottom: 6,
    },
    chartTotal: {
      fontSize: 11,
      fontWeight: '600',
      color: theme.colors.textPrimary,
      fontVariant: ['tabular-nums'],
    },
    chartRow: { flexDirection: 'row', alignItems: 'flex-end' },
    chartCol: { flex: 1, alignItems: 'center' },
    chartBarTrack: {
      height: STATS_CHART_H,
      width: '100%',
      justifyContent: 'flex-end',
      alignItems: 'center',
    },
    chartBar: { width: 14, borderRadius: 4 },
    chartDayLabel: { fontSize: 9, color: theme.colors.textMuted, marginTop: 4 },
    insightLine: {
      fontSize: 11,
      color: theme.colors.textSecondary,
      marginTop: 8,
      textAlign: 'center',
    },
    emptyHint: { fontSize: 12, color: theme.colors.textMuted },
  });
