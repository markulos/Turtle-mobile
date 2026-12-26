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
      record: (k, ms) => sent.push([k, Math.round(ms)]),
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
    r.frame(200); r.meter.touch();
    for (let i = 0; i < 20; i++) { r.frame(16); r.meter.touch(); }
    r.meter.stop();
    r.advance(1000);
    r.meter.touch();
    for (let i = 0; i < 20; i++) { r.frame(16); r.meter.touch(); }
    r.meter.stop();
    expect(r.sent[5]).toEqual(['grid:js_hitch', 0]);
  });
});

test('one cell in six times its thumbnail', () => {
  expect([0, 1, 5, 6, 12].map(timesItsThumb)).toEqual([true, false, false, true, true]);
  expect(timesItsThumb(undefined)).toBe(false);
});

/**
 * A page that lands mid-fling waits for the fling: showing it renders the
 * whole gallery, and the rows it is for are already gone.
 */
describe('isFlying', () => {
  const { isFlying, FLYING_PX_PER_MS, FLYING_FRESH_MS } = require('../gridPerf');
  test('fast AND recent', () => {
    expect(isFlying({ speed: FLYING_PX_PER_MS + 1, lastEventAt: 1000, now: 1010 })).toBe(true);
    // A finger dragging, however long it has been going, is not flying.
    expect(isFlying({ speed: 0.8, lastEventAt: 1000, now: 1010 })).toBe(false);
  });
  test('a scrubber jump is one enormous step and then silence: that is not flying either', () => {
    expect(isFlying({ speed: 500, lastEventAt: 1000, now: 1000 + FLYING_FRESH_MS })).toBe(false);
    expect(isFlying({ speed: 500, lastEventAt: 1000, now: 5000 })).toBe(false);
  });
  test('a grid that has never moved is not flying', () => {
    expect(isFlying({ speed: 0, lastEventAt: 0, now: 1000 })).toBe(false);
  });
});
