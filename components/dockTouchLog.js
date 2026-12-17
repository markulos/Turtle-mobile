/**
 * dockTouchLog - the last dock touches, step by step, for Settings > Navigation.
 *
 * Mark, 2026-12-16, after three fixes that each passed every synthetic tap on
 * the test phone: "the navbar bug still exists [...] It just does not change
 * on first click of tab". Hundreds of scripted taps register; his fingers do
 * not always. So the dock writes down what each real touch was and what
 * became of it, and the readout shows it, instead of a fourth guess.
 *
 * A fixed ring of plain strings in module memory. One push per step of a
 * touch (a handful per tap), nothing persisted, nothing rendered unless the
 * readout is open.
 */
const MAX = 120;
let lines = [];
let last = 0;
const listeners = new Set();

const fmt = (v) => {
  if (typeof v === 'number') return Number.isInteger(v) ? String(v) : v.toFixed(0);
  return String(v);
};

/** `kind` then up to six short values. Never throws. */
export function logDock(kind, a, b, c, d, e, f) {
  try {
    const now = Date.now();
    const gap = last ? now - last : 0;
    last = now;
    const rest = [a, b, c, d, e, f].filter((v) => v !== undefined).map(fmt).join(' ');
    lines.push(`+${gap} ${kind} ${rest}`.trim());
    if (lines.length > MAX) lines = lines.slice(lines.length - MAX);
    listeners.forEach((fn) => { try { fn(); } catch { /* the readout only */ } });
  } catch {
    // A log that cannot be written must not take the dock down with it.
  }
}

export const getDockTouchLog = () => lines;

export const onDockTouchLog = (fn) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};

/** Test seam. */
export const _resetDockTouchLog = () => { lines = []; last = 0; };
