/**
 * The Claude log's window.
 *
 * Mark, 2026-11-28: "the keyboard is slow on open only when the claude log
 * opens because it fetches and loads too much at once ... load it in chunks
 * and load more on scroll".
 *
 * The session keeps the last thousand lines (useClaudeSession's MAX_LINES)
 * and the console mounted every one of them, in a plain ScrollView with no
 * virtualisation, several carrying a nested horizontal ScrollView of their
 * own. Opening the keyboard resizes the panel, which re-lays-out every
 * mounted row — a thousand of them, exactly as the keyboard is trying to
 * animate.
 *
 * `logWindow` is the whole of the fix and it is pure, because the
 * off-by-one in it is the difference between holding back the oldest lines
 * and quietly dropping the newest one.
 */
// Importing the console pulls ThemeContext, which reaches for AsyncStorage —
// no native module here. The sibling keyboard suite does the same.
jest.mock('@react-native-async-storage/async-storage', () => ({
  getItem: jest.fn(() => Promise.resolve(null)),
  setItem: jest.fn(() => Promise.resolve()),
  removeItem: jest.fn(() => Promise.resolve()),
}));

import { LOG_CHUNK, logWindow } from '../ClaudeConsole';

const lines = (n) => Array.from({ length: n }, (_, i) => ({ id: `l${i}`, text: `line ${i}` }));

describe('logWindow', () => {
  test('a short log is shown whole, with nothing held back', () => {
    const all = lines(10);
    expect(logWindow(all, LOG_CHUNK)).toEqual({ visible: all, older: 0 });
  });

  test('IT KEEPS THE NEWEST, not the oldest', () => {
    // A console is read from the bottom. Taking the first N would show the
    // boot banner for ever and never the answer you are waiting for.
    const { visible, older } = logWindow(lines(1000), 80);
    expect(visible).toHaveLength(80);
    expect(visible[visible.length - 1].id).toBe('l999');
    expect(visible[0].id).toBe('l920');
    expect(older).toBe(920);
  });

  test('the two halves always add up to the whole log', () => {
    // If they ever do not, a line has been dropped rather than deferred.
    for (const total of [0, 1, 79, 80, 81, 240, 1000]) {
      for (const shown of [1, 80, 160, 1000]) {
        const { visible, older } = logWindow(lines(total), shown);
        expect(visible.length + older).toBe(total);
      }
    }
  });

  test('growing by a chunk reveals exactly a chunk more', () => {
    const all = lines(1000);
    const first = logWindow(all, LOG_CHUNK);
    const second = logWindow(all, LOG_CHUNK * 2);
    expect(second.visible.length - first.visible.length).toBe(LOG_CHUNK);
    expect(second.older).toBe(first.older - LOG_CHUNK);
    // …and what was already on screen is still on screen, in order.
    expect(second.visible.slice(LOG_CHUNK)).toEqual(first.visible);
  });

  test('growing past the end stops at the whole log, and says so', () => {
    const all = lines(100);
    const { visible, older } = logWindow(all, 5000);
    expect(visible).toEqual(all);
    expect(older).toBe(0);
  });

  test('a nonsense window still shows something', () => {
    // Zero or negative would mount nothing and read as the log being
    // broken rather than as a window being wrong.
    expect(logWindow(lines(10), 0).visible).toHaveLength(1);
    expect(logWindow(lines(10), -5).visible).toHaveLength(1);
  });

  test('an empty log is empty, not a crash', () => {
    expect(logWindow([], LOG_CHUNK)).toEqual({ visible: [], older: 0 });
  });

  test('the chunk is big enough to fill a screen and small enough to matter', () => {
    // The point is to mount far fewer than MAX_LINES (1000); a chunk that
    // is most of the log would be the old behaviour with extra steps.
    expect(LOG_CHUNK).toBeGreaterThan(20);
    expect(LOG_CHUNK).toBeLessThan(200);
  });
});

/**
 * ── AND THE ROWS THEMSELVES ──────────────────────────────────────────────
 *
 * Mark, 2026-11-28: "optimize the Claude log again for lazy loading".
 *
 * Windowing stopped a thousand rows being MOUNTED. It did nothing about the
 * eighty that are being RECONCILED on every line that arrives — an inline
 * map re-runs its whole body each render, rebuilding eighty rows to add
 * one. On a busy stream that is the window squared.
 *
 * Both halves of the fix are invisible, so both are asserted.
 */
