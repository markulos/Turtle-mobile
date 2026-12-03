/**
 * Settings → Analytics.
 *
 * Mark, 2026-12-02: "have the analytics tab in the mobile app for the owner
 * account like in the web/desktop and report any suspicious activity".
 *
 * The web's tab (settings/SecurityAnalyticsPanel.tsx) is the reference, and
 * this follows its order, its wording and — through utils/securityLog, a port
 * of the same module — its arithmetic. A phone that disagrees with the
 * browser about how many times somebody was refused is worse than a phone
 * with no panel at all.
 *
 * One thing is NEW here and is the second half of the ask: the report at the
 * top. The web tab shows the log and leaves the reading to the owner; the
 * reason a log like that stops being read is that it looks the same on a
 * quiet week as on a bad one. `utils/suspicion` reduces the same payload to
 * the sentences worth waking somebody for, and says "nothing out of the
 * ordinary" when there is genuinely nothing.
 *
 * The order the owner asks it in:
 *   1. Is anything wrong?                    ← the report
 *   2. How much happened, and how much was refused.
 *   3. Where it came from — this machine, the tailnet, the open internet.
 *   4. When I signed in, from what device, and from where.
 *   5. What touched the VAULT.
 *
 * ── What the vault card can and cannot say ───────────────────────────────
 * The master password is verified on the client; the pond only ever holds
 * ciphertext. So there is no server-side record of a wrong master password
 * and the card must not imply one exists. What it shows is what the server
 * really took part in: the ciphertext read, the ciphertext replaced, and the
 * phone-approval handshake. That caveat is on screen, not just here.
 *
 * Owner-only. requireOwner answers 403 and the TAB is already hidden for
 * anyone else; this renders nothing in that case as the belt to that braces.
 * Nothing is fetched until the tab is opened (`enabled`), so the common case
 * — somebody changing their accent colour — costs the pond nothing.
 */
import React, { useMemo, useState } from 'react';
import {
  View, Text, TouchableOpacity, ActivityIndicator, StyleSheet, ScrollView,
} from 'react-native';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import { depth } from '../utils/surfaceDepth';
import { useTheme } from '../context/ThemeContext';
import { tapHaptic } from '../utils/haptics';
import { scrollIndicator } from '../utils/scrollIndicator';
import { useAuthAttempts } from '../utils/useAuthAttempts';
import {
  RANGES, ago, buildSecurityView, cappedCount, deviceFromUserAgent,
  originLabel, outcomeTotals, placeLabel, vaultEventCount, vaultLabel,
  vaultRecordingKnown,
} from '../utils/securityLog';
import { findSuspicious, suspicionSummary } from '../utils/suspicion';

/** The three tones the report wears. Resolved against the theme at render. */
const toneColor = (theme, tone) => ({
  high: theme.colors.accentError,
  medium: theme.colors.accentWarning,
  low: theme.colors.textSecondary,
  clear: theme.colors.accentSuccess,
  partial: theme.colors.accentWarning,
}[tone] || theme.colors.textSecondary);

const toneIcon = (tone) => ({
  high: 'alert-octagon',
  medium: 'alert',
  low: 'information-outline',
  clear: 'shield-check',
  partial: 'shield-alert-outline',
}[tone] || 'information-outline');

/** A figure and what it is. The same shape the web tab's Stat has. */
function Stat({ label, value, color, styles }) {
  return (
    <View style={styles.stat}>
      <Text style={[styles.statValue, color ? { color } : null]}>{value}</Text>
      <Text style={styles.statLabel} numberOfLines={2}>{label}</Text>
    </View>
  );
}

function Card({ icon, title, note, children, theme, styles }) {
  return (
    <View style={styles.card}>
      <View style={styles.cardHead}>
        <Icon name={icon} size={16} color={theme.colors.accentInk} />
        <Text style={styles.cardTitle}>{title}</Text>
      </View>
      {!!note && <Text style={styles.note}>{note}</Text>}
      {children}
    </View>
  );
}

/** An empty list says what empty MEANS here, never just nothing. */
function Empty({ text, styles }) {
  return <Text style={styles.empty}>{text}</Text>;
}

