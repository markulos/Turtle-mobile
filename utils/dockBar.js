import { createLiveValue } from './liveValue';

/**
 * THE MUSIC BAR OVER THE DOCK: its size, and when it gets out of the way.
 *
 * Mark, 2026-12-31: "make currently playing by default a bottom bar for music
 * that sits right above the dock navbar and collapses on scroll up". It is
 * drawn by components/MusicDockBar inside the dock's own layer. Pages never
 * place themselves around it: they ask `useDockInset` (utils/focusChromeShare)
 * for the room at the bottom, which has the bar in it whenever the bar is there.
 */
export const DOCK_BAR_H = 54;
/** Between the bar and the dock under it. */
export const DOCK_BAR_GAP = 6;
/** What a page has to leave for it, on top of the dock's own room. */
export const DOCK_BAR_ROOM = DOCK_BAR_H + DOCK_BAR_GAP;
/** What is left showing while it is collapsed: one line with the song's name. */
export const DOCK_BAR_LIP = 24;

/**
 * Collapsed or not. A live value, because it changes while a list is moving
 * and only the bar is interested (utils/liveValue).
 */
export const barTucked = createLiveValue(false);

/** Out again: another page, or the lip was tapped. */
export const bringBarOut = () => barTucked.set(false);

/** How far a list goes the other way before the bar believes it. */
export const TUCK_AFTER = 14;
export const SHOW_AFTER = 8;

/**
 * Give this a list's scroll events and it decides. Going into a page collapses
 * the bar; the first real move back, or reaching the end, brings it out.
 *
 * It follows the OFFSET, not the finger, so the photo grid (which is drawn
 * upside down, newest at the bottom) behaves like every other page: going away
 * from where it opened is going in.
 *
 * What is not somebody scrolling is left out: rows being measured (the content
 * changes height and the offset with it), another list speaking for the first
 * time, a jump of more than a screen, and the rubber band at either end.
 */
export function createBarScroll(tucked = barTucked) {
  let last = 0;
  let size = 0;
  let turn = 0;   // the furthest it has been the other way since it last changed
  return (e) => {
    const n = e?.nativeEvent;
    const at = n?.contentOffset?.y;
    if (typeof at !== 'number') return;
    const content = n.contentSize?.height || 0;
    const view = n.layoutMeasurement?.height || 0;
    const end = Math.max(0, content - view);
    const y = Math.min(end, Math.max(0, at));
    const moved = y - last;
    last = y;
    if (content !== size || Math.abs(moved) > view) {
      size = content;
      turn += moved;
      return;
    }
    if (tucked.get()) {
      turn = Math.max(turn, y);
      if (turn - y > SHOW_AFTER || y >= end - 1) { turn = y; tucked.set(false); }
    } else {
      turn = Math.min(turn, y);
      if (y - turn > TUCK_AFTER && y < end - DOCK_BAR_ROOM) { turn = y; tucked.set(true); }
    }
  };
}

/** The one every list in the app gives its scroll to. */
export const noteBarScroll = createBarScroll();

/** For a list that already has something to do on scroll. */
export const andBarScroll = (own) => (e) => { noteBarScroll(e); own?.(e); };

/**
 * The room the bar has at this moment, for what floats over the whole app and
 * so cannot read the pages' own (the upload and download pills). Written by
 * components/FocusChrome.
 */
export const dockBarRoom = createLiveValue(0);
