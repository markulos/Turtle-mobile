/**
 * The chat-head bubble's physics.
 *
 * Mark, 2026-11-26: "a bubble that can be thrown around the screen" that
 * "collides with the navbar".
 *
 * Everything here is the PURE step function, run for as many frames as it
 * takes. That is the whole reason the simulation was written as one: the
 * failures this feature invites — a bubble that tunnels through the dock on
 * a hard flick, one that jitters forever instead of settling, one that ends
 * up parked off the side of the screen after a rotation — are all things
 * you cannot reliably produce with a thumb and cannot see at all in a
 * screenshot. Here they are a loop and an assertion.
 */
import {
  FACE_NONE, FACE_TOP, FRICTION, MAX_LAUNCH, MAX_STEP, MAX_SUBSTEPS, RESTITUTION, SLEEP,
  boundsFor, clampTo, homeFor, inside, insideAny, obstacleFor, obstaclesFor, pushOut, stepBubble,
} from '../FloatingBubble';
import { BAR_CONTENT_HEIGHT as DOCK_BAR_HEIGHT } from '../tabBarLayout';

const SIZE = 62;
// dockRoom is dockOccupied(34) = 69 + 8 + 34 on a notched phone, NOT the
// 34pt safe-area inset. Getting those two confused put the navbar's
// rectangle 77 points too low and the ball flew through it.
const SCREEN = { width: 390, height: 844, topInset: 59, dockRoom: 111, size: SIZE };

const { bounds, dock } = boundsFor(SCREEN);
const grown = obstacleFor(dock, SIZE);
/** The furniture, as the simulation takes it: a list. */
const solids = [grown];

/** 60Hz, which is the floor the step is tuned against. */
const DT = 1 / 60;

/** Run the simulation until it sleeps, or give up. Returns the trace. */
const settle = (start, maxFrames = 2000) => {
  const trace = [start];
  let s = { ...start };
  for (let i = 0; i < maxFrames; i += 1) {
    s = stepBubble(s, DT, bounds, solids);
    trace.push(s);
    if (s.asleep) break;
  }
  return trace;
};

describe('boundsFor', () => {
  test('the corner can never put the bubble off the screen', () => {
    expect(bounds.left).toBeGreaterThan(0);
    expect(bounds.top).toBeGreaterThanOrEqual(SCREEN.topInset);
    expect(bounds.right + SIZE).toBeLessThan(SCREEN.width);
    expect(bounds.bottom + SIZE).toBeLessThan(SCREEN.height);
  });

  test('the dock is the CAPSULE, not everything below it', () => {
    // The home-indicator inset under the bar is empty space the bubble is
    // allowed into — treating the whole `dockOccupied` band as solid would
    // put an invisible wall across the bottom of the screen.
    expect(dock.top).toBe(SCREEN.height - SCREEN.dockRoom);
    expect(dock.bottom - dock.top).toBeLessThan(SCREEN.dockRoom);
    expect(dock.left).toBeGreaterThan(0);
    expect(dock.right).toBeLessThan(SCREEN.width);
  });
});

describe('obstacleFor', () => {
  test('grows the rect by the bubble, so the corner can be a point', () => {
    const r = { left: 100, top: 200, right: 300, bottom: 260 };
    const g = obstacleFor(r, 60);
    // A corner at (41, 141) puts the bubble's far edge at (101, 201) — one
    // point INTO the rect, so it must count as a hit.
    expect(inside({ x: 41, y: 141 }, g)).toBe(true);
    // …and a corner one point further out does not.
    expect(inside({ x: 39, y: 139 }, g)).toBe(false);
  });

  test('no obstacle is not a collision', () => {
    expect(obstacleFor(null, 60)).toBeNull();
    expect(inside({ x: 0, y: 0 }, null)).toBe(false);
  });
});

