/**
 * PULLING A VIEWER DOWN TO CLOSE — the rules, without a device.
 *
 * Mark, 2026-11-20: "allow to pull down to close like it is in the photos
 * vault where it closes in size to the source smoothly."
 *
 * The animation itself cannot be asserted here and is not what breaks. What
 * breaks is the arithmetic around it: a gesture that steals a page-swipe, a
 * flick in the wrong direction that throws the picture away, a flight aimed
 * at a rect that is no longer anywhere.
 */
const {
  DISMISS_DISTANCE,
  DRAG_MIN_SCALE,
  DRAG_SCALE_SPAN,
  claimsGesture,
  dragScale,
  flightTo,
  shouldDismiss,
} = require('../dragToDismiss');

const SCREEN = { width: 400, height: 800 };

describe('whose gesture is it', () => {
  it('takes a clearly vertical drag', () => {
    expect(claimsGesture(2, 40)).toBe(true);
    expect(claimsGesture(0, -40)).toBe(true); // upward counts — it is a throw
  });

  it('leaves a horizontal one to the pager between photos', () => {
    expect(claimsGesture(60, 10)).toBe(false);
    // Diagonal still pages: the bias is what stops the viewer swallowing a
    // swipe that was mostly sideways.
    expect(claimsGesture(40, 30)).toBe(false);
  });

  it('ignores a tap’s wobble', () => {
    expect(claimsGesture(0, 4)).toBe(false);
    expect(claimsGesture(0, 0)).toBe(false);
  });
});

describe('does releasing here close it', () => {
  it('yes once it has travelled far enough', () => {
    expect(shouldDismiss(DISMISS_DISTANCE, 0)).toBe(true);
    expect(shouldDismiss(DISMISS_DISTANCE - 1, 0)).toBe(false);
  });

  it('yes on a flick, before it has travelled at all', () => {
    expect(shouldDismiss(20, 1.4)).toBe(true);
  });

  it('…but only a flick going the way the finger went', () => {
    // Pull down, change your mind, snap back up: that is a cancel, and
    // reading its upward velocity as a dismiss would throw the picture away
    // at the exact moment somebody decided to keep it.
    expect(shouldDismiss(40, -1.4)).toBe(false);
  });

  it('closes upward too, symmetrically', () => {
    expect(shouldDismiss(-DISMISS_DISTANCE, 0)).toBe(true);
    expect(shouldDismiss(-20, -1.4)).toBe(true);
  });
});

describe('how big it is while held', () => {
  it('is untouched at rest and shrinks as it is pulled', () => {
    expect(dragScale(0)).toBe(1);
    expect(dragScale(100)).toBeLessThan(1);
    expect(dragScale(100)).toBeGreaterThan(DRAG_MIN_SCALE);
  });

  it('stops shrinking rather than inverting on a long drag', () => {
    expect(dragScale(DRAG_SCALE_SPAN)).toBeCloseTo(DRAG_MIN_SCALE, 5);
    expect(dragScale(5000)).toBeCloseTo(DRAG_MIN_SCALE, 5);
  });

  it('shrinks the same either way', () => {
    expect(dragScale(-180)).toBeCloseTo(dragScale(180), 10);
  });
});

describe('where it flies to', () => {
  it('lands centred on the tile it came from', () => {
    // A 96pt tile near the bottom-left of a 400×800 screen.
    const to = flightTo({ x: 20, y: 600, width: 96, height: 96 }, SCREEN);
    expect(to.x).toBeCloseTo((20 + 48) - 200, 5);
    expect(to.y).toBeCloseTo((600 + 48) - 400, 5);
    // Matched on WIDTH: the tile is a square crop of a picture drawn
    // `contain`, so height would leave a landscape photo wider than the tile.
    expect(to.scale).toBeCloseTo(96 / 400, 5);
  });

  it('shrinks in place when nobody measured a source', () => {
    const to = flightTo(null, SCREEN);
    expect(to).toEqual({ x: 0, y: 0, scale: DRAG_MIN_SCALE });
  });

  it('…and when the measurement came back empty', () => {
    // A tile that has scrolled away answers with zeroes. Flying to a rect
    // that is not under anything looks worse than not flying.
    expect(flightTo({ x: 0, y: 0, width: 0, height: 0 }, SCREEN).scale).toBe(DRAG_MIN_SCALE);
  });

  it('never flies to nothing, however small the tile', () => {
    expect(flightTo({ x: 0, y: 0, width: 1, height: 1 }, SCREEN).scale).toBeGreaterThan(0);
  });

  it('survives a screen it has not been told the size of', () => {
    expect(flightTo({ x: 1, y: 1, width: 10, height: 10 }, { width: 0, height: 0 }).scale)
      .toBe(DRAG_MIN_SCALE);
  });
});
