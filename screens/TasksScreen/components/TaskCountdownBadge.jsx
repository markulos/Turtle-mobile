/**
 * TaskCountdownBadge (mobile)
 *
 * A small pill on a tree-view task row showing its live timer:
 *   • upcoming → blue countdown to its dueDate/time ("2h 15m", "3d")
 *   • started  → red NEGATIVE counter once it's passed ("-1h 30m")
 *   • today    → amber "Today" for an all-day task due today
 *   • pending  → muted "pending 5d" age since createdAt (no dueDate)
 *
 * One module-level 1s ticker drives every badge on screen; useTaskTimer
 * only re-renders when the visible label/state changes, so the badge
 * ticks in isolation without re-rendering its (memoized) TaskItem row.
 *
 * Note: mobile theme has no accentPrimary — upcoming uses accentInfo.
 */
import React, { useEffect, useRef, useState } from 'react';
import { View, Text, StyleSheet, AppState } from 'react-native';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import { useTheme } from '../../../context/ThemeContext';
import { insetCardPalette } from '../utils/cardPalette';
import { getTaskTimer, timerLabel } from '../utils/taskHelpers';

// ── Shared 1s ticker ──────────────────────────────────────────────────
const tickSubs = new Set();
let tickTimer = null;
// The ticker rests while the app is not in front. Every tab stays mounted, so
// the badges hold their subscription for the whole session, and a 1s interval
// recomputing all of them behind a locked phone is work nobody sees. Coming
// back recomputes once straight away, so no label waits a second to be right.
let appStateSub = null;
const tickAll = () => tickSubs.forEach((f) => f());
const appResting = (state) => state === 'background' || state === 'inactive';
function onAppStateChange(state) {
  if (appResting(state)) {
    if (tickTimer) {
      clearInterval(tickTimer);
      tickTimer = null;
    }
  } else if (!tickTimer && tickSubs.size > 0) {
    tickAll();
    tickTimer = setInterval(tickAll, 1000);
  }
}
function ensureTicker() {
  if (!appStateSub) appStateSub = AppState.addEventListener('change', onAppStateChange);
  if (!tickTimer && !appResting(AppState.currentState)) tickTimer = setInterval(tickAll, 1000);
}
function subscribe(cb) {
  tickSubs.add(cb);
  ensureTicker();
  return () => {
    tickSubs.delete(cb);
    if (tickSubs.size === 0 && tickTimer) {
      clearInterval(tickTimer);
      tickTimer = null;
    }
    // The listener goes with the last badge, like the interval it governs.
    if (tickSubs.size === 0 && appStateSub) {
      appStateSub.remove();
      appStateSub = null;
    }
  };
}

export function useTaskTimer(task) {
  const compute = () => {
    const t = getTaskTimer(task, Date.now());
    return t ? { ...t, label: timerLabel(t) } : null;
  };
  const [timer, setTimer] = useState(compute);
  const ref = useRef(timer);

  useEffect(() => {
    const cb = () => {
      const next = compute();
      const prev = ref.current;
      const nextLabel = next ? next.label : '';
      const prevLabel = prev ? prev.label : '';
      const nextState = next ? next.state : '';
      const prevState = prev ? prev.state : '';
      if (nextLabel !== prevLabel || nextState !== prevState) {
        ref.current = next;
        setTimer(next);
      }
    };
    cb(); // sync to the latest `task` immediately
    return subscribe(cb);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [task]);

  return timer;
}

const TaskCountdownBadge = ({ task, palette }) => {
  const { theme } = useTheme();
  const timer = useTaskTimer(task);
  if (!timer) return null;

  // The badge sits on a card, so it draws from THAT card's palette: a pending
  // badge is the card's icon tile (a step off the fill) with full-contrast
  // text; the timed states keep their accent but on a light wash of it.
  // (The old `${color}1A` alpha suffix was appended to an rgba() token —
  // an invalid colour, hence the flat grey with grey text.)
  //
  // `palette` is the host card's — the agenda's rows are board-coloured and
  // can be WHITE, where the inset palette's white-on-charcoal pending pill
  // would be a dark blob wearing invisible text. Callers on an inset card
  // pass nothing and get the old look.
  const pal = palette || insetCardPalette(theme);
  const pending = timer.state === 'pending';
  const color =
    timer.state === 'started'
      ? theme.colors.accentError
      : timer.state === 'today'
        ? theme.colors.accentWarning
        : pending
          ? pal.text
          // accentInk, not the accent: `color` is drawn as 11pt TEXT and an
          // 11pt glyph, and the three alternatives beside it (error, warning,
          // the palette's own text) are all already inks. The raw highlight
          // was the one entry in this ternary that could come out invisible.
          // STYLE-RULES §10.
          : theme.colors.accentInk;
  // The tile is derived from the SAME value the ink is — the one rule the
  // Media Vault's invisible icons taught (see readableOn in accentColor), so
  // the two can never drift onto different colours.
  const fill = pending ? pal.tile : `${color}22`;

  const icon =
    timer.state === 'pending'
      ? 'timer-sand'
      : timer.state === 'started'
        ? 'timer-alert-outline'
        : 'timer-outline';

  const text = timer.state === 'pending' ? `pending ${timer.label}` : timer.label;

  return (
    <View style={[styles.badge, { backgroundColor: fill }]}>
      <Icon name={icon} size={11} color={pending ? pal.sub : color} />
      <Text style={[styles.text, { color }]} numberOfLines={1}>
        {text}
      </Text>
    </View>
  );
};

const styles = StyleSheet.create({
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 6,
    gap: 4,
  },
  text: {
    fontSize: 11,
    fontWeight: '700',
  },
});

export default React.memo(TaskCountdownBadge);
