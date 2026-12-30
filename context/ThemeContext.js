import React, { createContext, useContext, useState, useEffect, useMemo } from 'react';
import { useColorScheme } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { neutralInk, normalizeHex } from '../utils/accentColor';
import {
  DOCK_STYLES, DEFAULT_DOCK_STYLE, DEFAULT_DOCK_COLOR, DOCK_INKS, DEFAULT_DOCK_INK, DEFAULT_DOCK_INK_COLOR, DEFAULT_DOCK_GLOW,
} from '../components/dockSkins';
import { isDockTheme, legacyInkFor } from '../components/dockThemes';
import {
  addLook, captureLook, newLookId, readLooks, removeLook, renameLook,
} from '../components/savedLooks';

const THEME_STORAGE_KEY = '@connected_pass_theme';

/**
 * LIGHT, DARK, OR WHATEVER THE PHONE IS DOING.
 *
 * 'system' is the auto mode, and it is auto by DELEGATION — which is the
 * whole trick. iOS and Android already own this problem: they read the
 * ambient light sensor, they know the user's location and therefore the real
 * sunset where they are and on this date, and they expose the answer as one
 * value that updates live. Anything this app computed itself would be a worse
 * version of that:
 *
 *   • a light sensor needs a native module, which changes the OTA runtime
 *     fingerprint and so cannot ship over the air at all;
 *   • a clock-and-calendar schedule needs LATITUDE to know when dusk is in
 *     November, and asking for location permission to decide a colour is a
 *     bad trade — without it, "19:00" is dusk in one hemisphere and midday in
 *     the other.
 *
 * So: follow the system. It is the platform convention, it is what every
 * other app on the phone does, and it is the one implementation that is
 * already right on the first evening in a new timezone.
 *
 * Stored in the SAME key the old boolean used, which still reads correctly —
 * 'dark' and 'light' were always the two values written there.
 */
export const THEME_MODES = ['system', 'light', 'dark'];
export const DEFAULT_THEME_MODE = 'dark';
const TIME_FORMAT_STORAGE_KEY = '@connected_pass_time_format';
const HIDE_VAULT_BUTTON_KEY = '@connected_pass_hide_vault_button';
const WARN_LARGE_FILES_KEY = '@connected_pass_warn_large_files';
const CALENDAR_DAY_TASKS_KEY = '@connected_pass_calendar_day_tasks';
const CALENDAR_FREE_SCROLL_KEY = '@connected_pass_calendar_free_scroll';
const ACCENT_KEY = '@connected_pass_accent';
const CUSTOM_ACCENT_KEY = '@connected_pass_accent_custom';
const DOCK_INDICATOR_KEY = '@connected_pass_dock_indicator';
const DOCK_STYLE_KEY = '@connected_pass_dock_style';
const DOCK_COLOR_KEY = '@connected_pass_dock_color';
const DOCK_INK_KEY = '@connected_pass_dock_ink';
const DOCK_INK_COLOR_KEY = '@connected_pass_dock_ink_color';
const DOCK_GLOW_KEY = '@connected_pass_dock_glow';
const DOCK_LOOK_INK_MOVED_KEY = '@connected_pass_dock_look_ink_auto';
const DOCK_GLOW_COLOR_KEY = '@connected_pass_dock_glow_color';
const DOCK_THEME_KEY = '@connected_pass_dock_theme';
// The looks this person has built and named. One JSON array rather than a key
// each: they are read and written as a whole list, and a dozen keys that have
// to stay in step is how a half-saved look happens.
const SAVED_LOOKS_KEY = '@connected_pass_saved_looks';
// How much surface grain the neumorphic pages carry (Settings → Appearance).
const GRAIN_KEY = '@connected_pass_grain';
// Spectrum bars over the now-playing artwork (Settings → Appearance). Per
// DEVICE like the rest of this file: it is how the music looks on THIS
// screen, not something the pond needs to know.
const SOUNDWAVE_KEY = '@connected_pass_soundwave';
/**
 * Whether the player may leave the Music tab as a floating ball.
 *
 * Mark, 2026-11-27: "in settings … have an option to not have the bubble and
 * simply the controls for music is just in music but by default have the
 * bubble active."
 *
 * ON by default, which is why a stored value is read as "anything but the
 * string 'false'": a phone that has never been asked gets the ball, and only
 * an explicit no turns it off. Per DEVICE like the rest of this file — it is
 * where you want the controls on THIS screen, not something the pond needs
 * to know.
 */
const MUSIC_BUBBLE_KEY = '@connected_pass_music_bubble';

/**
 * How the dock marks the tab you are on: the filled accent CHIP behind the
 * glyph, or a thin accent LINE under it. Stored as a word rather than a boolean
 * because this is a choice between two treatments, and a third ("none", a dot)
 * is the obvious next request.
 */
export const DOCK_INDICATORS = ['chip', 'underline'];
// The underline (with its glow) since 2026-11-14; anyone who chose the chip
// keeps it — this is only what a fresh install wears.
export const DEFAULT_DOCK_INDICATOR = 'underline';

/**
 * The app-wide highlight colour, chosen in Settings.
 *
 * It lands on `theme.colors.accent` — the token new surfaces should reach for —
 * and ALSO overrides `accentInfo`, which is what the existing screens already
 * use for links, active chips and affirmative actions. That override is what
 * makes the choice permeate without editing every screen.
 *
 * `primary` is deliberately NOT overridden: in this theme it is the
 * foreground/contrast colour (white on dark, black on light) and dozens of
 * components pair it with `onPrimary` for filled controls. Repointing it at an
 * accent would put orange text on orange fills.
 */
