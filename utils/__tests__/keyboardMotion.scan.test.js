import fs from 'fs';
import path from 'path';

/**
 * THE APP HAS ONE KEYBOARD, and this is what keeps it that way.
 *
 * Anything that moves with the keyboard takes its position from
 * utils/keyboardMotion, which reads the keyboard every frame on the UI thread.
 * The older ways all LOOK right in a still screenshot and all feel wrong in
 * the hand:
 *
 *   • a timed guess — `keyboardWillShow` → `Animated.timing` with a bezier
 *     standing in for the keyboard's spring. Close at the ends, adrift between.
 *   • a state snap — the keyboard's height in React state, taken by layout.
 *     The bar is home before the keyboard has left.
 *   • React Native's own KeyboardAvoidingView — a layout prop animated from
 *     JS, a beat behind.
 *   • Reanimated's `useAnimatedKeyboard` — per frame, but a frame late, blind
 *     inside a Modal, and deprecated in Reanimated 4.
 *
 * A convention nobody enforces drifts back — the same reasoning behind the
 * header-rule scan and the INPUT_FIELD one.
 *
 * ─── The lists are allowed to SHRINK and nothing else ──────────────────────
 *
 * The files below still use an older way. They are not exceptions; they are
 * the work that has not been done yet, named so it is visible. Converting one
 * means deleting its line. Adding a line means a new surface has gone its own
 * way, which is what the exact-match tests are here to stop.
 */
const ROOT = path.resolve(__dirname, '..', '..');
const ROOTS = ['screens', 'components'];
const EXT = new Set(['.js', '.jsx']);

/**
 * Still listening for `keyboardWillShow` themselves. Most of these only PAD a
 * scroll body (off-screen content, nothing to animate) — but each is one edit
 * away from timing a lift off the event again, so they are counted.
 */
const LISTENERS_NOT_YET = [
  'screens/TurtleScreen/components/PhotoViewer/ViewerSheet.jsx',
  'screens/TurtleScreen/index.jsx',
];

/**
 * Still on Reanimated's deprecated keyboard hook. EMPTY since 2026-11-19: the
 * owner put the three ways of following the keyboard side by side on the phone
 * and picked the spring in utils/keyboardMotion, and every surface moved to it
 * together. Nothing goes back on this list.
 */
const REANIMATED_HOOK_NOT_YET = [];

/** Still importing React Native's own KeyboardAvoidingView. */
const CORE_AVOIDING_VIEW_NOT_YET = [
  'components/KeyboardSafeView.jsx',
];

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === '__tests__') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (EXT.has(path.extname(entry.name))) out.push(full);
  }
  return out;
}

const FILES = ROOTS.flatMap((r) => walk(path.join(ROOT, r))).map((full) => ({
  rel: path.relative(ROOT, full).split(path.sep).join('/'),
  src: fs.readFileSync(full, 'utf8'),
}));

const filesWhere = (test) => FILES.filter((f) => test(f.src)).map((f) => f.rel).sort();

/** `KeyboardAvoidingView` named inside the `from 'react-native'` import. */
function importsCoreAvoidingView(src) {
  const blocks = src.match(/import\s*\{[^}]*\}\s*from\s*'react-native';/g) || [];
  return blocks.some((b) => /\bKeyboardAvoidingView\b/.test(b));
}

