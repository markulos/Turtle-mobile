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
  /**
   * Mark, 2026-12-12: "always prompt first what to download as, video or
   * audio or just link."
   *
   * The host list that used to decide WHETHER to ask is gone. It guarded
   * against a menu in front of an article — but the menu has an answer for
   * an article now ("Just the link") and no longer finishes the share, so
   * there was nothing left to guard.
   */
  test('IS ASKED ABOUT, whatever site it came from', () => {
    expect(code).toMatch(/const askMediaChoice = !mediaChoiceDone && isLinkShare && hasImportUrl;/);
    expect(code).not.toMatch(/isMediaLink/);
    expect(code).not.toMatch(/linkOnlyShare/);
  });

  test('…and gets NO tile row, because that asked the same three', () => {
    // The tiles answered exactly the question the chooser now asks, so for
    // a link they would be the same three choices offered twice, one
    // screen apart.
    expect(code).toMatch(/const showActionTiles = !isLinkShare/);
    expect(code).toMatch(/\{showActionTiles && !searching && \(/);
  });

  test('…but photos and media files KEEP theirs', () => {
    // The rule is not "fewer tiles", it is "no tile answering a question
    // this payload does not raise". For bytes already on the phone, what
    // to do with them is a real question the chooser's three do not fit.
    expect(code).toMatch(/const isLinkShare = \(!!url \|\| !!text\) && imageFiles\.length === 0/);
    expect(code).toMatch(/&& mediaFiles\.length === 0 && documentFiles\.length === 0;/);
  });

  /** Nothing to fetch, so nothing to ask. */
  test('a share with no URL is not asked at all', () => {
    expect(code).toMatch(/askMediaChoice = !mediaChoiceDone && isLinkShare && hasImportUrl/);
  });

  test('the save is the board tap, and the note carries the link', () => {
    // `enqueueShare` with the url is what the server turns into a note; its
    // thumbnail and description are patched by linkPreview.enrich at share
    // time (routes/notes). Nothing here fetches a preview itself.
    expect(code).toMatch(/enqueueShare\(\{ board, text, url, imageFiles, outputKind: mediaChoice \}\)/);
  });
});

describe('the board list', () => {
  test('is sorted A–Z, which is what makes an index an index', () => {
    expect(code).toMatch(/const unpinned = sortBoardsByName\(visibleBoards\.filter\(\(b\) => !b\.isPinned\)\);/);
    expect(code).toMatch(/const boardScrub = useMemo\(\(\) => boardAlphabet\(unpinned\), \[unpinned\]\);/);
  });

  /**
   * Mark, 2026-12-11: "match the index style too."
   *
   * Pinterest's index is a column of small grey letters and nothing else —
   * no rail line, no thumb to grab, no pill naming the letter your thumb is
   * already on, no fade-out. TimelineScrubber is all four, correctly, for
   * 40,000 photos over fifteen years; over ninety boards it was a scrollbar
   * bolted to the side of a list. The two indexes no longer share a control.
   */
  test('is Pinterest’s letter column, not the photo grid’s date scrubber', () => {
    expect(code).toMatch(/import BoardLetterRail, \{ RAIL_WIDTH \} from '\.\.\/components\/BoardLetterRail';/);
    expect(code).toMatch(/<BoardLetterRail[\s\S]{0,400}?letters=\{boardScrub\}/);
    expect(code).not.toMatch(/TimelineScrubber/);
  });

  test('hides the rail while searching, and over a short list', () => {
    // A result set is already the answer to "find me this one"; an index over
    // it indexes nothing.
    expect(code).toMatch(/const showScrub = !matches && unpinned\.length >= SCRUB_MIN_BOARDS;/);
  });

  /**
   * THE LETTER LANDS WHERE THE LETTER IS. The rail it replaced worked in
   * fractions of the content height, which is only the same thing as "the
   * first M board" when the list is nothing but equal-height rows — and
   * above the alphabet sit a preview card, maybe a row of tiles, a search
   * box and a Suggested section. 'A' landed inside the preview and every
   * letter after it was out by the same lump.
   */
  test('scrolls to a MEASURED row, not to a fraction of the content', () => {
    expect(code).toMatch(/const rowTops = useRef\(\{\}\);/);
    expect(code).toMatch(/rowTops\.current\[i\] = e\?\.nativeEvent\?\.layout\?\.y/);
    expect(code).toMatch(/unpinned\.map\(\(b, i\) => renderBoard\(b, \(e\) => onRowLayout\(i, e\)\)\)/);
    const jump = code.slice(code.indexOf('const onScrubJump'), code.indexOf('const pickBoard'));
    expect(jump).toMatch(/rowTops\.current\[key\?\.index\]/);
  });

  /**
   * `.map(renderBoard)` hands the callback the INDEX as its second argument,
   * which is the slot the row's onLayout sits in — every row in the pinned
   * and search lists would have registered a number as its layout handler.
   */
  test('never passes map’s index into the row’s onLayout slot', () => {
    expect(code).not.toMatch(/\.map\(renderBoard\)/);
  });

  test('the list does not buzz while it is moving under a thumb', () => {
    // STYLE-RULES §3: a tap is not a gesture. The gate is central and
    // decaying; a scrolling surface only has to stamp it.
    expect(code).toMatch(/const onListScroll = useCallback\(\(\) => \{ markGesture\(\); \}, \[\]\);/);
  });
});

