// iOS Live Activity for the running pomodoro (Tier 2, Option A).
//
// Uses expo-live-activity (Software Mansion). The timer countdown is rendered
// NATIVELY by iOS from the end date we set once (ProgressView(timerInterval:))
// — no per-second updates, works while the app is backgrounded or killed.
//
// Scope of this version (published lib is 0.4.2): live COUNTDOWN while running
// + a persistent "done" card on completion (which the user dismisses, taps to
// open the app, or acts on via the completion notification's Start-break
// button). A live COUNT-UP "time since last focus" needs elapsedTimer, absent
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

// 'turtle' scheme is registered in app.json → tapping the Live Activity opens
// the app (a return / acknowledge affordance).
const CONFIG = { timerType: 'digital', deepLinkUrl: 'turtle://pomodoro' };

function ensureListener() {
  if (!LA || listenerSub || !LA.addActivityUpdatesListener) return;
  // Drop our handle once the system dismisses/ends the activity so the next
  // run starts a fresh one instead of updating a dead id.
  listenerSub = LA.addActivityUpdatesListener((e) => {
    if (e && (e.activityState === 'dismissed' || e.activityState === 'ended')) {
      if (!currentId || e.activityID === currentId) currentId = null;
    }
  });
}

// A pomodoro is running — show (or retarget) the live countdown to `endsAt`.
export function showRunning(mode, endsAt) {
  if (!LA || typeof endsAt !== 'number') return;
  ensureListener();
  const state = {
    title: mode === 'break' ? 'Break' : 'Focus',
    subtitle: mode === 'break' ? 'Recharge 🐢' : 'Deep work 🐢',
    progressBar: { date: endsAt },
  };
  try {
    if (currentId) LA.updateActivity(currentId, state);
    else currentId = LA.startActivity(state, CONFIG) || null;
    setStatus(currentId ? LA_RUNNING : LA_IDLE);
  } catch (e) {
    // Non-fatal — the in-app timer is unaffected — but no longer silent.
    // `LiveActivitiesNotEnabledException` is a switch somebody can turn on,
    // and the only way to act on it is to be told.
    const reason = String(e?.message || e || '');
    setStatus(/not enabled|disabled|LiveActivitiesNotEnabled/i.test(reason) ? LA_BLOCKED : LA_IDLE, reason || null);
  }
}

// The timer finished on its own — leave a persistent "done" card (full bar)
// the user must dismiss or act on. Starts one if none exists (e.g. the app was
// reopened right after completion).
export function showCompleted(mode) {
  if (!LA) return;
  ensureListener();
  const state = {
    title: mode === 'break' ? "Break's over 🐢" : 'Focus complete 🐢',
    subtitle: mode === 'break' ? 'Tap to start focusing' : 'Tap to start your break',
    progressBar: { progress: 1 },
  };
  try {
    if (currentId) LA.updateActivity(currentId, state);
    else currentId = LA.startActivity(state, CONFIG) || null;
  } catch (e) {
    const reason = String(e?.message || e || '');
    setStatus(/not enabled|disabled|LiveActivitiesNotEnabled/i.test(reason) ? LA_BLOCKED : LA_IDLE, reason || null);
  }
}

// Manual stop / idle / dismissed — tear the activity down.
export function clear() {
  if (!LA || !currentId) return;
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
