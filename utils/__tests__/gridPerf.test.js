import {
  FRAME_MS, LATE_MS, QUIET_MS, MIN_SCROLL_MS, lateBy, createScrollMeter, timesItsThumb,
} from '../gridPerf';

/**
 * Mark, 2026-12-26: "fix why scroll of all photos is not always 60 fps smooth
 * on drag scroll". The grid measures itself; these are over the measuring.
 */
describe('lateBy', () => {
  test('a frame on time lost nothing; a late one lost what it overran by', () => {
    expect(lateBy(FRAME_MS)).toBe(0);
    expect(lateBy(LATE_MS)).toBe(0);
    expect(lateBy(50)).toBeCloseTo(50 - FRAME_MS);
  });
});

describe('the scroll meter', () => {
  const rig = () => {
    let t = 1000;
    let queued = null;
    let ui = 0;
    const sent = [];
    const uiActive = [];
    const meter = createScrollMeter({
      // The probe's extra samples (grid:probe:*) are an investigation's, not the meter's.
      record: (k, ms) => { if (!k.startsWith('grid:probe:')) sent.push([k, Math.round(ms)]); },
      readUiHitch: () => ui,
      resetUiHitch: () => { ui = 0; },
      setUiActive: (v) => uiActive.push(v),
      requestFrame: (cb) => { queued = cb; return 1; },
      cancelFrame: () => { queued = null; },
      now: () => t,
    });
    return {
      meter, sent, uiActive,
      setUi: (v) => { ui = v; },
      // One JS frame, `dt` ms after the last.
      frame: (dt) => { t += dt; const cb = queued; queued = null; if (cb) cb(); },
      advance: (dt) => { t += dt; },
      get queued() { return queued; },
    };
  };

  test('a smooth scroll reports its length and no lost time', () => {
    const r = rig();
    r.meter.touch();
    for (let i = 0; i < 30; i++) { r.frame(16); r.meter.touch(); }
    r.meter.stop();
    expect(r.sent).toEqual([['grid:scroll', 480], ['grid:ui_hitch', 0], ['grid:js_hitch', 0]]);
    expect(r.uiActive).toEqual([true, false]);
  });

  test('late JS frames are counted for what they overran by, and the UI half is read at the end', () => {
    const r = rig();
    r.meter.touch();
    r.frame(16); r.meter.touch();
    r.frame(116); r.meter.touch();   // one frame 100ms late
    for (let i = 0; i < 20; i++) { r.frame(16); r.meter.touch(); }
    r.setUi(42);
    r.meter.stop();
    expect(r.sent[1]).toEqual(['grid:ui_hitch', 42]);
    expect(r.sent[2]).toEqual(['grid:js_hitch', Math.round(116 - FRAME_MS)]);
    // …and for a stretch that lost something, the single worst frame and how
    // far in it came: one freeze and many slightly late frames lose the same
    // time and are different problems. (No UI worst here: this rig has none.)
    expect(r.sent.slice(3)).toEqual([['grid:js_worst', 116], ['grid:js_worst_at', 16]]);
  });

  test('the worst UI frame is asked for only when the UI thread lost something', () => {
    let ui = 0;
    const sent = [];
    let t = 0;
    let queued = null;
    const readUiWorst = jest.fn(() => ({ worst: 350, at: 1200 }));
    const meter = createScrollMeter({
      // The probe's extra samples (grid:probe:*) are an investigation's, not the meter's.
      record: (k, ms) => { if (!k.startsWith('grid:probe:')) sent.push([k, Math.round(ms)]); },
      readUiHitch: () => ui,
      readUiWorst,
      resetUiHitch: () => { ui = 0; },
      setUiActive: () => {},
      requestFrame: (cb) => { queued = cb; return 1; },
      cancelFrame: () => { queued = null; },
      now: () => t,
    });
    const run = () => { meter.touch(); for (let i = 0; i < 30; i++) { t += 16; const cb = queued; queued = null; cb(); meter.touch(); } };
    run();
    meter.stop();
    expect(readUiWorst).not.toHaveBeenCalled();
    t += 1000;
    run();
    ui = 333;
    meter.stop();
    expect(sent.slice(-2)).toEqual([['grid:ui_worst', 350], ['grid:ui_worst_at', 1200]]);
  });

  test('it ends itself when the events go quiet: a scrubber jump never settles', () => {
    const r = rig();
    r.meter.touch();
    for (let i = 0; i < 20; i++) { r.frame(16); r.meter.touch(); }
    // No more scroll events, and no settle either.
    r.frame(QUIET_MS + 1);
    expect(r.meter.running).toBe(false);
    expect(r.sent[0]).toEqual(['grid:scroll', 320]);
    expect(r.queued).toBe(null);
    // …and a later stop does not report it a second time.
    r.meter.stop();
    expect(r.sent).toHaveLength(3);
    // The long wait that ended it is NOT time lost from the scroll: the grid
    // had stopped. Only a late frame the scroll carries on after counts.
    expect(r.sent[2]).toEqual(['grid:js_hitch', 0]);
  });

  test('what JS does after the grid stops is not the scroll\'s loss; a stall mid-scroll is', () => {
    const r = rig();
    r.meter.touch();
    for (let i = 0; i < 20; i++) { r.frame(16); r.meter.touch(); }
    r.frame(250);            // the gallery catching up, say: no scroll event follows
    // Frames on time for long enough after it that it cannot be the scroll's.
    for (let i = 0; i < 5; i++) r.frame(16);
    r.meter.touch();         // …and then the grid is moved again
    r.frame(16); r.meter.touch();
    r.frame(150); r.meter.touch();   // a stall with the scroll going on after it
    for (let i = 0; i < 5; i++) { r.frame(16); r.meter.touch(); }
    r.meter.stop();
    expect(r.sent[2]).toEqual(['grid:js_hitch', Math.round(150 - FRAME_MS)]);
  });

  test('a touch that barely moved is not a scroll', () => {
    const r = rig();
    r.meter.touch();
    r.frame(16); r.meter.touch();
    r.meter.stop();
    expect(MIN_SCROLL_MS).toBeGreaterThan(32);
    expect(r.sent).toEqual([]);
    expect(r.uiActive).toEqual([true, false]);
  });

  test('unmounting stops the loop and says nothing', () => {
    const r = rig();
    r.meter.touch();
    for (let i = 0; i < 30; i++) { r.frame(16); r.meter.touch(); }
    r.meter.drop();
    expect(r.sent).toEqual([]);
    expect(r.queued).toBe(null);
  });

  test('each stretch starts from nothing', () => {
    const r = rig();
    r.meter.touch();
    r.frame(16); r.meter.touch();
    r.frame(200); r.meter.touch();
    for (let i = 0; i < 20; i++) { r.frame(16); r.meter.touch(); }
    r.meter.stop();
    r.advance(1000);
    r.meter.touch();
    for (let i = 0; i < 20; i++) { r.frame(16); r.meter.touch(); }
    r.meter.stop();
    const lost = r.sent.filter(([k]) => k === 'grid:js_hitch').map(([, ms]) => ms);
    expect(lost[0]).toBeGreaterThan(100);
    expect(lost[1]).toBe(0);
  });
});

