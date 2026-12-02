/**
 * The socket payload → screen reading rules. Both are now read by TWO callers
 * (the app-level socket in DownloadsContext and the Turtle tab's hook), so a
 * drift in either one shows up as two surfaces disagreeing about when the same
 * focus block ends — which is exactly the class of bug the app-level listener
 * was added to kill.
 */
import {
  ENDED_FRESH_MS,
  alignedStamp,
  endedIdentity,
  focusCardFor,
  liveActivityAction,
  shouldCelebrate,
  taskSessionFromPush,
  translateServerState,
  visibleTimer,
} from '../pomodoroState';

describe('endedIdentity', () => {
  test('names an ended card by its SERVER stamps', () => {
    // Server-clock, not our skew-corrected copies: the server replays this
    // exact payload on every connect, so the identity has to match across runs.
    expect(endedIdentity({ status: 'completed', mode: 'focus', startedAt: 100, endedAt: 200 }))
      .toBe('focus:100:200');
    expect(endedIdentity({ status: 'stopped', mode: 'break', startedAt: 5, endedAt: 9 }))
      .toBe('break:5:9');
  });

  test('a RUNNING or idle timer has no ended identity to dismiss', () => {
    expect(endedIdentity({ status: 'active', mode: 'focus', startedAt: 1, endsAt: 2 })).toBeNull();
    expect(endedIdentity({ status: 'idle' })).toBeNull();
    expect(endedIdentity(null)).toBeNull();
    expect(endedIdentity(undefined)).toBeNull();
  });

  test('a NEW completion never matches the dismissed one', () => {
    const dismissed = endedIdentity({ status: 'completed', mode: 'focus', startedAt: 100, endedAt: 200 });
    const fresh = endedIdentity({ status: 'completed', mode: 'focus', startedAt: 300, endedAt: 400 });
    expect(fresh).not.toBe(dismissed);
  });
});

describe('translateServerState', () => {
  const NOW = 1_700_000_000_000;
  let spy;
  beforeEach(() => { spy = jest.spyOn(Date, 'now').mockReturnValue(NOW); });
  afterEach(() => { spy.mockRestore(); });

  test('idle and empty payloads read as "no timer"', () => {
    expect(translateServerState(null)).toBeNull();
    expect(translateServerState(undefined)).toBeNull();
    expect(translateServerState({ status: 'idle' })).toBeNull();
  });

  test('shifts a RUNNING block onto the client clock by the measured skew', () => {
    // The phone's clock is 10 s ahead of the pond's, so both stamps move +10 s
    // and the countdown lands on the same wall-clock second on both devices.
    const out = translateServerState({
      status: 'active', mode: 'focus', totalDuration: 1500,
      serverNow: NOW - 10_000, startedAt: NOW - 70_000, endsAt: NOW + 20_000,
    });
    expect(out).toEqual({
      status: 'active', mode: 'focus', totalDuration: 1500,
      startedAt: NOW - 60_000, endsAt: NOW + 30_000,
    });
  });

  test('shifts an ENDED block the same way, keeping endedAt', () => {
    const out = translateServerState({
      status: 'completed', mode: 'break', totalDuration: 300,
      serverNow: NOW + 5_000, startedAt: NOW, endedAt: NOW + 1_000,
    });
    // Phone 5 s BEHIND the pond → stamps move back 5 s.
    expect(out).toEqual({
      status: 'completed', mode: 'break', totalDuration: 300,
      startedAt: NOW - 5_000, endedAt: NOW - 4_000,
    });
    expect(out.endsAt).toBeUndefined();
  });

  test('a payload with no serverNow is trusted as-is rather than shifted by NaN', () => {
    // An older pond (or a hand-rolled emit) omits serverNow; skew 0 keeps the
    // stamps usable instead of turning every timestamp into NaN.
    const out = translateServerState({
      status: 'active', mode: 'focus', totalDuration: 1500,
      startedAt: 1000, endsAt: 2000,
    });
    expect(out.startedAt).toBe(1000);
    expect(out.endsAt).toBe(2000);
  });

  test('a stopped block keeps its own status, not a generic one', () => {
    const out = translateServerState({
      status: 'stopped', mode: 'focus', totalDuration: 1500,
      serverNow: NOW, startedAt: NOW, endedAt: NOW,
    });
    expect(out.status).toBe('stopped');
  });
});

// The rules below used to be private to the Turtle tab's hook, which meant the
// lock-screen activity and the confetti only worked once that lazy tab had been
// opened. They now drive an app-level component, so they are pinned here.
const NOW = 1_800_000_000_000;
const ended = (over = { status: 'completed', mode: 'focus', endedAt: NOW - 1000 }) => ({ totalDuration: 1500, startedAt: NOW - 1500, ...over });

