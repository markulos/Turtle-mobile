import React, { useRef, useEffect, useState, useCallback, useMemo } from 'react';
import { useTranscript } from '../hooks/transcriptStore';
import { setLoad } from '../../../services/perfTelemetry';
import {
  View,
  Text,
  TouchableOpacity,
  ScrollView,
  StyleSheet,
  Linking,
  Platform,
  Keyboard,
} from 'react-native';
import { depth } from '../../../utils/surfaceDepth';
import AppTextInput from '../../../components/AppTextInput';
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  withTiming,
  Easing,
  FadeIn,
  FadeOut,
} from 'react-native-reanimated';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import { useTheme } from '../../../context/ThemeContext';
import { inkOn } from '../../../utils/accentColor';
import { impactHaptic, notifyHaptic, tapHaptic } from '../../../utils/haptics';
import { scrollIndicator } from '../../../utils/scrollIndicator';
import { createScrollStorm } from '../../../utils/scrollStorm';
import { LOG_CHUNK, LOG_STEP } from '../claudeLogSizes';

// Says so, by name, if the log ever scrolls itself without end. See
// utils/scrollStorm. The bar is lower here because this list sends at most one
// scroll event every 64 ms.
const consoleStorm = createScrollStorm('claude-console', { events: 25 });

/**
 * THE LOG IS NOT THE BACKDROP — they were one thing and are now two.
 *
 * Mark asked for a backdrop rather than a card (2026-11-22), and then for that
 * backdrop to run the whole height of the page, behind the composer as well
 * (2026-11-25). The second ask is what split them: a scrim that is the log's
 * own background can only ever end where the log does.
 *
 * So the scrim moved to ClaudeBackdrop, which TurtleScreen draws BEFORE the
 * dock — under the composer and under this. What is left here is the log: a
 * transparent box of text over a surface somebody else is holding.
 */

// How long the session's surface takes to arrive and to leave. A fade, not a
// move, so it is the one piece of motion here that does not have to fight for
// frame-one velocity — but it shares the panel's curve so an open that fades
// and resizes at once reads as ONE gesture. Exported because the backdrop
// fades on exactly this: two halves of one surface, one timing.
export const CONSOLE_FADE_MS = 220;

// The panel height is driven directly via Reanimated (LayoutAnimation snapped —
// it can't interpolate a switch between a fixed `height` and a content-driven
// `maxHeight`).
// Same curve the web side uses for its panels — a soft, weighted ease-out.
export const RESIZE_EASING = Easing.bezier(0.32, 0.72, 0, 1);
const RESIZE_DURATION = 300;

// Compact card height (fits above the input like the pomodoro card). The
// EXPANDED height is no longer a fraction of the screen: TurtleScreen measures
// the real room between the chat header and the composer and passes it as
// `maxHeight`, so "expanded" means exactly that room, minus PANEL_GAP of
// headroom under the header. The old 72%-of-screen ceiling was a guess that
// either wasted space or fought the measured room.
export const COMPACT_MAX_HEIGHT = 280;
// Never let the panel collapse below this, even if the keyboard leaves almost
// no room — a small scrollable panel beats a vanished one.
export const MIN_PANEL_HEIGHT = 140;
// The panel's breathing room, used on BOTH edges: as the margin above the
// composer below it, and as headroom subtracted from the available height so a
// fully expanded panel stops the same distance under the chat header instead of
// butting straight against it. One constant so the two can never drift apart.
// Exported: TurtleScreen uses the SAME value for the gap under the composer
// (above the tab dock, and above the keyboard when it is up), so all three
// seams in that stack are one number rather than three that happen to match.
export const PANEL_GAP = 8;

/**
 * ClaudeConsole — a dedicated live panel for the `/claude` session.
 *
 * Renders the hook's `transcript` directly (not via the chat message list),
 * so streamed output always shows. Sits above the chat input like the
 * pomodoro timer card. Auto-scrolls to the newest line; surfaces a tappable
 * "Open sign-in page" button for the in-chat login URL.
 *
 * It has NO chrome of its own: the session title and its controls live on the
 * chat header (see ClaudeSessionControls), so every point of this overlay is
 * console log. Approval/question cards and the paused banner are the only
 * things that ever sit above the transcript.
 */
// ── Interactive approval card ────────────────────────────────────────────
// One per pending `claude:permission`. Shows what Claude wants to do (a tool
// call, or a plan via ExitPlanMode) and lets the user Approve / Deny with
// optional free-text feedback — mirroring the Claude GUI's plan-approval
// prompt. The feedback is sent back as the decision reason (most useful on
// Deny, e.g. "no — keep the API layer, just add a cache").
function PermissionCard({ perm, onRespond, theme, styles }) {
  const [feedback, setFeedback] = useState('');
  const tool = perm?.toolName || 'tool';
  const isPlan = /exitplanmode/i.test(tool);
  const detail = isPlan
    ? (perm?.input?.plan || perm?.summary || '')
    : (perm?.summary || '');
  const respond = (decision) => onRespond?.(perm.requestId, decision, feedback.trim());
  return (
    <View style={styles.permCard}>
      <View style={styles.permHeaderRow}>
        <Icon
          name={isPlan ? 'clipboard-text-outline' : 'shield-alert-outline'}
          size={15}
          color={theme.colors.accentWarning}
        />
        <Text style={styles.permTitle} numberOfLines={1}>
          {isPlan ? 'Review plan' : `Allow ${tool}?`}
        </Text>
      </View>
      {!!detail && (
        <Text style={styles.permDetail} numberOfLines={isPlan ? 10 : 3} selectable>
          {detail}
        </Text>
      )}
      <AppTextInput
        style={styles.permInput}
        placeholder="Optional feedback (sent to Claude)…"
        placeholderTextColor={theme.colors.textTertiary}
        value={feedback}
        onChangeText={setFeedback}
        multiline
      />
      <View style={styles.permActions}>
        <TouchableOpacity
          style={[styles.permBtn, styles.permDenyBtn]}
          onPressIn={() => notifyHaptic('warning')}
          onPress={() => respond('deny')}
          activeOpacity={0.85}
        >
          <Text style={styles.permDenyText}>{isPlan ? 'Keep planning' : 'Deny'}</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.permBtn, styles.permAllowBtn]}
          onPressIn={() => impactHaptic('medium')}
          onPress={() => respond('allow')}
          activeOpacity={0.85}
        >
          <Text style={styles.permAllowText}>{isPlan ? 'Approve plan' : 'Approve'}</Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}

