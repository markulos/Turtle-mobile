import React, { useEffect, useState } from 'react';
import { View, Text, TouchableOpacity, StyleSheet } from 'react-native';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import { notifyHaptic } from '../../../utils/haptics';

/**
 * ── THE RUNNING BLOCK, ON THE CHAT HEADER ────────────────────────────────
 *
 * Mark, 2026-12-02: "integrate the countdown widget on mobile to be more
 * seamless as an element in the top header of the chat above the claude x
 * turtle as full width showing break as a live activity" — and, asked which
 * kinds: "break and focus. (any type of focus session)".
 *
 * It used to be a 280pt card floating in the DOCK, stacked above the Claude
 * console. With the console expanded the console takes every point of room
 * left, so the card was shoved right up under the header anyway — parked
 * against it, overlapping nothing, belonging to nothing. This is the same
 * timer as a BAND: full-bleed across the header, above the title, with the
 * progress rail welded to the header's own bottom edge.
 *
 * WHY IT READS LIKE A LIVE ACTIVITY, and not like a card:
 *   · it is edge to edge — no corners, no inset, no shadow of its own. It is
 *     part of the header's surface, which is what "seamless" asked for;
 *   · one row: glyph, mode, what you are focusing on, the time left, stop;
 *   · the rail is the full width of the screen at the band's foot, which is
 *     how iOS draws the same block on the Lock Screen.
 *
 * ANY TYPE OF FOCUS SESSION. It draws a `focusCardFor` card, which is the
 * one rule that already decides between the pond's own pomodoro and a
 * TASK-LINKED block (utils/pomodoroState) — the same card the Lock Screen
 * activity draws. So a block started from the chat, from Settings, from the
 * desktop, from the planner or against a task all land here, and the strip
 * and the Lock Screen can never disagree about which one is live.
 */

// The two modes' colours, and TimerMessage's exactly: one block wears one
// colour wherever it is drawn — this band, the ended card below the chat, the
// planner's ring and the Lock Screen.
export const FOCUS_COLOR = '#FF6B6B';
export const BREAK_COLOR = '#4ECDC4';

/** mm:ss left, floored at zero. Ceil + pad, the same as every other countdown
 *  in the app (TimerMessage, the planner's ring) — so two surfaces showing one
 *  block never sit a second apart. */
export function remainingLabel(endsAt, now) {
  const secs = Math.max(0, Math.ceil((Number(endsAt) - now) / 1000));
  return `${String(Math.floor(secs / 60)).padStart(2, '0')}:${String(secs % 60).padStart(2, '0')}`;
}

/**
 * How far along the block is, 0…1.
 *
 * Needs BOTH ends. A card with no `startedAt` (an older pond, or a shape that
 * never carried one) gets 0 rather than a guessed total: an empty rail says
 * "no idea" honestly, where a rail drawn against an invented duration would
 * be confidently wrong about how much of your hour is gone.
 *
 * `> 0`, not just finite: `Number(null)` is 0 and `Number.isFinite(0)` is
 * true, so a missing stamp read as "started at the epoch" and drew a rail
 * that was always FULL — the loudest possible version of the wrong answer.
 * `focusCardFor` sets `startedAt: null` whenever its source had none, so
 * this is a path, not a hypothetical.
 */
export function focusProgress(startedAt, endsAt, now) {
  const from = Number(startedAt);
  const to = Number(endsAt);
  if (!Number.isFinite(from) || from <= 0 || !Number.isFinite(to) || to <= from) return 0;
  return Math.min(1, Math.max(0, (now - from) / (to - from)));
}

