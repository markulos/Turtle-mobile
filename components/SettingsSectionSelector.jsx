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
import { depth, insetRule, listGlyphInk } from '../utils/surfaceDepth';
import { tapHaptic } from '../utils/haptics';

/**
 * ── THE SETTINGS SECTION SELECTOR ─────────────────────────────────────────
 *
 * The one control that says which page of Settings you are on, and the list
 * that unfolds out of it. It lives in its own file for a reason that is about
 * SPEED, not tidiness — see "why this is not in SettingsScreen" below.
 *
 * ── THE SHAPE IS THE ONE MARK PICKED ─────────────────────────────────────
 *
 * Mark, 2026-12-03, with a screenshot of the version from two releases back:
 * "bring back the reveal to be like this and occlude the phone notch but keep
 * it smooth and optimized for performance while still having a smooth
 * transition".
 *
 * So the shape in that shot is what this draws: the search field on top, then
 * an INSET ROUNDED CARD for the control, and the list unfolding into a second
 * rounded card a hair below it — a dropdown that floats over the page, not a
 * grey strip welded to the title bar. The release before this one made both
 * halves full-bleed header chrome ("unify the dropdown with settings header"),
 * and this is him looking at that and asking for the card back.
 *
 * What does NOT come back with it is the Modal that shot was taken of. The
 * three things he asked to keep are all from the release in between and all
 * still here:
 *
 *   · the reveal — the page opens to make room for the rows rather than the
 *     rows landing on top of it (his 2026-12-02 ask);
 *   · the frame budget — nothing lays out per frame, see below;
 *   · the dim, all the way up over the notch.
 *
 * The one thing from the shot deliberately NOT restored is the accent wash
 * behind the selected row. STYLE-RULES §8: a column of peers is a LIST —
 * insetRule between, no per-row panel — and the accent carries the selection
 * as ink and a tick instead. It is scan-enforced in listRows.scan.test.js.
 *
 * ── IT UNVEILS, AND IT COSTS NOTHING TO RUN ──────────────────────────────
 *
 * The first version of this animated the tray's `height`, which looked
 * exactly right and cost the earth: a height cannot ride the native driver,
 * so every frame was a JS-thread tick that crossed the bridge and re-ran Yoga
 * over the WHOLE Settings tree — five pager pages of sections, all mounted.
 * 60 full layout passes a second to move one list 210pt. That was the clunk.
 *
 * The version that replaced it ran on the UI thread but changed what the eye
 * sees: one clip of fixed size with the card sliding down THROUGH it, so the
 * list arrives bottom-row-first and reads as a drawer being pushed, not a
 * list being uncovered. "Bring back the reveal" is that difference.
 *
 * So: a true unveil, out of two transforms that cancel.
 *
 *   · the CLIP is translated up by `(1 - p) · H` — its bottom edge is the
 *     growing window, sweeping down from the control to the card's full
 *     height;
 *   · the CARD inside is translated DOWN by the same amount, which parks it
 *     at exactly the same screen position for every value of p.
 *
 * The card never moves; the window over it grows. That is what animating the
 * height did, pixel for pixel, with no layout pass at all — transforms and
 * opacity are what the native driver takes, so the whole thing runs on the UI
 * thread and does not care what JS is doing. Rewriting this as one translate
 * is the obvious simplification and it is the thing that was wrong.
 *
 * The page below is moved out of the way by its own `translateY` (the parent
 * owns that, driven off the same value), which is what makes the page look
 * like it is opening to make room.
 *
 * ── WHY THIS IS NOT IN SettingsScreen ────────────────────────────────────
 *
 * `open` is state, and state re-renders the component that holds it. Held up
 * there it re-rendered the entire settings screen on every tap of the
 * chevron. Held here it re-renders a button and five rows. The parent passes
 * `anim` in (it owns the value, because it also needs it to move the page)
 * and never re-renders when this opens at all.
 */

/** Out is quicker than in: an opening list is something to read, a closing
 *  one is already behind you. Both are shorter than the original pair
 *  (260/190) — those were picked to cover a janky height animation, and a
 *  motion that actually hits every frame does not need the extra time. */
