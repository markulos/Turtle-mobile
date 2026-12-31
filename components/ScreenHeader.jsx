import React, { memo, useCallback, useEffect, useRef, useState } from 'react';
import { Animated, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useTheme } from '../context/ThemeContext';
import { insetRule } from '../utils/surfaceDepth';
import { bringBarOut } from '../utils/dockBar';
import { tapHaptic } from '../utils/haptics';
import {
  HEADER_PAD_X, HEADER_RULE_H, HEADER_TABS_GAP, HEADER_TABS_H, HEADER_TITLE_H,
  SCREEN_HEADER_H, SCREEN_TITLE,
} from '../utils/headerType';
import DownWash from './DownWash';

/**
 * ScreenHeader — the top of every page that has tabs (Planner, Notes, Library).
 *
 * The rules are STYLE-RULES §4b. In short: the page's name in bold; what it is
 * narrowed to beside it, light, and that is the key that changes it; keys on
 * the right; tabs from the left edge, each an icon and a word; one line.
 *
 * It is SCREEN_HEADER_H tall, always. Nothing that loads, fails or is switched
 * on may change that, because everything below hangs from it.
 *
 * The caller pads the safe area, and draws <HeaderTint /> behind.
 */

/** A key on the title row. Lit = it is doing something right now. */
function HeaderKey({ icon, onPress, label, lit = false, badge = 0, testID, style }) {
  const { theme } = useTheme();
  const c = theme.colors;
  return (
    <TouchableOpacity
      style={[styles.key, lit && { backgroundColor: c.textPrimary }, style]}
      onPressIn={() => tapHaptic()}
      onPress={onPress}
      activeOpacity={0.6}
      // 36 drawn, 44 across and the whole row tall to touch. Never more than 4
      // sideways: two keys whose targets overlap is a tap that goes to the
      // wrong one.
      hitSlop={KEY_SLOP}
      accessibilityRole="button"
      accessibilityState={{ selected: lit }}
      accessibilityLabel={label}
      testID={testID}
    >
      <Icon name={icon} size={20} color={lit ? c.background : c.textSecondary} />
      {badge > 0 && (
        <View style={[styles.badge, { backgroundColor: c.accentError }]}>
          <Text style={styles.badgeText}>{badge}</Text>
        </View>
      )}
    </TouchableOpacity>
  );
}

/**
 * What the page is narrowed to. At rest ("All") it is light type and a chevron.
 * Narrowed, it wears a pill, in the board's own colour when it has one: a page
 * that is hiding things has to look different from one that is not.
 */
function Scope({ label, narrowed, ink }) {
  const { theme } = useTheme();
  const c = theme.colors;
  return (
    <View
      style={[
        styles.scope,
        narrowed && styles.scopePill,
        narrowed && (ink
          ? { backgroundColor: `${ink}1A`, borderColor: `${ink}66` }
          : { backgroundColor: c.surfaceElevated, borderColor: c.border }),
      ]}
    >
      <Text
        style={[
          styles.scopeText,
          { color: c.textSecondary },
          narrowed && { fontWeight: '400', color: ink || c.textPrimary },
        ]}
        numberOfLines={1}
      >
        {narrowed ? label : `• ${label}`}
      </Text>
      <Icon name="chevron-down" size={17} color={(narrowed && ink) || c.textTertiary} />
    </View>
  );
}

/**
 * The tabs. The bar and the two weights of each label ride the pager's own
 * offset on the native thread, so they follow the finger through a swipe.
 *
 * Its measuring is its own state on purpose. It used to live in the screens,
 * and the first layout of a label redrew a whole gallery.
 */
