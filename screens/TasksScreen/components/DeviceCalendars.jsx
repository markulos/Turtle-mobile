import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, AppState, Linking, Pressable, StyleSheet, Switch, Text, View } from 'react-native';
import Constants from 'expo-constants';
import { useTheme } from '../../../context/ThemeContext';
import { useServer } from '../../../context/ServerContext';
import { inkOn } from '../../../utils/accentColor';
import { tapHaptic } from '../../../utils/haptics';
import { hexColor } from '../../../utils/importedEvents';
import {
  MAX_CHOSEN, askCalendarAccess, calendarAccess, chooseDeviceCalendars, listDeviceCalendars,
  loadDeviceCalendarPrefs, syncDeviceCalendars,
} from '../../../services/deviceCalendars';

/**
 * DeviceCalendars: Settings, Calendar, "Calendars from this phone".
 *
 * Mark, 2026-12-16: let the app bring in what other calendars hold, starting
 * with the ones the phone already has.
 *
 * The phone's calendars are listed by account, each with a switch. A chosen
 * calendar's events are copied to the pond (read-only, for this person only),
 * and the planner reads them from there. The web planner does not draw them
 * yet, which is why the words on the page do not promise other devices.
 * Unchoosing one removes its copy.
 *
 * The system's permission question is asked from the button here and nowhere
 * else: never at launch, never by the sync. A choice is kept at once and sent
 * behind it (optimistic, like every other switch in Settings); the line under
 * the list says how the sending went.
 *
 * Self-contained, like CalendarPartners beside it: its heading and its body
 * come and go together. On a build of the app from before the calendar module
 * existed it draws nothing at all.
 */

const agoWords = (at, now = Date.now()) => {
  if (!at) return '';
  const minutes = Math.round((now - at) / 60000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  return `${Math.round(hours / 24)} d ago`;
};

/** The line under the list: what the last sending came to. Exported for its test. */
export function syncLine({ busy, result, prefs, chosenCount, now }) {
  if (busy) return 'Sending to your pond…';
  if (result && result.ok === false) {
    if (result.reason === 'no-access') return 'Calendar access is off, so nothing was sent.';
    return 'Could not reach your pond. It is sent the next time the app is opened.';
  }
  if (!chosenCount) return 'Nothing is brought in from this phone.';
  if (result && result.ok) return `${result.events} event${result.events === 1 ? '' : 's'} on your pond, from ${result.calendars} calendar${result.calendars === 1 ? '' : 's'}.`;
  if (prefs && prefs.lastError) return 'The last sending did not reach your pond. It is tried again when the app is opened.';
  if (prefs && prefs.lastSyncAt) return `Sent ${agoWords(prefs.lastSyncAt, now)}.`;
  return 'Not sent yet.';
}

export default function DeviceCalendars() {
  const { theme } = useTheme();
  const { api, isConnected } = useServer();
  const [access, setAccess] = useState(null);          // null while the first look is on its way
  const [calendars, setCalendars] = useState([]);
  const [chosen, setChosen] = useState([]);
  const [prefs, setPrefs] = useState(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);

  const look = useCallback(async () => {
    const [now, kept] = await Promise.all([calendarAccess(), loadDeviceCalendarPrefs()]);
    if (!alive.current) return;
    setAccess(now.status);
    setPrefs(kept);
    setChosen(kept.chosen);
    if (now.status === 'granted') {
      try {
        const list = await listDeviceCalendars();
        if (alive.current) setCalendars(list);
      } catch (_e) { /* the list stays as it was */ }
    }
  }, []);

  useEffect(() => { look(); }, [look]);
  // Back from the phone's Settings, where the permission may have been changed.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => { if (s === 'active') look(); });
    return () => sub?.remove?.();
  }, [look]);

  const send = useCallback(async () => {
    if (!isConnected) { setResult({ ok: false, reason: 'failed' }); return; }
    setBusy(true);
    const done = await syncDeviceCalendars(api, { deviceName: Constants.deviceName || '' });
    if (!alive.current) return;
    setBusy(false);
    setResult(done);
    setPrefs(await loadDeviceCalendarPrefs());
  }, [api, isConnected]);

  const allow = useCallback(async () => {
    const answer = await askCalendarAccess();
    if (!alive.current) return;
    setAccess(answer.status);
    if (answer.status === 'granted') look();
  }, [look]);

  const toggle = useCallback((id, on) => {
    setChosen((was) => {
      const next = on ? [...was.filter((x) => x !== id), id].slice(0, MAX_CHOSEN) : was.filter((x) => x !== id);
      // Kept at once, sent behind it.
      chooseDeviceCalendars(next).then(send);
      return next;
    });
  }, [send]);

  const groups = useMemo(() => {
    const by = new Map();
    for (const c of calendars) {
      const key = c.account || 'On this phone';
      if (!by.has(key)) by.set(key, []);
      by.get(key).push(c);
    }
    return [...by.entries()];
  }, [calendars]);

  const styles = useMemo(() => makeStyles(theme), [theme]);
  const accent = theme.colors.accent;

  // A build without the calendar module, or the first look still on its way: no row at all.
  if (access == null || access === 'unavailable') return null;

  return (
    <>
      <View style={styles.settingRow}>
        <View style={styles.settingInfo}>
          <Text style={styles.settingLabel}>Calendars from this phone</Text>
          <Text style={styles.settingDescription}>
            Show the calendars this phone already has (iCloud, Google, work) on your planner. Turtle keeps a read-only copy on your pond. Nothing is changed in those calendars.
          </Text>
        </View>
      </View>
      <View style={styles.body}>
        {access === 'undetermined' && (
          <Pressable
            style={({ pressed }) => [styles.key, { backgroundColor: accent }, pressed && styles.pressed]}
            onPressIn={() => tapHaptic()}
            onPress={allow}
            accessibilityRole="button"
            accessibilityLabel="Allow calendar access"
            testID="device-calendars-allow"
          >
            <Text style={[styles.keyText, { color: inkOn(accent) }]} numberOfLines={1}>Allow calendar access</Text>
          </Pressable>
        )}
        {access === 'denied' && (
          <>
            <Text style={styles.note}>Calendar access is off for Turtle. Turn it on in the phone's Settings to choose calendars.</Text>
            <Pressable
              style={({ pressed }) => [styles.key, styles.keyQuiet, pressed && styles.pressed]}
              onPressIn={() => tapHaptic()}
              onPress={() => { Linking.openSettings().catch(() => {}); }}
              accessibilityRole="button"
              accessibilityLabel="Open the phone's Settings"
              testID="device-calendars-settings"
            >
              <Text style={[styles.keyText, { color: theme.colors.textPrimary }]} numberOfLines={1}>Open Settings</Text>
            </Pressable>
          </>
        )}
        {access === 'granted' && (
          <>
            {groups.length === 0 && <Text style={styles.note}>This phone has no calendars.</Text>}
            {groups.map(([account, list], index) => (
              <View key={account}>
                <Text style={[styles.groupLabel, index > 0 && styles.groupLabelNext]} numberOfLines={1}>{account}</Text>
                {list.map((c) => {
                  const on = chosen.includes(c.id);
                  return (
                    <View key={c.id} style={styles.row}>
                      <View style={[styles.dot, { backgroundColor: hexColor(c.color) || theme.colors.textMuted }]} />
                      <Text style={styles.rowText} numberOfLines={1}>{c.name}</Text>
                      <Switch
                        value={on}
                        onValueChange={(next) => toggle(c.id, next)}
                        trackColor={{ false: theme.colors.surfaceElevated, true: accent }}
                        thumbColor={on ? inkOn(accent) : theme.colors.textTertiary}
                        testID={`device-calendar-${c.id}`}
                        accessibilityLabel={`${c.name}, ${account}, ${on ? 'shown' : 'not shown'}`}
                      />
                    </View>
                  );
                })}
              </View>
            ))}
            <View style={styles.statusRow}>
              {busy && <ActivityIndicator size="small" color={theme.colors.textMuted} style={styles.spinner} />}
              <Text style={styles.status} testID="device-calendars-status">
                {syncLine({ busy, result, prefs, chosenCount: chosen.length, now: Date.now() })}
              </Text>
            </View>
          </>
        )}
      </View>
    </>
  );
}

