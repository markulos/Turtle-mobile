/**
 * The pomodoro's two side effects, driven from APP LEVEL: the iOS Live Activity
 * (Dynamic Island / lock screen) and the completion confetti.
 *
 * Both used to live inside `usePomodoroSocket`, i.e. inside the Turtle tab. The
 * bottom-tab navigator is lazy, so until that tab had been opened once neither
 * effect existed in the process: a focus block started on the desktop showed a
 * countdown on this phone's SCREEN (the timer state itself moved to the
 * app-level socket earlier) but put nothing on its lock screen, and a focus
 * block that ran out earned no confetti. This component mounts beside the other
 * app-level, nothing-rendering workers (PomodoroNotifications) and runs from
 * boot, off the same shared view the card draws — so the island and the card
 * can never disagree, and dismissing the card is what clears the island.
 *
 * ─── BOTH TIMERS, NOT ONE ──────────────────────────────────────────────────
 *
 * The pond runs two: its own pomodoro (socket `pomodoro-state` → the shared
 * `pomodoroView`) and a TASK-LINKED block (socket `focus:changed` plus
 * `GET /pomodoros/active`). This driver watched only the first, so focusing
 * on a task drew a ring on the Tasks screen and nothing at all on the Lock
 * Screen — Mark, 2026-11-22: "why when there's a task associated to the focus
 * session the live activity widget does not show?"
 *
 * It now watches both and shows whichever is live, with the TASK'S TITLE on
 * the card when there is one. `utils/pomodoroState.focusCardFor` is the rule;
 * the rehydrate below is the part that cannot be pure.
 *
 * Renders nothing. The DECISIONS are pure functions in utils/pomodoroState
 * (focusCardFor / liveActivityAction / shouldCelebrate), tested there, because
 * a Live Activity cannot be exercised in jest and the rules are where the bugs
 * would hide.
 */
import { useEffect, useRef, useState } from 'react';
import { Platform } from 'react-native';
import { useSyncSignals } from '../context/DownloadsContext';
import { useCelebration } from '../context/CelebrationContext';
import { useTheme } from '../context/ThemeContext';
import { useServer } from '../context/ServerContext';
import * as liveActivity from '../services/liveActivity';
import {
  focusCardFor, liveActivityAction, shouldCelebrate, taskSessionFromPush,
} from '../utils/pomodoroState';

export default function PomodoroLiveEffects() {
  const { pomodoroView: view, focusPush, focusVersion } = useSyncSignals();
  const { celebrate } = useCelebration();
  const { api } = useServer();
  // The card's bar takes the account's highlight colour. Read here rather than
  // in services/liveActivity, which is plain JS with no React in it — and the
  // accent is a THEME value, not a setting this module should fetch for itself.
  const { theme } = useTheme();
  const accent = theme?.colors?.accent || null;

  /**
   * The task-linked block, as this device knows it.
   *
   * A PUSH carries the whole session, so a start or a stop anywhere lands here
   * with no round trip. What a push cannot cover is arriving late: the app
   * launching into a block that began an hour ago, or a reconnect after the
   * event was missed. `/pomodoros/active` is the pond's answer for exactly
   * that — "the backend, not a mounted React screen, is the source of truth
   * for what's live" (routes/pomodoro.js) — so a push that says `resync`, and
   * every bump of focusVersion, sends us there.
   */
  const [taskSession, setTaskSession] = useState(null);
  useEffect(() => {
    let cancelled = false;
    const rehydrate = async () => {
      try {
        const res = await api.get('/pomodoros/active');
        if (cancelled) return;
        const p = res?.pomodoro;
        const applied = taskSessionFromPush(
          { session: p ? { ...p, status: p.status || 'in_progress' } : null, serverNow: res?.serverNow },
        );
        setTaskSession(applied.action === 'set' ? applied.session : null);
      } catch {
        // Offline, or a pond too old to answer. Keep what we had: a failed
        // read is not evidence that the block stopped.
      }
    };

    const fromPush = focusPush ? taskSessionFromPush(focusPush.payload) : { action: 'resync' };
    if (fromPush.action === 'set') setTaskSession(fromPush.session);
    else if (fromPush.action === 'clear') setTaskSession(null);
    else rehydrate();
    return () => { cancelled = true; };
  }, [api, focusPush, focusVersion]);

  /**
   * …and let go of it ON TIME. Nothing is pushed at the instant a block's last
   * second passes — the pond settles stale rows when something next reads them
   * — so without this the card would sit at 0:00 until the next event. While
   * the app is awake, this is what takes it down the moment it is over.
   */
  useEffect(() => {
    const endsAt = Number(taskSession?.endsAt);
    if (!Number.isFinite(endsAt)) return undefined;
    const left = endsAt - Date.now();
    if (left <= 0) { setTaskSession(null); return undefined; }
    const timer = setTimeout(() => setTaskSession(null), left);
    return () => clearTimeout(timer);
  }, [taskSession]);

  // The card is on screen for exactly as long as the block is running, so this
  // effect needs no memory of what it last saw — the celebration below still
  // does, which is why only that one keeps a ref.
  const card = focusCardFor(view, taskSession);
  useEffect(() => {
    if (Platform.OS !== 'ios') return;
    if (liveActivityAction(card) === 'running') {
      liveActivity.showRunning(card.mode, card.endsAt, { accent, label: card.label });
    } else {
      // Done, stopped, idle, or a replay of something old: the card comes off
      // the Lock Screen. `stopActivity` ends it with iOS's `.immediate`
      // dismissal policy, so it goes at once rather than lingering in the
      // ended state (which iOS otherwise keeps around for hours).
      liveActivity.clear();
    }
    // `accent` is deliberately NOT a dependency: the colours are fixed when an
    // activity STARTS (attributes, not state), so re-running this because the
    // accent changed would do nothing but re-decide an action already taken.
    // The card object is rebuilt every render, so the DEPENDENCIES ARE ITS
    // FIELDS — on the object itself this would fire on every render and
    // retarget the same activity over and over.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [card?.status, card?.mode, card?.endsAt, card?.label]);

  const prevCelebRef = useRef(null);
  useEffect(() => {
    if (shouldCelebrate(prevCelebRef.current, view)) {
      celebrate({ points: 25, kind: 'pomodoro' });
    }
    prevCelebRef.current = view?.status || 'idle';
  }, [view, celebrate]);

  return null;
}