/**
 * ── THE BACKDROP IS BLACK, WHATEVER THE APP IS ─────────────────────────
 *
 * Mark, 2026-12-11: "…to be like the pinterest add to board with a black
 * gradient backdrop" — asked for from a phone running the app in its LIGHT
 * theme, which is the point. This screen is not a page of the app; it is a
 * sheet the OS throws over whatever you were in, and the one thing every
 * app's share sheet has in common is that it belongs to nobody's colour
 * scheme. Pinterest's is black in both of its themes for the same reason.
 */
describe('the backdrop', () => {
  test('is a gradient, and it is paint rather than a surface', () => {
    expect(code).toMatch(/<LinearGradient\s*\n\s*pointerEvents="none"/);
    expect(code).toMatch(/colors=\{SHEET\.gradient\}/);
    expect(code).toMatch(/style=\{StyleSheet\.absoluteFill\}/);
  });

  test('ends on black and does not read the theme for any of it', () => {
    const sheet = code.slice(code.indexOf('const SHEET = {'), code.indexOf('export default function'));
    expect(sheet).toMatch(/gradient: \[[^\]]*'#000000'\]/);
    expect(sheet).not.toMatch(/theme\./);
  });

  /**
   * EVERY state of the sheet stands on it — the picker, the video question,
   * and the "not connected" message. A state that painted its own fill
   * would be the one flat-black thing on a page of lifted off-black, which
   * reads as a seam the moment you cancel out of it onto another state.
   */
  test('is behind every state of the sheet, not just the picker', () => {
    expect((code.match(/<SheetBackdrop \/>/g) || []).length).toBe(3);
    // …and it is mounted FIRST in its root, or the content it is meant to
    // sit behind is underneath it instead.
    expect(code).toMatch(/<SafeAreaView style=\{styles\.root\}>\s*\n\s*(\{\/\*[\s\S]*?\*\/\}\s*\n\s*)?<SheetBackdrop \/>/);
    expect(code).not.toMatch(/backgroundColor: theme\.colors\.background/);
  });

  /**
   * The ACCENT is the exception and is read live. The colour is the one part
   * of this that is Mark's rather than the sheet's, and a share sheet that
   * forgot it would be the single screen in the app that does.
   */
  test('keeps the user’s accent, and builds the dark tokens the way the provider does', () => {
    expect(code).toMatch(/const accent = appTheme\?\.colors\?\.accent \|\| DARK_THEME\.colors\.accentInfo;/);
    expect(code).toMatch(/accentInk: accent,/);
    expect(code).toMatch(/borderNeutral: DARK_THEME\.colors\.border,/);
  });
});

/**
 * ── WHAT IS BEING SHARED IS THE SUBJECT, NOT A CARD ────────────────────
 *
 * Mark, 2026-12-11: "dont add a panel border for the about to be shared
 * element, let the thumbnail be the full width of the screen and the header
 * be right under and split the header with a bold <main title> |
 * (thin)<uri>."
 */
