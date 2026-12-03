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
import { insetRule, listGlyphInk, ridgeRule } from '../utils/surfaceDepth';
import { tapHaptic } from '../utils/haptics';

/**
 * ── THE SETTINGS SECTION SELECTOR ─────────────────────────────────────────
 *
 * The one control that says which page of Settings you are on, and the list
 * that unfolds out of it. It lives in its own file for a reason that is about
 * SPEED, not tidiness — see "why this is not in SettingsScreen" below.
 *
 * ── IT IS ONE CARD ───────────────────────────────────────────────────────
 *
 * Mark, 2026-12-03: "unify the top and the bottom into one dropdown with the
 * header title of the active tab with a darker ridge line in between and
 * margin top and bottom".
 *
 * So the control and the list are not two cards with a gap any more. They are
 * ONE inset rounded card, under the search field: its header row names the
 * section you are on, and opening it grows the same card downwards. One fill,
 * one outline, no seam — the control simply drops its bottom corners while it
 * is open and the list carries the card's bottom edge.
 *
 * What the gap between them used to do, the RIDGE does: a `ridgeRule` across
 * the full width at the head of the list, in the STRONG weight, with equal
 * air above and below it. Strong because inside one card there is no change
 * of material to carry the divide — at the ordinary weight it reads as one
 * more row separator rather than the seam between the header and the list.
 * A ridge rather than a groove because that is what this line is: the lip of
 * the list. (STYLE-RULES — a rule between two REGIONS runs the full width; a
 * rule between two ITEMS starts where their text does, which is what the
 * `insetRule` between the rows still does.)
 *
 * Before this it was two cards, which is the shape he asked for earlier the
 * same day ("bring back the reveal to be like this", with a screenshot) after
 * a release that had made both halves full-bleed header chrome. The card is
 * the keeper; the seam between its halves is what moved.
 *
 * The three things he has asked to keep throughout, all still here:
 *
 *   · the reveal — the page opens to make room for the rows rather than the
 *     rows landing on top of it (his 2026-12-02 ask);
 *   · the frame budget — nothing lays out per frame, see below;
 *   · the dim, all the way up over the notch.
 *
 * The one thing from that screenshot deliberately NOT restored is the accent
 * wash behind the selected row. STYLE-RULES §8: a column of peers is a LIST —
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

/** The header row's height, and the inset the card shares with the search
 *  field above it. */
const BAR_H = 40;
const GUTTER_X = 12;
const RADIUS = 12;
/**
 * The air above and below the ridge — Mark's "margin top and bottom".
 *
 * 8 on both sides, which lands symmetrically rather than merely equally: the
 * header's glyph already leaves 11pt under it inside its 40pt row, and the
 * first list row leaves the same 11 above its own, so the ridge ends up with
 * 19pt of clear space either side of it. The same 8 pads the bottom of the
 * list, so the card is as open at its foot as it is at the seam.
 */
