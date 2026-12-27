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
 *   grid:ui_worst   the longest single frame in a stretch that lost any, and
 *   grid:ui_worst_at  how far into the stretch it came (and js_ the same):
 *                   one long freeze and thirty slightly late frames lose the
 *                   same time and are not the same problem
 *   grid:render:<x> what one render of the whole gallery cost, by what
 *                   changed to cause it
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
// How soon after a late JS frame a scroll event has to arrive for that frame
// to be the scroll's (see the meter's tick).
export const CONFIRM_MS = 50;
// Stretches shorter than this are a tap that moved, not a scroll.
export const MIN_SCROLL_MS = 250;

/**
 * ── THE PROBE: WHERE THE JS TIME GOES ───────────────────────────────────
 *
 * The meter says THAT frames are late. On the phone, a slow drag at the
 * newest photos loses 0.2% of its JS frames and the same drag after a few
 * fast flings loses 16%, a second time over the same rows too, and nothing
 * in the code says why. So while GRID_PROBE is on, each stretch also reports
 * (as grid:probe:<name>) counts and times of the things that run per scroll
 * step: tiles rendered and the time inside them, items the list asked for,
 * time in the scroll handler and its helpers, how many tiles are mounted,
 * and what the garbage collector did.
 *
 * These are counts as well as milliseconds, which the pond's summary is not
 * built for. It is a switch for an investigation, not something to leave on.
 *
 * OFF. What it found (iPhone 13, 2026-12-26): no single culprit. Every step
 * of a scroll has the list render and measure its mounted slots, and that
 * plus the tree under each tile is where the JS goes, about half a megabyte
 * of throwaway heap a step, 65MB in a six second drag. The tile's own code
 * is 0.03ms and this screen's scroll handler 25ms per six seconds. Turn it
 * on again to check a change against those numbers; read it on the pond with
 * grid-probe.js.
 */
export const GRID_PROBE = true;
// The heap marks below read the engine's counters at every mark, which costs
// time of its own. Off while the probe is being used to measure TIME.
const GRID_PROBE_BYTES = false;
const probeSums = Object.create(null);
const probeGauges = Object.create(null);
const clock = () => {
  const p = global.performance;
  return p && typeof p.now === 'function' ? p.now() : Date.now();
};
export function probeNow() { return GRID_PROBE ? clock() : 0; }
export function probeAdd(name, n = 1) {
  if (GRID_PROBE) probeSums[name] = (probeSums[name] || 0) + n;
}
/** A level rather than a running total: how many tiles are mounted, say. */
export function probeGauge(name, delta) {
  if (GRID_PROBE) probeGauges[name] = (probeGauges[name] || 0) + delta;
}
function vmStats() {
  try {
    const h = global.HermesInternal;
    const s = h && typeof h.getInstrumentedStats === 'function' ? h.getInstrumentedStats() : null;
    if (!s) return null;
    return {
      gcs: Number(s.js_numGCs) || 0,
      gcTime: Number(s.js_gcTime) || 0,
      allocated: Number(s.js_totalAllocatedBytes) || 0,
      heap: Number(s.js_heapSize) || 0,
    };
  } catch { return null; }
}
let probeVmAtStart = null;
/**
 * WHICH LAYER ALLOCATES. The first reading: deep in the library a scroll
 * allocates about 10MB of JS heap a second, roughly 264KB per tile brought
 * in (one copy of a library-sized array), and none of the TIME is in the
 * tile's own code or the scroll handler. So the heap counter is read at
 * named points, and the bytes allocated between one mark and the next are
 * booked to the earlier one (grid:probe:a_<mark>, in KB):
 *
 *   a_frame        after a frame callback: the list's own scroll handling, up to…
 *   a_key          …its first key lookup, through the rest of its handler
 *   a_scroll       this screen's scroll handler
 *   a_after_scroll after it: the list rendering, up to its first item
 *   a_item         the list asking for an item, up to the tile
 *   a_cell         the tile's own render
 *   a_after_cell   after a tile: the next item, or the commit
 *   a_tile_laid    after the tiles are laid out: the list measuring them
 *   a_view         the viewability callback
 *
 * Reading the counter allocates too; a_self_b is what one read costs, and
 * marks is how many there were. Nothing on screen changes.
 */
