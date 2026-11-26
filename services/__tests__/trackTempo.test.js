import { BOB_MAX, BOB_MIN, bobTempo, forgetTempos, periodFor, tempoOf } from '../trackTempo';

/**
 * What the phone does with a tempo, which is almost nothing — and that is
 * the point.
 *
 * Mark, 2026-11-26: "figure out WITHOUT CAUSING PERFORMANCE ISSUES how many
 * bpm on average the song is". The analysis is the pond's; this side is one
 * request per recording and a number. So the things worth pinning are the
 * request count, the fact that nothing here can throw, and the one piece of
 * judgement in the file: what to do with a tempo nobody can nod to.
 */

beforeEach(() => forgetTempos());

describe('bobTempo', () => {
  test('a danceable tempo is left alone', () => {
    expect(bobTempo(120)).toBe(120);
    expect(bobTempo(128)).toBe(128);
    expect(bobTempo(94)).toBe(94);
  });

  test('DRUM AND BASS IS NODDED AT THE HALF', () => {
    // 174 is a twitch. The half is what a person's head actually does.
    expect(bobTempo(174)).toBe(87);
    expect(bobTempo(160)).toBe(80);
  });

  test('…and a slow ballad at the double', () => {
    expect(bobTempo(62)).toBe(124);
    expect(bobTempo(70)).toBe(140);
  });

  test('IT FOLDS, IT DOES NOT CLAMP', () => {
    // Clamping would put 174 and 150 at the same speed and lose the
    // difference between two tracks that do not feel alike at all.
    expect(bobTempo(174)).not.toBe(bobTempo(150));
    expect(bobTempo(174)).toBeLessThanOrEqual(BOB_MAX);
    expect(bobTempo(174)).toBeGreaterThanOrEqual(BOB_MIN);
  });

  test('every real tempo lands somewhere a head can go', () => {
    for (let bpm = 60; bpm <= 200; bpm += 1) {
      const out = bobTempo(bpm);
      expect(out).toBeGreaterThanOrEqual(BOB_MIN);
      expect(out).toBeLessThanOrEqual(BOB_MAX);
    }
  });

  test('no tempo is no tempo, not zero and not NaN', () => {
    for (const junk of [null, undefined, 0, -40, NaN, 'fast']) {
      expect(bobTempo(junk)).toBeNull();
      expect(periodFor(junk)).toBeNull();
    }
  });
});

describe('periodFor', () => {
  test('milliseconds a bob, off the folded tempo', () => {
    expect(periodFor(120)).toBe(500);
    expect(periodFor(174)).toBe(Math.round(60000 / 87));
  });
});

describe('tempoOf', () => {
  const apiWith = (impl) => ({ get: jest.fn(impl) });

  test('reads the pond’s answer', async () => {
    const api = apiWith(async () => ({ data: { bpm: 128, confidence: 0.5 } }));
    await expect(tempoOf(api, 'm1')).resolves.toBe(128);
    expect(api.get).toHaveBeenCalledWith('/media/m1/tempo');
  });

  test('ONE REQUEST PER TRACK, EVER — not one per play', async () => {
    // A track on repeat, or a card re-rendering twice a second, must not be
    // a request each time. This is the whole performance claim.
    const api = apiWith(async () => ({ data: { bpm: 100 } }));
    await tempoOf(api, 'm1');
    await tempoOf(api, 'm1');
    await tempoOf(api, 'm1');
    expect(api.get).toHaveBeenCalledTimes(1);
  });

  test('…and a double-tap is not two requests either', async () => {
    // Both asks arrive before the first answer does.
    let resolve;
    const api = apiWith(() => new Promise((r) => { resolve = r; }));
    const a = tempoOf(api, 'm2');
    const b = tempoOf(api, 'm2');
    resolve({ data: { bpm: 90 } });
    expect(await a).toBe(90);
    expect(await b).toBe(90);
    expect(api.get).toHaveBeenCalledTimes(1);
  });

  test('A POND THAT DOES NOT KNOW THE ROUTE IS NOT AN ERROR', () => {
    // This ships before the server restart that adds the route, and it will
    // meet older ponds for ever after. 404 means "no tempo", same as a track
    // with no beat, and the card has one branch for both.
    const api = apiWith(async () => { throw new Error('404'); });
    return expect(tempoOf(api, 'm3')).resolves.toBeNull();
  });

  test('…and a refusal is remembered, so it is asked once', async () => {
    const api = apiWith(async () => { throw new Error('nope'); });
    await tempoOf(api, 'm4');
    await tempoOf(api, 'm4');
    expect(api.get).toHaveBeenCalledTimes(1);
  });

  test('a track with no beat answers null, and that is an answer', async () => {
    const api = apiWith(async () => ({ data: { bpm: null, confidence: 0.06 } }));
    await expect(tempoOf(api, 'm5')).resolves.toBeNull();
    await tempoOf(api, 'm5');
    expect(api.get).toHaveBeenCalledTimes(1);
  });

  test('nothing to ask about is not asked about', async () => {
    const api = apiWith(async () => ({ data: { bpm: 120 } }));
    await expect(tempoOf(api, null)).resolves.toBeNull();
    expect(api.get).not.toHaveBeenCalled();
  });
});