export const ACCENTS = [
  { key: 'orange', label: 'Orange', color: '#F97316' },
  { key: 'blue', label: 'Blue', color: '#3B82F6' },
  { key: 'green', label: 'Green', color: '#22C55E' },
  { key: 'violet', label: 'Violet', color: '#8B5CF6' },
  { key: 'pink', label: 'Pink', color: '#EC4899' },
  { key: 'lightPink', label: 'Light pink', color: '#F9A8D4' },
  { key: 'amber', label: 'Amber', color: '#F59E0B' },
  { key: 'teal', label: 'Teal', color: '#14B8A6' },
  { key: 'red', label: 'Red', color: '#EF4444' },
];
export const DEFAULT_ACCENT = 'orange';

/**
 * The tenth swatch: whatever the user mixed for themselves.
 *
 * Kept OUT of ACCENTS rather than pushed onto it as a tenth entry, because that
 * list is a constant — every screen that maps over it would then have to know
 * that one of its colours is state, and the swatch row's "pick this" would
 * become "pick this, unless it's the last one, in which case open a sheet".
 */
export const CUSTOM_ACCENT = 'custom';

const accentColorFor = (key, customColor) => {
  if (key === CUSTOM_ACCENT) return customColor || ACCENTS[0].color;
  return (ACCENTS.find((a) => a.key === key) || ACCENTS[0]).color;
};

/**
 * '#F97316' + alpha → 'rgba(249, 115, 22, a)'.
 *
 * Written out rather than appending a hex alpha suffix to the token: the
 * palette below is a MIX of hex and rgba() strings, and '#RRGGBB' + 'AA' only
 * works for the former — the rgba ones would silently produce an invalid colour
 * (and invalid colours in RN render as nothing, which is hard to spot).
 */
const withAlpha = (hex, alpha) => {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || ''));
  if (!m) return hex;
  const int = parseInt(m[1], 16);
  return `rgba(${(int >> 16) & 255}, ${(int >> 8) & 255}, ${int & 255}, ${alpha})`;
};

// Golden Ratio - 1.618
const PHI = 1.618;

// Base spacing unit
const BASE_UNIT = 8;

// Generate spacing scale using golden ratio
const generateSpacing = () => {
  const spacing = { base: BASE_UNIT };
  let current = BASE_UNIT;
  
  // Generate increasing sizes: xs, sm, md, lg, xl, xxl, xxxl
  ['xs', 'sm', 'md', 'lg', 'xl', 'xxl', 'xxxl'].forEach((size) => {
    spacing[size] = Math.round(current);
    current = current * PHI;
  });
  
  return spacing;
};

const SPACING = generateSpacing();

// Typography scale using golden ratio
const generateTypography = () => {
  const baseSize = 16;
  return {
    caption: Math.round(baseSize / (PHI * PHI)),      // ~6
    small: Math.round(baseSize / PHI),                 // ~10
    body: baseSize,                                    // 16
    subtitle: Math.round(baseSize * PHI),              // ~26
    title: Math.round(baseSize * PHI * PHI),           // ~42
    headline: Math.round(baseSize * PHI * PHI * PHI),  // ~68
  };
};

const TYPOGRAPHY = generateTypography();

// Pure Black Theme - White text on black background
//
// Exported because a few surfaces are their OWN dark room whatever the app
// theme is (the calendar's Task Schedule sheet: a frosted grey pane the
// calendar reads through). They build a palette from this one rather than
// hand-rolling a second set of dark tokens that would drift from it.
export const DARK_THEME = {
  mode: 'dark',
  colors: {
    // Backgrounds — a pure-black page carrying WARM, PALER surfaces.
    //
    // They were near-black (#0A0A0A / #111111) and separated from the page by
    // a hairline, which is a wireframe: the eye finds the outline first and
    // the surface second. The weight moved to the fill — each rung is lighter
    // than it was and carries a few points of warmth (red highest, blue
    // lowest), because neutral charcoal on a pure-black OLED page reads as an
    // absence of colour rather than as a lit surface. The same move the task
    // cards made; see screens/TasksScreen/utils/cardPalette for the full note.
    //
    // The PAGE stays pure black. It is the thing everything else is measured
    // against, and warming it would just make the whole app beige.
    background: '#000000',            // Pure black
    surface: '#141110',               // A warm step off the page
    surfaceElevated: '#1C1817',       // Elevated cards
    surfaceHighlight: '#262120',      // Highlight/selection
    // Lighter than the page, which on a climbing ramp the elevated surface
    // already is. The token exists for LIGHT mode, whose ramp descends.
    surfaceRaised: '#1C1817',
    
    // Primary - White for contrast on black
    primary: '#FFFFFF',               // White
    primaryLight: '#FFFFFF',
    primaryDark: '#CCCCCC',
    primaryMuted: 'rgba(255, 255, 255, 0.1)',
    
    // Text - Light grey on black for readability
    textPrimary: '#E0E0E0',           // Light grey (not pure white)
    textSecondary: 'rgba(255, 255, 255, 0.6)',
    textTertiary: 'rgba(255, 255, 255, 0.45)',
    textMuted: 'rgba(255, 255, 255, 0.3)',
    textPlaceholder: 'rgba(255, 255, 255, 0.55)',
    
    // Accents
    accentSuccess: '#4ADE80',
    accentWarning: '#FBBF24',
    accentError: '#F87171',
    accentInfo: '#60A5FA',
    
    // Borders — FADED, now that the surfaces carry the separation themselves.
    // A hairline is for holding a corner where two panels meet, not for
    // drawing the panel. `borderStrong` is kept for the few places that are
    // genuinely a rule (a divider between rows), and dropped with it.
    border: 'rgba(255, 255, 255, 0.035)',
    borderStrong: 'rgba(255, 255, 255, 0.09)',
    
    // Overlays
    overlay: 'rgba(0, 0, 0, 0.9)',
    overlayLight: 'rgba(0, 0, 0, 0.7)',
    
    // Input specific - Dark grey background, light grey text
    inputBackground: '#171413',
    inputText: '#E0E0E0',
  },
  spacing: SPACING,
  typography: TYPOGRAPHY,
  borderRadius: {
    sm: 4,
    md: 8,
    lg: 12,
    xl: 16,
    pill: 100,
  },
  shadows: {
    sm: {
      shadowColor: '#000',
      shadowOffset: { width: 0, height: 1 },
      shadowOpacity: 0.5,
      shadowRadius: 2,
      elevation: 2,
    },
    md: {
      shadowColor: '#000',
      shadowOffset: { width: 0, height: 2 },
      shadowOpacity: 0.6,
      shadowRadius: 4,
      elevation: 4,
    },
    lg: {
      shadowColor: '#000',
      shadowOffset: { width: 0, height: 4 },
      shadowOpacity: 0.7,
      shadowRadius: 8,
      elevation: 8,
    },
  },
};