let probeOn = false;
let markTag = null;
let markBytes = 0;
function allocatedNow() {
  try {
    const s = global.HermesInternal.getInstrumentedStats();
    const b = Number(s.js_totalAllocatedBytes);
    return Number.isFinite(b) ? b : -1;
  } catch { return -1; }
}
export function probeMark(tag) {
  if (!GRID_PROBE || !GRID_PROBE_BYTES || !probeOn) return;
  const b = allocatedNow();
  if (b < 0) return;
  if (markTag != null) {
    const k = `a_${markTag}`;
    probeSums[k] = (probeSums[k] || 0) + (b - markBytes) / 1024;
  }
  markTag = tag;
  markBytes = b;
  probeSums.marks = (probeSums.marks || 0) + 1;
}
/** The list looks keys up hundreds of times a pass; only the first of a run is a mark. */
export function probeKeyMark() {
  if (!GRID_PROBE || !probeOn) return;
  probeSums.keys = (probeSums.keys || 0) + 1;
  if (markTag !== 'key') probeMark('key');
}
/**
 * ── ONE PASS OF THE LIST, TIMED IN THREE PARTS ──────────────────────────
 *
 * Handing the list rows instead of photos cut its slots to a third and moved
 * the late JS frames only a little (iPhone 13, 2026-12-26: slow drag 15.8%
 * to 13.1%, fast fling 26.0% to 25.1%). So the cost of a scroll step is not
 * mostly per slot. What it IS decides what to build next, and three points
 * of a pass can be seen from this side of the library:
 *
 *   the first key lookup   the list has noticed the window moved (its scroll
 *                          handler; it looks keys up to re-deal its slots)
 *   the first row asked for   React is rendering the list, and has got as
 *                          far as this screen's rows
 *   the first row laid out   React has committed: rows and tiles rendered,
 *                          the native tree changed and laid out
 *   …and an immediate set at that moment, which runs when the thread is next
 *   free: after the list has measured its slots and rendered them again.
 *
 * So `pre` is the list getting to our rows, `render` is rows and tiles and
 * the commit, `post` is the list measuring afterwards. Each is summed by how
 * many rows the pass brought in (p1_, p2_, p3_, p4_ = four or more): the part
 * that grows with rows is the tiles', the part that does not is the list's.
 * A grid built for this job would have almost no `pre` and no `post`.
 */
let passKeyAt = 0;
let passItemAt = 0;
let passLaidAt = 0;
let passRows = 0;
function passEnd() {
  const end = clock();
  const b = `p${Math.min(4, Math.max(1, passRows))}`;
  if (probeOn && passItemAt > 0 && passLaidAt >= passItemAt) {
    probeSums[`${b}_n`] = (probeSums[`${b}_n`] || 0) + 1;
    // A lookup long before the render is some other pass's: not counted.
    const pre = passKeyAt > 0 ? passItemAt - passKeyAt : 0;
    if (pre > 0 && pre < 200) probeSums[`${b}_pre`] = (probeSums[`${b}_pre`] || 0) + pre;
    probeSums[`${b}_render`] = (probeSums[`${b}_render`] || 0) + (passLaidAt - passItemAt);
    probeSums[`${b}_post`] = (probeSums[`${b}_post`] || 0) + (end - passLaidAt);
  }
  passKeyAt = 0; passItemAt = 0; passLaidAt = 0; passRows = 0;
}
/** The list looked a key up. The first of a pass is where the pass began. */
export function probePassKey() {
  if (!GRID_PROBE || !probeOn) return;
  if (passKeyAt === 0 && passItemAt === 0) passKeyAt = clock();
}
/** The list asked for a row. */
export function probePassItem() {
  if (!GRID_PROBE || !probeOn) return;
  if (passItemAt === 0) passItemAt = clock();
  passRows += 1;
}
/** A row was laid out: the commit is done. */
export function probePassLaid() {
  if (!GRID_PROBE || !probeOn) return;
  if (passItemAt === 0 || passLaidAt !== 0) return;
  passLaidAt = clock();
  setImmediate(passEnd);
}

