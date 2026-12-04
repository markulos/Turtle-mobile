/**
 * ── THE FOCUS PICKER OPENS WITH THE TASK ALREADY IN THE FIELD ───────────
 *
 * Mark, 2026-12-04, twice. First: "on click on task input for focus session
 * let the task picker put the existing task in the placeholder text if there
 * is one already and not show it blank for the search (task picker)". It
 * shipped as a placeholder — and that is the wrong half of the idea, which
 * he said plainly on seeing it: "don't put the text of the task as
 * placeholder but as typed text to edit".
 *
 * A hint you cannot put a cursor in is something to READ. What this field is
 * for is changing what it says, so the task has to be in the field as text:
 * backspacing narrows from it, clearing gets the "up next" list back, and
 * the title you are editing is the one you are already on.
 *
 * It is one line in a four-thousand-line screen — `onPickTask`, which both
 * seeds the query and opens the panel — and the thing that would undo it is
 * somebody tidying the seed back to `''` because that is what every other
 * picker here does. A test that mounted the screen inside a navigator to see
 * one string is not the trade; the line itself is what is worth pinning, the
 * way the other scans in this app pin a rule.
 */
const fs = require('fs');
const path = require('path');

const read = (...p) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8');
const PLANNER = read('index.jsx');
const PANEL = read('components', 'PlannerSearchPanel.jsx');

const code = (src) => src
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/^\s*\/\/.*$/gm, '');

const PLANNER_CODE = code(PLANNER);
const PANEL_CODE = code(PANEL);

describe('opening the picker from the Focus deck', () => {
  test('seeds the field with the task the session is already for', () => {
    expect(PLANNER_CODE).toMatch(
      /onPickTask=\{\(\) => \{ setFocusPickQuery\(focusTask\?\.title \|\| ''\); setFocusPickOpen\(true\); \}\}/,
    );
  });

  /**
   * Seeded AT THE OPEN and nowhere else. Done in an effect keyed on the
   * selected task — the tidier-looking arrangement — it would overwrite
   * whatever was being typed the moment anything upstream re-rendered.
   */
  test('and only there, so it cannot overwrite what is being typed', () => {
    expect(PLANNER_CODE.match(/setFocusPickQuery\(/g)).toHaveLength(1);
  });

  /** With no task, the field opens empty and the panel's own invitation
   *  shows through — which is what `|| ''` is for. */
  test('a loose block still opens an empty field', () => {
    expect(PLANNER_CODE).toMatch(/focusTask\?\.title \|\| ''/);
  });
});

describe('the panel itself is not in on it', () => {
  /**
   * The seed lives with the state. The panel takes `query` as a controlled
   * prop and must not grow a second opinion about what the field should say
   * — two things writing one field is how a field starts fighting the
   * keyboard.
   */
  test('it has no idea which task is assigned', () => {
    expect(PANEL_CODE).not.toMatch(/assignedTask/);
    expect(PANEL_CODE).not.toMatch(/assignPlaceholder/);
  });

  /** And its placeholder is still the invitation, for the empty field it is
   *  now only ever shown on. */
  test('the placeholder says what the field is for', () => {
    expect(PANEL_CODE).toMatch(/assign: 'Pick or create a task'/);
  });
});
