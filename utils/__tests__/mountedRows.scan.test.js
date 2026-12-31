import fs from 'fs';

/**
 * A PAGE THAT KEEPS ALL ITS ROWS MOUNTED MUST LET iOS SKIP THE HIDDEN ONES.
 *
 * On every update, anywhere in the app, React Native walks every view under
 * every mounted scroll view: the four tabs and all their pages, not the one on
 * screen. The Inbox page held two thirds of the Planner's views and no list on
 * any tab could keep 60 frames a second because of it (rig, 2026-12-30: 37
 * frames lost a second there, 15 on the Agenda). `removeClippedSubviews` on
 * the scroller turns a hidden row into one rectangle test.
 */
const KEEPS_ALL = [
  ['screens/TasksScreen/components/OverviewPage.jsx', 'testID="overview-scroll"'],
  ['screens/TasksScreen/components/FocusPage.jsx', 'testID="focus-page"'],
  ['screens/NotesScreen/index.jsx', 'ListEmptyComponent={empty}'],
  ['screens/TurtleScreen/components/PhotoVaultBoardsPage.jsx', 'windowSize={panels'],
  ['screens/TurtleScreen/components/MusicVault.jsx', 'removeClippedSubviews'],
  ['screens/TurtleScreen/components/FilesVault/FilesVault.jsx', 'testID="files-scroll"'],
  ['screens/TasksScreen/components/CalendarView.jsx', 'windowSize={13}'],
];

// Rows inside a wrapper are the wrapper's children, not the scroller's, so the
// wrapper has to let them go as well.
test('the board tiles are let go by the grid they are in', () => {
  expect(fs.readFileSync('screens/TasksScreen/components/OverviewPage.jsx', 'utf8'))
    .toMatch(/<View style=\{styles\.grid\} removeClippedSubviews>/);
});

// Pages side by side are mounted together, so a list nobody has looked at yet
// keeps one screen of rows. Once seen it stays built: coming back is instant.
test.each([
  ['screens/NotesScreen/index.jsx', 'windowSize={seenPages.current.has(filterKey) ? 11 : 1}'],
  ['screens/TurtleScreen/components/MusicVault.jsx', 'windowSize={seen.current ? LIST_WINDOW : LIST_WINDOW_UNSEEN}'],
])('%s builds a page in full only once it has been in front', (file, how) => {
  expect(fs.readFileSync(file, 'utf8')).toContain(how);
});

// Rows built together go on screen in one frame. React Native's own ten are two
// frames' worth on these pages, several times in every fast fling.
test.each([
  ['screens/NotesScreen/index.jsx', /maxToRenderPerBatch=\{[12]\}/],
  ['screens/TurtleScreen/components/MusicVault.jsx', /const LIST_BATCH = ([1-4]);/],
  ['screens/TurtleScreen/components/PhotoVaultBoardsPage.jsx', /const BUILD_ROWS = [12];/],
])('%s builds a few rows at a time', (file, few) => {
  expect(fs.readFileSync(file, 'utf8')).toMatch(few);
});

// FlashList holds its rows in a wrapper of its own that never lets them go, so
// each Agenda row does it. Only there: outside a list nothing would ever put
// the pieces of the row back on screen.
test('an Agenda row lets go of its pieces, and the same row elsewhere does not', () => {
  const src = fs.readFileSync('screens/TasksScreen/components/TimelineTaskRow.jsx', 'utf8');
  expect(src).toContain('<TimelineTaskRow {...row} active={active} removeClippedSubviews />');
  expect(src).toContain('active = false, removeClippedSubviews = false }');
});

test.each(KEEPS_ALL)('%s skips the rows that are off screen', (file, mark) => {
  const src = fs.readFileSync(file, 'utf8').replace(/\/\/.*$/gm, '');
  const at = src.indexOf(mark);
  expect(at).toBeGreaterThan(-1);
  // The opening tag the mark is in.
  const from = Math.max(src.lastIndexOf('<ScrollView', at), src.lastIndexOf('List', at - 40), 0);
  const tag = src.slice(Math.min(from, at), at + 1400);
  expect(tag).toMatch(/\bremoveClippedSubviews\b(?!=\{false\})/);
});