const OPEN_MS = 210;
const CLOSE_MS = 150;
/** The app's panel curve — weighted ease-out, so it leaves at speed and
 *  settles. Frame-one velocity is what reads as smooth; duration never is. */
const CURVE = Easing.bezier(0.32, 0.72, 0, 1);

/** The control's height, and the inset both cards share with the search
 *  field above them. */
const BAR_H = 40;
const GUTTER_X = 12;
const RADIUS = 12;
/**
 * The air between the control and the tray it opens.
 *
 * Exported because the PAGE has to know it: the parent slides everything
 * below down by `menuHeight + TRAY_GAP` so the tray lands in the space that
 * opened rather than on top of the first card. One constant, two users — a
 * second copy of `6` in the screen is how the tray ends up overlapping by a
 * few points on some future day.
 */
export const TRAY_GAP = 6;
/**
 * Slack at the BOTTOM of the clip, for the tray's shadow.
 *
 * The clip is `overflow: 'hidden'` and the tray is a floating card, so a clip
 * sized to the card exactly would cut the shadow off at the very edge it is
 * meant to soften — the card would look stamped into the page. The pad is
 * dead space: `box-none` means taps there fall through to the scrim and
 * close the menu, like any other tap off the list.
 *
 * Kept SMALL on purpose. The window sweeps down by `H = card + pad` while the
 * page opens by `card + TRAY_GAP`, so every point of pad is a point by which
 * the unveiling edge outruns the page and briefly laps the card beneath it.
 * At 14 it covers the shadow (radius 8, offset 2) and the lead peaks around
 * 5pt, which is under the threshold of anything you can see moving.
 */
const SHADOW_PAD = 14;
/** Row height and the leading glyph's box, which together place the inset
 *  rule between rows past the glyph column. */
