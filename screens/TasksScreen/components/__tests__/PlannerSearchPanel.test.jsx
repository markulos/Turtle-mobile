import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react-native';

jest.mock('react-native-vector-icons/MaterialCommunityIcons', () => 'Icon');
jest.mock('react-native-reanimated', () => require('react-native-reanimated/mock'));
jest.mock('../../../../utils/haptics', () => ({
  tapHaptic: jest.fn(),
  impactHaptic: jest.fn(),
  markGesture: jest.fn(),
}));
jest.mock('../../../TurtleScreen/components/EdgeSwipePage', () => {
  const React = require('react');
  return function MockEdgeSwipePage({ visible, children }) {
    return visible ? React.createElement(React.Fragment, null, children) : null;
  };
});
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}));

import PlannerSearchPanel from '../PlannerSearchPanel';
import { buildTaskIndex } from '../../utils/taskSearch';

const theme = {
  mode: 'dark',
  typography: { small: 13 },
  colors: {
    background: '#000', textPrimary: '#fff', textSecondary: '#ccc', textTertiary: '#888',
    textMuted: '#777', border: '#333', borderStrong: '#444', surface: '#111',
    surfaceElevated: '#1a1a1a', accentInfo: '#5598e7', accentSuccess: '#4ade80',
  },
};