export const HeaderTabs = memo(function HeaderTabs({
  tabs, active, onSelect, scrollX, pageWidth, disabled = false, testID,
}) {
  const { theme } = useTheme();
  const c = theme.colors;
  const [boxes, setBoxes] = useState({});
  const [rowW, setRowW] = useState(0);
  const rowRef = useRef(null);

  const measure = useCallback((key, x, w) => {
    const nx = Math.round(x);
    const nw = Math.round(w);
    if (!nw) return;
    // onLayout fires on every re-measure (rotation, text size); without the
    // no-op guard this would loop.
    setBoxes((prev) => {
      const cur = prev[key];
      if (cur && cur.x === nx && cur.width === nw) return prev;
      return { ...prev, [key]: { x: nx, width: nw } };
    });
  }, []);

  const measured = tabs.every((t) => boxes[t.key]);
  const at = tabs.map((t, i) => boxes[t.key] || { x: HEADER_PAD_X + i * 104, width: 74 });
  // From the list of tabs, never written out: a hand-listed range parks the bar
  // under the wrong word the day a tab is added.
  const stops = tabs.map((_, i) => i * (pageWidth || 1));
  const track = (pick) => scrollX.interpolate({
    inputRange: stops, outputRange: at.map(pick), extrapolate: 'clamp',
  });

  // Only a row wider than the phone may scroll (large text, a narrow phone).
  const last = at[at.length - 1];
  const overflows = measured && rowW > 0 && last.x + last.width + HEADER_PAD_X > rowW;
  const box = boxes[active];
  useEffect(() => {
    if (!box || !rowW) return;
    const right = box.x + box.width + HEADER_PAD_X;
    rowRef.current?.scrollTo({ x: overflows ? Math.max(0, right - rowW) : 0, animated: true });
  }, [box, rowW, overflows]);

  return (
    <ScrollView
      ref={rowRef}
      horizontal
      scrollEnabled={overflows}
      showsHorizontalScrollIndicator={false}
      onLayout={(e) => setRowW(Math.round(e.nativeEvent.layout.width))}
      style={[styles.tabs, disabled && styles.tabsOff]}
      contentContainerStyle={styles.tabTrack}
      keyboardShouldPersistTaps="handled"
      accessibilityRole="tablist"
      testID={testID}
    >
      {/* One point wide and SCALED to the live tab, from its left edge. Both
          ends of the move are transforms, which is what keeps it native. Square
          ends: scaleX smears a rounded cap into a lens. Not drawn until every
          tab has been measured, so it never starts under the wrong word. */}
      <Animated.View
        pointerEvents="none"
        style={[
          styles.bar,
          {
            backgroundColor: c.accent || c.accentInfo,
            opacity: measured ? 1 : 0,
            transform: [
              { translateX: track((b) => b.x) },
              { scaleX: track((b) => b.width) },
            ],
          },
        ]}
      />
      {tabs.map((tab, i) => {
        const inputRange = [(i - 1) * pageWidth, i * pageWidth, (i + 1) * pageWidth];
        const fade = (outputRange) => scrollX.interpolate({ inputRange, outputRange, extrapolate: 'clamp' });
        const ink = { color: c.textPrimary };
        return (
          <TouchableOpacity
            key={tab.key}
            // The TAB is measured, icon and all: the bar underlines the whole.
            onLayout={(e) => measure(tab.key, e.nativeEvent.layout.x, e.nativeEvent.layout.width)}
            style={[styles.tab, i === tabs.length - 1 && styles.tabLast]}
            hitSlop={TAB_SLOP}
            onPressIn={() => tapHaptic()}
            onPress={() => onSelect(tab.key)}
            disabled={disabled}
            activeOpacity={0.6}
            accessibilityRole="tab"
            accessibilityState={{ selected: active === tab.key, disabled }}
            accessibilityLabel={tab.accessibilityLabel || tab.label}
            testID={tab.testID}
          >
            {/* Two copies, cross-faded: opacity rides the native driver and a
                colour does not. The bold one is absolute, so the tab keeps the
                width of the other and does not twitch as the weight changes. */}
            <Animated.View style={[styles.tabRow, styles.tabRowOn, { opacity: fade([0, 1, 0]) }]}>
              <Icon name={tab.icon} size={13} color={c.textPrimary} />
              <Text style={[styles.tabText, styles.tabTextOn, ink]} numberOfLines={1}>{tab.label}</Text>
            </Animated.View>
            <Animated.View style={[styles.tabRow, { opacity: fade([0.6, 0, 0.6]) }]}>
              <Icon name={tab.icon} size={13} color={c.textPrimary} />
              <Text style={[styles.tabText, ink]} numberOfLines={1}>{tab.label}</Text>
            </Animated.View>
          </TouchableOpacity>
        );
      })}
    </ScrollView>
  );
});

/** The faint green at the very top of these pages. Gone by the header's line,
    so nothing below ever has to match it. */
export const HeaderTint = memo(function HeaderTint() {
  const { isDark } = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <DownWash
      colors={isDark ? TINT_DARK : TINT_LIGHT}
      style={{ height: insets.top + SCREEN_HEADER_H }}
    />
  );
});