const ROW_H = 40;
const GLYPH = 18;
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
   *  one page of results. The control stays, reads "Results", and picking a
   *  section is how you leave the search. */
  searching = false,
}) {
  const { theme } = useTheme();
  const styles = useMemo(() => createStyles(theme), [theme]);
  const [open, setOpen] = useState(false);
  // The press handler below is memoised on `anim` alone, so it must not close
  // over `open`. The ref is the live value.
  const openRef = useRef(false);
  openRef.current = open;

  /**
   * Where the tray hangs from, in the SCREEN's coordinates.
   *
   * The tray is a sibling of the control rather than a child of it, which is
   * a touch-handling decision and not a layout one: a child drawn outside its
   * parent's bounds (`top: '100%'` on a 40pt wrapper) is only hit-tested
   * there because Fabric happens to widen the parent's hit rect by Yoga's
   * overflow inset, and a menu whose rows draw but do not take taps is the
   * kind of failure that ships green. As a sibling it is inside its parent's
   * bounds and the question never arises.
   *
   * Being a sibling, it needs the control's bottom edge as a number. MEASURED
   * from the control's own `onLayout`, not added up from the search field's
   * height and margins: this screen is presented by two different hosts, the
   * field above is a pill whose height could reasonably change, and an
   * arithmetic constant that drifts by 4pt shows up as the tray overlapping
   * the control or floating away from it. It fires once, at mount.
   */
  const [anchorY, setAnchorY] = useState(0);
  const onBarLayout = useCallback((e) => {
    const { y, height } = e.nativeEvent.layout;
    const bottom = Math.round(y + height);
    setAnchorY((prev) => (prev === bottom ? prev : bottom));
  }, []);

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
  /**
   * The window's full height, and the distance both halves of the unveil
   * travel. ONE number for both, and that is the invariant the motion rests
   * on: the clip goes up by it and the card comes down by it, so the card
   * sits still on screen while the window over it grows.
   *
   * 1 rather than 0 before the list has reported its height — a travel of 0
   * would make the first open a no-op. It has always measured by then (the
   * card is laid out at mount, inside the clip), but the interpolation should
   * be well-formed rather than rely on that.
   */
  const clipH = menuHeight ? menuHeight + SHADOW_PAD : 0;
  const travel = Math.max(clipH, 1);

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

      {/* THE CONTROL. An inset rounded card, the same gutter as the search
          field above it, lifted over the scrim by its own zIndex. */}
      <TouchableOpacity
        style={styles.tabSelect}
        onLayout={onBarLayout}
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

      {/* THE TRAY. Two views, and the pair of them is the whole motion:

          · THE WINDOW — absolute, clipped, hung off the control's measured
            bottom edge, and translated UP by its own height when closed. Its
            bottom edge is therefore the line the unveil sweeps down. Being
            absolute it occupies nothing, so opening it can never cost a
            layout pass;
          · THE CARD — translated DOWN by exactly the same amount, which
            cancels the window's offset and leaves it parked at one screen
            position for the whole animation. Uncovered, not moved.

          `box-none` rather than `auto`: the window runs the full width and is
          taller than the card (SHADOW_PAD), and a transparent View still eats
          touches. Only the card itself should take them; everything else goes
          through to the scrim and closes the menu. */}
      <Animated.View
        style={[styles.tabMenuClip, {
          top: anchorY + TRAY_GAP,
          height: clipH,
          // Up to full in the first third and then held. A card being
          // UNCOVERED should be solid as soon as there is any of it to see —
          // ramping opacity across the whole sweep (which is what the height
          // version did) leaves the first rows washed out over the dimmed
          // page and reads as a fade rather than a reveal. The short ramp is
          // only there to take the hard edge off frame one.
          opacity: anim.interpolate({ inputRange: [0, 0.35, 1], outputRange: [0, 1, 1] }),
          transform: [{
            translateY: anim.interpolate({ inputRange: [0, 1], outputRange: [-travel, 0] }),
          }],
        }]}
        pointerEvents={open ? 'box-none' : 'none'}
      >
        <Animated.View
          style={{
            transform: [{
              translateY: anim.interpolate({ inputRange: [0, 1], outputRange: [travel, 0] }),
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
                      None before the first row, which is the card's own
                      rounded edge. */}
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
   * The control: an inset rounded card under the search field, on the same
   * 12pt gutter, which is the shape Mark asked for back.
   *
   * The fill is OPAQUE and that is not cosmetic. The scrim passes behind this
   * zone, so a translucent control — this was `rgba(0,0,0,0.04)` once — lets
   * the dark through and dims along with the page it is supposed to be
   * standing out from. `inputBackground` is the opaque token that wash was
   * imitating anyway, and it pairs the control with the search pill above it.
   */
  tabSelect: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: GAP,
    marginHorizontal: GUTTER_X,
    marginBottom: 8,
    height: BAR_H,
    paddingHorizontal: GUTTER_X,
    borderRadius: RADIUS,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.inputBackground,
    // Above the scrim, with the tray.
    zIndex: 20,
    elevation: 20,
  },
  tabSelectLabel: { fontSize: 15, fontWeight: '700', color: theme.colors.textPrimary },
  tabSelectCount: { fontSize: 11, color: theme.colors.textTertiary, fontVariant: ['tabular-nums'] },
  /**
   * The window. Absolute, so the page's layout never hears about any of
   * this: the tray takes no space, and opening it can never cost a layout
   * pass. `top` comes in measured off the control; the height is the card
   * plus the slack its shadow needs, and is also the distance the unveil
   * travels in both directions.
   */
  tabMenuClip: {
    position: 'absolute',
    overflow: 'hidden',
    left: 0,
    right: 0,
    zIndex: 20,
    elevation: 20,
  },
  // The tray itself: a floating card, inset to the same gutter as the control
  // above it. The clip runs full width so the card's shadow is not shaved off
  // at the sides.
  tabMenu: {
    marginHorizontal: GUTTER_X,
    borderRadius: RADIUS,
    paddingVertical: 4,
    backgroundColor: theme.colors.surfaceElevated,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: theme.colors.border,
    ...depth(theme, 'card'),
  },
  // The rule's inset — past the leading glyph, so it separates the labels
  // rather than cutting the icon column in half. The rule ITSELF is spread
  // in at the call site (`insetRule(theme)`), which is the spelling §8's
  // scan looks for.
  tabMenuRule: { marginLeft: GUTTER_X + GLYPH + GAP },
  tabMenuRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: GAP,
    paddingHorizontal: GUTTER_X,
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
