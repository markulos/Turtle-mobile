import { containSize, nativeMaxScale, panBound } from '../zoomMath';
import { photoShape, zoomCeiling } from '../photoShape';

/**
 * Mark, 2026-12-31: "on zoom into an image, I'm incapable of pan dragging to
 * the edges of the image". One stored shape in twelve is the camera's, not the
 * picture's: an upright photo written down as 4032 x 3024 (32 of 400 measured
 * on the pond that day). The limits of the drag were worked out for a picture
 * lying on its side.
 */
const SIDEWAYS = { id: 'a', width: 4032, height: 3024 }; // an upright photo, really

describe('the shape of the photo on screen', () => {
  test('what was drawn wins over what the pond wrote down', () => {
    expect(photoShape(SIDEWAYS, 3024 / 4032)).toBeCloseTo(0.75);
  });

  test('until something was drawn, the written one stands', () => {
    expect(photoShape(SIDEWAYS, undefined)).toBeCloseTo(4 / 3);
    expect(photoShape({ id: 'b', width: 3024, height: 4032 }, undefined)).toBeCloseTo(0.75);
  });

  test('nothing known is 0, which the zoom reads as the whole screen', () => {
    expect(photoShape({ id: 'c' }, undefined)).toBe(0);
    expect(photoShape(null, undefined)).toBe(0);
  });

  test('a video is never judged by its stored size, only by what was seen', () => {
    expect(photoShape({ id: 'v', type: 'video', width: 1920, height: 1080 }, undefined)).toBe(0);
  });

  test('…and with the right shape the top and bottom edges can be reached', () => {
    const [w, h, zoom] = [390, 844, 2.5];
    const reach = (aspect) => panBound(containSize(w, h, aspect).height, h, zoom);
    expect(reach(photoShape(SIDEWAYS, undefined))).toBe(0); // the bug: could not move at all
    expect(reach(photoShape(SIDEWAYS, 0.75))).toBeCloseTo((520 * 2.5 - 844) / 2);
  });
});

describe('how far a photo can be zoomed', () => {
  test('its own dots across the width it is DRAWN at, the right way round', () => {
    // Upright, 3024 dots across, drawn 390 wide; written down as 4032 across.
    expect(zoomCeiling(SIDEWAYS, 0.75, 390, 844, 3)).toBeCloseTo(nativeMaxScale(3024, 390, 3));
    // A tall screenshot is drawn narrower than the screen.
    const tall = { id: 't', width: 1000, height: 4000 };
    expect(zoomCeiling(tall, 0.25, 390, 844, 3)).toBeCloseTo(nativeMaxScale(1000, 211, 3));
  });

  test('size unknown: the app’s own ceiling', () => {
    expect(zoomCeiling({ id: 'c' }, 0.75, 390, 844, 3)).toBe(6);
  });
});