/**
 * Light theme — black text on an OFF-WHITE page.
 *
 * Not #FFFFFF. A pure-white page is a lightbox: it is the brightest thing the
 * screen can make, so every surface on it can only ever be darker, and the eye
 * has nowhere to rest. A warm off-white is paper — it sits below the whites it
 * carries, which is what lets a card read as a card rather than as a rectangle
 * of hairline.
 *
 * WARM, and by a little: the hue is a couple of points of red and green over
 * blue, which is not a colour anyone can name but is the difference between
 * "paper" and "grey". Push it further and the page reads as a tint someone
 * chose rather than as the absence of one.
 *
 * HOW MUCH WARM IS A BLUE DEFICIT, and it is the only number that matters
 * here: the gap between blue and the red/green above it IS the yellow. At six
 * points it read as cream; at four it reads as paper.
 *
 * ONE RULE FOR THE WHOLE RAMP — green two below red, blue five below it — so
 * every rung carries the SAME deficit as the tone descends. Tuned rung by rung
 * it drifted (3, 4, 5, 7 from the page down), which is a ramp changing hue as
 * it gets deeper, and the eye reads that as two different papers rather than
 * as one with shadows on it. A test pins the spread, because that drift is
 * invisible in any single screenshot.
 *
 * THE RAMP KEEPS ITS DIRECTION. Surfaces still step DOWN from the page, the
 * same relationship the whole light theme is built on (docs/STYLE-RULES.md §1,
 * and every `depth()` shadow tuned against it) — re-based warm, and with the
 * same distance between the rungs. Inverting it, so the page is the darkest
 * thing and cards are white, is a different design system; it would land on
 * every surface in the app at once and none of the shadows would be right for
 * it any more.
 */
const LIGHT_THEME = {
  mode: 'light',
  colors: {
    background: '#F5F3F0',
    surface: '#EEECE9',
    surfaceElevated: '#E7E5E2',
    surfaceHighlight: '#DCDAD7',

    // The one rung ABOVE the page. The light ramp only ever descends — a
    // surface is a step DOWN from what carries it — which means there was no
    // way to raise a panel OFF the page in light mode, only `depth()`'s
    // shadow hinting that it was. Mark, 2026-12-30, of the photo vault's
    // boards: "make them lighter than the backdrop".
    //
    // Still paper, not a lightbox: one step up on the ramp's own tread,
    // carrying the same blue deficit as every other rung, and short of
    // #FFFFFF. In dark mode the ramp already climbs, so there it is simply
    // the elevated surface by another name.
    surfaceRaised: '#FCFAF7',

    primary: '#000000',
    primaryLight: '#333333',
    primaryDark: '#000000',
    primaryMuted: 'rgba(0, 0, 0, 0.1)',
    
    textPrimary: '#000000',
    textSecondary: 'rgba(0, 0, 0, 0.7)',
    textTertiary: 'rgba(0, 0, 0, 0.5)',
    textMuted: 'rgba(0, 0, 0, 0.3)',
    textPlaceholder: 'rgba(0, 0, 0, 0.4)',
    
    accentSuccess: '#22C55E',
    accentWarning: '#F59E0B',
    accentError: '#EF4444',
    accentInfo: '#3B82F6',
    
    border: 'rgba(0, 0, 0, 0.1)',
    borderStrong: 'rgba(0, 0, 0, 0.2)',
    
    overlay: 'rgba(0, 0, 0, 0.5)',
    overlayLight: 'rgba(0, 0, 0, 0.3)',
    
    inputBackground: '#EEECE9',
    inputText: '#000000',
  },
  spacing: SPACING,
  typography: TYPOGRAPHY,
  borderRadius: {
    sm: 4,
    md: 8,
    lg: 12,
    xl: 16,
    pill: 100,
  },
  shadows: {
    sm: {
      shadowColor: '#000',
      shadowOffset: { width: 0, height: 1 },
      shadowOpacity: 0.1,
      shadowRadius: 2,
      elevation: 2,
    },
    md: {
      shadowColor: '#000',
      shadowOffset: { width: 0, height: 2 },
      shadowOpacity: 0.15,
      shadowRadius: 4,
      elevation: 4,
    },
    lg: {
      shadowColor: '#000',
      shadowOffset: { width: 0, height: 4 },
      shadowOpacity: 0.2,
      shadowRadius: 8,
      elevation: 8,
    },
  },
};

/**
 * The light palette on its own, so its relationships can be tested without
 * rendering a tree: the warmth, and that each rung steps down from the last.
 */
export const LIGHT_THEME_COLORS = LIGHT_THEME.colors;

