/**
 * EVERY PAGE MAKES ROOM FOR THE MUSIC BAR, by asking one place how much.
 *
 * The bar over the dock takes 60 points at the foot of every page. A page that
 * works its bottom out from the bare safe area is right until a song plays and
 * then has its last row, its composer or its button behind the bar. So whoever
 * clears the DOCK takes `useDockInset()` (utils/focusChromeShare), and this
 * finds the one who does not.
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');

/** These stand on the dock itself, or are what the room is made for. */
const ON_THE_DOCK = {
  'App.js': 'places the dock',
  'components/DockTabBar.jsx': 'is the dock',
  'components/MusicDockBar.jsx': 'is the bar',
  'components/NowPlayingBar.jsx': 'the player: open it covers both, and its strip exists only without the bar',
  'components/MusicBall.jsx': 'the ball exists only without the bar',
  'components/tabBarLayout.js': 'the sums',
};

const files = [];
(function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === '__tests__' || entry.name.startsWith('.')) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full);
    else if (/\.jsx?$/.test(entry.name)) files.push(full);
  }
})(path.join(ROOT, 'screens'));
for (const dir of ['components', 'utils']) {
  for (const name of fs.readdirSync(path.join(ROOT, dir))) {
    if (/\.jsx?$/.test(name)) files.push(path.join(ROOT, dir, name));
  }
}
files.push(path.join(ROOT, 'App.js'));

const code = (file) => fs.readFileSync(file, 'utf8')
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/^\s*\/\/.*$/gm, '')
  .replace(/\s+\/\/ .*$/gm, '');

/** Clearing the dock with nothing but the phone's own inset. */
const BARE = [
  /dockOccupied\(\s*(?:\w+\s*\?\s*)?insets\??\.bottom/,
  /panelBottomInset\(\s*insets\??\.bottom\s*\)/,
  /panelBottomInset\(\s*insets\??\.bottom\s*,(?!\s*false)/,
  /useBottomTabBarHeight\(\)(?!\s*\+\s*useChromeRoom\(\)\.below)/,
];

test('it reads the app', () => {
  expect(files.length).toBeGreaterThan(200);
  // The rule can see: the dock's own file has what it looks for.
  expect(BARE.some((rule) => rule.test(code(path.join(ROOT, 'components/DockTabBar.jsx'))))).toBe(true);
});

test('nobody clears the dock without the bar that may stand on it', () => {
  const wrong = files
    .map((file) => [path.relative(ROOT, file).replace(/\\/g, '/'), code(file)])
    .filter(([rel, src]) => !ON_THE_DOCK[rel] && BARE.some((rule) => rule.test(src)))
    .map(([rel]) => rel);
  expect(wrong).toEqual([]);
});