describe('stepBubble', () => {
  test('a bubble at rest stays at rest, and says so', () => {
    const s = stepBubble({ x: 100, y: 100, vx: 0, vy: 0 }, DT, bounds, solids);
    expect(s.x).toBe(100);
    expect(s.y).toBe(100);
    expect(s.asleep).toBe(true);
  });

  test('a throw slows down and stops', () => {
    const trace = settle({ x: 150, y: 300, vx: 900, vy: -600 });
    const last = trace[trace.length - 1];
    expect(last.asleep).toBe(true);
    expect(last.vx).toBe(0);
    expect(last.vy).toBe(0);
    // And in a sane number of frames — a bubble still drifting after four
    // seconds is one nobody can put down.
    expect(trace.length).toBeLessThan(240);
  });

  test('IT NEVER LEAVES THE BOX, however hard it is thrown', () => {
    // Every corner, every diagonal, at the hardest launch the gesture can
    // produce. This is the assertion the whole feature rests on.
    for (const vx of [-MAX_LAUNCH, 0, MAX_LAUNCH]) {
      for (const vy of [-MAX_LAUNCH, 0, MAX_LAUNCH]) {
        for (const start of [
          { x: bounds.left, y: bounds.top },
          { x: bounds.right, y: bounds.top },
          { x: bounds.left, y: bounds.bottom },
          { x: bounds.right, y: bounds.bottom },
          { x: 180, y: 400 },
        ]) {
          const trace = settle({ ...start, vx, vy });
          for (const s of trace) {
            expect(s.x).toBeGreaterThanOrEqual(bounds.left - 0.001);
            expect(s.x).toBeLessThanOrEqual(bounds.right + 0.001);
            expect(s.y).toBeGreaterThanOrEqual(bounds.top - 0.001);
            expect(s.y).toBeLessThanOrEqual(bounds.bottom + 0.001);
          }
          expect(trace[trace.length - 1].asleep).toBe(true);
        }
      }
    }
  });

  test('IT NEVER TUNNELS THROUGH THE DOCK', () => {
    // The bug this is built to prevent: at 3000pt/s a 60Hz frame is 50
    // points, the dock is 69 tall, and a bubble aimed at it from just above
    // would be below it next frame with no collision ever detected. Fired
    // straight down the middle of the bar from every height above it.
    //
    // `grown.top`, not `dock.top`: the obstacle is grown by the bubble, so
    // a corner anywhere in the 62 points above the bar is ALREADY touching
    // it. Starting there is not a tunnelling test, it is a test that starts
    // inside the wall.
    for (let y = bounds.top; y < grown.top; y += 23) {
      const trace = settle({ x: 180, y, vx: 0, vy: MAX_LAUNCH });
      for (const s of trace) {
        expect(insideAny({ x: s.x, y: s.y }, solids)).toBe(false);
      }
    }
  });

  test('…and it bounces UP off the bar rather than sliding along it', () => {
    // Dropped onto the middle of the dock: the nearest face is the top one,
    // so it must come back up. Exiting sideways here would read as the
    // bubble being swallowed and spat out of the end of the navbar.
    const justAbove = grown.top - 1;
    const s = stepBubble({ x: 180, y: justAbove, vx: 0, vy: 1200 }, DT, bounds, solids);
    expect(s.y).toBeLessThanOrEqual(grown.top);
    expect(s.vy).toBeLessThan(0);
  });

  test('ON A PHONE THE BAR IS A FLOOR — there is no way round its ends', () => {
    // Worth stating, because the collision code reads as though any of the
    // four faces could be the way out and on this geometry only one ever
    // is. The dock runs 10 points off each edge of the screen, so grown by
    // the bubble it spans wider than the whole range the corner can take —
    // there is no "beside it", and "below it" is off the bottom.
    expect(grown.left).toBeLessThan(bounds.left);
    expect(grown.right).toBeGreaterThan(bounds.right);
    expect(grown.bottom).toBeGreaterThan(bounds.bottom);
    expect(grown.top).toBeGreaterThan(bounds.top);

    // So a bubble that lands on it comes back UP, wherever along it it hit
    // — including hard against the left end, which the first version
    // pushed sideways to an x the walls then shoved straight back in.
    for (const x of [bounds.left, 180, bounds.right]) {
      const s = stepBubble({ x, y: grown.top + 4, vx: 0, vy: 400 }, DT, bounds, solids);
      expect(s.y).toBeLessThanOrEqual(grown.top);
      expect(s.vy).toBeLessThan(0);
    }
  });

  test('…and a dock with nowhere above it still never hides the bubble', () => {
    // Not a phone we ship, but a rotation passes through shapes like this
    // and a bubble parked under the navbar is one nobody can get back.
    const silly = { left: -100, right: 1000, top: 0, bottom: 900 };
    const s = stepBubble({ x: 180, y: 400, vx: 0, vy: 300 }, DT, bounds, [silly]);
    expect(s.y).toBe(bounds.top);
  });

  test('THE SAME THROW GOES THE SAME DISTANCE AT 120Hz', () => {
    // The friction is a power of real elapsed time, and the substepping
    // composes exactly, for this reason: a bubble that travelled a
    // different distance on a ProMotion phone would be a bug nobody on a
    // 60Hz device could ever reproduce.
    const run = (dt) => {
      let s = { x: 40, y: 300, vx: 1400, vy: 0 };
      for (let t = 0; t < 2; t += dt) {
        s = stepBubble(s, dt, bounds, solids);
        if (s.asleep) break;
      }
      return s.x;
    };
    // Within a point, not to the point. The one thing that genuinely cannot
    // compose is WHERE IT STOPS: the sleep threshold is checked once per
    // frame rather than once per substep, so the 60Hz run gets to check
    // half as often and overshoots the cut-off by one frame of a crawl.
    // That is a point of travel on a throw of two hundred and fifty.
    expect(Math.abs(run(1 / 120) - run(1 / 60))).toBeLessThan(2);
  });

  test('a bounce gives back less than it took — nothing is perpetual', () => {
    const hit = stepBubble({ x: bounds.left + 1, y: 300, vx: -900, vy: 0 }, DT, bounds, solids);
    expect(hit.vx).toBeGreaterThan(0);
    expect(hit.vx).toBeLessThan(900 * RESTITUTION + 1);
  });

  test('a dt SPIKE cannot fling it across the screen', () => {
    // A dropped frame coming back from the background is a real 300ms, and
    // unbounded that is the bubble teleporting. The frame is cut into at
    // most MAX_SUBSTEPS pieces of at most MAX_STEP each, so the worst a
    // single callback can do is bounded and small.
    const s = stepBubble({ x: 180, y: 400, vx: 9999, vy: 9999 }, 0.3, bounds, solids);
    const moved = Math.hypot(s.x - 180, s.y - 400);
    expect(moved).toBeLessThanOrEqual(MAX_SUBSTEPS * MAX_STEP + 0.001);
    expect(moved).toBeLessThan(200);
  });

  test('a fast throw is cut into pieces too small to skip the bar', () => {
    // The substep count is what makes the dock solid. At the hardest launch
    // on a 60Hz frame, no single piece may be more than a fraction of the
    // 69pt bar.
    const dist = MAX_LAUNCH * DT;
    const steps = Math.min(MAX_SUBSTEPS, Math.ceil(dist / MAX_STEP));
    expect(dist / steps).toBeLessThan(DOCK_BAR_HEIGHT / 2);
  });

  test('the sleep threshold is what stops it creeping', () => {
    const crawl = stepBubble({ x: 180, y: 400, vx: SLEEP - 1, vy: 0 }, DT, bounds, solids);
    expect(crawl.asleep).toBe(true);
    const moving = stepBubble({ x: 180, y: 400, vx: SLEEP * 4, vy: 0 }, DT, bounds, solids);
    expect(moving.asleep).toBe(false);
  });

  test('friction is a slowdown, not a stop', () => {
    expect(FRICTION).toBeGreaterThan(0);
    expect(FRICTION).toBeLessThan(1);
  });
});

