import React, { useEffect, useState } from 'react';
import { View, Text, TouchableOpacity, StyleSheet } from 'react-native';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import { notifyHaptic } from '../utils/haptics';

/**
 * ── THE RUNNING BLOCK, ON EVERY PAGE ─────────────────────────────────────
 *
 * Mark, 2026-12-02: "integrate the countdown widget on mobile to be more
 * seamless as an element in the top header of the chat above the claude x
 * turtle as full width showing break as a live activity" — and, asked which
 * kinds: "break and focus. (any type of focus session)". It was a band on the
 * CHAT header then, and it lived under screens/TurtleScreen.
 *
 * Mark, 2026-12-09: "during a focus session active keep on the very top header
 * globally between the safe zone and the very top of any page a full width bar
 * that shows the focus session countdown as it shows in the chat tab […] let
 * the pages in the app adjust for the reveal of this top header height."
 *
 * So it is app chrome now, not one screen's header, and it lives out here with
 * the rest of it. `components/FocusChrome` mounts it above the navigator and
 * is what makes every page come down by its height; this file is only the
 * band. The chat tab draws it the same way every other tab does — through
 * that one mount — and no longer carries a copy of its own.
 *
 * WHY IT READS LIKE A LIVE ACTIVITY, and not like a card:
 *   · it is edge to edge — no corners, no inset, no shadow of its own;
 *   · one row: glyph, mode, what you are focusing on, the time left, stop;
 *   · the rail is the full width of the screen at the band's foot, which is
 *     how iOS draws the same block on the Lock Screen.
 *
 * ── WHAT THE COLOUR IS FOR ───────────────────────────────────────────────
 *
 * Mark, same message: "update the look though so just the bar is the highlight
 * colour and the backdrop matches the page background."
 *
 * The band used to be a wash of the mode's colour (`${accent}1F`) across its
 * whole width. On the chat header that read as part of the header's own
 * surface, which is what it was. Over EVERY page it is a coloured stripe the
 * app has to wear for the whole session, and a tint that loud stops being
 * information after the first minute. So the only thing still carrying the
 * colour at full strength is the RAIL — the one part that is actually saying
 * something, since its width is how much of the block is gone — and the
 * band's ground is the page's own background, so the bar reads as the top of
 * the page rather than as a thing parked on it.
 *
 * ANY TYPE OF FOCUS SESSION. It draws a `focusCardFor` card, which is the
 * one rule that already decides between the pond's own pomodoro and a
 * TASK-LINKED block (utils/pomodoroState) — the same card the Lock Screen
 * activity draws. So a block started from the chat, from Settings, from the
 * desktop, from the planner or against a task all land here, and the bar
 * and the Lock Screen can never disagree about which one is live.
 */

// The two modes' colours. One block wears one colour wherever it is drawn —
// this band, the line a finished block leaves in the chat (FocusLogMessage),
// the planner's deck and the Lock Screen.
export const FOCUS_COLOR = '#FF6B6B';
export const BREAK_COLOR = '#4ECDC4';

/**
 * How tall the bar is, as a number the layout can have BEFORE the bar exists.
 *
 * FocusChrome adds exactly this to the top safe-area inset every page reads,
 * so the band and the room made for it cannot disagree — and it has to be a
 * constant for that. A MEASURED height arrives a commit after the pages have
 * laid themselves out against the old one, which is a 40pt jump on every
 * screen in the app at the moment a session starts.
 *
 * Which is also why the row below is pinned to it rather than sized by its
 * contents, and why the three texts cap their font scaling: at 310% the clock
 * alone is taller than the band, and nothing may overset its container.
 */
export const FOCUS_BAR_HEIGHT = 40;

/** The rail at the band's foot. 3pt: thick enough to read as the block's
 *  progress at arm's length, thin enough to be an edge rather than a bar. */
const RAIL_HEIGHT = 3;

/** Type in here never grows past this, so the row cannot burst the band. */
const MAX_SCALE = 1.2;

/** mm:ss left, floored at zero. Ceil + pad, the same as every other countdown
 *  in the app (the planner's deck) — so two surfaces showing one block never
 *  sit a second apart. */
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

export default function FocusTopBar({ card, onStop, theme, gutter = 14 }) {
  /**
   * The tick lives HERE, and that is the point of it being its own component.
   * Its parent is above the whole navigator, so a once-a-second setState up
   * there would re-render every mounted screen for a changing digit. In here
   * it re-renders one band.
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
      testID="focus-top-bar"
      accessibilityLabel={`${isBreak ? 'Break' : 'Focus'} session, ${remainingLabel(endsAt, now)} remaining, ends at ${endsAtFriendly}`}
    >
      <View style={styles.row}>
        {/* The glyph with no disc behind it. A tinted circle was a second
            backdrop, and the backdrop is the page's now. */}
        <Icon name={isBreak ? 'coffee' : 'brain'} size={15} color={accent} />
        <Text style={styles.mode} maxFontSizeMultiplier={MAX_SCALE} testID="focus-top-bar-mode">
          {isBreak ? 'BREAK' : 'FOCUS'}
        </Text>
        {/* What you are focusing ON when the block is task-linked, and the
            block's own end time when it is not — the line never goes blank,
            because an empty middle makes the band look like it failed to
            load rather than like a plain pomodoro. */}
        <Text
          style={styles.detail}
          numberOfLines={1}
          maxFontSizeMultiplier={MAX_SCALE}
          testID="focus-top-bar-detail"
        >
          {card.label || `ends ~${endsAtFriendly}`}
        </Text>
        <Text style={styles.time} maxFontSizeMultiplier={MAX_SCALE} testID="focus-top-bar-time">
          {remainingLabel(endsAt, now)}
        </Text>
        <TouchableOpacity
          onPressIn={() => notifyHaptic('warning')}
          onPress={onStop}
          style={styles.stop}
          hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
          accessibilityRole="button"
          accessibilityLabel={`Stop the ${isBreak ? 'break' : 'focus'} session`}
          testID="focus-top-bar-stop"
        >
          <Icon name="stop-circle-outline" size={19} color={theme.colors.textMuted} />
        </TouchableOpacity>
      </View>
      {/* The rail, at the band's foot and the full width of the screen —
          under the content's gutter, not inside it. It is also the only line
          between the bar and the page, now that the two share a ground. */}
      <View style={styles.rail}>
        <View
          testID="focus-top-bar-rail"
          style={[styles.railFill, { width: `${progress * 100}%`, backgroundColor: accent }]}
        />
      </View>
    </View>
  );
}

const createStyles = (theme, accent, gutter) =>
  StyleSheet.create({
    /**
     * FULL BLEED, and exactly FOCUS_BAR_HEIGHT tall — the number every page
     * has already made room for. The ground is the page's own background, so
     * the bar is the top of the page rather than a stripe laid over it.
     */
    band: {
      height: FOCUS_BAR_HEIGHT,
      backgroundColor: theme.colors.background,
      overflow: 'hidden',
    },
    row: {
      flex: 1,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      paddingHorizontal: gutter,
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
    rail: {
      height: RAIL_HEIGHT,
      backgroundColor: `${accent}26`,
    },
    railFill: { height: '100%' },
  });
