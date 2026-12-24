/**
 * ClaudeWorkChip — "Claude has this one", on the note's own row.
 *
 * Mark, 2026-12-23, with a screenshot of Notes → Feedback: "let the feedback
 * notes that have been queued / actively being worked on by Claude have an
 * indicator of being worked on and on completion let them be checked off."
 *
 * Until now the only thing a queued note did differently was show the same
 * robot key every other to-do shows — you pressed it, got an alert, and the
 * row went back to looking untouched. The state is the server's
 * (`claudeStatus` on the note: 'queued' → 'working' → gone, with `done` set
 * when the turn finishes), so this is only its face.
 *
 * TWO STATES, AND ONLY ONE OF THEM MOVES. A waiting item is not an event — a
 * row of pulsing chips down a list of queued feedback would be a strobe, and
 * none of it would mean "now". The dot breathes only while a session is
 * actually on that note, so motion on this screen means exactly one thing.
 * (In-flight work is one item at a time: the server drains its queue in order.)
 *
 * It lives beside the tags rather than in the row's trailing key column: a
 * status is about the note, and the key column is where the note's VERBS are.
 * The row drops the send-to-Claude key while this is up, which also means the
 * same note cannot be queued twice from the list.
 */
import React, { useEffect } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Animated, {
  cancelAnimation, Easing, useAnimatedStyle, useSharedValue, withRepeat, withSequence, withTiming,
} from 'react-native-reanimated';

/** The two things a note can be while Claude holds it, and what each says. */
export const CLAUDE_WORK_LABELS = {
  queued: 'Queued for Claude',
  working: 'Claude is on it',
};

const DOT = 6;
const BREATH_MS = 820;

/**
 * The breathing dot. Reanimated on the UI thread, so it keeps its rhythm while
 * the list is scrolling — and `cancelAnimation` on the way out, because a
 * forever-repeat outlives the row that started it (the same cleanup
 * TypingIndicator and TabSkeleton need, for the same reason).
 */
function LiveDot({ color }) {
  const v = useSharedValue(0);
  useEffect(() => {
    v.value = withRepeat(
      withSequence(
        withTiming(1, { duration: BREATH_MS, easing: Easing.inOut(Easing.quad) }),
        withTiming(0, { duration: BREATH_MS, easing: Easing.inOut(Easing.quad) }),
      ),
      -1,
      false,
    );
    return () => cancelAnimation(v);
  }, [v]);
  const style = useAnimatedStyle(() => ({
    opacity: 0.45 + v.value * 0.55,
    transform: [{ scale: 0.8 + v.value * 0.35 }],
  }));
  return <Animated.View testID="claude-work-dot-live" style={[styles.dot, { backgroundColor: color }, style]} />;
}

export default function ClaudeWorkChip({ status, theme, testID = 'claude-work-chip' }) {
  const label = CLAUDE_WORK_LABELS[status];
  // Any other value — null, a status this build has never heard of — draws
  // nothing at all. A client that is older than the server must not render a
  // chip with no words in it.
  if (!label) return null;

  const c = theme?.colors || {};
  // accentInk is the highlight colour already moved until it is legible on the
  // page (ThemeContext), and it is what every other accent mark on this row
  // uses. The fill is the raw accent at a whisper, so the chip reads as one
  // object in the user's own colour rather than as a second tag.
  const ink = c.accentInk || c.accentInfo || '#3B82F6';
  const fill = (c.accent || c.accentInfo || '#3B82F6') + '1F';
  const working = status === 'working';

  return (
    <View
      testID={testID}
      style={[styles.chip, { backgroundColor: fill }]}
      accessible
      accessibilityRole="text"
      accessibilityLabel={label}
      // A row that changes state under the reader's finger should say so once,
      // without stealing focus from whatever they were on.
      accessibilityLiveRegion="polite"
    >
      {working
        ? <LiveDot color={ink} />
        : <View testID="claude-work-dot-still" style={[styles.dot, styles.dotIdle, { borderColor: ink }]} />}
      <Text style={[styles.text, { color: ink }]} numberOfLines={1}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 6,
    // The chip sits in the wrapping tag row, so it narrows and ellipsizes with
    // everything else rather than pushing the row past the card's edge.
    flexShrink: 1,
  },
  dot: {
    width: DOT,
    height: DOT,
    borderRadius: DOT / 2,
  },
  // Waiting, not running: an outline, so the difference between the two states
  // is visible in a still screenshot and not only in the motion.
  dotIdle: {
    backgroundColor: 'transparent',
    borderWidth: 1.5,
  },
  text: {
    fontSize: 10,
    fontWeight: '600',
    letterSpacing: 0.2,
    flexShrink: 1,
  },
});
