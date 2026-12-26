/**
 * How the photo grid felt, measured on the phone that felt it.
 *
 * Mark, 2026-12-26: "fix why scroll of all photos is not always 60 fps smooth
 * on drag scroll and also why loading isn't as quick as it could be."
 *
 * Neither half of that can be answered by reading code, and a screenshot
 * cannot see a dropped frame. So the grid reports four numbers through the
 * telemetry the app already has (services/perfTelemetry), each of them a
 * count of MILLISECONDS, because that is the one unit the pond's summary
 * ranks by:
 *
 *   grid:scroll     how long one stretch of scrolling lasted
 *   grid:ui_hitch   of that, the time lost to UI-thread frames that came late
 *   grid:js_hitch   the same for the JS thread, which is what leaves tiles
 *                   blank: a list cannot hand a cell its photo while JS is busy
 *   grid:page       wanted-to-landed time of one page of the library
 *   grid:thumb_net  url-to-painted time of a thumbnail that came over the
 *   grid:thumb_disk network, or off the disk cache (a sample of the cells)
 *   grid:first      gallery mounted to first real photos
 *
 * `meta` is never written: on the pond its presence means "this failed".
 *
 * A late frame costs what it overran by. One frame at 60 a second is 16.7ms;
 * anything over 20 is a frame somebody could see, and what it lost is the
 * part beyond the frame it should have been.
 */
export const FRAME_MS = 1000 / 60;
export const LATE_MS = 20;
// A scroll with no event for this long is over, whether or not the list said
// so: a jump made by the scrubber ends with no momentum event at all.
export const QUIET_MS = 400;
// Stretches shorter than this are a tap that moved, not a scroll.
export const MIN_SCROLL_MS = 250;

/** What a frame that took `dt` ms lost. A worklet: the UI-thread meter uses it. */
export function lateBy(dt) {
  'worklet';
  return dt > LATE_MS ? dt - FRAME_MS : 0;
}

/**
 * The meter for one list. `touch()` on every scroll event, `stop()` when the
 * list says it settled; it also stops itself once the events go quiet.
 *
 * It runs a frame loop on the JS thread ONLY while the list is moving, and
 * the UI-thread half is switched on and off with it (`setUiActive`), so a
 * still grid pays nothing.
 */
export function createScrollMeter({
  record,
  readUiHitch,
  resetUiHitch,
  setUiActive,
  requestFrame = (cb) => requestAnimationFrame(cb),
  cancelFrame = (id) => cancelAnimationFrame(id),
  now = () => Date.now(),
}) {
  let on = false;
  let startedAt = 0;
  let lastEventAt = 0;
  let lastFrameAt = 0;
  let jsHitch = 0;
  let frame = null;

  const finish = (send) => {
    if (!on) return;
    on = false;
    if (frame != null) { cancelFrame(frame); frame = null; }
    try { setUiActive(false); } catch { /* the list is gone */ }
    const lasted = lastEventAt - startedAt;
    if (!send || lasted < MIN_SCROLL_MS) return;
    let ui = 0;
    try { ui = Number(readUiHitch()) || 0; } catch { /* unreadable: say nothing about it */ }
    record('grid:scroll', lasted);
    record('grid:ui_hitch', ui);
    record('grid:js_hitch', jsHitch);
  };

  const tick = () => {
    frame = null;
    if (!on) return;
    const t = now();
    if (lastFrameAt) jsHitch += lateBy(t - lastFrameAt);
    lastFrameAt = t;
    if (t - lastEventAt > QUIET_MS) { finish(true); return; }
    frame = requestFrame(tick);
  };

  return {
    touch() {
      const t = now();
      lastEventAt = t;
      if (on) return;
      on = true;
      startedAt = t;
      lastFrameAt = 0;
      jsHitch = 0;
      try { resetUiHitch(); setUiActive(true); } catch { /* no UI half: JS still counts */ }
      frame = requestFrame(tick);
    },
    stop() { finish(true); },
    /** Unmount: stop the loop and say nothing. */
    drop() { finish(false); },
    get running() { return on; },
  };
}

/**
 * ── A PAGE THAT LANDS MID-FLING WAITS FOR THE FLING ─────────────────────
 *
 * A page of the library landing is the one piece of scroll-time state that
 * cannot move out of the gallery: it changes the list's data. Showing it
 * renders the gallery, and measured on the phone that is about a quarter of
 * a second of JS, which is a quarter of a second in which the list cannot
 * hand any cell its photo.
 *
 * While the grid is moving faster than three points a millisecond (three and
 * a half screens a second) a row is on screen for about forty milliseconds
 * and the page that just arrived is for somewhere the finger has already
 * left. So it is held, and shown the moment the grid slows down or stops.
 * Nothing is dropped: the page is in the cache either way.
 *
 * "Moving" has to be recent. A jump made with the scrubber is one enormous
 * step and then silence, and a speed read off that step would hold the pages
 * for the place it landed on for ever.
 */
export const FLYING_PX_PER_MS = 3;
export const FLYING_FRESH_MS = 120;

export function isFlying({ speed, lastEventAt, now }) {
  return speed > FLYING_PX_PER_MS && now - lastEventAt < FLYING_FRESH_MS;
}

/**
 * Which cells time their thumbnail. One in six: an `onLoad` handler is an
 * event from native to JS per image, and timing every tile would put that
 * cost on every tile to measure it.
 */
export function timesItsThumb(gridIndex) {
  return Number.isInteger(gridIndex) && gridIndex % 6 === 0;
}