const NOW = new Date(2026, 8, 26, 12, 0, 0).getTime();
const day = (o) => {
  const d = new Date(2026, 8, 26 + o);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

const TASKS = [
  { id: 't1', title: 'Renew the passport', project: 'Admin', tags: [], dueDate: day(1) },
  { id: 't2', title: 'Book the ferry', project: 'Travel', tags: ['urgent'], dueDate: day(3) },
  { id: 't3', title: 'File the receipts', project: 'Admin', tags: [], completed: true },
];

const props = (over = {}) => ({
  visible: true,
  mode: 'list',
  query: '',
  onQueryChange: jest.fn(),
  onClose: jest.fn(),
  scope: 'all',
  onScopeChange: jest.fn(),
  taskIndex: buildTaskIndex(TASKS),
  projects: ['Admin', 'Travel'],
  selectedProject: 'All',
  onOpenTask: jest.fn(),
  onPickBoard: jest.fn(),
  onAssignTask: jest.fn(),
  theme,
  isDark: true,
  nowMs: NOW,
  ...over,
});

const press = async (testID) => {
  const el = screen.getByTestId(testID);
  await act(async () => { fireEvent.press(el); });
};

describe('one errand per caller, not one per tab', () => {
  // Search used to be the Boards tab's alone: to look for a TASK you first had
  // to go to the one page that does not list tasks. Then it was the header's,
  // but it still read the tab underneath — so on two of the four tabs the
  // magnifier did something other than find a task.
  test('the header key searches tasks, and a hit opens it', async () => {
    const p = props({ mode: 'list', query: 'ferry' });
    await render(<PlannerSearchPanel {...p} />);
    await press('planner-search-task-t2');
    expect(p.onOpenTask).toHaveBeenCalledWith(expect.objectContaining({ id: 't2' }));
    expect(p.onAssignTask).not.toHaveBeenCalled();
  });

  // The whole point of the mode collapsing to one: the rows must not change
  // meaning with the page behind them.
  test('the task search never scopes a board, whatever it was opened over', async () => {
    const p = props({ mode: 'list', query: 'passport' });
    await render(<PlannerSearchPanel {...p} />);
    expect(screen.queryByTestId('planner-search-board-Admin')).toBeNull();
    await press('planner-search-task-t1');
    expect(p.onOpenTask).toHaveBeenCalledWith(expect.objectContaining({ id: 't1' }));
    expect(p.onPickBoard).not.toHaveBeenCalled();
  });

  test('the title searches boards, and a hit scopes the planner', async () => {
    const p = props({ mode: 'boards', query: 'trav' });
    await render(<PlannerSearchPanel {...p} />);
    await press('planner-search-board-Travel');
    expect(p.onPickBoard).toHaveBeenCalledWith('Travel');
  });

  test('the field says which errand it is on', async () => {
    const { unmount } = await render(<PlannerSearchPanel {...props({ mode: 'list' })} />);
    expect(screen.getByTestId('planner-search-input').props.placeholder).toBe('Search every task');
    await act(async () => { unmount(); });

    await render(<PlannerSearchPanel {...props({ mode: 'boards' })} />);
    expect(screen.getByTestId('planner-search-input').props.placeholder).toBe('Search boards');
  });
});

// The Focus deck's own picker. Same panel, same rows, a different VERB: the
// header key opens what you pick, this one only names what the next session
// will be about.
describe('assigning a task to the next session', () => {
  test('a hit names the task instead of starting anything', async () => {
    const p = props({ mode: 'assign', query: 'ferry' });
    await render(<PlannerSearchPanel {...p} />);
    await press('planner-search-task-t2');
    expect(p.onAssignTask).toHaveBeenCalledWith(expect.objectContaining({ id: 't2' }));
    expect(p.onOpenTask).not.toHaveBeenCalled();
  });

  // The field names BOTH things it does: the panel is a picker and a composer,
  // and a field that only says "which task" hides half of itself.
  test('the field says you can make one as readily as find one', async () => {
    await render(<PlannerSearchPanel {...props({ mode: 'assign' })} />);
    expect(screen.getByTestId('planner-search-input').props.placeholder)
      .toBe('Pick or create a task');
  });

  /**
   * ── …BUT IT CARRIES THE TASK YOU ALREADY HAVE ───────────────────────────
   *
   * Mark, 2026-12-04: "on click on task input for focus session let the task
   * picker put the existing task in the placeholder text if there is one
   * already and not show it blank for the search (task picker)".
   *
   * Tapping a deck field that READS the task's name opened a picker that said
   * "Pick or create a task" — so the one thing the screen knew was the one
   * thing the next screen did not show, which looks like the selection having
   * been dropped by opening the picker.
   */
  test('the field wears the task the session is already for', async () => {
    await render(<PlannerSearchPanel {...props({ mode: 'assign', assignedTask: TASKS[1] })} />);
    expect(screen.getByTestId('planner-search-input').props.placeholder).toBe('Book the ferry');
  });

  /**
   * A PLACEHOLDER, never the value. A value would have to be cleared before
   * the first keystroke could search for anything — and the field is also how
   * you type a NEW task's name, so a prefilled one would be the title of the
   * task you are already on.
   */
  test('…without filling the field in, so typing still searches', async () => {
    const p = props({ mode: 'assign', assignedTask: TASKS[1] });
    await render(<PlannerSearchPanel {...p} />);
    const input = screen.getByTestId('planner-search-input');
    expect(input.props.value).toBe('');
    await act(async () => { fireEvent.changeText(input, 'pass'); });
    expect(p.onQueryChange).toHaveBeenCalledWith('pass');
  });

  test('a long title is cut with an ellipsis rather than clipped by the field', async () => {
    const long = { id: 't9', title: 'SMSD - Second floor kids gym, east stair and the lobby', project: 'Larkin' };
    await render(<PlannerSearchPanel {...props({ mode: 'assign', assignedTask: long })} />);
    const shown = screen.getByTestId('planner-search-input').props.placeholder;
    expect(shown.length).toBeLessThanOrEqual(34);
    expect(shown.endsWith('…')).toBe(true);
    expect(long.title.startsWith(shown.slice(0, -1).trimEnd())).toBe(true);
  });

  test('no task, and it is the ordinary invitation again', async () => {
    await render(<PlannerSearchPanel {...props({ mode: 'assign', assignedTask: null })} />);
    expect(screen.getByTestId('planner-search-input').props.placeholder)
      .toBe('Pick or create a task');
  });

  /** A screen reader hearing only "Book the ferry" on an empty field would
   *  learn neither what the field is for nor that this is what you already
   *  have rather than something you typed. */
  test('the spoken label says what the field is for as well as what it holds', async () => {
    await render(<PlannerSearchPanel {...props({ mode: 'assign', assignedTask: TASKS[1] })} />);
    const label = screen.getByTestId('planner-search-input').props.accessibilityLabel;
    expect(label).toMatch(/Pick or create a task/);
    expect(label).toMatch(/Currently Book the ferry/);
  });

  /** The task is the more specific fact on this errand; the board the Planner
   *  is on still gets its own line under the field. */
  test('it wins over the board the Planner is scoped to', async () => {
    await render(<PlannerSearchPanel {...props({ mode: 'assign', assignedTask: TASKS[1], selectedProject: 'Admin' })} />);
    expect(screen.getByTestId('planner-search-input').props.placeholder).toBe('Book the ferry');
    expect(screen.getByTestId('planner-search-board-scope')).toBeTruthy();
  });

  /** Only this errand. The header's "find any task" has no assigned task to
   *  speak of, and a title in that field would be nonsense. */
  test('the other two modes are untouched by it', async () => {
    const { unmount } = await render(<PlannerSearchPanel {...props({ mode: 'list', assignedTask: TASKS[1] })} />);
    expect(screen.getByTestId('planner-search-input').props.placeholder).toBe('Search every task');
    await act(async () => { unmount(); });

    await render(<PlannerSearchPanel {...props({ mode: 'boards', assignedTask: TASKS[1] })} />);
    expect(screen.getByTestId('planner-search-input').props.placeholder).toBe('Search boards');
  });

  // The two modes must not read identically — picking in one starts a timer and
  // picking in the other does not, which is the whole difference. The hint also
  // has to carry the create affordance now, without losing that.
  test('the hint says a press is not a start, and that typing makes one', async () => {
    await render(<PlannerSearchPanel {...props({ mode: 'assign', query: '' })} />);
    const hint = screen.getByTestId('planner-search-focus-hint');
    expect(hint).toHaveTextContent(/press Start session/);
    expect(hint).toHaveTextContent(/type a new one/);
  });

  test('it still lists what is next before you type', async () => {
    await render(<PlannerSearchPanel {...props({ mode: 'assign', query: '' })} />);
    expect(screen.getByTestId('planner-search-task-t1')).toBeTruthy();
  });
});

/**
 * Picking a task for a session used to require that the task already existed:
 * "no task matches that" was a dead end, and the way out of it was to leave the
 * panel, go to the Planner, make the task, come back, and search again. Now the
 * field composes as well as it finds.
 */
describe('making the task you were looking for', () => {
  const creating = (over = {}) => props({ mode: 'assign', onCreateTask: jest.fn(), ...over });

  /** Where each row sits in the rendered tree, so "leads the list" is testable. */
  const orderOf = (testID) => {
    const seen = [];
    const walk = (node) => {
      if (!node || typeof node !== 'object') return;
      if (Array.isArray(node)) { node.forEach(walk); return; }
      if (node.props?.testID) seen.push(node.props.testID);
      (node.children || []).forEach(walk);
    };
    walk(screen.toJSON());
    return seen.indexOf(testID);
  };

  test('a title nobody carries can be made from the field', async () => {
    const p = creating({ query: 'Wash the car' });
    await render(<PlannerSearchPanel {...p} />);
    await press('planner-search-create');
    expect(p.onCreateTask).toHaveBeenCalledWith('Wash the car');
  });

  // Nothing matching is the case that most needs the row, and it is exactly the
  // case the old empty state turned into a wall.
  test('a query with no answers at all is no longer a dead end', async () => {
    await render(<PlannerSearchPanel {...creating({ query: 'zzzz nothing' })} />);
    expect(screen.getByTestId('planner-search-create')).toBeTruthy();
  });

  // It heads the list because Return takes the top row: if the create sat at the
  // bottom, Return on a query with one loose match would open that match.
  test('it leads the answers rather than trailing them', async () => {
    await render(<PlannerSearchPanel {...creating({ query: 'Book' })} />);
    expect(screen.getByTestId('planner-search-task-t2')).toBeTruthy();
    // …greater than -1 first: a MISSING row would also sort "before" the task.
    expect(orderOf('planner-search-create')).toBeGreaterThan(-1);
    expect(orderOf('planner-search-create')).toBeLessThan(orderOf('planner-search-task-t2'));
  });

  test('Return makes it, without a press on the row', async () => {
    const p = creating({ query: 'Wash the car' });
    await render(<PlannerSearchPanel {...p} />);
    await act(async () => {
      fireEvent(screen.getByTestId('planner-search-input'), 'submitEditing');
    });
    expect(p.onCreateTask).toHaveBeenCalledWith('Wash the car');
    expect(p.onAssignTask).not.toHaveBeenCalled();
  });

  // …and Return still takes a real answer when there is an exact one, rather
  // than making a second task with the same name.
  test('Return takes the existing task when the title is already one', async () => {
    const p = creating({ query: 'Book the ferry' });
    await render(<PlannerSearchPanel {...p} />);
    await act(async () => {
      fireEvent(screen.getByTestId('planner-search-input'), 'submitEditing');
    });
    expect(p.onCreateTask).not.toHaveBeenCalled();
    expect(p.onAssignTask).toHaveBeenCalledWith(expect.objectContaining({ id: 't2' }));
  });

  // How a list ends up with two of everything, one of them lowercase.
  test('a title that already exists is offered as itself, not as a second one', async () => {
    await render(<PlannerSearchPanel {...creating({ query: 'book the ferry' })} />);
    expect(screen.queryByTestId('planner-search-create')).toBeNull();
    expect(screen.getByTestId('planner-search-task-t2')).toBeTruthy();
  });

  test('an empty field offers nothing — there is no title to make yet', async () => {
    await render(<PlannerSearchPanel {...creating({ query: '   ' })} />);
    expect(screen.queryByTestId('planner-search-create')).toBeNull();
  });

  // The row says what pressing it will DO, rather than only that it will make
  // something: what it makes is the task this session is about.
  test('on the picker, the row says it names the next session', async () => {
    await render(<PlannerSearchPanel {...creating({ query: 'Wash the car' })} />);
    expect(screen.getByTestId('planner-search-create')).toHaveTextContent(/for this session/);
  });

  // Searching the tasks or the boards is a LOOKUP. Offering to make a task from
  // a field whose press opens one would be a different verb on the same row.
  test.each(['list', 'boards'])('%s is a lookup, and never composes', async (mode) => {
    await render(<PlannerSearchPanel {...creating({ mode, query: 'Wash the car' })} />);
    expect(screen.queryByTestId('planner-search-create')).toBeNull();
  });

  test('a panel given no way to create does not offer to', async () => {
    await render(<PlannerSearchPanel {...props({ mode: 'assign', query: 'Wash the car' })} />);
    expect(screen.queryByTestId('planner-search-create')).toBeNull();
  });
});

// The title names the Planner's scope, so the title is what picks it. The rows
// are the same board rows the Boards tab's search shows; what differs is that
// this one owns the whole screen.
describe('the board picker', () => {
  const picker = (over = {}) => props({ mode: 'boards', fullScreen: true, ...over });

  test('“All boards” leads the list — widening is a choice like any other', async () => {
    await render(<PlannerSearchPanel {...picker({ query: '' })} />);
    expect(screen.getByTestId('planner-search-board-__all__')).toBeTruthy();
  });

  test('picking it clears the scope rather than naming a board', async () => {
    const p = picker({ selectedProject: 'Travel' });
    await render(<PlannerSearchPanel {...p} />);
    await press('planner-search-board-__all__');
    expect(p.onPickBoard).toHaveBeenCalledWith('All');
  });

  test('the scope you are on is ticked, whichever it is', async () => {
    const { unmount } = await render(<PlannerSearchPanel {...picker({ selectedProject: 'All' })} />);
    expect(screen.getByTestId('planner-search-board-__all__').props.accessibilityState.selected).toBe(true);
    await act(async () => { unmount(); });

    await render(<PlannerSearchPanel {...picker({ selectedProject: 'Travel' })} />);
    expect(screen.getByTestId('planner-search-board-Travel').props.accessibilityState.selected).toBe(true);
    expect(screen.getByTestId('planner-search-board-__all__').props.accessibilityState.selected).toBe(false);
  });

  // A query that cannot mean "all boards" should not keep offering it — the row
  // would sit above the one thing you actually searched for.
  test('a query that rules it out takes it away', async () => {
    await render(<PlannerSearchPanel {...picker({ query: 'trav' })} />);
    expect(screen.queryByTestId('planner-search-board-__all__')).toBeNull();
    expect(screen.getByTestId('planner-search-board-Travel')).toBeTruthy();
  });

  test('a row says how much open work the board is carrying', async () => {
    const stats = { All: { total: 9, done: 1, overdue: 2 }, Travel: { total: 4, done: 1, overdue: 1 } };
    await render(<PlannerSearchPanel {...picker({ boardStats: stats })} />);
    expect(screen.getByText('3 open · 1 late')).toBeTruthy();
    expect(screen.getByText('8 open · 2 late')).toBeTruthy();
  });

  // "0 open" reads as an error at a glance; a board with nothing at all has
  // nothing to report rather than a zero.
  test('a finished board says so, and an empty one says nothing', async () => {
    const stats = { Travel: { total: 3, done: 3, overdue: 0 }, Admin: { total: 0, done: 0, overdue: 0 } };
    await render(<PlannerSearchPanel {...picker({ boardStats: stats })} />);
    expect(screen.getByText('all done')).toBeTruthy();
    expect(screen.queryByText('0 open')).toBeNull();
  });

  // Return should never silently widen the scope to everything.
  test('Return takes a named board, never “all”', async () => {
    const p = picker({ query: 'trav' });
    await render(<PlannerSearchPanel {...p} />);
    await act(async () => { fireEvent(screen.getByTestId('planner-search-input'), 'submitEditing'); });
    expect(p.onPickBoard).toHaveBeenCalledWith('Travel');
  });
});

describe('the answers', () => {
  test('a query narrows to what matches, and the rest is gone', async () => {
    await render(<PlannerSearchPanel {...props({ query: 'ferry' })} />);
    expect(screen.getByTestId('planner-search-task-t2')).toBeTruthy();
    expect(screen.queryByTestId('planner-search-task-t1')).toBeNull();
  });

  // An empty field answering "nothing" teaches you the search is broken. On
  // the picker in particular the whole errand is "pick something to work on".
  test('an empty field lists what is next rather than nothing', async () => {
    await render(<PlannerSearchPanel {...props({ query: '' })} />);
    expect(screen.getByTestId('planner-search-task-t1')).toBeTruthy();
    expect(screen.getByTestId('planner-search-task-t2')).toBeTruthy();
  });

  test('…and on the picker it says that is what the list is', async () => {
    await render(<PlannerSearchPanel {...props({ mode: 'assign', query: '' })} />);
    expect(screen.getByTestId('planner-search-focus-hint')).toBeTruthy();
  });

  // The header key's list needs no such note — an untyped search has nothing
  // to explain — and a "pick one to start" hint over it would be a lie.
  test('the plain task search carries no picker hint', async () => {
    await render(<PlannerSearchPanel {...props({ mode: 'list', query: '' })} />);
    expect(screen.queryByTestId('planner-search-focus-hint')).toBeNull();
  });

  test('the hint goes once you have actually asked something', async () => {
    await render(<PlannerSearchPanel {...props({ mode: 'assign', query: 'ferry' })} />);
    expect(screen.queryByTestId('planner-search-focus-hint')).toBeNull();
  });

  test('a row carries where the task lives and when it is due', async () => {
    await render(<PlannerSearchPanel {...props({ query: 'passport' })} />);
    expect(screen.getByText('Admin · Tomorrow')).toBeTruthy();
  });

  test('nothing matching says so in the caller’s own words', async () => {
    await render(<PlannerSearchPanel {...props({ mode: 'assign', query: 'zzzz' })} />);
    expect(screen.getByText(/A session with no task still counts/)).toBeTruthy();
  });
});

describe('the scope chips', () => {
  test('tasks get them; boards do not, because a board is not to-do or done', async () => {
    const { unmount } = await render(<PlannerSearchPanel {...props({ mode: 'list' })} />);
    expect(screen.getByText('Overdue')).toBeTruthy();
    await act(async () => { unmount(); });

    await render(<PlannerSearchPanel {...props({ mode: 'boards' })} />);
    expect(screen.queryByText('Overdue')).toBeNull();
  });

  test('a chip narrows the list without touching the words you typed', async () => {
    await render(<PlannerSearchPanel {...props({ scope: 'done' })} />);
    expect(screen.getByTestId('planner-search-task-t3')).toBeTruthy();
    expect(screen.queryByTestId('planner-search-task-t1')).toBeNull();
  });
});

/**
 * The Planner has ONE scope and the search is not exempt from it — but a
 * narrowed list with nothing on screen saying so is indistinguishable from
 * missing data, which is why the filter and the thing that announces it are
 * tested together.
 */
describe('the board the Planner is on', () => {
  const scoped = (over = {}) => props({ mode: 'list', selectedProject: 'Travel', ...over });

  test('the answers are that board’s, and the others are gone', async () => {
    await render(<PlannerSearchPanel {...scoped({ query: '' })} />);
    expect(screen.getByTestId('planner-search-task-t2')).toBeTruthy();   // Travel
    expect(screen.queryByTestId('planner-search-task-t1')).toBeNull();   // Admin
  });

  test('and the panel says which board it is inside', async () => {
    await render(<PlannerSearchPanel {...scoped({ query: '' })} />);
    expect(screen.getByTestId('planner-search-board-scope')).toHaveTextContent(/Travel/);
  });

  test('the field says it too, before you have typed', async () => {
    await render(<PlannerSearchPanel {...scoped()} />);
    expect(screen.getByTestId('planner-search-input').props.placeholder).toBe('Search Travel');
  });

  // Nothing in a board is a different fact from nothing anywhere, and the
  // difference is the next thing you would do about it.
  test('an empty result names the board rather than the pond', async () => {
    await render(<PlannerSearchPanel {...scoped({ query: 'zzzz' })} />);
    expect(screen.getByText(/No task in Travel matches that/)).toBeTruthy();
  });

  test('unscoped, there is no line and the field speaks for the pond', async () => {
    await render(<PlannerSearchPanel {...props({ mode: 'list', selectedProject: 'All', query: '' })} />);
    expect(screen.queryByTestId('planner-search-board-scope')).toBeNull();
    expect(screen.getByTestId('planner-search-input').props.placeholder).toBe('Search every task');
    expect(screen.getByTestId('planner-search-task-t1')).toBeTruthy();
  });

  // The board PICKER is how you leave the board. Scoping its list to the board
  // you are trying to leave would be a picker you cannot use.
  test('the board picker is never narrowed to the board it is picking from', async () => {
    await render(<PlannerSearchPanel {...props({ mode: 'boards', selectedProject: 'Travel', query: '' })} />);
    expect(screen.getByTestId('planner-search-board-Admin')).toBeTruthy();
    expect(screen.getByTestId('planner-search-board-Travel')).toBeTruthy();
    expect(screen.queryByTestId('planner-search-board-scope')).toBeNull();
  });
});
