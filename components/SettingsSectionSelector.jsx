import React, { useCallback, useMemo, useRef, useState } from 'react';
import {
  Animated,
  Easing,
  Pressable,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import { useTheme } from '../context/ThemeContext';
import { insetRule, listGlyphInk } from '../utils/surfaceDepth';
import { tapHaptic } from '../utils/haptics';

/**
 * ── THE SETTINGS SECTION SELECTOR ─────────────────────────────────────────
 *
 * The one row of chrome that says which page of Settings you are on, and the
 * list that unfolds out of it. It lives in its own file for a reason that is
 * about SPEED, not tidiness — see "why this is not in SettingsScreen" below.
 *
 * Mark, 2026-12-03: "the reveal for settings dropdown is clunky and slow see
 * what is slowing down this animation and unify the dropdown with settings
 * header (put search bar under the dropdown) and optimize it and on dropdown
 * focus make the occluded view of the rest of the screen also apply to the
 * top notch".
 *
 * ── WHAT WAS SLOW, EXACTLY ───────────────────────────────────────────────
 *
 * Three separate costs, stacked, each of which looks defensible alone:
 *
 *   1. THE REVEAL ANIMATED A `height`. A height cannot ride the native
 *      driver, so every one of those frames was a JS-thread tick that
 *      crossed the bridge and re-ran Yoga over the WHOLE Settings tree —
 *      and that tree is five pager pages of sections, all mounted. 60 full
 *      layout passes a second to move one list 230pt. That is the clunk.
 *   2. IT STARTED AFTER A RE-RENDER OF THE WHOLE SCREEN. `tabMenuOpen` was
 *      state on SettingsScreen, and the animation was kicked off by an
 *      effect, so the order was: tap → re-render ~2,600 lines of settings →
 *      commit → *then* begin moving. That is the late start; the motion was
 *      not slow so much as it had not begun yet.
 *   3. THE STYLESHEET WAS REBUILT EVERY RENDER. `createStyles(theme)` ran
 *      inline, so each of those re-renders also allocated ~150 style objects
 *      and invalidated every child that takes `styles` as a prop.
 *
 * ── WHAT IT DOES NOW ─────────────────────────────────────────────────────
 *
 * Nothing lays out per frame. The list sits in an ABSOLUTE clip of its own
 * measured height — so it takes no space in the page and never changes the
 * page's layout — and slides in behind that clip on a `translateY`. The page
 * below is moved out of its way by its own `translateY` (the parent owns
 * that, driven off the same value). Transforms and opacity are all the
 * native driver takes, so the whole reveal runs on the UI thread and does
 * not care what JS is doing.
 *
 * ── WHY THIS IS NOT IN SettingsScreen ────────────────────────────────────
 *
 * `open` is state, and state re-renders the component that holds it. Held up
 * there it re-rendered the entire settings screen on every tap of the
 * chevron. Held here it re-renders a button and five rows. The parent passes
 * `anim` in (it owns the value, because it also needs it to move the page)
 * and never re-renders when this opens at all.
 *
 * ── AND IT IS PART OF THE HEADER NOW ─────────────────────────────────────
 *
 * Full-bleed, flush under the host's title bar, on the page's own colour and
 * closed off by a hairline: the title and the selector read as one strip of
 * chrome rather than a card floating under a header. The search field moved
 * BELOW it, which is also the honest order — you pick a section, and then you
 * search. The list that unfolds is full-bleed for the same reason, so it
 * reads as the header strip growing rather than a menu landing on the page.
 *
 * The rows are a list, not a stack of cards: `insetRule` between them,
 * `listGlyphInk` on the glyphs, and the accent spent only on the one that is
 * selected. STYLE-RULES §8.
 */

/** Out is quicker than in: an opening list is something to read, a closing
 *  one is already behind you. Both are shorter than they were — the old pair
 *  (260/190) were picked to cover a janky height animation, and a motion that
 *  actually hits every frame does not need the extra time to look smooth. */
const OPEN_MS = 210;
const CLOSE_MS = 150;
/** The app's panel curve — weighted ease-out, so it leaves at speed and
 *  settles. Frame-one velocity is what reads as smooth; duration never is. */
const CURVE = Easing.bezier(0.32, 0.72, 0, 1);
/**
 * The control's height, named because the tray is positioned off it.
 *
 * The tray hangs from `BAR_H` inside the SCREEN rather than from `top: '100%'`
 * inside a wrapper around the control. That is a touch-handling decision, not
 * a layout one: a child drawn outside its parent's bounds is only hit-tested
 * there because Fabric happens to widen the parent's hit rect by Yoga's
 * overflow inset, and a menu whose rows draw but do not take taps is the kind
 * of failure that ships green. Anchored to a full-screen ancestor the tray is
 * inside its parent's bounds and the question never arises.
 */
const BAR_H = 46;
/** Row height and the leading glyph's box, which together place the inset
 *  rule between rows past the glyph column. */
const ROW_H = 48;
const GLYPH = 18;
const GUTTER = 16;
const GAP = 10;

export default function SettingsSectionSelector({
  tabs,
  activeIndex,
  onPick,
  /** Animated.Value owned by the parent — 0 closed, 1 open. The parent needs
   *  it too (it slides the page below out of the way), and holding it up
   *  there is what keeps this component's state from re-rendering it. */
  anim,
  /** The list's measured natural height, and the way to report it. Measured
   *  rather than estimated: a guessed row height cuts the last row off or
   *  leaves a gap under it, and both read as a rendering fault. */
  menuHeight,
  onMeasureMenu,
  /**
   * How far ABOVE this component the window goes — the host's title bar plus
   * the status bar. The scrim is pulled up by it so the dim reaches the notch
   * instead of stopping at a line under the title, which looked like a
   * half-finished overlay. The parent measures it; 0 is a safe default and
   * simply means "nothing above us".
   */
  chromeTop = 0,
  /** While a search is running there is no section to be on — the pager holds
   *  one page of results. The control stays (it is part of the header now;
   *  vanishing it made the search field jump up into the title), reads
   *  "Results", and picking a section is how you leave the search. */
  searching = false,
}) {
  const { theme } = useTheme();
  const styles = useMemo(() => createStyles(theme), [theme]);
  const [open, setOpen] = useState(false);
  // The press handler below is memoised on `anim` alone, so it must not close
  // over `open`. The ref is the live value.
  const openRef = useRef(false);
  openRef.current = open;

  const setMenu = useCallback((next) => {
    // Started HERE and not in an effect: an effect runs after the commit, so
    // the motion used to wait for a render before its first frame. Kicked off
    // on the same tick as the tap, the native driver has the animation before
    // React has even begun the re-render — and because it is on the UI thread
    // it keeps going whatever JS does next.
    Animated.timing(anim, {
      toValue: next ? 1 : 0,
      duration: next ? OPEN_MS : CLOSE_MS,
      easing: CURVE,
      useNativeDriver: true,
    }).start();
    setOpen(next);
  }, [anim]);

  const toggle = useCallback(() => setMenu(!openRef.current), [setMenu]);
  const close = useCallback(() => setMenu(false), [setMenu]);
  const pick = useCallback((index) => {
    setMenu(false);
    onPick?.(index);
  }, [setMenu, onPick]);

  const active = tabs[activeIndex] || tabs[0];
  // A height of 0 would make the slide a no-op on the very first open, before
  // onLayout has reported. It always has by then (the list is laid out at
  // mount, inside the clip), but 1 keeps the interpolation well-formed either
  // way rather than relying on that.
  const travel = Math.max(menuHeight || 0, 1);

  return (
    <>
      {/* THE DIM. Pulled up past the host's title bar and the status bar by
          `chromeTop`, so the whole window dims and not just the part of it
          this screen happens to own. Everything is under it except the two
          below, which is what makes the open list the lit thing.

          `pointerEvents` is the dismissal: while it is up a tap anywhere
          closes the list rather than reaching the page underneath; while it
          is down it takes nothing at all. */}
      <Animated.View
        pointerEvents={open ? 'auto' : 'none'}
        style={[styles.tabScrim, { top: -chromeTop, opacity: anim }]}
      >
        <Pressable
          style={StyleSheet.absoluteFill}
          onPress={close}
          accessibilityLabel="Close the section list"
          testID="settings-tab-scrim"
        />
      </Animated.View>

      {/* THE CONTROL. A sibling of the tray rather than its wrapper: both are
          lifted over the scrim by their own zIndex, and the tray is anchored
          to the screen instead of hanging out of a box around this. */}
      <TouchableOpacity
        style={[styles.tabSelect, open && styles.tabSelectOpen]}
        onPressIn={() => tapHaptic()}
        onPress={toggle}
        activeOpacity={0.7}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        accessibilityLabel={
          searching
            ? 'Showing search results. Tap to choose a section.'
            : `Settings section: ${active?.label}. Tap to choose another.`
        }
        testID="settings-tab-select"
      >
        <Icon
          name={searching ? 'magnify' : active?.icon}
          size={GLYPH}
          color={theme.colors.accentInk}
        />
        <Text style={styles.tabSelectLabel} numberOfLines={1}>
          {searching ? 'Results' : active?.label}
        </Text>
        <View style={{ flex: 1 }} />
        {/* "2/5" — the pager is still swipeable, so this says there is more
            either side without drawing five dots nobody can aim at. It goes
            while searching, where the pager holds one page. */}
        {!searching && (
          <Text style={styles.tabSelectCount}>{`${activeIndex + 1}/${tabs.length}`}</Text>
        )}
        {/* Turns over on the same value, so the control says which way it is
            going without a second affordance. A rotation, so it rides the
            native driver with everything else. */}
        <Animated.View
          style={{
            transform: [{
              rotate: anim.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '180deg'] }),
            }],
          }}
        >
          <Icon name="chevron-down" size={GLYPH} color={theme.colors.textTertiary} />
        </Animated.View>
      </TouchableOpacity>

      {/* THE TRAY, behind a clip of its measured height. It is absolute, so
          it occupies nothing and opening it can never cost a layout pass —
          the rows just slide down out from behind the control. */}
      <Animated.View
        style={[styles.tabMenuClip, { height: menuHeight }]}
        pointerEvents={open ? 'auto' : 'none'}
      >
        <Animated.View
          style={{
            opacity: anim,
            transform: [{
              translateY: anim.interpolate({ inputRange: [0, 1], outputRange: [-travel, 0] }),
            }],
          }}
        >
          <View
            style={styles.tabMenu}
            onLayout={(e) => {
              const h = Math.round(e.nativeEvent.layout.height);
              if (h > 0) onMeasureMenu?.(h);
            }}
          >
            {tabs.map((t, index) => {
              const on = !searching && index === activeIndex;
              return (
                <React.Fragment key={t.key}>
                  {/* STYLE-RULES §8: between the rows as an ELEMENT, never a
                      border on the row — insetRule is two hairlines a point
                      apart, so as a border it draws across the top edge too.
                      None before the first row, where it would only double
                      the hairline the control above already closes with. */}
                  {index > 0 && <View style={[insetRule(theme), styles.tabMenuRule]} />}
                  <TouchableOpacity
                    style={styles.tabMenuRow}
                    onPressIn={() => tapHaptic()}
                    onPress={() => pick(index)}
                    activeOpacity={0.7}
                    accessibilityRole="button"
                    accessibilityState={{ selected: on }}
                    testID={`settings-tab-${t.key}`}
                  >
                    <Icon
                      name={t.icon}
                      size={GLYPH}
                      color={on ? theme.colors.accentInk : listGlyphInk(theme)}
                    />
                    <Text style={[styles.tabMenuLabel, on && styles.tabMenuLabelOn]}>
                      {t.label}
                    </Text>
                    <View style={{ flex: 1 }} />
                    {on && <Icon name="check" size={17} color={theme.colors.accentInk} />}
                  </TouchableOpacity>
                </React.Fragment>
              );
            })}
          </View>
        </Animated.View>
      </Animated.View>
    </>
  );
}

