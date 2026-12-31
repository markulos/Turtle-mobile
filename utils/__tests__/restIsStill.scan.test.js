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

test('a list that keeps its place never starts looking past its first row', () => {
  // …unless the first row is always there: see claudeLogRunaway.test.
  const found = ['components', 'screens'].flatMap(files)
    .filter((f) => /minIndexForVisible: [1-9]/.test(fs.readFileSync(f, 'utf8')));
  expect(found).toEqual(['screens/TurtleScreen/components/ClaudeConsole.jsx']);
});