export default function SecurityAnalyticsPanel({ enabled = true }) {
  const { theme } = useTheme();
  const styles = useMemo(() => createStyles(theme), [theme]);
  const [rangeIdx, setRangeIdx] = useState(2); // 30 days, like the web default
  const range = RANGES[rangeIdx];
  const { data, forbidden, busy, loaded, reload } = useAuthAttempts(range.ms, { enabled });

  const view = useMemo(() => buildSecurityView(data), [data]);
  const findings = useMemo(() => findSuspicious(data, view), [data, view]);
  const vaultKnown = vaultRecordingKnown(view);
  const summary = useMemo(
    () => suspicionSummary(findings, { rangeLabel: range.label, complete: vaultKnown }),
    [findings, range.label, vaultKnown],
  );

  if (!enabled) return null;
  // Not the owner's pond: the tab is already gone, and a deep link that
  // arrives before the role does lands on nothing rather than on an error.
  if (forbidden) return null;
  if (!loaded) {
    return (
      <View style={styles.loading}>
        <ActivityIndicator size="small" color={theme.colors.accentInk} />
      </View>
    );
  }

  const { ok, failed } = outcomeTotals(data);
  const vaultEvents = vaultEventCount(view);
  const originTotal = view.byOrigin.reduce((n, o) => n + o.attempts, 0);
  // A number computed from the capped page is "in the last 200 events", not
  // "in the last 30 days". Never present one as a total without this.
  const pageCaveat = (key) => (view.derived.has(key)
    ? 'Counted from the most recent events — this pond does not total it yet.'
    : null);

  return (
    <View style={styles.wrap}>
      {/* ── THE WINDOW ────────────────────────────────────────────── */}
      <View style={styles.rangeRow}>
        {RANGES.map((r, i) => (
          <TouchableOpacity
            key={r.label}
            onPress={() => { tapHaptic(); setRangeIdx(i); }}
            style={[styles.rangeChip, i === rangeIdx && styles.rangeChipOn]}
            accessibilityRole="button"
            accessibilityState={{ selected: i === rangeIdx }}
            testID={`analytics-range-${r.label}`}
          >
            <Text style={[styles.rangeText, i === rangeIdx && styles.rangeTextOn]}>{r.label}</Text>
          </TouchableOpacity>
        ))}
        <View style={{ flex: 1 }} />
        <TouchableOpacity
          onPress={() => { tapHaptic(); reload(); }}
          hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
          accessibilityRole="button"
          accessibilityLabel="Refresh"
          testID="analytics-refresh"
        >
          {busy
            ? <ActivityIndicator size="small" color={theme.colors.accentInk} />
            : <Icon name="refresh" size={18} color={theme.colors.textSecondary} />}
        </TouchableOpacity>
      </View>

      {/* ── 1. IS ANYTHING WRONG ──────────────────────────────────── */}
      <View style={[styles.verdict, { borderColor: `${toneColor(theme, summary.tone)}55`, backgroundColor: `${toneColor(theme, summary.tone)}14` }]}>
        <Icon name={toneIcon(summary.tone)} size={18} color={toneColor(theme, summary.tone)} />
        <Text style={[styles.verdictText, { color: toneColor(theme, summary.tone) }]} testID="analytics-verdict">
          {summary.text}
        </Text>
      </View>

      {findings.map((f) => (
        <View key={f.id} style={[styles.finding, { borderLeftColor: toneColor(theme, f.severity) }]} testID={`analytics-finding-${f.id}`}>
          <View style={styles.findingHead}>
            <Text style={[styles.findingTitle, { color: toneColor(theme, f.severity) }]}>{f.title}</Text>
            {!!f.at && <Text style={styles.findingAgo}>{ago(f.at)}</Text>}
          </View>
          <Text style={styles.findingDetail}>{f.detail}</Text>
        </View>
      ))}

      {/* ── 2. HOW MUCH, AND HOW MUCH REFUSED ─────────────────────── */}
      <Card icon="shield-check" title="At the door" theme={theme} styles={styles}>
        <View style={styles.statRow}>
          <Stat label="events" value={String(data?.total ?? 0)} styles={styles} />
          <Stat label="let in" value={String(ok)} color={theme.colors.accentSuccess} styles={styles} />
          <Stat label="refused" value={String(failed)} color={failed > 0 ? theme.colors.accentError : undefined} styles={styles} />
        </View>
      </Card>

      {/* ── 3. WHERE FROM ─────────────────────────────────────────── */}
      <Card icon="map-marker-outline" title="Where from" note={pageCaveat('byOrigin')} theme={theme} styles={styles}>
        {view.byOrigin.length === 0 ? (
          <Empty text="Nothing has reached this pond in this window." styles={styles} />
        ) : view.byOrigin.map((o) => (
          <View key={o.ip_kind} style={styles.row}>
            <Text style={styles.rowTitle} numberOfLines={1}>{originLabel(o.ip_kind)}</Text>
            <View style={styles.bar}>
              <View style={[styles.barFill, {
                width: `${originTotal ? Math.max(2, (o.attempts / originTotal) * 100) : 0}%`,
                backgroundColor: o.failed > 0 ? theme.colors.accentWarning : theme.colors.accentInk,
              }]}
              />
            </View>
            <Text style={styles.rowMeta}>{o.attempts}</Text>
          </View>
        ))}
      </Card>

      {/* ── 4. SIGN-INS ───────────────────────────────────────────── */}
      <Card
        icon="login"
        title={`Signed in · ${cappedCount(view.logins.length)}`}
        note={pageCaveat('logins')}
        theme={theme}
        styles={styles}
      >
        {view.logins.length === 0 ? (
          <Empty text="No successful sign-ins in this window." styles={styles} />
        ) : view.logins.slice(0, 8).map((l) => (
          <View key={l.id} style={styles.logRow}>
            <Text style={styles.rowTitle} numberOfLines={1}>{deviceFromUserAgent(l.user_agent)}</Text>
            <Text style={styles.rowSub} numberOfLines={1}>
              {[originLabel(l.ip_kind), placeLabel(l), l.ip].filter(Boolean).join(' · ')}
            </Text>
            <Text style={styles.rowAgo}>{ago(l.at)}</Text>
          </View>
        ))}
      </Card>

      {/* ── 5. THE VAULT ──────────────────────────────────────────── */}
      <Card
        icon="lock-outline"
        title={`The vault · ${vaultKnown ? vaultEvents : '—'}`}
        /**
         * Two different notes, and the difference is the point. An
         * unrecorded vault has not been CLEARED; it has not been looked at,
         * and an empty card would be the most reassuring possible rendering
         * of "I have no idea".
         */
        note={vaultKnown
          ? 'A wrong master password cannot appear here: it is checked on your device and the pond only ever holds the encrypted blob.'
          : 'This pond is not recording vault access yet. Restart it to start — until then this card can say nothing either way.'}
        theme={theme}
        styles={styles}
      >
        {!vaultKnown ? null : view.vaultByKind.length === 0 ? (
          <Empty text="Nothing has touched your passwords in this window." styles={styles} />
        ) : (
          <>
            {view.vaultByKind.map((k) => (
              <View key={k.kind} style={styles.row}>
                <Text style={styles.rowTitle} numberOfLines={1}>{vaultLabel(k.kind)}</Text>
                <View style={{ flex: 1 }} />
                <Text style={styles.rowMeta}>{k.n}</Text>
              </View>
            ))}
            {view.vaultRecent.slice(0, 5).map((r) => (
              <View key={r.id} style={styles.logRow}>
                <Text style={styles.rowSub} numberOfLines={1}>
                  {[vaultLabel(r.kind), originLabel(r.ip_kind), r.outcome !== 'ok' ? r.outcome : null]
                    .filter(Boolean).join(' · ')}
                </Text>
                <Text style={styles.rowAgo}>{ago(r.at)}</Text>
              </View>
            ))}
          </>
        )}
      </Card>

      {/* ── THE RAW ROWS ──────────────────────────────────────────── */}
      <Card icon="format-list-bulleted" title="Door log" theme={theme} styles={styles}>
        {(data?.recent || []).length === 0 ? (
          <Empty text="Nothing recorded in this window." styles={styles} />
        ) : (
          <ScrollView {...scrollIndicator()} style={styles.logScroll} nestedScrollEnabled>
            {(data?.recent || []).slice(0, 50).map((a) => (
              <View key={a.id} style={styles.logRow}>
                <View style={styles.logTop}>
                  <Icon
                    name={a.outcome === 'ok' ? 'check-circle-outline' : 'close-circle-outline'}
                    size={13}
                    color={a.outcome === 'ok' ? theme.colors.accentSuccess : theme.colors.accentError}
                  />
                  <Text style={styles.rowTitle} numberOfLines={1}>{a.kind}</Text>
                  <Text style={styles.rowAgo}>{ago(a.at)}</Text>
                </View>
                <Text style={styles.rowSub} numberOfLines={1}>
                  {[originLabel(a.ip_kind), a.ip, placeLabel(a), a.identifier, a.reason]
                    .filter(Boolean).join(' · ')}
                </Text>
              </View>
            ))}
          </ScrollView>
        )}
      </Card>
    </View>
  );
}

