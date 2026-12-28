import {
  BUCKET_MS, STORM_EVENTS, STORM_BUCKETS, REPORT_EVERY_MS, createScrollStorm,
} from '../scrollStorm';

/**
 * Mark, 2026-12-27: "when music is playing and the ball is moving around
 * scrolling in pictures drops below 60fps". On the rig the ball cost nothing;
 * what did was a list that kept scrolling itself with no finger on it, which
 * re-commits the whole view tree on every step. iOS's own CPU report named the
 * loop but not the list. This is the trap that names it.
 */
function drive(note, clock, { events, everyMs, from = 100, step = 0 }) {
  for (let i = 0; i < events; i += 1) {
    clock.t += everyMs;
    note(from + (i % 2 ? step : 0));
  }
}

function setup(opts) {
  const clock = { t: 1_000_000 };
  const seen = [];
  const note = createScrollStorm('agenda', {
    record: (k, ms, meta) => seen.push({ k, ms, meta }),
    now: () => clock.t,
    ...opts,
  });
  return { clock, seen, note };
}

describe('createScrollStorm', () => {
  test('a person scrolling for a few seconds reports nothing', () => {
    const { clock, seen, note } = setup();
    // Sixty events a second for four seconds, then the list is left alone.
    drive(note, clock, { events: 240, everyMs: 1000 / 60, step: 400 });
    clock.t += 30_000;
    drive(note, clock, { events: 120, everyMs: 1000 / 60, step: 400 });
    expect(seen).toEqual([]);
  });

  test('a list that never stops scrolling is reported once, by name, with how far it moves', () => {
    const { clock, seen, note } = setup();
    const seconds = (BUCKET_MS * (STORM_BUCKETS + 2)) / 1000;
    drive(note, clock, { events: seconds * 60, everyMs: 1000 / 60, from: 812, step: 3 });
    expect(seen).toHaveLength(1);
    expect(seen[0].k).toBe('scroll_storm:agenda');
    // The sample's number is how many scroll events one bucket held.
    expect(seen[0].ms).toBeGreaterThanOrEqual(STORM_EVENTS);
    // …and the words say how far the offset swung: a loop twitches, a finger travels.
    // …and how long it has been going, which is what a loop has and a finger has not.
    expect(seen[0].meta).toBe(`span 3 run ${(STORM_BUCKETS * BUCKET_MS) / 1000}s`);
  });

  test('a storm that goes on is reported again only after the quiet period', () => {
    const { clock, seen, note } = setup();
    const perMinute = 60 * 60;
    drive(note, clock, { events: perMinute * 3, everyMs: 1000 / 60, step: 2 });
    // Three minutes of it: the first report, then one per REPORT_EVERY_MS.
    expect(seen.length).toBeGreaterThanOrEqual(2);
    expect(seen.length).toBeLessThanOrEqual(1 + Math.ceil((3 * 60_000) / REPORT_EVERY_MS));
    // Each later report says the run is longer: that is how a loop reads.
    const runOf = (s) => Number(/run (\d+)s/.exec(s.meta)[1]);
    expect(runOf(seen[1])).toBeGreaterThan(runOf(seen[0]));
  });

  test('busy buckets with a rest between them do not add up to a storm', () => {
    const { clock, seen, note } = setup();
    for (let i = 0; i < STORM_BUCKETS * 3; i += 1) {
      drive(note, clock, { events: STORM_EVENTS + 20, everyMs: BUCKET_MS / (STORM_EVENTS + 40), step: 300 });
      clock.t += BUCKET_MS * 2; // the list is still for two buckets
    }
    expect(seen).toEqual([]);
  });

  test('a list that sends fewer events can be given a lower bar', () => {
    const { clock, seen, note } = setup({ events: 25 });
    // One event every 150 ms: about 33 a bucket, under the usual bar.
    drive(note, clock, { events: 300, everyMs: 150, step: 1 });
    expect(seen).toHaveLength(1);
    expect(seen[0].ms).toBeGreaterThanOrEqual(25);
  });

  test('an offset that is not a number is counted and does not break the span', () => {
    const { clock, seen, note } = setup();
    for (let i = 0; i < 60 * 40; i += 1) { clock.t += 1000 / 60; note(undefined); }
    expect(seen).toHaveLength(1);
    expect(seen[0].meta).toMatch(/^span 0 run \d+s$/);
  });
});