describe('clampTo', () => {
  test('walks a parked bubble back inside when the walls move', () => {
    expect(clampTo(500, 12, 316)).toBe(316);
    expect(clampTo(-40, 12, 316)).toBe(12);
    expect(clampTo(100, 12, 316)).toBe(100);
  });
});

describe('homeFor', () => {
  /**
   * Mark, 2026-11-26: "the bubble for music player idle should be over the
   * navbar so it can be accessed easily."
   *
   * It shipped parked at `bounds.bottom`, which is a legal position for the
   * corner and a terrible one to idle in: the dock's capsule covered 32 of
   * the bubble's 62 points and the rest poked into the home-indicator
   * strip. Half a circle you cannot tap. It is not fixable with z-order —
   * the dock is a sibling of the screen in the navigator and paints after
   * everything a screen draws — so the only answer is to sit above it.
   */
  test('IT IDLES ABOVE THE NAVBAR, not behind it', () => {
    const h = homeFor(bounds, solids, SIZE, 0);
    expect(h.x).toBe(bounds.right);
    // Clear of the bar, by the gap and not by luck.
    expect(insideAny(h, solids)).toBe(false);
    expect(h.y + SIZE).toBeLessThanOrEqual(dock.top);
    // …and still down in thumb country rather than halfway up the screen.
    expect(h.y).toBeGreaterThan(bounds.bottom - SIZE * 2);
  });

  test('the old home was genuinely behind the bar — the bug, pinned', () => {
    // Kept as an assertion so nobody "simplifies" home back to the corner:
    // this is what that corner actually is on a phone.
    expect(insideAny({ x: bounds.right, y: bounds.bottom }, solids)).toBe(true);
  });

  test('…and a second bubble stacks ABOVE the first, not on it', () => {
    const first = homeFor(bounds, solids, SIZE, 0);
    const second = homeFor(bounds, solids, SIZE, 1);
    expect(second.x).toBe(first.x);
    expect(first.y - second.y).toBeGreaterThanOrEqual(SIZE);
    expect(insideAny(second, solids)).toBe(false);
  });

  test('a stack taller than the screen still starts inside it', () => {
    expect(homeFor(bounds, solids, SIZE, 99).y).toBeGreaterThanOrEqual(bounds.top);
  });

  test('no dock is no floor — it uses the whole room', () => {
    expect(homeFor(bounds, null, SIZE, 0).y).toBe(bounds.bottom);
  });
});

