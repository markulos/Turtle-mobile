import {
  BLACK_FRAME_LUMA, averageOf, base83, isEmptyFrame, lumaOf,
} from '../blurhashAverage';

/**
 * Telling a black frame from a dark album.
 *
 * Mark, 2026-11-26, looking at a plain black square where a cover should be:
 * "let the album have a placeholder album cover instead of being just
 * black". That square was a REAL image — the pond makes a thumbnail for
 * every row, and for an audio file that came from a video the first frame is
 * very often nothing at all.
 *
 * The one risk in fixing it is throwing away covers that are merely dark, of
 * which this library has plenty. So the question these pin is not "does it
 * catch black" but "what does it refuse to touch".
 */

// Built with the real encoder's alphabet. The DC is characters 2…6, and for
// a flat colour the whole hash is that colour.
const DIGITS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz#$%*+,-.:;=?@[]^_{|}~';
const enc = (value, length) => {
  let out = '';
  for (let i = length - 1; i >= 0; i -= 1) {
    out += DIGITS[Math.floor(value / 83 ** i) % 83];
  }
  return out;
};
/** A hash whose average colour is exactly these sRGB bytes. */
const hashOf = (r, g, b) => `L${DIGITS[0]}${enc((r << 16) + (g << 8) + b, 4)}${'0'.repeat(20)}`;

describe('base83', () => {
  test('reads the alphabet in order', () => {
    expect(base83('0')).toBe(0);
    expect(base83('1')).toBe(1);
    expect(base83('10')).toBe(83);
  });

  test('anything outside it is not a number', () => {
    // A hash from somewhere else, or a URL, or a truncated string. Returning
    // a guess here would be a cover thrown away on noise.
    expect(base83('ab«d')).toBeNull();
    expect(base83('')).toBeNull();
    expect(base83(undefined)).toBeNull();
  });
});

describe('averageOf', () => {
  test('the DC component IS the average colour', () => {
    expect(averageOf(hashOf(0, 0, 0))).toEqual({ r: 0, g: 0, b: 0 });
    expect(averageOf(hashOf(255, 255, 255))).toEqual({ r: 255, g: 255, b: 255 });
    expect(averageOf(hashOf(18, 140, 230))).toEqual({ r: 18, g: 140, b: 230 });
  });

  test('a string that is not a blurhash is not a colour', () => {
    for (const junk of [undefined, null, '', 'abc', 42, {}]) {
      expect(averageOf(junk)).toBeNull();
    }
  });
});

describe('lumaOf', () => {
  test('green weighs the most, blue the least — it is brightness, not a mean', () => {
    const green = lumaOf(hashOf(0, 255, 0));
    const blue = lumaOf(hashOf(0, 0, 255));
    expect(green).toBeGreaterThan(blue);
    expect(lumaOf(hashOf(255, 255, 255))).toBeCloseTo(1, 5);
  });
});

describe('isEmptyFrame', () => {
  test('a black frame is an empty frame', () => {
    expect(isEmptyFrame(hashOf(0, 0, 0))).toBe(true);
    expect(isEmptyFrame(hashOf(4, 4, 4))).toBe(true);
  });

  test('A DARK ALBUM COVER IS NOT — which is the whole risk here', () => {
    // This library is full of them. Rejecting dark art would be a worse bug
    // than the one being fixed.
    expect(isEmptyFrame(hashOf(28, 28, 32))).toBe(false);   // near-black sleeve
    expect(isEmptyFrame(hashOf(40, 20, 20))).toBe(false);   // a dark red
    expect(isEmptyFrame(hashOf(10, 30, 14))).toBe(false);   // a dark green
    expect(isEmptyFrame(hashOf(60, 60, 60))).toBe(false);
  });

  test('the bar is low, and stated', () => {
    expect(BLACK_FRAME_LUMA).toBeLessThan(0.06);
  });

  test('NOT KNOWING IS NOT EVIDENCE', () => {
    // No blurhash, a malformed one, a row that never had a thumbnail: none
    // of those are a reason to throw a picture away.
    for (const junk of [undefined, null, '', 'nope', 7]) {
      expect(isEmptyFrame(junk)).toBe(false);
    }
  });
});
