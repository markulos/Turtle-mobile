/**
 * The viewer's pinch, pinned at the source. These read the files, because what
 * they guard is WIRING inside worklets, which jest's Reanimated mock does not
 * run: a unit test of the maths passes while the gesture still jumps.
 *
 * See utils/__tests__/viewerGestureMath.test.js, "the finger left over after a
 * pinch", for what went wrong.
 */
const fs = require('fs');
const path = require('path');

const read = (rel) => fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');
const stage = read('ViewerStage.jsx');
const shell = read('PhotoViewer.jsx');
const block = (src, from, to) => { const a = src.indexOf(from); const b = src.indexOf(to, a + 1); return a < 0 || b < 0 ? '' : src.slice(a, b); };

describe('the viewer pinch', () => {
  const pinch = block(stage, 'const pinch = Gesture.Pinch()', 'const doubleTap');
  const pan = block(stage, 'const pan = Gesture.Pan()', 'const pinch = Gesture.Pinch()');

  test('a pinch marks the touch, so the finger it leaves behind is known for what it is', () => {
    expect(pinch).toMatch(/afterPinch\.value = true/);
  });
  test('a finger coming down alone clears that mark', () => {
    expect(pan).toMatch(/\.onTouchesDown\(/);
    expect(pan).toMatch(/numberOfTouches === 1\)\s*afterPinch\.value = false/);
  });
  test('the leftover finger counts its travel from where it took over, not from where the pinch began', () => {
    expect(pan).toMatch(/panZeroX\.value = /);
    expect(pan).toMatch(/e\.translationX - panZeroX\.value/);
    expect(pan).toMatch(/e\.translationY - panZeroY\.value/);
  });
  test('the pan tells lockMode it is the leftover finger', () => {
    expect(pan).toMatch(/afterPinch: panLeftover\.value/);
  });
  test('the mark cannot outlive its pinch by more than a moment (swiping must never go dead)', () => {
    expect(stage).toMatch(/const LEFTOVER_MS = \d+;/);
    expect(pinch).toMatch(/\.onFinalize\(\(\) => \{[\s\S]*?pinchEndedAt\.value = Date\.now\(\)/);
    expect(pan).toMatch(/Date\.now\(\) - pinchEndedAt\.value < LEFTOVER_MS/);
  });
  test('a pinch reading with fewer than two fingers moves nothing', () => {
    expect(pinch).toMatch(/numberOfPointers < 2\) return/);
  });
  test('the single finger stays the only pan (two fingers are the pinch)', () => {
    expect(pan).toMatch(/\.maxPointers\(1\)/);
  });
  test('a video can be zoomed like a photo', () => {
    expect(shell).not.toMatch(/zoomEnabled\.value = activeItem\.type === 'video' \? 0 : 1/);
    expect(shell).toMatch(/sv\.zoomEnabled\.value = 1/);
  });
});