function probeBegin() {
  if (!GRID_PROBE) return;
  for (const k in probeSums) probeSums[k] = 0;
  probeVmAtStart = vmStats();
  const a = allocatedNow();
  const b = allocatedNow();
  probeSums.a_self_b = a >= 0 && b >= 0 ? b - a : 0;
  markTag = null;
  passKeyAt = 0; passItemAt = 0; passLaidAt = 0; passRows = 0;
  probeOn = true;
}
function probeReport(record) {
  if (!GRID_PROBE) return;
  probeOn = false;
  markTag = null;
  for (const k in probeSums) record(`grid:probe:${k}`, probeSums[k]);
  for (const k in probeGauges) record(`grid:probe:${k}`, Math.max(0, probeGauges[k]));
  const a = probeVmAtStart;
  const b = vmStats();
  if (a && b) {
    record('grid:probe:gc_n', Math.max(0, b.gcs - a.gcs));
    // Hermes reports seconds; anything that large already is milliseconds.
    const gc = Math.max(0, b.gcTime - a.gcTime);
    record('grid:probe:gc_ms', gc < 1000 ? gc * 1000 : gc);
    record('grid:probe:alloc_kb', Math.max(0, (b.allocated - a.allocated) / 1024));
    record('grid:probe:heap_mb', b.heap / (1024 * 1024));
  }
}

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
  readUiWorst = () => null,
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
  let jsWorst = 0;
  let jsWorstAt = 0;
  // A late frame that has not yet been shown to belong to the scroll. See tick.
  let late = null;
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
    probeAdd('frames', 0);
    probeReport(record);
    // Only for a stretch that lost something: a smooth one has no worst frame.
    if (ui > 0) {
      let w = null;
      try { w = readUiWorst(); } catch { /* unreadable */ }
      if (w && w.worst > 0) {
        record('grid:ui_worst', w.worst);
        record('grid:ui_worst_at', Math.max(0, Number(w.at) || 0));
      }
    }
    if (jsHitch > 0) {
      record('grid:js_worst', jsWorst);
      record('grid:js_worst_at', jsWorstAt);
    }
  };

  const tick = () => {
    frame = null;
    if (!on) return;
    const t = now();
    // A LATE FRAME COUNTS ONLY IF THE SCROLL WENT ON AFTER IT. When the grid
    // simply stops, this loop idles until the quiet is long enough to call
    // it over, and whatever JS does in that wait (the gallery catching up,
    // a preview starting) is not time lost from a scroll. A stall DURING a
    // scroll is followed at once by the scroll events it held up, so a late
    // frame is kept aside here and counted by the next `touch()`.
    if (late && t - late.seenAt > CONFIRM_MS) late = null;
    probeAdd('frames');
    probeMark('frame');
    if (lastFrameAt) {
      const dt = t - lastFrameAt;
      // How late the late ones are: one frame over, two, or more.
      if (GRID_PROBE && dt > LATE_MS) probeAdd(dt < 38 ? 'late_1' : dt < 55 ? 'late_2' : 'late_3');
      if (dt > LATE_MS) {
        late = {
          lost: (late ? late.lost : 0) + lateBy(dt),
          worst: late && late.worst > dt ? late.worst : dt,
          at: late && late.worst > dt ? late.at : Math.max(0, lastFrameAt - startedAt),
          seenAt: t,
        };
      }
    }
    lastFrameAt = t;
    if (t - lastEventAt > QUIET_MS) { finish(true); return; }
    frame = requestFrame(tick);
  };

  return {
    touch() {
      const t = now();
      lastEventAt = t;
      if (on && late) {
        if (t - late.seenAt <= CONFIRM_MS) {
          jsHitch += late.lost;
          if (late.worst > jsWorst) { jsWorst = late.worst; jsWorstAt = late.at; }
        }
        late = null;
      }
      if (on) return;
      on = true;
      startedAt = t;
      lastFrameAt = 0;
      jsHitch = 0;
      jsWorst = 0;
      jsWorstAt = 0;
      late = null;
      probeBegin();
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
 * ── THE GALLERY DOES NOT RENDER WHILE THE GRID IS MOVING ────────────────
 *
 * A page of the library landing is the one piece of scroll-time state that
 * cannot simply move out of the gallery: it changes the list's data, and the
 * gallery owns the list. Measured on the phone (grid:render), one render of
 * the gallery is about 237 milliseconds of JS, in which the list cannot hand
 * any cell its photo. Holding it back only while the grid was FLYING was not
 * enough: the page then landed in the fling's slow-down, which is exactly
 * where the eye is back on the tiles.
 *
 * So the two things a landing does are split. The photos go straight to the
 * cells that are waiting for them (a live map the cells read, see
 * utils/liveValue and `landedEntries` in utils/virtualSlots): no gallery
 * render, nothing held, tiles fill as their page arrives even mid-fling. The
 * gallery's own data catches up once the grid has been still for a moment,
 * which is when a quarter of a second of JS costs nobody a frame.
 *
 * "Still" is measured from the last scroll event rather than taken from the
 * list's settle callback, because a jump made with the scrubber ends with no
 * settle at all.
 */
// A quarter of a second: longer than the gap between two flings in a row. The
// list calls a fling "ended" the moment the next finger lands on it, and a
// gallery render started then is 237ms of JS at the start of the next fling
// (seen on the phone, in rapid flings: one render per touch).
export const STILL_AFTER_MS = 250;

export function isMoving({ lastEventAt, now }) {
  return lastEventAt > 0 && now - lastEventAt < STILL_AFTER_MS;
}

/**
 * Which cells time their thumbnail. One in six: an `onLoad` handler is an
 * event from native to JS per image, and timing every tile would put that
 * cost on every tile to measure it.
 */
export function timesItsThumb(gridIndex) {
  return Number.isInteger(gridIndex) && gridIndex % 6 === 0;
}
