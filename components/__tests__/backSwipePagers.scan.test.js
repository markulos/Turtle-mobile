/**
 * ONE DRAG, ONE OWNER — scanned across every horizontal pager in the app.
 *
 * STYLE-RULES §3. A rightward drag from the left of the screen is TWO gestures
 * at once: "close this page" (every pushed page in the app) and "page back"
 * (any horizontal pager). iOS's native scroll recogniser never passes through
 * the JS responder system, so when a pager sits inside a pushed page both
 * answer — the page slides out to close while the tabs slide underneath it, and
 * you come back to a tab you never chose. That shipped in Settings.
 *
 * It is scanned rather than render-tested because the defect is not in any one
 * pager: it appears when a pager and a swipe-closable page meet, which can
 * happen long after both were written and WITHOUT either file changing.
 * SettingsScreen is exactly that — it was a dock tab for months and the bug
 * arrived the day Profile re-hosted it as an EdgeSwipePage.
 *
 * So every pager has to have ANSWERED the question, one of three ways:
 *   - it yields the zone (`BackSwipePager` / `useBackSwipePager`) — the page's
 *     close wins, which is right when closing is what you mostly do there
 *     (Settings);
 *   - it TAKES the zone (`useSuppressEdgeSwipe` / `holdEdgeSwipe`) — the pager
 *     wins and the page stands down, which is right for a photo viewer;
 *   - it is listed below as having no swipe-closable page above it at all.
 * What must never happen is both moving, which is what no answer looks like.
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');

/** Every source file under the app's own trees (never node_modules, never tests). */
function sources() {
  const out = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === 'node_modules' || entry.name === '__tests__') continue;
        walk(p);
      } else if (/\.jsx?$/.test(entry.name)) {
        out.push(p);
      }
    }
  };
  walk(path.join(ROOT, 'screens'));
  walk(path.join(ROOT, 'components'));
  return out;
}

/**
 * BLANK comments, never delete them — deleting takes the newlines too and every
 * line number reported afterwards points at the wrong line. `pagingEnabled` is
 * discussed in comments in files that also have a real one, so this matters.
 */
function stripComments(src) {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
    .replace(/\/\/[^\n]*/g, (m) => m.replace(/[^\n]/g, ' '));
}

/**
 * Pagers with nothing above them that closes on a horizontal drag, each
 * verified by hand. A tab's own pager is the clear case: its pages are
 * EdgeSwipePages that render OVER it, so the drag reaches the pager only when
 * no page is up.
 */
const NO_SWIPE_CLOSABLE_HOST = {
  'screens/NotesScreen/index.jsx':
    "the All / Notes / Todos pager is the Notes TAB's body; the note page above it is a separate EdgeSwipePage",
  'screens/TasksScreen/index.jsx':
    "the calendar <-> list pager is the Tasks TAB's body; its pages are EdgeSwipePage overlays above it",
  'screens/TasksScreen/components/CalendarView.jsx':
    'the day pager lives in the planner sheet — in-tree on the Calendar tab, not an EdgeSwipePage',
  'screens/TurtleScreen/components/MediaGallery.jsx':
    "the Boards / Music / Files / Photos pager is the Turtle tab's body (TurtleScreen returns it); the vault's pages are EdgeSwipePages above it",
  'screens/TurtleScreen/components/SharedBoardPage.jsx':
    'its pager IS a lightbox, and the page passes swipeEnabled={lightbox === null} while that is up',
};

const rel = (p) => path.relative(ROOT, p).split(path.sep).join('/');

const ANSWERED = /BackSwipePager|useSuppressEdgeSwipe|holdEdgeSwipe/;

// A horizontal pager is either a scroll view asking for paging, or the shared
// component that already is one. Miss the second and a pager that has been
// converted drops silently out of the scan — which is how a scan comes to
// cover nothing while still passing.
const IS_PAGER = /pagingEnabled|<BackSwipePager/;

const pagers = sources()
  .map((file) => ({ file, src: stripComments(fs.readFileSync(file, 'utf8')) }))
  .filter(({ src }) => IS_PAGER.test(src));

describe('every horizontal pager has answered the back-swipe question', () => {
  test('the scan found the pagers at all', () => {
    // A regex that silently matches nothing would pass every assertion below.
    expect(pagers.length).toBeGreaterThanOrEqual(6);
    expect(pagers.map(({ file }) => rel(file))).toContain('screens/SettingsScreen.js');
  });

  for (const { file, src } of pagers) {
    const name = rel(file);
    const exempt = NO_SWIPE_CLOSABLE_HOST[name];

    test(`${name} ${exempt ? '— exempt: ' + exempt : 'yields or takes the zone'}`, () => {
      if (exempt) {
        // Exempt because of where it is HOSTED. If it has taken an answer
        // anyway, it has stopped being exempt — drop the entry rather than
        // leaving a reason that no longer describes the file.
        expect(ANSWERED.test(src)).toBe(false);
        return;
      }
      expect(ANSWERED.test(src)).toBe(true);
    });
  }

  test('Settings YIELDS — it is a page you close more often than you page', () => {
    const src = pagers.find(({ file }) => rel(file) === 'screens/SettingsScreen.js').src;
    // Rendered, not just imported — and it is the whole pager, so a bare
    // Animated.ScrollView coming back here would be the rule being undone.
    expect(src).toMatch(/<BackSwipePager/);
    expect(src).not.toMatch(/<Animated\.ScrollView[\s\S]*pagingEnabled/);
  });

  test('the exemption list has no stale entries', () => {
    const found = new Set(pagers.map(({ file }) => rel(file)));
    for (const name of Object.keys(NO_SWIPE_CLOSABLE_HOST)) {
      expect(found.has(name)).toBe(true);
    }
  });
});
