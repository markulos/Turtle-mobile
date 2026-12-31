import fs from 'fs';
import path from 'path';

/**
 * EVERY PAGE WITH TABS HAS THE SAME TOP (STYLE-RULES §4b).
 *
 * Planner, Notes and Library each carried a copy of the header, each saying in
 * its comments that it matched the others. They were 18, 8 and 0 points down
 * from the clock, two sets of tabs stood at the left and one was spread in
 * thirds, and no page looked wrong until you changed page. Copies drift; so
 * there is one, and this keeps it one.
 */
const read = (f) => fs.readFileSync(f, 'utf8');
const PAGES = {
  Planner: 'screens/TasksScreen/index.jsx',
  Notes: 'screens/NotesScreen/index.jsx',
  Library: 'screens/TurtleScreen/components/MediaGallery.jsx',
};

function sources(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === 'node_modules' || e.name === '__tests__') continue;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) sources(full, out);
    else if (/\.jsx?$/.test(e.name)) out.push(full.replace(/\\/g, '/'));
  }
  return out;
}

describe.each(Object.entries(PAGES))('%s', (title, file) => {
  const src = read(file);

  test('draws the shared header, once, under its own name', () => {
    expect(src.match(/<ScreenHeader\b/g)).toHaveLength(1);
    expect(src).toMatch(new RegExp(`<ScreenHeader\\s+title="${title}"`));
  });

  test('draws no tabs of its own', () => {
    expect(src).not.toMatch(/tabUnderline|tabSeg|measureTab/);
  });

  test('carries the same tint behind it', () => {
    // Library draws its own strip; the others get it from the shared shell.
    expect(src).toMatch(/<HeaderTint \/>|<SlidingHeader\b/);
  });

  test('goes up with the page, and says so to the music bar', () => {
    expect(src).toMatch(/<SlidingHeader\b|vaultChromePx/);
  });
});

test('nothing measures the header: its height is a sum', () => {
  const src = read(PAGES.Library);
  expect(src).toMatch(/const vaultHeaderH = insets\.top \+ SCREEN_HEADER_H;/);
  expect(src).not.toMatch(/setVaultHeaderH/);
});

test('the three Library pages start on one line: each adds the gap itself', () => {
  // Files was handed the gap and added it again, so its search box sat 14 points
  // under the others' (seen on the phone, 2026-12-31).
  // (The index rails, which start 8 lower, are not pages.)
  const src = read(PAGES.Library);
  expect(src.match(/topInset=\{vaultHeaderH\}/g)).toHaveLength(3);
});

test('nobody writes a second one', () => {
  // A page's own underlined tabs. The two that are allowed are not page
  // headers: a switch inside a search field and a picture of the dock.
  const own = [...sources('screens'), ...sources('components')]
    .filter((f) => /accessibilityRole="tab"/.test(read(f)) && /scaleX|[uU]nderline/.test(read(f)));
  expect(own).toContain('components/ScreenHeader.jsx');
  expect(own.filter((f) => ![
    'components/ScreenHeader.jsx',
    'screens/TurtleScreen/components/SearchScopeToggle.jsx',
    'components/DockTabBar.jsx',
  ].includes(f))).toEqual([]);
});

test('a board is called a board, not an album', () => {
  // The page is Boards, so what it makes and deletes is a board. (A music album
  // is still an album.) "album" stays in the code: it is the pond's own word.
  const said = [...sources('screens'), ...sources('components')]
    .flatMap((f) => read(f).split('\n')
      .filter((l) => !/^\s*(\/\/|\*|\/\*|\{\/\*)/.test(l) && !/console\./.test(l))
      .filter((l) => /\b(New|[Aa]dd to( an)?|[Dd]elete|[Rr]ename|System|No|name an) albums?\b/.test(l))
      .map((l) => `${f}: ${l.trim().slice(0, 80)}`));
  expect(said).toEqual([]);
});

test('the page is called the Library, everywhere a person can read it', () => {
  const said = [...sources('screens'), ...sources('components'), ...sources('context'), 'App.js']
    .flatMap((f) => read(f).split('\n')
      .filter((l) => !/^\s*(\/\/|\*|\/\*|\{\/\*)/.test(l) && !/console\./.test(l))
      .filter((l) => /['"`>][^'"`<>]*\b(Media|Music|Photo) [Vv]ault\b/.test(l))
      .map((l) => `${f}: ${l.trim().slice(0, 80)}`));
  expect(said).toEqual([]);
});