describe('visibleTimer — the card the user should see', () => {
  test('is the translated payload for a running block', () => {
    const view = visibleTimer({ status: 'active', mode: 'focus', totalDuration: 1500, serverNow: NOW, startedAt: NOW - 100, endsAt: NOW + 1400 }, null);
    expect(view.status).toBe('active');
  });

  test('is NOTHING for the ended card the user already dismissed, however often the server replays it', () => {
    const payload = { status: 'completed', mode: 'focus', totalDuration: 1500, serverNow: NOW, startedAt: NOW - 1500, endedAt: NOW };
    const dismissed = endedIdentity(payload);
    expect(visibleTimer(payload, dismissed)).toBeNull();
    expect(visibleTimer(payload, null)?.status).toBe('completed');
  });

  test('a NEW completion shows even though an older one was dismissed', () => {
    const old = { status: 'completed', mode: 'focus', totalDuration: 1500, serverNow: NOW, startedAt: NOW - 9000, endedAt: NOW - 7500 };
    const fresh = { ...old, startedAt: NOW - 1500, endedAt: NOW };
    expect(visibleTimer(fresh, endedIdentity(old))?.status).toBe('completed');
  });
});

describe('liveActivityAction — the card lives exactly as long as the block', () => {
  test('a running block is a live countdown', () => {
    expect(liveActivityAction({ status: 'active', mode: 'focus', endsAt: NOW + 1000 })).toBe('running');
  });

  test('a completion ENDS it — there is no done card any more', () => {
    // Mark, 2026-11-21: "when a session is done the live widget also ends."
    // A Lock Screen card cannot be swiped away with the ordinary
    // notifications, so something that is over must not be left behind.
    expect(liveActivityAction(ended())).toBe('clear');
    expect(liveActivityAction(ended({ status: 'completed', mode: 'break', endedAt: NOW - 30_000 }))).toBe('clear');
    expect(liveActivityAction(ended({ status: 'completed', mode: 'focus', endedAt: NOW - ENDED_FRESH_MS - 1 }))).toBe('clear');
  });

  test('a manual stop, idle, and no timer all clear', () => {
    expect(liveActivityAction(ended({ status: 'stopped', mode: 'focus', endedAt: NOW }))).toBe('clear');
    expect(liveActivityAction(null)).toBe('clear');
    expect(liveActivityAction(undefined)).toBe('clear');
  });

  test('it no longer needs the driver\'s memory, or the clock', () => {
    // Both existed to tell a real completion from a stale replay, and both
    // answers are now 'clear'. shouldCelebrate still makes that distinction —
    // confetti for an hours-old completion would be wrong.
    expect(liveActivityAction({ status: 'active' })).toBe('running');
    expect(liveActivityAction.length).toBe(1);
  });
});

describe('shouldCelebrate — confetti only for a real, witnessed focus completion', () => {
  test('fires for a focus block the driver saw run to zero', () => {
    expect(shouldCelebrate('active', ended(), NOW)).toBe(true);
  });

  test('never for a break, even a witnessed one', () => {
    expect(shouldCelebrate('active', ended({ status: 'completed', mode: 'break', endedAt: NOW }), NOW)).toBe(false);
  });

  test('never for a completion the driver did not see running — a cold replay on app open', () => {
    expect(shouldCelebrate(null, ended(), NOW)).toBe(false);
    expect(shouldCelebrate('idle', ended(), NOW)).toBe(false);
  });

  test('never for a stale completion, even if the last thing it saw was active (a warm reconnect)', () => {
    expect(shouldCelebrate('active', ended({ status: 'completed', mode: 'focus', endedAt: NOW - ENDED_FRESH_MS - 1 }), NOW)).toBe(false);
  });

  test('never for a stop', () => {
    expect(shouldCelebrate('active', ended({ status: 'stopped', mode: 'focus', endedAt: NOW }), NOW)).toBe(false);
  });
});

// The task-linked block's clock rule and the `focus:changed` push. Both exist so
// the Focus page's ring draws the same second the desktop draws, straight off
// the server's stamps, instead of trusting this phone's idea of the time.
const MIN = 60_000;
const pushed = (over = {}) => ({
  id: 'pomo-1', taskId: 't1', subtaskId: null, startedAt: NOW - 2 * MIN, durationMinutes: 25,
  status: 'in_progress', taskTitle: 'Write the report', subtaskTitle: null, endsAt: NOW + 23 * MIN,
  ...over,
});

describe('alignedStamp — a server stamp on this phone\'s clock', () => {
  test('a server ten seconds behind moves the stamp ten seconds later', () => {
    expect(alignedStamp(NOW - 2 * MIN, NOW - 10_000, NOW)).toBe(NOW - 2 * MIN + 10_000);
  });
  test('no serverNow leaves the stamp alone', () => {
    expect(alignedStamp(123, undefined, NOW)).toBe(123);
    expect(alignedStamp(123, Number.NaN, NOW)).toBe(123);
  });
});

