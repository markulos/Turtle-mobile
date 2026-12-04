import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import ActionButton from '../../../components/ActionButton';
import { FOCUS_LOG_ACTIONS } from '../../../utils/focusLog';

/**
 * FocusLogMessage — a finished focus block, as a line in the transcript.
 *
 * Mark, 2026-12-04: "let it just be a message in the main chat that has
 * buttons that bring you to the planner focus tab". See utils/focusLog for
 * what this replaced (a dismissable card pinned above the composer, on top of
 * the Claude console) and why the line is not written to the server.
 *
 * ── Why it is not a bubble ────────────────────────────────────────────────
 * Nobody said this. It is a LOG: the pond reporting a thing that happened,
 * not somebody talking. A bubble would put it in the conversation as a turn,
 * which is the shape that made the old card feel like a notification in the
 * first place. So: a hairline-ruled row, the clock on the left where a log's
 * clock goes, and the two keys under it.
 *
 * ── The keys do not start anything ────────────────────────────────────────
 * They carry you to the planner's Focus page with the mode they name and the
 * last block's task already in hand. A chat button that began a 25-minute
 * block on one tap is a tap you cannot take back, and the page's own Start
 * and Break keys are where a block begins.
 */
export default function FocusLogMessage({ line, onPick, theme }) {
  if (!line) return null;
  const styles = createStyles(theme);
  // Stopped is not a failure — it is a different fact — so it is said in the
  // words and not shouted in red. The only colour here is the mode's.
  const accent = line.mode === 'break'
    ? (theme.colors.accentSuccess || '#4ECDC4')
    : (theme.colors.accentError || '#FF6B6B');

  return (
    <View style={styles.row} testID="focus-log-message">
      <View style={styles.head}>
        <Icon name={line.icon} size={14} color={accent} />
        <Text style={styles.title} numberOfLines={2}>
          {line.title}
          {line.day ? <Text style={styles.day}>{` ${line.day}`}</Text> : null}
        </Text>
        {/* The clock, right-aligned: this is the row's timestamp, and the
            reason the line is a log rather than a notice. */}
        <Text style={styles.at}>{line.at}</Text>
      </View>

      <Text style={styles.meta}>{line.meta}</Text>

      <View style={styles.keys}>
        {FOCUS_LOG_ACTIONS.map((a) => (
          <ActionButton
            key={a.mode}
            style={[styles.key, { borderColor: theme.colors.border }]}
            activeOpacity={0.6}
            haptic="light"
            onPress={() => onPick?.(a.mode)}
            accessibilityRole="button"
            accessibilityLabel={`${a.label}. Opens the planner's focus page`}
            testID={`focus-log-${a.mode}`}
          >
            <Icon
              name={a.icon}
              size={13}
              color={a.mode === 'break'
                ? (theme.colors.accentSuccess || '#4ECDC4')
                : (theme.colors.accentError || '#FF6B6B')}
            />
            <Text style={styles.keyText}>{a.label}</Text>
          </ActionButton>
        ))}
      </View>
    </View>
  );
}

const createStyles = (theme) =>
  StyleSheet.create({
    // No fill and no radius: a log line is ruled off from the conversation,
    // not boxed inside it.
    row: {
      alignSelf: 'stretch',
      paddingVertical: 8,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderColor: theme.colors.border,
      gap: 2,
    },
    head: { flexDirection: 'row', alignItems: 'center', gap: 6 },
    title: { flex: 1, fontSize: 13, fontWeight: '600', color: theme.colors.textPrimary },
    day: { fontWeight: '400', color: theme.colors.textMuted },
    at: { fontSize: 11, color: theme.colors.textMuted, fontVariant: ['tabular-nums'] },
    // Lined up under the title, past the glyph column.
    meta: { fontSize: 11, color: theme.colors.textMuted, marginLeft: 20 },
    keys: { flexDirection: 'row', gap: 8, marginTop: 8, marginLeft: 20 },
    key: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      paddingHorizontal: 12,
      minHeight: 32,
      borderRadius: 9,
      borderWidth: StyleSheet.hairlineWidth,
    },
    keyText: { fontSize: 12, fontWeight: '600', color: theme.colors.textSecondary },
  });
