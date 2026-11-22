// iOS Live Activity for the running pomodoro (Tier 2, Option A).
//
// Uses expo-live-activity (Software Mansion). The timer countdown is rendered
// NATIVELY by iOS from the end date we set once (ProgressView(timerInterval:))
// — no per-second updates, works while the app is backgrounded or killed.
//
// Scope of this version (published lib is 0.4.2): a live COUNTDOWN for exactly
// as long as the block runs, and nothing afterwards — the card ends when the
// session does (2026-11-21), because a Lock Screen card cannot be swiped away
// with the ordinary notifications and a finished block must not leave one
// behind. The completion PUSH announces the end instead, with its Start-break
// action. A live COUNT-UP "time since last focus" needs elapsedTimer, absent
// from 0.4.2 — that arrives with the planned expo-widgets migration.
//
// expo-live-activity is a NATIVE, iOS-only module. Everything here is guarded
// so that on Android, or before the dev rebuild, every call is a no-op.

import { useSyncExternalStore } from 'react';
import { Platform } from 'react-native';

let LA = null;
if (Platform.OS === 'ios') {
  try {
    // eslint-disable-next-line global-require
    LA = require('expo-live-activity');
  } catch {
    LA = null; // not in this binary yet → no Live Activity, no crash
  }
}

let currentId = null;
let listenerSub = null;
// "Take the card down as soon as there is a handle to take it down WITH."
// Set when a clear is asked for while we hold no id — see clear() and the
// adopt branch in ensureListener.
let wantsClear = false;

/**
 * WHY THERE IS NO CARD ON THE LOCK SCREEN — the one thing this file used to
 * throw away.
 *
 * Mark, 2026-11-20: "during a focus session or break have the countdown show
 * on the lockscreen widget in realtime." It is all built — the native view
 * draws `Text(timerInterval:)`, which iOS ticks by itself with no app
 * running — so when it does not appear, the interesting question is why, and
 * every call below answered it into a bare `catch {}`.
 *
 * The one failure that is a SETTING rather than a bug:
 * `startActivity` throws `LiveActivitiesNotEnabledException` when Live
 * Activities are off for the app, and the library's own message names both
 * switches. Swallowed, that is indistinguishable from a broken feature —
 * nothing on screen, nothing in a log, and no reason to look in Settings.
 *
 * So the last outcome is remembered and published. 'blocked' is the actionable
 * one; 'unsupported' means this binary has no such module (Android, or a build
 * from before the plugin was registered) and is not worth saying out loud.
 */
export const LA_IDLE = 'idle';
export const LA_RUNNING = 'running';
export const LA_BLOCKED = 'blocked';
export const LA_UNSUPPORTED = 'unsupported';

let status = LA ? LA_IDLE : LA_UNSUPPORTED;
let lastReason = null;
const watchers = new Set();

function setStatus(next, reason = null) {
  if (status === next && lastReason === reason) return;
  status = next;
  lastReason = reason;
  watchers.forEach((fn) => { try { fn(); } catch { /* a readout must not take the timer down */ } });
}

/** Subscribe / read, in the shape useSyncExternalStore wants. */
export const subscribe = (fn) => { watchers.add(fn); return () => watchers.delete(fn); };
export const getStatus = () => status;
export const getReason = () => lastReason;