// ── Interactive question card (AskUserQuestion) ───────────────────────────
// One per pending `claude:question`. Renders each of the tool's questions with
// its options as tappable chips (single- or multi-select) plus an optional
// "Other" free-text field, mirroring the Claude GUI's option picker. On Submit
// the selections are sent back and fed to Claude as its answer. The server
// blocks the turn on this, so it sits pinned above the transcript.
function QuestionCard({ q, onRespond, theme, styles }) {
  const list = Array.isArray(q?.questions) ? q.questions : [];
  // Per-question state: { selected: string[], other: string }.
  const [answers, setAnswers] = useState(() => list.map(() => ({ selected: [], other: '' })));

  const toggle = (qi, label, multi) => {
    setAnswers((prev) => prev.map((a, i) => {
      if (i !== qi) return a;
      if (multi) {
        const has = a.selected.includes(label);
        return { ...a, selected: has ? a.selected.filter((s) => s !== label) : [...a.selected, label] };
      }
      // Single-select: tapping the active chip clears it, else replaces.
      return { ...a, selected: a.selected[0] === label ? [] : [label] };
    }));
  };
  const setOther = (qi, text) => {
    setAnswers((prev) => prev.map((a, i) => (i === qi ? { ...a, other: text } : a)));
  };

  // Every question needs at least one chip OR some "Other" text before submit.
  const ready = answers.every((a) => a.selected.length > 0 || a.other.trim().length > 0);

  return (
    <View style={styles.qCard}>
      <View style={styles.permHeaderRow}>
        <Icon name="comment-question-outline" size={15} color={theme.colors.accentInk} />
        <Text style={styles.permTitle} numberOfLines={1}>
          {list.length === 1 ? 'Claude is asking' : `Claude has ${list.length} questions`}
        </Text>
      </View>
      {list.map((question, qi) => {
        const multi = !!question?.multiSelect;
        const opts = Array.isArray(question?.options) ? question.options : [];
        const a = answers[qi] || { selected: [], other: '' };
        return (
          <View key={`q${qi}`} style={styles.qBlock}>
            <Text style={styles.qPrompt}>{question?.question || question?.header || `Question ${qi + 1}`}</Text>
            {multi && <Text style={styles.qHint}>Choose all that apply</Text>}
            <View style={styles.qChips}>
              {opts.map((opt, oi) => {
                const label = typeof opt === 'string' ? opt : (opt?.label || '');
                if (!label) return null;
                const on = a.selected.includes(label);
                return (
                  <TouchableOpacity
                    key={`o${oi}`}
                    style={[styles.qChip, on && styles.qChipOn]}
                    onPress={() => toggle(qi, label, multi)}
                    activeOpacity={0.85}
                  >
                    <Text style={[styles.qChipText, on && styles.qChipTextOn]} numberOfLines={3}>{label}</Text>
                    {!!(opt && opt.description) && (
                      <Text style={[styles.qChipDesc, on && styles.qChipDescOn]} numberOfLines={2}>{opt.description}</Text>
                    )}
                  </TouchableOpacity>
                );
              })}
            </View>
            <AppTextInput
              style={styles.permInput}
              placeholder="Other / custom answer…"
              placeholderTextColor={theme.colors.textTertiary}
              value={a.other}
              onChangeText={(t) => setOther(qi, t)}
              multiline
            />
          </View>
        );
      })}
      <TouchableOpacity
        style={[styles.permBtn, styles.qSubmitBtn, !ready && styles.qSubmitDisabled]}
        onPressIn={() => impactHaptic('medium')}
        onPress={() => ready && onRespond?.(q.requestId, answers)}
        disabled={!ready}
        activeOpacity={0.85}
      >
        <Text style={[styles.qSubmitText, !ready && styles.qSubmitTextDisabled]}>Send answer</Text>
      </TouchableOpacity>
    </View>
  );
}

const IS_IOS = Platform.OS === 'ios';

/**
 * The panel's height with the keyboard down (`rest`), with the keyboard where
 * it is this frame (`lifted`), and what the keyboard has taken off it (`take`).
 *
 * Every point the dock rises is a point of headroom lost under the chat
 * header, so the panel gives back exactly that much: the cap is the room left,
 * and compact → expanded is interpolated inside it. Rounded to whole points:
 * sub-point heights make Yoga re-solve this subtree on frames where nothing
 * visibly moved.
 *
 * A worklet — the animated styles call it on the UI thread — and plain
 * arithmetic, so JS calls it too.
 */
export function consoleHeights(lift, maxHeight, progress) {
  'worklet';
  const restCap = Math.max(MIN_PANEL_HEIGHT, maxHeight);
  const liftCap = Math.max(MIN_PANEL_HEIGHT, maxHeight - lift);
  const restCompact = Math.min(COMPACT_MAX_HEIGHT, restCap);
  const liftCompact = Math.min(COMPACT_MAX_HEIGHT, liftCap);
  const rest = Math.round(restCompact + (restCap - restCompact) * progress);
  const lifted = Math.round(liftCompact + (liftCap - liftCompact) * progress);
  return { rest, lifted, take: rest - lifted };
}

/**
 * How far the transcript slides UP inside its box while the keyboard has
 * `take` points of the panel. `slack` is the empty room under the log's last
 * line: a short log has plenty and need not move at all; a log that fills the
 * box has none and rides the whole way, so its newest line stays in view.
 */
/**
 * ── THE LOG IS WINDOWED ────────────────────────────────────────────────
 *
 * Mark, 2026-11-28: "the keyboard is slow on open only when the claude
 * log opens because it fetches and loads too much at once ... load it in
 * chunks and load more on scroll".
 *
 * The session keeps the last thousand lines (useClaudeSession's
 * MAX_LINES) and this used to mount every one of them — in a plain
 * ScrollView, with no virtualisation, and several of them carrying a
 * nested horizontal ScrollView of their own. Opening the keyboard
 * resizes this panel, which re-lays-out every row that is mounted; at a
 * thousand rows that is the stall, and it lands exactly when the
 * keyboard is trying to animate.
 *
 * So only the most recent CHUNK are mounted. Nothing about the live feed
 * changes — new lines still append and the view is still pinned to the
 * bottom, because the window is taken from the END.
 *
 * How big a chunk, and how big a widening, is the contract this shares with
 * the session hook — see ../claudeLogSizes. Re-exported here because every
 * reader of this file (and its tests) already looks for LOG_CHUNK in it.
 */
export { LOG_CHUNK, LOG_STEP };

/**
 * How long the log must sit at its tail with nothing arriving before the
 * window collapses back to one chunk. Long enough that a glance at the
 * newest line on the way back up to the history you were reading does not
 * throw that history away; short enough that it has happened by the time
 * you reach for the composer. See the effect that uses it.
 */
