import fs from 'fs';

/**
 * EVENTS FROM OTHER CALENDARS NEVER ENTER THE TASK LIST.
 *
 * The planner saves by posting its whole `tasks` list, which the pond deletes
 * and re-inserts; the list is cached to disk; and a sweep ticks finished
 * events and saves them. A row from somebody's work calendar in that list
 * would be written to the pond as the person's own event, and wiped by any
 * device that did not send it back. So the rule is where they are joined:
 * ONE place, the list handed to the calendar to draw, and nowhere else.
 *
 * A source scan because it is a rule about what is NOT wired, in a screen
 * too large to mount.
 */
const SCREEN = fs.readFileSync('screens/TasksScreen/index.jsx', 'utf8').replace(/\r\n/g, '\n');
const count = (needle) => SCREEN.split(needle).length - 1;

test('the imported rows are used in exactly one place: the list the calendar draws', () => {
  expect(count('useImportedEvents(')).toBe(1);
  // The memo names them twice (the test and the concat) and once in its deps.
  expect(count('importedEvents.items')).toBe(3);
  const at = SCREEN.indexOf('const calendarItems = useMemo(');
  expect(SCREEN.slice(at, at + 400)).toContain('doneTasks.concat(importedEvents.items)');
});

test('that list goes to the calendar and to nothing else', () => {
  expect(count('calendarItems')).toBe(2);                       // its definition, and the calendar's prop
  expect(SCREEN).toMatch(/<CalendarView\n\s+tasks=\{calendarItems\}/);
});

test('the detail card and the edit form both refuse such a row and open the read-only page instead', () => {
  // Guarded inside the two openers, so every caller is covered, not only the calendar's.
  const GUARD = 'if (isImported(task)) { setImportedOpen(task); return; }';
  for (const [name, firstSet] of [['openDetail', 'setSelectedTask('], ['openEditForm', 'setEditingTask(']]) {
    const at = SCREEN.indexOf(`const ${name} = (task) => {`);
    expect([name, at > 0]).toEqual([name, true]);
    const body = SCREEN.slice(at, at + 600);
    const guard = body.indexOf(GUARD);
    expect([name, guard > 0]).toEqual([name, true]);
    // …before it sets anything.
    expect(guard).toBeLessThan(body.indexOf(firstSet));
  }
  expect(SCREEN).toContain('onInspectTask={(task, dateStr) => (isImported(task) ? setImportedOpen(task) :');
});

test('the page is in the panel layer: after the portal host, so it opens over the raised day sheet', () => {
  const page = SCREEN.indexOf('<ImportedEventPage\n');
  expect(page).toBeGreaterThan(SCREEN.indexOf('<ScreenPortalHost />'));
  // …and before the profile card, which the layer keeps last.
  expect(page).toBeLessThan(SCREEN.indexOf('<FriendCard\n        friend={profileFriend}'));
});