const ThemeContext = createContext({
  theme: DARK_THEME,
  isDark: true,
  toggleTheme: () => {},
  // 'system' (follow the phone), or 'light' / 'dark' pinned by hand. `isDark`
  // is the ANSWER; this is the question. See THEME_MODES.
  themeMode: DEFAULT_THEME_MODE,
  setThemeMode: () => {},
  timeFormat: '12h', // '12h' (AM/PM, default) | '24h'
  setTimeFormat: () => {},
  // When true, the Vault tab is hidden from the bottom navbar; the vault is
  // then reachable only via the /vault command in chat / terminal.
  hideVaultButton: false,
  setHideVaultButton: () => {},
  // When true, opening a vault item over 100 MB asks first. OFF by default
  // (Mark, 2026-12-30) — see `warnLargeFiles` below for why it stopped being
  // the default rather than being deleted.
  warnLargeFiles: false,
  setWarnLargeFiles: () => {},
  // When true, each calendar day cell lists its tasks in small text (iOS
  // Calendar style) instead of the compact project dots. Defaults to dots
  // (false) so the grid stays uncluttered until the user opts in.
  showCalendarDayTasks: false,
  setShowCalendarDayTasks: () => {},
  // Calendar scroll style. false (default) = paged: the month list snaps one
  // whole month per swipe. true = free-form continuous scroll (iOS Calendar
  // style) where months flow past without snapping to a boundary.
  calendarFreeScroll: false,
  setCalendarFreeScroll: () => {},
  // 'chip' (the filled accent square behind the active glyph) | 'underline'
  // (a thin accent line under it). See DOCK_INDICATORS.
  dockIndicator: DEFAULT_DOCK_INDICATOR,
  setDockIndicator: () => {},
  // What the capsule is MADE of: 'smoked' (the near-black frosted default) or
  // 'paper' (white, flat, a hairline edge). Every colour each one implies
  // lives in components/dockSkins.
  dockStyle: DEFAULT_DOCK_STYLE,
  setDockStyle: () => {},
  // The colour behind the 'custom' skin, '#RRGGBB'. Remembered even while
  // another skin is selected, so the custom tile still previews what it was.
  dockColor: DEFAULT_DOCK_COLOR,
  setDockColor: () => {},
  // The ink on the ACTIVE tab's glyph: 'auto' reads the accent, 'light' and
  // 'dark' are the manual override. See DOCK_INKS.
  dockInk: DEFAULT_DOCK_INK,
  setDockInk: () => {},
  // The colour 'custom' ink draws in. Kept even while another mode is on,
  // so switching back to Custom brings back the colour you chose.
  dockInkColor: DEFAULT_DOCK_INK_COLOR,
  setDockInkColor: () => {},
  // How strong the indicator's glow is: 0 is off, 1 as designed. See DOCK_GLOWS.
  dockGlow: DEFAULT_DOCK_GLOW,
  setDockGlow: () => {},
  // What colour that glow is. null = follow the highlight colour (the chip's
  // bloom stays white: accent on accent is no light at all); a hex = that
  // colour, for both.
  dockGlowColor: null,
  setDockGlowColor: () => {},
  // A named theme's key ('godzilla'), or '' for none. Stored because a
  // theme's skin overrides are not recoverable from the settings above —
  // see components/dockThemes.
  dockTheme: '',
  /**
   * SURFACE GRAIN, 0..1 — the speckle on the focus page's panels.
   *
   * A MULTIPLIER on the designed opacity, not an opacity itself — so the
   * relative weights inside a surface are kept and the setting moves all of
   * them together. 1 is as designed; the top step goes a little past it,
   * which is why the range is 0..2 rather than 0..1.
   */
  grain: 1,
  soundwave: false,
  setSoundwave: () => {},
  musicBubble: true,
  setMusicBubble: () => {},
  setGrain: () => {},
  // The person's own named looks, newest first — see components/savedLooks.
  savedLooks: [],
  saveLook: () => {},
  deleteLook: () => {},
  renameSavedLook: () => {},
  setDockTheme: () => {},
  // The highlight colour: one of ACCENTS' keys, or CUSTOM_ACCENT for a colour
  // the user mixed themselves (`customAccent`, a '#RRGGBB').
  accent: DEFAULT_ACCENT,
  setAccent: () => {},
  accentColor: ACCENTS[0].color,
  customAccent: null,
  setCustomAccent: () => {},
});