const createStyles = (theme) => StyleSheet.create({
  wrap: { gap: 10 },
  loading: { paddingVertical: 24, alignItems: 'center' },

  rangeRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  rangeChip: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface,
  },
  rangeChipOn: {
    backgroundColor: `${theme.colors.accentInfo}22`,
    borderColor: `${theme.colors.accentInfo}66`,
  },
  rangeText: { fontSize: 11, fontWeight: '700', color: theme.colors.textSecondary },
  rangeTextOn: { color: theme.colors.accentInk },

  // The verdict: one line, coloured by the loudest thing in the list.
  verdict: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    padding: 12,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
  },
  verdictText: { flex: 1, fontSize: 13, fontWeight: '700', lineHeight: 18 },

  // One finding. The severity is the left edge — a colour the eye catches
  // down a list, without a badge competing with the words.
  finding: {
    backgroundColor: theme.colors.surfaceElevated,
    borderRadius: 10,
    borderLeftWidth: 3,
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 4,
    ...depth(theme, 'control'),
  },
  findingHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  findingTitle: { flex: 1, fontSize: 13, fontWeight: '800' },
  findingAgo: { fontSize: 11, color: theme.colors.textTertiary },
  findingDetail: { fontSize: 12, lineHeight: 17, color: theme.colors.textSecondary },

  card: {
    backgroundColor: theme.colors.surfaceElevated,
    borderRadius: 12,
    padding: 12,
    gap: 8,
    ...depth(theme, 'card'),
  },
  cardHead: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  cardTitle: { fontSize: 13, fontWeight: '700', color: theme.colors.textPrimary },
  note: { fontSize: 11, lineHeight: 15, color: theme.colors.textTertiary },
  empty: { fontSize: 12, color: theme.colors.textTertiary, paddingVertical: 2 },

  statRow: { flexDirection: 'row', gap: 10 },
  stat: { flex: 1, gap: 1 },
  statValue: { fontSize: 20, fontWeight: '300', color: theme.colors.textPrimary, fontVariant: ['tabular-nums'] },
  statLabel: { fontSize: 11, color: theme.colors.textTertiary },

  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  rowTitle: { fontSize: 12, fontWeight: '600', color: theme.colors.textPrimary, maxWidth: '46%' },
  rowSub: { flex: 1, fontSize: 11, color: theme.colors.textTertiary },
  rowMeta: { fontSize: 12, color: theme.colors.textSecondary, fontVariant: ['tabular-nums'] },
  rowAgo: { fontSize: 11, color: theme.colors.textTertiary, fontVariant: ['tabular-nums'] },

  bar: { flex: 1, height: 6, borderRadius: 3, overflow: 'hidden', backgroundColor: theme.colors.border },
  barFill: { height: '100%', borderRadius: 3 },

  logRow: { gap: 2, paddingVertical: 5, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.colors.border },
  logTop: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  // Bounded, and nested-scrollable: fifty rows inside a Settings page that
  // already scrolls would otherwise make the tab itself endless.
  logScroll: { maxHeight: 260 },
});
