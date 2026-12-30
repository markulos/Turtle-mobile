/**
 * What the player's line draws for a playhead, and whether it is any different
 * from what it is already drawing.
 *
 * The player is read twice a second. The clocks change once a second, and on a
 * long track the line moves a tenth of a point in that time, so most readings
 * change nothing on screen; each one handed on was still a commit of the whole
 * view tree, over whatever page was being scrolled. The SAME object back means
 * there is nothing to draw.
 */

/** Finer than a physical pixel on any line this is drawn on. */
export const LINE_STEPS = 1500;

export function playheadReport(last, position, duration, clock) {
  const d = Number(duration) || 0;
  const p = Number(position) || 0;
  const raw = d > 0 ? Math.min(1, Math.max(0, p / d)) : 0;
  const f = Math.round(raw * LINE_STEPS) / LINE_STEPS;
  const label = clock(p);
  // Both clocks count from the same whole second, so they turn TOGETHER. Taken
  // from the exact position they turn half a second apart, and every reading
  // changes one of them.
  const left = d > 0 ? `-${clock(Math.floor(d) - Math.floor(Math.max(0, p)))}` : '';
  if (last && last.f === f && last.label === label && last.left === left) return last;
  return { f, label, left };
}
