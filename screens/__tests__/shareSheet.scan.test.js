const fs = require('fs');
const path = require('path');

/**
 * ── THE SEND-TO-TURTLE SHEET IS A BOARD PICKER ─────────────────────────
 *
 * Mark, 2026-12-11, with a screenshot of Pinterest's save sheet beside ours:
 * "let the ui be more minimalist and simple, match Pinterest in simply having
 * a board picker, then depending on medium if it's just a link of some
 * article or similar (not strictly a video or audio link) just simply save it
 * on board as a note, with hyperlink and a save of quickview thumbnail … for
 * board search match Pinterest but give the backdrop a bit of a gradient but
 * do have the search and the index sidebar."
 *
 * A scan, because this screen is only ever rendered by the OS share extension
 * and nothing in the suite mounts it — so every rule below is one nobody
 * would notice breaking until it was in somebody's hand.
 */
const ROOT = path.resolve(__dirname, '..', '..');
const SRC = fs.readFileSync(path.join(ROOT, 'screens', 'ShareTargetScreen.jsx'), 'utf8');
const code = SRC.split('\n').filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).join('\n');

describe('a plain link', () => {
  test('RAISES NO MENU — the picker is the screen', () => {
    // An article got a row of three tiles above the picker, so the thing that
    // should be the whole interaction looked like one option of four — and
    // two of the three ("Download", "Audio") were wrong for an article.
    expect(code).toMatch(/const linkOnlyShare = \(!!url \|\| !!text\) && imageFiles\.length === 0/);
    expect(code).toMatch(/const showActionTiles = !linkOnlyShare/);
    expect(code).toMatch(/\{showActionTiles && \(/);
  });

  test('…but photos and media files KEEP theirs', () => {
    // The rule is not "fewer tiles", it is "no tile answering a question this
    // payload does not raise". For bytes, what to do with them is a real
    // question with no default to collapse to.
    expect(code).toMatch(/&& mediaFiles\.length === 0 && documentFiles\.length === 0/);
    // …and a VIDEO link keeps it too. A YouTube share is "url-only" as well,
    // and it is the one case where the menu is the whole point — this is the
    // hole the suite caught when the rule was first written without it.
    expect(code).toMatch(/&& !isMediaLink\(url\);/);
  });

  test('the save is the board tap, and the note carries the link', () => {
    // `enqueueShare` with the url is what the server turns into a note; its
    // thumbnail and description are patched by linkPreview.enrich at share
    // time (routes/notes). Nothing here fetches a preview itself.
    expect(code).toMatch(/enqueueShare\(\{ board, text, url, imageFiles \}\)/);
  });
});

describe('the board list', () => {
  test('is sorted A–Z, which is what makes an index an index', () => {
    expect(code).toMatch(/const unpinned = sortBoardsByName\(visibleBoards\.filter\(\(b\) => !b\.isPinned\)\);/);
    expect(code).toMatch(/const boardScrub = useMemo\(\(\) => boardLetterIndex\(unpinned\), \[unpinned\]\);/);
  });

  test('carries the SAME rail the photo grid and music vault use', () => {
    // Not a second implementation of a letter index. This one is top-down.
    expect(code).toMatch(/import TimelineScrubber from '\.\/TurtleScreen\/components\/TimelineScrubber';/);
    expect(code).toMatch(/<TimelineScrubber[\s\S]{0,400}?inverted=\{false\}/);
  });

  test('hides the rail while searching, and over a short list', () => {
    // A result set is already the answer to "find me this one"; an index over
    // it indexes nothing.
    expect(code).toMatch(/const showScrub = !matches && unpinned\.length >= SCRUB_MIN_BOARDS;/);
  });

  test('feeds the rail one shared-value job per frame, not two', () => {
    // `maxScroll` only moves on a relayout; writing it every frame posts a
    // second job to the UI thread to re-deliver a number it already had.
    expect(code).toMatch(/if \(maxScroll\.value !== next\) maxScroll\.value = next;/);
    const handler = code.slice(code.indexOf('const onListScroll'), code.indexOf('const onScrubJump'));
    expect(handler).not.toMatch(/\bset[A-Z]\w*\(/);   // no React work on a scroll frame
  });
});

describe('the backdrop', () => {
  test('is a gradient, and it is paint rather than a surface', () => {
    expect(code).toMatch(/<LinearGradient\s*\n\s*pointerEvents="none"/);
    // Both stops inside the theme's own surfaces: a sheet this plain reads as
    // unfinished on a flat field, and a lift big enough to notice becomes the
    // thing you look at instead of the boards.
    expect(code).toMatch(/colors=\{\[theme\.colors\.surface, theme\.colors\.background\]\}/);
    expect(code).toMatch(/style=\{StyleSheet\.absoluteFill\}/);
  });
});
