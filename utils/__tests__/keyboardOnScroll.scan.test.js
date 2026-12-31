import fs from 'fs';
import path from 'path';

/**
 * A DRAG LOWERS THE KEYBOARD, ON EVERY PAGE (STYLE-RULES 4).
 *
 * Asked for 2026-12-31: "on scroll making keyboard go down ... audit across the
 * entire app". Three lists said 'interactive', which does nothing until the
 * finger is at the keys, and a dozen said nothing at all, which on iOS means
 * the keyboard stays and the first press on a row only puts it away.
 *
 * So: a file with a field in it says what its scroller does, on the scroller.
 */
const ROOT = path.resolve(__dirname, '..', '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');

function walk(dir, out = []) {
  for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
    if (e.name === '__tests__' || e.name === 'node_modules') continue;
    const at = `${dir}/${e.name}`;
    if (e.isDirectory()) walk(at, out);
    else if (/\.jsx?$/.test(e.name)) out.push(at);
  }
  return out;
}
const FILES = [...walk('screens'), ...walk('components')];

/** Talk, not a page: the words stay readable while one types, a swift pull or a tap lowers the keys. */
const CHATS = [
  'screens/TurtleScreen/index.jsx',
  'screens/TurtleScreen/components/BoardTimeline.jsx',
];

/**
 * Scrollers that say nothing, in files that have a field, and why that is
 * right. The field is on another page or panel than the scroller named.
 */
const NO_FIELD_HERE = {
  'screens/NotesScreen/index.jsx': 'the note in reading view',
  'screens/TurtleScreen/index.jsx': 'the lists beside the chat; the chat itself is in CHATS',
  'screens/ProfileScreen/index.jsx': 'the search field is on the friends list, which has the rule',
  'screens/TasksScreen/index.jsx': 'the boards table and the empty day',
  'screens/TasksScreen/components/OverviewPage.jsx': 'the drill-in pages; the fields are on the overview, which has the rule',
  'screens/TurtleScreen/components/ClaudeConsole.jsx': 'a transcript: see CHATS',
  'screens/TurtleScreen/components/TerminalConsole.jsx': 'a terminal, read while typing',
  'components/CommandConsole.jsx': 'a terminal, read while typing',
  'screens/TurtleScreen/components/MediaGallery.jsx': 'the date strip',
  'screens/TurtleScreen/components/MusicVault.jsx': 'pages with no field on them',
  'screens/TurtleScreen/components/PhotoVaultBoardsPage.jsx': 'the row of covers',
  'screens/TasksScreen/components/TaskForm.jsx': 'the row of boards',
  'screens/PasswordsScreen/components/FieldInput.jsx': 'the row of suggestions',
};

/** The opening tags of the vertical scrollers in a file. */
function scrollers(code) {
  const out = [];
  const re = /<(?:Animated\.|RNAnimated\.|Reanimated\.)?(?:ScrollView|FlatList|FlashList|SectionList|KeyboardAwareScrollView)\b|<Animated(?:Flash|Flat)List\b/g;
  let m;
  while ((m = re.exec(code))) {
    const line = code.slice(code.lastIndexOf('\n', m.index) + 1, m.index);
    if (/^\s*(\/\/|\*|\{?\/\*)/.test(line)) continue;
    const indent = /^\s*/.exec(line)[0];
    const rest = code.slice(m.index);
    const end = rest.search(new RegExp(`\\n${indent}/?>|[^=]>\\n`));
    const tag = end === -1 ? rest.slice(0, 200) : rest.slice(0, end + 2);
    if (/\shorizontal(\s|=\{true\}|$)/.test(tag)) continue;
    out.push(tag);
  }
  return out;
}

const HAS_FIELD = /<(?:App)?TextInput\b|<VaultFilterField\b|<ChatComposer\b/;

test('nothing in the app says interactive', () => {
  const bad = FILES.filter((f) => /keyboardDismissMode=(\{[^}]*interactive|"interactive")/.test(read(f)));
  expect(bad).toEqual([]);
});

test('only a chat keeps the keyboard through a scroll', () => {
  const none = FILES.filter((f) => /keyboardDismissMode="none"/.test(read(f)));
  expect(none.sort()).toEqual([...CHATS].sort());
});

test('a page with a field says so on its scroller', () => {
  const silent = FILES.filter((f) => {
    const code = read(f);
    return HAS_FIELD.test(code) && scrollers(code).some((tag) => !/keyboardDismissMode=/.test(tag));
  });
  expect(silent.filter((f) => !NO_FIELD_HERE[f])).toEqual([]);
});

test('and a list that lowers the keyboard takes the first press on a row', () => {
  const swallow = [];
  for (const f of FILES) {
    for (const tag of scrollers(read(f))) {
      if (/keyboardDismissMode="on-drag"/.test(tag) && !/keyboardShouldPersistTaps=/.test(tag)) swallow.push(f);
    }
  }
  expect(swallow).toEqual([]);
});
