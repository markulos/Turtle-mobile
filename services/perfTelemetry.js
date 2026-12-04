/**
 * Passive performance telemetry — the phone reports what actually felt slow,
 * so "why does the app lag" gets answered from data instead of memory.
 *
 * ── What it measures (nothing else) ──────────────────────────────────────
 *   api:<route>   every fetch to the pond's /api/*, wall-clock ms, with the
 *                 route normalized (ids/hashes collapsed to ':x') so "the
 *                 gallery endpoint is slow" aggregates instead of splintering
 *                 into one key per photo id.
 *   js_stall      event-loop stalls: a 500ms heartbeat that arrives late by
 *                 >100ms means SOMETHING blocked the JS thread that long —
 *                 the exact thing a user feels as a frozen gesture. The
 *                 overshoot is the sample. The beat spanning an AppState
 *                 change is dropped, because a backgrounded app's timer is
 *                 suspended and would otherwise report the length of the
 *                 user's lunch break as jank (see createStallGate).
 *   cold_start    module-load → first idle heartbeat, once per launch.
 *
 * ── Why it can never make things worse ───────────────────────────────────
 * Fire-and-forget: batches flush in the background (every 60s, and when the
 * app backgrounds); a failed flush DROPS the batch — telemetry never queues,
 * never retries, never competes with real traffic. The buffer is capped, the
 * report POST is excluded from its own measurement, and every handler is
 * wrapped so a telemetry bug cannot break a real request.
 *
 * ── Zero-touch integration ───────────────────────────────────────────────
 * Imported once from the app entry (index.js), BEFORE the app module graph:
 * it wraps global.fetch and learns the pond's origin by observing the first
 * /api/ call, so it needs no import from ServerContext (whose own auth
 * interceptor still runs and attaches the Bearer token to our flush POST —
 * the server ingests per-user under the normal auth gate).
 */
import { AppState, Platform } from 'react-native';

const MODULE_LOAD_AT = Date.now();
// Under jest the pure exports are the test surface; the live side effects
// (fetch wrap, heartbeat, flush timers, AppState listener) would hold the
// event loop open and hang every suite that transitively imports this file.
const IS_TEST = typeof process !== 'undefined' && !!(process.env && process.env.JEST_WORKER_ID);
const FLUSH_MS = 60 * 1000;
const HEARTBEAT_MS = 500;
const STALL_OVERSHOOT_MS = 100;
const BUFFER_CAP = 500;
const BATCH_CAP = 200;
const REPORT_PATH = '/api/perf/report';

const buffer = [];
let serverOrigin = '';    // learned from observed /api/ traffic
let coldStartSent = false;
let appVersion = '';
try {
  // Optional; present in Expo apps. Failing to resolve must cost nothing.
  // eslint-disable-next-line global-require
  const Constants = require('expo-constants').default;
  appVersion = (Constants?.expoConfig?.version) || '';
} catch { /* fine — version stays blank */ }

/** Collapse volatile path segments so routes aggregate. */
export function normalizeRouteKey(url) {
  try {
    const path = String(url).replace(/^[a-z]+:\/\/[^/]+/i, '').split('?')[0];
    const collapsed = path
      .split('/')
      .map((seg) => {
        if (!seg) return seg;
        // A file extension must not disguise an id: 0794…c.jpg is still an id.
        const stem = seg.replace(/\.\w{1,5}$/, '');
        if (/^\d{4,}$/.test(stem)) return ':x';                       // long numbers
        if (/^[0-9a-f-]{16,}$/i.test(stem)) return ':x';              // uuids/hashes
        if (/^(media|task|cs|csa|t)[-_][\w-]{6,}$/i.test(stem)) return ':x'; // app ids
        // share_1795359797931_5ygxheod and friends. Without this every
        // share a person creates becomes its OWN key for ever: nine of the
        // first 157 keys in prod were one share each, which both grows the
        // table without bound and splits one endpoint across as many rows
        // as there are shares — so a slow one hides in plain sight, too
        // thin anywhere to be noticed.
        if (/^[a-z]+_\d{6,}_[a-z0-9]+$/i.test(stem)) return ':x';
        if (seg.length > 40) return ':x';
        return seg;
      })
      .join('/');
    return `api:${collapsed}`.slice(0, 80);
  } catch {
    return 'api:(unparseable)';
  }
}