/**
 * THE CARD'S COLOURS, SAID OUT LOUD — and why they are not left to the system.
 *
 * Mark, 2026-11-21, with a photo of a card that was a BLANK WHITE RECTANGLE on
 * the Lock Screen. Every colour here was unset until now, and unset is not
 * neutral:
 *
 *   · `backgroundColor` nil → `.activityBackgroundTint(nil)`, which is the
 *     system's own material. Over a bright wallpaper that renders near-white.
 *   · `titleColor` / `subtitleColor` nil → the view applies no foreground
 *     modifier at all, so the text is `.primary`, and a Lock Screen Live
 *     Activity resolves `.primary` to WHITE.
 *
 * White text on a near-white material is a card that is drawn perfectly and
 * cannot be read — which is indistinguishable, in a photo, from one that never
 * rendered. Naming both ends makes that impossible: the card is now a dark
 * surface with white on it whatever the wallpaper, the appearance or the
 * system's defaults are doing.
 *
 * THESE ARE ATTRIBUTES, NOT VIEW CODE — which is the whole reason this is
 * fixable today. The layout lives in the widget extension and only an EAS
 * build can change it; the colours ride along with `startActivity` from here,
 * so they ship over the air.
 *
 * AND THEY ARE FIXED WHEN THE ACTIVITY STARTS. `updateActivity` carries the
 * ContentState and nothing else, so a card already on the Lock Screen keeps
 * the colours it was born with: a new block is what shows a colour change.
 */
export const CARD_BACKGROUND = '#1C1817';   // DARK_THEME surfaceElevated — the app's own raised card
export const CARD_TITLE_INK = '#FFFFFF';    // the countdown is the headline; read at arm's length
export const CARD_SUBTITLE_INK = '#C9C2BE'; // a step down, still well clear of the background

// 'turtle' scheme is registered in app.json → tapping the Live Activity opens
// the app (a return / acknowledge affordance).
const CONFIG = {
  timerType: 'digital',
  deepLinkUrl: 'turtle://pomodoro',
  backgroundColor: CARD_BACKGROUND,
  titleColor: CARD_TITLE_INK,
  subtitleColor: CARD_SUBTITLE_INK,
  // Only the library's own layout draws a label under the bar (ours replaced
  // both labels with EmptyView), but a build running either view should be
  // legible — this costs nothing and covers the one we are not looking at.
  progressViewLabelColor: CARD_SUBTITLE_INK,
};

/**
 * The config for one activity, with the bar in the account's own colour.
 *
 * The accent is passed in rather than read here: this module is plain JS with
 * no React in it, and the accent lives in ThemeContext. An accent that cannot
 * be used leaves the bar on iOS's default tint rather than guessing — the
 * card's legibility does not depend on it, and a bad hex would be parsed as
 * WHITE by the library's Color(hex:), which is the one colour this whole
 * change exists to avoid.
 */
function configFor(accent) {
  const hex = typeof accent === 'string' && /^#?[0-9a-f]{6}([0-9a-f]{2})?$/i.test(accent.trim())
    ? accent.trim()
    : null;
  return hex ? { ...CONFIG, progressViewTint: hex } : CONFIG;
}

function ensureListener() {
  if (!LA || listenerSub || !LA.addActivityUpdatesListener) return;
  listenerSub = LA.addActivityUpdatesListener((e) => {
    if (!e) return;
    // Drop our handle once the system dismisses/ends the activity so the next
    // run starts a fresh one instead of updating a dead id.
    if (e.activityState === 'dismissed' || e.activityState === 'ended') {
      if (!currentId || e.activityID === currentId) currentId = null;
      return;
    }
    if (e.activityState !== 'active') return;

    // ADOPT A CARD WE DID NOT START.
    //
    // `currentId` lives in this module, so it dies with the process. iOS does
    // not: a card from a previous launch is still on the Lock Screen, and an
    // activity can only be ended BY ID. Without this, "the app was killed
    // while a block was running" left a card that nothing could ever take
    // down — the exact case the user sees, because the app is usually not
    // awake at the moment a block ends.
    //
    // The module's native side subscribes to ActivityKit's own update stream
    // at launch (OnCreate → observeLiveActivityUpdates), so the orphan is
    // announced to us here.
    if (!currentId) currentId = e.activityID;
    // …and if something already asked for it to go while we had no handle,
    // that request is still outstanding.
    if (wantsClear) clear();
  });
}

