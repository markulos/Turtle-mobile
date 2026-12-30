import { LINE_STEPS, playheadReport } from '../playheadReport';

const clock = (s) => { const n = Math.max(0, Math.floor(s)); return `${Math.floor(n / 60)}:${String(n % 60).padStart(2, '0')}`; };
const play = (seconds, duration) => {
  let last = null; let drawn = 0;
  for (let t = 0; t < seconds; t += 0.5) {
    const next = playheadReport(last, 60 + t, duration, clock);
    if (next !== last) drawn += 1;
    last = next;
  }
  return drawn;
};

describe('playheadReport', () => {
  test('a long track is drawn when its clocks turn, not on every reading', () => {
    // 43 minutes: 40 readings, and the line itself moves too little to see.
    const drawn = play(20, 2588);
    // Twenty turns of the clocks, and the line's own steps where they fall between.
    expect(drawn).toBeLessThanOrEqual(20 + Math.ceil((20 / 2588) * LINE_STEPS / 2));
    expect(drawn).toBeGreaterThanOrEqual(20);
  });

  test('the two clocks always add up to the track', () => {
    const sec = (t) => { const [m, x] = t.replace('-', '').split(':').map(Number); return m * 60 + x; };
    for (let p = 0; p <= 200; p += 0.37) {
      const r = playheadReport(null, p, 200.8, clock);
      expect(sec(r.label) + sec(r.left)).toBe(200);
    }
  });

  test('the same second and the same pixel is the same object', () => {
    const a = playheadReport(null, 100.1, 2588.4, clock);
    expect(playheadReport(a, 100.3, 2588.4, clock)).toBe(a);
    expect(playheadReport(a, 101.1, 2588.4, clock)).not.toBe(a);
  });

  test('on a short track the line still moves on every reading', () => {
    const a = playheadReport(null, 10, 30, clock);
    expect(playheadReport(a, 10.5, 30, clock).f).toBeGreaterThan(a.f);
  });

  test('the line is never off by a pixel, and never outside itself', () => {
    [0, 13.37, 150, 299.99, 300, 400, -5].forEach((p) => {
      const { f } = playheadReport(null, p, 300, clock);
      expect(Math.abs(f - Math.min(1, Math.max(0, p / 300)))).toBeLessThanOrEqual(0.5 / LINE_STEPS + 1e-9);
    });
  });

  test('no length yet: the start of the line and nothing left to count', () => {
    expect(playheadReport(null, 12, 0, clock)).toEqual({ f: 0, label: '0:12', left: '' });
    expect(playheadReport(null, undefined, undefined, clock)).toEqual({ f: 0, label: '0:00', left: '' });
  });
});
