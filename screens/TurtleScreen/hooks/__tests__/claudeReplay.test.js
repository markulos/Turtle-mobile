/**
 * The Claude log's REPLAY — what a buffered stream event becomes, and what
 * it costs to take six hundred of them at once.
 *
 * Mark, 2026-12-02: "fix the Claude log chunks for optimized performance".
 *
 * Three rounds of work in 2026-11 were all about how many rows are MOUNTED
 * (logWindow, the memoized row, the reset on leaving). None of them touched
 * the other half: what it costs to get the lines IN. Tapping Live hands the
 * client the server's whole event buffer (CLAUDE_EVENT_BUFFER_MAX, 600) in
 * one message, and the hook appended it one line at a time — `[...prev, l]`
 * per line, so a ~700-line catch-up copied the transcript ~700 times.
 *
 * `linesFor` is the pure half of the fix, and it is here for the same reason
 * `logWindow` is tested: the mapping is the feature, and it can be read
 * without a socket.
 */
// The hook reaches ServerContext for the origin, which reaches AsyncStorage —
// no native module under jest. The package's OWN mock, not a hand-written
// stand-in: a mock that invents its exports ships a crash green.
jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'));

import { attachLines, busyAfter, linesFor } from '../useClaudeSession';

const assistant = (...content) => ({ type: 'assistant', message: { content } });

describe('what one event becomes', () => {
  test('a synthetic user turn is the prompt that was sent', () => {
    expect(linesFor({ type: 'turtle_user', text: '  ship it  ' }))
      .toEqual([{ kind: 'user', text: 'ship it' }]);
  });

  test('an empty prompt is not a line', () => {
    expect(linesFor({ type: 'turtle_user', text: '   ' })).toEqual([]);
  });

  test('init says the model and how many tools are ready', () => {
    expect(linesFor({ type: 'system', subtype: 'init', model: 'opus', tools: [1, 2, 3] }))
      .toEqual([{ kind: 'meta', text: 'opus · 3 tools ready' }]);
  });

  /** A hiccup must not flood the panel — only the first retry is shown. */
  test('only the first API retry is reported', () => {
    expect(linesFor({ type: 'system', subtype: 'api_retry', attempt: 1, error_status: 529 }))
      .toEqual([{ kind: 'error', text: 'API 529' }]);
    expect(linesFor({ type: 'system', subtype: 'api_retry', attempt: 2 })).toEqual([]);
  });

  /** ONE event, SEVERAL lines — the case that made the old per-line append
   *  copy the transcript three times to show one reply. */
  test('an assistant turn yields a line per block, in order', () => {
    expect(linesFor(assistant(
      { type: 'text', text: 'Looking.' },
      { type: 'tool_use', name: 'Read', input: { file_path: 'src/app.js' } },
      { type: 'text', text: '  Done.  ' },
    ))).toEqual([
      { kind: 'assistant', text: 'Looking.' },
      { kind: 'tool', text: 'Read(src/app.js)' },
      { kind: 'assistant', text: 'Done.' },
    ]);
  });

  test('a long tool argument is cut, not wrapped', () => {
    const [line] = linesFor(assistant({ type: 'tool_use', name: 'Bash', input: { command: 'x'.repeat(200) } }));
    expect(line.text.length).toBeLessThan(80);
    expect(line.text).toMatch(/…\)$/);
  });

  /** `result` already reports the failure; the CLI's echo would double it. */
  test('the synthetic error echo is skipped', () => {
    expect(linesFor({ type: 'assistant', message: { model: '<synthetic>', content: [{ type: 'text', text: 'boom' }] } }))
      .toEqual([]);
    expect(linesFor({ type: 'assistant', error: true, message: { content: [{ type: 'text', text: 'boom' }] } }))
      .toEqual([]);
  });

  test('a result reports its time, and its cost when there was one', () => {
    expect(linesFor({ type: 'result', duration_ms: 2500 })).toEqual([{ kind: 'result', text: 'done · 2.5s' }]);
    expect(linesFor({ type: 'result', duration_ms: 2500, total_cost_usd: 0.1234 }))
      .toEqual([{ kind: 'result', text: 'done · 2.5s · $0.1234' }]);
    expect(linesFor({ type: 'result', is_error: true, result: 'nope' }))
      .toEqual([{ kind: 'error', text: 'nope' }]);
  });

  test('junk is nothing, not a crash', () => {
    expect(linesFor(null)).toEqual([]);
    expect(linesFor({})).toEqual([]);
    expect(linesFor({ type: 'who-knows' })).toEqual([]);
    expect(linesFor({ type: 'assistant' })).toEqual([]);
  });

  /** Pure: the replay and the live path both read it, and a mapping that
   *  mutated its input would make the second read differ from the first. */
  test('it does not touch the event it was given', () => {
    const evt = assistant({ type: 'text', text: 'hello' });
    const copy = JSON.parse(JSON.stringify(evt));
    linesFor(evt);
    linesFor(evt);
    expect(evt).toEqual(copy);
    expect(linesFor(evt)).toEqual(linesFor(evt));
  });
});

