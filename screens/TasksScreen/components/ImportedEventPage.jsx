/**
 * ImportedEventPage: an event from another calendar, to read.
 *
 * Such an event is a copy (utils/importedEvents): the calendar it came from
 * is the truth, so this page offers nothing that would change it. No edit, no
 * tick, no delete, no timer. It says what, when, where and which calendar,
 * and the one thing it can do is open the event's link.
 *
 * An in-tree `EdgeSwipePage overlay`, like every other pushed page.
 */
import React from 'react';
import { Linking, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import EdgeSwipePage from '../../TurtleScreen/components/EdgeSwipePage';
import { dockOccupied, panelTopInset } from '../../../components/tabBarLayout';
import { useDockInset } from '../../../utils/focusChromeShare';
import { tapHaptic } from '../../../utils/haptics';
import { insetRule } from '../../../utils/surfaceDepth';
import { SCROLL_INDICATOR } from '../../../utils/scrollIndicator';
import { importedFromWords, importedWhen } from '../../../utils/importedEvents';

/** Only a web address is opened: the field can hold any text a calendar was given. */
export const openableUrl = (url) => (typeof url === 'string' && /^https?:\/\//i.test(url) ? url : '');

function Line({ icon, children, c }) {
  return (
    <View style={styles.line}>
      <Icon name={icon} size={18} color={c.textTertiary} style={styles.lineIcon} />
      <View style={styles.lineBody}>{children}</View>
    </View>
  );
}

export default function ImportedEventPage({ item, visible, onClose, theme, insets, use24h = false }) {
  const dockInset = useDockInset();
  const c = theme.colors;
  const about = item && item.meta && item.meta.imported;
  const color = (item && item.meta && item.meta.color) || c.accentInk || c.textSecondary;
  const url = openableUrl(about && about.url);
  return (
    <EdgeSwipePage overlay visible={visible} onClose={onClose}>
      <View style={[styles.page, { backgroundColor: c.background }]}>
        <View style={[styles.header, { paddingTop: panelTopInset(insets ? insets.top : 0) }]}>
          <Pressable onPress={onClose} hitSlop={12} accessibilityRole="button" accessibilityLabel="Back" testID="imported-event-back">
            <Icon name="chevron-left" size={28} color={c.textPrimary} />
          </Pressable>
          <Text style={[styles.heading, { color: c.textPrimary }]} numberOfLines={1}>Event</Text>
        </View>
        <View style={insetRule(theme)} />
        {about ? (
          <ScrollView
            {...SCROLL_INDICATOR}
            contentContainerStyle={[styles.body, { paddingBottom: dockOccupied(dockInset) + 24 }]}
          >
            <View style={styles.titleRow}>
              <View style={[styles.bar, { backgroundColor: color }]} />
              <Text style={[styles.title, { color: c.textPrimary }]} testID="imported-event-title">{item.title}</Text>
            </View>
            <Line icon="clock-outline" c={c}>
              <Text style={[styles.text, { color: c.textPrimary }]}>{importedWhen(item, use24h)}</Text>
            </Line>
            {about.location ? (
              <Line icon="map-marker-outline" c={c}>
                <Text style={[styles.text, { color: c.textPrimary }]}>{about.location}</Text>
              </Line>
            ) : null}
            {url ? (
              <Line icon="link-variant" c={c}>
                <Pressable
                  onPressIn={() => tapHaptic()}
                  onPress={() => { Linking.openURL(url).catch(() => {}); }}
                  style={({ pressed }) => [styles.link, pressed && styles.pressed]}
                  hitSlop={8}
                  accessibilityRole="link"
                  accessibilityLabel="Open the event's link"
                  testID="imported-event-link"
                >
                  <Text style={[styles.text, { color: c.accentInk || c.textPrimary }]} numberOfLines={2}>{url}</Text>
                </Pressable>
              </Line>
            ) : null}
            {about.notes ? (
              <Line icon="text" c={c}>
                <Text style={[styles.text, { color: c.textSecondary }]}>{about.notes}</Text>
              </Line>
            ) : null}
            <View style={[insetRule(theme), styles.rule]} />
            <Line icon="calendar-import" c={c}>
              <Text style={[styles.text, { color: c.textSecondary }]}>{importedFromWords(item)}</Text>
              <Text style={[styles.hint, { color: c.textTertiary }]}>
                Turtle shows a copy. To change this event, change it in that calendar.
              </Text>
            </Line>
          </ScrollView>
        ) : null}
      </View>
    </EdgeSwipePage>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12, paddingBottom: 10 },
  heading: { flex: 1, minWidth: 0, fontSize: 17, fontWeight: '700' },
  body: { paddingHorizontal: 18, paddingTop: 18 },
  titleRow: { flexDirection: 'row', alignItems: 'stretch', marginBottom: 18 },
  bar: { width: 4, borderRadius: 2, marginRight: 12 },
  title: { flex: 1, flexShrink: 1, minWidth: 0, fontSize: 22, fontWeight: '700' },
  line: { flexDirection: 'row', alignItems: 'flex-start', marginBottom: 14 },
  lineIcon: { marginRight: 12, marginTop: 1 },
  lineBody: { flex: 1, flexShrink: 1, minWidth: 0 },
  text: { fontSize: 15, flexShrink: 1 },
  hint: { fontSize: 13, marginTop: 4, flexShrink: 1 },
  link: { minHeight: 44, justifyContent: 'center' },
  pressed: { opacity: 0.6 },
  rule: { marginVertical: 6, marginBottom: 18 },
});
