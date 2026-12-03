// Importing CalendarView pulls its whole graph (contexts, gesture handler,
// icons). This exercises a pure builder, so the native-backed modules are
// stubbed rather than exercised — same as the sibling occurrence suite.
jest.mock('@react-native-async-storage/async-storage', () => ({
  getItem: jest.fn(() => Promise.resolve(null)),
  setItem: jest.fn(() => Promise.resolve()),
  removeItem: jest.fn(() => Promise.resolve()),
}));
jest.mock('react-native-vector-icons/MaterialCommunityIcons', () => 'Icon');

import { buildMonthCells, taskOccursOn } from '../CalendarView';
import { byDayTime, hhmmMinutes } from '../../utils/taskHelpers';

/**
 * ── ONE DAY, ONE ORDER ──────────────────────────────────────────────────
 *
 * Mark, 2026-12-02, with two screenshots of the same Wednesday: "the order
 * (correct chronological order of tasks) under the daily todo board list is
 * not properly followed inside the calendar view day cell list".
 *
 * The day sheet sorted by time. The month cells did not sort AT ALL —
 * `buildMonthCells` pushed each task onto its day as it walked the task
 * list, so a cell's chips came out in whatever order the tasks happened to
 * arrive in. And because a cell only has room for three chips plus "+N
 * more", the three it showed were not even the first three of the day.
 *
 * The fixture is Mark's own Wednesday, in the order the list happened to
 * hand them over — which is deliberately NOT chronological, because that is
 * the whole bug.
 */
const DEC = new Date(2026, 11, 2); // December 2026
const DAY = '2026-12-02';

const task = (id, title, time) => ({
  id, title, itemType: 'task', dueDate: DAY, completed: false, ...(time ? { time } : {}),
});

// As they arrived: an untimed one first, then 8 AM, then 6:45 AM.
const WEDNESDAY = [
  task('smsd', 'SMSD — no hour on it'),
  task('ontario', 'The Ontario Building Show', '08:00'),
  task('batteries', 'bring AAA batteries to work', '06:45'),
  task('reflection', 'Reflection Wednesday', '08:00'),
];

/** The cell the builder produced for Dec 2. */
const cellFor = (tasks) => buildMonthCells(tasks, DEC, false)
  .find((c) => c.type === 'day' && c.dateStr === DAY);

/** What the DAY SHEET shows, built the way CalendarView's getDayTasks does. */
const sheetOrder = (tasks) => tasks
  .filter((t) => taskOccursOn(t, DAY, true, false))
  .sort(byDayTime)
  .map((t) => t.id);

describe('a day cell is in the order the day is read in', () => {
  test('earliest first, whatever order the tasks arrived in', () => {
    expect(cellFor(WEDNESDAY).tasks.map((t) => t.id))
      .toEqual(['batteries', 'ontario', 'reflection', 'smsd']);
  });

  /** THE BUG, stated as the thing that must stay true: the cell and the
   *  sheet are one list in one order. */
  test('the cell and the day sheet agree, task for task', () => {
    expect(cellFor(WEDNESDAY).tasks.map((t) => t.id)).toEqual(sheetOrder(WEDNESDAY));
  });

  /**
   * …and the three chips a cell has ROOM for are the first three of the day.
   * This is what Mark actually saw: the cell led with an untimed task and a
   * 6:45 one was pushed under "+1 more".
   */
  test('the three chips shown are the day’s first three', () => {
    expect(cellFor(WEDNESDAY).tasks.slice(0, 3).map((t) => t.id))
      .toEqual(['batteries', 'ontario', 'reflection']);
  });

  /** Two tasks at the same hour keep ONE relative order in both lists —
   *  both are built by walking the same filtered array, and the sort is
   *  stable, so this holds without inventing a tiebreak. */
  test('a tie is broken the same way in both', () => {
    const reversed = [...WEDNESDAY].reverse();
    expect(cellFor(reversed).tasks.map((t) => t.id)).toEqual(sheetOrder(reversed));
    // …and reversing the input really does move the tie, so the test above
    // is not passing by accident on a fixture with no tie in it.
    expect(cellFor(reversed).tasks.map((t) => t.id))
      .toEqual(['batteries', 'reflection', 'ontario', 'smsd']);
  });

  test('a day with one task, or none, is not a crash', () => {
    expect(cellFor([task('solo', 'Solo', '09:00')]).tasks.map((t) => t.id)).toEqual(['solo']);
    expect(cellFor([]).tasks).toEqual([]);
  });
});

describe('what counts as a time', () => {
  test('minutes since midnight', () => {
    expect(hhmmMinutes('00:00')).toBe(0);
    expect(hhmmMinutes('06:45')).toBe(405);
    expect(hhmmMinutes('23:59')).toBe(1439);
  });

  /**
   * THE REASON IT IS NOT A STRING COMPARE. Every writer in the app zero-pads,
   * so `localeCompare` happens to work — and inverts the moment one unpadded
   * value reaches us from anywhere else, because "6:45" sorts after "18:00".
   */
  test('an unpadded hour still sorts as the morning it is', () => {
    expect(hhmmMinutes('6:45')).toBe(405);
    expect([{ time: '18:00' }, { time: '6:45' }].sort(byDayTime).map((t) => t.time))
      .toEqual(['6:45', '18:00']);
  });

  test('no time at all is null, and lands after everything timed', () => {
    for (const v of [undefined, null, '', '   ', 'later', {}, 42]) {
      expect(hhmmMinutes(v)).toBeNull();
    }
    expect([{ id: 'none' }, { id: 'late', time: '23:00' }].sort(byDayTime).map((t) => t.id))
      .toEqual(['late', 'none']);
  });

  /** A value that is not a time of day belongs with the untimed, not
   *  wedged between two real hours at some invented position. */
  test('an impossible clock time is untimed, not oddly timed', () => {
    expect(hhmmMinutes('25:00')).toBeNull();
    expect(hhmmMinutes('09:75')).toBeNull();
  });

  test('two untimed tasks keep the order they came in', () => {
    const a = { id: 'a' }; const b = { id: 'b' };
    expect([a, b].sort(byDayTime)).toEqual([a, b]);
    expect([b, a].sort(byDayTime)).toEqual([b, a]);
  });
});
