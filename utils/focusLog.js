/**
 * focusLog — a finished focus block, as a line in the main chat.
 *
 * Mark, 2026-12-04: "let the break completed notification in the chat appear
 * in the main chat as a timestamp log as a simple message and don't show it
 * in the Claude log chat (remove this overlay notification style) and let it
 * just be a message in the main chat that has buttons that bring you to the
 * planner focus tab to give options to continue a new focus session or break
 * (by default have the last focus session task)".
 *
 * ── What this replaces ─────────────────────────────────────────────────────
 * A 280pt card pinned above the composer with a Dismiss on it
 * (components/TimerMessage, deleted). It sat in the DOCK, which meant it sat
 * on top of whatever was in the dock — including the Claude session console,
 * where a finished coffee break has no business being. And being chrome
 * rather than content, it had to be dismissed by hand and then it was gone:
 * scroll back through the day and there was no sign the block ever happened.
 *
 * A chat message is the right shape for both halves of that. It is in the
 * transcript, in time order, with the clock on it — so it is a LOG, which is
 * what the dock card could never be — and it is behind the console rather
 * than over it, because the transcript is.
 *
 * ── It is local, and that is deliberate ───────────────────────────────────
 * The line is inserted into the screen's message list; it is NOT written to
 * `chat_logs`. The transcript is also the assistant's history, and a system
 * line about a coffee break would be fed to the model as context on every
 * turn after it. The same reasoning the pomodoro stats card already follows.
 *
 * Pure (no react-native imports), so the words, the freshness rule and the
 * hand-off to the planner are tested without a renderer.
 */
import { endedIdentity } from './pomodoroState';

export { endedIdentity };

/**
 * How old a finished block may be and still earn a line.
 *
 * NOT `ENDED_FRESH_MS`, and the difference is the point. That two-minute
 * window answers "did this just happen, right now, in front of me" — it is
 * what decides whether to fire confetti and whether the Lock Screen should
 * still be showing anything. This one answers "is this recent enough to be
 * worth writing down", which is a much longer moment.
 *
 * Two minutes was tried here and is wrong: the chat tab is where the line
 * goes, so a block that ends while you are in Photos is only noticed when you
 * come back — and coming back four minutes later would silently throw the
 * record away. Half an hour covers that and still refuses this morning's
 * break when the app cold-starts in the afternoon.
 */
export const LOG_WINDOW_MS = 30 * 60 * 1000;

/**
 * Is this ended block worth a line in the chat?
 *
 * The pond replays its last ended block to every socket that connects, so a
 * cold start — or a warm reconnect after the phone was in a pocket — hands us
 * a completion that may be hours old. Logging that would write this morning's
 * break into the middle of this afternoon's conversation, every time the app
 * reconnected. (Writing it TWICE is a different guard: the line is posted and
 * the ended state dismissed in the same breath, and the dismissal is
 * remembered across reloads.)
 */
export function isFreshEnd(state, now = Date.now()) {
  if (!state || (state.status !== 'completed' && state.status !== 'stopped')) return false;
  const endedAt = Number(state.endedAt);
  if (!Number.isFinite(endedAt)) return false;
  // A future stamp means a clock disagreement, not a block that has not ended
  // yet — treat it as now rather than throwing the line away.
  return now - endedAt < LOG_WINDOW_MS;
}

/** HH:MM in the phone's own format. */
const clock = (ms) => new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

/**
 * The line itself.
 *
 * One sentence, in the past tense, with the numbers someone actually wants:
 * what it was, how long it ran, and the window it filled. "Simple message" —
 * so no badge, no status pill, no card. The chat already puts a time on every
 * row; the span is here because a block has two ends and the second one is
 * the only one the row's own timestamp can show.
 *
 * A STOPPED block says stopped and reports what it actually ran, not what it
 * was set to. "Focus session completed · 25 min" on a block abandoned after
 * four is the kind of small lie that makes a log not worth reading.
 */
