import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import PeoplePicker from './TasksScreen/components/PeoplePicker';
import CalendarPartners from './TasksScreen/components/CalendarPartners';
import DeviceCalendars from './TasksScreen/components/DeviceCalendars';
import {
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  Alert,
  Keyboard,
  TouchableWithoutFeedback,
  Switch,
  AppState,
  ActivityIndicator,
  Animated,
  useWindowDimensions,
} from 'react-native';
import { depth } from '../utils/surfaceDepth';
import AppTextInput from '../components/AppTextInput';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import { Image } from 'expo-image';
import * as ImagePicker from 'expo-image-picker';
import { KeyboardSafeScreen } from '../components/KeyboardSafeView';
import SidecarStatusCard from '../components/SidecarStatusCard';
import ServerStatsPanel from '../components/ServerStatsPanel';
import UpdatesPanel from '../components/UpdatesPanel';
import { SshGatePanel } from '../components/SshGate';
import { resolveAvatarUrl } from '../utils/avatarUrl';
import SmsDebugPanel from '../components/SmsDebugPanel';
import ErrorBoundary from '../components/ErrorBoundary';
import PerfFindingsPanel from '../components/PerfFindingsPanel';
import ShareUploadLimitCard from '../components/ShareUploadLimitCard';
import TranscriptionPanel from '../components/TranscriptionPanel';
import { useServer } from '../context/ServerContext';
import { useTheme, ACCENTS, CUSTOM_ACCENT, THEME_MODES } from '../context/ThemeContext';
import AccentColorPicker from '../components/AccentColorPicker';
import DockStylePicker from '../components/DockStylePicker';
import { inkOn } from '../utils/accentColor';
import { MUSIC_MINIS } from '../utils/musicMini';
import { LinearGradient } from 'expo-linear-gradient';
import { useAuth } from '../context/AuthContext';
import * as SecureStore from 'expo-secure-store';
import { clearAllCaches, getCacheSizeBytes, formatBytes } from '../utils/cacheManager';
import { tapHaptic, impactHaptic, notifyHaptic } from '../utils/haptics';
import { isGestureProbeEnabled, setGestureProbeEnabled, subscribeDebugSettings } from '../utils/debugSettings';
import { matchesQuery } from '../utils/fuzzyMatch';
import { useVaultUploadActions } from '../context/VaultUploadContext';
import { useOfflineMedia } from '../context/OfflineMediaContext';
import { getAutoUploadSettings, setAutoUploadEnabled, runAutoUpload } from '../services/cameraRollAutoUpload';
import PondInvitesSection from '../components/PondInvitesSection';
import SettingsSectionSelector from '../components/SettingsSectionSelector';
import { INPUT_FIELD } from '../utils/inputField';
import { BackSwipePager } from '../utils/backSwipeZone';
import { NOTIFICATION_PREFS, nextPrefs, prefsFromSettings } from '../utils/notificationPrefs';

const MASTER_KEY_STORE = 'vault_master_key';
const SALT_STORE = 'vault_salt';

// The single page the pager collapses to while a search is running. Searching
// spans every tab, so the four-page pager would otherwise have to show the same
// results four times over.
const SEARCH_PAGE = { key: '__search__', label: 'Results', icon: 'magnify' };

/**
 * ── THE TABS ────────────────────────────────────────────────────────────
 *
 * Analytics is NOT here. It lived as a sixth tab for about an hour, which is
 * how long it took Mark to point out that six of these do not fit on a phone
 * — the labels ran into each other. It is a card on the Profile now, beside
 * the other owner-only doors, and this rail is a dropdown so adding a seventh
 * could never do that again.
 *
 * Appearance IS here, and that is what the dropdown bought. Mark, 2026-12-04:
 * "make the appearance be its own drop-down tab split it out of general".
 * It was the second section of General — under the Profile card, above
 * Photos — so the four things people actually come to Settings to change
 * (light/dark, the accent, the grain, the navbar) were a scroll past
 * somebody's display name. As a page of its own it is the whole screen, and
 * General is what is left over rather than everything at once. A sixth row
 * in a list costs nothing; a sixth slice of the screen width is what broke
 * the old rail.
 *
 * At module scope, not inside the component: it is a constant, and rebuilt
 * per render it was a fresh array identity on every one of them — which
 * silently defeats the `useCallback`s below that list it in their deps.
 */
const SETTINGS_TABS = [
  { key: 'general', label: 'General', icon: 'tune' },
  // Second, next to General: it is the page that gets opened most, and the
  // palette glyph is the one the Appearance section already carried.
  { key: 'appearance', label: 'Appearance', icon: 'palette' },
  { key: 'music', label: 'Music', icon: 'music-circle-outline' },
  { key: 'calendar', label: 'Calendar', icon: 'calendar' },
  { key: 'connection', label: 'Connection', icon: 'server-network' },
  { key: 'security', label: 'Security', icon: 'shield-key' },
];

/**
 * Everything the Settings search can match, in one place.
 *
 * Each value is the visible label plus the words someone might reach for
 * instead of it ("colour" and "color", "logout" and "sign out"), because the
 * matcher is deliberately literal — it forgives typos, not vocabulary.
 *
 * Kept as a map rather than inline props so the screen can also ask "did
 * ANYTHING match?" for its empty state. Children that render null cannot
 * answer that, and a second hand-kept list would drift out of agreement
 * with the first.
 */
/**
 * The grain's four strengths. `value` multiplies the designed opacity, so the
 * relative weights inside a surface are kept and the setting moves all of
 * them together.
 */
const GRAIN_LEVELS = [
  { key: 'off', label: 'Off', value: 0 },
  { key: 'fine', label: 'Fine', value: 0.45 },
  { key: 'medium', label: 'Medium', value: 1 },
  { key: 'strong', label: 'Strong', value: 1.6 },
];

/** What the closed player can be, as Settings says it (utils/musicMini). */
const MUSIC_MINI_ROWS = {
  dock: {
    label: 'Bottom bar',
    icon: 'dock-bottom',
    says: 'A bar over the navbar on every page while music is on: what is playing, previous, pause and next. Touch it for the full player. It gets small while you scroll.',
  },
  bar: {
    label: 'Top bar',
    icon: 'dock-top',
    says: 'A slim bar at the top of every page while music is on: what is playing, previous, pause and next. It goes up with the page\'s header. Touch the name to open the player.',
  },
  ball: {
    label: 'Ball',
    icon: 'circle-outline',
    says: 'A ball that floats over every page. Tap it to open the player, hold it to pause or play, drag it to move it.',
  },
  off: {
    label: 'Music only',
    icon: 'music-note',
    says: 'Nothing on the other pages. The player stays in Library, under Music.',
  },
};

const SETTING_TERMS = {
  profile: 'profile display name avatar photo picture alias points stats tasks pomodoros',
  darkMode: 'dark mode theme appearance night light colour color automatic auto system follow phone sunset sunrise schedule day',
  accent: 'highlight colour color accent theme appearance swatch pink light pink custom own pick picker hex shade hue rainbow',
  grain: 'grain texture noise speckle surface finish matte material focus panels neumorphism appearance',
  hideVault: 'hide vault button navbar tab bar navigation photos',
  dockStyle: 'navbar style dock bar bottom appearance backdrop capsule white paper smoked glass dark black hairline border theme look chip underline active tab indicator highlight custom colour color own pick hex background shade',
  autoUpload: 'auto upload camera roll new photos videos background sync vault library automatic icloud',
  warnLargeFiles: 'warn large file big video size data mobile cellular metered allowance ask before opening confirm megabytes download',
  cache: 'cache size storage space photos clear free disk measure',
  offline: 'offline saved photos kept downloaded plane no signal remove free space',
  shareUploads: 'share link upload limit size drive host visitors drop box unlimited megabytes guests',
  notifications: 'notifications push alerts reminders test sms text badge sound',
  soundwave: 'soundwave spectrum analyser analyzer visualizer visualiser bars music equaliser equalizer now playing artwork mp3',
  musicMini: 'closed player bar bottom dock navbar top header now playing mini player floating ball bubble chat head pause next previous every page keep in music only turn off',
  gestureProbe: 'gesture probe debug developer performance lag jank stalls diagnostics',
  timeFormat: '24 hour time format clock twelve twenty four am pm military',
  deviceCalendars: 'calendars from this phone import iCloud google outlook exchange work events device sync bring in',
  dayCellTasks: 'list tasks day cells month grid titles dots appearance',
  freeScroll: 'free scroll calendar months continuous paging swipe snap',
  defaultParticipants: 'default participants people tasks assign involved pond members',
  serverConnection: 'server connection ip address computer host wifi network connect test pond offline',
  sshDoor: 'ssh door remote access terminal shell firewall port 22 open close lock machine computer login keys face id security knock',
  appUpdates: 'app version update updates ota over the air check for updates new version restart reload release channel runtime build number what version am i on up to date development build',
  serverStats: 'database size storage stats analytics disk space sqlite tables rows backups more info usage free space vacuum wal file types extensions jpeg heic mp4 video photos breakdown',
  smsDebug: 'sms text message texting telnyx otp code login verification debugger test send provider carrier mobile only delivery failed not sending',
  perfFindings: 'performance findings telemetry slow lag jank latency speed stalls freeze cold start api requests diagnostics log measurements',
  transcription: 'transcribe transcription transcript audio recording recordings speech to text subtitles whisper whisperx speakers diarize diarization voice notes meeting interview caption dictation language',
  healMedia: 'heal media vault thumbnails previews rebuild repair audit library',
  passwordVault: 'password vault master password change reset security encryption face id touch id',
  noVault: 'password vault set up security encryption missing',
  account: 'account sign out log out logout session leave',
  sidecar: 'ai sidecar status inference understanding library inferences model',
  securityInfo: 'security info encryption privacy passwords plaintext server',
  pondInvites: 'invite invites pond members phone number join share link revoke owner people friends',
};

/** Terms only reachable in a dev build — excluded from the empty-state check
 *  in release, where the settings they describe do not render at all. */
const DEV_ONLY_TERMS = ['gestureProbe'];

/**
 * One searchable setting.
 *
 * A marker component: it renders its children untouched, and exists so the
 * enclosing SettingsSection can read `terms` off the element and decide whether
 * this row survives the current query. `terms` is the searchable text — the
 * visible label plus the words someone might reach for instead of it.
 */
function SettingsItem({ children }) {
  return <>{children}</>;
}

/**
 * A settings group.
 *
 * While a search is running it renders only the SettingsItem children whose
 * terms match, and returns null when none do — so results read as a short list
 * of settings instead of a page of empty section headers.
 *
 * Children WITHOUT `terms` are dropped during a search on purpose: they are the
 * explanatory blurbs and decorative rows that belong to the section as a whole,
 * and leaking them into a filtered result would put text under a header whose
 * actual setting had been filtered out.
 */
function SettingsSection({ title, icon, query, styles, theme, children }) {
  const searching = !!(query && query.trim());
  const kids = React.Children.toArray(children);
  const visible = searching
    ? kids.filter((k) => k?.props?.terms && matchesQuery(query, k.props.terms))
    : kids;
  if (searching && visible.length === 0) return null;
  return (
    <View style={styles.section}>
      <View style={styles.sectionHeader}>
        <View style={[styles.iconContainer, { backgroundColor: theme.colors.surfaceElevated }]}>
          <Icon name={icon} size={20} color={theme.colors.textPrimary} />
        </View>
        <Text style={styles.sectionTitle}>{title}</Text>
      </View>
      {visible}
    </View>
  );
}

/**
 * Watch the server's media-heal job to completion.
 *
 * The heal used to be one blocking POST, which meant a full library had to
 * finish inside the fetch timeout — it couldn't, so the server abandoned most
 * of its own work to a 45s budget and still reported success. It's a background
 * job now; this polls its status and resolves with the final stats.
 *
 * A dropped poll is not a failed job (phone slept, tunnel hiccup), so transient
 * errors just retry. Bounded so a server that never finishes can't hang the UI.
 */
async function pollHealToCompletion(api, onProgress, { intervalMs = 2000, maxMs = 30 * 60 * 1000 } = {}) {
  const deadline = Date.now() + maxMs;
  let consecutiveErrors = 0;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, intervalMs));
    try {
      // apiGet already carries the auth header; its 2nd arg is options, not headers.
      const res = await api.get('/media/heal/status');
      const status = res?.status;
      if (!status) throw new Error('no status');
      consecutiveErrors = 0;
      onProgress?.({ processed: status.processed || 0, total: status.total || 0 });
      if (!status.running) {
        if (status.error) return { success: false, error: status.error };
        return { success: true, stats: status.stats || {} };
      }
    } catch (e) {
      if (++consecutiveErrors >= 8) return { success: false, error: 'Lost contact with the server mid-heal.' };
    }
  }
  return { success: false, error: 'Heal is taking unusually long — check the server log.' };
}