const makeStyles = (theme) =>
  StyleSheet.create({
    // The same row, info, label and description as SettingsScreen's own: this stands beside them.
    settingRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 8 },
    settingInfo: { flex: 1, flexShrink: 1, minWidth: 0, paddingRight: 12 },
    settingLabel: { fontSize: 16, fontWeight: '600', color: theme.colors.textPrimary, marginBottom: 2, flexShrink: 1 },
    settingDescription: { fontSize: 13, color: theme.colors.textTertiary, flexShrink: 1 },
    body: { paddingBottom: 12 },
    note: { fontSize: 13, color: theme.colors.textSecondary, marginBottom: 10, flexShrink: 1 },
    key: {
      alignSelf: 'flex-start', maxWidth: '100%', minHeight: 44, paddingHorizontal: 18, borderRadius: 22,
      alignItems: 'center', justifyContent: 'center', flexShrink: 1,
    },
    keyQuiet: { borderWidth: StyleSheet.hairlineWidth, borderColor: theme.colors.border },
    keyText: { fontSize: 15, fontWeight: '600', flexShrink: 1 },
    pressed: { opacity: 0.6 },
    groupLabel: {
      fontSize: 11, fontWeight: '700', letterSpacing: 0.4, textTransform: 'uppercase',
      color: theme.colors.textTertiary, marginBottom: 2,
    },
    groupLabelNext: { marginTop: 14 },
    row: { flexDirection: 'row', alignItems: 'center', minHeight: 44 },
    dot: { width: 10, height: 10, borderRadius: 5, marginRight: 10 },
    rowText: { flex: 1, flexShrink: 1, minWidth: 0, fontSize: 15, color: theme.colors.textPrimary, paddingRight: 12 },
    statusRow: { flexDirection: 'row', alignItems: 'center', marginTop: 10 },
    spinner: { marginRight: 8 },
    status: { flex: 1, flexShrink: 1, fontSize: 13, color: theme.colors.textTertiary },
  });