export function focusLogLine(state, now = Date.now()) {
  if (!state) return null;
  const isBreak = state.mode === 'break';
  const stopped = state.status === 'stopped';
  const startedAt = Number(state.startedAt);
  const endedAt = Number(state.endedAt);
  if (!Number.isFinite(startedAt) || !Number.isFinite(endedAt)) return null;

  // What it RAN, from its own two stamps — `totalDuration` is what it was set
  // to, which is a different number the moment anybody presses Stop.
  const ranMs = Math.max(0, endedAt - startedAt);
  const mins = Math.max(1, Math.round(ranMs / 60000));

  return {
    mode: isBreak ? 'break' : 'focus',
    stopped,
    // 'coffee' / 'brain' — the glyphs the two modes have worn everywhere else.
    icon: isBreak ? 'coffee' : 'brain',
    title: `${isBreak ? 'Break' : 'Focus session'} ${stopped ? 'stopped' : 'completed'}`,
    meta: `${mins} min · ${clock(startedAt)}–${clock(endedAt)}`,
    endedAt,
    // The row's own clock, for the log's left-hand column.
    at: clock(endedAt),
    // Only the relative day is interesting, and only once it is not today.
    day: dayWord(endedAt, now),
  };
}

/** '' for today, 'yesterday', or a short date — so a line that survived the
 *  night does not read as having happened this afternoon. */
function dayWord(endedAt, now) {
  const startOfToday = new Date(now).setHours(0, 0, 0, 0);
  const startOfEnded = new Date(endedAt).setHours(0, 0, 0, 0);
  const days = Math.round((startOfToday - startOfEnded) / 86400000);
  if (days <= 0) return '';
  if (days === 1) return 'yesterday';
  return new Date(endedAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

/**
 * THE LAST FOCUS SESSION'S TASK, as a hand-off rather than an answer.
 *
 * Mark: "by default have the last focus session task". The chat cannot answer
 * that — the pond's own pomodoro is a loose timer and its ended state carries
 * no task at all (utils/pomodoroState translates it away), and the chat has
 * no task list to resolve an id against.
 *
 * The planner has both: the focus log it already fetched, and every task. So
 * the button says WHO should answer rather than carrying a guess —
 * `focusTaskId: 'last'` means "whatever the most recent focus block was for",
 * resolved on arrival against live data. A task finished or deleted since is
 * dropped there, by the same rule that keeps it out of the recent list.
 */
export const LAST_FOCUS_TASK = 'last';

/**
 * Where a button on the line goes: the planner's Focus page, with the mode it
 * offers first and the task it should arrive carrying.
 *
 * Nothing starts a block from here. The ask is to be BROUGHT to the focus tab
 * and given the options — a chat button that silently began a 25-minute block
 * would be a tap you cannot take back, and the page's own two keys are the
 * place where a block begins.
 */
export function focusNavParams(mode) {
  return {
    focusView: mode === 'break' ? 'break' : 'focus',
    // A break is not task-linked anywhere in this app, so asking the planner
    // to resolve a task for one would set a task the break cannot use.
    focusTaskId: mode === 'break' ? null : LAST_FOCUS_TASK,
  };
}

/** The two keys under the line. */
export const FOCUS_LOG_ACTIONS = [
  { mode: 'focus', label: 'Focus again', icon: 'brain' },
  { mode: 'break', label: 'Take a break', icon: 'coffee' },
];

/**
 * The id of the block that is RUNNING, or null when nothing is.
 *
 * `endedIdentity`'s opposite number, and built the same way: the server's own
 * stamps, so it is stable across reloads and a genuinely new block never
 * matches the last one. `endedAt` is deliberately not in it — a live block
 * does not have one yet, and a block that acquires one has stopped being this.
 */
export const activeIdentity = (data) =>
  data && data.status === 'active' ? `${data.mode}:${data.startedAt}` : null;

/**
 * The chat, with every finished-block line taken out of it.
 *
 * Mark, 2026-12-10: "on starting a new focus session of any kind (break or
 * focus) let any past notification in chat be automatically dismissed."
 *
 * The line was built to be a LOG — in the transcript, in time order, with the
 * clock on it — and as a record of a morning that is still going it is right.
 * What it is not is something to still be reading once you have started the
 * next block: by then the two keys under it ("Focus again", "Take a break")
 * offer a decision you have already made, and the card is answering a
 * question nobody is asking any more.
 *
 * Returns the SAME array when there is nothing to take out. The chat list is
 * a React state array and a new one re-renders every row in the window; a
 * session starting while you are reading is not a reason to redraw the
 * conversation.
 */
export function withoutFocusLogs(messages) {
  if (!Array.isArray(messages)) return messages;
  const kept = messages.filter((m) => !(m && m.type === 'focusLog'));
  return kept.length === messages.length ? messages : kept;
}