export const ThemeProvider = ({ children }) => {
  const [themeMode, setThemeModeState] = useState(DEFAULT_THEME_MODE);
  // Live: the OS pushes a new value the moment it flips, so 'system' follows
  // sunset without this app owning a timer or a subscription.
  const systemScheme = useColorScheme();
  // The one derivation. Every consumer still reads `isDark` and knows nothing
  // about modes — which is why adding the auto mode touched no screen.
  // A system that reports nothing (older Android, a simulator mid-launch)
  // falls back to the app's own default rather than to light.
  const isDark = themeMode === 'system'
    ? (systemScheme ? systemScheme === 'dark' : DEFAULT_THEME_MODE === 'dark')
    : themeMode === 'dark';
  const [timeFormat, setTimeFormatState] = useState('12h');
  // Defaults to HIDDEN now: the vault's entry point is the Profile tab's card,
  // and the /vault chat command still works as the secondary route. Keeping the
  // setting (rather than deleting the Tab.Screen) means the dock's tab-count
  // geometry is already wired for it, and anyone who wants the tab back can
  // still switch it on. Not persisted, so the new default applies to everyone.
  const [hideVaultButton, setHideVaultButtonState] = useState(true);
  /**
   * ASK BEFORE OPENING A BIG ONE — off unless you turn it on.
   *
   * Mark, 2026-12-30: "remove the warning for loading large video on data and
   * only keep that as an optional option to turn on in settings but by
   * default dont have it".
   *
   * It was unconditional: any vault item over 100 MB put an Alert between the
   * tap and the photo. On a pond that is mostly phone video that is most of
   * the library, and the dialogue could not tell you anything you did not
   * already know — it never looked at the network, only at the file size, so
   * it said the same thing on home Wi-Fi as on a train.
   *
   * KEPT rather than deleted because the thing it guards is real on a metered
   * connection; it is the DEFAULT that was wrong. A preference nobody has set
   * reads false, which is exactly the new default, so no migration is needed.
   */
  const [warnLargeFiles, setWarnLargeFilesState] = useState(false);
  const [showCalendarDayTasks, setShowCalendarDayTasksState] = useState(false);
  const [calendarFreeScroll, setCalendarFreeScrollState] = useState(false);
  const [dockIndicator, setDockIndicatorState] = useState(DEFAULT_DOCK_INDICATOR);
  const [dockStyle, setDockStyleState] = useState(DEFAULT_DOCK_STYLE);
  const [dockColor, setDockColorState] = useState(DEFAULT_DOCK_COLOR);
  const [dockInk, setDockInkState] = useState(DEFAULT_DOCK_INK);
  const [dockInkColor, setDockInkColorState] = useState(DEFAULT_DOCK_INK_COLOR);
  const [dockGlow, setDockGlowState] = useState(DEFAULT_DOCK_GLOW);
  const [dockGlowColor, setDockGlowColorState] = useState(null);
  const [dockTheme, setDockThemeState] = useState('');
  const [savedLooks, setSavedLooksState] = useState([]);
  const [grain, setGrainState] = useState(1);
  const [soundwave, setSoundwaveState] = useState(false);
  const [musicBubble, setMusicBubbleState] = useState(true);
  const [accent, setAccentState] = useState(DEFAULT_ACCENT);
  // The user's own colour, '#RRGGBB', or null if they have never mixed one.
  // Remembered even while a preset is selected, so the custom swatch still
  // shows what it was the last time they opened it.
  const [customAccent, setCustomAccentState] = useState(null);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    loadTheme();
  }, []);

  const loadTheme = async () => {
    try {
      const savedWave = await AsyncStorage.getItem(SOUNDWAVE_KEY);
      if (savedWave === 'true' || savedWave === 'false') setSoundwaveState(savedWave === 'true');
      // Default ON: only an explicit 'false' turns the ball off, so a phone
      // that has never seen this setting still gets one.
      const savedBubble = await AsyncStorage.getItem(MUSIC_BUBBLE_KEY);
      if (savedBubble !== null) setMusicBubbleState(savedBubble !== 'false');
      const savedTheme = await AsyncStorage.getItem(THEME_STORAGE_KEY);
      if (THEME_MODES.includes(savedTheme)) {
        setThemeModeState(savedTheme);
      }
      const savedFmt = await AsyncStorage.getItem(TIME_FORMAT_STORAGE_KEY);
      if (savedFmt === '24h' || savedFmt === '12h') {
        setTimeFormatState(savedFmt);
      }
      const savedHideVault = await AsyncStorage.getItem(HIDE_VAULT_BUTTON_KEY);
      if (savedHideVault !== null) {
        setHideVaultButtonState(savedHideVault === 'true');
      }
      const savedWarnLarge = await AsyncStorage.getItem(WARN_LARGE_FILES_KEY);
      if (savedWarnLarge !== null) {
        setWarnLargeFilesState(savedWarnLarge === 'true');
      }
      const savedDayTasks = await AsyncStorage.getItem(CALENDAR_DAY_TASKS_KEY);
      if (savedDayTasks !== null) {
        setShowCalendarDayTasksState(savedDayTasks === 'true');
      }
      // The custom colour is read FIRST: 'custom' is only a legal accent if
      // there is actually a colour behind it, and a stored key with no colour
      // (a half-written pair, an older install) has to fall back to a preset
      // rather than to whatever accentColorFor guesses.
      const savedCustom = normalizeHex(await AsyncStorage.getItem(CUSTOM_ACCENT_KEY));
      if (savedCustom) {
        setCustomAccentState(savedCustom);
      }
      const savedAccent = await AsyncStorage.getItem(ACCENT_KEY);
      const accentIsReal = savedAccent === CUSTOM_ACCENT
        ? !!savedCustom
        : ACCENTS.some((a) => a.key === savedAccent);
      if (savedAccent && accentIsReal) {
        setAccentState(savedAccent);
      }
      const savedFreeScroll = await AsyncStorage.getItem(CALENDAR_FREE_SCROLL_KEY);
      if (savedFreeScroll !== null) {
        setCalendarFreeScrollState(savedFreeScroll === 'true');
      }
      // Checked against the list rather than trusted: a word from storage that
      // is no longer a treatment we draw would leave the dock with no
      // indicator at all.
      const savedDock = await AsyncStorage.getItem(DOCK_INDICATOR_KEY);
      if (DOCK_INDICATORS.includes(savedDock)) {
        setDockIndicatorState(savedDock);
      }
      // Same guard, same reason: a skin that no longer exists must fall back
      // to one that does rather than leave the dock unpainted.
      const savedSkin = await AsyncStorage.getItem(DOCK_STYLE_KEY);
      if (DOCK_STYLES.includes(savedSkin)) {
        setDockStyleState(savedSkin);
      }
      // Validated as a colour, not trusted as a string: the dock paints this
      // directly, and 'undefined' as a fill is an invisible nav bar.
      const savedDockColor = normalizeHex(await AsyncStorage.getItem(DOCK_COLOR_KEY));
      if (savedDockColor) {
        setDockColorState(savedDockColor);
      }
      let savedInk = await AsyncStorage.getItem(DOCK_INK_KEY);
      // ONCE: a theme or palette applied before they wrote 'auto' left its
      // fixed ink behind (Godzilla: black — on its own near-black bar, with
      // the underline). Recognise that by the look's backdrop + the ink it
      // used to write, and move it to auto. Flagged, so an ink picked BY HAND
      // on the same backdrop afterwards is never undone at the next launch.
      if (!(await AsyncStorage.getItem(DOCK_LOOK_INK_MOVED_KEY))) {
        if (savedSkin === 'custom' && savedInk && savedInk === legacyInkFor(savedDockColor)) {
          savedInk = 'auto';
          await AsyncStorage.setItem(DOCK_INK_KEY, 'auto');
        }
        await AsyncStorage.setItem(DOCK_LOOK_INK_MOVED_KEY, '1');
      }
      if (DOCK_INKS.includes(savedInk)) {
        setDockInkState(savedInk);
      }
      const savedGlow = parseFloat(await AsyncStorage.getItem(DOCK_GLOW_KEY));
      if (Number.isFinite(savedGlow) && savedGlow >= 0 && savedGlow <= 2) {
        setDockGlowState(savedGlow);
      }
      const savedGlowColor = await AsyncStorage.getItem(DOCK_GLOW_COLOR_KEY);
      if (/^#[0-9a-fA-F]{6}$/.test(savedGlowColor || '')) {
        setDockGlowColorState(savedGlowColor);
      }
      const savedInkColor = await AsyncStorage.getItem(DOCK_INK_COLOR_KEY);
      if (/^#[0-9a-fA-F]{6}$/.test(savedInkColor || '')) {
        setDockInkColorState(savedInkColor);
      }
      // Checked against what we still ship: a theme dropped in a later build
      // must fall back to the ordinary settings rather than leave the dock
      // asking for a skin nobody can paint.
      const savedDockTheme = await AsyncStorage.getItem(DOCK_THEME_KEY);
      if (isDockTheme(savedDockTheme)) {
        setDockThemeState(savedDockTheme);
      }

      // Never throws and never refuses the whole list for one bad entry —
      // see readLooks. Losing a saved look is a disappointment; failing to
      // finish this function is an app that opens on a white screen.
      setSavedLooksState(readLooks(await AsyncStorage.getItem(SAVED_LOOKS_KEY)));

      // Stored as a number. A value this build does not understand falls back
      // to the designed strength rather than to nothing — a surface with its
      // texture silently off looks like a bug, not like a preference.
      const savedGrain = parseFloat(await AsyncStorage.getItem(GRAIN_KEY));
      if (Number.isFinite(savedGrain)) setGrainState(Math.max(0, Math.min(2, savedGrain)));
    } catch (error) {
      console.error('Error loading theme:', error);
    } finally {
      setIsLoading(false);
    }
  };

  const setTimeFormat = async (fmt) => {
    const next = fmt === '24h' ? '24h' : '12h';
    setTimeFormatState(next);
    try {
      await AsyncStorage.setItem(TIME_FORMAT_STORAGE_KEY, next);
    } catch (error) {
      console.error('Error saving time format:', error);
    }
  };

  const setHideVaultButton = async (hide) => {
    const next = !!hide;
    setHideVaultButtonState(next);
    try {
      await AsyncStorage.setItem(HIDE_VAULT_BUTTON_KEY, next ? 'true' : 'false');
    } catch (error) {
      console.error('Error saving hide-vault-button setting:', error);
    }
  };

  const setWarnLargeFiles = async (warn) => {
    const next = !!warn;
    setWarnLargeFilesState(next);
    try {
      await AsyncStorage.setItem(WARN_LARGE_FILES_KEY, next ? 'true' : 'false');
    } catch (error) {
      console.error('Error saving warn-large-files setting:', error);
    }
  };

  const setDockIndicator = async (kind) => {
    const next = DOCK_INDICATORS.includes(kind) ? kind : DEFAULT_DOCK_INDICATOR;
    setDockIndicatorState(next);
    try {
      await AsyncStorage.setItem(DOCK_INDICATOR_KEY, next);
    } catch (error) {
      console.error('Error saving dock-indicator setting:', error);
    }
  };

  const setDockStyle = async (kind) => {
    const next = DOCK_STYLES.includes(kind) ? kind : DEFAULT_DOCK_STYLE;
    setDockStyleState(next);
    try {
      await AsyncStorage.setItem(DOCK_STYLE_KEY, next);
    } catch (error) {
      console.error('Error saving dock-style setting:', error);
    }
  };

  const setDockColor = async (hex) => {
    const next = normalizeHex(hex) || DEFAULT_DOCK_COLOR;
    setDockColorState(next);
    try {
      await AsyncStorage.setItem(DOCK_COLOR_KEY, next);
    } catch (error) {
      console.error('Error saving dock-colour setting:', error);
    }
  };

  const setDockGlow = async (level) => {
    const n = Number(level);
    const next = Number.isFinite(n) ? Math.max(0, Math.min(2, n)) : DEFAULT_DOCK_GLOW;
    setDockGlowState(next);
    try {
      await AsyncStorage.setItem(DOCK_GLOW_KEY, String(next));
    } catch (error) {
      console.error('Error saving dock-glow setting:', error);
    }
  };

  // A hex pins the glow to that colour; anything else puts it back to
  // following the highlight colour.
  const setDockGlowColor = async (hex) => {
    const next = /^#[0-9a-fA-F]{6}$/.test(hex || '') ? hex : null;
    setDockGlowColorState(next);
    try {
      if (next) await AsyncStorage.setItem(DOCK_GLOW_COLOR_KEY, next);
      else await AsyncStorage.removeItem(DOCK_GLOW_COLOR_KEY);
    } catch (error) {
      console.error('Error saving dock-glow colour:', error);
    }
  };

  const setDockInkColor = async (hex) => {
    const next = /^#[0-9a-fA-F]{6}$/.test(hex || '') ? hex : DEFAULT_DOCK_INK_COLOR;
    setDockInkColorState(next);
    try {
      await AsyncStorage.setItem(DOCK_INK_COLOR_KEY, next);
    } catch (error) {
      console.error('Error saving dock-ink colour:', error);
    }
  };

  const setDockInk = async (mode) => {
    const next = DOCK_INKS.includes(mode) ? mode : DEFAULT_DOCK_INK;
    setDockInkState(next);
    try {
      await AsyncStorage.setItem(DOCK_INK_KEY, next);
    } catch (error) {
      console.error('Error saving dock-ink setting:', error);
    }
  };

  const setDockTheme = async (key) => {
    const next = isDockTheme(key) ? key : '';
    setDockThemeState(next);
    try {
      await AsyncStorage.setItem(DOCK_THEME_KEY, next);
    } catch (error) {
      console.error('Error saving dock-theme setting:', error);
    }
  };

  // ── SAVED LOOKS ──────────────────────────────────────────────────────
  //
  // The list is written as a whole, every time, because that is what it is:
  // one value. All three of these take the CURRENT list from the state they
  // are closing over and hand the next one to both React and storage, so the
  // two cannot disagree — a setter that wrote storage from a stale closure is
  // how a deleted look comes back on the next launch.
  //
  // Storage failing does not roll the UI back. The look is applied and shown
  // either way; what is lost is only its persistence, and a tile that
  // vanished under your finger because a disk write failed would be a worse
  // answer than one that quietly does not survive a restart.
  const persistLooks = async (next) => {
    setSavedLooksState(next);
    try {
      await AsyncStorage.setItem(SAVED_LOOKS_KEY, JSON.stringify(next));
    } catch (error) {
      console.error('Error saving your looks:', error);
    }
    return next;
  };

  /**
   * Keep what the dock is wearing right now, under a name.
   *
   * Captured HERE rather than passed in, so the one list of fields a look is
   * made of lives in savedLooks and nowhere else — a panel that assembled its
   * own object would start dropping fields the day a control is added.
   */
  const saveLook = (name) => persistLooks(addLook(savedLooks, {
    id: newLookId(),
    name,
    ...captureLook({
      dockIndicator, dockStyle, dockColor, dockInk, dockInkColor,
      dockGlow, dockGlowColor, dockTheme,
      // The resolved highlight colour, whether it came from a preset or
      // from the colour wheel — a look stores the COLOUR, not which of the
      // two ways it was arrived at.
      accentColor: accentColorFor(accent, customAccent),
    }),
  }));

  const deleteLook = (id) => persistLooks(removeLook(savedLooks, id));

  const renameSavedLook = (id, name) => persistLooks(renameLook(savedLooks, id, name));

  const setSoundwave = async (on) => {
    const next = !!on;
    setSoundwaveState(next);
    try {
      await AsyncStorage.setItem(SOUNDWAVE_KEY, String(next));
    } catch (error) {
      console.error('Error saving soundwave setting:', error);
    }
  };

  const setMusicBubble = async (on) => {
    const next = !!on;
    setMusicBubbleState(next);
    try {
      await AsyncStorage.setItem(MUSIC_BUBBLE_KEY, String(next));
    } catch (error) {
      console.error('Error saving music bubble setting:', error);
    }
  };

  const setGrain = async (level) => {
    const next = Number.isFinite(level) ? Math.max(0, Math.min(2, level)) : 1;
    setGrainState(next);
    try {
      await AsyncStorage.setItem(GRAIN_KEY, String(next));
    } catch (error) {
      console.error('Error saving grain setting:', error);
    }
  };

  const setShowCalendarDayTasks = async (show) => {
    const next = !!show;
    setShowCalendarDayTasksState(next);
    try {
      await AsyncStorage.setItem(CALENDAR_DAY_TASKS_KEY, next ? 'true' : 'false');
    } catch (error) {
      console.error('Error saving calendar-day-tasks setting:', error);
    }
  };

  const setCalendarFreeScroll = async (free) => {
    const next = !!free;
    setCalendarFreeScrollState(next);
    try {
      await AsyncStorage.setItem(CALENDAR_FREE_SCROLL_KEY, next ? 'true' : 'false');
    } catch (error) {
      console.error('Error saving calendar-free-scroll setting:', error);
    }
  };

  const setAccent = async (key) => {
    // 'custom' only holds if there is a colour behind it; asked for without
    // one, it falls back rather than leaving the app on a phantom accent.
    const legal = key === CUSTOM_ACCENT
      ? !!customAccent
      : ACCENTS.some((a) => a.key === key);
    const next = legal ? key : DEFAULT_ACCENT;
    setAccentState(next);
    try {
      await AsyncStorage.setItem(ACCENT_KEY, next);
    } catch (error) {
      console.error('Error saving accent:', error);
    }
  };

  /**
   * Take a colour the user mixed and select it in one move.
   *
   * One call, not "save the colour" + "now switch to it": nobody picks a colour
   * in order to not use it, and two calls means two await points where a crash
   * or a backgrounded app can leave the pair disagreeing.
   *
   * The COLOUR is written before the KEY, for the same reason — a failure
   * between them leaves the accent pointing at a preset, which is a wrong
   * colour, rather than at a 'custom' with nothing behind it, which is no
   * colour at all.
   */
  const setCustomAccent = async (hex) => {
    const next = normalizeHex(hex);
    if (!next) return null;
    setCustomAccentState(next);
    setAccentState(CUSTOM_ACCENT);
    try {
      await AsyncStorage.setItem(CUSTOM_ACCENT_KEY, next);
      await AsyncStorage.setItem(ACCENT_KEY, CUSTOM_ACCENT);
    } catch (error) {
      console.error('Error saving custom accent:', error);
    }
    return next;
  };

  const setThemeMode = async (mode) => {
    const next = THEME_MODES.includes(mode) ? mode : DEFAULT_THEME_MODE;
    setThemeModeState(next);
    try {
      await AsyncStorage.setItem(THEME_STORAGE_KEY, next);
    } catch (error) {
      console.error('Error saving theme mode:', error);
    }
  };

  /**
   * The old switch, still honoured: flipping it PINS the opposite of what you
   * are looking at. From 'system' that means leaving auto — which is right,
   * because the only reason to flip a switch you are watching is to disagree
   * with what it is showing you.
   */
  const toggleTheme = () => setThemeMode(isDark ? 'light' : 'dark');

  // The chosen accent is folded into the palette here, once, so every consumer
  // of useTheme() picks it up with no change at the call site.
  const accentColor = accentColorFor(accent, customAccent);
  const baseTheme = isDark ? DARK_THEME : LIGHT_THEME;
  const theme = useMemo(() => ({
    ...baseTheme,
    colors: {
      ...baseTheme.colors,
      accent: accentColor,
      // Existing screens already reach for accentInfo as "the highlight";
      // repointing it is what carries the choice across the app.
      accentInfo: accentColor,
      /**
       * THE ACCENT AS INK, on this page.
       *
       * `accent` is the colour itself and belongs on FILLS — a chip, a dot,
       * a bar, the dock's indicator — where being bright is the whole job.
       * This is the same colour conditioned to be READ: on the light page a
       * pale or fluorescent highlight is darkened and its chroma pulled
       * back until it clears 4.5:1 (see neutralInk). Mark, 2026-11-16.
       *
       * ONLY IN LIGHT MODE. On the black page a bright accent is already
       * the legible one and darkening it would be the exact wrong move —
       * there is nothing fluorescent about neon yellow on black, it is just
       * yellow.
       *
       * A colour that already reads is returned untouched, so a navy or a
       * deep teal theme is not quietly restyled.
       */
      accentInk: isDark ? accentColor : neutralInk(accentColor, baseTheme.colors.background),
      // Every RULE in the app takes a wash of the accent: the hairline over the
      // tab bar, card and input outlines, list separators, section dividers.
      // These two tokens are what the whole app already draws lines with, so
      // tinting them here is what makes the choice reach everywhere at once.
      //
      // The alphas are low on purpose — a line should read as "the accent is
      // in the room", not as a coloured border. They're a touch stronger on
      // light backgrounds, where a tint of the same alpha disappears.
      border: withAlpha(accentColor, isDark ? 0.22 : 0.28),
      borderStrong: withAlpha(accentColor, isDark ? 0.4 : 0.45),
      // The same token BEFORE the wash, for the one line that must not take it:
      // the groove (`insetRule` / `ridgeRule`). A tint reads as a tint on the
      // off-white page, but on pure black an accent at 0.22 is a warm brown
      // hairline — a coloured border, which is what the wash above is expressly
      // not meant to be. Everything else keeps the accent.
      borderNeutral: baseTheme.colors.border,
    },
  }), [baseTheme, accentColor, isDark]);

  // Memoize the context value so consumers only re-render when something they
  // actually read changes. Without this, a fresh object literal every render
  // would re-render every screen on any provider re-render. toggleTheme /
  // setTimeFormat are stable-enough closures; the meaningful deps are the
  // values they expose.
  const value = useMemo(
    () => ({
      theme, isDark, toggleTheme, themeMode, setThemeMode, timeFormat, setTimeFormat,
      accent, setAccent, accentColor, customAccent, setCustomAccent,
      savedLooks, saveLook, deleteLook, renameSavedLook,
      grain, setGrain,
      soundwave, setSoundwave,
      musicBubble, setMusicBubble,
      // Exposed so useAccountAccent can wait for AsyncStorage before it
      // adopts the account's colour — reconciling first would be undone a
      // moment later by this phone's own stored answer.
      isLoading,
      hideVaultButton, setHideVaultButton,
      warnLargeFiles, setWarnLargeFiles,
      showCalendarDayTasks, setShowCalendarDayTasks,
      calendarFreeScroll, setCalendarFreeScroll,
      dockIndicator, setDockIndicator,
      dockStyle, setDockStyle, dockColor, setDockColor, dockInk, setDockInk, dockInkColor, setDockInkColor, dockGlow, setDockGlow, dockGlowColor, setDockGlowColor,
      dockTheme, setDockTheme,
    }),
    // `soundwave` was MISSING from this list, and `musicBubble` would have
    // inherited the same hole. The memo is what consumers read: a value
    // whose state changes but whose dep is absent re-renders this provider
    // and then hands everyone the identical object, so the switch moves in
    // Settings and nothing anywhere else hears about it until some other
    // dep happens to change. Both are in now.
    [dockGlow, dockGlowColor, dockInkColor, theme, isDark, themeMode, timeFormat, hideVaultButton, warnLargeFiles, showCalendarDayTasks, calendarFreeScroll, dockIndicator, dockStyle, dockColor, dockInk, dockTheme, accent, accentColor, customAccent, savedLooks, grain, soundwave, musicBubble, isLoading],
  );

  if (isLoading) {
    return null;
  }

  return (
    <ThemeContext.Provider value={value}>
      {children}
    </ThemeContext.Provider>
  );
};

export const useTheme = () => useContext(ThemeContext);

// Helper to create themed styles
export const createThemedStyles = (stylesFn) => {
  return () => {
    const { theme } = useTheme();
    return stylesFn(theme);
  };
};
