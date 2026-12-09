import React, { useCallback, useEffect, useState } from 'react';
import { View, Text, TouchableOpacity, StyleSheet } from 'react-native';
import { useTheme } from '../../../context/ThemeContext';
import { useServer } from '../../../context/ServerContext';

/**
 * CalendarPartners — the WIND-DOWN of linking somebody else's calendar to yours.
 *
 * Mark, 2026-12-09: "under calendar can you phase out linking other calendars".
 * (The planner's desktop twin goes the same way later — it is queued, not done.)
 *
 * ── What "phase out" means here, and why it is not a delete ───────────────
 *
 * A partner link is a row on the SERVER (/api/shares, type 'all-tasks'), and
 * this component is the only place in the phone app that can delete one. So
 * ripping the whole block out would strand every link that already exists:
 * somebody else's tasks stay merged onto your calendar, your calendar stays
 * visible to them, and there is no longer a button anywhere that says stop.
 * Removing a feature must not take away the way out of it.
 *
 * So:
 *   • NO new links. The "Add a partner" button and its pond-member picker are
 *     gone, which is the whole of the phasing out — the feature can only
 *     shrink from here.
 *   • Existing links stay listed and stay removable, with the retirement said
 *     out loud so nobody wires their week around it.
 *   • With nothing left in either direction this renders NOTHING — heading
 *     included — so for everybody who never used it the row is simply absent
 *     from Settings › Calendar, and for anybody who unlinks their last one it
 *     disappears for good. `SettingsItem` is a bare fragment, so a null here
 *     leaves no empty row and no stray gap behind it.
 *
 * The heading lives in here rather than in SettingsScreen for exactly that
 * reason: the label and the list have to vanish together, and only this
 * component knows whether there is anything left.
 *
 *   partnersIn  = people whose ENTIRE calendar shows up on MINE (they shared
 *                 with me). Those tasks reach the feed through taskVisibility
 *                 and render with owner badges (multiUser).
 *   partnersOut = people who can see MY calendar (I shared out).
 *
 * Theme note: mobile has no accentPrimary — use accentInfo / primary.
 */
export default function CalendarPartners() {
  const { theme } = useTheme();
  const { api, isConnected } = useServer();
  const [partnersOut, setPartnersOut] = useState([]);
  const [partnersIn, setPartnersIn] = useState([]);

  const load = useCallback(() => {
    if (!isConnected) return undefined;
    let cancelled = false;
    api.get('/shares')
      .then((shares) => {
        if (cancelled) return;
        setPartnersOut(Array.isArray(shares?.partnersOut) ? shares.partnersOut : []);
        setPartnersIn(Array.isArray(shares?.partnersIn) ? shares.partnersIn : []);
      })
      .catch(() => { /* leave the lists as they are; nothing to offer anyway */ });
    return () => { cancelled = true; };
  }, [api, isConnected]);

  useEffect(() => load(), [load]);

  const removeShare = async (id) => {
    // Optimistic: drop it from whichever list it's in, reconcile on failure.
    setPartnersOut((p) => p.filter((x) => x.id !== id));
    setPartnersIn((p) => p.filter((x) => x.id !== id));
    try {
      await api.delete(`/shares/${id}`);
    } catch (e) {
      load();
    }
  };

  const accent = theme.colors.accentInfo || theme.colors.primary || '#0a84ff';
  const styles = makeStyles(theme, accent);
  const initials = (label) => ((label || '?').match(/\b\w/g) || ['?']).slice(0, 2).join('').toUpperCase();

  // Nothing linked — including while the first load is still in flight, so the
  // heading never flashes up only to remove itself a moment later.
  if (partnersIn.length === 0 && partnersOut.length === 0) return null;

  const row = (id, name, action) => (
    <View key={id} style={styles.row}>
      <View style={styles.avatar}><Text style={styles.avatarText}>{initials(name)}</Text></View>
      <Text style={styles.rowText} numberOfLines={1}>{name}</Text>
      <TouchableOpacity onPress={() => removeShare(id)} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
        <Text style={styles.removeText}>{action}</Text>
      </TouchableOpacity>
    </View>
  );

  return (
    <>
      <View style={styles.settingRow}>
        <View style={styles.settingInfo}>
          <Text style={styles.settingLabel}>Linked calendars</Text>
          <Text style={styles.settingDescription}>
            Being retired — no new links. The ones you already have still work, and you can unlink them here.
          </Text>
        </View>
      </View>
      {/* The sub-body sits one step in from the label, matching the other
          Calendar settings that carry a control under their row. */}
      <View style={styles.body}>
        {partnersIn.length > 0 && (
          <>
            <Text style={styles.groupLabel}>On my calendar</Text>
            {partnersIn.map((p) => row(p.id, p.fromName, 'Hide'))}
          </>
        )}
        {partnersOut.length > 0 && (
          <>
            <Text style={[styles.groupLabel, partnersIn.length > 0 && styles.groupLabelSecond]}>
              Sharing my calendar with
            </Text>
            {partnersOut.map((p) => row(p.id, p.withName, 'Stop'))}
          </>
        )}
      </View>
    </>
  );
}

const makeStyles = (theme, accent) =>
  StyleSheet.create({
    // Matches SettingsScreen's own settingRow / settingInfo / settingLabel /
    // settingDescription, because this row stands beside them in the section.
    settingRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 8 },
    // STYLE-RULES §2: the text column shrinks and wraps; it never pushes the
    // row wider than the card.
    settingInfo: { flex: 1, flexShrink: 1, minWidth: 0, paddingRight: 12 },
    settingLabel: { fontSize: 16, fontWeight: '600', color: theme.colors.textPrimary, marginBottom: 2, flexShrink: 1 },
    settingDescription: { fontSize: 13, color: theme.colors.textTertiary, flexShrink: 1 },
    body: { paddingHorizontal: 16, paddingBottom: 16, marginTop: -6 },
    groupLabel: {
      fontSize: 11, fontWeight: '700', letterSpacing: 0.4, textTransform: 'uppercase',
      color: theme.colors.textTertiary, marginBottom: 6,
    },
    groupLabelSecond: { marginTop: 14 },
    row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 8 },
    avatar: { width: 30, height: 30, borderRadius: 15, backgroundColor: accent + '33', alignItems: 'center', justifyContent: 'center' },
    // The INITIALS, which sit on a 20% wash of the accent over the page —
    // two shades of one hue, and for a pale highlight both of them cream.
    // accentInk is measured against the page and holds above 3:1 on a wash
    // this light (swept in accentColor.test). STYLE-RULES §10.
    avatarText: { fontSize: 12, fontWeight: '700', color: theme.colors.accentInk },
    rowText: { flex: 1, fontSize: 15, color: theme.colors.textPrimary },
    removeText: { fontSize: 13, fontWeight: '600', color: theme.colors.textTertiary },
  });
