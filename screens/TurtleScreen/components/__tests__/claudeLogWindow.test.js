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

import {
  COMPACT_MAX_HEIGHT, IDLE_COLLAPSE_MS, JUMP_PILL_AFTER, LOG_CHUNK, LOG_STEP, TAIL_SLACK,
  distanceFromTail, isAtTail, logWindow, newSince,
} from '../ClaudeConsole';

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
    const effect = CONSOLE.slice(CONSOLE.indexOf('// Leaving the chat ends the reading position'));
    expect(effect.slice(0, 400)).toMatch(/\}, \[logEpoch\]\);/);
    // …and leaving also ends the READING POSITION, so coming back follows
    // the live tail again instead of restoring a pill and a stale count.
    expect(effect.slice(0, 400)).toMatch(/seenIdRef\.current = null;/);
    expect(effect.slice(0, 400)).toMatch(/setAtTail\(true\);/);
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

/**
 * ── AND THE WINDOW COMES BACK DOWN ───────────────────────────────────────
 *
 * Mark, 2026-12-02: "fix the Claude log chunks for optimized performance".
 *
 * The window only ever GREW. Leaving the chat reset it (2026-11-30), but
 * stay on the page and an afternoon of reading back leaves six or seven
 * hundred rows mounted for the rest of the visit — every keyboard open
 * after that paying for them. That is the 2026-11-28 stall again, through
 * the one door still open.
 *
 * It collapses now once the log is at its tail AND the output has stopped.
 * Both conditions are the feature: scrolled up IS reading history, and
 * unmounting five hundred rows mid-stream is a dropped frame exactly where
 * one would be seen.
 */
describe('isAtTail', () => {
  const at = (y, view, content) => ({
    contentOffset: { y }, layoutMeasurement: { height: view }, contentSize: { height: content },
  });

  test('the newest line in view is the tail', () => {
    expect(isAtTail(at(900, 300, 1200))).toBe(true);
  });

  test('scrolled up to read is NOT the tail — the rows must stay', () => {
    expect(isAtTail(at(200, 300, 1200))).toBe(false);
    expect(isAtTail(at(0, 300, 1200))).toBe(false);
  });

  /** A log shorter than its box has no scrolling to do; it is always at
   *  its end, and must not be read as "scrolled up". */
  test('a log that does not fill its box is at its tail', () => {
    expect(isAtTail(at(0, 300, 120))).toBe(true);
    expect(isAtTail(at(0, 300, 300))).toBe(true);
  });

  test('a few points short of the end still counts', () => {
    // iOS leaves sub-pixel offsets at the end of a fling; an exact compare
    // would mean the window never collapsed on a real phone.
    expect(isAtTail(at(889, 300, 1200))).toBe(true);
    expect(isAtTail(at(860, 300, 1200))).toBe(false);
  });

  test('a half-measured scroll view is not a crash', () => {
    expect(isAtTail({})).toBe(true);
    expect(isAtTail({ contentOffset: { y: 10 } })).toBe(true);
  });
});

describe('the collapse is wired to both conditions', () => {
  const SRC = require('fs').readFileSync(
    require('path').join(__dirname, '..', 'ClaudeConsole.jsx'), 'utf8',
  );

  test('it waits for the output to stop', () => {
    expect(IDLE_COLLAPSE_MS).toBeGreaterThan(1000);
    // Short enough to have happened by the time you reach for the composer.
    expect(IDLE_COLLAPSE_MS).toBeLessThan(6000);
    expect(SRC).toMatch(/setTimeout\([\s\S]{0,200}IDLE_COLLAPSE_MS\)/);
  });

  test('it refuses to collapse while you are scrolled up reading', () => {
    const effect = SRC.slice(SRC.indexOf('if (shown <= LOG_CHUNK) return undefined;'));
    expect(effect.slice(0, 400)).toMatch(/if \(!atBottomRef\.current\) return;/);
  });

  test('it collapses to exactly one chunk, which is where it started', () => {
    const effect = SRC.slice(SRC.indexOf('if (shown <= LOG_CHUNK) return undefined;'));
    expect(effect.slice(0, 400)).toMatch(/setShown\(LOG_CHUNK\)/);
  });

  /** The timer is re-armed by a new line AND by arriving at the tail —
   *  without the second, scrolling back down after the stream went quiet
   *  would never collapse. */
  test('the idle timer is re-armed by output and by reaching the tail', () => {
    const effect = SRC.slice(SRC.indexOf('if (shown <= LOG_CHUNK) return undefined;'));
    expect(effect.slice(0, 500)).toMatch(/\[shown, transcript\.length, atTail\]/);
  });
});