export default function SettingsScreen({ active = true }) {
  const { theme, isDark, themeMode, setThemeMode, timeFormat, setTimeFormat, hideVaultButton, setHideVaultButton, warnLargeFiles, setWarnLargeFiles, showCalendarDayTasks, setShowCalendarDayTasks, calendarFreeScroll, setCalendarFreeScroll, accent, setAccent, accentColor, customAccent, setCustomAccent, grain, setGrain, soundwave, setSoundwave, musicMini, setMusicMini } = useTheme();
  // The custom-colour sheet, opened by the last swatch in the Appearance row.
  const [colorPickerOpen, setColorPickerOpen] = useState(false);
  const { serverIP, isConnected, pondEnv, loading, saveIP, checkConnection, api, getBaseUrl } = useServer();
  // Auto-upload (background uploads Phase 5): the switch + its last-scan line.
  const vaultActions = useVaultUploadActions();
  const [autoUpload, setAutoUpload] = useState({ enabled: false, lastScanAt: 0, lastCount: 0 });
  useEffect(() => {
    let alive = true;
    getAutoUploadSettings().then((s) => { if (alive) setAutoUpload(s); });
    return () => { alive = false; };
  }, [active]);
  const toggleAutoUpload = useCallback(async (on) => {
    tapHaptic();
    const r = await setAutoUploadEnabled(on);
    setAutoUpload(r);
    if (on && !r.granted) {
      Alert.alert('Photo access needed', 'Allow access to all photos in Settings › Turtle › Photos to upload new ones automatically.');
      return;
    }
    if (on) {
      if (r.limited) {
        Alert.alert('Only selected photos', 'Turtle can see only the photos you selected, so new ones cannot upload by themselves. Choose All Photos in Settings › Turtle › Photos.');
      }
      const n = await runAutoUpload({ enqueue: vaultActions.enqueue, byHand: true });
      setAutoUpload(await getAutoUploadSettings());
      if (n > 0) notifyHaptic('success');
    }
  }, [vaultActions]);
  const [isHealing, setIsHealing] = useState(false);
  // {processed, total} while the server's heal job is running (null = idle).
  const [healProgress, setHealProgress] = useState(null);
  const [isClearingCache, setIsClearingCache] = useState(false);
  const [sendingTest, setSendingTest] = useState(false);
  // Debug → gesture probe. Mirrors the persisted flag; the subscription keeps
  // the switch honest when hydration lands after mount (or another surface
  // flips it).
  const [gestureProbeOn, setGestureProbeOn] = useState(() => isGestureProbeEnabled());
  useEffect(() => subscribeDebugSettings(() => setGestureProbeOn(isGestureProbeEnabled())), []);
  // null = not yet measured / measuring; number = bytes currently cached.
  const [cacheBytes, setCacheBytes] = useState(null);
  const [measuringCache, setMeasuringCache] = useState(false);
  // Saved-offline pictures: already measured by the provider (it holds the
  // index), so unlike the cache there's nothing to walk here.
  const { bytes: offlineBytes, count: offlineCount, clearAll: clearOffline } = useOfflineMedia();
  const [activeTab, setActiveTab] = useState('general');
  // ── Settings search ─────────────────────────────────────────
  // Filters in place rather than offering a jump list: the point is to see the
  // control itself, already live, without knowing which tab Turtle filed it
  // under. Matching (including typo tolerance) lives in utils/fuzzyMatch.
  const [search, setSearch] = useState('');
  const searchQuery = search.trim();
  const searching = searchQuery.length > 0;
  // Did anything match at all? Sections that filter themselves down to nothing
  // return null, so they cannot report it — this asks the same map they filter
  // against, which is why the terms live in one place.
  const anyMatch = useMemo(() => {
    if (!searching) return true;
    return Object.keys(SETTING_TERMS).some((key) => {
      // A dev-only setting must not suppress the empty state in a release
      // build, where the control it names never renders.
      if (!__DEV__ && DEV_ONLY_TERMS.includes(key)) return false;
      return matchesQuery(searchQuery, SETTING_TERMS[key]);
    });
  }, [searching, searchQuery]);
  // ── Swipeable pages, chosen from a dropdown ─────────────────
  // Same pager as Notes / the photo vault: a horizontal paging ScrollView.
  // What it no longer drives is a sliding pill — the segmented control it
  // belonged to could not fit its own labels (see SETTINGS_TABS) and is a
  // dropdown now. The pager stayed: swiping is a gesture people already
  // have, and a layout bug is no reason to take it away.
  const { width: screenW } = useWindowDimensions();
  const pageScrollX = useRef(new Animated.Value(0)).current;
  const pagerRef = useRef(null);
  /** Which page is showing, as an index — what the dropdown button reads. */
  const activeIndex = Math.max(0, SETTINGS_TABS.findIndex((t) => t.key === activeTab));
  /**
   * ── THE MENU IS A REVEAL, AND IT COSTS NOTHING TO RUN ─────────────────
   *
   * Mark, 2026-12-02: "make the dropdown be a reveal with an expanding of
   * the page reveal as it opens with a smooth translation and make the
   * reveal have a dark backdrop". Then, 2026-12-03: "the reveal for settings
   * dropdown is clunky and slow". And then, with a screenshot of the card
   * dropdown from two releases back: "bring back the reveal to be like this
   * and occlude the phone notch but keep it smooth and optimized for
   * performance while still having a smooth transition" — so the SHAPE went
   * back to an inset card under the search field (see the selector), and
   * everything described below, which is what makes it cheap, stayed.
   *
   * It was clunky because it animated a HEIGHT. A height cannot ride the
   * native driver, so every frame was a JS-thread tick that re-ran layout
   * over this whole screen — five pager pages of sections, all mounted — to
   * move one list. And it was late because the open state lived here, so the
   * tap re-rendered all of that before the first frame even started.
   *
   * Both are gone. The open state lives in the selector component (which is
   * a button and one row per tab), and only these two numbers stay up here:
   *
   *   `tabMenuAnim` — 0 closed, 1 open. Owned here because the page below
   *      rides it too, and because a value held here is never re-created by
   *      the selector's own re-renders.
   *   `tabMenuH` — the list's measured natural height. Measured, not
   *      estimated: a guessed row height cuts the last row off or leaves a
   *      gap, and both look like a fault. Set once, on first layout.
   *
   * Nothing below animates a layout property. The list is UNCOVERED by an
   * absolutely-positioned window (two transforms that cancel, so the card
   * holds still while the window over it grows — see the selector); the page
   * slides down on a `translateY`. All of it is on the native driver, so the
   * reveal runs on the UI thread and holds its frame rate no matter what JS
   * is doing.
   */
  const [tabMenuH, setTabMenuH] = useState(0);
  const tabMenuAnim = useRef(new Animated.Value(0)).current;
  const onMeasureMenu = useCallback((h) => {
    setTabMenuH((prev) => (prev === h ? prev : h));
  }, []);
  /**
   * How much window sits ABOVE this screen — the host's "Settings" title bar
   * plus the status bar. Every host (ProfileScreen's pushed page,
   * TurtleScreen's sheet) draws its own title and then this, so our `y`
   * inside that host IS the height of everything over us.
   *
   * The scrim needs it: Mark, 2026-12-03, "on dropdown focus make the
   * occluded view of the rest of the screen also apply to the top notch".
   * Dimming `absoluteFill` of THIS screen stopped at a line under the title
   * and left the notch and the header bright, which read as an overlay that
   * had not finished drawing. Measured rather than reconstructed from
   * `insets.top` + a guessed header height, because the two hosts' headers
   * are different heights and a wrong guess shows as a bright band.
   */
  const [chromeTop, setChromeTop] = useState(0);
  const onChromeLayout = useCallback((e) => {
    const y = Math.round(e.nativeEvent.layout.y);
    setChromeTop((prev) => (prev === y ? prev : y));
  }, []);
  const goToPage = useCallback((index) => {
    pagerRef.current?.scrollTo({ x: index * screenW, animated: true });
    const t = SETTINGS_TABS[index];
    if (t) setActiveTab(t.key);
  }, [screenW]);
  /**
   * Picking a section out of the list. It also ENDS a search — while one is
   * running the pager holds a single page of results, so "take me to
   * Connection" can only mean "and stop searching". The control stays
   * visible during a search (it is part of the header now; hiding it made
   * the search field jump up into the title), and this is what it is for.
   */
  const onPickSection = useCallback((index) => {
    setSearch('');
    goToPage(index);
  }, [goToPage]);
  const onPagerEnd = useCallback((e) => {
    // While searching the pager holds ONE page, so its offset is always 0 —
    // reading a tab out of that would silently reset the active tab to General
    // the moment anyone typed.
    if (searching) return;
    const idx = Math.round(e.nativeEvent.contentOffset.x / screenW);
    const t = SETTINGS_TABS[idx];
    if (t && t.key !== activeTab) setActiveTab(t.key);
  }, [screenW, activeTab, searching]);

  // Leaving the search puts the pager back on the tab you were reading, not
  // wherever a one-page layout left the offset.
  useEffect(() => {
    if (searching) return;
    const idx = SETTINGS_TABS.findIndex((t) => t.key === activeTab);
    if (idx >= 0) pagerRef.current?.scrollTo({ x: idx * screenW, animated: false });
    // activeTab is deliberately not a dependency: this restores position when
    // the SEARCH ends, and re-running it on every tab change would fight the
    // pager's own animated scroll.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searching, screenW]);
  const { logout, getAuthHeaders } = useAuth();
  const [ipInput, setIpInput] = useState(serverIP);
  const [hasVault, setHasVault] = useState(false);

  // === PROFILE (avatar + display-name alias) ===
  const [profile, setProfile] = useState(null);       // { displayName, avatarUrl }
  const [nameInput, setNameInput] = useState('');
  const [savingName, setSavingName] = useState(false);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const [defaultParticipants, setDefaultParticipants] = useState([]); // calendar: auto-added to new tasks
  // The caller's whole settings blob, and the push switches derived from it.
  const [userSettings, setUserSettings] = useState({});
  const [notifPrefs, setNotifPrefs] = useState(() => prefsFromSettings(null));
  // Server origin (no /api) so a server-relative avatar_url resolves to a full URL.
  const serverBase = getBaseUrl().replace(/\/api$/, '');
  // A server-relative avatar ('/api/avatars/…') needs the origin prepended; an
  // optimistic local pick ('file://', 'ph://', http(s)) is already absolute.
  const avatarFullUrl = resolveAvatarUrl(profile?.avatarUrl, serverBase);

  const loadProfile = useCallback(async () => {
    try {
      const res = await api.get('/me');
      if (res?.user) {
        setProfile({
          displayName: res.user.displayName || '',
          avatarUrl: res.user.avatarUrl || null,
          stats: res.user.stats || null,   // { points, tasksCompleted, tasksCreated, pomodoros } — may be absent on an older server
        });
        setNameInput(res.user.displayName || '');
        setDefaultParticipants(
          Array.isArray(res.user.settings?.defaultParticipants) ? res.user.settings.defaultParticipants : [],
        );
        // The whole settings blob is kept, not just the switches: a PATCH has
        // to send back every notification key, including any a newer client
        // wrote that this build has never heard of (utils/notificationPrefs).
        setUserSettings(res.user.settings && typeof res.user.settings === 'object' ? res.user.settings : {});
        setNotifPrefs(prefsFromSettings(res.user.settings));
      }
    } catch (e) { /* offline / not logged in — profile section just shows defaults */ }
  }, [api]);

  /**
   * Flip one push switch.
   *
   * Optimistic, and the whole notifications object goes back: `/me/settings`
   * merges ONE level, so sending only the key that changed would un-mute
   * everything else. On failure the switch goes back where it was rather than
   * sitting there claiming something the pond never agreed to.
   */
  const toggleNotifPref = useCallback(async (key, value) => {
    const notifications = nextPrefs(userSettings, key, value);
    setNotifPrefs((p) => ({ ...p, [key]: !!value }));
    setUserSettings((s) => ({ ...(s || {}), notifications }));
    try {
      await api.patch('/me/settings', { notifications });
    } catch (e) {
      setNotifPrefs((p) => ({ ...p, [key]: !value }));
      setUserSettings((s) => ({ ...(s || {}), notifications: nextPrefs(s, key, !value) }));
    }
  }, [api, userSettings]);

  // Persist the calendar default-participants list (optimistic; next load reconciles).
  const handleChangeDefaults = useCallback(async (ids) => {
    setDefaultParticipants(ids);
    try {
      await api.patch('/me/settings', { defaultParticipants: ids });
    } catch (e) { /* keep optimistic */ }
  }, [api]);

  useEffect(() => { loadProfile(); }, [loadProfile]);

  // Save the display name (the alias seen across the app). Optimistic: the
  // field already holds the new value; persist in the background, revert on fail.
  const handleSaveName = useCallback(async () => {
    const next = nameInput.trim().slice(0, 60);
    Keyboard.dismiss();
    const prev = profile?.displayName || '';
    if (next === prev) return;
    setSavingName(true);
    setProfile(p => ({ ...(p || {}), displayName: next }));
    try {
      await api.patch('/me', { displayName: next });
    } catch (e) {
      setProfile(p => ({ ...(p || {}), displayName: prev }));
      setNameInput(prev);
      Alert.alert('Not saved', 'Could not update your name. Check your connection and try again.');
    } finally {
      setSavingName(false);
    }
  }, [api, nameInput, profile]);

  const handlePickAvatar = useCallback(async () => {
    try {
      const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (perm.status !== 'granted') {
        Alert.alert('Permission needed', 'Allow photo access to choose a profile picture.');
        return;
      }
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsEditing: true,
        aspect: [1, 1],
        quality: 0.9,
      });
      if (result.canceled || !result.assets?.length) return;
      const asset = result.assets[0];
      // Optimistic: show the local image immediately while it uploads. On
      // failure the catch reverts to the closure's pre-pick `profile`.
      setProfile(p => ({ ...(p || {}), avatarUrl: asset.uri }));
      setUploadingAvatar(true);
      const form = new FormData();
      form.append('avatar', { uri: asset.uri, name: 'avatar.jpg', type: 'image/jpeg' });
      // Attach the Bearer token explicitly (matches this screen's heal call);
      // no Content-Type so RN sets the multipart boundary itself.
      const resp = await fetch(`${getBaseUrl()}/me/avatar`, {
        method: 'POST',
        headers: { ...getAuthHeaders() },
        body: form,
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok || !data.success || !data.avatarUrl) throw new Error(data.error || 'upload failed');
      setProfile(p => ({ ...(p || {}), avatarUrl: data.avatarUrl }));
    } catch (e) {
      console.error('[Settings] avatar upload failed:', e?.message);
      setProfile(p => ({ ...(p || {}), avatarUrl: profile?.avatarUrl || null }));
      await loadProfile(); // resync to the server's truth
      Alert.alert('Upload failed', 'Could not set your profile picture. Please try again.');
    } finally {
      setUploadingAvatar(false);
    }
  }, [getBaseUrl, getAuthHeaders, profile, loadProfile]);
  
  const [showChangePassword, setShowChangePassword] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [isChanging, setIsChanging] = useState(false);

  useEffect(() => {
    checkVaultStatus();
  }, []);

  // Recheck when app comes to foreground
  useEffect(() => {
    const subscription = AppState.addEventListener('change', nextAppState => {
      if (nextAppState === 'active') {
        checkVaultStatus();
      }
    });
    return () => subscription?.remove();
  }, []);

  const checkVaultStatus = useCallback(async () => {
    console.log('Settings: Checking vault status...');
    const hasKey = await SecureStore.getItemAsync(MASTER_KEY_STORE);
    console.log('Settings: Has vault:', !!hasKey);
    setHasVault(!!hasKey);
  }, []);

  const handleSave = async () => {
    Keyboard.dismiss();
    if (!ipInput.trim()) {
      Alert.alert('Error', 'Please enter an IP address');
      return;
    }
    
    const success = await saveIP(ipInput.trim());
    Alert.alert(
      success ? 'Success' : 'Error',
      success ? 'Connected to server!' : 'Could not connect to server. Check IP and make sure server is running.'
    );
  };

  const handleTest = async () => {
    Keyboard.dismiss();
    const success = await checkConnection(serverIP);
    Alert.alert(
      success ? 'Connected' : 'Failed',
      success ? 'Server is reachable!' : 'Cannot reach server'
    );
  };

  const handleChangePassword = async () => {
    if (!currentPassword || !newPassword || !confirmPassword) {
      Alert.alert('Error', 'All fields are required');
      return;
    }

    if (newPassword.length < 8) {
      Alert.alert('Error', 'New password must be at least 8 characters');
      return;
    }

    if (newPassword !== confirmPassword) {
      Alert.alert('Error', 'New passwords do not match');
      return;
    }

    setIsChanging(true);
    try {
      const salt = await SecureStore.getItemAsync(SALT_STORE);
      const { deriveKey, storeMasterKey } = await import('./PasswordsScreen/utils/crypto');
      
      const currentKey = await deriveKey(currentPassword, salt);
      const storedKey = await SecureStore.getItemAsync(MASTER_KEY_STORE);
      
      if (currentKey !== storedKey) {
        Alert.alert('Error', 'Current password is incorrect');
        return;
      }

      const { setupMasterPassword } = await import('./PasswordsScreen/utils/crypto');
      await setupMasterPassword(newPassword);

      Alert.alert('Success', 'Master password changed successfully!');
      setShowChangePassword(false);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
    } catch (error) {
      console.error('Error changing password:', error);
      Alert.alert('Error', 'Failed to change master password');
    } finally {
      setIsChanging(false);
    }
  };

  /**
   * Run the server's heal pass and report what it did.
   *
   * `dryRun` audits and writes nothing — the server has always supported it,
   * and after the 2026-08 incident (a heal pass that misread tunnel rows) it is
   * the right first press on a library you have not healed in a while.
   */
  const runHeal = useCallback(async ({ dryRun = false } = {}) => {
    setIsHealing(true);
    setHealProgress(null);
    try {
      const authHeaders = getAuthHeaders();
      const started = await api.post('/media/heal', { dryRun }, authHeaders);
      if (!started?.success) throw new Error(started?.error || 'Failed to start the heal.');

      // The pass is a background job now: poll until it reports done,
      // so a big library isn't cut off by the request timeout.
      const res = await pollHealToCompletion(api, setHealProgress);

      if (res && res.success) {
        // Wipe the local image cache ONLY when the pass actually rebuilt
        // something. Thumbnails are re-downloaded over the tunnel, so a blanket
        // wipe after a no-op audit costs a full library's bytes for nothing —
        // and an audit writes nothing at all, so there is never anything stale
        // to drop after one.
        const st = res.stats || {};
        const rebuiltSomething = !st.dryRun && ((st.regenerated || 0) > 0 || (st.webpConverted || 0) > 0 || (st.rescued || 0) > 0);
        try {
          if (rebuiltSomething) {
            console.log('[Settings] Server rebuilt thumbnails. Flushing local app cache...');

          // Wipe the actual image bytes (expo-image disk+RAM, temp dirs,
          // share files) — the heal regenerated thumbnails server-side, so
          // the device must drop its stale copies to pull the fresh ones.
          await clearAllCaches();

          // Also drop any media-related AsyncStorage keys.
          const AsyncStorage = (await import('@react-native-async-storage/async-storage')).default;
          const keys = await AsyncStorage.getAllKeys();
          const mediaCacheKeys = keys.filter(k => k.includes('media') || k.includes('gallery') || k.includes('image'));
          if (mediaCacheKeys.length > 0) {
            await AsyncStorage.multiRemove(mediaCacheKeys);
            console.log(`[Settings] Cleared ${mediaCacheKeys.length} cache keys`);
          }

            console.log('[Settings] Local cache successfully purged.');
          }
        } catch (cacheErr) {
          console.warn('[Settings] Cache wipe encountered an issue:', cacheErr);
        }

        const s = st;
        const lines = [
          `Healthy rows: ${s.healthy ?? 0}`,
          `Thumbnails rebuilt: ${s.regenerated ?? 0}`,
          `WebP upgrades: ${s.webpConverted ?? 0}`,
          `Blurhashes filled: ${s.blurhashed ?? 0}`,
        ];
        // Reported, never acted on: a tunnel photo's bytes live on the
        // host PC, so "unreachable" means that folder is offline.
        if (s.offline > 0) lines.push(`On an offline folder (untouched): ${s.offline}`);
        if (s.ghosts > 0) lines.push(`Missing originals, rows kept: ${s.ghosts}`);
        if (s.storageDetached) {
          lines.push('\n⚠ Most originals were unreadable — that looks like a disconnected drive, so nothing was rewritten.');
        }
        // Say what actually happened rather than always claiming a wipe.
        const title = s.dryRun
          ? 'Audit only — nothing written'
          : (s.stopped ? 'Heal stopped' : 'Library healed');
        const tail = s.dryRun
          ? '\n\nThese are the numbers a real run would act on.'
          : (rebuiltSomething
              ? '\n\nLocal image cache flushed, so the rebuilt thumbnails come down fresh.'
              : '\n\nNothing needed rebuilding, so the local cache was left alone.');
        Alert.alert(title, `${lines.join('\n')}${tail}`);
      } else {
        Alert.alert('Error', res?.error || 'Failed to heal the library.');
      }
    } catch (error) {
      console.error('[Settings] Heal error:', error);
      Alert.alert('Error', error?.message || 'Network request failed.');
    } finally {
      setIsHealing(false);
      setHealProgress(null);
    }

  }, [api]);

  /**
   * The row's press. While a pass is running it offers to stop it (the server
   * exposes a cooperative stop; the phone could not reach it before, so a
   * 28k-row pass had to be waited out).
   */
  const triggerMediaHeal = useCallback(async () => {
    if (isHealing) {
      Alert.alert(
        'Stop the heal?',
        'The server finishes the row it is on and stops. Nothing it has already rebuilt is undone.',
        [
          { text: 'Keep going', style: 'cancel' },
          {
            text: 'Stop',
            style: 'destructive',
            onPress: async () => {
              try { await api.post('/media/heal/stop', {}, getAuthHeaders()); } catch (e) {
                Alert.alert('Error', e?.message || 'Could not reach the server to stop it.');
              }
            },
          },
        ],
      );
      return;
    }
    Alert.alert(
      'Heal Library',
      'Scans the server library and rebuilds missing thumbnails, blurhashes and previews. '
      + 'It runs in the background on the server and never deletes a photo — anything it '
      + "can't reach is reported. Audit only reports the same numbers and writes nothing.",
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Audit only', onPress: () => runHeal({ dryRun: true }) },
        { text: 'Run Heal', onPress: () => runHeal({ dryRun: false }) },
      ],
    );
  }, [api, isHealing, runHeal]);

  // Manual cache wipe — clears expo-image's disk+RAM cache, the throwaway temp
  // dirs, and any leftover share files. Photos re-download from the server on
  // next view, so it's safe (just briefly slower). The app also does this
  // automatically when backgrounded (see utils/cacheManager).
  // Measure the on-disk cache size. Best-effort: a failure just leaves the
  // size as 0 rather than blocking the screen.
  const measureCache = useCallback(async () => {
    setMeasuringCache(true);
    try {
      const bytes = await getCacheSizeBytes();
      setCacheBytes(bytes);
    } catch (e) {
      setCacheBytes(0);
    } finally {
      setMeasuringCache(false);
    }
  }, []);

  // Measure once when the General tab is showing (where the Storage card lives).
  useEffect(() => {
    if (activeTab === 'general' && cacheBytes === null && !measuringCache) {
      measureCache();
    }
  }, [activeTab, cacheBytes, measuringCache, measureCache]);

  // Saved-offline pictures. Confirmed, because unlike the cache these cannot
  // come back on their own — the phone may well be the only place they are
  // reachable from right now.
  const handleClearOffline = useCallback(() => {
    Alert.alert(
      'Remove offline pictures',
      `${offlineCount === 1 ? 'This picture' : `All ${offlineCount} pictures`} will be removed from this phone. They stay in your pond and can be saved again.`,
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Remove', style: 'destructive', onPress: () => { clearOffline(); } },
      ],
    );
  }, [offlineCount, clearOffline]);

  const handleClearCache = useCallback(async () => {
    if (isClearingCache) return;
    setIsClearingCache(true);
    try {
      await clearAllCaches();
      Alert.alert('Cache cleared', 'Cached photos and temporary files were removed. Your photos will reload from the server as you browse.');
    } catch (e) {
      Alert.alert('Error', 'Could not clear the cache. Please try again.');
    } finally {
      setIsClearingCache(false);
      // Re-measure so the displayed size reflects the now-empty cache.
      measureCache();
    }
  }, [isClearingCache, measureCache]);

  // Fire a test reminder at myself (push + SMS) and report what the server
  // actually managed to send, so a "no notifications" problem is diagnosable
  // right here: 0 devices → token/permission issue; muted → preference off;
  // SMS dev/skipped/failed → the texting half.
  const handleTestNotification = useCallback(async () => {
    if (sendingTest) return;
    setSendingTest(true);
    try {
      const res = await api.post('/notifications/test', {});
      const pushN = res?.push?.sent ?? 0;
      const sms = res?.sms || {};
      const pushLine = pushN > 0
        ? `Push: sent to ${pushN} device${pushN > 1 ? 's' : ''} ✓`
        : (res?.push?.muted
            ? 'Push: muted by your notification settings'
            : 'Push: no registered devices — open the app on this phone and allow notifications');
      const smsLine = sms.ok
        ? (sms.dev ? 'SMS: dev mode (logged, not actually sent)' : 'SMS: sent ✓')
        : sms.reason === 'no-phone-on-file'
          ? 'SMS: skipped — no phone on your account'
          : sms.skipped
            ? 'SMS: skipped'
            : `SMS: failed${sms.error ? ` — ${String(sms.error).slice(0, 90)}` : ''}`;
      notifyHaptic(pushN > 0 || sms.ok ? 'success' : 'warning');
      Alert.alert('Test notification', `${pushLine}\n${smsLine}`);
    } catch (e) {
      notifyHaptic('error');
      Alert.alert('Could not send', e?.message || 'Request failed. Check your connection and try again.');
    } finally {
      setSendingTest(false);
    }
  }, [api, sendingTest]);

  const handleResetVault = async () => {
    Alert.alert(
      '⚠️ Reset Password Vault',
      'This will permanently delete your master password and all stored passwords.\n\nAre you absolutely sure?',
      [
        { text: 'Cancel', style: 'cancel' },
        { 
          text: 'Reset', 
          style: 'destructive',
          onPress: async () => {
            try {
              // Clear server data first
              if (isConnected) {
                await fetch(`${getBaseUrl()}/passwords`, {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify([]),
                });
              }
              
              // Clear secure store
              await SecureStore.deleteItemAsync(MASTER_KEY_STORE);
              await SecureStore.deleteItemAsync(SALT_STORE);
              
              // Update state
              setHasVault(false);
              setShowChangePassword(false);
              setCurrentPassword('');
              setNewPassword('');
              setConfirmPassword('');
              
              Alert.alert('Reset Complete', 'Your password vault has been reset. Please restart the app or go to the Passwords tab to set up a new vault.');
            } catch (error) {
              console.error('Reset error:', error);
              Alert.alert('Error', 'Failed to reset vault: ' + error.message);
            }
          }
        },
      ]
    );
  };

  // Memoised on the theme, not rebuilt per render. It is ~150 style objects
  // handed down as a PROP to every SettingsSection on the screen, so a fresh
  // identity each render both allocated the lot and defeated any memoisation
  // a child might ever grow. It only ever changes when the theme does.
  const styles = useMemo(() => createStyles(theme), [theme]);

  return (
    // No top safe-area inset here: every host presents this screen below a
    // header strip that has already applied insets.top (TurtleScreen's
    // page-sheet Modal, ProfileScreen's push header). Applying it again here
    // double-padded the top and pushed the content way down the sheet.
    <View style={styles.container} onLayout={onChromeLayout}>
      {/* No header here. This screen is always pushed/presented by a host that
          already draws a "Settings" bar (ProfileScreen's chevron header,
          TurtleScreen's sheet header), so an in-page title rendered the word
          twice, stacked. The host owns the one title; this screen starts at
          its content.

          `onLayout` is how the selector's scrim learns how much window is
          above us, so the dim reaches the notch. See `chromeTop`. */}

      {/* Search — spans every tab, because the whole point is finding a control
          without already knowing which tab it lives under. While this has text
          the pager collapses to one page of matching settings (SEARCH_PAGE).

          It sits ABOVE the section control, which is where Mark's screenshot
          of 2026-12-03 has it ("bring back the reveal to be like this"). The
          release before that one put it underneath, as half of making the
          control part of the title bar; the control is a card again, so the
          field goes back on top of it. It is outside the pushed block below
          because it is above the tray — nothing up here has to move. */}
      <View style={styles.searchWrap}>
        <Icon name="magnify" size={18} color={theme.colors.textTertiary} style={styles.searchIcon} />
        <AppTextInput
          style={styles.searchInput}
          placeholder="Search settings"
          placeholderTextColor={theme.colors.textPlaceholder}
          value={search}
          onChangeText={setSearch}
          autoCapitalize="none"
          autoCorrect={false}
          returnKeyType="search"
          accessibilityLabel="Search settings"
        />
        {searching && (
          <TouchableOpacity
            onPressIn={() => tapHaptic()}
            onPress={() => setSearch('')}
            hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
            accessibilityRole="button"
            accessibilityLabel="Clear search"
          >
            <Icon name="close-circle" size={18} color={theme.colors.textTertiary} />
          </TouchableOpacity>
        )}
      </View>

      {/* ── WHICH PAGE ────────────────────────────────────────────────────
          It was a segmented control with one segment per tab, each holding an
          icon AND a label at screen-width ÷ N. Five was already tight; a
          sixth made "Calendar" and "Connection" run into each other. One row
          of chrome whatever the count now, and every label at full length in
          the list it opens.

          Its open/closed state lives inside the component on purpose — held
          here, every tap of the chevron re-rendered this entire screen before
          the animation could start. The PAGER is untouched: swiping between
          pages still works and still drives this control's label. */}
      <SettingsSectionSelector
        tabs={SETTINGS_TABS}
        activeIndex={activeIndex}
        onPick={onPickSection}
        anim={tabMenuAnim}
        menuHeight={tabMenuH}
        onMeasureMenu={onMeasureMenu}
        chromeTop={chromeTop}
        searching={searching}
      />

      {/* EVERYTHING THE REVEAL PUSHES DOWN. One `translateY` off the same
          value the list slides on, so the page opens to make room for the
          rows and closes back up behind them — and does it on the native
          driver, without a single layout pass. This used to be the side
          effect of animating the list's height, which is what made the
          reveal cost a full re-layout of the screen per frame.

          Exactly the list's height, with nothing added: the list is the lower
          half of the selector's card and sits flush under its header, so the
          page opening by that number keeps the gutter under the card exactly
          what it is when the card is shut. */}
      <Animated.View
        style={[styles.below, {
          transform: [{
            translateY: tabMenuAnim.interpolate({
              inputRange: [0, 1],
              outputRange: [0, tabMenuH],
            }),
          }],
        }]}
      >

        {/* Swipeable pager — one page per tab. The scroll offset feeds pageScrollX
            (native driver) which drives the pill above 1:1. Each page holds only
            its own tab's sections (the others render null via the tabKey gates),
            inside its own keyboard-aware vertical scroll. */}
        <BackSwipePager
          ref={pagerRef}
          // It lives inside a page that CLOSES on a rightward drag from the left
          // (Profile pushes Settings as an EdgeSwipePage), which is the same
          // finger movement as paging back a tab. The page gets it: slide-closing
          // Settings must not also leave you on a tab you never chose. In
          // TurtleScreen's pageSheet host nothing above closes on a drag and the
          // pager keeps every one of them — the zone comes from context, so
          // neither host passes a prop. STYLE-RULES §3.
          //
          // One page while searching — there is nothing to swipe between, and a
          // bounce on a single page reads as a broken gesture.
          scrollEnabled={!searching}
          showsHorizontalScrollIndicator={false}
          scrollEventThrottle={16}
          onScroll={Animated.event(
            [{ nativeEvent: { contentOffset: { x: pageScrollX } } }],
            { useNativeDriver: true },
          )}
          onMomentumScrollEnd={onPagerEnd}
          style={{ flex: 1 }}
        >
          {(searching ? [SEARCH_PAGE] : SETTINGS_TABS).map((tabItem) => {
            const tabKey = tabItem.key;
            return (
            <View key={tabKey} style={{ width: screenW }}>
            <KeyboardSafeScreen>
          <TouchableWithoutFeedback onPress={Keyboard.dismiss}>
            <View style={styles.inner}>
              {/* Profile Section — avatar + alias used across the app */}
              {(searching || tabKey === 'general') && (
              <SettingsSection title="Profile" icon="account-circle" query={searchQuery} styles={styles} theme={theme}>
                <SettingsItem terms={SETTING_TERMS.profile}>
                <View style={styles.profileRow}>
                  <TouchableOpacity onPressIn={() => tapHaptic()} onPress={handlePickAvatar} activeOpacity={0.8} disabled={uploadingAvatar}>
                    <View style={[styles.avatarCircle, { backgroundColor: theme.colors.surfaceElevated, borderColor: theme.colors.border }]}>
                      {avatarFullUrl ? (
                        <Image
                          source={{ uri: avatarFullUrl }}
                          style={styles.avatarImage}
                          contentFit="cover"
                          cachePolicy="memory-disk"
                          transition={150}
                        />
                      ) : (
                        <Icon name="account" size={40} color={theme.colors.textTertiary} />
                      )}
                      {uploadingAvatar && (
                        <View style={styles.avatarUploadOverlay}>
                          <ActivityIndicator size="small" color="#fff" />
                        </View>
                      )}
                      <View style={[styles.avatarBadge, { backgroundColor: theme.colors.surfaceHighlight, borderColor: theme.colors.surface }]}>
                        <Icon name="camera" size={14} color={theme.colors.textPrimary} />
                      </View>
                    </View>
                  </TouchableOpacity>

                  <View style={styles.profileNameCol}>
                    <Text style={styles.label}>Display Name</Text>
                    <View style={styles.inputContainer}>
                      <Icon name="account-outline" size={18} color={theme.colors.textTertiary} style={styles.inputIcon} />
                      <AppTextInput
                        style={styles.input}
                        placeholder="Your name or alias"
                        placeholderTextColor={theme.colors.textPlaceholder}
                        value={nameInput}
                        onChangeText={setNameInput}
                        maxLength={60}
                        autoCapitalize="words"
                        returnKeyType="done"
                        onSubmitEditing={handleSaveName}
                        blurOnSubmit={true}
                      />
                    </View>
                    <Text style={styles.hint}>This name is shown across the app.</Text>
                  </View>
                </View>

                {/* Your points — same shape friends see on your card. Renders only
                    when the server attaches stats (absent on an older build → hidden). */}
                {profile?.stats && (
                  <View style={styles.profileStatsRow}>
                    {[
                      { key: 'points', label: 'Points', icon: 'star-four-points-outline', value: profile.stats.points },
                      { key: 'tasks', label: 'Tasks', icon: 'checkbox-marked-circle-outline', value: profile.stats.tasksCompleted },
                      { key: 'pomodoros', label: 'Pomodoros', icon: 'timer-outline', value: profile.stats.pomodoros },
                    ].map((s) => (
                      <View key={s.key} style={styles.profileStatTile}>
                        <Icon name={s.icon} size={16} color={theme.colors.accentInk} />
                        <Text style={styles.profileStatValue}>
                          {typeof s.value === 'number' ? s.value.toLocaleString() : '—'}
                        </Text>
                        <Text style={styles.profileStatLabel}>{s.label}</Text>
                      </View>
                    ))}
                  </View>
                )}

                {nameInput.trim() !== (profile?.displayName || '') && (
                  <TouchableOpacity
                    style={[styles.primaryButton, savingName && styles.buttonDisabled, { marginBottom: 0 }]}
                    onPressIn={() => impactHaptic('medium')}
                    onPress={handleSaveName}
                    disabled={savingName}
                  >
                    <Icon name="content-save" size={16} color={theme.colors.textPrimary} style={styles.buttonIcon} />
                    <Text style={styles.primaryButtonText}>{savingName ? 'Saving...' : 'Save Name'}</Text>
                  </TouchableOpacity>
                )}
                </SettingsItem>
              </SettingsSection>
              )}

              {/* Appearance — its own page since 2026-12-04, no longer the
                  second card on General. Theme mode, the accent, the grain
                  and the navbar's style: everything that decides what the
                  app looks like, and nothing that does not. */}
              {(searching || tabKey === 'appearance') && (
              <SettingsSection title="Appearance" icon="palette" query={searchQuery} styles={styles} theme={theme}>
                <SettingsItem terms={SETTING_TERMS.darkMode}>
                <View style={styles.settingRow}>
                  <View style={styles.settingInfo}>
                    <Text style={styles.settingLabel}>Appearance</Text>
                    <Text style={styles.settingDescription}>
                      {themeMode === 'system'
                        ? `Following your phone — ${isDark ? 'dark' : 'light'} right now. It switches when your phone does, including at sunset if that is how your phone is set.`
                        : `Pinned to ${themeMode}. Choose Automatic to follow your phone instead.`}
                    </Text>
                  </View>
                </View>
                <View style={styles.modeRow}>
                  {THEME_MODES.map((mode) => {
                    const selected = themeMode === mode;
                    const label = mode === 'system' ? 'Automatic' : (mode === 'dark' ? 'Dark' : 'Light');
                    const icon = mode === 'system'
                      ? 'theme-light-dark'
                      : (mode === 'dark' ? 'weather-night' : 'white-balance-sunny');
                    return (
                      <TouchableOpacity
                        key={mode}
                        testID={`theme-mode-${mode}`}
                        accessibilityRole="radio"
                        accessibilityState={{ selected }}
                        accessibilityLabel={label}
                        onPress={() => { if (!selected) { tapHaptic(); setThemeMode(mode); } }}
                        style={[
                          styles.modeKey,
                          {
                            borderColor: selected ? theme.colors.accent : theme.colors.border,
                            backgroundColor: selected ? theme.colors.accent : 'transparent',
                          },
                        ]}
                      >
                        <Icon
                          name={icon}
                          size={16}
                          color={selected ? inkOn(theme.colors.accent) : theme.colors.textSecondary}
                        />
                        <Text
                          numberOfLines={1}
                          style={[
                            styles.modeKeyLabel,
                            { color: selected ? inkOn(theme.colors.accent) : theme.colors.textSecondary },
                          ]}
                        >
                          {label}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>
                </SettingsItem>

                {/* SURFACE GRAIN. The focus page's panels are the page's own
                    colour, lifted by light alone (utils/neumorph), and a
                    perfectly flat fill under soft shadows reads as plastic — so
                    they carry a fine speckle. How much is a taste call on a real
                    screen, and the gap between "a material" and "a broken image"
                    is not large, so it is a setting rather than a constant.

                    Four steps, not a slider: the same reasoning as the dock's
                    glow row. A subtle effect cannot be set to a particular
                    strength by dragging. */}
                <SettingsItem terms={SETTING_TERMS.grain}>
                <View style={styles.settingRow}>
                  <View style={styles.settingInfo}>
                    <Text style={styles.settingLabel}>Surface grain</Text>
                    <Text style={styles.settingDescription}>
                      {grain === 0
                        ? 'Off — the focus panels are a flat colour.'
                        : 'A fine speckle on the focus panels, so they read as a material rather than as plastic.'}
                    </Text>
                  </View>
                </View>
                <View style={styles.modeRow}>
                  {GRAIN_LEVELS.map((g) => {
                    const selected = Math.abs((Number.isFinite(grain) ? grain : 1) - g.value) < 0.01;
                    return (
                      <TouchableOpacity
                        key={g.key}
                        testID={`grain-${g.key}`}
                        accessibilityRole="radio"
                        accessibilityState={{ selected }}
                        accessibilityLabel={g.label}
                        onPress={() => { if (!selected) { tapHaptic(); setGrain(g.value); } }}
                        style={[
                          styles.modeKey,
                          {
                            borderColor: selected ? theme.colors.accent : theme.colors.border,
                            backgroundColor: selected ? theme.colors.accent : 'transparent',
                          },
                        ]}
                      >
                        <Text
                          numberOfLines={1}
                          style={[
                            styles.modeKeyLabel,
                            { color: selected ? inkOn(theme.colors.accent) : theme.colors.textSecondary },
                          ]}
                        >
                          {g.label}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>
                </SettingsItem>

                {/* Highlight colour — the accent the whole app draws with: the
                    sliding tab pill, links, active chips, affirmative actions.
                    Chosen here rather than per-surface so one pick carries
                    everywhere (see ThemeContext's accent handling). The label and
                    its swatch row are ONE item so a search that matches the label
                    still shows the control that goes with it. */}
                <SettingsItem terms={SETTING_TERMS.accent}>
                <View style={styles.settingRow}>
                  <View style={styles.settingInfo}>
                    <Text style={styles.settingLabel}>Highlight colour</Text>
                    <Text style={styles.settingDescription}>
                      Used across the app for the active tab, links and highlights
                    </Text>
                  </View>
                </View>
                <View style={styles.accentRow}>
                  {ACCENTS.map((option) => {
                    const selected = accent === option.key;
                    return (
                      <TouchableOpacity
                        key={option.key}
                        onPress={() => setAccent(option.key)}
                        accessibilityRole="button"
                        accessibilityState={{ selected }}
                        accessibilityLabel={`${option.label} highlight colour`}
                        hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                        style={[
                          styles.accentSwatch,
                          {
                            backgroundColor: option.color,
                            // The ring, not a tick, carries selection: a check
                            // mark on a saturated swatch is hard to read across
                            // nine different hues.
                            borderColor: selected ? theme.colors.textPrimary : 'transparent',
                          },
                        ]}
                      />
                    );
                  })}

                  {/* The user's own colour, last in the row. It wears the colour
                      they mixed once they have one, and a spectrum until then —
                      a swatch that is every colour is the one honest way to say
                      "any colour", and the pencil says it is a thing you make
                      rather than a tenth preset. A press always opens the sheet,
                      including when it is already selected: tapping your own
                      colour is how you go back and adjust it. */}
                  <TouchableOpacity
                    onPress={() => setColorPickerOpen(true)}
                    accessibilityRole="button"
                    accessibilityState={{ selected: accent === CUSTOM_ACCENT }}
                    accessibilityLabel={
                      customAccent
                        ? `Custom highlight colour ${customAccent}. Opens the colour picker`
                        : 'Pick a custom highlight colour'
                    }
                    hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                    style={[
                      styles.accentSwatch,
                      styles.accentCustom,
                      {
                        backgroundColor: customAccent || 'transparent',
                        borderColor: accent === CUSTOM_ACCENT ? theme.colors.textPrimary : 'transparent',
                      },
                    ]}
                  >
                    {!customAccent && (
                      <LinearGradient
                        colors={['#F97316', '#EC4899', '#8B5CF6', '#3B82F6', '#22C55E']}
                        start={{ x: 0, y: 0 }}
                        end={{ x: 1, y: 1 }}
                        style={StyleSheet.absoluteFill}
                      />
                    )}
                    <Icon
                      name="pencil"
                      size={14}
                      // Over the spectrum the glyph is always white; over their own
                      // colour it has to flip, or a pale pink swatch carries a
                      // white pencil nobody can see.
                      color={customAccent ? inkOn(customAccent) : '#FFFFFF'}
                    />
                  </TouchableOpacity>
                </View>
                </SettingsItem>

                <SettingsItem terms={SETTING_TERMS.dockStyle}>
                <View style={styles.settingRow}>
                  <View style={styles.settingInfo}>
                    <Text style={styles.settingLabel}>Navbar style</Text>
                    <Text style={styles.settingDescription}>
                      What the bottom bar is made of, how it marks the tab you are on, and the
                      colour of that tab's icon. Each option draws itself — the bar changes the
                      moment you pick one.
                    </Text>
                  </View>
                </View>
                <View style={styles.dockStyleBlock}>
                  <DockStylePicker />
                </View>
                </SettingsItem>
              </SettingsSection>
              )}

              {/* Photos — auto-upload (background uploads Phase 5). */}
              {(searching || tabKey === 'general') && (
              <SettingsSection title="Photos" icon="cloud-upload-outline" query={searchQuery} styles={styles} theme={theme}>
                <SettingsItem terms={SETTING_TERMS.autoUpload}>
                <View style={styles.settingRow}>
                  <View style={styles.settingInfo}>
                    <Text style={styles.settingLabel}>Auto-upload new photos</Text>
                    <Text style={styles.settingDescription}>
                      {autoUpload.enabled
                        ? `New camera photos and videos go to your library on their own — while the app is open and in its background windows.${autoUpload.lastScanAt ? ` Last scan ${new Date(autoUpload.lastScanAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}${autoUpload.lastCount ? `, ${autoUpload.lastCount} queued` : ''}.` : ''}`
                        : 'Photos taken from now on upload to your library by themselves. Older ones stay a Smart Sync choice.'}
                    </Text>
                  </View>
                  <Switch
                    value={!!autoUpload.enabled}
                    onValueChange={toggleAutoUpload}
                    trackColor={{ false: theme.colors.surfaceElevated, true: theme.colors.accent }}
                    thumbColor={autoUpload.enabled ? inkOn(theme.colors.accent) : theme.colors.textTertiary}
                    accessibilityLabel={autoUpload.enabled ? 'Auto-upload new photos, on' : 'Auto-upload new photos, off'}
                  />
                </View>
                </SettingsItem>

                {/* OFF by default (Mark, 2026-12-30). This used to be
                    unconditional, which on a library that is mostly phone
                    video meant a dialogue between the tap and the photograph
                    most of the time. It is worth having on a metered
                    connection and worth nothing at home, and only the person
                    holding the phone knows which they are on — so it is a
                    switch rather than a guess. */}
                <SettingsItem terms={SETTING_TERMS.warnLargeFiles}>
                <View style={styles.settingRow}>
                  <View style={styles.settingInfo}>
                    <Text style={styles.settingLabel}>Ask before opening large files</Text>
                    <Text style={styles.settingDescription}>
                      Check with you before opening anything over 100 MB. Worth turning on if you are often on mobile data.
                    </Text>
                  </View>
                  <Switch
                    value={warnLargeFiles}
                    onValueChange={setWarnLargeFiles}
                    trackColor={{ false: theme.colors.surfaceElevated, true: theme.colors.accent }}
                    thumbColor={warnLargeFiles ? inkOn(theme.colors.accent) : theme.colors.textTertiary}
                    testID="setting-warn-large-files"
                    accessibilityLabel={warnLargeFiles ? 'Ask before opening large files, on' : 'Ask before opening large files, off'}
                  />
                </View>
                </SettingsItem>
              </SettingsSection>
              )}

              {(searching || tabKey === 'music') && (
              <SettingsSection title="Music" icon="music-circle-outline" query={searchQuery} styles={styles} theme={theme}>
                <SettingsItem terms={SETTING_TERMS.musicMini}>
                <View style={styles.settingRow}>
                  <View style={styles.settingInfo}>
                    <Text style={styles.settingLabel}>When the player is closed</Text>
                    <Text style={styles.settingDescription}>{MUSIC_MINI_ROWS[musicMini].says}</Text>
                  </View>
                </View>
                <View style={[styles.modeRow, styles.modeRowOfFour]}>
                  {MUSIC_MINIS.map((mini) => {
                    const selected = musicMini === mini;
                    const ink = selected ? inkOn(theme.colors.accent) : theme.colors.textSecondary;
                    return (
                      <TouchableOpacity
                        key={mini}
                        testID={`music-mini-${mini}`}
                        accessibilityRole="radio"
                        accessibilityState={{ selected }}
                        accessibilityLabel={MUSIC_MINI_ROWS[mini].label}
                        onPress={() => { if (!selected) { tapHaptic(); setMusicMini(mini); } }}
                        style={[
                          styles.modeKey, styles.modeKeyOfFour,
                          {
                            borderColor: selected ? theme.colors.accent : theme.colors.border,
                            backgroundColor: selected ? theme.colors.accent : 'transparent',
                          },
                        ]}
                      >
                        <Icon name={MUSIC_MINI_ROWS[mini].icon} size={16} color={ink} />
                        <Text numberOfLines={1} style={[styles.modeKeyLabel, { color: ink }]}>
                          {MUSIC_MINI_ROWS[mini].label}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>
                </SettingsItem>

                <SettingsItem terms={SETTING_TERMS.soundwave}>
                <View style={styles.settingRow}>
                  <View style={styles.settingInfo}>
                    <Text style={styles.settingLabel}>Soundwave art</Text>
                    <Text style={styles.settingDescription}>
                      {soundwave
                        ? 'Spectrum bars over the cover while a track plays, the way an old MP3 player did. They follow the playing state, not the sound itself — nothing in the player hands out the audio to read.'
                        : 'Off — the now-playing panel shows the cover alone.'}
                    </Text>
                  </View>
                  <Switch
                    value={!!soundwave}
                    onValueChange={setSoundwave}
                    trackColor={{ false: theme.colors.surfaceElevated, true: theme.colors.accent }}
                    thumbColor={soundwave ? inkOn(theme.colors.accent) : theme.colors.textTertiary}
                    testID="setting-soundwave"
                    accessibilityLabel={soundwave ? 'Soundwave art, on' : 'Soundwave art, off'}
                  />
                </View>
                </SettingsItem>
              </SettingsSection>
              )}

              {/* Navigation — WHICH buttons the bottom navbar carries. What it
                  is made of is Appearance's "Navbar style"; this is the one
                  that changes the tabs themselves, so it stays on General. */}
              {(searching || tabKey === 'general') && (
              <SettingsSection title="Navigation" icon="dock-bottom" query={searchQuery} styles={styles} theme={theme}>
                <SettingsItem terms={SETTING_TERMS.hideVault}>
                <View style={styles.settingRow}>
                  <View style={styles.settingInfo}>
                    <Text style={styles.settingLabel}>Hide Vault button</Text>
                    <Text style={styles.settingDescription}>
                      Remove the Vault tab from the navbar. Open it with the /vault command in chat or terminal.
                    </Text>
                  </View>
                  <Switch
                    value={hideVaultButton}
                    onValueChange={setHideVaultButton}
                    trackColor={{ false: theme.colors.surfaceElevated, true: theme.colors.accent }}
                    thumbColor={hideVaultButton ? inkOn(theme.colors.accent) : theme.colors.textTertiary}
                  />
                </View>
                </SettingsItem>
              </SettingsSection>
              )}

              {/* Storage Section — manual cache control. The app auto-trims the
                  cache on background, but this gives an instant manual wipe. */}
              {(searching || tabKey === 'general') && (
              <SettingsSection title="Storage" icon="database-cog" query={searchQuery} styles={styles} theme={theme}>
                <SettingsItem terms={SETTING_TERMS.cache}>
                <Text style={[styles.hint, { marginTop: 0 }]}>
                  Cached photos make browsing instant but can build up over time. The app trims this
                  automatically when you leave it — clear it now to free space immediately.
                </Text>

                {/* Current cache footprint. Tappable to re-measure on demand. */}
                <TouchableOpacity
                  style={styles.cacheSizeRow}
                  onPress={measureCache}
                  disabled={measuringCache}
                  activeOpacity={0.7}
                >
                  <View style={styles.settingInfo}>
                    <Text style={styles.settingLabel}>Cache size</Text>
                    <Text style={styles.settingDescription}>Tap to refresh</Text>
                  </View>
                  {measuringCache || cacheBytes === null ? (
                    <ActivityIndicator size="small" color={theme.colors.textSecondary} />
                  ) : (
                    <Text style={styles.cacheSizeValue}>{formatBytes(cacheBytes)}</Text>
                  )}
                </TouchableOpacity>

                <TouchableOpacity
                  style={[styles.secondaryButton, { marginBottom: 0 }, isClearingCache && styles.buttonDisabled]}
                  onPressIn={() => notifyHaptic('warning')}
                  onPress={handleClearCache}
                  disabled={isClearingCache}
                  activeOpacity={0.7}
                >
                  {isClearingCache ? (
                    <ActivityIndicator size="small" color={theme.colors.textPrimary} style={styles.buttonIcon} />
                  ) : (
                    <Icon name="broom" size={16} color={theme.colors.textPrimary} style={styles.buttonIcon} />
                  )}
                  <Text style={styles.secondaryButtonText}>
                    {isClearingCache ? 'Clearing...' : 'Clear photo cache'}
                  </Text>
                </TouchableOpacity>
                </SettingsItem>

                {/* Saved-offline pictures are the deliberate opposite of the
                    cache above: nothing trims them, so this is the only place
                    their weight is visible and the only way to get it back. */}
                <SettingsItem terms={SETTING_TERMS.offline}>
                <Text style={styles.hint}>
                  Pictures you saved for offline stay on this phone until you remove them — the cache
                  sweep above never touches them. Save one from the photo viewer's cloud button.
                </Text>

                <View style={styles.cacheSizeRow}>
                  <View style={styles.settingInfo}>
                    <Text style={styles.settingLabel}>Saved for offline</Text>
                    <Text style={styles.settingDescription}>
                      {offlineCount === 1 ? '1 picture' : `${offlineCount} pictures`}
                    </Text>
                  </View>
                  <Text style={styles.cacheSizeValue}>{formatBytes(offlineBytes)}</Text>
                </View>

                <TouchableOpacity
                  style={[styles.secondaryButton, { marginBottom: 0 }, !offlineCount && styles.buttonDisabled]}
                  onPressIn={() => notifyHaptic('warning')}
                  onPress={handleClearOffline}
                  disabled={!offlineCount}
                  activeOpacity={0.7}
                >
                  <Icon name="cloud-off-outline" size={16} color={theme.colors.textPrimary} style={styles.buttonIcon} />
                  <Text style={styles.secondaryButtonText}>Remove offline pictures</Text>
                </TouchableOpacity>
                </SettingsItem>
              </SettingsSection>
              )}

              {/* Shared links — the pond acting as a drive for people with no
                  account here. The one thing an owner actually wants to change
                  about that is how much a stranger may push into it. */}
              {(searching || tabKey === 'general') && (
              <SettingsSection title="Shared links" icon="link-variant" query={searchQuery} styles={styles} theme={theme}>
                <SettingsItem terms={SETTING_TERMS.shareUploads}>
                  <ErrorBoundary label="Share uploads">
                    <ShareUploadLimitCard styles={styles} />
                  </ErrorBoundary>
                </SettingsItem>
              </SettingsSection>
              )}

              {/* Notifications Section — verify the reminder pipeline end-to-end. */}
              {(searching || tabKey === 'general') && (
              <SettingsSection title="Notifications" icon="bell-ring" query={searchQuery} styles={styles} theme={theme}>
                <SettingsItem terms={SETTING_TERMS.notifications}>
                <Text style={[styles.hint, { marginTop: 0 }]}>
                  Task and event reminders are pushed to this phone (and texted too if you turn on
                  SMS for the item). Send a test to confirm they reach you.
                </Text>

                <TouchableOpacity
                  style={[styles.secondaryButton, { marginBottom: 0 }, (sendingTest || !isConnected) && styles.buttonDisabled]}
                  onPressIn={() => impactHaptic('medium')}
                  onPress={handleTestNotification}
                  disabled={sendingTest || !isConnected}
                  activeOpacity={0.7}
                >
                  {sendingTest ? (
                    <ActivityIndicator size="small" color={theme.colors.textPrimary} style={styles.buttonIcon} />
                  ) : (
                    <Icon name="bell-ring-outline" size={16} color={theme.colors.textPrimary} style={styles.buttonIcon} />
                  )}
                  <Text style={styles.secondaryButtonText}>
                    {sendingTest ? 'Sending…' : 'Send test notification'}
                  </Text>
                </TouchableOpacity>
                </SettingsItem>

                {/* WHAT you are told about. The pond gated every push on these
                    keys long before anything could set them, so they were a
                    preference with no switch — on by default and impossible to
                    turn off. One row each, defaults ON (an unwritten key is a
                    notification you still get); utils/notificationPrefs holds
                    the list and the read-modify-write. */}
                <SettingsItem terms={SETTING_TERMS.notifications}>
                <Text style={[styles.hint, { marginTop: 14 }]}>
                  Turn off anything you would rather not be buzzed about. Reminders you set on a
                  single task still text you if you asked them to.
                </Text>
                {NOTIFICATION_PREFS.map((pref) => (
                  <View key={pref.key} style={styles.settingRow}>
                    <View style={styles.settingInfo}>
                      <Text style={styles.settingLabel}>{pref.label}</Text>
                      <Text style={styles.settingDescription}>{pref.description}</Text>
                    </View>
                    <Switch
                      value={notifPrefs[pref.key] !== false}
                      onValueChange={(next) => toggleNotifPref(pref.key, next)}
                      trackColor={{ false: theme.colors.surfaceElevated, true: theme.colors.accent }}
                      thumbColor={notifPrefs[pref.key] !== false ? inkOn(theme.colors.accent) : theme.colors.textTertiary}
                      testID={`notif-pref-${pref.key}`}
                      accessibilityLabel={`${pref.label}, ${notifPrefs[pref.key] !== false ? 'on' : 'off'}`}
                    />
                  </View>
                ))}
                </SettingsItem>
              </SettingsSection>
              )}

              {/* Debug — developer instruments. DEV BUILDS ONLY: in a release
                  build none of these tools exist, so a toggle here would be a
                  switch wired to nothing. Lives at the tail of General — real
                  settings first, instruments last. */}
              {__DEV__ && (searching || tabKey === 'general') && (
              <SettingsSection title="Debug" icon="bug-outline" query={searchQuery} styles={styles} theme={theme}>
                <SettingsItem terms={SETTING_TERMS.gestureProbe}>
                <View style={styles.settingRow}>
                  <View style={styles.settingInfo}>
                    <Text style={styles.settingLabel}>Gesture probe</Text>
                    <Text style={styles.settingDescription}>
                      Corner pill that flags slow gestures and JS stalls. Off stops the probe entirely; findings already saved are kept.
                    </Text>
                  </View>
                  <Switch
                    value={gestureProbeOn}
                    onValueChange={(v) => { setGestureProbeOn(v); setGestureProbeEnabled(v); }}
                    trackColor={{ false: theme.colors.surfaceElevated, true: theme.colors.accent }}
                    thumbColor={gestureProbeOn ? inkOn(theme.colors.accent) : theme.colors.textTertiary}
                  />
                </View>
                </SettingsItem>
              </SettingsSection>
              )}

              {/* Calendar — time format */}
              {(searching || tabKey === 'calendar') && (
              <SettingsSection title="Calendar" icon="calendar-clock" query={searchQuery} styles={styles} theme={theme}>
                <SettingsItem terms={SETTING_TERMS.timeFormat}>
                <View style={styles.settingRow}>
                  <View style={styles.settingInfo}>
                    <Text style={styles.settingLabel}>24-hour time</Text>
                    <Text style={styles.settingDescription}>Show times as 14:30 instead of 2:30 PM</Text>
                  </View>
                  <Switch
                    value={timeFormat === '24h'}
                    onValueChange={(v) => setTimeFormat(v ? '24h' : '12h')}
                    trackColor={{ false: theme.colors.surfaceElevated, true: theme.colors.accent }}
                    thumbColor={timeFormat === '24h' ? inkOn(theme.colors.accent) : theme.colors.textTertiary}
                  />
                </View>
                </SettingsItem>
                <SettingsItem terms={SETTING_TERMS.dayCellTasks}>
                {/* Day-cell appearance — list task titles (iOS Calendar style) vs the
                    compact project dots in each day of the month grid. */}
                <View style={styles.settingRow}>
                  <View style={styles.settingInfo}>
                    <Text style={styles.settingLabel}>List tasks in day cells</Text>
                    <Text style={styles.settingDescription}>Show a tiny list of task titles in each day instead of dots</Text>
                  </View>
                  <Switch
                    value={showCalendarDayTasks}
                    onValueChange={(v) => setShowCalendarDayTasks(v)}
                    trackColor={{ false: theme.colors.surfaceElevated, true: theme.colors.accent }}
                    thumbColor={showCalendarDayTasks ? inkOn(theme.colors.accent) : theme.colors.textTertiary}
                  />
                </View>
                </SettingsItem>
                <SettingsItem terms={SETTING_TERMS.freeScroll}>
                {/* Calendar scroll style — free-form continuous scrolling (iOS
                    Calendar style) vs. the default paged one-month-per-swipe. */}
                <View style={styles.settingRow}>
                  <View style={styles.settingInfo}>
                    <Text style={styles.settingLabel}>Free-scroll calendar</Text>
                    <Text style={styles.settingDescription}>Scroll months continuously like iOS Calendar instead of snapping one month per swipe</Text>
                  </View>
                  <Switch
                    value={calendarFreeScroll}
                    onValueChange={(v) => setCalendarFreeScroll(v)}
                    trackColor={{ false: theme.colors.surfaceElevated, true: theme.colors.accent }}
                    thumbColor={calendarFreeScroll ? inkOn(theme.colors.accent) : theme.colors.textTertiary}
                  />
                </View>
                </SettingsItem>
                <SettingsItem terms={SETTING_TERMS.defaultParticipants}>
                {/* Default participants — pond members auto-added to tasks you create */}
                <View style={styles.settingRow}>
                  <View style={styles.settingInfo}>
                    <Text style={styles.settingLabel}>Default participants</Text>
                    <Text style={styles.settingDescription}>People always added to tasks you create</Text>
                  </View>
                </View>
                <View style={{ paddingHorizontal: 16, paddingBottom: 14, marginTop: -6 }}>
                  <PeoplePicker
                    selected={defaultParticipants}
                    onChange={handleChangeDefaults}
                    // No guests here: this is a standing default for every new
                    // task, and a phone number that gets texted about all of them
                    // is not a setting anybody means to make.
                    allowGuests={false}
                  />
                </View>
                </SettingsItem>
                {/* Linking other calendars is being PHASED OUT (Mark,
                    2026-12-09). No new links; the ones that exist stay
                    removable until they are gone. CalendarPartners owns its own
                    heading and renders nothing at all once there is nothing
                    left, so this row leaves Settings on its own — which is why
                    there is no label here and no `terms` to search for a
                    feature nobody can start using. */}
                {/* The phone's own calendars, brought onto the planner. It
                    owns its heading and draws nothing on a build of the app
                    that cannot read calendars, so the row is simply absent
                    there. */}
                <SettingsItem terms={SETTING_TERMS.deviceCalendars}>
                  <DeviceCalendars />
                </SettingsItem>
                <SettingsItem>
                  <CalendarPartners />
                </SettingsItem>
              </SettingsSection>
              )}

              {/* Server Connection Section */}
              {(searching || tabKey === 'connection') && (
              <SettingsSection title="Server Connection" icon="server-network" query={searchQuery} styles={styles} theme={theme}>
                <SettingsItem terms={SETTING_TERMS.serverConnection}>
                <View style={styles.statusContainer}>
                  <View style={[styles.statusDot, isConnected ? styles.connected : styles.disconnected]} />
                  <Text style={styles.statusText}>
                    {loading ? 'Checking...' : (isConnected ? 'Connected' : 'Disconnected')}
                  </Text>
                  {/* Which pond ANSWERED — from /api/health's env field, never
                      from what this phone has saved, so a phone pointed at the
                      wrong pond wears the actual pond's colour. Prod shows
                      nothing: absence of the pill IS the prod signal. */}
                  {pondEnv === 'dev' && (
                    <View style={styles.pondDevPill}>
                      <Text style={styles.pondDevPillText}>DEV POND</Text>
                    </View>
                  )}
                </View>

                <Text style={styles.label}>Computer IP Address</Text>
                <View style={styles.inputContainer}>
                  <Icon name="ip-network" size={18} color={theme.colors.textTertiary} style={styles.inputIcon} />
                  <AppTextInput
                    style={styles.input}
                    placeholder="192.168.1.100"
                    placeholderTextColor={theme.colors.textPlaceholder}
                    value={ipInput}
                    onChangeText={setIpInput}
                    keyboardType="decimal-pad"
                    autoCapitalize="none"
                    returnKeyType="done"
                    onSubmitEditing={Keyboard.dismiss}
                    blurOnSubmit={true}
                  />
                </View>
                
                <Text style={styles.hint}>
                  Your phone and computer must be on the same WiFi network
                </Text>

                <TouchableOpacity style={styles.primaryButton} onPressIn={() => impactHaptic('medium')} onPress={handleSave}>
                  <Icon name="content-save" size={16} color={theme.colors.textPrimary} style={styles.buttonIcon} />
                  <Text style={styles.primaryButtonText}>Save & Connect</Text>
                </TouchableOpacity>

                {serverIP && (
                  <TouchableOpacity
                    style={styles.secondaryButton}
                    onPressIn={() => tapHaptic()}
                    onPress={handleTest}
                  >
                    <Icon name="connection" size={16} color={theme.colors.textPrimary} style={styles.buttonIcon} />
                    <Text style={styles.secondaryButtonText}>Test Connection</Text>
                  </TouchableOpacity>
                )}

                </SettingsItem>

                {/* The machine's SSH door. Its OWN row, ABOVE the updates card: it
                    first shipped as the last thing inside that card, under the owner's
                    whole release log, with no words of its own to search by — and the
                    owner, told where it was, still could not find it (2026-12-04).
                    The panel draws nothing for anyone but the owner of a pond that
                    manages its door, so for everyone else this row is simply absent. */}
                <SettingsItem terms={SETTING_TERMS.sshDoor}>
                  <ErrorBoundary label="SSH door" compact><SshGatePanel /></ErrorBoundary>
                </SettingsItem>

                {/* Which code this phone is running, and the one button that moves it

                    forward. Sits directly under the connection because "what version am I

                    on" and "which pond am I talking to" are the same question asked twice. */}

                <SettingsItem terms={SETTING_TERMS.appUpdates}>

                  <ErrorBoundary label="App updates" compact><UpdatesPanel /></ErrorBoundary>

                </SettingsItem>


                {/* Everything about the database this connection reaches —
                    collapsed, and nothing is fetched until it's opened. */}
                <SettingsItem terms={SETTING_TERMS.serverStats}>
                  {/* Each panel is guarded on its own. All three render numbers
                      and shapes straight off a server response, and Settings is
                      where someone goes to FIX a bad connection — a screen that
                      blanks because a stats payload was malformed takes away the
                      only control that could repair it. */}
                  <ErrorBoundary label="Database stats" compact><ServerStatsPanel /></ErrorBoundary>
                </SettingsItem>

                {/* Why a text did or didn't go out. Sits beside the database and
                    telemetry panels for the same reason they sit together: all
                    three are owner-only answers about how this pond is doing,
                    and none of them fetch anything until opened. */}
                <SettingsItem terms={SETTING_TERMS.smsDebug}>
                  <ErrorBoundary label="SMS debugger" compact><SmsDebugPanel /></ErrorBoundary>
                </SettingsItem>

                {/* …and what using it has actually FELT like, from the app's own
                    passive telemetry. Sits next to the database panel because both
                    answer "how is this pond doing", and both are owner-only
                    disclosures that fetch nothing until opened. */}
                <SettingsItem terms={SETTING_TERMS.perfFindings}>
                  <ErrorBoundary label="Performance findings" compact><PerfFindingsPanel /></ErrorBoundary>
                </SettingsItem>

                <SettingsItem terms={SETTING_TERMS.healMedia}>
                {isConnected && (
                  <TouchableOpacity
                    style={{
                      flexDirection: 'row', 
                      alignItems: 'center', 
                      justifyContent: 'space-between',
                      paddingVertical: 16,
                      paddingHorizontal: 20,
                      backgroundColor: theme.colors.surfaceElevated,
                      borderRadius: 12,
                      marginTop: 12,
                    }}
                    onPressIn={() => tapHaptic()}
                    // Pressable WHILE healing on purpose: that press offers to
                    // stop the pass. A 28k-row library used to have to be waited
                    // out from the phone even though the server takes a stop.
                    onPress={triggerMediaHeal}
                    activeOpacity={0.7}
                    accessibilityRole="button"
                    accessibilityLabel={isHealing ? 'Stop the media heal' : 'Heal the library'}
                  >
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 16 }}>
                      <View style={{ width: 36, height: 36, borderRadius: 10, backgroundColor: 'rgba(239, 68, 68, 0.1)', justifyContent: 'center', alignItems: 'center' }}>
                        <Icon name="medical-bag" size={20} color={theme.colors.accentError} />
                      </View>
                      <View>
                        <Text style={{ color: theme.colors.textPrimary, fontSize: 16, fontWeight: '600' }}>
                          Heal Library
                        </Text>
                        <Text style={{ color: theme.colors.textSecondary, fontSize: 13, marginTop: 2 }}>
                          {isHealing
                            ? (healProgress?.total
                                ? `${healProgress.processed.toLocaleString()} / ${healProgress.total.toLocaleString()} — tap to stop`
                                : 'Starting… tap to stop')
                            : 'Rebuild thumbnails & previews · audit first'}
                        </Text>
                      </View>
                    </View>
                    {isHealing ? (
                      <ActivityIndicator size="small" color={theme.colors.accentError} />
                    ) : (
                      <Icon name="chevron-right" size={24} color={theme.colors.textTertiary} />
                    )}
                  </TouchableOpacity>
                )}
                </SettingsItem>
              </SettingsSection>

              )}

              {/* AI Sidecar — live status, library progress & inference stats.
                  Its own card rather than a SettingsSection, so it carries its own
                  search terms instead of delegating to child items. */}
              {(searching
                ? matchesQuery(searchQuery, SETTING_TERMS.sidecar)
                : tabKey === 'connection') && <SidecarStatusCard active={active} />}

              {/* Transcription — send an audio to the pond's WhisperX worker and
                  keep the recordings it produced. Its own card for the same
                  reason the sidecar is one: it carries its own search terms, and
                  it removes itself entirely on a pond that has no such route. */}
              {(searching
                ? matchesQuery(searchQuery, SETTING_TERMS.transcription)
                : tabKey === 'connection') && (
                <ErrorBoundary label="Transcription" compact>
                  <TranscriptionPanel
                    active={active}
                    // Seeds the "main speaker" label, so a transcript says the
                    // owner's name instead of "Primary" without anyone typing it.
                    defaultSpeakerName={profile?.displayName || ''}
                  />
                </ErrorBoundary>
              )}

              {/* Password Vault Section */}
              {(searching || tabKey === 'security') && hasVault && (
                <SettingsSection title="Password Vault" icon="shield-key" query={searchQuery} styles={styles} theme={theme}>
                  <SettingsItem terms={SETTING_TERMS.passwordVault}>
                  <View style={styles.vaultStatus}>
                    <Icon name="check-circle" size={14} color={theme.colors.accentSuccess} />
                    <Text style={styles.vaultStatusText}>Vault is set up and secure</Text>
                  </View>

                  <TouchableOpacity 
                    style={styles.secondaryButton} 
                    onPress={() => Alert.alert('Change Master Password', 'Open the Passwords tab and tap the key icon (top-right). It’s secured with Face ID / Touch ID, with your password as a fallback.')}
                  >
                    <Icon name="lock-reset" size={16} color={theme.colors.textPrimary} style={styles.buttonIcon} />
                    <Text style={styles.secondaryButtonText}>
                      Change Master Password
                    </Text>
                  </TouchableOpacity>

                  {false && (
                    <View style={styles.changePasswordForm}>
                      <AppTextInput
                        style={styles.passwordInput}
                        placeholder="Current Master Password"
                        placeholderTextColor={theme.colors.textPlaceholder}
                        value={currentPassword}
                        onChangeText={setCurrentPassword}
                        secureTextEntry
                        returnKeyType="next"
                        blurOnSubmit={false}
                      />
                      <AppTextInput
                        style={styles.passwordInput}
                        placeholder="New Master Password (min 8 chars)"
                        placeholderTextColor={theme.colors.textPlaceholder}
                        value={newPassword}
                        onChangeText={setNewPassword}
                        secureTextEntry
                        returnKeyType="next"
                        blurOnSubmit={false}
                      />
                      <AppTextInput
                        style={styles.passwordInput}
                        placeholder="Confirm New Password"
                        placeholderTextColor={theme.colors.textPlaceholder}
                        value={confirmPassword}
                        onChangeText={setConfirmPassword}
                        secureTextEntry
                        returnKeyType="done"
                        onSubmitEditing={handleChangePassword}
                        blurOnSubmit={true}
                      />
                      <TouchableOpacity 
                        style={[styles.primaryButton, isChanging && styles.buttonDisabled]}
                        onPressIn={() => impactHaptic('medium')}
                        onPress={handleChangePassword}
                        disabled={isChanging}
                      >
                        <Text style={styles.primaryButtonText}>
                          {isChanging ? 'Changing...' : 'Update Password'}
                        </Text>
                      </TouchableOpacity>
                    </View>
                  )}

                  <TouchableOpacity
                    style={styles.dangerButton}
                    onPressIn={() => notifyHaptic('warning')}
                    onPress={handleResetVault}
                  >
                    <Icon name="delete-forever" size={16} color={theme.colors.accentError} style={styles.buttonIcon} />
                    <Text style={styles.dangerButtonText}>Reset Password Vault</Text>
                  </TouchableOpacity>
                  </SettingsItem>
                </SettingsSection>
              )}

              {(searching || tabKey === 'security') && !hasVault && (
                <SettingsSection title="Password Vault" icon="shield-off" query={searchQuery} styles={styles} theme={theme}>
                  <SettingsItem terms={SETTING_TERMS.noVault}>
                  <View style={styles.vaultStatus}>
                    <Icon name="alert-circle" size={14} color={theme.colors.accentError} />
                    <Text style={[styles.vaultStatusText, { color: theme.colors.accentError }]}>No vault set up</Text>
                  </View>
                  <Text style={styles.hint}>
                    Go to the Passwords tab to set up your encrypted password vault.
                  </Text>
                  </SettingsItem>
                </SettingsSection>
              )}

              {/* Pond members — owner-only invite desk. Renders its own card (and
                  hides itself entirely for non-owners), so like the sidecar card
                  it carries its own search terms rather than delegating to items. */}
              {(searching
                ? matchesQuery(searchQuery, SETTING_TERMS.pondInvites)
                : tabKey === 'general') && <PondInvitesSection active={active} />}

              {/* Account Section */}
              {(searching || tabKey === 'general') && (
              <SettingsSection title="Account" icon="account-circle" query={searchQuery} styles={styles} theme={theme}>
                <SettingsItem terms={SETTING_TERMS.account}>
                <TouchableOpacity
                  style={styles.dangerButton}
                  onPressIn={() => notifyHaptic('warning')}
                  onPress={() => {
                    Alert.alert(
                      'Sign Out',
                      'Are you sure you want to sign out?',
                      [
                        { text: 'Cancel', style: 'cancel' },
                        { 
                          text: 'Sign Out', 
                          style: 'destructive',
                          onPress: async () => {
                            await logout();
                          }
                        },
                      ]
                    );
                  }}
                >
                  <Icon name="logout" size={16} color={theme.colors.accentError} style={styles.buttonIcon} />
                  <Text style={styles.dangerButtonText}>Sign Out</Text>
                </TouchableOpacity>
                </SettingsItem>
              </SettingsSection>

              )}

              {/* Info Section */}
              {(searching
                ? matchesQuery(searchQuery, SETTING_TERMS.securityInfo)
                : tabKey === 'security') && (
              <View style={styles.infoBox}>
                <Icon name="information" size={18} color={theme.colors.textPrimary} style={styles.infoIcon} />
                <View style={styles.infoContent}>
                  <Text style={styles.infoTitle}>Security Info</Text>
                  <Text style={styles.infoText}>
                    Passwords are encrypted on your device before syncing. The server never sees your plaintext passwords.
                  </Text>
                </View>
              </View>

              )}

              {searching && !anyMatch && (
                <View style={styles.noResults}>
                  <Icon name="magnify-close" size={30} color={theme.colors.textTertiary} />
                  <Text style={styles.noResultsTitle}>Nothing matches “{searchQuery}”</Text>
                  <Text style={styles.noResultsHint}>
                    Try a shorter word, or describe what the setting does.
                  </Text>
                </View>
              )}

              <View style={styles.bottomPadding} />
            </View>
          </TouchableWithoutFeedback>
        </KeyboardSafeScreen>
            </View>
            );
          })}
        </BackSwipePager>

      </Animated.View>

      {/* Mounted LAST, at the screen root: a sheet raised from inside the pager
          would be clipped by it. It opens on the LIVE accent — whatever colour
          the app is wearing right now — so "custom" starts from what is on
          screen rather than from a colour nobody chose. */}
      <AccentColorPicker
        visible={colorPickerOpen}
        initialColor={customAccent || accentColor}
        onSelect={setCustomAccent}
        onClose={() => setColorPickerOpen(false)}
      />
    </View>
  );
}

const createStyles = (theme) => StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: theme.colors.background,
  },
  // Everything the reveal pushes down: the search field and the pager. It is
  // one transformed layer rather than two so the whole page moves as a piece,
  // and `flex: 1` so the pager still fills the screen — a transform does not
  // change what anything is laid out at, which is the entire point of it.
  below: { flex: 1 },
  searchWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginHorizontal: 12,
    // The first thing under the host's title bar, so it owns the gutter above
    // it as well as the one between it and the section control below.
    marginTop: 12,
    marginBottom: 10,
    paddingHorizontal: 14,
    backgroundColor: theme.colors.inputBackground,
    // Fully rounded: height/2. A search field reads as a pill, and at this
    // height a 10 looked like an accidental radius rather than a shape.
    borderRadius: 20,
    // Explicit height + paddingVertical:0 on the field below: padding alone
    // makes the glyphs ride high in an icon row.
    height: 40,
  },
  searchIcon: {
    // No margin — the row's gap already spaces it off the field.
  },
  searchInput: {
    ...INPUT_FIELD,
    flex: 1,
    height: 40,
    fontSize: 15,
    color: theme.colors.inputText,
  },
  noResults: {
    alignItems: 'center',
    paddingVertical: 48,
    paddingHorizontal: 32,
    gap: 8,
  },
  noResultsTitle: {
    color: theme.colors.textPrimary,
    fontSize: 15,
    fontWeight: '600',
    textAlign: 'center',
  },
  noResultsHint: {
    color: theme.colors.textTertiary,
    fontSize: 13,
    textAlign: 'center',
  },
  inner: {
    padding: 16,
  },
  section: {
    backgroundColor: theme.colors.surface,
    borderRadius: 12,
    padding: 16,
    marginBottom: 16,
    borderWidth: 0.5,
    borderColor: theme.colors.border,
    ...depth(theme, 'card'),
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 16,
  },
  iconContainer: {
    width: 36,
    height: 36,
    borderRadius: 8,
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: 12,
  },
  sectionTitle: {
    fontSize: 17,
    fontWeight: '700',
    color: theme.colors.textPrimary,
  },
  // Highlight-colour swatches. The ring is the selection cue; a tick would be
  // unreadable across eight saturated hues.
  accentRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 12,
    paddingHorizontal: 4,
    paddingBottom: 8,
  },
  // Light / Dark / Automatic, as three keys rather than a switch: a switch
  // has two positions and this has three, and "which one am I on" has to be
  // answerable at a glance rather than by reading a sentence.
  modeRow: {
    flexDirection: 'row',
    gap: 8,
    paddingHorizontal: 4,
    paddingBottom: 8,
  },
  modeKey: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 10,
    borderRadius: 12,
    borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth,
  },
  modeKeyLabel: { fontSize: 13, fontWeight: '600' },
  // Four do not fit side by side with their words whole: two and two.
  modeRowOfFour: { flexWrap: 'wrap' },
  modeKeyOfFour: { flexGrow: 1, flexShrink: 0, flexBasis: '46%' },
  // The navbar-style previews. Same 4pt side breathing room as the accent
  // swatches above them, so the two controls in this screen that are made of
  // tiles line up with each other.
  dockStyleBlock: {
    marginTop: 12,
    paddingHorizontal: 4,
    paddingBottom: 8,
  },
  accentSwatch: {
    width: 30,
    height: 30,
    borderRadius: 15,
    borderWidth: 2.5,
  },
  // The custom swatch carries a glyph, and a spectrum under it while no colour
  // has been mixed yet — so it centres its contents and clips them to the disc.
  accentCustom: {
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  settingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 8,
  },
  // STYLE-RULES §2: the text column shrinks and wraps; it never pushes the
  // switch / value on its right off the row.
  settingInfo: {
    flex: 1,
    flexShrink: 1,
    minWidth: 0,
    paddingRight: 12,
  },
  settingLabel: {
    fontSize: 16,
    fontWeight: '600',
    color: theme.colors.textPrimary,
    marginBottom: 2,
    flexShrink: 1,
  },
  settingDescription: {
    fontSize: 13,
    color: theme.colors.textTertiary,
    flexShrink: 1,
  },
  cacheSizeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 10,
    marginBottom: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: theme.colors.border,
  },
  cacheSizeValue: {
    fontSize: 16,
    fontWeight: '700',
    color: theme.colors.textPrimary,
    fontVariant: ['tabular-nums'],
    marginLeft: 12,
    flexShrink: 0,
  },
  statusContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 16,
  },
  statusDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    marginRight: 8,
  },
  connected: {
    backgroundColor: theme.colors.accentSuccess,
  },
  disconnected: {
    backgroundColor: theme.colors.accentError,
  },
  pondDevPill: {
    marginLeft: 8,
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 6,
    backgroundColor: '#b45309',
  },
  pondDevPillText: {
    color: '#fff7ed',
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 1.2,
  },
  statusText: {
    fontSize: 15,
    color: theme.colors.textSecondary,
    flexShrink: 1,
  },
  label: {
    fontSize: 13,
    fontWeight: '600',
    marginBottom: 6,
    color: theme.colors.textTertiary,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  inputContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: theme.colors.inputBackground,
    borderRadius: 10,
    borderWidth: 0,
    height: 44,
  },
  inputIcon: {
    marginLeft: 12,
    marginRight: 8,
  },
  input: {
    ...INPUT_FIELD,
    flex: 1,
    height: 44,
    paddingRight: 12,
    fontSize: 15,
    color: theme.colors.inputText,
  },
  hint: {
    fontSize: 13,
    color: theme.colors.textTertiary,
    marginTop: 6,
    marginBottom: 16,
  },
  primaryButton: {
    flexShrink: 1,
    maxWidth: '100%',
    flexDirection: 'row',
    backgroundColor: theme.colors.surfaceElevated,
    height: 44,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 10,
    borderWidth: 1,
    borderColor: theme.colors.border,
    ...depth(theme, 'control'),
  },
  primaryButtonText: {
    color: theme.colors.textPrimary,
    fontSize: 15,
    fontWeight: '700',
    flexShrink: 1,
  },
  secondaryButton: {
    flexShrink: 1,
    maxWidth: '100%',
    flexDirection: 'row',
    backgroundColor: theme.colors.surfaceHighlight,
    height: 44,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 0.5,
    borderColor: theme.colors.border,
    marginBottom: 10,
  },
  secondaryButtonText: {
    color: theme.colors.textPrimary,
    fontSize: 15,
    fontWeight: '600',
    flexShrink: 1,
  },
  dangerButton: {
    flexDirection: 'row',
    backgroundColor: 'rgba(244, 67, 54, 0.1)',
    height: 44,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 0.5,
    borderColor: theme.colors.accentError,
  },
  dangerButtonText: {
    color: theme.colors.accentError,
    fontSize: 15,
    fontWeight: '600',
  },
  buttonIcon: {
    marginRight: 8,
  },
  buttonDisabled: {
    opacity: 0.6,
  },
  vaultStatus: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 16,
    backgroundColor: 'rgba(76, 175, 80, 0.1)',
    padding: 10,
    borderRadius: 8,
  },
  vaultStatusText: {
    marginLeft: 8,
    color: theme.colors.accentSuccess,
    fontWeight: '500',
    fontSize: 14,
  },
  changePasswordForm: {
    backgroundColor: theme.colors.surface,
    padding: 12,
    borderRadius: 10,
    marginVertical: 12,
    borderWidth: 1,
    borderColor: theme.colors.border,
    ...depth(theme, 'card'),
  },
  passwordInput: {
    ...INPUT_FIELD,
    backgroundColor: theme.colors.inputBackground,
    height: 44,
    paddingHorizontal: 14,
    borderRadius: 10,
    fontSize: 15,
    color: theme.colors.inputText,
    marginBottom: 10,
    borderWidth: 0,
  },
  infoBox: {
    flexDirection: 'row',
    backgroundColor: theme.colors.surfaceElevated,
    padding: 14,
    borderRadius: 10,
    marginTop: 8,
    borderWidth: 1,
    borderColor: theme.colors.border,
    ...depth(theme, 'card'),
  },
  infoIcon: {
    marginRight: 12,
    marginTop: 2,
  },
  infoContent: {
    flex: 1,
  },
  infoTitle: {
    fontWeight: '700',
    marginBottom: 4,
    color: theme.colors.textPrimary,
    fontSize: 14,
  },
  infoText: {
    color: theme.colors.textSecondary,
    lineHeight: 18,
    fontSize: 13,
  },
  bottomPadding: {
    height: 100,
  },
  profileRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    marginBottom: 12,
  },
  avatarCircle: {
    width: 84,
    height: 84,
    borderRadius: 42,
    borderWidth: 1,
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: 16,
    marginTop: 18,
  },
  avatarImage: {
    width: 84,
    height: 84,
    borderRadius: 42,
  },
  avatarUploadOverlay: {
    ...StyleSheet.absoluteFillObject,
    borderRadius: 42,
    backgroundColor: 'rgba(0,0,0,0.45)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  avatarBadge: {
    position: 'absolute',
    right: -2,
    bottom: -2,
    width: 28,
    height: 28,
    borderRadius: 14,
    borderWidth: 2,
    justifyContent: 'center',
    alignItems: 'center',
  },
  profileNameCol: {
    flex: 1,
  },
  // Your-points tile (mirrors the FriendCard stats row).
  profileStatsRow: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 4,
    marginBottom: 12,
  },
  profileStatTile: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 10,
    borderRadius: 12,
    backgroundColor: theme.colors.surfaceElevated,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: theme.colors.border,
    gap: 2,
    ...depth(theme, 'card'),
  },
  profileStatValue: {
    fontSize: 16,
    fontWeight: '700',
    color: theme.colors.textPrimary,
    fontVariant: ['tabular-nums'],
  },
  profileStatLabel: {
    fontSize: 11,
    fontWeight: '600',
    color: theme.colors.textTertiary,
  },
});