export const IDLE_COLLAPSE_MS = 2500;

/**
 * How close to the newest line still counts as being ON it.
 *
 * Generous on purpose: this decides whether the log FOLLOWS new output, and
 * a sub-pixel drift at the end of a fling must not read as "the user has
 * scrolled away" and strand them off the live tail.
 */
export const TAIL_SLACK = 24;

/** Is the log at its newest line? The slack absorbs sub-pixel scroll ends. */
export function isAtTail({ contentOffset, layoutMeasurement, contentSize }, slack = TAIL_SLACK) {
  return distanceFromTail({ contentOffset, layoutMeasurement, contentSize }) <= slack;
}

/** How far above the newest line the view is sitting, in points. Zero at the
 *  tail, and zero for a log too short to scroll. */
export function distanceFromTail({ contentOffset, layoutMeasurement, contentSize }) {
  const y = contentOffset?.y ?? 0;
  const view = layoutMeasurement?.height ?? 0;
  const content = contentSize?.height ?? 0;
  // A log shorter than its box has no scroll to do and is always at its tail.
  if (content <= view) return 0;
  return Math.max(0, content - (y + view));
}

/**
 * How far up you have to be before the jump-to-latest pill appears.
 *
 * Deliberately much bigger than `isAtTail`'s slack: that one decides whether
 * the log FOLLOWS the newest line, and wants to be generous so a one-pixel
 * drift does not strand you. This decides whether a control appears over the
 * text, and a pill that blinks in and out on a flick is worse than no pill.
 * Roughly a third of the compact panel.
 */
export const JUMP_PILL_AFTER = 96;

/**
 * ── HOW MUCH HAS ARRIVED SINCE YOU STOPPED LOOKING ──────────────────────
 *
 * Mark, 2026-12-02: "even if there are new realtime logs just have a button
 * overlay appear saying scroll down to latest (show updates) but just remain
 * on current scroll location".
 *
 * `seenId` is the last line the view was pinned to while it was following.
 * Counting from the END is what makes this cheap AND what makes it immune to
 * loading history: a page prepended ABOVE the mark does not change how many
 * lines sit below it.
 *
 * `null` means "I cannot tell you" — there is no mark yet (a session just
 * opened) or the mark has fallen off the window (the transcript was cleared
 * by a re-attach, or trimmed by a burst longer than the whole cap). Every one
 * of those is a FRESH LOAD, and the caller follows the tail rather than
 * inventing a count; see the effect that uses it.
 */
export function newSince(lines, seenId) {
  if (!seenId) return null;
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    if (lines[i].id === seenId) return lines.length - 1 - i;
  }
  return null;
}

/**
 * The slice to mount, and how much is being held back.
 *
 * Pure, because the off-by-one here is the difference between "80 lines
 * and 920 hidden" and quietly dropping the newest line.
 */
export function logWindow(lines, shown) {
  const total = lines.length;
  const take = Math.max(1, shown);
  if (total <= take) return { visible: lines, older: 0 };
  return { visible: lines.slice(total - take), older: total - take };
}

/**
 * ── ONE LINE OF THE LOG ────────────────────────────────────────────────
 *
 * Mark, 2026-11-28: "optimize the Claude log again for lazy loading".
 *
 * Windowing the log stopped a thousand rows being MOUNTED. This stops the
 * eighty that are from being RECONCILED over and over: the console
 * re-renders on every line that arrives, and an inline map re-runs its
 * whole body each time, rebuilding eighty rows to add one. On a busy
 * stream that is the window squared.
 *
 * Memoized on `line` and `styles`, both of which are now stable — a line
 * is frozen once pushed, and the styles are memoized on the theme. So a
 * new line costs one new row and nothing else.
 *
 * The login URL is matched in here rather than in the map, so the regex
 * runs once per line for the life of the line instead of once per line
 * per render.
 */
const LogLine = React.memo(function LogLine({ line, styles }) {
  const url = line.kind === 'login' ? (line.text.match(/https?:\/\/\S+/) || [])[0] : null;
  return (
    <View style={styles.lineRow}>
      {line.kind === 'banner' ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.bannerScroll}>
          <Text style={styles.bannerLine}>{line.text}</Text>
        </ScrollView>
      ) : line.kind === 'user' ? (
        <Text style={styles.userLine} selectable>{`› ${line.text}`}</Text>
      ) : line.kind === 'assistant' ? (
        <Text style={styles.assistantLine} selectable>{line.text}</Text>
      ) : line.kind === 'tool' ? (
        <Text style={styles.toolLine} selectable>{`  ⚒ ${line.text}`}</Text>
      ) : line.kind === 'error' ? (
        <Text style={styles.errorLine} selectable>{`  ✗ ${line.text}`}</Text>
      ) : line.kind === 'result' ? (
        <Text style={styles.resultLine} selectable>{`  ✓ ${line.text}`}</Text>
      ) : (
        <Text style={styles.metaLine} selectable>{line.text}</Text>
      )}
      {url ? (
        <TouchableOpacity style={styles.linkBtn} onPress={() => Linking.openURL(url).catch(() => {})}>
          <Icon name="open-in-new" size={13} color="#fff" />
          <Text style={styles.linkBtnText}>Open sign-in page</Text>
        </TouchableOpacity>
      ) : null}
    </View>
  );
});

export function transcriptShift(take, slack) {
  'worklet';
  const shift = take - slack;
  return shift > 0 ? shift : 0;
}

/** One empty list for every render, so "no lines" is not a new array each time. */
const NO_TRANSCRIPT = Object.freeze([]);

