/**
 * The pure halves of telemetry: route-key normalization (so slow endpoints
 * AGGREGATE instead of splintering per photo id) and the bounded buffer.
 * The fetch wrapper and timers are integration surface, deliberately not
 * unit-faked here.
 */
import { normalizeRouteKey, record, createStallGate, createSuspensionFilter, _internals, setScope, setLoad, stallMeta } from '../perfTelemetry';

describe('normalizeRouteKey', () => {
  it('collapses ids, uuids, and app-style keys to :x', () => {
    expect(normalizeRouteKey('http://100.85.19.127:3100/api/media/thumbnails/079a4b38-5235-40f6-8721-52804ce7843c.jpg'))
      .toBe('api:/api/media/thumbnails/:x');
    expect(normalizeRouteKey('http://h:3000/api/tasks/1786550048854'))
      .toBe('api:/api/tasks/:x');
    expect(normalizeRouteKey('http://h:3000/api/media/file/media_1787850105485_tzxinjdsq.mp4'))
      .toBe('api:/api/media/file/:x');
  });

  it('keeps stable segments and drops the query', () => {
    expect(normalizeRouteKey('https://app.t3d.ca/api/tasks/counts?scope=all'))
      .toBe('api:/api/tasks/counts');
  });

  it('never throws on garbage', () => {
    expect(normalizeRouteKey(null)).toMatch(/^api:/);
    expect(normalizeRouteKey({})).toMatch(/^api:/);
  });
});

describe('record buffer', () => {
  it('caps at 500, oldest first out', () => {
    _internals.buffer.length = 0;
    for (let i = 0; i < 520; i++) record('js_stall', i);
    expect(_internals.buffer.length).toBe(500);
    expect(_internals.buffer[0].ms).toBe(20); // 0..19 evicted
    expect(_internals.buffer[499].ms).toBe(519);
  });

  it('rounds ms and stamps at', () => {
    _internals.buffer.length = 0;
    record('cold_start', 123.7);
    expect(_internals.buffer[0].ms).toBe(124);
    expect(typeof _internals.buffer[0].at).toBe('number');
  });
});

describe('createStallGate', () => {
  const THRESHOLD = 100;

  it('records a genuine stall while the app stays active', () => {
    const gate = createStallGate();
    expect(gate.accept(450, THRESHOLD)).toBe(true);
  });

  it('ignores a beat that was on time', () => {
    const gate = createStallGate();
    expect(gate.accept(12, THRESHOLD)).toBe(false);
    expect(gate.accept(THRESHOLD, THRESHOLD)).toBe(false); // strictly greater
  });

  it('drops the beat spanning a background/resume, however huge', () => {
    const gate = createStallGate();
    gate.noteAppStateChange();          // → background, timer suspends
    gate.noteAppStateChange();          // → active, minutes later
    // The 9.5-minute sample that dominated prod's ranked pitfalls.
    expect(gate.accept(570614, THRESHOLD)).toBe(false);
  });

  it('resumes recording on the very next beat', () => {
    const gate = createStallGate();
    gate.noteAppStateChange();
    expect(gate.accept(570614, THRESHOLD)).toBe(false);
    expect(gate.accept(450, THRESHOLD)).toBe(true);
  });

  it('spends the amnesty even on a beat that was not late', () => {
    // Otherwise a quiet return from background leaves the gate armed and
    // swallows the next REAL stall instead of the suspended interval.
    const gate = createStallGate();
    gate.noteAppStateChange();
    expect(gate.accept(3, THRESHOLD)).toBe(false);
    expect(gate.accept(450, THRESHOLD)).toBe(true);
  });

  it('covers a transient inactive with no background event', () => {
    // iOS control centre / incoming call: 'inactive' then 'active', no
    // 'background' in between, but the thread was parked all the same.
    const gate = createStallGate();
    gate.noteAppStateChange();
    gate.noteAppStateChange();
    expect(gate.accept(8000, THRESHOLD)).toBe(false);
  });

  it('trusts the first beat it sees — cold_start already guards launch', () => {
    const gate = createStallGate();
    expect(gate.accept(450, THRESHOLD)).toBe(true);
  });
});

describe('createSuspensionFilter', () => {
  it('keeps a measurement that began and ended in the same run', () => {
    const f = createSuspensionFilter();
    const stamp = f.begin();
    expect(f.accept(stamp)).toBe(true);
  });

  it('drops the request that lived across a suspension', () => {
    // The prod case: a poll starts, the OS suspends the app for 200s, the
    // socket dies, and the rejection arrives carrying 200,168ms.
    const f = createSuspensionFilter();
    const stamp = f.begin();
    f.noteAppStateChange();   // → background
    f.noteAppStateChange();   // → active, 200s later
    expect(f.accept(stamp)).toBe(false);
  });

  it('judges overlapping requests independently', () => {
    // Unlike the heartbeat, several of these are in flight at once and a
    // single flag would condemn or spare all of them together.
    const f = createSuspensionFilter();
    const before = f.begin();
    f.noteAppStateChange();
    const after = f.begin();
    expect(f.accept(before)).toBe(false); // spanned the transition
    expect(f.accept(after)).toBe(true);   // started after it
  });

  it('trusts requests again once the app has settled', () => {
    const f = createSuspensionFilter();
    f.noteAppStateChange();
    const stamp = f.begin();
    expect(f.accept(stamp)).toBe(true);
  });
});