/**
 * ── WHERE THE APP WAS WHEN IT STALLED ───────────────────────────────────
 *
 * Mark, 2026-11-28, asking what the telemetry can tell us. The answer was:
 * less than it should. Two months of prod carried 7,313 `js_stall` samples
 * — the most actionable row in the table, p95 811ms and a worst case of
 * twenty-four seconds — and EVERY ONE of them had a null meta. We knew the
 * thread froze constantly and had no idea where.
 *
 * gestureProbe learned this exact lesson already, and its own comment says
 * so: thirteen freezes filed as plain "app" carried no hint of where to
 * even start reading, so the scope rides on every sample from there on. It
 * was never applied to the telemetry that actually ships to the pond — and
 * the probe is dev-only, so none of what it learned reaches prod at all.
 *
 * Fed from the one place that already knows: the navigator's own
 * onStateChange in App.js.
 */
let scope = null;

export function setScope(name) {
  scope = name || null;
}

/**
 * ── AND WHAT WAS HEAVY ON IT ───────────────────────────────────────────
 *
 * Mark, 2026-11-28: "check with the telemetry at what point does the
 * keyboard start to get laggy for the live log".
 *
 * It could not say. The screen tag answers WHERE and the duration
 * answers HOW BAD, and between them they still cannot answer AT WHAT
 * POINT — that needs the size of the thing being blamed, recorded
 * beside the stall it is suspected of causing.
 *
 * So a screen may name the one heavy thing it currently has mounted.
 * Deliberately a short free-form label rather than a number: the next
 * question of this kind will be about some other screen and some other
 * list, and a column called `lines` would not fit it.
 *
 * It rides only on `js_stall`, which is the only sample where "what was
 * on screen" is the question being asked.
 */
let load = null;

export function setLoad(label) {
  load = label || null;
}

/** `Turtle log:80`, or just the screen, or nothing at all. */
export function stallMeta() {
  return [scope, load].filter(Boolean).join(' ') || null;
}

export function record(k, ms, meta) {
  if (buffer.length >= BUFFER_CAP) buffer.shift(); // oldest sample pays
  buffer.push({ k, ms: Math.round(ms), at: Date.now(), ...(meta ? { meta } : {}) });
}

// Exported for tests only.
export const _internals = { buffer, get serverOrigin() { return serverOrigin; } };

// ── fetch wrapper ───────────────────────────────────────────────────────────
const suspension = createSuspensionFilter();
const origFetch = global.fetch;
if (!IS_TEST) global.fetch = (input, init) => {
  let url = '';
  try { url = typeof input === 'string' ? input : (input && input.url) || ''; } catch { /* opaque input */ }
  const isApi = url.includes('/api/');
  const isSelf = url.endsWith(REPORT_PATH);
  if (!isApi || isSelf) return origFetch(input, init);
  const t0 = Date.now();
  // Where this measurement STARTED. Compared on settle so a request that lived
  // across a suspension is discarded rather than reported as a multi-minute
  // call the pond never actually took that long over.
  const epoch = suspension.begin();
  return origFetch(input, init).then(
    (res) => {
      try {
        if (!serverOrigin) {
          const m = /^([a-z]+:\/\/[^/]+)\//i.exec(url);
          if (m) serverOrigin = m[1];
        }
        if (suspension.accept(epoch)) {
          record(normalizeRouteKey(url), Date.now() - t0, res.ok ? undefined : `http ${res.status}`);
        }
      } catch { /* telemetry must never break a request */ }
      return res;
    },
    (err) => {
      // Dropped on a spanned suspension too, and deliberately: a socket the OS
      // tore down while the app slept is not the pond failing, and counting it
      // as one puts a phantom in the owner's failure list.
      try {
        if (suspension.accept(epoch)) record(normalizeRouteKey(url), Date.now() - t0, 'network-error');
      } catch { /* ditto */ }
      throw err;
    },
  );
};

