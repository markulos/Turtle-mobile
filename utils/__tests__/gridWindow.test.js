/**
 * Which rows of the photo grid are mounted, worked out from the scroll offset.
 *
 * Mark, 2026-12-26: "fix why scroll of all photos is not always 60 fps smooth
 * on drag scroll". The grid no longer asks a list library which rows are
 * near the screen: every row is the same height, so it is arithmetic. These
 * pin the things that arithmetic must never get wrong: the screen is always
 * covered, no two mounted rows share a slot, and a window that moves by one
 * row re-uses exactly one slot.
 */
import { slotCount, windowFor, slotOf, leadFor, viewableRows, overlapRows, isNearEnd } from '../gridWindow';

// An iPhone 13 at three columns: rows of 130, a screen of 700, 633 of overscan.
const phone = { viewport: 700, rowHeight: 130, overscan: 633 };

test('the slots are enough for the screen and the overscan both sides, and do not depend on the offset', () => {
  // (700 + 1266) / 130 = 15.1 rows, so 16, and one for the part row.
  expect(slotCount(phone)).toBe(17);
  expect(windowFor({ ...phone, rowCount: 5000, offset: 0 }).slots).toBe(17);
  expect(windowFor({ ...phone, rowCount: 5000, offset: 123456 }).slots).toBe(17);
  expect(slotCount({ viewport: 700, rowHeight: 0, overscan: 633 })).toBe(0);
});

test('THE SCREEN IS ALWAYS INSIDE THE WINDOW, at every offset, lead, stride and column count', () => {
  for (const rowHeight of [195, 130, 97.5, 78]) {
    const rowCount = 400;
    const body = rowCount * rowHeight;
    for (let offset = -200; offset < body + 400; offset += 37) {
      for (const leadRows of [-9, -2, 0, 3, 9]) {
        for (const [bodyTop, stride] of [[0, 1], [180, 1], [180, 2], [0, 3]]) {
          const w = windowFor({ ...phone, rowHeight, rowCount, offset, bodyTop, leadRows, stride });
          // The rows the screen actually shows, by brute force.
          const top = offset - bodyTop;
          const firstOn = Math.max(0, Math.floor(top / rowHeight));
          const lastOn = Math.min(rowCount - 1, Math.floor((top + phone.viewport - 0.001) / rowHeight));
          if (lastOn >= firstOn) {
            expect(w.first).toBeLessThanOrEqual(firstOn);
            expect(w.last).toBeGreaterThanOrEqual(lastOn);
          }
          expect(w.first).toBeGreaterThanOrEqual(0);
          expect(w.last).toBeLessThan(rowCount);
          expect(w.last - w.first + 1).toBeLessThanOrEqual(w.slots);
        }
      }
    }
  }
});

test('a lead keeps at least one row of overscan on the side being left', () => {
  const at = (leadRows) => windowFor({ ...phone, rowCount: 5000, offset: 13000, leadRows });
  // Screen top is row 100. Overscan is 4.87 rows, so the lead is held to 3.
  expect(at(0).first).toBe(95);
  expect(at(3).first).toBe(98);
  expect(at(50).first).toBe(98);
  expect(at(-50).first).toBe(92);
  expect(at(-50).last).toBeGreaterThanOrEqual(106);
});

test('NO TWO MOUNTED ROWS SHARE A SLOT, and moving one row re-uses exactly one slot', () => {
  const rowCount = 5000;
  let before = null;
  for (let offset = 2000; offset < 6000; offset += 130) {
    const w = windowFor({ ...phone, rowCount, offset });
    const slots = new Map();
    for (let r = w.first; r <= w.last; r += 1) slots.set(slotOf(r, w.slots), r);
    expect(slots.size).toBe(w.last - w.first + 1);
    if (before) {
      // One row went out at the top and one came in at the bottom...
      expect(w.first).toBe(before.first + 1);
      // ...and the one that came in took the slot of the one that went out.
      expect(slotOf(w.last, w.slots)).toBe(slotOf(before.first, w.slots));
      let moved = 0;
      for (const [slot, row] of slots) if (before.map.get(slot) !== row) moved += 1;
      expect(moved).toBe(1);
    }
    before = { first: w.first, map: slots };
  }
});

