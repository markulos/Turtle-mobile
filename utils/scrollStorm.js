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
 * Scroll events arriving thick and fast for bucket after bucket with no rest.
 * A person does that for a few seconds and stops; the loop does it for as long
 * as the app lives. The report carries how far the offset swung in the bucket,
 * because that tells the two apart afterwards: a loop twitches by a point or
 * two, a finger travels.
 *
 * It costs a comparison and two additions per scroll event, and it writes
 * nothing unless the thing it is looking for is happening.
 */
import { record as recordPerf } from '../services/perfTelemetry';

/** One bucket. */
export const BUCKET_MS = 5000;
/** Events in a bucket for it to count as busy: thirty a second. */
export const STORM_EVENTS = 150;
/** Busy buckets in a row before it is called a storm: fifteen seconds. */
export const STORM_BUCKETS = 3;
/** A storm that goes on is said again this often, not every bucket. */
export const REPORT_EVERY_MS = 60000;

/**
 * `name` is what the sample is filed under: `scroll_storm:<name>`.
 *
 * `events` lowers the bar for a list that throttles its scroll events (the
 * Claude console sends one every 64 ms, so it can never reach thirty a second).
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
          record(`scroll_storm:${name}`, count, `span ${Math.round(hi - lo)}`);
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