test('one cell in six times its thumbnail', () => {
  expect([0, 1, 5, 6, 12].map(timesItsThumb)).toEqual([true, false, false, true, true]);
  expect(timesItsThumb(undefined)).toBe(false);
});

/**
 * The gallery does not render while the grid is moving: a landed page's photos
 * go straight to the cells, and the gallery's own data waits until it is still.
 */
describe('isMoving', () => {
  const { isMoving, STILL_AFTER_MS } = require('../gridPerf');
  test('a scroll event a moment ago is moving, at any speed', () => {
    expect(isMoving({ lastEventAt: 1000, now: 1010 })).toBe(true);
    // Longer than the gap between two flings in a row.
    expect(STILL_AFTER_MS).toBeGreaterThanOrEqual(200);
    expect(isMoving({ lastEventAt: 1000, now: 1000 + STILL_AFTER_MS - 1 })).toBe(true);
  });
  test('quiet for a moment is still: a scrubber jump, or a finger resting on the glass', () => {
    expect(isMoving({ lastEventAt: 1000, now: 1000 + STILL_AFTER_MS })).toBe(false);
    expect(isMoving({ lastEventAt: 1000, now: 5000 })).toBe(false);
  });
  test('a grid that has never moved, or has settled, is still', () => {
    expect(isMoving({ lastEventAt: 0, now: 50 })).toBe(false);
  });
});