describe('the shared thing', () => {
  const preview = code.slice(code.indexOf('\n  preview: {'), code.indexOf('\n  previewRow: {'));

  test('wears NO panel — no fill, no border, no radius', () => {
    expect(preview).not.toMatch(/backgroundColor|borderWidth|borderRadius|borderColor/);
    // …and the container does not paint one inline either, which is where
    // it actually lived before.
    expect(code).toMatch(/<View style=\{styles\.preview\}>/);
  });

  test('the thumbnail reaches the GLASS, both edges', () => {
    // The scroll view pads its content, so the hero has to pay that back —
    // and the alphabet's width too, or it stops 26 points short on the
    // right and reads as a mistake rather than a margin.
    expect(code).toMatch(/bleed: \{ marginLeft: -PAGE_PAD, marginRight: -PAGE_PAD \}/);
    expect(code).toMatch(/bleedRailed: \{ marginLeft: -PAGE_PAD, marginRight: -\(PAGE_PAD \+ RAIL_WIDTH\) \}/);
    expect(code).toMatch(/bleed=\{showScrub \? styles\.bleedRailed : styles\.bleed\}/);
  });

  /**
   * Fix the WIDTH and take the HEIGHT from the picture — the reverse of the
   * usual advice, and the only way to be full-bleed AND keep the app's rule
   * that a thumbnail never crops.
   */
  // 2026-12-12: CHANGED. This used to pin the frame to the picture's own
  // ratio (no crop). A portrait reel then loaded at 694pt and pushed the
  // whole picker off screen, so the frame now has one capped height and the
  // picture covers it.
  test('…in a frame of one capped height, cropped to fit', () => {
    expect(code).not.toMatch(/aspectRatio: ratio/);
    expect(code).not.toMatch(/setRatio/);
    expect(code).toMatch(/const HERO_HEIGHT_FRACTION = 0\.33;/);
    expect(code).toMatch(/useWindowDimensions\(\)/);
    expect(code).toMatch(/resizeMode="cover"/);
  });

  /**
   * Mark, 2026-12-12: "make the thumbnail have a placeholder on load …
   * that would be the same size and animation of where the thumbnail and
   * the header text would be."
   *
   * SAME SIZE is the requirement. A placeholder of a different size is the
   * layout jump it exists to prevent, just earlier.
   */
  test('a placeholder holds the hero’s space, at the picture’s height', () => {
    // One frame owns the size and both the picture and the skeleton fill
    // it — as siblings they would stack and the sheet would be twice as
    // tall for a second.
    expect(code).toMatch(/\{\(thumb \|\| pending\) \? \(/);
    expect(code).toMatch(/<View style=\{\[styles\.linkHero, bleed, \{ height: heroHeight \}\]\}>/);
    expect(code).toMatch(/<Skeleton testID="share-link-skeleton" style=\{StyleSheet\.absoluteFill\} \/>/);
  });

  test('…and holds the HEADER’s line box too', () => {
    expect(code).toMatch(/linkHeader: \{[^}]*minHeight: 20/);
    expect(code).toMatch(/<Skeleton style=\{styles\.skeletonTitle\} \/>/);
    expect(code).toMatch(/<Skeleton style=\{styles\.skeletonHost\} \/>/);
  });

  /**
   * TWO WAITS, ONE PLACEHOLDER — the unfurl, then the picture's own bytes.
   * Stopping at the first hands over to an empty frame for exactly as long
   * as the image takes.
   */
  test('it covers BOTH waits, and gives up on a dead link', () => {
    expect(code).toMatch(/const heroLoading = pending \|\| \(!!thumb && !painted\);/);
    // `pending` is what tells "not yet" from "no" — null answered both
    // until useLinkPreviewState separated them.
    expect(code).toMatch(/const \{ preview, pending \} = useLinkPreviewState\(url\);/);
  });

  /**
   * ON THE UI THREAD. A native-driver `Animated.loop` takes the whole jest
   * worker down, and two suites mount this screen.
   */
  test('the pulse is Reanimated, not RN Animated', () => {
    expect(code).toMatch(/withRepeat\(\s*withTiming\(1, \{ duration: 900/);
    expect(code).toMatch(/return \(\) => cancelAnimation\(t\);/);
  });

  test('the header is SPLIT, bold name then thin address', () => {
    expect(code).toMatch(/linkTitle: \{[^}]*fontWeight: '700'/);
    expect(code).toMatch(/linkHost: \{[^}]*fontWeight: '300'/);
    expect(code).toMatch(/\|  \$\{preview\.host\}/);
  });

  /**
   * TWO SIBLING Texts, not one with spans inside it. Nested spans wrap
   * wherever the line runs out, which stranded the divider at the end of
   * the title with the address alone underneath. And the typeface wrapper
   * picks a FAMILY from each Text's own weight, so a nested Text without
   * one is Figtree Regular rather than "inherit" — it would have quietly
   * un-bolded the title.
   */
  test('…on one line, with the TITLE giving way rather than the address', () => {
    expect(code).toMatch(/linkTitle: \{[^}]*flexShrink: 1/);
    expect(code).toMatch(/linkHeader: \{ flexDirection: 'row'/);
    const header = code.slice(code.indexOf('<View style={[styles.linkHeader'), code.indexOf('</View>', code.indexOf('styles.linkHeader')));
    expect(header).toMatch(/styles\.linkTitle\} numberOfLines=\{1\}/);
    expect(header).toMatch(/styles\.linkHost\} numberOfLines=\{1\}/);
  });
});

/**
 * ── THE KEYBOARD TAKES THE SCREEN, SO THE SCREEN GIVES WAY ─────────────
 *
 * Mark, 2026-12-12: "on keyboard open make the searchbar go up and just
 * have the list of boards under it."
 *
 * With the keyboard up there is about a third of the sheet left, and the
 * sheet was spending most of it on a full-bleed hero and a row of tiles —
 * so a search meant to narrow ninety boards showed two of them.
 */
describe('with the keyboard up', () => {
  test('everything ABOVE the field stands down', () => {
    expect(code).toMatch(/\{!searching && \(\s*\n?\s*<SharePreview/);
    expect(code).toMatch(/\{showActionTiles && !searching && \(/);
    expect(code).toMatch(/\{!searching && \(\s*\n?\s*<Text style=\{\[styles\.sectionLabel/);
  });

  test('…driven by the field’s own focus, both ways', () => {
    expect(code).toMatch(/onFocus=\{\(\) => setSearching\(true\)\}/);
    expect(code).toMatch(/onBlur=\{\(\) => setSearching\(false\)\}/);
  });

  /**
   * NOT an animated height — the app's own rule against. The keyboard's
   * own motion covers the change, and racing it would be a second
   * animation nobody asked for. And not a scroll-to-offset either: the
   * content above would still be there, one flick away, and the list
   * would still be a sliver.
   */
  test('…without animating a height to do it', () => {
    const screenHeightAnims = code.match(/withTiming\([^)]*height/g) || [];
    expect(screenHeightAnims).toHaveLength(0);
    expect(code).not.toMatch(/LayoutAnimation/);
  });
});

/**
 * ── A ROW IS NOT A CARD ────────────────────────────────────────────────
 *
 * It was one: a filled, outlined, rounded box per board. Pinterest's rows
 * are a cover, a name, and the page behind them — and the difference is not
 * decoration. A column of forty identical boxes makes the EDGES the thing
 * you scan, so every board reads as a separate decision; take them away and
 * what is left to scan is the names, which is what you came here for.
 */
describe('the board row', () => {
  const row = code.slice(code.indexOf('const renderBoard'), code.indexOf('const renderCreateRow'));
  const rowStyle = code.slice(code.indexOf('\n  boardRow: {'), code.indexOf('\n  boardIcon: {'));

  test('wears no fill, no border and no radius of its own', () => {
    expect(row).toMatch(/style=\{styles\.boardRow\}/);
    expect(rowStyle).not.toMatch(/backgroundColor|borderWidth|borderRadius/);
  });

  test('has no chevron — the tap IS the save', () => {
    expect(row).not.toMatch(/chevron-right/);
  });

  test('carries a cover-sized tile, which is the shape Pinterest puts art in', () => {
    const icon = code.slice(code.indexOf('\n  boardIcon: {'), code.indexOf('\n  createRow: {'));
    expect(icon).toMatch(/width: 48/);
    expect(icon).toMatch(/height: 48/);
    // Rounded SQUARE, not a circle: a circle is an avatar, a rounded square
    // is a cover, and this slot is waiting for a cover.
    expect(icon).toMatch(/borderRadius: 12/);
  });

  /**
   * The one row that keeps an outline is the one that is not a board you
   * have — it is a thing that will be made, and a dashed edge says so
   * without a second line of label.
   */
  test('…except the create row, which is the exception on purpose', () => {
    expect(code).toMatch(/createRow: \{[\s\S]*?borderStyle: 'dashed'/);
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
    // Three parts is the whole screen; a header and a board list under it
    // would be more to read before answering one question.
    expect(code).toMatch(/const askMediaChoice = !mediaChoiceDone && isLinkShare && hasImportUrl;/);
    expect(code).toMatch(/if \(askMediaChoice\) \{[\s\S]{0,400}?<ShareMediaChoice/);
  });

  test('cancelling it drops to the board picker, not out of the share', () => {
    // The sheet behind it is still a perfectly good answer: file the link on
    // a board as a note. '' rather than null — answered with nothing, so it
    // must not re-ask and must not fetch.
    expect(code).toMatch(/onCancel=\{\(\) => setMediaChoice\(''\)\}/);
    expect(code).not.toMatch(/onCancel=\{onDismiss\}/);
  });

  /**
   * Mark, 2026-12-12: "…then follow it through with picking the board to
   * save it under." None of the three finishes the share — each records
   * what to do and falls through to the picker. Before this, Video and
   * Audio dispatched on the spot, so the destination was decided for you.
   */
  test('ANSWERING IT DOES NOT SEND — the board picker still follows', () => {
    expect(code).toMatch(/onPick=\{setMediaChoice\}/);
    // The old shape: the chooser calling the dispatchers directly.
    expect(code).not.toMatch(/onVideo=\{\(\) =>[\s\S]{0,60}?pickDownload\(\)/);
    expect(code).not.toMatch(/onAudio=\{\(\) =>[\s\S]{0,60}?pickAudio\(\)/);
  });

  /**
   * THE ACTION AND THE DESTINATION LEAVE ON THE SAME SHARE. `outputKind`
   * carries the first; until it existed the server read the action off the
   * board's NAME, so picking a real board silently cancelled the fetch.
   */
  test('the answer rides out with the board', () => {
    expect(code).toMatch(/enqueueShare\(\{ board, text, url, imageFiles, outputKind: mediaChoice \}\)/);
  });
});

describe('the chooser', () => {
  test('is THREE EVEN PARTS, each its own button', () => {
    // flex rather than a measured height, so a notch, a focus bar or a
    // rotation never splits them unevenly.
    expect(choiceCode).toMatch(/part: \{ flex: 1, alignItems: 'center', justifyContent: 'center'/);
    // `\s` after the name, or <HalftoneWave counts as a fourth part.
    expect((choiceCode.match(/<Part\s/g) || []).length).toBe(3);
  });

  test('…and the third one is the link, which fetches nothing', () => {
    expect(choiceCode).toMatch(/onPress=\{\(\) => onPick\('inbox'\)\}/);
    expect(choiceCode).toMatch(/onPress=\{\(\) => onPick\('audio'\)\}/);
    expect(choiceCode).toMatch(/onPress=\{\(\) => onPick\('video'\)\}/);
  });

  /**
   * ONE wave, on the FIRST seam. It is the audio mark, drawn where the
   * picture stops being part of the answer; a second copy on the lower
   * seam would turn a sign into a divider, and that seam divides keeping
   * the media from keeping only the address.
   */
  test('the wave stays a sign, not a divider', () => {
    expect((choiceCode.match(/<HalftoneWave\s/g) || []).length).toBe(1);
    expect(choiceCode).toMatch(/top: '33\.333%'/);
    expect(choiceCode).toMatch(/seam: \{ position: 'absolute'[^}]*top: '66\.666%'/);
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
    expect(choiceCode).toMatch(/top: '33\.333%', marginTop: -WAVE_H \/ 2/);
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
    expect(code).toMatch(/enqueueShare\(\{ board, text, url, imageFiles, outputKind: mediaChoice \}\)/);
    // The icon still reads the kind — what a board HOLDS is a fact about it,
    // and that is the half worth keeping on screen.
    expect(code).toMatch(/KIND_ICONS\[b\.kind\]/);
  });
});

describe('2026-12-12 share picker fixes', () => {
  const CHOICE = fs.readFileSync(path.join(ROOT, 'screens', 'ShareMediaChoice.jsx'), 'utf8');

  test('the chooser draws a light status bar too', () => {
    expect(CHOICE).toMatch(/<StatusBar barStyle="light-content" \/>/);
    expect(CHOICE).toMatch(/StatusBar[^\n]*from 'react-native'/);
  });

  test('every new identifier is imported from react-native', () => {
    const imp = code.match(/import \{([^}]*)\} from 'react-native';/)[1];
    for (const id of ['useWindowDimensions', 'Keyboard', 'StatusBar']) {
      expect(imp).toMatch(new RegExp('\\b' + id + '\\b'));
    }
  });

  test('the search field is settled just below the header, with a small gap', () => {
    expect(code).toMatch(/const SEARCH_GAP = 10;/);
    expect(code).toMatch(/scrollTo\?\.\(\{ y: Math\.max\(0, y - SEARCH_GAP\)/);
  });

  test('dragging the list closes the keyboard, and the first tap still lands', () => {
    expect(code).toMatch(/keyboardDismissMode="on-drag"/);
    expect(code).toMatch(/keyboardShouldPersistTaps="handled"/);
  });

  test('the picker draws a light status bar', () => {
    expect(code).toMatch(/<StatusBar barStyle="light-content" \/>/);
  });

  test('every board row is a button named for the board', () => {
    expect(code).toMatch(/accessibilityRole="button"\s+accessibilityLabel=\{b\.name\}/);
  });

  test('search is ranked by relevance, not alphabet', () => {
    expect(code).toMatch(/rankBoardMatches\(visibleBoards, q\)/);
  });
});

/**
 * ── THE COLLAPSE TRAVELS ───────────────────────────────────────────────
 *
 * Mark, 2026-12-24: "in keyboard open have an animation for it going up to
 * show search results."
 *
 * A Reanimated style cannot be read back in jest — useAnimatedStyle is
 * evaluated once at mount and never again — so the WIRING is what gets
 * pinned, which is also where each of these would actually break.
 */
describe('the collapse to the search field', () => {
  test('is a transform, never an animated height', () => {
    expect(code).toMatch(/const rise = useSharedValue\(0\);/);
    expect(code).toMatch(/riseStyle = useAnimatedStyle\(\(\) => \(\{ transform: \[\{ translateY: rise\.value \}\] \}\)\);/);
    // This ScrollView mounts every board row, so an animated height would
    // re-lay-out all ninety of them per frame.
    expect(code).not.toMatch(/withTiming\(\s*\{?\s*height/);
  });

  test('commits the layout FIRST and glides from where it was', () => {
    // The distance is the field's OWN y, before against after — not a sum
    // of the heights of the things that left. Committing first is what
    // makes a wrong measure cost a short slide rather than a sheet parked
    // at the wrong offset for good.
    expect(code).toMatch(/const was = searchBoxTop\.current;/);
    expect(code).toMatch(/withTiming\(was - y, \{ duration: 0 \}\)/);
  });

  test('is ONE shared-value write, because two would not be ordered', () => {
    expect(code).toMatch(/rise\.value = withSequence\(/);
    expect((code.match(/rise\.value =/g) || []).length).toBe(1);
  });

  test('only the focus/blur transition glides', () => {
    // The field's y also moves when a link preview resolves and makes the
    // hero taller; sliding the whole sheet for that is motion nobody asked
    // for.
    expect(code).toMatch(/if \(roseFor\.current !== searchingRef\.current\)/);
  });

  test('the padding rides on the animated node, so letter jumps stay exact', () => {
    // A row's onLayout y is measured from its parent's border box. Padding
    // left on the outer container with the rows inside a wrapper would put
    // every letter-rail jump one PAGE_PAD too high.
    expect(code).toMatch(/contentContainerStyle=\{styles\.scrollRoot\}/);
    expect(code).toMatch(/<Reanimated\.View style=\{\[styles\.scrollContent, showScrub && styles\.scrollContentRailed, riseStyle\]\}>/);
    expect(code).toMatch(/scrollRoot: \{\},/);
  });
});

/**
 * ── A TRACK GOES IN A PLAYLIST ─────────────────────────────────────────
 *
 * The behaviour is covered by sharePlaylists.test.jsx, which mounts the
 * screen. These are the two facts that file would not notice losing.
 */
describe('filing audio', () => {
  test('reads the library on the SAME page the music tab does', () => {
    // A different window onto the library would be a second opinion about
    // which playlists exist.
    expect(code).toMatch(/kind=audio&limit=300&order=desc&sortBy=upload/);
  });

  test('and only once the Music Vault has been chosen', () => {
    expect(code).toMatch(/const filingAudio = mediaChoice === 'audio';/);
    expect(code).toMatch(/if \(filingAudio\) loadPlaylists\(\);/);
  });
});