describe('one keyboard', () => {
  test('nothing new times itself off keyboardWillShow', () => {
    // A quoted event name is a listener; the same words in a comment are not.
    const found = filesWhere((src) => /['"]keyboardWillShow['"]/.test(src));
    expect(found).toEqual([...LISTENERS_NOT_YET].sort());
  });

  test('nothing new reads the keyboard through Reanimated', () => {
    // An assignment is a call; the same words in a comment are not.
    const found = filesWhere((src) => /=\s*useAnimatedKeyboard\(/.test(src));
    expect(found).toEqual([...REANIMATED_HOOK_NOT_YET].sort());
  });

  test("nothing new wraps itself in React Native's KeyboardAvoidingView", () => {
    expect(filesWhere(importsCoreAvoidingView)).toEqual([...CORE_AVOIDING_VIEW_NOT_YET].sort());
  });

  test('the bezier that stood in for the keyboard is gone', () => {
    // 0.17, 0.59, 0.4, 0.77 — pasted from file to file as "the iOS keyboard
    // ease". It is not the keyboard's curve; nothing is, but the keyboard.
    expect(filesWhere((src) => /bezier\(\s*0\.17,\s*0\.59,\s*0\.4,\s*0\.77\s*\)/.test(src))).toEqual([]);
  });
});

describe('the keyboard is followed ONE way: its own spring', () => {
  const motion = fs.readFileSync(path.join(ROOT, 'utils', 'keyboardMotion.js'), 'utf8');
  const code = motion.slice(motion.indexOf('import '));
  const readRel = (rel) => FILES.find((f) => f.rel === rel).src;

  test('on iOS it sets off on the spring the keyboard itself moves on, when the keyboard starts', () => {
    expect(code).toContain('export const IOS_KEYBOARD_SPRING = { mass: 3, stiffness: 1000, damping: 500, overshootClamping: true };');
    const start = code.slice(code.indexOf('onStart:'), code.indexOf('onMove:'));
    expect(start).toContain('height.value = withSpring(e.height, IOS_KEYBOARD_SPRING);');
    expect(start).toContain('progress.value = withSpring(e.progress, IOS_KEYBOARD_SPRING);');
    // Frame-by-frame following is for Android only, and for a dragging finger.
    const move = code.slice(code.indexOf('onMove:'), code.indexOf('onInteractive:'));
    expect(move).toContain('if (!IS_IOS) {');
  });

  test('EVERY handler that runs on the UI thread says it is a worklet', () => {
    // A function reaching the UI runtime without the directive throws there,
    // and in a release build that throw is fatal. jest cannot see it.
    const handlers = code.match(/\bon(Start|Move|Interactive|End): [(]e[)] => [{]/g) || [];
    const marked = code.match(/\bon(Start|Move|Interactive|End): [(]e[)] => [{]\s*'worklet';/g) || [];
    expect(handlers).toHaveLength(4);
    expect(marked).toHaveLength(4);
    // …and nothing from React Native's own Easing, which is not a worklet.
    expect(code).not.toMatch(/\bEasing\b/);
  });

  test('the file itself no longer reads the keyboard any other way', () => {
    // A call or an import; the same words in a comment are history, not use.
    expect(code).not.toMatch(/=\s*useAnimatedKeyboard[(]|[{,]\s*useAnimatedKeyboard\b/);
    expect(code).not.toMatch(/=\s*useKeyboardAnimation[(]|[{,]\s*useKeyboardAnimation\b/);
  });

  test('the test panel that chose it is gone', () => {
    for (const rel of ['components/KeyboardDriver.jsx', 'components/KeyboardLabStrip.jsx', 'utils/keyboardLab.js']) {
      expect([rel, fs.existsSync(path.join(ROOT, rel))]).toEqual([rel, false]);
    }
    expect(filesWhere((src) => /keyboardLab|KeyboardLabStrip|KeyboardDriver/.test(src))).toEqual([]);
  });

  test('a screen that is not on screen does not hear the keyboard', () => {
    // Every tab stays mounted. Each of these kept the keyboard height in state
    // and so re-rendered — the whole screen — when the keyboard opened in the
    // chat, a few frames into the ride.
    for (const rel of [
      'screens/TasksScreen/index.jsx',
      'screens/TasksScreen/components/CalendarView.jsx',
      'screens/NotesScreen/index.jsx',
    ]) {
      const src = readRel(rel);
      expect([rel, /useKeyboardEvents[(]/.test(src)]).toEqual([rel, true]);
      expect([rel, /Keyboard[.]addListener/.test(src)]).toEqual([rel, false]);
    }
    // Always mounted inside the chat itself: listens only while it is open.
    expect(readRel('screens/TurtleScreen/components/ConversationsOverlay.jsx')).toContain('useKeyboardHeight(visible)');
    // …and the state hook is built on the focus-gated listener.
    const hook = fs.readFileSync(path.join(ROOT, 'utils', 'useKeyboardHeight.js'), 'utf8');
    expect(hook).toContain('useKeyboardEvents(onShow, onHide, enabled);');
    expect(hook).not.toMatch(/Keyboard[.]addListener/);
  });
});

describe('one keyboard for every chat composer', () => {
  const read = (rel) => FILES.find((f) => f.rel === rel).src;

  test('the composer sets everything that changes the keyboard size', () => {
    // Autocorrect, spell-check and autofill each bring the suggestion bar,
    // which makes the keyboard taller. iOS opens the keyboard at its LAST
    // size and then corrects it, so two composers that disagree hand each
    // other a two-step rise.
    const src = read('components/ChatComposer.jsx');
    const defaults = src.slice(src.indexOf('<AppTextInput'), src.indexOf('{...(inputProps || {})}'));
    expect(defaults).toMatch(/autoCorrect=\{false\}/);
    expect(defaults).toMatch(/spellCheck=\{false\}/);
    expect(defaults).toMatch(/autoComplete="off"/);
    expect(defaults).toMatch(/textContentType="none"/);
  });

  test('no composer switches any of them back on', () => {
    const users = FILES.filter((f) => /<ChatComposer\b/.test(f.src));
    expect(users.length).toBeGreaterThan(1);
    for (const f of users) {
      expect([f.rel, /spellCheck:\s*true|autoCorrect:\s*true/.test(f.src)]).toEqual([f.rel, false]);
    }
  });
});

describe('the surfaces that ride the keyboard', () => {
  const read = (rel) => FILES.find((f) => f.rel === rel).src;

  test('the friend chat: composer and conversation take ONE transform', () => {
    const src = read('screens/ProfileScreen/components/FriendChatPage.jsx');
    expect(src).toMatch(/keyboardLift\(keyboard\.height\.value, 1, dockRest, KEYBOARD_GAP\)/);
    // Rigid, the way the main chat is: ONE lifted column holding both the
    // conversation and the composer. Two views given the same style are two
    // things that can settle at different times.
    expect(src.match(/keyboardRide\]\}/g)).toHaveLength(1);
    expect(src).toMatch(/style=\{\[s\.column, keyboardRide\]\}/);
  });

  test('the friend chat: the keyboard changes no layout', () => {
    const src = read('screens/ProfileScreen/components/FriendChatPage.jsx');
    // The snap this replaced: the keyboard's height as the composer's margin,
    // which re-measured the dock and re-padded the list on the first frame.
    expect(src).toMatch(/marginBottom=\{dockRest\}/);
    expect(src).not.toMatch(/marginBottom=\{keyboard\b/);
    // And no JS on the keyboard at all — the main chat runs none. A scroll
    // fired when the keyboard came up was a second motion on top of the ride.
    expect(src).not.toMatch(/useKeyboardHeight/);
    expect(src).not.toMatch(/keyboardUp/);
    // Nor a re-render: the parent re-renders on every keyboard event, and a
    // list re-rendered mid-ride re-settles — the messages' second step.
    expect(src).toMatch(/export default React\.memo\(FriendChatPage\);/);
    expect(src).toMatch(/contentContainerStyle=\{listContentStyle\}/);
    const parent = read('screens/ProfileScreen/index.jsx');
    expect(parent).toMatch(/onClose=\{closeChat\}/);
    // And the parent does not even LISTEN to the keyboard while the chat is
    // up: a whole screen committing mid-ride stalls the ride.
    expect(parent).toMatch(/useKeyboardHeight\(!chatFriend\)/);
    // What that scroll was really for — seeing your own message after sending
    // from up in history — now hangs off the send itself.
    expect(src).toMatch(/setSentTick\(\(t\) => t \+ 1\)/);
  });

  test.each([
    ['components/CommandConsole.jsx', /useKeyboardLiftStyle\(\{ rest: insets\.bottom, enabled: visible \}\)/],
    ['screens/TurtleScreen/components/TerminalConsole.jsx', /useKeyboardLiftStyle\(\{ enabled: fullscreen \}\)/],
    ['screens/TasksScreen/components/TaskForm.jsx', /useKeyboardLiftStyle\(\{ rest: insets\.bottom \|\| 0, gap: FOOTER_GAP \}\)/],
    ['components/AccentColorPicker.jsx', /useKeyboardLiftStyle\(\{ enabled: visible \}\)/],
  ])('%s rides the keyboard instead of timing itself', (rel, lift) => {
    const src = read(rel);
    expect(src).toMatch(lift);
    expect(src).not.toMatch(/Keyboard\.addListener/);
  });

  /**
   * ── A CENTRED FORM IS NOT A BAR ───────────────────────────────────────
   *
   * `useKeyboardLiftStyle` translates by `keyboardLift`, and with `rest: 0`
   * that is the keyboard's WHOLE height. Right for a bar pinned to the
   * bottom; catastrophic for a block centred in a scroll view — the vault's
   * unlock screen went up ~336pt and its title left the top of the display
   * (Mark's screenshot, 2026-12-10).
   *
   * What a centred block wants is a FLOOR that rises under it: a spacer at
   * the end of the scroll content, the height of the keyboard, so the block
   * rises by half of it. Still the one keyboard — `useKeyboardFrame`, read in
   * a worklet — so nothing is laid out from JS on a keyboard event.
   */
  test('the vault unlock screen raises a floor and does not translate itself', () => {
    const src = read('screens/PasswordsScreen/components/UnlockScreen.jsx');
    expect(src).toMatch(/const keyboard = useKeyboardFrame\(\);/);
    expect(src).toMatch(/return \{ height: keyboard\.height\.value \};/);
    expect(src).toMatch(/testID="vault-keyboard-floor"[\s\S]{0,80}style=\{keyboardFloor\}/);
    // The two ways it has been wrong before: a bar's lift, and a chasing
    // wrapper that animates padding. Comments stripped first — the note that
    // explains this rule has to be able to name what it forbids.
    const code = src.split('\n').filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).join('\n');
    expect(code).not.toMatch(/useKeyboardLiftStyle/);
    expect(code).not.toMatch(/KeyboardAvoidingView/);
    expect(code).not.toMatch(/Keyboard\.addListener/);
  });

  /**
   * Still on the controller's own KeyboardAvoidingView. Like the lists at the
   * top of this file, these are the work not yet done rather than exceptions
   * — converting one means deleting its line and adding it above.
   */
  test.each([
    'screens/LoginScreen/index.js',
    'screens/PasswordsScreen/components/ChangeMasterPasswordModal.jsx',
    'screens/PasswordsScreen/components/SetupScreen.jsx',
  ])('%s avoids the keyboard through the keyboard controller', (rel) => {
    expect(read(rel)).toMatch(/import \{ KeyboardAvoidingView \} from 'react-native-keyboard-controller';/);
  });
});

/**
 * ── THE CHAT MOVES ONE THING, AND IT IS EVERYTHING UNDER THE HEADER ─────
 *
 * Mark, 2026-12-10: "the chatbox push up on keyboard come up is so broken —
 * rewrite that logic all together and match it to keyboard behaviour found in
 * messaging and the claude chat orchestrator."
 *
 * The main chat used to translate the WHOLE COLUMN — message list, header,
 * dock — and then translate the header back by the same amount to undo it,
 * with an atomic hand-off between two nodes gated on a shared bool. A whole
 * mechanism built to keep a header still, which it could have done by not
 * moving it. That is gone and stays gone.
 *
 * Mark, 2026-12-22, with a screenshot of Notes to self: "why … pushes the
 * orchestrator up but the messages in the chat don't go up with it?" The
 * rewrite had left the one lift on the dock ALONE, so the composer rose onto
 * the newest message. Messaging never did that — FriendChatPage lifts one
 * column holding the conversation and the composer together.
 *
 * What is pinned here: exactly ONE keyboard transform on that screen, on the
 * node that holds the transcript and the dock, and none on the header.
 */
describe('the main chat and messaging move the same thing', () => {
  const chat = fs.readFileSync(path.join(ROOT, 'screens', 'TurtleScreen', 'index.jsx'), 'utf8');
  const msg = fs.readFileSync(path.join(ROOT, 'screens', 'ProfileScreen', 'components', 'FriendChatPage.jsx'), 'utf8');
  const code = (src) => src.split('\n').filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).join('\n');

  test('messaging lifts conversation and composer as one, through keyboardLift', () => {
    expect(msg).toMatch(/translateY: -keyboardLift\(keyboard\.height\.value, 1, dockRest, KEYBOARD_GAP\)/);
    expect(msg).toMatch(/style=\{\[s\.column, keyboardRide\]\}/);
  });

  test('the main chat does the same: one ride, holding the transcript and the dock', () => {
    expect(chat).toMatch(/translateY: -keyboardLift\(keyboard\.height\.value, 1, dockH, COMPOSER_MARGIN\)/);
    const c = code(chat);
    expect(c).toContain('style={[styles.chatRide, keyboardRide]}');
    // In tree order inside it: transcript, jump pill, session backdrop, dock.
    const ride = c.indexOf('style={[styles.chatRide, keyboardRide]}');
    const list = c.indexOf('style={styles.messagesContainer}');
    const dock = c.indexOf('style={styles.bottomDock}');
    expect(ride).toBeGreaterThan(0);
    expect(list).toBeGreaterThan(ride);
    expect(dock).toBeGreaterThan(list);
    expect(c.indexOf('</Reanimated.View>{/* /the ride */}')).toBeGreaterThan(dock);
  });

  test('the dock does NOT lift on its own — two styles are two arrival times', () => {
    expect(code(chat)).not.toMatch(/dockKeyboardLift/);
  });

  test('NOTHING ELSE on that screen carries a keyboard transform', () => {
    // The header counter-lift that cancelled the column's is gone, and so is
    // the shared bool that handed the lift between the two nodes.
    const c = code(chat);
    expect(c).not.toMatch(/keyboardSpacerStyle|headerCounterStyle|sessionDockLift|sessionSV/);
    // One animated style reads the keyboard on this screen. More than one is
    // how two springs start disagreeing and the chat shears under the header.
    expect((c.match(/keyboard\.height\.value/g) || []).length).toBe(1);
  });

  test('the root column and the header have NO keyboard style, not a zero one', () => {
    const c = code(chat);
    expect(c).toContain('style={[styles.container, { flex: 1 }]}');
    // What moves it is the scroll (utils/slidingHeader), and nothing else.
    expect(c).toMatch(/styles\.chatHeader,\s*\{ paddingTop: insets\.top \+ HEADER_PAD_TOP, transform: \[\{ translateY: Animated\.multiply\(slide\.hidden, -1\) \}\] \},\s*\]\}/);
  });
});
