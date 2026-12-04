/**
 * ── FROM THE CHAT'S FINISHED-BLOCK LINE TO THE PLANNER'S FOCUS PAGE ─────
 *
 * Mark, 2026-12-04: the line a finished block leaves in the chat has
 * "buttons that bring you to the planner focus tab to give options to
 * continue a new focus session or break (by default have the last focus
 * session task)".
 *
 * The hand-off is three files agreeing about two param names and one
 * sentinel, and nothing renders if they drift — the key just lands you on
 * whichever planner page you were last on, with no task, which looks like
 * the button not working rather than like a contract being broken. A unit
 * test would have to mount a four-thousand-line screen inside a navigator to
 * see it; the agreement itself is what is worth pinning, so it is asserted
 * against the source, like the other scans in this app.
 */
const fs = require('fs');
const path = require('path');

const read = (...p) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8');
const PLANNER = read('index.jsx');
const CHAT = read('..', 'TurtleScreen', 'index.jsx');
const FOCUS_LOG = read('..', '..', 'utils', 'focusLog.js');

/** Prose stripped: all three files explain this hand-off at length, and an
 *  assertion must not be satisfied by a comment describing it. */
const code = (src) => src
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/^\s*\/\/.*$/gm, '');

const PLANNER_CODE = code(PLANNER);
const CHAT_CODE = code(CHAT);

describe('the chat hands the planner a focus intent', () => {
  test('the chat navigates to the planner with the line’s mode', () => {
    expect(CHAT_CODE).toMatch(/navigation\.navigate\('Tasks', focusNavParams\(mode\)\)/);
  });

  test('both ends use the same two param names', () => {
    expect(FOCUS_LOG).toMatch(/focusView:/);
    expect(FOCUS_LOG).toMatch(/focusTaskId:/);
    expect(PLANNER_CODE).toMatch(/route\.params\?\.focusView/);
    expect(PLANNER_CODE).toMatch(/route\.params\.focusTaskId/);
  });

  test('the planner opens the Focus page', () => {
    expect(PLANNER_CODE).toMatch(/goToView\('focus'\)/);
  });

  /**
   * React Navigation keeps params until they are replaced. Left set, the
   * page would jump to Focus every time you came back to this tab — and a
   * SECOND press of the same chat key would do nothing at all, because the
   * params object never changed and the effect never re-ran.
   */
  test('and clears the params as it consumes them', () => {
    expect(PLANNER_CODE).toMatch(/setParams\(\{ focusView: undefined, focusTaskId: undefined \}\)/);
  });
});

describe('"the last focus session task" is resolved where the data is', () => {
  /**
   * The chat cannot answer it: it has no task list, and the pond's own
   * pomodoro ends with no task on it at all (utils/pomodoroState translates
   * it away). So the key carries a question — the sentinel — and the planner
   * answers it against the focus log it already holds.
   */
  test('the chat sends a sentinel, not a guess', () => {
    expect(FOCUS_LOG).toMatch(/export const LAST_FOCUS_TASK = 'last'/);
    expect(PLANNER_CODE).toMatch(/wanted === LAST_FOCUS_TASK/);
    // The chat must not try to work the task out for itself.
    expect(CHAT_CODE).not.toMatch(/recentFocusTasks/);
  });

  /**
   * Answered with the SAME rule the deck's recent list uses, so the task
   * offered here and the first row of that list can never be two different
   * answers: the newest block with a task, skipping anything finished or
   * since deleted.
   */
  test('and the planner answers it from the focus log, the deck’s way', () => {
    expect(PLANNER_CODE).toMatch(/recentFocusTasks\(pomoLog, taskOfId, \{ limit: 1 \}\)/);
    expect(PLANNER_CODE).toMatch(/setFocusTaskId\(last\.id\)/);
  });

  /**
   * In an effect of its OWN, keyed on the log. On a cold start the chat's key
   * can land before `pomoLog` has arrived, and answering out of an empty log
   * would silently mean "no task" — the single outcome this feature exists to
   * avoid. The ref is what survives the gap between the two.
   */
  test('…and waits for the log rather than answering out of an empty one', () => {
    expect(PLANNER_CODE).toMatch(/wantLastFocusTaskRef/);
    expect(PLANNER_CODE).toMatch(/if \(!wantLastFocusTaskRef\.current \|\| !pomoLog\.length\) return/);
  });

  /** A break is never task-linked. Asking for one would set a task the break
   *  cannot use — and clearing it would lose the task you were working on. */
  test('a break asks for no task, and clears none', () => {
    expect(FOCUS_LOG).toMatch(/focusTaskId: mode === 'break' \? null : LAST_FOCUS_TASK/);
    // Only a real id sets one; a null simply leaves the selection alone.
    expect(PLANNER_CODE).toMatch(/else if \(wanted\) setFocusTaskId\(wanted\)/);
  });
});

describe('arriving does not start a block', () => {
  /**
   * The ask is to be BROUGHT to the focus tab and given the options. A chat
   * button that began a twenty-five minute block on one tap is a tap nobody
   * can take back, and the page's own Start and Break keys are two inches
   * away by the time you get there.
   */
  test('nothing in the hand-off starts or stops a timer', () => {
    const handoff = PLANNER_CODE.slice(
      PLANNER_CODE.indexOf('route.params?.focusView'),
      PLANNER_CODE.indexOf('setFocusTaskId(last.id)') + 40,
    );
    expect(handoff).toBeTruthy();
    expect(handoff).not.toMatch(/startFocusHere|startBreakHere|\bstart\(/);
  });
});
