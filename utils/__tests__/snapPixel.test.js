import { snapPixel } from '../snapPixel';

describe('snapPixel', () => {
  test('never further than half a pixel from where it was asked to be', () => {
    for (let v = -3; v < 3; v += 0.017) {
      expect(Math.abs(snapPixel(v, 3) - v)).toBeLessThanOrEqual(1 / 6 + 1e-9);
    }
  });

  test('a hard fling through a big library moves the mark a few times, not every frame', () => {
    // 36,489 photos, three to a row of 130: about 1.58 million points of grid
    // against 600 of rail. A second at 5,000 points a second, frame by frame.
    const seen = new Set();
    for (let f = 0; f < 60; f += 1) {
      seen.add(snapPixel(((200000 + (f * 5000) / 60) / 1_580_000) * 600, 3));
    }
    expect(seen.size).toBeLessThanOrEqual(8);
  });

  test('a small board still moves on every frame it should', () => {
    // 150 photos: 6,500 points of grid. The mark travels, so it is drawn.
    const seen = new Set();
    for (let f = 0; f < 60; f += 1) seen.add(snapPixel(((f * 5000) / 60 / 6500) * 600, 3));
    expect(seen.size).toBe(60);
  });

  test('no ratio is a whole point rather than NaN', () => {
    expect(snapPixel(1.4, 0)).toBe(1);
    expect(snapPixel(1.4, undefined)).toBe(1);
  });
});