describe('taskSessionFromPush — what the ring should do with a push', () => {
  test('a live block becomes the activePomo shape, on this clock', () => {
    const r = taskSessionFromPush({ kind: 'started', session: pushed(), serverNow: NOW - 5_000 }, NOW);
    expect(r.action).toBe('set');
    expect(r.session).toEqual({
      id: 'pomo-1', taskId: 't1', mode: 'focus', durationMinutes: 25, taskTitle: 'Write the report',
      startedAt: NOW - 2 * MIN + 5_000, endsAt: NOW + 23 * MIN + 5_000,
    });
  });
  test('nothing running, a finished block, or an elapsed one clears the ring', () => {
    expect(taskSessionFromPush({ kind: 'stopped', session: null, serverNow: NOW }, NOW)).toEqual({ action: 'clear' });
    expect(taskSessionFromPush({ kind: 'completed', session: pushed({ status: 'completed' }), serverNow: NOW }, NOW).action).toBe('clear');
    expect(taskSessionFromPush({ kind: 'changed', session: pushed({ startedAt: NOW - 30 * MIN }), serverNow: NOW }, NOW).action).toBe('clear');
  });
  test('the server not saying, or an unreadable block, means re-read', () => {
    expect(taskSessionFromPush({ kind: 'changed' }, NOW)).toEqual({ action: 'resync' });
    expect(taskSessionFromPush(null, NOW)).toEqual({ action: 'resync' });
    expect(taskSessionFromPush({ session: pushed({ taskId: '' }) }, NOW)).toEqual({ action: 'resync' });
    expect(taskSessionFromPush({ session: pushed({ durationMinutes: 0 }) }, NOW)).toEqual({ action: 'resync' });
  });
});

describe('focusCardFor — which block the Lock Screen card is about', () => {
  // The pond runs TWO timers on two channels: its own pomodoro
  // (socket pomodoro-state) and a TASK-linked block (focus:changed +
  // /pomodoros/active). The card only ever saw the first, so focusing on a
  // task drew a ring on the Tasks screen and nothing on the Lock Screen.
  const pond = (over = {}) => ({ status: 'active', mode: 'focus', endsAt: NOW + 60_000, ...over });
  const task = (over = {}) => ({ mode: 'focus', endsAt: NOW + 120_000, taskTitle: 'Order the tiles', ...over });

  test('a task block becomes a card, carrying the task title', () => {
    expect(focusCardFor(null, task(), NOW)).toEqual({
      status: 'active', mode: 'focus', startedAt: null, endsAt: NOW + 120_000, label: 'Order the tiles',
    });
  });

  test('the pond timer still becomes one, with no label', () => {
    expect(focusCardFor(pond(), null, NOW)).toEqual({
      status: 'active', mode: 'focus', startedAt: null, endsAt: NOW + 60_000, label: null,
    });
    expect(focusCardFor(pond({ mode: 'break' }), null, NOW).mode).toBe('break');
  });

  /**
   * BOTH ENDS OF THE BLOCK, for the surfaces that draw a progress rail (the
   * chat header's strip). The Lock Screen fills its own bar from `endsAt`
   * alone, so this rode along unnoticed until something needed it.
   *
   * NULL rather than absent when the source has no stamp: the rail reads
   * that as "no idea" and draws nothing, where a 0 would be a start time of
   * 1970 and a rail that is always full.
   */
  test('the start stamp rides along, from whichever timer won', () => {
    expect(focusCardFor(null, task({ startedAt: NOW - 30_000 }), NOW).startedAt).toBe(NOW - 30_000);
    expect(focusCardFor(pond({ startedAt: NOW - 10_000 }), null, NOW).startedAt).toBe(NOW - 10_000);
    expect(focusCardFor(pond(), null, NOW).startedAt).toBeNull();
    expect(focusCardFor(pond({ startedAt: 'soon' }), null, NOW).startedAt).toBeNull();
  });

  test('the TASK wins when both are live — it knows what you are on', () => {
    expect(focusCardFor(pond(), task(), NOW).label).toBe('Order the tiles');
    expect(focusCardFor(pond(), task(), NOW).endsAt).toBe(NOW + 120_000);
  });

  test('an elapsed task block is not a card, and does not hide the pond one', () => {
    const over = task({ endsAt: NOW - 1 });
    expect(focusCardFor(null, over, NOW)).toBe(null);
    expect(focusCardFor(pond(), over, NOW).label).toBe(null);
  });

  test('an untitled task block still gets a card, with the plain wording', () => {
    expect(focusCardFor(null, task({ taskTitle: '   ' }), NOW).label).toBe(null);
    expect(focusCardFor(null, task({ taskTitle: null }), NOW).label).toBe(null);
  });

  test('nothing live is nothing to show', () => {
    expect(focusCardFor(null, null, NOW)).toBe(null);
    expect(focusCardFor(undefined, undefined, NOW)).toBe(null);
    expect(focusCardFor(ended(), null, NOW)).toBe(null);
    // A completed pond block with a junk endsAt must not become a card.
    expect(focusCardFor({ status: 'active', mode: 'focus' }, null, NOW)).toBe(null);
  });
});
