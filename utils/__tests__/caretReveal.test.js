import { CARET_AIR, caretScrollTarget, roomIsOutOfSight } from '../caretReveal';

// The test phone: a page 748 high under its bar, a keyboard and toolbar over the lowest 345.
const page = { viewH: 748, covered: 345 };
const line = (y) => ({ caretTop: y, caretBottom: y + 24 });

describe('the page moves only for a line that would be hidden', () => {
  test('a line in the open part: nothing moves', () => {
    expect(caretScrollTarget({ ...page, scrollY: 0, ...line(200) })).toBeNull();
    expect(caretScrollTarget({ ...page, scrollY: 900, ...line(1100) })).toBeNull();
  });

  test('a line the keyboard would cover comes up to just above it, no further', () => {
    const to = caretScrollTarget({ ...page, scrollY: 300, ...line(900) });
    // Its foot ends one breath above the covered part.
    expect(900 + 24 - to).toBe(748 - 345 - CARET_AIR);
    // The old way went to the end of the note, whatever line was pressed.
    expect(to).toBeLessThan(900);
  });

  test('a line above the page comes back down to the top', () => {
    expect(caretScrollTarget({ ...page, scrollY: 900, ...line(400) })).toBe(400 - CARET_AIR);
    expect(caretScrollTarget({ ...page, scrollY: 900, ...line(3) })).toBe(0);
  });

  test('the first line of a note at rest asks for nothing', () => {
    expect(caretScrollTarget({ ...page, scrollY: 0, ...line(4) })).toBeNull();
  });

  test('no measurements yet, no movement', () => {
    expect(caretScrollTarget({ ...page, scrollY: 0, caretTop: undefined, caretBottom: undefined })).toBeNull();
    expect(caretScrollTarget({ covered: 0, viewH: 0, scrollY: 0, ...line(10) })).toBeNull();
  });

  test('a line taller than the gap shows its top', () => {
    expect(caretScrollTarget({ viewH: 400, covered: 380, scrollY: 0, ...line(500) })).toBe(500 - CARET_AIR);
  });
});

describe('the room under the text goes when nobody can see it go', () => {
  // 1500 of text and room, 226 of which is only there for the keyboard.
  const c = { viewH: 748, contentH: 1500, shrinkBy: 226 };

  test('reading higher up: at once', () => {
    expect(roomIsOutOfSight({ ...c, scrollY: 0 })).toBe(true);
    expect(roomIsOutOfSight({ ...c, scrollY: 526 })).toBe(true);
  });

  test('at the end of the note: not yet, the page would drop by itself', () => {
    expect(roomIsOutOfSight({ ...c, scrollY: 600 })).toBe(false);
    expect(roomIsOutOfSight({ ...c, scrollY: 752 })).toBe(false);
  });

  test('a short note pushed up by the keyboard waits until it is back at its top', () => {
    expect(roomIsOutOfSight({ viewH: 748, contentH: 800, shrinkBy: 226, scrollY: 40 })).toBe(false);
    expect(roomIsOutOfSight({ viewH: 748, contentH: 800, shrinkBy: 226, scrollY: 0 })).toBe(true);
  });
});