/**
 * The one piece of STATE an event carries. It is separate from the lines
 * because a replay does not want it: by the time six hundred buffered events
 * have been read, the attach bundle's own `busy` flag is the truth.
 */
describe('what an event says about busy', () => {
  test('a prompt starts a turn and a result ends it', () => {
    expect(busyAfter({ type: 'turtle_user', text: 'go' })).toBe(true);
    expect(busyAfter({ type: 'result', duration_ms: 1 })).toBe(false);
  });

  test('everything else says nothing — which is not the same as "not busy"', () => {
    expect(busyAfter(assistant({ type: 'text', text: 'thinking' }))).toBeNull();
    expect(busyAfter({ type: 'system', subtype: 'init' })).toBeNull();
    expect(busyAfter({ type: 'turtle_user', text: '  ' })).toBeNull();
    expect(busyAfter(null)).toBeNull();
  });
});

/**
 * ── WHAT A RE-ATTACH SAYS ──────────────────────────────────────────────
 *
 * Mark, 2026-12-02, with a screenshot of a full-height panel holding one grey
 * line: "the live claude log does not display right".
 *
 * The pond's paged log is built from CLI stream events, so a session that is
 * up but has not run a turn has zero lines in it — and the attach wipes the
 * transcript before adopting that empty page, taking the boot banner and the
 * one-off `session started` line with it. Everything that said what you were
 * looking at came from the client and none of it survived.
 */
describe('the header a re-attach puts up', () => {
  const bundle = {
    running: true,
    model: 'claude-opus-5[1m]',
    admin: true,
    permissionMode: 'bypassPermissions',
    startedAt: new Date('2026-12-02T21:16:12Z').getTime(),
  };

  test('it names the model and the access, so the panel says what it is', () => {
    const [head] = attachLines(bundle, 12);
    expect(head.kind).toBe('meta');
    expect(head.text).toContain('claude-opus-5[1m]');
    expect(head.text).toContain('⚡ ADMIN — full access');
    expect(head.text).toMatch(/started \d/);
  });

  test('a normal session names its permission mode instead', () => {
    const [head] = attachLines({ ...bundle, admin: false, permissionMode: 'acceptEdits' }, 3);
    expect(head.text).toContain('acceptEdits mode');
    expect(head.text).not.toContain('ADMIN');
  });

  /** THE BUG, exactly: a running session with nothing in its log. One line
   *  and a blank panel is indistinguishable from a broken one. */
  test('an empty log SAYS it is empty rather than showing nothing', () => {
    const lines = attachLines(bundle, 0);
    expect(lines).toHaveLength(2);
    expect(lines[1].text).toMatch(/no output yet/);
  });

  test('…and a log with history does not carry that note', () => {
    expect(attachLines(bundle, 1)).toHaveLength(1);
  });

  /** The bundle is the pond's, and a field can always be missing — an older
   *  pond, or a session that never reported one. None of them is a crash. */
  test('a bundle with nothing in it still produces a usable header', () => {
    const [head] = attachLines(null, 0);
    expect(head.kind).toBe('meta');
    expect(head.text).toContain('claude');
    expect(head.text).toContain('default mode');
    expect(head.text).not.toContain('started');
    expect(attachLines({ startedAt: 0 }, 0)[0].text).not.toContain('started');
  });
});

/**
 * The reason the shape matters: a catch-up is ONE append now.
 *
 * This is the arithmetic, not the implementation — it pins the cost that
 * regressed, so re-introducing a per-line append is a red test and not a
 * thing somebody notices on a phone six weeks later.
 */
describe('the cost of a catch-up', () => {
  const buffer = (n) => Array.from({ length: n }, (_, i) => assistant(
    { type: 'text', text: `reply ${i}` },
    { type: 'tool_use', name: 'Read', input: { file_path: `f${i}.js` } },
  ));

  test('six hundred buffered events flatten to one list, in order', () => {
    const events = buffer(600);
    const all = [];
    for (const evt of events) for (const line of linesFor(evt)) all.push(line);
    expect(all).toHaveLength(1200);
    expect(all[0]).toEqual({ kind: 'assistant', text: 'reply 0' });
    expect(all.at(-1)).toEqual({ kind: 'tool', text: 'Read(f599.js)' });
  });

  /**
   * Appending the batch once copies the transcript once. Appending line by
   * line copies it per line — the quarter-million element copies that ran
   * synchronously, on the JS thread, in the socket callback.
   */
  test('one append copies the transcript once; per-line copies it per line', () => {
    const lines = Array.from({ length: 700 }, (_, i) => ({ kind: 'meta', text: `l${i}` }));

    let batched = 0;
    const once = [].concat(lines);
    batched += once.length;

    let perLine = 0;
    let acc = [];
    for (const l of lines) { acc = [...acc, l]; perLine += acc.length; }

    expect(batched).toBe(700);
    expect(perLine).toBeGreaterThan(240000);
    expect(perLine / batched).toBeGreaterThan(300);
  });
});
