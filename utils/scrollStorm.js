/**
 * A list that will not stop scrolling, named.
 *
 * ── WHY THIS EXISTS ──────────────────────────────────────────────────────
 *
 * 2026-12-27, on the test phone: the app fell into a state where every scroll
 * on every page lost about 40% of its frames, and stayed there until it was
 * restarted. iOS filed its own CPU report for it (54% with nobody touching the
 * phone), and with React Native's symbols the report reads plainly:
 *
 *   JS thread    EventQueue::flushStateUpdates → UIManager::updateState →
 *                ShadowTree::commit → layout of the whole tree
 *   main thread  RCTMountingManager performTransaction → every scroll view
 *                re-walking its subviews, and
 *                -[RCTScrollViewComponentView _adjustForMaintainVisibleContentPosition]
 *                → setContentOffset:
 *
 * No JavaScript in it at all. A scroll view tells the view tree its offset on
 * EVERY scroll step (React Native 0.81 does this for any scroll, a finger's or
 * not), each of those is a full commit, and a list that keeps its place
 * (`maintainVisibleContentPosition`) corrects its offset after each commit —
 * which is another scroll step. Round and round, as fast as two threads can
 * hand each other the work.
 *
 * What the report cannot say is WHICH list. Four of them keep their place:
 * the planner's task list, the Turtle chat, a friend's chat and the Claude
 * console. Three call the function this makes from their own `onScroll`.
 *
 * NOT THE TURTLE CHAT, yet: its list lives in screens/TurtleScreen/index.jsx,
 * which on the live line carries someone's uncommitted work that a change to
 * the same file would not merge over. If the other three stay silent while
 * the slow state is on, the chat is the one left; hook `handleChatScroll`
 * there with `createScrollStorm('turtle-chat')` once that file is free.
 *
 * ── WHAT COUNTS ──────────────────────────────────────────────────────────
 *
 * Scroll events in every bucket, bucket after bucket, with no rest. A person
 * does that for a while and stops; the loop does it for as long as the app
 * lives. So the report carries the two things that tell them apart afterwards:
 * how far the offset swung in the bucket, and how long the run has lasted.
 * Twenty seconds of steady browsing will file a sample too, and that is fine:
 * a loop is the one that is still filing them ten minutes later.
 *
 * THE BAR IS LOW ON PURPOSE. In the loop the JS thread spends half its time
 * committing, so nobody knows how many scroll events reach it. A finger
 * dragging the planner on the test phone delivers forty to fifty a second
 * (measured 2026-12-28: 199, 251 and 245 events in a five-second bucket), but
 * that is a phone with nothing else to do. Eight a second is a list that is
 * moving.
 *
 * CORRECTION, for whoever reads the history: the commit that lowered the bar
 * (a8533a2) says the first version filed nothing on the phone. It had filed
 * every time; the script used to read the samples back only prints the keys
 * it knows. Read them with a query on `perf_samples` for `scroll_storm%`.
 *
 * It costs a comparison and two additions per scroll event, and it writes
 * nothing unless the thing it is looking for is happening.
 */
import { record as recordPerf } from '../services/perfTelemetry';

/** One bucket. */
export const BUCKET_MS = 5000;
/** Events in a bucket for it to count as busy: eight a second. */
export const STORM_EVENTS = 40;
/** Busy buckets in a row before it is called a storm: twenty seconds. */
export const STORM_BUCKETS = 4;
/** A storm that goes on is said again this often, not every bucket. */
export const REPORT_EVERY_MS = 60000;

/**
 * `name` is what the sample is filed under: `scroll_storm:<name>`.
 *
 * `events` moves the bar for a list that throttles its scroll events harder
 * than most.
 *
 * Returns `note(offset)`: call it from the list's `onScroll` with the offset
 * along the axis it scrolls.
 */
export function createScrollStorm(name, { events = STORM_EVENTS, record = recordPerf, now = Date.now } = {}) {
  let start = 0;
  let count = 0;
  let lo = 0;
  let hi = 0;
  let streak = 0;
  let lastReport = 0;

  return function note(offset) {
    const t = now();
    const at = Number.isFinite(offset) ? offset : 0;
    if (!start || t - start >= BUCKET_MS) {
      // The bucket closes on the first event past its end. One that arrives
      // much later closes a bucket that had a rest in it, which is not a storm
      // however busy its first seconds were.
      const unbroken = start && t - start < BUCKET_MS * 2;
      if (unbroken && count >= events) {
        streak += 1;
        if (streak >= STORM_BUCKETS && (!lastReport || t - lastReport >= REPORT_EVERY_MS)) {
          lastReport = t;
          record(
            `scroll_storm:${name}`,
            count,
            `span ${Math.round(hi - lo)} run ${Math.round((streak * BUCKET_MS) / 1000)}s`,
          );
        }
      } else {
        streak = 0;
      }
      start = t;
      count = 0;
      lo = at;
      hi = at;
    }
    count += 1;
    if (at < lo) lo = at;
    if (at > hi) hi = at;
  };
}