describe('createStallGate ceiling', () => {
  const THRESHOLD = 100;

  it('discards an absurd overshoot even when no AppState change was seen', () => {
    // The thirteen samples between 41s and 532s that survived the gate in prod.
    // No transition was ever reported for them, so only a value-based rule can
    // catch them.
    const gate = createStallGate();
    expect(gate.accept(41_000, THRESHOLD)).toBe(false);
    expect(gate.accept(532_000, THRESHOLD)).toBe(false);
  });

  it('still keeps the worst stall we actually believe', () => {
    // p99 of the samples that survive scrutiny is 9.9s; the ceiling has to sit
    // clear of that or the backstop starts eating the findings it exists for.
    const gate = createStallGate();
    expect(gate.accept(9_884, THRESHOLD)).toBe(true);
    expect(gate.accept(14_819, THRESHOLD)).toBe(true);
  });

  it('an absurd beat still spends the amnesty rather than banking it', () => {
    const gate = createStallGate();
    gate.noteAppStateChange();
    expect(gate.accept(400_000, THRESHOLD)).toBe(false); // amnesty
    expect(gate.accept(450, THRESHOLD)).toBe(true);      // gate re-armed, not stuck
  });
});

/**
 * ── WHAT THE PROD DATA ASKED FOR ─────────────────────────────────────────
 *
 * Read off two months of real samples on 2026-11-28, not imagined:
 *
 *   · 7,313 `js_stall` rows, p95 811ms, worst case 24s — every single one
 *     with a null meta. The most actionable number in the table and no
 *     indication of where to go and look.
 *   · 9 of the first 157 distinct keys were a single share each, because
 *     the normaliser did not recognise a share id. One per share, for ever.
 */
describe('what the samples have to carry to be worth collecting', () => {
  test('A SHARE ID IS AN ID', () => {
    expect(normalizeRouteKey('https://p/api/shared-albums/share_1795359797931_5ygxheod/items'))
      .toBe('api:/api/shared-albums/:x/items');
    expect(normalizeRouteKey('https://p/api/folder-access/share_1793366442946_swlzqu34'))
      .toBe('api:/api/folder-access/:x');
    // Two different shares are ONE key, which is the entire point — a slow
    // endpoint split across a row per share is invisible in every summary.
    expect(normalizeRouteKey('https://p/api/shared-folders/share_1795783996092_8mdqr63u/items'))
      .toBe(normalizeRouteKey('https://p/api/shared-folders/share_1111111111111_aaaaaaaa/items'));
  });

  test('…but a real path segment is not mistaken for one', () => {
    // The rule is <word>_<long digits>_<alnum>. Ordinary names must survive
    // it, or the summary loses the endpoints it is there to name.
    expect(normalizeRouteKey('https://p/api/media/buckets')).toBe('api:/api/media/buckets');
    expect(normalizeRouteKey('https://p/api/shared-tracks')).toBe('api:/api/shared-tracks');
    expect(normalizeRouteKey('https://p/api/mobile-updates/status'))
      .toBe('api:/api/mobile-updates/status');
  });

  test('A STALL SAYS WHICH SCREEN IT HAPPENED ON', () => {
    // The scope is set from the navigator's onStateChange and rides on the
    // sample. Without it the stall count is something you can only watch.
    setScope('Photos');
    record('js_stall', 900, 'Photos');
    const last = _internals.buffer[_internals.buffer.length - 1];
    expect(last.k).toBe('js_stall');
    expect(last.meta).toBe('Photos');
  });

  test('…and an unknown screen is simply absent, not the string "null"', () => {
    setScope(null);
    record('js_stall', 900, null);
    const last = _internals.buffer[_internals.buffer.length - 1];
    expect(last.meta).toBeUndefined();
  });
});

/**
 * ── THE SECOND DIMENSION ─────────────────────────────────────────────────
 *
 * Mark, 2026-11-28: "at what point does the keyboard start to get laggy for
 * the live log".
 *
 * The screen tag answers WHERE and the duration answers HOW BAD, and
 * between them they still cannot answer AT WHAT POINT. That needs the size
 * of the thing being blamed, recorded beside the stall it is suspected of
 * causing.
 */
describe('a stall says what the screen was carrying', () => {
  afterEach(() => { setScope(null); setLoad(null); });

  test('SCREEN AND LOAD TOGETHER', () => {
    setScope('Turtle');
    setLoad('log:80');
    expect(stallMeta()).toBe('Turtle log:80');
  });

  test('either one alone is still worth recording', () => {
    setScope('Photos');
    setLoad(null);
    expect(stallMeta()).toBe('Photos');
    setScope(null);
    setLoad('log:200');
    expect(stallMeta()).toBe('log:200');
  });

  test('…and neither is NULL, not the string "null"', () => {
    // A literal 'null' in the column would group as a real value and make
    // every untagged stall look like one place.
    setScope(null);
    setLoad(null);
    expect(stallMeta()).toBeNull();
  });

  test('THE LOAD IS CLEARED WHEN THE HEAVY THING GOES', () => {
    // Otherwise every later stall anywhere in the app is blamed on a log
    // that was closed ten minutes ago — worse than no dimension at all,
    // because it reads as evidence.
    setScope('Turtle');
    setLoad('log:80');
    setLoad(null);
    expect(stallMeta()).toBe('Turtle');
  });
});