describe('pushOut', () => {
  test('a finger cannot park it behind the navbar either', () => {
    // The drag runs every position through this, so dragging DOWN onto the
    // bar stops on top of it rather than sliding underneath — where
    // nothing inside a screen can paint, and the bubble would be gone.
    const dragged = pushOut({ x: 180, y: bounds.bottom }, bounds, solids);
    expect(insideAny(dragged, solids)).toBe(false);
    expect(dragged.y).toBe(grown.top);
    expect(dragged.face).toBe(FACE_TOP);
  });

  test('somewhere legal is left alone', () => {
    const free = pushOut({ x: 100, y: 200 }, bounds, solids);
    expect(free).toEqual({ x: 100, y: 200, face: FACE_NONE });
  });

  test('and with no dock at all, everywhere is legal', () => {
    expect(pushOut({ x: 1, y: 2 }, bounds, null).face).toBe(FACE_NONE);
  });
});

/**
 * ── THE SECOND SOLID ─────────────────────────────────────────────────────
 *
 * Mark, 2026-11-27: "make the music ball also collide with any orchestrator
 * message box". The navbar is no longer the only thing in the room, and two
 * pieces of furniture can touch — the composer floats a few points above
 * the dock — so being pushed off one can land the ball inside the other.
 */
describe('more than one obstacle', () => {
  // The composer: inset 10 either side, ~138 tall, floating 8 above the
  // dock. The real numbers, from TurtleScreen's `inputArea`.
  const composer = {
    left: 10,
    right: SCREEN.width - 10,
    bottom: dock.top - 8,
    top: dock.top - 8 - 138,
  };
  const both = obstaclesFor([dock, composer], SIZE);

  test('obstaclesFor grows them all and drops the empty slots', () => {
    expect(both).toHaveLength(2);
    expect(obstaclesFor([null, dock, undefined], SIZE)).toHaveLength(1);
    expect(obstaclesFor(null, SIZE)).toEqual([]);
    // A bare rect is still accepted, so a screen with only the dock does
    // not have to wrap it in an array to be understood.
    expect(obstaclesFor(dock, SIZE)).toHaveLength(1);
  });

  test('THE COMPOSER IS SOLID TOO', () => {
    const onIt = { x: 180, y: composer.top - SIZE + 4 };
    expect(insideAny(onIt, both)).toBe(true);
    const out = pushOut(onIt, bounds, both);
    expect(insideAny(out, both)).toBe(false);
  });

  test('…and being pushed off one does not strand it inside the other', () => {
    // The whole reason pushOut runs more than one pass. Dropped into the
    // gap between the composer's foot and the navbar's head — a single
    // pass pushes it up off the dock and leaves it in the composer.
    const wedged = { x: 180, y: (composer.bottom + dock.top) / 2 - SIZE / 2 };
    const out = pushOut(wedged, bounds, both);
    expect(insideAny(out, both)).toBe(false);
  });

  test('a thrown ball settles clear of BOTH, never inside one', () => {
    for (const vy of [-MAX_LAUNCH, 0, MAX_LAUNCH]) {
      for (const vx of [-MAX_LAUNCH, 0, MAX_LAUNCH]) {
        let s = { x: 180, y: bounds.top + 40, vx, vy };
        for (let i = 0; i < 400; i += 1) {
          s = stepBubble(s, DT, bounds, both);
          if (s.asleep) break;
        }
        expect(s.asleep).toBe(true);
        expect(insideAny(s, both)).toBe(false);
        expect(s.y).toBeGreaterThanOrEqual(bounds.top - 0.001);
        expect(s.y).toBeLessThanOrEqual(bounds.bottom + 0.001);
      }
    }
  });

  test('IT IDLES ON THE HIGHEST THING UNDER IT, not under the composer', () => {
    // On the Turtle tab the floor is the composer, not the navbar. Parking
    // on the dock's head would put the ball behind the message box, which
    // is the same mistake as parking it behind the dock.
    const h = homeFor(bounds, both, SIZE, 0);
    expect(insideAny(h, both)).toBe(false);
    expect(h.y + SIZE).toBeLessThanOrEqual(composer.top);
  });

  test('…and furniture off to one side is not a floor', () => {
    // A narrow box in the left margin must not hold the ball up on the
    // right, which is where it rests.
    const aside = { left: 0, right: 60, top: 300, bottom: 360 };
    const docks = obstaclesFor([dock, aside], SIZE);
    expect(homeFor(bounds, docks, SIZE, 0).y)
      .toBe(homeFor(bounds, [obstacleFor(dock, SIZE)], SIZE, 0).y);
  });
});