/**
 * ── AND WHEN THE PHONE RUNS OUT, IT ASKS THE POND ────────────────────────
 *
 * Mark, 2026-12-02: "let it feed the server claude log one small log at a
 * time so it is super lightweight on the mobile app".
 *
 * The window above decides how much of what the phone HOLDS is mounted. This
 * is the layer under it: the phone no longer holds the session at all, it
 * holds a page of it and a cursor. Widening comes first because those lines
 * are already here; a fetch only happens once there is nothing left to widen
 * into.
 */
describe('the two layers of "earlier"', () => {
  const SRC = require('fs').readFileSync(
    require('path').join(__dirname, '..', 'ClaudeConsole.jsx'), 'utf8',
  );

  test('local lines are shown before anything is fetched', () => {
    const fn = SRC.slice(SRC.indexOf('const showEarlier = useCallback('));
    expect(fn.slice(0, 300)).toMatch(/if \(older > 0\) \{ setShown\(\(n\) => n \+ LOG_STEP\); return; \}/);
    expect(fn.slice(0, 300)).toMatch(/onLoadEarlier\?\.\(\)/);
  });

  /** Either source counts: holding none locally while the pond holds more is
   *  still "there is earlier output", and the control has to say so. */
  test('the control appears for local OR remote history', () => {
    expect(SRC).toMatch(/const canShowEarlier = older > 0 \|\| logHasMore;/);
    expect(SRC).toMatch(/\{canShowEarlier && \(/);
    expect(SRC).toMatch(/if \(!canShowEarlier \|\| growing\.current\) return;/);
  });

  /**
   * ── TINY SNIPPETS, AND THE TWO SIZES THAT MAKES ─────────────────────
   *
   * Mark, 2026-12-02: "let the realtime claude log load in tiny lazy
   * loading snippets so that it is even lighter on loading."
   *
   * One number became two, and both are shared with the hook rather than
   * written out twice (screens/TurtleScreen/claudeLogSizes).
   */
  test('the first paint is a screenful, and a widening is a snippet', () => {
    const hook = require('fs').readFileSync(
      require('path').join(__dirname, '..', '..', 'hooks', 'useClaudeSession.js'), 'utf8',
    );
    // The catch-up can never be SMALLER than what the console mounts, or the
    // panel begs for more before its first frame is cold.
    expect(hook).toMatch(/const LOG_FIRST = LOG_CHUNK;/);
    expect(hook).toMatch(/const LOG_PAGE = LOG_STEP;/);
    // …and a widening is smaller than the first paint, which is the ask.
    expect(LOG_STEP).toBeLessThan(LOG_CHUNK);
    // A chunk still has to cover the tallest the panel can be, or it opens
    // looking truncated with blank space under the last line. ~17pt a line.
    expect(LOG_CHUNK * 17).toBeGreaterThan(COMPACT_MAX_HEIGHT);
    // Neither is the old 80: that was ~1400pt of transcript, three times
    // anything a phone can show.
    expect(LOG_CHUNK).toBeLessThan(80);
  });
});

describe('the catch-up asks for a page, not the firehose', () => {
  const HOOK = require('fs').readFileSync(
    require('path').join(__dirname, '..', '..', 'hooks', 'useClaudeSession.js'), 'utf8',
  );

  test('attach and resume both ask for one', () => {
    const asks = HOOK.match(/paged: true, limit: LOG_FIRST, lines: true/g) || [];
    expect(asks.length).toBeGreaterThanOrEqual(3); // two attaches + resume
  });

  /**
   * ── AND FOR THE LEAN LIVE CHANNEL ───────────────────────────────────
   *
   * Mark, 2026-12-02: "get pushed for realtime log updates only when there
   * is realtime load updates". `claude:event` is every stream-json event
   * the CLI emits and most of them render to nothing — the phone was woken
   * for each, parsed it in full, and threw it away.
   *
   * `lines: true` asks the pond for the rows it has already rendered,
   * when there are any. The pond sends one channel or the other per
   * socket, so the `claude:event` handler stays wired for a pond that
   * predates this and no line can ever arrive twice.
   */
  test('the live feed is the rendered rows, not the firehose', () => {
    expect(HOOK).toMatch(/lines: true/);
    expect(HOOK).toMatch(/socket\.on\('claude:lines'/);
    // Still listening to the old one — that is the whole fallback.
    expect(HOOK).toMatch(/socket\.on\('claude:event', handleEvent\)/);
  });

  /** Live rows are server rows: same `srv_` ids as a fetched page, so the
   *  tail and the history share one id space and a page boundary arriving
   *  mid-stream cannot show a line twice. */
  test('a live row and a fetched row are the same line', () => {
    const fn = HOOK.slice(HOOK.indexOf('const adoptLive = useCallback('));
    expect(fn.slice(0, 400)).toMatch(/id: `srv_\$\{l\.i\}`/);
  });

  /**
   * ── READING BACK STOPS AT THE CAP, RATHER THAN PRETENDING ───────────
   *
   * The transcript is capped at MAX_LINES and the cap keeps the NEWEST
   * lines, so a page prepended to a full transcript is trimmed straight
   * back off. The tap did nothing — and the cursor still walked back over
   * a page nobody saw, so the control became a button that quietly eats
   * history. Smaller pages do not create that, but they make it four
   * times as many taps away instead of twelve, so it stops being
   * theoretical.
   */
  test('a full transcript takes the earlier control away instead of eating history', () => {
    const fn = HOOK.slice(HOOK.indexOf('const loadEarlierLog = useCallback('));
    expect(fn.slice(0, 500)).toMatch(/if \(atHistoryCap\(\)\) \{ setLogHasMore\(false\); return; \}/);
    // …and the cap is read off the transcript, not guessed at.
    // (Off the store the lines live in now — see hooks/transcriptStore.)
    expect(HOOK).toMatch(/transcriptStore\.get\(\)\.length >= MAX_LINES/);
    // The control is also not advertised on a page that lands at the cap.
    expect(HOOK).toMatch(/setLogHasMore\(!!page\?\.hasMore && !atHistoryCap\(\)\);/);
  });

  /** A pond that predates paging answers with `events`, and a phone that
   *  ignored them would show an empty log against it. */
  test('an older pond still replays, from events', () => {
    expect(HOOK).toMatch(/const paged = b\.log && Array\.isArray\(b\.log\.lines\);/);
    expect(HOOK).toMatch(/replayLines\(b\.events\)/);
  });

  /**
   * …and whichever shape answered, the HEADER goes up first.
   *
   * Mark, 2026-12-02: "the live claude log does not display right" — a
   * running session that had not yet run a turn has zero lines on the pond,
   * and the attach clears the transcript before adopting that empty page.
   * Everything saying what you were looking at (the boot banner, the one-off
   * `session started` line) went with it. `attachLines` rebuilds it from the
   * bundle, which is the only thing that still knows.
   */
  test('a re-attach says what it attached to, before the history', () => {
    expect(HOOK).toMatch(/push\(attachLines\(b, paged \? b\.log\.lines\.length : events\.length\)\);/);
    // The old hardcoded line, which said nothing but that something happened.
    expect(HOOK).not.toMatch(/re-attached to the running session/);
  });

  /** Server lines are keyed by their absolute index; live ones by a local
   *  counter. Two prefixes, so a fetched page can never collide with a line
   *  this device mapped itself. */
  test('server and local line ids cannot collide', () => {
    expect(HOOK).toMatch(/id: `srv_\$\{l\.i\}`/);
    expect(HOOK).toMatch(/id: `cl_\$\{idRef\.current\+\+\}`/);
  });

  test('history is PREPENDED — the newest line stays last', () => {
    expect(HOOK).toMatch(/replace \? prev\.concat\(rows\) : rows\.concat\(prev\)/);
  });

  /** Two taps on "earlier" before the first answers would fetch the same
   *  page twice and prepend it twice. */
  test('only one page is in flight at a time', () => {
    expect(HOOK).toMatch(/if \(!remote\.current\.hasMore \|\| loadingLog\.current\) return;/);
    expect(HOOK).toMatch(/loadingLog\.current = true;/);
  });
});

/**
 * ── THE LOG FOLLOWS, OR IT HOLDS STILL ──────────────────────────────────
 *
 * Mark, 2026-12-02: "on loading more of the chat on scroll up dont make the
 * chat scroll down to latest everytime, even if there are new realtime logs
 * just have a button overlay appear saying scroll down to latest (show
 * updates) but just remain on current scroll location and load more above
 * (only scroll to latest on initial session open)".
 *
 * The scroll effect used to fire on every change of the transcript's LENGTH,
 * which made reading back a fight: each line Claude wrote yanked you to the
 * bottom, and so did the page of history you had just asked for, because a
 * prepend changes the length too.
 */
describe('how far the view is from the newest line', () => {
  const at = (y, view, content) => ({
    contentOffset: { y }, layoutMeasurement: { height: view }, contentSize: { height: content },
  });

  test('zero at the end, and the distance above it', () => {
    expect(distanceFromTail(at(900, 100, 1000))).toBe(0);
    expect(distanceFromTail(at(600, 100, 1000))).toBe(300);
  });

  /** A log shorter than its box cannot scroll, so it is always at its tail —
   *  without this a half-empty panel would sit there offering to take you
   *  to a bottom you can already see. */
  test('a log too short to scroll is always at its tail', () => {
    expect(distanceFromTail(at(0, 500, 120))).toBe(0);
    expect(isAtTail(at(0, 500, 120))).toBe(true);
  });

  test('a bounced offset past the end is not a negative distance', () => {
    expect(distanceFromTail(at(1200, 100, 1000))).toBe(0);
  });

  test('junk is zero, not NaN — a missing field must not strand the follow', () => {
    expect(distanceFromTail({})).toBe(0);
    expect(isAtTail({})).toBe(true);
  });

  /**
   * Two thresholds on purpose. The slack decides whether the log FOLLOWS and
   * is generous, so a pixel of drift at the end of a fling cannot strand you
   * off the live tail; the pill's is far bigger, because a control that
   * blinks in and out over the text on every flick is worse than none.
   */
  test('the pill waits much longer than the follow does', () => {
    expect(JUMP_PILL_AFTER).toBeGreaterThan(TAIL_SLACK * 3);
    expect(isAtTail(at(1000 - 100 - TAIL_SLACK, 100, 1000))).toBe(true);
    expect(isAtTail(at(1000 - 100 - TAIL_SLACK - 1, 100, 1000))).toBe(false);
  });
});

describe('what arrived while you were reading', () => {
  const log = (...ids) => ids.map((id) => ({ id, text: id }));

  test('nothing, when the mark is the newest line', () => {
    expect(newSince(log('a', 'b', 'c'), 'c')).toBe(0);
  });

  test('the count below the mark', () => {
    expect(newSince(log('a', 'b', 'c', 'd'), 'b')).toBe(2);
  });

  /**
   * THE REASON IT COUNTS FROM THE END. Loading history puts lines ABOVE the
   * mark — which must not read as "12 new lines arrived", because the user
   * asked for those and is looking straight at them.
   */
  test('history loaded ABOVE the mark is not news', () => {
    expect(newSince(log('x', 'y', 'a', 'b', 'c'), 'c')).toBe(0);
    expect(newSince(log('x', 'y', 'a', 'b', 'c', 'd'), 'c')).toBe(1);
  });

  /**
   * null is "I cannot tell you", and the caller reads it as a FRESH LOAD and
   * follows the tail. Three ways to get there, and all three are a session
   * arriving rather than output accumulating: no mark yet (initial open), a
   * transcript replaced wholesale (a re-attach), and a mark trimmed off the
   * end of the cap by a burst longer than the whole window.
   */
  test('no mark, or a lost one, says so rather than guessing', () => {
    expect(newSince(log('a', 'b'), null)).toBeNull();
    expect(newSince(log('a', 'b'), undefined)).toBeNull();
    expect(newSince([], 'a')).toBeNull();
    expect(newSince(log('c', 'd'), 'a')).toBeNull();
  });
});

describe('the follow rule is wired to the view, not to the length', () => {
  const fs = require('fs');
  const path = require('path');
  const SRC = fs.readFileSync(path.join(__dirname, '..', 'ClaudeConsole.jsx'), 'utf8');

  /** The bug in one line: the old effect keyed off `transcript.length` with
   *  no idea where the view was. */
  test('a line arriving only scrolls when the view is already at the tail', () => {
    const effect = SRC.slice(SRC.indexOf('const since = newSince(transcript, seenIdRef.current);'));
    expect(effect.slice(0, 600)).toMatch(/if \(since !== null && !atBottomRef\.current\) \{/);
    expect(effect.slice(0, 600)).toMatch(/setPending\(since\);/);
  });

  /** "only scroll to latest on initial session open" — which is exactly the
   *  case where there is no mark yet. */
  test('a fresh load still lands on the newest line', () => {
    const effect = SRC.slice(SRC.indexOf('const since = newSince(transcript, seenIdRef.current);'));
    expect(effect.slice(0, 600)).toMatch(/if \(since === null\) \{ atBottomRef\.current = true;/);
  });

  /** The other two things that used to move the view out from under you. */
  test('neither the keyboard nor its inset moves a held log', () => {
    expect(SRC).toMatch(/if \(atBottomRef\.current\) scrollRef\.current\?\.scrollToEnd\(\{ animated: true \}\);/);
    expect(SRC).toMatch(/if \(topHidden && atBottomRef\.current\)/);
  });

  test('the pill is a real control, and it is the only way back', () => {
    expect(SRC).toMatch(/testID="claude-log-jump"/);
    expect(SRC).toMatch(/onPress=\{jumpToLatest\}/);
    // It says what it is for in both states — a count when output arrived
    // while you were reading, and plain "Latest" when you just scrolled up.
    expect(SRC).toMatch(/new line\$\{pending === 1 \? '' : 's'\}/);
    expect(SRC).toMatch(/'Latest'/);
    // …and never at the tail, where there is nothing to go to.
    expect(SRC).toMatch(/const showJump = !atTail && \(awayFar \|\| pending > 0\);/);
  });
});