export default function ScreenHeader({
  title,
  // { label, narrowed, ink, onPress, accessibilityLabel, testID }
  scope = null,
  count = null, countTestID,
  // Keys, as props for HeaderKey. `back` sits before the name.
  back = null, keys = [],
  // Props for HeaderTabs.
  tabs, active, onSelectTab, scrollX, pageWidth, tabsDisabled = false, tabsTestID,
  testID,
}) {
  const { theme } = useTheme();
  const c = theme.colors;
  // Another page beside this one: it starts with the music bar out, like the header.
  useEffect(() => { bringBarOut(); }, [active]);
  const name = (
    <Text
      style={[styles.name, { color: c.textPrimary }]}
      numberOfLines={1}
      accessibilityRole={scope ? undefined : 'header'}
    >
      {title}
    </Text>
  );
  return (
    <View style={styles.header} testID={testID}>
      <View style={styles.titleRow}>
        {back ? <HeaderKey {...back} style={styles.back} /> : null}
        {scope ? (
          <TouchableOpacity
            style={styles.nameKey}
            onPressIn={() => tapHaptic()}
            onPress={scope.onPress}
            activeOpacity={0.6}
            hitSlop={NAME_SLOP}
            accessibilityRole="button"
            accessibilityLabel={scope.accessibilityLabel}
            testID={scope.testID}
          >
            {name}
            <Scope {...scope} />
          </TouchableOpacity>
        ) : name}
        {count != null && (
          <Text style={[styles.count, { color: c.textSecondary }]} testID={countTestID}>{count}</Text>
        )}
        <View style={styles.spacer} />
        {keys.map((key) => <HeaderKey key={key.icon} {...key} />)}
      </View>
      <HeaderTabs
        tabs={tabs}
        active={active}
        onSelect={onSelectTab}
        scrollX={scrollX}
        pageWidth={pageWidth}
        disabled={tabsDisabled}
        testID={tabsTestID}
      />
      <View style={styles.ruleBox}><View style={insetRule(theme)} /></View>
    </View>
  );
}

const TINT_LIGHT = ['rgba(34,197,94,0.06)', 'rgba(34,197,94,0.02)', 'rgba(34,197,94,0)'];
const TINT_DARK = ['rgba(74,222,128,0.06)', 'rgba(74,222,128,0.02)', 'rgba(74,222,128,0)'];

const KEY = 36;
const TAB_GAP = 30;
const KEY_SLOP = { top: 8, bottom: 8, left: 4, right: 4 };
const NAME_SLOP = { top: 12, bottom: 12, left: 8, right: 4 };
const TAB_SLOP = { left: TAB_GAP / 2, right: TAB_GAP / 2 };

const styles = StyleSheet.create({
  header: { height: SCREEN_HEADER_H },
  titleRow: {
    height: HEADER_TITLE_H,
    paddingHorizontal: HEADER_PAD_X,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  // Shrinks rather than fills: a long board name gives way before a key does.
  nameKey: { flexShrink: 1, flexDirection: 'row', alignItems: 'center', gap: 5 },
  // The name itself never gives way; there is nothing in it to cut.
  name: { ...SCREEN_TITLE, fontWeight: '700', flexShrink: 0 },
  scope: { flexShrink: 1, flexDirection: 'row', alignItems: 'center', gap: 2 },
  scopePill: {
    marginLeft: 3,
    paddingLeft: 10,
    paddingRight: 6,
    paddingVertical: 2,
    borderRadius: 11,
    borderWidth: StyleSheet.hairlineWidth,
  },
  scopeText: { ...SCREEN_TITLE, fontWeight: '200', flexShrink: 1 },
  count: { fontSize: 14, fontWeight: '500', fontVariant: ['tabular-nums'] },
  spacer: { flexGrow: 1, flexShrink: 0, flexBasis: 0 },
  key: { width: KEY, height: KEY, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  // Its glyph, not its box, stands on the page's margin.
  back: { marginLeft: -8 },
  badge: {
    position: 'absolute',
    top: -2,
    right: -2,
    minWidth: 16,
    height: 16,
    borderRadius: 9,
    paddingHorizontal: 3,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeText: { color: '#FFFFFF', fontSize: 10, fontWeight: 'bold' },
  // flexGrow 0: a horizontal ScrollView takes a column's free height otherwise.
  tabs: { height: HEADER_TABS_H, flexGrow: 0 },
  tabsOff: { opacity: 0.4 },
  tabTrack: { height: HEADER_TABS_H, paddingHorizontal: HEADER_PAD_X, flexDirection: 'row' },
  // left 0: a tab's measured x already counts the row's own padding.
  bar: { position: 'absolute', left: 0, bottom: HEADER_TABS_GAP, width: 1, height: 2.5, transformOrigin: 'left' },
  tab: { justifyContent: 'center', alignItems: 'center', paddingBottom: HEADER_TABS_GAP, marginRight: TAB_GAP },
  tabLast: { marginRight: 0 },
  // Much tighter than the gap between tabs, or the eye counts icons and words.
  tabRow: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  tabRowOn: { position: 'absolute', top: 0, bottom: HEADER_TABS_GAP },
  tabText: { fontSize: 13, letterSpacing: 0, fontWeight: '500' },
  tabTextOn: { fontWeight: '700' },
  // The dark line is one point and the light one two; the box is always two.
  ruleBox: { height: HEADER_RULE_H, justifyContent: 'flex-end' },
});