export default function ClaudeConsole({ transcript: transcriptProp = NO_TRANSCRIPT, transcriptStore, logEpoch = 0, logHasMore = false, onLoadEarlier, active, live = true, onToggleLive, mode, permissions = [], onRespondPermission, questions = [], onRespondQuestion, expanded, keyboard, maxHeight = COMPACT_MAX_HEIGHT, dockLiftBase = 0, visible = true }) {
  const { theme } = useTheme();
  // The lines come from the session's store when there is one, so a batch of
  // them renders THIS panel and not the screen holding it. The prop is still
  // honoured for a caller that has the lines in hand.
  const storedTranscript = useTranscript(transcriptStore);
  const transcript = transcriptStore ? storedTranscript : transcriptProp;
  /**
   * MEMOIZED ON THE THEME.
   *
   * `createStyles` calls `StyleSheet.create` and returns a NEW object, and
   * it was doing that on every single render of a panel that re-renders on
   * every line of a live stream. That is wasted work on its own — and it is
   * also what makes memoizing anything below here impossible, because a
   * fresh `styles` identity fails every props comparison it is passed to.
   */
  const styles = useMemo(() => createStyles(theme), [theme]);
  const scrollRef = useRef(null);

  /**
   * How many lines are mounted. See `logWindow`.
   *
   * Grows a chunk at a time when the log is scrolled to its top, and
   * resets whenever the session clears the transcript — a new session
   * should not inherit the last one's scrollback.
   *
   * …and whenever you LEAVE THE CHAT (`logEpoch`, bumped by the hook's
   * `suspend`). Mark, 2026-11-30: a log read back to seven hundred rows
   * kept all seven hundred mounted for the rest of the app's life,
   * including every keyboard open after that — the 2026-11-28 stall,
   * arriving by the side door and outliving the page it was opened on.
   * Collapsing costs nothing: `logWindow` takes from the END, so the lines
   * you come back to are the ones that stay.
   */
  const [shown, setShown] = useState(LOG_CHUNK);
  const growing = useRef(false);
  useEffect(() => {
    if (transcript.length === 0) setShown(LOG_CHUNK);
  }, [transcript.length]);
  useEffect(() => {
    setShown(LOG_CHUNK);
    // Leaving the chat ends the reading position with it: come back and the
    // log follows again, with no count carried over from last time.
    atBottomRef.current = true;
    seenIdRef.current = null;
    setAtTail(true);
    setAwayFar(false);
    setPending(0);
  }, [logEpoch]);
  /**
   * MEMOIZED. `logWindow` slices up to a thousand entries down to the window,
   * and this panel re-renders on every line that arrives — so unmemoized it
   * ran that slice per line AND handed `.map` a fresh array each time, which
   * rebuilds all eighty row elements to add one. `LogLine` is memoized and
   * bails out of re-rendering, but only after eighty elements have been
   * allocated and eighty prop comparisons made.
   */
  const { visible: shownLines, older } = useMemo(
    () => logWindow(transcript, shown),
    [transcript, shown],
  );

  /**
   * Tell the telemetry how much log is mounted, so a stall recorded
   * while this is up says what it was carrying.
   *
   * This is the dimension that was missing when Mark asked at what point
   * the keyboard starts to drag: we could see that the Turtle screen had
   * the worst stalls in the app and had no way to say what it had on it
   * at the time. Bucketed to the nearest twenty — the question is "is it
   * eighty or is it eight hundred", never "was it 143 or 144", and a
   * distinct meta per line count would fragment the table the way the
   * share ids did.
   */
  useEffect(() => {
    if (!visible || !active) return undefined;
    setLoad(`log:${Math.round(shownLines.length / 20) * 20}`);
    return () => setLoad(null);
  }, [visible, active, shownLines.length]);
  /**
   * Show more of the log.
   *
   * TWO LAYERS, and they are asked in order. The phone holds a window of the
   * session, not the session: widening `shown` reveals lines it already has,
   * and once those run out the next chunk is a REQUEST to the pond
   * (`onLoadEarlier`) rather than something it was handed on arrival. That is
   * what keeps a catch-up to one small page however long the session ran.
   */
  const showEarlier = useCallback(() => {
    growing.current = true;
    if (older > 0) { setShown((n) => n + LOG_STEP); return; }
    onLoadEarlier?.();
  }, [older, onLoadEarlier]);

  /** Is there anything left to show, here or on the pond? */
  const canShowEarlier = older > 0 || logHasMore;

  /**
   * ── AND IT COLLAPSES AGAIN WHEN YOU ARE DONE READING ───────────────────
   *
   * The window only ever GREW. Leaving the chat reset it (2026-11-30), but
   * stay on the page — which is what you do when you are working — and an
   * afternoon of scrolling back leaves six or seven hundred rows mounted for
   * the rest of the visit, and every keyboard open after that pays for them.
   * That is the 2026-11-28 stall again, by the remaining side door.
   *
   * So it goes back to one chunk once you are at the live tail and the output
   * has stopped. Both halves matter:
   *
   *  · AT THE TAIL, because scrolled up IS reading history, and pulling the
   *    rows out from under that is the one thing this must never do.
   *  · AND IDLE, because unmounting five hundred rows is itself a commit —
   *    cheap once, but not something to do in the middle of a stream, which
   *    is exactly when a dropped frame would be seen.
   *
   * Costs nothing when it fires: `logWindow` takes from the END, so the lines
   * at the tail you are looking at are precisely the ones that stay.
   */
  const atBottomRef = useRef(true);
  /**
   * ── THE LOG FOLLOWS, OR IT HOLDS STILL ─────────────────────────────────
   *
   * Mark, 2026-12-02: "on loading more of the chat on scroll up dont make
   * the chat scroll down to latest everytime, even if there are new realtime
   * logs ... but just remain on current scroll location and load more above
   * (only scroll to latest on initial session open)".
   *
   * `atTail` is the whole rule: at the tail the view follows the newest line;
   * off it, nothing may move the view — not a line arriving, not a page of
   * history landing above, not the keyboard. What arrived instead goes on a
   * pill, and you come back when you choose to.
   *
   * It is BOTH a ref and state on purpose. The ref is read inside scroll
   * handlers and timers that must not re-render; the state is what the pill
   * and the idle timer below are allowed to see. They are written together,
   * once, on the TRANSITION — never per scroll frame.
   */
  const [atTail, setAtTail] = useState(true);
  /**
   * …and whether you are a GOOD WAY up, which is a different question. The
   * pill waits for this so a flick that lands a few points off the tail does
   * not flash a control over the text. Written on every scroll event, but
   * it is a boolean that rarely changes and React bails out when it does not.
   */
  const [awayFar, setAwayFar] = useState(false);
  /** How many lines have arrived since the view stopped following. */
  const [pending, setPending] = useState(0);
  /** The last line the view was pinned to while following. See `newSince`. */
  const seenIdRef = useRef(null);
  // The newest line's id, kept current for the handlers below without making
  // them depend on the array.
  const lastIdRef = useRef(null);
  lastIdRef.current = transcript.length ? transcript[transcript.length - 1].id : null;

  /** Follow again: mark the newest line as seen, drop the count, go there. */
  const jumpToLatest = useCallback(() => {
    atBottomRef.current = true;
    seenIdRef.current = lastIdRef.current;
    setAtTail(true);
    setAwayFar(false);
    setPending(0);
    tapHaptic();
    scrollRef.current?.scrollToEnd({ animated: true });
  }, []);

  useEffect(() => {
    if (shown <= LOG_CHUNK) return undefined;
    const id = setTimeout(() => {
      if (!atBottomRef.current) return;
      growing.current = false;
      setShown(LOG_CHUNK);
    }, IDLE_COLLAPSE_MS);
    return () => clearTimeout(id);
  }, [shown, transcript.length, atTail]);
  // Whether the card is opened to its full-height view. The state itself lives
  // in TurtleScreen (passed down): the dock has to reserve a FIXED slot of the
  // matching size, and it can only do that if it knows which state we're in.
  // Opens EXPANDED by default the moment a session starts, so the whole
  // transcript is visible straight away; the user taps the collapse control to
  // minimize it back to the compact card.

  // The panel height is driven ENTIRELY on the UI thread so it tracks the
  // keyboard frame-for-frame. TurtleScreen lifts the whole dock above the
  // keyboard, carrying this panel up with it; rather than fight that lift with a
  // counter-shrink (the old, fragile approach), we simply size the panel to the
  // ROOM that's actually free between the chat header and the composer. Because
  // the height is re-derived from that room every frame, it can never exceed it
  // — so the top stays pinned just under the header with no overshoot or jump,
  // in BOTH the compact and expanded states.
  //
  // `maxHeight` is that room with the keyboard DOWN, measured by TurtleScreen
  // (screen − status bar − chat header − pomodoro card − composer group − two
  // PANEL_GAPs). It is deliberately keyboard-INDEPENDENT: TurtleScreen reserves
  // a fixed slot of that size in the dock, so the dock's own layout never
  // changes while the keyboard moves. Only THIS view's height animates — the
  // chat list, the composer and the dock are pure transforms. That is what took
  // the stutter out of the lift: there is no per-frame Yoga pass outside this
  // card, and no per-frame onLayout → setState round-trip on the JS thread.
  //
  // CRITICAL: the keyboard shared value is passed in from TurtleScreen — the
  // SAME instance that drives the column lift (and the header's counter-lift).
  // A second, local useAnimatedKeyboard() here would track the OS keyboard on
  // its own timeline; the two desync DURING an open animation (only when the
  // keyboard rises while the session is already open), so the panel's shrink
  // lagged the column's lift and its top slid up UNDER the fixed chat header.
  // One source of truth = the shrink and the lift are always the same frame.
  // 0 = compact, 1 = expanded. Animated on toggle; both endpoints are clamped to
  // the available room inside the worklet, so the open/close motion and the
  // keyboard shrink compose into one smooth resize.
  const expandProgress = useSharedValue(1);
  useEffect(() => {
    expandProgress.value = withTiming(expanded ? 1 : 0, {
      duration: RESIZE_DURATION,
      easing: RESIZE_EASING,
    });
  }, [expanded]);

  /**
   * THE BACKDROP ARRIVES AND LEAVES, rather than appearing and vanishing.
   *
   * `visible` is the session; the component stays mounted for the length of
   * the fade after it clears (TurtleScreen holds it), which is the only way a
   * fade-OUT can exist at all — an unmounted view cannot animate.
   *
   * Starts at 0 on the very first frame so an opening session fades IN from
   * nothing instead of flashing at full strength and then animating.
   */
  const appear = useSharedValue(0);
  useEffect(() => {
    appear.value = withTiming(visible ? 1 : 0, {
      duration: CONSOLE_FADE_MS,
      easing: RESIZE_EASING,
    });
  }, [visible, appear]);

  const animatedPanelStyle = useAnimatedStyle(() => {
    'worklet';
    const kb = keyboard ? keyboard.height.value : 0;
    // How far TurtleScreen has lifted the dock this frame. EXACTLY the same
    // expression its sessionDockLift worklet uses (keyboard height above the
    // dock's resting occupancy), read off the SAME shared value — so the shrink
    // and the lift are computed from one number in one frame and can never
    // desync. Every point the dock rises is a point of headroom lost under the
    // chat header, so the panel gives back exactly that much.
    const lift = Math.max(kb - dockLiftBase, 0);
    return {
      height: consoleHeights(lift, maxHeight, expandProgress.value).lifted,
      opacity: appear.value,
    };
  });

  // ── THE TRANSCRIPT'S BOX KEEPS ONE SIZE WHILE THE KEYBOARD MOVES ──────────
  // The panel above changes height every frame, and the transcript used to
  // fill it (flex: 1) — so the ScrollView was resized every frame too. On the
  // way UP that is harmless: a box that shrinks keeps its scroll position.
  // On the way DOWN it grows, and a log scrolled to its end is then past the
  // new end on every frame: iOS re-clamps the offset, and React Native
  // answers every one of those with a state update — a whole-tree commit,
  // per frame, on top of the one that moves the panel. That was the keyboard
  // lagging on its way down, only in a session, only with a log loaded.
  //
  // So the box no longer changes: it hangs out of the bottom of its slot by
  // exactly what the keyboard took (`bottom: -take`, so its height is the
  // slot's plus `take` — the resting height, always), the slot clips it, and
  // the log slides up inside on a transform to keep its newest line in view.
  // Nothing is scrolled, so there is nothing to clamp.
  //
  // iOS only. Android has no such clamp-per-frame cost and keeps the resize.
  const slack = useSharedValue(0);
  const boxHeightRef = useRef(0);
  const contentHeightRef = useRef(0);
  const transcriptHoldStyle = useAnimatedStyle(() => {
    'worklet';
    if (!IS_IOS) return { bottom: 0, transform: [{ translateY: 0 }] };
    const kb = keyboard ? keyboard.height.value : 0;
    const lift = Math.max(kb - dockLiftBase, 0);
    const take = consoleHeights(lift, maxHeight, expandProgress.value).take;
    return { bottom: -take, transform: [{ translateY: -transcriptShift(take, slack.value) }] };
  });

  // With the keyboard up, the top of the box is under the slot's edge by as
  // much as the log slid. Told to the ScrollView as a top inset — ONCE, after
  // the keyboard has settled — so the first lines can still be pulled into
  // view. Never during the ride: this is state.
  const keyboardUpRef = useRef(0);
  const [hiddenTop, setHiddenTop] = useState(0);
  const roomRef = useRef({});
  roomRef.current = { dockLiftBase, maxHeight, expanded };
  const noteTranscript = () => {
    const box = boxHeightRef.current;
    const free = box > 0 ? Math.max(box - contentHeightRef.current, 0) : 0;
    slack.value = free;
    let next = 0;
    if (IS_IOS && keyboardUpRef.current > 0 && box > 0) {
      const room = roomRef.current;
      const lift = Math.max(keyboardUpRef.current - room.dockLiftBase, 0);
      next = transcriptShift(consoleHeights(lift, room.maxHeight, room.expanded ? 1 : 0).take, free);
    }
    setHiddenTop((prev) => (prev === next ? prev : next));
  };
  useEffect(() => {
    noteTranscript();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [expanded, maxHeight, dockLiftBase]);
  // The inset has just come on (the keyboard is up). Setting an inset must not
  // move the log, and on a log already at its end it does not — but say so,
  // rather than depend on it: the newest line is what has to be in view.
  // Only while FOLLOWING: if you are reading history, the keyboard coming up
  // is not a reason to lose your place.
  const topHidden = hiddenTop > 0;
  useEffect(() => {
    if (topHidden && atBottomRef.current) scrollRef.current?.scrollToEnd({ animated: false });
  }, [topHidden]);

  /**
   * Keep the newest line in view as output streams in — BUT ONLY IF THE VIEW
   * IS ALREADY THERE.
   *
   * This used to fire on every change of the transcript's length, full stop.
   * So reading back through a session was a fight: every line Claude wrote
   * yanked you to the bottom, and so did the page of history you had just
   * asked for, because a prepend changes the length too.
   *
   * Three cases, and the middle one is the feature:
   *
   *   · NO MARK YET (`newSince` → null) — a session just opened, or a
   *     re-attach replaced the whole transcript. A fresh load lands on the
   *     newest line, which is Mark's "only scroll to latest on initial
   *     session open".
   *   · FOLLOWING (at the tail) — stay pinned to the newest line.
   *   · HELD (scrolled up) — do not move. Count what arrived and let the
   *     pill say so.
   *
   * Re-runs on `expand` too, so opening the full view lands on the latest
   * line — under the same rule, so expanding while reading history keeps
   * your place.
   *
   * Skipped while the live view is paused: the transcript is frozen, so
   * there is nothing to chase, and the resume replay re-runs this once it
   * has caught up.
   */
  useEffect(() => {
    if (!live) return undefined;
    const since = newSince(transcript, seenIdRef.current);
    if (since !== null && !atBottomRef.current) {
      setPending(since);
      return undefined;
    }
    // A fresh load starts following again whatever the last session left
    // behind — otherwise coming back to a chat you had scrolled up in would
    // land on the newest line AND show a pill offering to take you there.
    if (since === null) { atBottomRef.current = true; setAtTail(true); setAwayFar(false); }
    seenIdRef.current = lastIdRef.current;
    setPending(0);
    const id = setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 50);
    return () => clearTimeout(id);
  }, [transcript, expanded, live]);

  // The keyboard shrinks the panel, and a ScrollView keeps its contentOffset
  // when its frame shrinks — so without this the newest line would scroll out of
  // view the moment the composer is focused, with no new output to re-trigger
  // the effect above. One listener, fired once per transition (not per frame).
  useEffect(() => {
    const shown = Keyboard.addListener('keyboardDidShow', (e) => {
      keyboardUpRef.current = e?.endCoordinates?.height || 0;
      noteTranscript();
      // …and only if the log was following. Reaching for the composer while
      // reading something further up must not throw that place away.
      if (atBottomRef.current) scrollRef.current?.scrollToEnd({ animated: true });
    });
    const hidden = Keyboard.addListener('keyboardDidHide', () => {
      keyboardUpRef.current = 0;
      noteTranscript();
    });
    return () => { shown.remove(); hidden.remove(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const isLogin = mode === 'login';
  const paused = active && !isLogin && !live;
  /**
   * The pill shows when the log is HELD and there is a reason to offer the
   * way back: either you are a good way up, or something arrived while you
   * were reading. Never at the tail — there is nothing to go to.
   */
  const showJump = !atTail && (awayFar || pending > 0);

  return (
    // The LOG's box: transparent, because the surface under it is
    // ClaudeBackdrop's and runs the full height of the page. Only the height
    // animates here, on a plain Animated.View, which is cheap — the blur it
    // used to carry is a layer somebody else owns now and never resizes.
    // Lifted with the keyboard by TurtleScreen.
    <Animated.View style={[styles.panel, animatedPanelStyle]}>
      {/* No card header. The session's title and its controls (live, Stop,
          expand, minimize) live on the CHAT HEADER now — see
          ClaudeSessionControls — so the entire overlay is log surface. */}

      {/* Pending approval + question cards — pinned above the transcript so
          they're always in view, not scrolled away. */}
      {(permissions.length > 0 || questions.length > 0) && (
        <Animated.View
          entering={FadeIn.duration(220)}
          exiting={FadeOut.duration(160)}
          style={styles.permList}
        >
          {permissions.map((perm) => (
            <PermissionCard
              key={perm.requestId}
              perm={perm}
              onRespond={onRespondPermission}
              theme={theme}
              styles={styles}
            />
          ))}
          {questions.map((q) => (
            <QuestionCard
              key={q.requestId}
              q={q}
              onRespond={onRespondQuestion}
              theme={theme}
              styles={styles}
            />
          ))}
        </Animated.View>
      )}

      {/* Paused banner — the live stream is off; the session is still working
          server-side. Tap to go live and catch up. */}
      {paused && (
        <Animated.View entering={FadeIn.duration(220)} exiting={FadeOut.duration(160)}>
          <TouchableOpacity activeOpacity={0.7} onPress={onToggleLive} style={styles.pausedBanner}>
            <Icon name="pause-circle-outline" size={14} color={theme.colors.accentWarning} />
            <Text style={styles.pausedText} numberOfLines={2}>
              Live log paused — Claude is still working in the background. Tap to go live & catch up.
            </Text>
          </TouchableOpacity>
        </Animated.View>
      )}

      {/* The slot is what the panel has left for the log; the box inside it
          keeps its resting height (see transcriptHoldStyle). */}
      <View style={styles.bodySlot}>
      <Animated.View style={[styles.bodyHold, transcriptHoldStyle]}>
      {transcript.length === 0 ? (
        /* NOTHING TO SCROLL, SO NO SCROLL VIEW. "Keep the first visible line in
           place" starts at the second row, and iOS keeps the last row it found.
           With one row it never finds another: each update moved the log by the
           same amount again, which was an update, for ever. "Starting Claude"
           was a million points down the page, the log looked empty, and the
           phone spent 90% of a core on it behind every other tab (2026-12-31). */
        <View
          style={[styles.body, styles.bodyExpanded, styles.bodyContent]}
          onLayout={(e) => {
            boxHeightRef.current = e.nativeEvent.layout.height;
            contentHeightRef.current = 0;
            noteTranscript();
          }}
          testID="claude-log-empty"
        >
          <Text style={styles.metaLine}>
            {isLogin ? 'Starting sign-in…' : paused ? 'What Claude writes shows here when you go live.' : 'Starting Claude…'}
          </Text>
        </View>
      ) : (
      <ScrollView {...scrollIndicator({ top: hiddenTop })}
        ref={scrollRef}
        // ALWAYS flex:1. The panel now has a concrete Reanimated-driven height
        // in BOTH states, so the body must fill it every frame of the resize —
        // otherwise, on collapse, dropping flex:1 the instant `expanded` flips
        // would snap the transcript to ~0 height while the border animated down
        // around it (a two-part, janky motion). Filling the animated height
        // keeps it one smooth shrink/grow.
        style={[styles.body, styles.bodyExpanded]}
        contentContainerStyle={styles.bodyContent}
        keyboardShouldPersistTaps="handled"
        // What the slot hides of the top of the box while the keyboard is up
        // (iOS; zero otherwise) — the log can be pulled down past it.
        contentInset={{ top: hiddenTop, left: 0, bottom: 0, right: 0 }}
        onLayout={(e) => {
          boxHeightRef.current = e.nativeEvent.layout.height;
          noteTranscript();
        }}
        onContentSizeChange={(w, h) => {
          contentHeightRef.current = h;
          // A chunk that was just added is content appearing ABOVE the
          // viewport, not the log growing at the bottom — so it must not
          // be mistaken for new output and scrolled to.
          if (growing.current) { growing.current = false; return; }
          noteTranscript();
        }}
        /* Added content above the first visible row must not shove the
           view down. Without this, loading a chunk makes the log jump by
           exactly the height of what was loaded. */
        maintainVisibleContentPosition={{ minIndexForVisible: 1 }}
        scrollEventThrottle={64}
        onScroll={(e) => {
          // Whether we are at the newest line decides TWO things: whether the
          // window may collapse (see IDLE_COLLAPSE_MS) and whether the log
          // follows new output at all. A ref, because this runs on every
          // scroll frame; the state beside it is written only on the
          // TRANSITION, which is what re-arms the idle timer and what the
          // pill watches.
          consoleStorm(e.nativeEvent?.contentOffset?.y);
          const away = distanceFromTail(e.nativeEvent);
          const tail = away <= TAIL_SLACK;
          if (tail !== atBottomRef.current) {
            atBottomRef.current = tail;
            // Arriving back at the newest line IS reading it: the count goes,
            // and the mark moves up to meet it.
            if (tail) { seenIdRef.current = lastIdRef.current; setPending(0); }
            setAtTail(tail);
          }
          // The pill waits until you are a good way up, so a flick near the
          // bottom does not flash a control over the text — but anything that
          // has ARRIVED is worth offering straight away.
          setAwayFar(away > JUMP_PILL_AFTER);
          if (!canShowEarlier || growing.current) return;
          if (e.nativeEvent.contentOffset.y <= 24) showEarlier();
        }}
      >
        {canShowEarlier ? (
          /* THE EARLIER OUTPUT, and a way to ask for it.
             Scrolling to the top loads the next chunk on its own, but a
             gesture nobody has been told about is half a feature — and
             this doubles as the answer to "where did the rest go". */
          <Text
            style={styles.metaLine}
            onPress={showEarlier}
            suppressHighlighting
            accessibilityRole="button"
            testID="claude-log-earlier"
          >
            {older > 0
              ? `▲ ${older} earlier line${older === 1 ? '' : 's'} — tap or scroll up to load`
              : '▲ Earlier output — tap or scroll up to fetch it'}
          </Text>
        ) : (
          /* Row 0 is always there, so the lines start at row 1, which is where
             `minIndexForVisible` starts looking. A log of ONE line would run
             away the same way otherwise (see the empty log above). */
          <View collapsable={false} style={styles.logTop} testID="claude-log-top" />
        )}
        {shownLines.map((line) => (
          <LogLine key={line.id} line={line} styles={styles} />
        ))}
      </ScrollView>
      )}
      </Animated.View>

      {/* ── BACK TO THE NEWEST LINE ──────────────────────────────────────
          The log holds its place now, so this is the way forward again —
          and the only thing that says output arrived while you were
          reading. Over the log rather than above it: the panel has no
          chrome to put a row in, and a band would cost the log a line's
          worth of height for the whole session to show something that is
          true for a few seconds of it.

          box-none on the wrapper so the band it sits in does not swallow
          taps meant for the text behind it. */}
      {showJump && (
        <Animated.View
          pointerEvents="box-none"
          entering={FadeIn.duration(160)}
          exiting={FadeOut.duration(120)}
          style={styles.jumpWrap}
        >
          <TouchableOpacity
            onPress={jumpToLatest}
            activeOpacity={0.85}
            style={[styles.jumpPill, pending > 0 && styles.jumpPillNew]}
            accessibilityRole="button"
            accessibilityLabel={pending > 0
              ? `Show ${pending} new log line${pending === 1 ? '' : 's'}`
              : 'Scroll down to the latest output'}
            testID="claude-log-jump"
          >
            <Icon
              name="chevron-double-down"
              size={15}
              color={pending > 0 ? theme.colors.accentInk : theme.colors.textSecondary}
            />
            <Text style={[styles.jumpText, pending > 0 && styles.jumpTextNew]} numberOfLines={1}>
              {pending > 0
                ? `${pending > 99 ? '99+' : pending} new line${pending === 1 ? '' : 's'}`
                : 'Latest'}
            </Text>
          </TouchableOpacity>
        </Animated.View>
      )}
      </View>
    </Animated.View>
  );
}

const MONO = Platform.OS === 'ios' ? 'Menlo' : 'monospace';

const createStyles = (theme) => StyleSheet.create({
  panel: {
    // The LOG's box, and nothing else: no chrome, no surface of its own.
    // What was a card became a backdrop (2026-11-22), and the backdrop then
    // became the page's own layer (ClaudeBackdrop, 2026-11-25) so it could
    // run the full height behind the composer. This is transparent and sits
    // ON that.
    backgroundColor: 'transparent',
    overflow: 'hidden',
    // Height is driven inline by Reanimated (animatedPanelStyle): it
    // interpolates between COMPACT_MAX_HEIGHT and the keyboard-capped
    // expanded height, so collapse/expand AND the keyboard shrink are one
    // smooth motion (see expandProgress + useAnimatedKeyboard / RESIZE_*).
  },
  // (The card header's styles — title, status pill, live/stop buttons — moved
  // to ClaudeSessionControls with the controls themselves. Nothing here draws a
  // chrome row any more: the panel is log surface from its top edge down.)
  pausedBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginHorizontal: 12,
    // marginTop clears the card's top curve when this banner is the panel's
    // first child (no header above it any more).
    marginTop: 10,
    marginBottom: 6,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 8,
    backgroundColor: `${theme.colors.accentWarning}1A`,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: `${theme.colors.accentWarning}55`,
  },
  pausedText: { flex: 1, fontSize: 12, color: theme.colors.textSecondary, lineHeight: 16 },

  // ── The jump-to-latest pill ───────────────────────────────────────────
  // Centred over the foot of the log. The wrapper spans the width so the
  // pill can centre itself without being measured, and takes no touches of
  // its own (box-none at the render site) so the log behind it still scrolls
  // and its text is still selectable either side of the pill.
  jumpWrap: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 10,
    alignItems: 'center',
  },
  jumpPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 16,
    backgroundColor: theme.colors.surfaceElevated,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: theme.colors.border,
    ...depth(theme, 'card'),
  },
  // Something ARRIVED while you were reading: the same pill in the accent,
  // so "there is more" and "go back down" are one control and not two.
  jumpPillNew: {
    backgroundColor: `${theme.colors.accentInfo}22`,
    borderColor: `${theme.colors.accentInfo}66`,
  },
  jumpText: { fontSize: 12, fontWeight: '700', color: theme.colors.textSecondary },
  jumpTextNew: { color: theme.colors.accentInk },
  // What the panel has left for the log. Clips the box, which is taller than
  // it whenever the keyboard is up.
  bodySlot: { flex: 1, overflow: 'hidden' },
  // The box: pinned to the slot on three sides, its bottom driven by the
  // keyboard so that its HEIGHT never changes.
  bodyHold: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 },
  body: { paddingHorizontal: 14 },
  // The panel has a concrete (Reanimated-animated) height in BOTH states, so
  // the scroll body fills the remaining space (flex:1) in both — letting the
  // view occupy all its room even with little/no log, and keeping the body in
  // lockstep with the height during the resize. Always applied (see ScrollView).
  bodyExpanded: { flex: 1 },
  // With no header row above it, the first line would otherwise start inside
  // the card's 28pt corner curve — the top padding stands in for the chrome
  // that used to hold it clear.
  bodyContent: { paddingTop: 16, paddingBottom: 12, gap: 6 },
  // Takes back the gap the empty first row would add above the first line.
  logTop: { marginBottom: -6 },
  lineRow: {},
  bannerScroll: { marginVertical: 4 },
  bannerLine: { fontFamily: MONO, fontSize: 11, lineHeight: 14, color: theme.colors.accentInk },
  userLine: { fontFamily: MONO, fontSize: 12.5, lineHeight: 18, color: theme.colors.textPrimary, fontWeight: '700' },
  assistantLine: { fontSize: 14, lineHeight: 20, color: theme.colors.textPrimary },
  toolLine: { fontFamily: MONO, fontSize: 12, lineHeight: 17, color: theme.colors.accentInk },
  errorLine: { fontFamily: MONO, fontSize: 12.5, lineHeight: 18, color: theme.colors.accentError },
  resultLine: { fontFamily: MONO, fontSize: 12, lineHeight: 17, color: theme.colors.accentSuccess },
  metaLine: { fontFamily: MONO, fontSize: 11.5, lineHeight: 16, color: theme.colors.textTertiary },
  linkBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 6,
    marginTop: 8,
    marginBottom: 2,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 8,
    backgroundColor: theme.colors.accentInfo,
  },
  linkBtnText: { color: inkOn(theme.colors.accentInfo), fontSize: 13, fontWeight: '700' },

  // Approval cards
  permList: {
    paddingHorizontal: 10,
    // Clears the card's top curve — same reason as bodyContent's paddingTop,
    // since an approval card can now be the panel's first child.
    paddingTop: 14,
    gap: 8,
    borderBottomWidth: 0.5,
    borderBottomColor: theme.colors.border,
    paddingBottom: 10,
  },
  permCard: {
    backgroundColor: theme.colors.surfaceElevated,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: theme.colors.accentWarning,
    padding: 10,
    ...depth(theme, 'card'),
  },
  permHeaderRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 6 },
  permTitle: { flex: 1, fontSize: 13, fontWeight: '700', color: theme.colors.textPrimary },
  permDetail: {
    fontFamily: MONO,
    fontSize: 12,
    lineHeight: 17,
    color: theme.colors.textSecondary,
    marginBottom: 8,
  },
  permInput: {
    minHeight: 36,
    maxHeight: 90,
    backgroundColor: theme.colors.surface,
    borderRadius: 8,
    borderWidth: 0.5,
    borderColor: theme.colors.border,
    paddingHorizontal: 10,
    paddingVertical: 6,
    fontSize: 13,
    color: theme.colors.textPrimary,
    marginBottom: 8,
    textAlignVertical: 'top',
    ...depth(theme, 'control'),
  },
  permActions: { flexDirection: 'row', gap: 8 },
  permBtn: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 9,
    borderRadius: 8,
  },
  permDenyBtn: { backgroundColor: `${theme.colors.accentError}22` },
  permDenyText: { fontSize: 13, fontWeight: '700', color: theme.colors.accentError },
  permAllowBtn: { backgroundColor: theme.colors.accentSuccess },
  permAllowText: { fontSize: 13, fontWeight: '800', color: '#08270f' },

  // AskUserQuestion option-picker card
  qCard: {
    backgroundColor: theme.colors.surfaceElevated,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: theme.colors.accentInfo,
    padding: 10,
    ...depth(theme, 'card'),
  },
  qBlock: { marginBottom: 10 },
  qPrompt: { fontSize: 13, fontWeight: '600', color: theme.colors.textPrimary, marginBottom: 2 },
  qHint: { fontSize: 11, color: theme.colors.textTertiary, marginBottom: 6 },
  qChips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 8 },
  qChip: {
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface,
    maxWidth: '100%',
    ...depth(theme, 'control'),
  },
  qChipOn: {
    borderColor: theme.colors.accentInfo,
    backgroundColor: `${theme.colors.accentInfo}22`,
  },
  qChipText: { fontSize: 13, fontWeight: '600', color: theme.colors.textPrimary },
  qChipTextOn: { color: theme.colors.accentInk },
  qChipDesc: { fontSize: 11, color: theme.colors.textTertiary, marginTop: 2 },
  qChipDescOn: { color: theme.colors.accentInk },
  qSubmitBtn: { backgroundColor: theme.colors.accentInfo, marginTop: 2 },
  qSubmitDisabled: { backgroundColor: theme.colors.surface, borderWidth: 0.5, borderColor: theme.colors.border },
  qSubmitText: { fontSize: 13, fontWeight: '800', color: '#06212e' },
  qSubmitTextDisabled: { color: theme.colors.textTertiary },
});