test('at a stride of two the window moves every second row, by two, and re-uses two slots', () => {
  const rowCount = 5000;
  const at = (offset) => windowFor({ ...phone, rowCount, offset, stride: 2 });
  expect(at(2000).slots).toBe(18);
  let moves = 0;
  let before = at(2000);
  for (let offset = 2000 + 13; offset < 6000; offset += 13) {
    const w = at(offset);
    expect(w.first % 2).toBe(0);
    if (w.first !== before.first) {
      moves += 1;
      expect(w.first).toBe(before.first + 2);
      // The two rows that came in took the slots of the two that went out.
      const came = [w.last - 1, w.last].map((r) => slotOf(r, w.slots)).sort();
      const went = [before.first, before.first + 1].map((r) => slotOf(r, w.slots)).sort();
      expect(came).toEqual(went);
    }
    before = w;
  }
  // 4000 points is 30.8 rows: fifteen moves, where a stride of one makes thirty.
  expect(moves).toBe(15);
});

test('a short library mounts what there is, and an empty one mounts nothing', () => {
  expect(windowFor({ ...phone, rowCount: 5, offset: 0 })).toEqual({ first: 0, last: 4, slots: 17 });
  expect(windowFor({ ...phone, rowCount: 5, offset: 900 })).toEqual({ first: 0, last: 4, slots: 17 });
  const none = windowFor({ ...phone, rowCount: 0, offset: 0 });
  expect(none.last).toBeLessThan(none.first);
});

test('the end of the library is mounted when the scroll is at the end', () => {
  const rowCount = 12089;
  const w = windowFor({ ...phone, rowCount, offset: rowCount * 130 - 700 });
  expect(w.last).toBe(rowCount - 1);
  expect(w.first).toBe(rowCount - 17);
});

test('the lead follows the speed in whole rows, and is sticky against jitter', () => {
  const lead = (velocity, current) => leadFor({ velocity, lookaheadMs: 100, rowHeight: 130, current });
  expect(lead(0, 0)).toBe(0);
  expect(lead(1, 0)).toBe(0);          // 100pt ahead: not a row yet
  expect(lead(3, 0)).toBe(2);          // 300pt ahead: two rows
  expect(lead(-3, 0)).toBe(-2);
  expect(lead(4.1, 2)).toBe(2);        // three rows wanted: one off, kept
  expect(lead(5.5, 2)).toBe(4);        // four wanted: two off, taken
  expect(lead(0.2, 2)).toBe(0);        // stopped: back to none
  expect(lead(1.5, 2)).toBe(2);        // slowing, one row wanted: kept
});

test('viewable rows are those at least 65% on screen', () => {
  const v = (offset, bodyTop = 0) => viewableRows({ offset, bodyTop, viewport: 700, rowHeight: 130, rowCount: 100 });
  // Screen shows 0..700: rows 0 to 4 whole, row 5 for 50 of 130.
  expect(v(0)).toEqual({ first: 0, last: 4 });
  // 45 points in: row 0 is 85 of 130 (65.4%) on, row 5 is 95 of 130 (73%) on.
  expect(v(45)).toEqual({ first: 0, last: 5 });
  // 50 points in: row 0 is 80 of 130 (61.5%) on.
  expect(v(50)).toEqual({ first: 1, last: 5 });
  // The rows start 180 into the content: at offset 180 it is the same screen as offset 0.
  expect(v(180, 180)).toEqual({ first: 0, last: 4 });
  const none = viewableRows({ offset: 0, viewport: 700, rowHeight: 130, rowCount: 0 });
  expect(none.last).toBeLessThan(none.first);
});

test('what two ranges share', () => {
  expect(overlapRows({ first: 3, last: 9 }, { first: 7, last: 12 })).toEqual({ first: 7, last: 9 });
  const none = overlapRows({ first: 3, last: 5 }, { first: 7, last: 12 });
  expect(none.last).toBeLessThan(none.first);
  expect(overlapRows({ first: 0, last: -1 }, { first: 0, last: 5 }).last).toBe(-1);
});

test('near the end by the list rule: within so many screens of the bottom', () => {
  const near = (offset) => isNearEnd({ offset, viewport: 700, contentHeight: 10000, threshold: 2.5 });
  expect(near(0)).toBe(false);
  expect(near(7549)).toBe(false);
  expect(near(7550)).toBe(true);     // 7550 + 700 = 10000 − 1750
  expect(near(9300)).toBe(true);
  expect(isNearEnd({ offset: 0, viewport: 0, contentHeight: 10000, threshold: 2.5 })).toBe(false);
});