const RIDGE_AIR = 8;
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
  /** Whether the header and the list are currently ONE card — true from the
   *  tap that opens until the close animation has finished, which is not the
   *  same window as `open`. See setMenu. */
  const [joined, setJoined] = useState(false);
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
    // The card is one piece from the first frame of opening to the last frame
    // of closing. `open` cannot carry that: it flips on the tap, so closing
    // put the header's bottom edge and its two corners back while the list
    // was still on screen underneath — a card that snaps into a control and
    // then finishes closing. This stays true until the motion is actually
    // over. `finished` is false when a close is interrupted by a reopen, and
    // leaving it joined is the right answer there too.
    if (next) setJoined(true);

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
    }).start(({ finished }) => {
      if (!next && finished) setJoined(false);
    });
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
  const clipH = menuHeight || 0;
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

      {/* THE HEADER ROW of the card — the section you are on. Open, it drops
          its bottom corners and its bottom edge, because the list below is
          the same card continuing and two edges a row apart read as a seam. */}
      <TouchableOpacity
        style={[styles.tabSelect, joined && styles.tabSelectOpen]}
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

      {/* THE REST OF THE CARD. Two views, and the pair of them is the whole
          motion:

          · THE WINDOW — absolute, clipped, hung off the header row's MEASURED
            bottom edge (flush, no gap — it is one card), and translated UP by
            its own height when closed. Its bottom edge is therefore the line
            the unveil sweeps down. Being absolute it occupies nothing, so
            opening it can never cost a layout pass;
          · THE LIST — translated DOWN by exactly the same amount, which
            cancels the window's offset and leaves it parked at one screen
            position for the whole animation. Uncovered, not moved.

          `box-none` because a transparent View still eats touches: only the
          list itself should take them, and anything else goes through to the
          scrim and closes the menu. */}
      <Animated.View
        style={[styles.tabMenuClip, {
          top: anchorY,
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
            {/* THE SEAM. Full width, because it divides two REGIONS of the
                card (the header and the list) rather than two items in it —
                and a ridge rather than a groove because it is the lip of the
                list, which is what a ridge means. STRONG, because both sides
                are the same fill and the ordinary weight would read as just
                another row separator. Its own element, never a border on the
                card: the pair of hairlines IS the element. */}
            <View style={[ridgeRule(theme, { strong: true }), styles.tabMenuSeam]} />
            {tabs.map((t, index) => {
              const on = !searching && index === activeIndex;
              return (
                <React.Fragment key={t.key}>
                  {/* STYLE-RULES §8: between the rows as an ELEMENT, never a
                      border on the row — insetRule is two hairlines a point
                      apart, so as a border it draws across the top edge too.
                      None before the first row, which the seam above already
                      closes. */}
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
   * THE HEADER ROW, and the top of the one card: inset to the same 12pt
   * gutter as the search field above it, square-cornered against nothing.
   *
   * The fill is OPAQUE and that is not cosmetic. The scrim passes behind this
   * zone, so a translucent control — this was `rgba(0,0,0,0.04)` once — lets
   * the dark through and dims along with the page it is supposed to be
   * standing out from. `inputBackground` is the opaque token that wash was
   * imitating anyway, it pairs the card with the search pill above it, and
   * the list below takes THE SAME ONE: one card means one fill.
   */
  tabSelect: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: GAP,
    marginHorizontal: GUTTER_X,
    // Matches the search field's 10 above, so the dropdown sits in equal air.
    marginBottom: 10,
    height: BAR_H,
    paddingHorizontal: GUTTER_X,
    borderRadius: RADIUS,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.inputBackground,
    // Above the scrim, with the list.
    zIndex: 20,
    elevation: 20,
  },
  /** Open, the header is the TOP HALF of a taller card: no bottom corners and
   *  no bottom edge, because the list carries both now and an outline across
   *  the middle of one card is a seam. The ridge inside the list is what
   *  divides them. */
  tabSelectOpen: {
    borderBottomLeftRadius: 0,
    borderBottomRightRadius: 0,
    borderBottomWidth: 0,
  },
  tabSelectLabel: { fontSize: 15, fontWeight: '700', color: theme.colors.textPrimary },
  tabSelectCount: { fontSize: 11, color: theme.colors.textTertiary, fontVariant: ['tabular-nums'] },
  /**
   * The window. Absolute, so the page's layout never hears about any of
   * this: the list takes no space, and opening it can never cost a layout
   * pass. `top` comes in measured off the header row — flush, no gap, it is
   * one card — and the height is the list's own, which is also the distance
   * the unveil travels in both directions.
   *
   * Inset here rather than on the list inside it, so the window's own edges
   * are the card's edges. (It ran full width when the list was a separate
   * floating card and needed its shadow let out sideways; one card casts no
   * shadow onto itself.)
   */
  tabMenuClip: {
    position: 'absolute',
    overflow: 'hidden',
    left: GUTTER_X,
    right: GUTTER_X,
    zIndex: 20,
    elevation: 20,
  },
  // THE BOTTOM HALF of the card: same fill, same outline, carrying the two
  // corners the header gave up. No top edge — the header is directly above
  // it and the seam inside is the line between them.
  tabMenu: {
    borderBottomLeftRadius: RADIUS,
    borderBottomRightRadius: RADIUS,
    paddingBottom: RIDGE_AIR,
    backgroundColor: theme.colors.inputBackground,
    borderWidth: StyleSheet.hairlineWidth,
    borderTopWidth: 0,
    borderColor: theme.colors.border,
  },
  // Mark's "margin top and bottom": the air that keeps the seam off the
  // header's text and off the first row.
  tabMenuSeam: { marginTop: RIDGE_AIR, marginBottom: RIDGE_AIR },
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
