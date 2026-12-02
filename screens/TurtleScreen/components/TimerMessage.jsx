import React from 'react';
import { View, Text, TouchableOpacity, StyleSheet } from 'react-native';
import { depth } from '../../../utils/surfaceDepth';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';

/**
 * TimerMessage — the focus block that has just ENDED, above the composer.
 *
 * Two states:
 *   completed  — "ended at HH:MM today" + Dismiss
 *   stopped    — same shape, red accent
 *
 * It used to draw the RUNNING block too — a 280pt card, with a minimized
 * variant to get it out of the way. That half moved to the chat header on
 * 2026-12-02 (components/FocusHeaderStrip), where it is a full-width band
 * rather than a card to be collapsed, so the countdown, its Stop and the
 * whole minimize/expand mechanism went with it. What is left is the only
 * thing this shape was ever right for: a result with a Dismiss on it.
 *
 * Props:
 *   state: { status, mode, totalDuration, startedAt, endedAt }
 *   onDismiss: () => void
 *   theme: object
 */
export default function TimerMessage({ state, onDismiss, theme }) {
  if (!state || state.status === 'active') return null;

  const isFocus = state.mode === 'focus';
  const accentColor = isFocus ? '#FF6B6B' : '#4ECDC4';
  const modeLabel = isFocus ? 'FOCUS' : 'BREAK';
  const iconName = isFocus ? 'brain' : 'coffee';

  const styles = createStyles(theme, accentColor);

  const isCompleted = state.status === 'completed';
  const endedColor = isCompleted ? '#4ade80' : theme.colors.accentError || '#f87171';
  // Read at render: this card never ticks (nothing on it changes once the
  // block is over), so there is no clock to hold in state.
  const friendly = formatRelativeEnded(state.endedAt, Date.now());
  const totalMins = Math.round(state.totalDuration / 60);
  const startedAtTime = new Date(state.startedAt).toLocaleTimeString([], {
    hour: 'numeric',
    minute: '2-digit',
  });

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <View style={styles.badge}>
          <Icon name={iconName} size={12} color={accentColor} />
          <Text style={styles.badgeText}>{modeLabel}</Text>
        </View>
        <View style={[styles.statusPill, { backgroundColor: `${endedColor}1A`, borderColor: `${endedColor}55` }]}>
          <Text style={[styles.statusPillText, { color: endedColor }]}>
            {isCompleted ? 'Complete' : 'Stopped'}
          </Text>
        </View>
      </View>

      <Text style={styles.endedTitle}>
        {isFocus ? 'Focus session' : 'Break'} {isCompleted ? 'completed' : 'stopped'}{' '}
        <Text style={[styles.endedAt, { color: endedColor }]}>{friendly}</Text>.
      </Text>
      <Text style={styles.metaSmall}>
        Duration: {totalMins} min · started {startedAtTime}
      </Text>

      <TouchableOpacity onPress={onDismiss} style={styles.dismissButton}>
        <Text style={styles.dismissText}>Dismiss</Text>
      </TouchableOpacity>
    </View>
  );
}

function formatRelativeEnded(endedAt, now) {
  const ended = new Date(endedAt);
  const time = ended.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const startOfToday = new Date(now);
  startOfToday.setHours(0, 0, 0, 0);
  const startOfEnded = new Date(endedAt);
  startOfEnded.setHours(0, 0, 0, 0);
  const dayDiff = Math.round((startOfToday.getTime() - startOfEnded.getTime()) / 86400000);
  if (dayDiff === 0) return `today at ${time}`;
  if (dayDiff === 1) return `yesterday at ${time}`;
  return `${ended.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })} at ${time}`;
}

const createStyles = (theme, accentColor) =>
  StyleSheet.create({
    container: {
      backgroundColor: theme.colors.surfaceElevated,
      borderRadius: 16,
      padding: 14,
      minWidth: 200,
      maxWidth: 280,
      ...depth(theme, 'card'),
    },
    header: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      marginBottom: 8,
    },
    badge: {
      flexDirection: 'row',
      alignItems: 'center',
      backgroundColor: `${accentColor}20`,
      paddingHorizontal: 8,
      paddingVertical: 3,
      borderRadius: 10,
      gap: 4,
    },
    badgeText: {
      fontSize: 10,
      fontWeight: '700',
      color: accentColor,
      letterSpacing: 0.5,
    },
    metaSmall: {
      fontSize: 11,
      color: theme.colors.textMuted,
      marginTop: 6,
    },
    statusPill: {
      paddingHorizontal: 8,
      paddingVertical: 2,
      borderRadius: 10,
      borderWidth: 1,
    },
    statusPillText: {
      fontSize: 10,
      fontWeight: '600',
      letterSpacing: 0.4,
    },
    endedTitle: {
      fontSize: 14,
      color: theme.colors.textPrimary,
      lineHeight: 20,
    },
    endedAt: {
      fontWeight: '600',
    },
    dismissButton: {
      alignSelf: 'flex-end',
      paddingHorizontal: 10,
      paddingVertical: 6,
      borderRadius: 8,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: theme.colors.border,
      marginTop: 10,
    },
    dismissText: {
      fontSize: 12,
      color: theme.colors.textSecondary,
    },
  });
