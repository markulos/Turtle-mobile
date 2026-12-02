import fs from 'fs';

/**
 * THE FOLDER PAGE'S BULK BAR FITS THE PHONE IT IS ON.
 *
 * The Media tab learned this once already and wrote it down
 * (selectionBarFits.scan.test.js): a bar whose keys carry a MINIMUM width is
 * as wide as its contents want, and the screen has no say. A minimum is a hard
 * floor — `flexShrink: 1` beside it reads as "shrink if you have to" and
 * cannot cross it.
 *
 * This bar was built with `minWidth: 56, flexShrink: 1` and four keys, which
 * fitted a 390pt phone with nothing to spare. Adding Pin was the fifth: it
 * pushed Cancel off the right edge, and on a 375 it took Delete with it.
 *
 * ─── Why a source scan ─────────────────────────────────────────────────────
 *
 * What regressed is LAYOUT, and jsdom has no widths to measure — a render test
 * cannot see an overflow even when the component mounts. What it CAN be held
 * to is the rule: every action flexes, none has a minimum width, and every
 * label is one line so a long one clips instead of pushing.
 */
const SRC = fs.readFileSync('screens/TurtleScreen/components/FilesVault/FolderPage.jsx', 'utf8');

/** The bar, from the select-mode guard to the end of its last action. */
const bar = (() => {
  const from = SRC.indexOf('{selectMode && (');
  if (from < 0) throw new Error('the bulk bar is gone — this scan is reading the wrong file');
  const to = SRC.indexOf("sheet?.kind === 'new'", from);
  if (to < 0) throw new Error('the bar’s end marker moved — re-anchor this scan');
  return SRC.slice(from, to);
})();

/** The style the keys are drawn from. */
const barBtn = (() => {
  const from = SRC.indexOf('barBtn: {');
  if (from < 0) throw new Error('barBtn is gone — the keys are laid out inline again');
  return SRC.slice(from, SRC.indexOf('\n', from));
})();

describe('it cannot be wider than the screen', () => {
  test('every key flexes', () => {
    expect(barBtn).toMatch(/flex: 1/);
  });

  /** The whole bug, in one assertion. */
  test('no key carries a minimum width', () => {
    expect(barBtn).not.toMatch(/minWidth/);
  });

  /** Height is the touch target and is never what runs out. */
  test('the 44pt touch target survives', () => {
    expect(barBtn).toMatch(/minHeight: 44/);
  });

  test('every label is one line, so a long one clips instead of pushing', () => {
    const labels = bar.match(/styles\.barLabel/g) || [];
    // Pin · Move · Tag · Delete · Cancel.
    expect(labels).toHaveLength(5);
    const oneLine = bar.match(/styles\.barLabel[^>]*numberOfLines=\{1\}/g) || [];
    expect(oneLine).toHaveLength(labels.length);
  });

  /** The count is the one child that does not flex — a number is as wide as
   *  it is — so it is the one that has to be allowed to shrink. */
  test('the count shrinks and stays on one line', () => {
    const count = SRC.slice(SRC.indexOf('barCount: {'), SRC.indexOf('\n', SRC.indexOf('barCount: {')));
    expect(count).toMatch(/flexShrink: 1/);
    expect(bar).toMatch(/styles\.barCount[^>]*numberOfLines=\{1\}/);
  });
});