/**
 * Mark, 2026-11-28: "also let it go to where the user clicked on for the
 * navbar." A bar that balls itself because you pressed a tab should leave
 * the ball under that finger, not fly off to the corner.
 */
describe('homeFor, asked for a spot', () => {
  const bounds = { left: 12, right: 316, top: 60, bottom: 700 };

  test('IT LANDS WHERE IT WAS ASKED', () => {
    expect(homeFor(bounds, null, 62, 0, 150).x).toBe(150);
  });

  test('…and clamps to the bounds, so an edge press still lands on screen', () => {
    expect(homeFor(bounds, null, 62, 0, 0).x).toBe(12);
    expect(homeFor(bounds, null, 62, 0, 9999).x).toBe(316);
  });

  test('ASKED FOR NOTHING, it still goes to its corner', () => {
    expect(homeFor(bounds, null, 62, 0).x).toBe(316);
    expect(homeFor(bounds, null, 62, 0, undefined).x).toBe(316);
    expect(homeFor(bounds, null, 62, 0, NaN).x).toBe(316);
  });

  test('THE HEIGHT IS THE SAME WHEREVER IT LANDS — it still clears the dock', () => {
    const dock = [{ left: 0, right: 390, top: 640, bottom: 700 }];
    expect(homeFor(bounds, dock, 62, 0, 150).y)
      .toBe(homeFor(bounds, dock, 62, 0).y);
  });
});