export default function FocusHeaderStrip({ card, onStop, theme, gutter = 12 }) {
  /**
   * The tick lives HERE, and that is the point of it being its own component.
   * The chat header is rendered by TurtleScreen, which also holds the message
   * list, the composer and the Claude console; a once-a-second setState up
   * there would re-render all of it for a changing digit. In here it re-renders
   * one band.
   */
  const [now, setNow] = useState(() => Date.now());
  const endsAt = Number(card?.endsAt);
  useEffect(() => {
    if (!Number.isFinite(endsAt)) return undefined;
    setNow(Date.now());
    const id = setInterval(() => {
      const t = Date.now();
      setNow(t);
      if (t >= endsAt) clearInterval(id);
    }, 1000);
    return () => clearInterval(id);
  }, [endsAt]);

  if (!card || card.status !== 'active' || !Number.isFinite(endsAt)) return null;

  const isBreak = card.mode === 'break';
  const accent = isBreak ? BREAK_COLOR : FOCUS_COLOR;
  const styles = createStyles(theme, accent, gutter);
  const progress = focusProgress(card.startedAt, endsAt, now);
  const endsAtFriendly = new Date(endsAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

  return (
    <View
      style={styles.band}
      testID="focus-header-strip"
      accessibilityLabel={`${isBreak ? 'Break' : 'Focus'} session, ${remainingLabel(endsAt, now)} remaining, ends at ${endsAtFriendly}`}
    >
      <View style={styles.row}>
        <View style={styles.glyph}>
          <Icon name={isBreak ? 'coffee' : 'brain'} size={13} color={accent} />
        </View>
        <Text style={styles.mode} testID="focus-header-mode">{isBreak ? 'BREAK' : 'FOCUS'}</Text>
        {/* What you are focusing ON when the block is task-linked, and the
            block's own end time when it is not — the line never goes blank,
            because an empty middle makes the band look like it failed to
            load rather than like a plain pomodoro. */}
        <Text style={styles.detail} numberOfLines={1} testID="focus-header-detail">
          {card.label || `ends ~${endsAtFriendly}`}
        </Text>
        <Text style={styles.time} testID="focus-header-time">{remainingLabel(endsAt, now)}</Text>
        <TouchableOpacity
          onPressIn={() => notifyHaptic('warning')}
          onPress={onStop}
          style={styles.stop}
          hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
          accessibilityRole="button"
          accessibilityLabel={`Stop the ${isBreak ? 'break' : 'focus'} session`}
          testID="focus-header-stop"
        >
          <Icon name="stop-circle-outline" size={19} color={theme.colors.textMuted} />
        </TouchableOpacity>
      </View>
      {/* The rail, at the band's foot and the full width of the screen —
          under the content's gutter, not inside it. */}
      <View style={styles.rail}>
        <View style={[styles.railFill, { width: `${progress * 100}%`, backgroundColor: accent }]} />
      </View>
    </View>
  );
}

const createStyles = (theme, accent, gutter) =>
  StyleSheet.create({
    /**
     * FULL BLEED. The header lays its children out inside `HEADER_GUTTER`, and
     * the negative margins undo exactly that — the same trick the ridge uses
     * to reach the screen's edge. The band then puts the gutter back on its
     * own CONTENT, so the words line up with the title below while the tint
     * and the rail run edge to edge.
     */
    band: {
      marginHorizontal: -gutter,
      marginBottom: 8,
      backgroundColor: `${accent}1F`,
      overflow: 'hidden',
    },
    row: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      paddingHorizontal: gutter,
      paddingTop: 7,
      paddingBottom: 8,
    },
    glyph: {
      width: 22,
      height: 22,
      borderRadius: 11,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: `${accent}2E`,
    },
    mode: {
      fontSize: 11,
      fontWeight: '800',
      letterSpacing: 0.6,
      color: accent,
    },
    // Takes the slack between the mode word and the clock, and gives way
    // first: a long task title ellipsizes rather than pushing the countdown
    // off the row.
    detail: {
      flex: 1,
      minWidth: 0,
      fontSize: 12,
      color: theme.colors.textSecondary,
    },
    time: {
      fontSize: 15,
      fontWeight: '700',
      color: theme.colors.textPrimary,
      fontVariant: ['tabular-nums'],
    },
    stop: { paddingLeft: 2 },
    // 3pt: thick enough to read as the block's progress at arm's length,
    // thin enough to be an edge rather than a bar.
    rail: {
      height: 3,
      backgroundColor: `${accent}26`,
    },
    railFill: { height: '100%' },
  });