/**
 * Drops a fetch measurement that spanned a suspension.
 *
 * Same disease as createStallGate, different symptom. A request in flight when
 * the OS suspends the app is frozen with everything else, and `Date.now()` on
 * resume charges it the whole suspended interval. Worse, the AbortController
 * that would have timed it out is frozen too — so no client timeout of any
 * length can fire, and the measurement lands looking like an unbounded hang.
 *
 * The case that proved it, from prod on 2026-08-29:
 *
 *   11:07:06.315      66ms  api:/api/collab/bridge/update/status   healthy
 *                  202.6s   no samples at all — the app was suspended
 *   11:10:28.893  199,715ms js_stall                               resumed heartbeat
 *   11:10:29.010  200,168ms api:/api/collab/bridge/update/status   'network-error'
 *
 * One event, recorded twice: a 200-second poll that never ran for 200 seconds,
 * and a network error that was a dropped socket rather than an unhealthy pond.
 * It alone was 98% of that route's total time and dragged a route whose p95 is
 * 140ms to second place in the ranked pitfalls.
 *
 * An epoch counter rather than a flag, because unlike the heartbeat these
 * measurements overlap: several requests can be in flight across the same
 * transition, and each has to compare against where it STARTED.
 */
export function createSuspensionFilter() {
  let epoch = 0;
  return {
    noteAppStateChange() { epoch += 1; },
    /** Stamp taken when a request starts. */
    begin() { return epoch; },
    /** @returns {boolean} whether a measurement begun at `stamp` is trustworthy. */
    accept(stamp) { return stamp === epoch; },
  };
}

/**
 * Decides whether a late heartbeat is a STALL or just the app having been away.
 *
 * The heartbeat measures lateness, and a suspended app is infinitely late: the
 * OS stops the timer on background and the first beat after resume overshoots
 * by the whole time the phone was in a pocket. Nothing about that was a blocked
 * JS thread, but it is indistinguishable from one by lateness alone.
 *
 * It is not a rounding error. Over 2026-08-28..30 prod recorded 698 js_stall
 * samples with a p95 of 55.5 SECONDS and a max of 570,614ms — nine and a half
 * minutes, on a metric whose threshold is 100ms. That key's total was ~50x the
 * next worst, so it sat permanently at the top of the owner's ranked pitfalls
 * and pushed every real finding underneath it. The server's ingest cap is
 * 10 minutes (routes/perf.js), which is far too loose to catch this — and
 * should stay loose, since a real chat turn legitimately runs a minute.
 *
 * So the gate is a one-beat amnesty: ANY AppState transition makes the next
 * beat untrustworthy and it is dropped. Deliberately any transition and not
 * just background→active, because iOS 'inactive' (control centre, an incoming
 * call, the app switcher) also parks the thread without a background event,
 * and losing one 500ms sample costs nothing against a metric with hundreds.
 *
 * Exported and free of timers, AppState and module state so it can be tested
 * directly rather than through a fake clock.
 */
/**
 * A ceiling past which "stall" stops being a coherent claim.
 *
 * createStallGate below drops the beat spanning an AppState transition, which
 * is the right model and turned out not to be a complete one. In prod it took
 * suspension artifacts from 1.4 per launch to 0.93 — much better, not gone:
 * thirteen samples between 41s and 532s still landed in the three days after it
 * shipped. The gate can only fire if an AppState change is delivered, and the
 * ways that fails are not worth enumerating in a metric this simple — a device
 * sleeping, an OS suspension with no transition, or a Fast Refresh in the dev
 * client leaving a second heartbeat running against one gate.
 *
 * So the gate gets a backstop that needs no event at all. The threshold for a
 * stall is 100ms; a stall of thirty seconds is not jank a user sat through, it
 * is a thread that was not running. Nobody waits half a minute on a frozen app
 * — they kill it. Anything past this is discarded rather than clamped, because
 * a clamped value is a made-up one, and the p99 of samples we believe is 9.9s,
 * comfortably clear of the line.
 */
