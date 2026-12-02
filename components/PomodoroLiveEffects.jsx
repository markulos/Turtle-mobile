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
 * the card when there is one. `utils/pomodoroState.focusCardFor` is the rule.
 *
 * The task-linked block itself is no longer read HERE: it is `focusSession` on
 * the sync context, because the chat header draws the same block and two
 * readers applying the same push separately is how one timer ends up with two
 * answers. This component is now purely the two side effects.
 *
 * Renders nothing. The DECISIONS are pure functions in utils/pomodoroState
 * (focusCardFor / liveActivityAction / shouldCelebrate), tested there, because
 * a Live Activity cannot be exercised in jest and the rules are where the bugs
 * would hide.
 */
import { useEffect, useRef } from 'react';
import { Platform } from 'react-native';
import { useSyncSignals } from '../context/DownloadsContext';
import { useCelebration } from '../context/CelebrationContext';
import { useTheme } from '../context/ThemeContext';
import * as liveActivity from '../services/liveActivity';
import { focusCardFor, liveActivityAction, shouldCelebrate } from '../utils/pomodoroState';

export default function PomodoroLiveEffects() {
  const { pomodoroView: view, focusSession } = useSyncSignals();
  const { celebrate } = useCelebration();
  // The card's bar takes the account's highlight colour. Read here rather than
  // in services/liveActivity, which is plain JS with no React in it — and the
  // accent is a THEME value, not a setting this module should fetch for itself.
  const { theme } = useTheme();
  const accent = theme?.colors?.accent || null;

  // The card is on screen for exactly as long as the block is running, so this
  // effect needs no memory of what it last saw — the celebration below still
  // does, which is why only that one keeps a ref.
  const card = focusCardFor(view, focusSession);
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
