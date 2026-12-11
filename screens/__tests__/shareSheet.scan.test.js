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

/**
 * ── THE VIDEO QUESTION ─────────────────────────────────────────────────
 *
 * Mark, 2026-12-11: "keep it minimalist, and just some placeholder for the
 * motion graphics for the icon that will be next to the text (just do text
 * now …) just have a soundwave in the middle that is dividing the top half of
 * the screen from the bottom with the other button there which is just the
 * text."
 */
const CHOICE = fs.readFileSync(path.join(ROOT, 'screens', 'ShareMediaChoice.jsx'), 'utf8');
const WAVE = fs.readFileSync(path.join(ROOT, 'components', 'HalftoneWave.jsx'), 'utf8');
const choiceCode = CHOICE.split('\n').filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).join('\n');

describe('a video link asks before the sheet', () => {
  test('the question stands in FRONT of the picker, not inside it', () => {
    // Two halves and a wave is the whole screen; a header and a board list
    // under it would be three things to read before answering a yes/no.
    expect(code).toMatch(/const askMediaChoice = !mediaChoiceDone && isMediaLink\(url\)/);
    expect(code).toMatch(/if \(askMediaChoice\) \{[\s\S]{0,400}?<ShareMediaChoice/);
  });

  test('cancelling it drops to the board picker, not out of the share', () => {
    // The sheet behind it is still a perfectly good answer: file the link on
    // a board as a note.
    expect(code).toMatch(/onCancel=\{\(\) => setMediaChoiceDone\(true\)\}/);
    expect(code).not.toMatch(/onCancel=\{onDismiss\}/);
  });
});

describe('the chooser', () => {
  test('is TWO EQUAL HALVES, each its own button', () => {
    // flex rather than a measured height, so a notch, a focus bar or a
    // rotation never splits them unevenly.
    expect(choiceCode).toMatch(/half: \{ flex: 1, alignItems: 'center', justifyContent: 'center'/);
    // `\s` after the name, or <HalftoneWave counts as a third half.
    expect((choiceCode.match(/<Half\s/g) || []).length).toBe(2);
  });

  test('is text only, with the icon slot held open beside it', () => {
    // Held open rather than left out, so the words do not move when the
    // motion graphic arrives.
    expect(choiceCode).toMatch(/const ICON_SLOT = \d+;/);
    expect(choiceCode).toMatch(/iconSlot: \{ width: ICON_SLOT, height: ICON_SLOT \}/);
    // No icon, no tile, no card — the half IS the button.
    const half = choiceCode.slice(choiceCode.indexOf('function Half'), choiceCode.indexOf('export default'));
    expect(half).not.toMatch(/<Icon\b/);
  });

  test('the wave is on the seam and takes no layout space', () => {
    // A band that took space would make the two halves unequal, and
    // "centred vertically in each half" is the whole brief.
    expect(choiceCode).toMatch(/position: 'absolute', left: 0, right: 0/);
    expect(choiceCode).toMatch(/top: '50%', marginTop: -WAVE_H \/ 2/);
    expect(choiceCode).toMatch(/<HalftoneWave width=\{width\} height=\{WAVE_H\}/);
  });
});

describe('the wave itself', () => {
  test('is PATTERNS and PATHS, not a thousand circles', () => {
    // A halftone drawn literally is ~1,500 circles across a phone, twice
    // that once tiled for the loop. One circle per band, tiled by the
    // renderer, filling one path per band: six nodes, not three thousand.
    expect(WAVE).toMatch(/<Pattern[\s\S]{0,40}?key=\{band\.r\}/);
    expect(WAVE).toMatch(/id=\{`hwDots\$\{i\}`\}/);
    expect((WAVE.match(/<Circle/g) || []).length).toBe(1);
    expect((WAVE.match(/<Path /g) || []).length).toBe(1);
    // …and both are inside a map over the bands, so adding a step to the
    // ramp is one line in utils/halftoneWave rather than a new node here.
    expect((WAVE.match(/bands\.map\(/g) || []).length).toBe(2);
  });

  test('DITHERS by dot SIZE, which is the difference it was asked for', () => {
    // Mark, 2026-12-11: "make it look grainy/dithered". The first version
    // ramped OPACITY — that fades, but every dot stays the same dot, and it
    // reads as a photograph behind tracing paper rather than as print.
    expect(WAVE).toMatch(/r=\{band\.r\}/);
    expect(WAVE).not.toMatch(/<Mask|<LinearGradient/);
    // ONE pitch for every band, or the rows stop lining up and it reads as
    // several textures stacked instead of one ramp.
    expect(WAVE).toMatch(/const DOT_PITCH = \d+;/);
    expect((WAVE.match(/DOT_PITCH/g) || []).length).toBeGreaterThanOrEqual(4);
  });

  test('LOOPS BY DRIFTING exactly one tile, linearly', () => {
    // Any easing makes the loop point a change of speed, which is the seam
    // the tiling exists to remove.
    expect(WAVE).toMatch(/withTiming\(-tile, \{ duration: DRIFT_MS, easing: Easing\.linear \}\)/);
    expect(WAVE).toMatch(/withRepeat\(/);
    expect(WAVE).toMatch(/wavePath\(\{[\s\S]{0,40}?tiles: 2,/);
    // …and it is clipped, or the second tile shows outside the band.
    expect(WAVE).toMatch(/clip: \{ width: '100%', overflow: 'hidden' \}/);
  });

  test('it never redraws the path to animate', () => {
    // A new path string parsed natively 60×/s is exactly the cost the
    // pattern fill was chosen to avoid.
    const body = WAVE.slice(WAVE.indexOf('function HalftoneWave'));
    expect(body).toMatch(/const bands = useMemo\(/);
    expect(body).toMatch(/\[tile, height\]/);
  });
});

/**
 * ── THE TWO MARKS ──────────────────────────────────────────────────────
 *
 * Mark, 2026-12-11: "go with recommended" — one masked shape and one looping
 * transform each, rather than a frame sequence. A sprite sheet would be
 * another asset to re-export at every size, and it cannot take the theme ink.
 */
const GLYPH = fs.readFileSync(path.join(ROOT, 'components', 'ShareChoiceGlyph.jsx'), 'utf8');

describe('the choice glyphs', () => {
  test('are ONE object with two insides — the same link, kept two ways', () => {
    expect(GLYPH).toMatch(/borderRadius: size \/ 2/);
    expect(GLYPH).toMatch(/overflow: 'hidden'/);
  });

  test("the audio mark IS the divider's wave, not a second drawing of one", () => {
    // One idea seen twice, so the two can never drift apart.
    expect(GLYPH).toMatch(/import HalftoneWave from '\.\/HalftoneWave';/);
    expect(GLYPH).toMatch(/kind === 'audio' \? \(/);
    expect(GLYPH).toMatch(/<HalftoneWave width=\{size\} height=\{size\}/);
  });

  test('each loop is ONE linear transform, and no asset', () => {
    expect(GLYPH).toMatch(/withTiming\(size, \{ duration: SWEEP_MS, easing: Easing\.linear \}\)/);
    expect(GLYPH).toMatch(/withRepeat\(/);
    expect(GLYPH).not.toMatch(/require\(.*\.(png|gif|json)/);
  });

  test('…and they run at DIFFERENT rates, or they read as one mechanism', () => {
    const sweep = Number(/const SWEEP_MS = (\d+);/.exec(GLYPH)[1]);
    const motion = fs.readFileSync(path.join(ROOT, 'utils', 'halftoneWave.js'), 'utf8');
    const drift = Number(/const DRIFT_MS = (\d+);/.exec(motion)[1]);
    expect(sweep).not.toBe(drift);
  });

  test('both can be stood still, for reduce-motion and for a still render', () => {
    expect(GLYPH).toMatch(/animated = true/);
    expect(GLYPH).toMatch(/if \(!animated\) return undefined;/);
  });
});

/**
 * ── EVERY ONE OF THESE IS A BOARD ──────────────────────────────────────
 *
 * Mark, 2026-12-11: "would it be hard to unify the two even if it is just by
 * naming so that every album is also a board without making a duplicate but
 * not every board is an album just because these correspond to the media type
 * they have".
 *
 * Underneath they already ARE one thing: project, tag and album all store as
 * a tag string, which is why a link filed on any of them becomes the same
 * note. The split lived only in this list, where a second line said "Album"
 * or "Tag" and made one named group look like three sorts of destination.
 */
describe('one kind of destination', () => {
  test('a row is a NAME, with no kind under it', () => {
    expect(code).not.toMatch(/KIND_LABELS\[/);
    const row = code.slice(code.indexOf('const renderBoard'), code.indexOf('const renderCreateRow'));
    expect(row).not.toMatch(/styles\.boardKind/);
  });

  test('…and creating one makes a BOARD whichever way it is going', () => {
    expect(code).toMatch(/`New board · \$\{imageFiles\.length === 1/);
    expect(code).not.toMatch(/New album ·/);
  });

  /**
   * THE LINE THAT MUST NOT MOVE. The kind decides which server route a save
   * takes, and an album share and a tag share do not land in the same place.
   * Renaming what is on screen must never quietly change that.
   */
  test('the KIND still rides on the pick, untouched', () => {
    expect(code).toMatch(/const key = `\$\{b\.kind\}::\$\{b\.name\}`;/);
    expect(code).toMatch(/onPress=\{\(\) => pickBoard\(b\)\}/);
    expect(code).toMatch(/enqueueShare\(\{ board, text, url, imageFiles \}\)/);
    // The icon still reads the kind — what a board HOLDS is a fact about it,
    // and that is the half worth keeping on screen.
    expect(code).toMatch(/KIND_ICONS\[b\.kind\]/);
  });
});