/**
 * ── AND THE WINDOW DOES NOT OUTLIVE THE PAGE ─────────────────────────────
 *
 * Mark, 2026-11-30: "can you atleast clear the cache for the Claude log
 * after leaving the Claude chat page if that slows down the app".
 *
 * Only two things ever shrank the window: a new session, and the transcript
 * going empty. Neither happens when you simply walk away — so a log read
 * back to seven hundred rows kept all seven hundred mounted for the rest of
 * the app's life, and paid for them on every keyboard open after that. That
 * is the 2026-11-28 stall arriving by the side door.
 *
 * The limit of the fix is asserted here too, because it is a decision and
 * not an oversight: the VIEW collapses on leaving, the transcript does not.
 */
describe('leaving the chat collapses the scrollback', () => {
  const fs = require('fs');
  const path = require('path');
  const read = (...p) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8');
  const CONSOLE = read('ClaudeConsole.jsx');
  const HOOK = read('..', 'hooks', 'useClaudeSession.js');
  const HOST = read('..', 'index.jsx');

  test('THE CONSOLE COLLAPSES ON THE EPOCH, not only on an empty log', () => {
    expect(CONSOLE).toContain('useEffect(() => { setShown(LOG_CHUNK); }, [logEpoch]);');
    // …and the old trigger is still there: a new session must not inherit
    // the last one's scrollback either.
    expect(CONSOLE).toContain('if (transcript.length === 0) setShown(LOG_CHUNK);');
  });

  test('THE BUMP IS BEFORE THE LIVE-SESSION GUARD — the whole point', () => {
    // `suspend` runs on every leave, but used to return immediately unless a
    // session was running. The mounted rows are a cost whether or not it is,
    // so this half has to be above that line.
    const bump = HOOK.indexOf('setLogEpoch((n) => n + 1);');
    const guard = HOOK.indexOf('if (!activeRef.current) return;');
    expect(bump).toBeGreaterThan(-1);
    expect(guard).toBeGreaterThan(-1);
    expect(bump).toBeLessThan(guard);
  });

  test('…and the TRANSCRIPT is still only unloaded for a live session', () => {
    /**
     * Deliberate, and the reason is not performance. A live session can be
     * got back — `claude:resume` replays the server's buffer. A finished one
     * cannot: the pond deletes the session and `getTranscript` answers
     * `events: []`, and the exchange never enters the persisted chat (the
     * send path in TurtleScreen stops at the console). The lines on screen
     * are the only copy of what was done, so leaving the tab must not be
     * what destroys them.
     */
    const guard = HOOK.indexOf('if (!activeRef.current) return;');
    const unload = HOOK.indexOf('setTranscript([]);              // unload');
    expect(unload).toBeGreaterThan(guard);
  });

  test('the host wires the epoch through — a prop nobody passes is nothing', () => {
    expect(HOST).toContain('logEpoch={claude.logEpoch}');
    expect(HOOK).toMatch(/return \{[^}]*logEpoch[^}]*\}/);
  });
});

describe('the log does not rebuild itself to add one line', () => {
  const SRC = require('fs').readFileSync(
    require('path').join(__dirname, '..', 'ClaudeConsole.jsx'), 'utf8',
  );

  test('THE ROW IS MEMOIZED', () => {
    expect(SRC).toMatch(/const LogLine = React\.memo\(/);
    // …and it is what the window actually renders.
    expect(SRC).toMatch(/shownLines\.map\(\(line\) => \(\s*<LogLine/);
  });

  test('THE STYLES ARE STABLE, or the memo above never hits', () => {
    // `createStyles` calls StyleSheet.create and returns a NEW object. Called
    // per render it is both wasted work and a props comparison that can
    // never succeed — the row would re-render on every line regardless.
    expect(SRC).toMatch(/useMemo\(\(\) => createStyles\(theme\), \[theme\]\)/);
    expect(SRC).not.toMatch(/const styles = createStyles\(theme\);/);
  });

  test('the url match happens per LINE, not per render', () => {
    // It lives inside the memoized row now, so the regex runs once for the
    // life of a line instead of once per line per render.
    const row = SRC.slice(SRC.indexOf('const LogLine = React.memo('));
    expect(row).toMatch(/line\.text\.match\(/);
  });
});
