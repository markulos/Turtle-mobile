import { WASH_ALPHA, hashUnit, moodOf, moodWash, washAngle } from '../trackMood';

/**
 * The colour a song gets, and the promises that colour makes.
 *
 * Mark, 2026-11-26: "let the backdrop have a gradient and light tint
 * depending on the mood of the song … keep it simple and subtle".
 *
 * The module's own header is plain that this is not listening to anything —
 * the player hands out no samples — so what is actually being promised is
 * narrower and entirely testable: the same song is the same colour, every
 * time and everywhere; different songs are usually different colours; and
 * whatever colour comes out, it is a TINT and never a colour field.
 */

describe('hashUnit', () => {
  test('the same string is the same number, always', () => {
    expect(hashUnit('Caravan')).toBe(hashUnit('Caravan'));
  });

  test('…and it is a fraction, not whatever fell out of the arithmetic', () => {
    for (const k of ['', 'a', 'Skyrim_Exploration_Suite', '🎵', 'x'.repeat(400)]) {
      const v = hashUnit(k);
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });

  test('A SECOND SEED IS A SECOND NUMBER — not the first one in a hat', () => {
    // Seeded from one hash, every track with a warm base also got the same
    // spread, and a whole library came out in two or three looks.
    expect(hashUnit('Caravan', 1)).not.toBe(hashUnit('Caravan'));
  });

  test('nothing at all still hashes', () => {
    for (const junk of [undefined, null, 0, false]) {
      expect(Number.isFinite(hashUnit(junk))).toBe(true);
    }
  });
});

describe('moodOf', () => {
  test('THE SAME SONG IS THE SAME COLOUR, every time', () => {
    // The whole of what "a mood" can honestly mean here: no state, no round
    // trip, and the card looks the same on two phones.
    expect(moodOf('Caravan')).toEqual(moodOf('Caravan'));
  });

  test('different songs are different colours', () => {
    const names = [
      'Detlef_Schwerter-Sunrise', 'Detlef_Schwerter-Caravan', 'Machinarium_OST',
      'Skyrim_Exploration_Suite', 'Call_of_Duty_-_Modern_Warfare_2019',
    ];
    const hues = new Set(names.map((n) => moodOf(n).hue));
    expect(hues.size).toBe(names.length);
  });

  test('…and NEARLY-IDENTICAL NAMES ARE NOT NEARLY THE SAME COLOUR', () => {
    // A library is mostly one artist's files, numbered. If a hash left those
    // adjacent, a whole album would be one shade and the feature would be
    // doing nothing.
    const a = moodOf('Detlef_Schwerter-Sunrise');
    const b = moodOf('Detlef_Schwerter-Sunset');
    expect(Math.abs(a.hue - b.hue)).toBeGreaterThan(10);
  });

  test('the second hue is a NEIGHBOUR, never the opposite', () => {
    // Opposite hues over somebody's album art look like a fault in the
    // screen rather than like light.
    for (const n of ['a', 'bb', 'Caravan', 'Machinarium_OST', '']) {
      const { hue, hue2 } = moodOf(n);
      const gap = Math.min(Math.abs(hue - hue2), 360 - Math.abs(hue - hue2));
      expect(gap).toBeGreaterThanOrEqual(27);
      expect(gap).toBeLessThanOrEqual(93);
    }
  });

  test('every hue is a hue, and every drift is a speed', () => {
    for (const n of ['', 'x', 'Skyrim_Exploration_Suite', undefined]) {
      const m = moodOf(n);
      expect(m.hue).toBeGreaterThanOrEqual(0);
      expect(m.hue).toBeLessThan(360);
      expect(m.hue2).toBeGreaterThanOrEqual(0);
      expect(m.hue2).toBeLessThan(360);
      expect(m.drift).toBeGreaterThan(0.5);
      expect(m.drift).toBeLessThan(1.5);
    }
  });
});

describe('moodWash', () => {
  test('ONE gradient, both hues in it', () => {
    // It used to be two crossed layers. One is half the compositing, and
    // over a full-screen blur that is not a micro-optimisation — a layer
    // above a blur makes the system blur that region again.
    const stops = moodWash(moodOf('Caravan'));
    expect(stops).toHaveLength(4);
    expect(stops.every((c) => c.startsWith('hsla('))).toBe(true);
  });

  test('IT IS A TINT, NOT A COLOUR FIELD', () => {
    // It sits over dark glass with album art and white type on it. The one
    // way this feature goes wrong is by getting loud enough to compete with
    // the cover, which is the thing on the card worth looking at.
    for (const stop of moodWash(moodOf('anything'))) {
      const alpha = Number(/,\s*([\d.]+)\)$/.exec(stop)[1]);
      expect(alpha).toBeLessThanOrEqual(WASH_ALPHA);
    }
    expect(WASH_ALPHA).toBeLessThan(0.35);
  });

  test('…and the middle of the card is the clearest part of it', () => {
    // Which is where the album art sits.
    const [a, b, c, d] = moodWash(moodOf('Caravan')).map(
      (s) => Number(/,\s*([\d.]+)\)$/.exec(s)[1]),
    );
    expect(b).toBeLessThan(a);
    expect(c).toBeLessThan(d);
  });

  test('no mood at all is still a wash, not a crash', () => {
    // The card renders before a track is named, and on a track with no name.
    expect(() => moodWash(undefined)).not.toThrow();
    expect(moodWash(undefined)).toHaveLength(4);
  });
});

describe('washAngle', () => {
  /**
   * The ambience, and the reason it is arithmetic rather than an animation:
   * the first version drifted on a repeating UI-thread clock above a
   * full-screen blur and made the whole app lag.
   */
  test('the light MOVES as the track plays', () => {
    expect(washAngle(0.9).start.x).toBeGreaterThan(washAngle(0).start.x);
  });

  test('…and never walks off the card', () => {
    // A gradient whose stops leave the box stops being a gradient and
    // becomes a flat colour.
    for (const t of [0, 0.25, 0.5, 1, 4, -3, NaN, undefined]) {
      const { start, end } = washAngle(t, 1.3);
      for (const v of [start.x, start.y, end.x, end.y]) {
        expect(v).toBeGreaterThanOrEqual(0);
        expect(v).toBeLessThanOrEqual(1);
      }
    }
  });

  test('two songs do not sweep at the same rate', () => {
    expect(washAngle(0.5, 0.7).start.x).not.toBeCloseTo(washAngle(0.5, 1.3).start.x, 3);
  });

  test('a nonsense drift is still a drift', () => {
    expect(() => washAngle(0.5, NaN)).not.toThrow();
    expect(washAngle(0.5, 99).start.x).toBeLessThanOrEqual(1);
  });
});
