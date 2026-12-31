import fs from 'fs';
import path from 'path';

/**
 * ── NOBODY TOUCHES THE PHONE, NOTHING MOVES ─────────────────────────────
 *
 * A Reanimated value that repeats for ever updates the whole app's tree on
 * every frame, seen or not. Two faint arrows on the calendar did that behind
 * every Planner page: a third of the main thread, at rest (2026-12-31). So a
 * repeat for ever is written down here, with why it may. Anything decorative
 * uses React Native's own Animated on the native driver, a few times.
 */
const MAY_REPEAT = {
  'components/HalftoneWave.jsx': 'the share choice, only while it is open',
  'components/ShareChoiceGlyph.jsx': 'the share choice, only while it is open',
  'components/TabSkeleton.jsx': 'gone when the tab has loaded',
  'screens/ShareTargetScreen.jsx': 'the share sheet, only while it sends',
  'screens/TurtleScreen/components/MusicWebResultSkeleton.jsx': 'gone when the results land',
  'screens/TurtleScreen/components/SoundwaveArt.jsx': 'the open player, only while it plays',
};

const files = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
  const p = path.posix.join(dir, e.name);
  if (e.isDirectory()) return e.name === '__tests__' ? [] : files(p);
  return /\.jsx?$/.test(e.name) ? [p] : [];
});

test('every repeat for ever is one of these', () => {
  const found = ['components', 'screens', 'context', 'utils'].flatMap(files)
    .filter((f) => /\bwithRepeat\(/.test(fs.readFileSync(f, 'utf8')));
  expect(found.sort()).toEqual(Object.keys(MAY_REPEAT).sort());
});

// A native loop of STEPS is run by JavaScript, and every step that ends is an
// update of the whole app (utils/nativeLoop). Fine for a second of loading,
// not for anything that stays. New ones use `repeat`.
const LOOPS_OF_STEPS = {
  'components/MarqueeText.jsx': 'a long song name, two steps in some ten seconds',
  'components/VaultMatchCode.jsx': 'the code on screen while a phone is asked',
  'screens/TasksScreen/components/FocusPage.jsx': 'a running block, two steps in four seconds',
  'screens/TasksScreen/index.jsx': 'gone when the Planner has loaded',
  'screens/TurtleScreen/components/TerminalConsole.jsx': 'the cursor of an open terminal',
};

test('every loop of steps is one of these', () => {
  const found = ['components', 'screens', 'context', 'utils'].flatMap(files)
    .filter((f) => f !== 'utils/nativeLoop.js')
    .filter((f) => /Animated\.loop\(\s*Animated\.sequence/.test(fs.readFileSync(f, 'utf8')));
  expect(found.sort()).toEqual(Object.keys(LOOPS_OF_STEPS).sort());
});

// A context whose value changes makes React visit every component below it. At
// the top of the app that is all of them, so what ticks is handed down as a live
// value, one object for ever.
test('the song\'s clock does not walk the whole app', () => {
  const src = fs.readFileSync('context/MusicPlayerContext.jsx', 'utf8');
  expect(src).toMatch(/<MusicProgressContext\.Provider value=\{clock\}>/);
  expect(src).toMatch(/const \[clock\] = useState\(/);
});

test('a list that keeps its place never starts looking past its first row', () => {
  // …unless the first row is always there: see claudeLogRunaway.test.
  const found = ['components', 'screens'].flatMap(files)
    .filter((f) => /minIndexForVisible: [1-9]/.test(fs.readFileSync(f, 'utf8')));
  expect(found).toEqual(['screens/TurtleScreen/components/ClaudeConsole.jsx']);
});

// A value set by hand while a list moves has to belong to iOS. If it does not,
// React Native updates the whole app for each `setValue`, beside the update the
// scroll already costs.
test('the lean of the Agenda cards is moved by iOS, not by an update of the app', () => {
  const src = fs.readFileSync('screens/TasksScreen/index.jsx', 'utf8');
  expect(src).toContain('const [cardLean] = useState(() => new Animated.Value(0, { useNativeDriver: true }));');
  expect(src).toMatch(/cardLean\.setValue\(-pull\)/);
});