const createStyles = (theme) => StyleSheet.create({
  /**
   * Part of the header, which is the whole point of it being full-bleed and
   * square: edge to edge on the page's own colour, flush under the host's
   * title bar, closed off by a hairline. A card with side margins under a
   * full-width header reads as a thing sitting on the page; this reads as the
   * page's chrome.
   */
  tabSelect: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: GAP,
    height: BAR_H,
    paddingHorizontal: GUTTER,
    backgroundColor: theme.colors.background,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: theme.colors.border,
    // Above the scrim, with the tray. In flow, so it takes its 46 at the top
    // of the screen and everything else starts beneath it.
    zIndex: 20,
    elevation: 20,
  },
  /**
   * Open: the hairline goes, because the list below now carries the strip's
   * bottom edge and two lines a row apart read as a seam rather than one
   * piece of chrome that has unfolded.
   *
   * The fill does NOT change — and that is deliberate. It is already OPAQUE
   * (`colors.background`, not a translucent wash), which it has to be: the
   * scrim passes behind this zone, so a see-through control would let the
   * dark through and dim along with the page it is supposed to be standing
   * out from. An earlier version of this control was a 4%-black wash and did
   * exactly that.
   */
  tabSelectOpen: {
    borderBottomWidth: 0,
  },
  tabSelectLabel: { fontSize: 15, fontWeight: '700', color: theme.colors.textPrimary },
  tabSelectCount: { fontSize: 11, color: theme.colors.textTertiary, fontVariant: ['tabular-nums'] },
  // Absolute, so the page's layout never hears about any of this: the tray
  // takes no space, and opening it can never cost a layout pass. Hung off
  // BAR_H inside the SCREEN rather than off the control, so it stays within
  // its parent's bounds and is hit-tested without relying on overflow.
  tabMenuClip: {
    position: 'absolute',
    top: BAR_H,
    left: 0,
    right: 0,
    overflow: 'hidden',
    zIndex: 20,
    elevation: 20,
  },
  // No shadow: the clip is sized to this exactly, so a shadow would be cut
  // off at the same edge it is meant to soften. The scrim behind everything
  // else is what lifts the tray off the page, and it does it better.
  tabMenu: {
    backgroundColor: theme.colors.surfaceElevated,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: theme.colors.border,
  },
  // The rule's inset — past the leading glyph, so it separates the labels
  // rather than cutting the icon column in half. The rule ITSELF is spread
  // in at the call site (`insetRule(theme)`), which is the spelling §8's
  // scan looks for.
  tabMenuRule: { marginLeft: GUTTER + GLYPH + GAP },
  tabMenuRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: GAP,
    paddingHorizontal: GUTTER,
    height: ROW_H,
  },
  tabMenuLabel: { fontSize: 15, color: theme.colors.textSecondary },
  tabMenuLabelOn: { color: theme.colors.accentInk, fontWeight: '700' },
  // Over the whole WINDOW — `top` is supplied inline as the negative of
  // whatever sits above this screen, so the notch and the host's title bar
  // dim with everything else.
  tabScrim: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    zIndex: 10,
    elevation: 10,
    backgroundColor: theme.mode === 'dark' ? 'rgba(0,0,0,0.55)' : 'rgba(0,0,0,0.38)',
  },
});