const STALL_CEILING_MS = 30_000;

export function createStallGate() {
  // Starts trusting: beat 1 never reaches here, because the cold_start branch
  // below returns first, and beat 2 onwards is a genuine 500ms interval.
  let suspect = false;
  return {
    /** Any AppState change at all — the next beat spans it and cannot be read. */
    noteAppStateChange() { suspect = true; },
    /** @returns {boolean} whether `overshoot` should be recorded as a stall. */
    accept(overshoot, threshold) {
      // The amnesty is spent whether or not this beat was late, so a quiet
      // return from background does not leave the gate armed indefinitely.
      if (suspect) { suspect = false; return false; }
      // The event-free backstop. Deliberately AFTER the amnesty so an absurd
      // beat still consumes it — otherwise a suspension that did deliver its
      // AppState change would leave the gate armed to swallow the next real
      // stall as well.
      if (overshoot > STALL_CEILING_MS) return false;
      return overshoot > threshold;
    },
  };
}

// ── heartbeat: stalls + cold start ──────────────────────────────────────────
const stallGate = createStallGate();
let lastBeat = Date.now();
// Belt and braces with the gate above: while the app is not ACTIVE the JS
// thread is not ours to measure — record nothing, and restart the clock on
// every state change (the gate's amnesty still covers the beat that spans it).
// Between them the 60 s … 570 s suspension samples that swamped the summary
// (p99 319 s while p50 was 221 ms) have no way in.
let appActive = AppState.currentState == null || AppState.currentState === 'active';
if (!IS_TEST) {
  const beat = () => {
    const now = Date.now();
    const overshoot = now - lastBeat - HEARTBEAT_MS;
    lastBeat = now;
    if (!coldStartSent) {
      coldStartSent = true;
      record('cold_start', now - MODULE_LOAD_AT);
      return; // the first interval includes module-eval time; not a stall
    }
    if (!appActive) return;
    // …tagged with the screen. A stall with no "where" is a number you
    // can only watch; with one it is a place to go and look.
    if (stallGate.accept(overshoot, STALL_OVERSHOOT_MS)) record('js_stall', overshoot, stallMeta());
  };
  // The heartbeat measures the JS thread while the app is in FRONT, and it
  // already recorded nothing otherwise — but it still woke the thread twice a
  // second to find that out, for as long as background audio kept JS alive.
  // So the clock itself stops when the app leaves and starts when it returns.
  // The cold-start sample is the exception: it is owed once, so the first
  // interval runs whatever the state.
  let heartbeat = setInterval(beat, HEARTBEAT_MS);
  AppState.addEventListener('change', (s) => {
    appActive = s === 'active';
    lastBeat = Date.now();
    if (appActive && !heartbeat) {
      heartbeat = setInterval(beat, HEARTBEAT_MS);
    } else if (!appActive && heartbeat && coldStartSent) {
      clearInterval(heartbeat);
      heartbeat = null;
    }
  });
}

// ── flush ───────────────────────────────────────────────────────────────────
// Through global.fetch DELIBERATELY: this module loads first, so ServerContext's
// auth interceptor patches OVER our wrapper — at flush time global.fetch is
// interceptor→ours→native, which attaches the Bearer token and then skips our
// own POST via the isSelf guard. The server ingests per-user, normally authed.
async function flush() {
  if (!buffer.length || !serverOrigin) return;
  const samples = buffer.splice(0, BATCH_CAP);
  try {
    await global.fetch(`${serverOrigin}${REPORT_PATH}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ platform: Platform.OS, appVersion, samples }),
    });
  } catch { /* dropped — telemetry never retries */ }
}

if (!IS_TEST) {
  setInterval(flush, FLUSH_MS);
  AppState.addEventListener('change', (s) => {
    // Before the flush, and for EVERY state — the gate has to hear about the
    // return to 'active' as much as the departure from it, since the beat that
    // spans a resume is the one carrying the whole suspended interval.
    stallGate.noteAppStateChange();
    suspension.noteAppStateChange();
    if (s === 'background' || s === 'inactive') flush();
  });
}