/**
 * How much of a task's title the card carries.
 *
 * The subtitle is a `.title3` that WRAPS — the widget view sets no line limit
 * — so a long title does not ellipsize, it makes the card taller and pushes
 * the countdown around. Cut here, where the text is chosen, rather than
 * hoping the layout copes.
 */
export const CARD_LABEL_MAX = 38;
export function cardLabel(title) {
  const flat = String(title ?? '').replace(/\s+/g, ' ').trim();
  if (!flat) return null;
  return flat.length > CARD_LABEL_MAX ? `${flat.slice(0, CARD_LABEL_MAX - 1).trimEnd()}…` : flat;
}

/**
 * A block is running — show (or retarget) the live countdown to `endsAt`.
 *
 * `label` is what you are focusing ON: a TASK-linked block puts the task's
 * title on the card in place of the generic line, which is the whole reason
 * the driver now looks at both timers (utils/pomodoroState.focusCardFor).
 * `accent` is the account's highlight colour, for the bar; see configFor.
 */
export function showRunning(mode, endsAt, { accent = null, label = null } = {}) {
  if (!LA || typeof endsAt !== 'number') return;
  ensureListener();
  wantsClear = false;   // a new block is a card we WANT
  const state = {
    title: mode === 'break' ? 'Break' : 'Focus',
    subtitle: cardLabel(label) || (mode === 'break' ? 'Recharge 🐢' : 'Deep work 🐢'),
    progressBar: { date: endsAt },
  };
  try {
    if (currentId) LA.updateActivity(currentId, state);
    else currentId = LA.startActivity(state, configFor(accent)) || null;
    setStatus(currentId ? LA_RUNNING : LA_IDLE);
  } catch (e) {
    // Non-fatal — the in-app timer is unaffected — but no longer silent.
    // `LiveActivitiesNotEnabledException` is a switch somebody can turn on,
    // and the only way to act on it is to be told.
    const reason = String(e?.message || e || '');
    setStatus(/not enabled|disabled|LiveActivitiesNotEnabled/i.test(reason) ? LA_BLOCKED : LA_IDLE, reason || null);
  }
}

// A FINISHED BLOCK IS NOT A CARD. There used to be a `showCompleted` here that
// left a persistent "done" card — "Focus complete 🐢 / Tap to start your break"
// — for the user to dismiss. Mark, 2026-11-21: "when a session is done the live
// widget also ends." It is the right call for a Lock Screen: the card cannot be
// swiped away with the ordinary notifications, so a block that is over left
// something behind that only the app could remove. The completion PUSH already
// announces the end and carries the Start-break action, which is a notification
// that behaves like one.
//
// So completion takes the path below, with everything else that is not running.

// Done / manual stop / idle / dismissed — tear the activity down.
export function clear() {
  if (!LA) return;
  // Subscribe even when there is nothing to end: on a cold start with a card
  // still up from the last launch, this is what hears about it (see the
  // listener's adopt branch) — and a clear asked for before the handle
  // arrives must not be forgotten.
  ensureListener();
  if (!currentId) { wantsClear = true; return; }
  wantsClear = false;
  try {
    LA.stopActivity(currentId, { title: 'Pomodoro', progressBar: { progress: 1 } });
  } catch {
    /* non-fatal */
  }
  currentId = null;
  // Back to idle, but a BLOCKED verdict survives a clear: the switch is still
  // off, and the next run will hit the same wall.
  if (status !== LA_BLOCKED) setStatus(LA_IDLE);
}

/**
 * `true` once a block has tried to put a card on the Lock Screen and iOS
 * refused because the feature is switched off.
 *
 * A HOOK rather than a boolean export because the answer does not exist at
 * import time — it is only known after `showRunning` has been called, which
 * is when a block starts. useSyncExternalStore is the shape that handles
 * that without a second copy of the state in React.
 */
export function useLiveActivityBlocked() {
  return useSyncExternalStore(subscribe, () => status === LA_BLOCKED, () => false);
}
