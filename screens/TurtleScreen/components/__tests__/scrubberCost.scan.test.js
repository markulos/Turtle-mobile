const fs = require('fs');
const path = require('path');

/**
 * WHAT THE INDEX RAIL IS ALLOWED TO DO ON A SCROLL FRAME.
 *
 * Mark, 2026-12-10: "any page with the index scroller on the side is very
 * slow … optimize the scroller, see what slows it down and make it less
 * buggy."
 *
 * It was not the rail's DRAWING. Every style here is already a worklet and
 * nothing re-renders while you scroll. What was slow was the work those
 * worklets did per frame, and none of it is visible by reading the component
 * casually — a `withSpring` inside an animated style looks like a constant.
 * Measured, in nanoseconds per call (Node/V8; Hermes is slower):
 *
 *   withSequence(withTiming, withDelay(withTiming))   228,626 ns
 *   withSpring(...)                                    47,666 ns
 *   withSpring(...)                                    51,188 ns
 *   a plain { transform: [...] } object                     75 ns
 *
 * Three of those four were being built SIXTY TIMES A SECOND. That is ~20 ms
 * of UI-thread work for every second of scrolling, spent re-creating
 * animations whose targets had not changed.
 *
 * A scan, because this component needs Reanimated's UI runtime and RNGH to
 * mount, and because each line below fails silently — putting a spring back
 * inside the style costs nothing visible and everything in frames.
 */

const DIR = path.resolve(__dirname, '..');
const SCRUB = fs.readFileSync(path.join(DIR, 'TimelineScrubber.jsx'), 'utf8');
const MUSIC = fs.readFileSync(path.join(DIR, 'MusicVault.jsx'), 'utf8');
const GALLERY = fs.readFileSync(path.join(DIR, 'MediaGallery.jsx'), 'utf8');

/**
 * The same file with its comment lines dropped.
 *
 * Every rule below is explained in a comment next to the code it governs, and
 * an explanation names the thing it forbids. A scan that cannot tell the two
 * apart is a scan that makes the next person delete the explanation to keep
 * it quiet — which is the opposite of the point.
 */
const codeOnly = (src) => src.split('\n').filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).join('\n');
const MUSIC_CODE = codeOnly(MUSIC);
const SCRUB_CODE = codeOnly(SCRUB);

/** The body of a named `useAnimatedStyle` assignment, for per-frame checks. */
const styleBody = (name) => {
  const at = SCRUB.indexOf(`const ${name} = useAnimatedStyle(`);
  expect(at).toBeGreaterThan(-1);
  // Both ways a style can end: `});` for a block body, `}));` for an object.
  const len = SCRUB.slice(at).search(/\n {2}\}\)?\);/);
  expect(len).toBeGreaterThan(-1);
  return SCRUB.slice(at, at + len);
};

describe('the rail’s per-frame worklets', () => {
  test('NO SPRING LIVES INSIDE AN ANIMATED STYLE', () => {
    // These two styles re-run on every frame the thumb moves. A spring
    // written inside one is rebuilt 60×/s for a target that changes twice a
    // drag — on grab and on release.
    expect(styleBody('thumbStyle')).not.toMatch(/withSpring|withTiming/);
    expect(styleBody('bubbleStyle')).not.toMatch(/withSpring|withTiming/);
    // …it lives in a derived value instead, which re-runs only when a shared
    // value it reads changes.
    expect(SCRUB).toMatch(/const thumbScale = useDerivedValue\(\s*\(\) => withSpring\(dragging\.value === 1/);
    expect(SCRUB).toMatch(/const bubbleScale = useDerivedValue\(\s*\(\) => withSpring\(dragging\.value === 1/);
    expect(styleBody('thumbStyle')).toContain('scale: thumbScale.value');
    expect(styleBody('bubbleStyle')).toContain('scale: bubbleScale.value');
  });

  /**
   * Mark, 2026-12-30: "when music is playing the photo grid is still fluid
   * 60fps". iOS's own report on the photo grid put a third of the main thread
   * in Reanimated committing the view tree from the display clock.
   *
   * Two facts of Reanimated 4.1 make that out of nothing. A value under
   * `withDelay` is WRITTEN every frame it waits, changed or not, and
   * `visible` waits 1.4 s after every movement. And a style holding a
   * `transform` list is never equal to its last self, because the list is
   * compared by reference. So a transform style that reads `visible`, or a
   * scroll position at full precision, is a whole commit per frame. These
   * read derived values, which do stop at an equal number.
   */
  test('THE PHOTO RAIL’S TRANSFORM STYLES READ NOTHING THAT IS WRITTEN EVERY FRAME', () => {
    ['thumbStyle', 'bubbleStyle'].forEach((name) => {
      expect(codeOnly(styleBody(name))).not.toMatch(/\b(visible|frac|trackH|scrollY|awake)\.value/);
    });
    expect(SCRUB_CODE).toMatch(/const railShown = useDerivedValue\(\s*\(\) => Math\.round\(visible\.value \* 100\) \/ 100/);
    expect(SCRUB_CODE).toMatch(/const thumbY = useDerivedValue\([\s\S]{0,220}snapPixel\(/);
    expect(SCRUB_CODE).toMatch(/const bubbleY = useDerivedValue\([\s\S]{0,320}snapPixel\(/);
  });

  /**
   * THE INDEX RAIL, WHILE NOBODY HOLDS IT.
   *
   * Measured on the test phone, Music list, 2026-12-30: 24 to 30 commits a
   * second came from this rail (105 ms of the main thread) and about 145 ms
   * more went to running and applying its styles. Its dot really does move on
   * every frame of a scroll, so rounding cannot help it: it rides the LIST'S
   * native scroll value, which moves a view without a commit. Reanimated owns
   * the mark only while a hand does.
   */
  test('THE INDEX RAIL’S MARK RIDES THE NATIVE SCROLL UNTIL IT IS HELD', () => {
    // The native position: the list's own offset over its own travel.
    expect(SCRUB_CODE).toMatch(/translateY: rideNode\(rideOffset, maxNode\.current, slotTop, slotRun\)/);
    expect(SCRUB_CODE).toMatch(/const rideOffset = \(indexBar && !hasSlots && !inverted && headStart\?\.offset\) \|\| null;/);
    expect(SCRUB_CODE).toMatch(/const held = useDerivedValue\(/);
    // The one position the three held styles read, and it stands still at rest.
    expect(SCRUB_CODE).toMatch(/const markY = useDerivedValue\(\(\) => \(\s*held\.value \? snapPixel\(slotTop \+ slotY\.value \* slotStep, PIXELS\) : 0/);
    ['lumpStyle', 'calloutStyle', 'handleStyle'].forEach((name) => {
      const body = codeOnly(styleBody(name));
      expect(body).toMatch(/markY\.value/);
      expect(body).not.toMatch(/\b(slotY|slotPos|visible|frac|scrollY|awake|markFlash)\.value/);
    });
    // …and no spring is built for a mark nobody is holding.
    expect(SCRUB_CODE).toMatch(/const slotY = useDerivedValue\(\(\) => \(\s*held\.value \? withSpring\(slotPos\.value, SLOT_SPRING\) : slotPos\.value/);
  });

  test('…and is the hand’s until the release has settled, so the swap is never seen', () => {
    const body = SCRUB_CODE.slice(SCRUB_CODE.indexOf('const held = useDerivedValue('));
    const first = body.slice(0, body.indexOf(');'));
    expect(first).toMatch(/dragging\.value === 1/);
    expect(first).toMatch(/settling\.value > 0\.5/);
    expect(first).toMatch(/handleScale\.value > HANDLE_REST_S/);
    // Without a native value to ride (lettered order, a search, a caller that
    // passes none) the mark is always the hand's, exactly as it was.
    expect(first).toMatch(/!rides/);
  });

  test('a waiting flash is not a commit per frame', () => {
    expect(SCRUB_CODE).toMatch(/const flash = useDerivedValue\(\(\) => Math\.round\(markFlash\.value \* 50\) \/ 50\)/);
    expect(codeOnly(styleBody('restCalloutStyle'))).not.toMatch(/markFlash\.value/);
  });

  test('countStyle MAY keep its timings — it only moves when dragging does', () => {
    // Not an oversight: this one reads `dragging` and nothing else, so it is
    // evaluated twice a drag rather than per frame. The rule above is about
    // styles that track the thumb.
    expect(styleBody('countStyle')).not.toMatch(/frac\.value|visible\.value/);
  });

  test('the idle fade is RE-ARMED through the rate limit, never directly', () => {
    // The single most expensive thing on the frame. `scheduleHide` builds a
    // three-stage animation chain and restarts it; only `armHide` may call it
    // from the scroll path, and only once per ARM_COALESCE_MS.
    expect(SCRUB).toMatch(/if \(dragging\.value !== 1\) armHide\(\);/);
    expect(SCRUB).toMatch(/const now = Date\.now\(\);\s*\n\s*if \(now - lastArm\.value < ARM_COALESCE_MS\) return;/);
    // Exactly two direct calls, both OUTSIDE the per-frame path: one inside
    // armHide itself, one on gesture release (which must always start the
    // clock, even mid-window). Each names the retract delay its path has
    // earned the right to — see RETRACT_AFTER_DRAG_MS.
    expect(SCRUB.match(/[^.\w]scheduleHide\(RETRACT_AFTER_\w+\);/g) || []).toHaveLength(2);
  });

  test('…and a release stamps the clock so the next frame does not re-arm it', () => {
    // Without the stamp, the first scroll frame after the lift would re-arm
    // with the SCROLL delay and push the release's immediate close back out.
    expect(SCRUB).toMatch(/lastArm\.value = Date\.now\(\);\s*\n\s*scheduleHide\(RETRACT_AFTER_DRAG_MS\);/);
  });

  test('the haptic tick is rate-limited, not one per group boundary', () => {
    // The music rail's groups are letters over a list sorted by DATE: 300
    // tracks make 170 of them, a boundary every 1.76 rows. Unlimited, one
    // drag fired 170 haptics and 170 runOnJS hops.
    expect(SCRUB).toMatch(/if \(t - lastTick\.value >= TICK_MIN_MS\) \{\s*\n\s*lastTick\.value = t;\s*\n\s*runOnJS\(tickHaptic\)\(\);/);
  });

  test('Date.now(), never performance.now()', () => {
    // Only the WEB worklet initializer polyfills performance.now — reaching
    // for it in a worklet is a release-build crash on first touch.
    const code = codeOnly(SCRUB);
    expect(code).not.toMatch(/performance\.now/);
    expect(code).toMatch(/Date\.now\(\)/);
  });
});

describe('what gets rebuilt on a RENDER', () => {
  test('THE GESTURE IS MEMOISED', () => {
    // Handing GestureDetector a new Gesture tears the native handler down and
    // builds another. This was rebuilt on every render — which is every
    // keystroke in the music search field, since filtering makes a new
    // `data` — and a handler replaced under a finger is a drag that stops
    // tracking.
    expect(SCRUB).toMatch(/const pan = useMemo\(\(\) => Gesture\.Pan\(\)/);
    // Keyed on the COUNT since 2026-12-10, not on `data` — see "what the
    // gesture is rebuilt for" below, which is the stricter version of this.
    expect(SCRUB).toMatch(/\}\), \[scrubTotal, inverted, onJump, indexBar\]\);/);
  });

  test('the year ticks are memoised too', () => {
    // `markCap` joined `data` in the deps when the index bar landed (it raises
    // the cap to a whole alphabet). What must not come back is the filter
    // running fresh on every render.
    expect(SCRUB).toMatch(/const marks = useMemo\(\(\) => \{[\s\S]*?\}, \[data, markCap\]\);/);
  });

  test('the component is still memo()-wrapped', () => {
    expect(SCRUB).toMatch(/export default memo\(TimelineScrubber\)/);
  });
});

/**
 * …AND THE LIST UNDERNEATH IT.
 *
 * Mark, 2026-12-10, after the rail was fixed: scrolling "is a bit jittery and
 * it's almost like it's missing some frames". The rail was only ever part of
 * it — a music row costs 12 native views (measured by diffing the rendered
 * tree at 2 rows vs 10), and FlatList's defaults are
 * `windowSize ?? 21` / `initialNumToRender ?? 10` / `maxToRenderPerBatch ?? 10`
 * (VirtualizedListProps.js). Twenty-one screenfuls of 64pt rows is ~230 rows,
 * so a 300-track library was mounted almost in its entirety.
 */
describe('how much of the music library stays mounted', () => {
  const lib = MUSIC.slice(MUSIC.indexOf('data={searching ? (webScope ? web.results : displayTracks) : visibleTracks}'));
  const libProps = lib.slice(0, lib.indexOf('</Animated.View>'));

  test('the library list bounds its window and its batches', () => {
    expect(libProps).toMatch(/windowSize=\{seen\.current \? LIST_WINDOW : LIST_WINDOW_UNSEEN\}/);
    expect(libProps).toMatch(/initialNumToRender=\{LIST_INITIAL\}/);
    expect(libProps).toMatch(/maxToRenderPerBatch=\{LIST_BATCH\}/);
    // Smaller than the defaults it is overriding, or it is not an override.
    expect(Number(/const LIST_WINDOW = (\d+)/.exec(MUSIC)[1])).toBeLessThan(21);
    expect(Number(/const LIST_BATCH = (\d+)/.exec(MUSIC)[1])).toBeLessThan(10);
    // …but not so tight that a fling outruns it and trades jitter for blanks.
    expect(Number(/const LIST_WINDOW = (\d+)/.exec(MUSIC)[1])).toBeGreaterThanOrEqual(9);
  });

  /**
   * On every commit iOS walks each view under each scroll view. This list
   * keeps about eleven screens of rows mounted, twelve views a row; told
   * this, a row that is off screen is one rectangle test instead.
   */
  test('the library list’s off-screen rows are not walked', () => {
    const at = MUSIC.indexOf('testID="music-library-list"');
    expect(MUSIC.slice(at, MUSIC.indexOf('/>', MUSIC.indexOf('windowSize={seen.current ? LIST_WINDOW', at)))).toMatch(/^\s*removeClippedSubviews$/m);
  });

  test('…nor are the Notes pages’, which stay mounted behind every other tab', () => {
    // Opening Notes once doubled the walk on the Music page (1.8 to 3.6 ms a
    // commit, test phone 2026-12-30): a tab nobody is looking at is still in it.
    const notes = codeOnly(fs.readFileSync(path.resolve(DIR, '../../NotesScreen/index.jsx'), 'utf8').replace(/\r\n/g, '\n'));
    const list = notes.slice(notes.indexOf('onEndReached={loadMoreNotes}') - 1200, notes.indexOf('extraData={noteThumbs}'));
    expect(list).toMatch(/^\s*removeClippedSubviews$/m);
  });

  test('NO LIST BUILDS ITS SEPARATOR INLINE', () => {
    // `ItemSeparatorComponent={() => <View/>}` is a new component TYPE every
    // render, and React cannot reconcile two types — it unmounts the whole
    // subtree and mounts a new one. Nine lists on this page were doing it.
    expect(MUSIC_CODE).not.toMatch(/ItemSeparatorComponent=\{\(\) =>/);
    expect((MUSIC.match(/ItemSeparatorComponent=\{TrackSeparator\}/g) || []).length).toBe(9);
    expect(MUSIC).toMatch(/^const TrackSeparator = \(\) => <View style=\{styles\.trackSep\} \/>;$/m);
  });

  test('a row’s backdrop does not animate itself on mount', () => {
    // It starts at the value `active` implies, so the effect's first run has
    // nothing to do — unguarded it was a 260 ms native animation from 0 to 0
    // for every row that scrolled into the window.
    const fn = MUSIC.slice(MUSIC.indexOf('function PlayingRowBackdrop'));
    expect(fn.slice(0, fn.indexOf('\n}'))).toMatch(/if \(settledAt\.current === active\) return;/);
  });
});

describe('what the three feeders send it per frame', () => {
  // Each `sv.value =` from the JS thread is its own job posted to the UI
  // thread. `scrollY` genuinely changes every frame; `maxScroll` moves only
  // on a relayout, so sending it unguarded was a second job per frame to
  // re-deliver a number the UI thread already had.
  const guarded = (src, sv, next = 'nextMax') =>
    new RegExp(`if \\(${sv}\\.value !== ${next}\\) ${sv}\\.value = ${next};`).test(src);

  test('the music list guards its maxScroll write', () => {
    expect(guarded(MUSIC, 'musicMaxScroll')).toBe(true);
  });

  test('the photos grid guards its maxScroll write', () => {
    expect(guarded(GALLERY, 'maxScrollSv')).toBe(true);
  });

  test('the albums rail guards its maxScroll write', () => {
    expect(guarded(GALLERY, 'albumsMaxScrollSv')).toBe(true);
  });

  /**
   * Only inside the SCROLL HANDLERS. The same write in `onLayout` or
   * `onContentSizeChange` is not just allowed, it is the thing that makes the
   * rail work at all — those fire on a relayout, which is exactly when the
   * number does change. MediaGallery has three of them and they are correct.
   */
  const handlerBody = (src, name) => {
    const at = src.indexOf(`const ${name} = useCallback(`);
    expect(at).toBeGreaterThan(-1);
    return src.slice(at, src.indexOf('\n  }, [', at));
  };

  test('a per-frame scroll handler does no React work at all', () => {
    // A setState here is a re-render of a 4,000-line component on every
    // scroll frame. The photos grid's handler DOES call setShowGridJump, but
    // only on its throttled every-4th-frame tail — which is why the tail
    // exists. The music one must stay clean.
    expect(handlerBody(MUSIC, 'handleMusicScroll')).not.toMatch(/\bset[A-Z]\w*\(/);
  });

  test('…and no scroll handler writes it unguarded', () => {
    for (const [label, body, sv] of [
      ['music', handlerBody(MUSIC, 'handleMusicScroll'), 'musicMaxScroll'],
      ['grid', handlerBody(GALLERY, 'handleGridScroll'), 'maxScrollSv'],
      ['albums', handlerBody(GALLERY, 'handleAlbumsScroll'), 'albumsMaxScrollSv'],
    ]) {
      const bare = body.match(new RegExp(`^\\s*${sv}\\.value = `, 'gm')) || [];
      expect({ label, bare }).toEqual({ label, bare: [] });
    }
  });
});

/**
 * ── THE GRAB ZONE, AND WHO CAN REACH IT ────────────────────────────────
 *
 * Mark, 2026-12-10: "make the hitbox a bit larger so it is easier to grab and
 * slide but don't make it too much that it gets in the way and is
 * accidentally moved. Use best industry UX practices."
 *
 * The two halves pull against each other on ONE axis. Above and below the
 * handle is rail — the strip is `box-none` and the thumb is its only target,
 * so vertical slop costs nothing and is the axis a thumb misses on. LEFT of
 * it is the grid, where every point of slop is a photo that scrubs instead of
 * opening. Right of it is bezel, which buys nothing past a fingertip.
 *
 * So the rule is not "bigger", it is ASYMMETRIC — and these numbers are the
 * rule, checked against the two platform floors rather than eyeballed.
 */
describe('the handle’s grab zone', () => {
  const HIG_MIN = 44;       // Apple Human Interface Guidelines
  const MATERIAL_MIN = 48;  // Material Design
  const n = (name) => Number(new RegExp(`const ${name} = ([\\d.]+);`).exec(SCRUB)[1]);

  /**
   * ── hitSlop DOES NOT ENLARGE A TARGET ON iOS ─────────────────────────
   *
   * Mark, 2026-12-18, twice: "the hitbox is hard to come by", then "does
   * not even register". The block of careful arithmetic that used to live
   * here — 24 + 30 + 30 against Material's 48, and the index bar's 56 / 44
   * on top of it — was describing something that did not exist on the
   * phone. RNGH's own source says so, in apple/RNGestureHandler.mm's
   * `gestureRecognizer:shouldReceiveTouch:`: hitSlop "only works for
   * NEGATIVE values … as this method won't be triggered unless touch
   * starts in the bounds of the attached view."
   *
   * Every value here is positive. So the target was the attached view: a
   * 24pt dot on the photo rail, and on the index bar the LENS, which is
   * 19 × 18 with letters and 5 × 18 without.
   *
   * It is pinned BECAUSE it reads as correct and is inert. The index bar
   * now takes no slop at all and has a view instead; the photo rail keeps
   * its numbers, where they are the Android half of the job, and the iOS
   * gap there is known and deliberately not fixed by that pass.
   */
  const slop = () => {
    const all = [...SCRUB.matchAll(/\{ top: (\d+), bottom: (\d+), left: (\d+), right: (\d+) \}/g)];
    expect(all).toHaveLength(1);
    const [top, bottom, left, right] = all[0].slice(1).map(Number);
    return { top, bottom, left, right, thumb: n('THUMB') };
  };

  test('the index bar takes NO slop — it has a real view', () => {
    expect(SCRUB).toMatch(/\.hitSlop\(indexBar \? \{\} : \{ top: 30, bottom: 30, left: 26, right: 14 \}\)/);
    // A view, with the gesture on it, that paints nothing and spans the rail.
    const held = SCRUB.slice(SCRUB.indexOf('<GestureDetector gesture={pan}>'));
    const first = held.slice(0, held.indexOf('</GestureDetector>'));
    expect(first).toMatch(/<View/);
    expect(first).toMatch(/pointerEvents=\{railActive \? 'auto' : 'none'\}/);
    expect(first).toMatch(/style=\{\[styles\.grab, \{ bottom: bottomTail \}\]\}/);
    const grab = SCRUB.match(/grab: \{([\s\S]*?)\n {2}\},/);
    expect(grab).toBeTruthy();
    expect(grab[1]).toMatch(/top: 0,/);                       // the whole rail…
    // …down to where the travel ends. `bottom: 0` is the strip's foot, and
    // the strip now reaches under the dock — see the tail.
    expect(grab[1]).toMatch(/bottom: 0,/);
    expect(grab[1]).not.toMatch(/backgroundColor/);           // and invisible
    // At least a finger across, which is the thing that was missing.
    expect(n('INDEX_GRAB_W')).toBeGreaterThanOrEqual(HIG_MIN);
    expect(n('INDEX_GRAB_W')).toBeGreaterThanOrEqual(MATERIAL_MIN);
    // IT MUST COVER WHAT IT IS THE TARGET FOR — and that is now a statement
    // about WHERE it starts as well as how wide it is, because it is
    // anchored outboard of the ruler rather than to the screen edge. A
    // strip that stops short of the track is a track you cannot touch.
    expect(SCRUB).toMatch(/const INDEX_GRAB_RIGHT = INDEX_RIGHT;/);
    expect(n('INDEX_GRAB_W')).toBeGreaterThan(n('BAR_MIN_W'));
    // …and the ALPHABET is inside it too, which is the half that makes it
    // an index: you put your thumb on the letter you want. The letters run
    // LETTER_LANE → LETTER_LANE + BAR_MIN_W, measured from the same edge.
    const letterLane = /const LETTER_LANE = HANDLE_LANE \+ HANDLE_RAIL_W \+ (\d+);/.exec(SCRUB);
    expect(letterLane).toBeTruthy();
    const laneAt = n('INDEX_RIGHT') + 12 + n('HANDLE_RAIL_W') + Number(letterLane[1]);
    // INDEX_GRAB_RIGHT is INDEX_RIGHT — pinned as source two lines above.
    expect(laneAt).toBeGreaterThanOrEqual(n('INDEX_RIGHT'));
    expect(laneAt + n('BAR_MIN_W'))
      .toBeLessThanOrEqual(n('INDEX_RIGHT') + n('INDEX_GRAB_W'));
    // …and it grows INWARD, leaving the bezel band to the rows. Outboard of
    // the strip is where the music rows' ⋯ lives (Mark, 2026-12-26), and
    // this strip takes a TAP, so spending width there would bury a button.
    const grabStyle = SCRUB.match(/grab: \{([\s\S]*?)\n {2}\},/)[1];
    expect(grabStyle).toMatch(/right: INDEX_GRAB_RIGHT,/);
    // THE LENS IS GONE with the slab it rode inside (2026-12-27). What says
    // where you are is the thumb on the track, which rides the same letter
    // slot — one mark, not two. Pinned as an absence: a lens re-added over
    // bare page letters would wash out the one letter that matters.
    expect(SCRUB).not.toMatch(/styles\.lens\b/);
    expect(SCRUB).not.toMatch(/LENS_FILL|LENS_H/);
  });

  test('…and the rows keep the edge, with the bar inboard of their ⋯', () => {
    /**
     * The three passes before this one all traded the same points back and
     * forth, because the bar and the row's controls were stacked on one
     * edge and the strip takes a TAP as well as a drag. Mark settled it
     * (2026-12-26) by moving the BAR in: "make it 36pt and make its hitbox
     * be 48 but let the triple dots be more to the right".
     *
     * So the invariant is no longer "the rows stand clear by N". It is that
     * the ⋯ sits OUTBOARD of where the strip begins — which is the bar's
     * own inset — and therefore stays pressable.
     */
    const edgePad = Number(/const ROW_EDGE_PAD = (\d+);/.exec(MUSIC)[1]);
    const moreW = Number(/const MORE_BTN_W = (\d+);/.exec(MUSIC)[1]);
    expect(edgePad + moreW).toBeLessThanOrEqual(n('INDEX_RIGHT'));
    // …and the DURATION, which is inboard of the ⋯ and would otherwise have
    // the alphabet printed over it, gets a lane past the rail's reach.
    expect(SCRUB).toMatch(/export const INDEX_BAR_REACH = LETTER_LANE \+ BAR_MIN_W;/);
    expect(MUSIC).toMatch(/const DUR_LANE = Math\.max\(0, \(INDEX_BAR_REACH \+ 4\)/);
    expect(MUSIC).toMatch(/moreBtn: \{[^}]*marginLeft: DUR_LANE/);
    // Nothing stands off the rail any more: no clearance const, and the
    // list does not inset its content on the right for one.
    expect(MUSIC).not.toMatch(/RAIL_CLEARANCE/);
    expect(MUSIC).not.toMatch(/paddingRight: musicScrubEnabled/);
    // The rows' own right gutter is the only thing setting that distance.
    expect(MUSIC).toMatch(/paddingRight: ROW_EDGE_PAD,/);
  });

  test('ONE band in both orders, with the line’s own head inside it', () => {
    /**
     * Two dresses, one scrollbar, and for a day they were different
     * lengths — switching the sort changed how far the rail ran, which
     * is not something a sort is allowed to do.
     *
     * The slab ran the whole edge first and Mark sent it back (2026-12-25):
     * "dont make the scroll edge bar be full height." Then of the line,
     * 2026-12-26: "should start at the top of the first track upper edge
     * and on scroll down should be visible full height to top edge of
     * screen." Then, 2026-12-27: "match the height extents and gradients
     * of the recents rail to the alphabetical rail." All three are pinned
     * here together, because reading any one alone is how this gets undone
     * in the next pass. What survives all three: ONE band, the lettered
     * panel's, and inside it a line whose HEAD begins at the first track.
     *
     * And "the first track" is not "the first row": 2026-12-26, "let the
     * gradient and index scroll bar line be underneath transcript to start
     * from there". The destination rows live in the list's HEADER, so the
     * head is the dock's room PLUS that header, measured.
     */
    const call = MUSIC.slice(MUSIC.indexOf('<TimelineScrubber'));
    const props = call.slice(0, call.indexOf('/>'));
    /**
     * BOTH DRESSES START ON THE FIRST TRACK, by two different means, and
     * the means is the only thing the sort still decides. "Let the
     * alphabetical scroll index rail start from underneath transcript
     * similar to the recent rail bar scroll bar" (2026-12-27): the panel
     * takes that line as a BOUND, because its letters are laid out from
     * the band's height and cannot be cut per frame, so IT shortens the
     * band itself in steps (HEAD_LAYOUT_STEP) while the line is cut by a
     * transform. Neither bound names the sort: one band, one headStart,
     * and the scrubber picks the means from the dress it is wearing.
     */
    expect(props).toMatch(/topInset=\{topInset \+ 8\}/);
    expect(props).not.toMatch(/topInset=\{sortAZ/);
    expect(props).toMatch(/headStart=\{!searching && dockH > 0 && headRowsH > 0/);
    expect(props).not.toMatch(/headStart=\{!sortAZ/);
    expect(props).toMatch(/bottomInset=\{\(nowBarH \|\| Math\.max\(insets\.bottom, bottomInset\)\) \+ 12\}/);
    // NOT 0: the travel's first points would sit behind the notch shield,
    // so the dot would be invisible for the top of the list.
    expect(props).not.toMatch(/topInset=\{0\}/);
    // …and the SAME number again as the tail, in both orders: everything
    // that marks a position stops at the bound above, and the bar alone
    // carries on under the dock. Mark, 2026-12-27: "on scroll down let
    // the index scroll rail stretch out in the height direction all the
    // way down to the bottom."
    expect(props).toMatch(/bottomTail=\{\(nowBarH \|\| Math\.max\(insets\.bottom, bottomInset\)\) \+ 12\}/);
    expect(props).not.toMatch(/bottomTail=\{sortAZ/);
    // The head BEGINS at the first track and climbs from there, riding the
    // list's own scroll so the edge stays on the row it belongs to. (The
    // guard itself is two assertions up — `headRide` is no longer in it,
    // because the panel's head does not ride a node at all.)
    expect(props).toMatch(/\{ y: trackTopPx, offset: headRide \}/);
    // trackTopPx is the dock's reserved room PLUS the measured header, not
    // a count of rows — four of those six rows are conditional.
    expect(MUSIC).toMatch(/const trackTopPx = listTopPad \+ headRowsH;/);
    expect(MUSIC).toMatch(/const \[headRowsH, setHeadRowsH\] = useState\(0\);/);
    expect(MUSIC).toMatch(/<View testID="music-header-rows" onLayout=\{onHeadRowsLayout\}>/);
    // …and the ride is clamped at zero, or a rubber-band overscroll drives
    // the head PAST the first track and the line overshoots downward.
    expect(MUSIC).toMatch(/chromeScrollAnim\.interpolate\(\{ inputRange: \[0, 1\], outputRange: \[0, 1\], extrapolateLeft: 'clamp' \}\)/);
  });

  test('…and the head is a TRANSFORM, so nothing is painted over the page', () => {
    /**
     * This was a cover for a day — a band of the page's own colour over the
     * rail's head — and the day ended with Mark counting what it had eaten:
     * "let the gradient overlay exist underneath transcript, recent and the
     * various button overlays, and the search input… let it just cover the
     * top part of the rail." Underneath is not somewhere this can be: the
     * strip is mounted after the list and paints over all of it. So it does
     * not paint. The drawn line is SHORTENED from its top by a scale about
     * a fixed foot, and the ramp at its head is made of the LINE.
     */
    expect(SCRUB).not.toMatch(/headCover/);
    expect(SCRUB).not.toMatch(/HeadBand/);
    // The head FALLS to nothing as the caller's node rises: at rest it is
    // the whole gap down to the first row, and it is clamped at both ends
    // so an overscroll cannot drive the line past the row it starts on.
    // (This is the half MusicVault's measured test cannot read — a
    // native-driven node keeps its mounted value on the JS side.)
    expect(SCRUB).toMatch(/headStart\.offset\.interpolate\(\{ inputRange: \[0, headPts\], outputRange: \[headPts, 0\], extrapolate: 'clamp' \}\)/);
    // scaleY about a fixed foot: the translate is exactly half the hidden
    // stretch, or the line crawls off the bottom of the screen as it grows.
    expect(SCRUB).toMatch(/\{ translateY: headUp\.interpolate\(\{ inputRange: \[0, 2\], outputRange: \[0, 1\] \}\) \}/);
    expect(SCRUB).toMatch(/\{ scaleY: headUp\.interpolate\(\{ inputRange: \[0, railRun\], outputRange: \[1, 0\], extrapolate: 'clamp' \}\) \}/);
    // Both drawn lanes take it, or they start at different rows. (The
    // backdrop is also the lettered slab, which gets `headShift` as null
    // — that dress shortens its band instead. See headLayout.)
    expect(SCRUB).toMatch(/styles\.indexBackdrop,[\s\S]{0,600}?headShift,/);
    expect(SCRUB).toMatch(/styles\.handleRail,[\s\S]{0,400}?headShift,/);
    expect(SCRUB).toMatch(/const steppedHead = !!headStart && hasSlots;/);
    expect(SCRUB).toMatch(/!steppedHead && headPts > 0 && railH > 0/);
    // The stepped half is a REACTION on this component, never a setState
    // in the page's scroll handler — see the per-frame test at the top.
    expect(SCRUB).toMatch(/Math\.ceil\(hide \/ HEAD_LAYOUT_STEP\) \* HEAD_LAYOUT_STEP/);
    expect(SCRUB).toMatch(/runOnJS\(setHeadStep\)\(next\)/);
    expect(SCRUB).toMatch(/\{ top: topInset \+ headLayout, bottom: bottomInset - bottomTail \}/);
    // The ramp is the line's colour coming UP from nothing — the mirror of
    // the tail — and it goes away once there is no head left to ramp from.
    expect(SCRUB).toMatch(/<LinearGradient pointerEvents="none" colors=\{colors\} style=\{StyleSheet\.absoluteFill\} \/>/);
    expect(SCRUB).toMatch(/opacity: headUp\.interpolate\(\{ inputRange: \[0, HEAD_FADE\], outputRange: \[0, 1\], extrapolate: 'clamp' \}\)/);
    expect(SCRUB).toMatch(/railHead: \{[\s\S]*?position: 'absolute',[\s\S]*?top: 0,[\s\S]*?height: HEAD_FADE,[\s\S]*?\}/);
    // …and the dot does not sit above the line it is supposed to be on.
    expect(SCRUB).toMatch(/const headDot = headUp \?/);
    expect(SCRUB).toMatch(/<RNAnimated\.View pointerEvents="none" style=\{\[StyleSheet\.absoluteFill, headDot\]\}>/);
    // The sort line still keeps the rail's lane — the LINE crosses it, the
    // way the bar crossed the durations before DUR_LANE pushed them in.
    expect(SCRUB).toMatch(/export const INDEX_HANDLE_REACH = HANDLE_LANE \+ HANDLE_RAIL_W;/);
    expect(MUSIC).toMatch(/const RAIL_LANE = Math\.max\(16, Math\.max\(INDEX_BAR_REACH, INDEX_HANDLE_REACH\) \+ 4\);/);
    expect(MUSIC).toMatch(/sortRow: \{[^}]*paddingRight: RAIL_LANE/);
    // …and the DOCK does not. Mark: "make the search bar be full width".
    // Nothing of the rail is drawn across it, so there is nothing to dodge.
    expect(MUSIC).toMatch(/styles\.dockFloat, \{[^}]*paddingHorizontal: 16/);
    expect(MUSIC).not.toMatch(/styles\.dockFloat, \{[^}]*RAIL_LANE/);
  });

  test('…and the tail is DRAWN rail that is never TRAVELLED', () => {
    // A dot that parks behind the floating dock is a dot you can neither
    // see nor grab, so the tail is scenery: every mark reads `railRun`.
    expect(SCRUB).toMatch(/const railRun = Math\.max\(1, railH - bottomTail\);/);
    expect(SCRUB).toMatch(/Math\.floor\(\(railRun - 2 \* INDEX_PAD_V\) \/ LETTER_PITCH\)/);
    expect(SCRUB).toMatch(/const slotRun = Math\.max\(1, railRun - 2 \* INDEX_PAD_V - LETTER_H\);/);
    expect(SCRUB).toMatch(/trackH\.value = Math\.max\(1, h - bottomTail\);/);
    // The touch strip stops there too, or it covers the dock's own corner.
    expect(SCRUB).toMatch(/style=\{\[styles\.grab, \{ bottom: bottomTail \}\]\}/);
    // …as does the letter column, or every slot is a letter out.
    expect(SCRUB).toMatch(/styles\.indexColumn, \{ bottom: bottomTail, minWidth: BAR_MIN_W \}/);
    // A GRADIENT, not a page-coloured veil: the rows scroll past behind
    // this, and a veil would be a band of background sliding over them.
    const tails = SCRUB.match(/<LinearGradient\n\s+pointerEvents="none"\n\s+colors=\{\[(?:LINE_FILL|handleTrack)/g) || [];
    expect(tails).toHaveLength(2);
    expect(SCRUB).toMatch(/colors=\{\[LINE_FILL, LINE_FILL_OUT\]\}/);
    // The translucent one ends on its OWN rgb at zero alpha, or the ramp
    // composites through grey — a dirty smudge on a 2pt line.
    expect(SCRUB).toMatch(/const handleTrackOut = dark \? 'rgba\(255,255,255,0\)' : 'rgba\(0,0,0,0\)';/);
    // Whatever the sort: one rail, one taper. The ramp is the line's own
    // width and the cap is squared to meet it, so one bar runs out of frame.
    expect(SCRUB.match(/\{indexBar && bottomTail > 0 \?/g) || []).toHaveLength(2);
    expect(SCRUB).toMatch(/bottomTail > 0 \? styles\.barFootSquare : null,/);
    // The ramps end on the line's OWN rgb at zero alpha, or they composite
    // through grey — a dirty smudge where a hairline should be thinning.
    expect(SCRUB).toMatch(/const LINE_FILL_OUT = `\$\{LINE_FILL\}00`;/);
  });

  test('the photo rail clears BOTH platform minimums on both axes', () => {
    const s2 = slop();
    expect(s2.thumb + s2.top + s2.bottom).toBeGreaterThanOrEqual(MATERIAL_MIN);
    expect(s2.thumb + s2.left + s2.right).toBeGreaterThanOrEqual(MATERIAL_MIN);
    expect(s2.thumb + s2.top + s2.bottom).toBeGreaterThanOrEqual(HIG_MIN);
  });

  test('…is TALLER than it is wide — the axis you miss on is the free one', () => {
    const s2 = slop();
    expect(s2.top + s2.bottom).toBeGreaterThan(s2.left + s2.right);
  });

  test('…and reaches no further into the grid than a third of a column', () => {
    // A three-up grid on the narrowest phone this ships to (320pt) is ~107pt
    // a column. Past a third of that the rail stops being an edge control.
    const s2 = slop();
    const intoContent = s2.thumb + s2.left;   // from the screen edge inwards
    expect(intoContent).toBeLessThanOrEqual(Math.round((320 / 3) / 3) * 3 + 20);
    expect(intoContent).toBeLessThan(60);
  });

  test('the strip itself is still not touchable', () => {
    // The hitbox is generous BECAUSE nothing else in the rail takes a touch.
    // Make the strip grabbable and every number above stops being safe.
    // The root became a plain View when the travelling layer moved inside it
    // (the index bar has to be clipped to its own pager page). Both are
    // box-none; either one taking touches undoes every number above.
    expect(SCRUB).toMatch(/<View\s+testID="timeline-scrubber"\s+pointerEvents="box-none"/);
    expect(SCRUB).toMatch(/<Reanimated\.View pointerEvents="box-none" style=\{\[styles\.travel, railStyle\]\}/);
    // The rail has two dresses now — a hairline over the photo grid, a solid
    // index bar over a list — and NEITHER may take a touch. Counted rather
    // than matched once: adding a third backdrop that forgets this is exactly
    // the regression, and it would slip past a single match.
    // (The index bar's own backdrop is an RNAnimated.View — it carries the
    // head's scale. Same rule: it must still take no touch.)
    // The comma matters: `styles.rail` without it also catches the ramp
    // at the bar's head (`styles.railHead`), which is a third view and
    // would make this pass for the wrong reason.
    const backdrops = SCRUB.match(/pointerEvents="none"\s+style=\{\[\s*styles\.(?:indexBackdrop|rail),/g) || [];
    expect(backdrops).toHaveLength(2);
    // The index column is the one that could plausibly forget: it is a solid
    // bar covering the handle's whole travel, drawn OVER it (so the lens does
    // not wash out the letter you are on). Touchable, it would swallow every
    // drag the handle exists to take.
    expect(SCRUB).toMatch(/style=\{\[styles\.indexColumn,/);
    const col = SCRUB.slice(SCRUB.indexOf('styles.indexColumn, {') - 200);
    expect(col.slice(0, col.indexOf('onLayout'))).toMatch(/pointerEvents="none"/);
  });
});

/**
 * THE INDEX BAR'S TWO RULES, both asked for by Mark on 2026-12-17 after
 * seeing the first cut: "can you not have the alphabet letters collide with
 * one another like this, also can you adjust the index bar width so it auto
 * resizes to its appropriate width".
 *
 * Scanned rather than rendered because both are facts about the LAYOUT
 * declaration — jsdom gives every node a zero box, so a test that measured
 * would pass on code that collides on the phone.
 */
describe('the index bar sizes and spaces itself', () => {
  const column = () => {
    const m = SCRUB.match(/indexColumn: \{([\s\S]*?)\n  \},/);
    expect(m).toBeTruthy();
    return m[1];
  };

  /**
   * THE READOUT AND THE LENS SHARE ONE ANCHOR.
   *
   * Mark, 2026-12-17: "fix the mismatch between the index and the index
   * bar." The floating bubble was positioned by the scroll FRACTION while
   * the lens had moved to evenly-spaced letter slots, so on his library the
   * pill read 'G' about a third of a screen below the G it was naming.
   *
   * Nothing but the shared expression prevents that coming back, so the
   * shared expression is what is pinned.
   */
  test('the lump reads off the same slot the lens sits on', () => {
    const anchored = SCRUB.match(/translateY: markY\.value/g) || [];
    // The lens, the lump, and the lump's reading — all three.
    expect(anchored.length).toBeGreaterThanOrEqual(3);
    // And the fraction-driven bubble is the HAIRLINE rail's only, never the
    // index bar's: the two cannot be on screen together.
    expect(SCRUB).toMatch(/\{!indexBar && \(\s*\n\s*<Reanimated\.View pointerEvents="none" style=\{\[styles\.bubble/);
  });

  test('the lump is the AGENDA\'S curve, not a pill', () => {
    // Mark, 2026-12-17: "match the animation and sleek style found in agenda
    // tab for the music index". A rounded rectangle butting into the bar
    // reads as two objects; the solved swerve reads as the bar itself. Both
    // callers take it from the one module, so neither can drift.
    expect(SCRUB).toMatch(/from '\.\.\/\.\.\/\.\.\/utils\/notchProfile'/);
    expect(SCRUB).toMatch(/const LUMP = notchGeometry\(\{/);
    // Filled, not stroked — and in the BAR's colour, which is the whole
    // inversion: the agenda fills the same path with the page's colour and
    // gets a cut out of its thread.
    expect(SCRUB).toMatch(/d=\{LUMP\.bayD\(LUMP\.edgeX\)\}/);
    expect(SCRUB).toMatch(/backgroundColor: LINE_FILL/);
  });

  /**
   * IT RESTS CUT AND DEEPENS — the agenda's behaviour, at the agenda's
   * resting depth.
   *
   * Mark, 2026-12-17: "move fluidly in motion like it does in the agenda
   * page (match that motion graphics logic code if needed)." The first cut
   * rested at NOTHING and sprang to full, so every touch popped a lobe out
   * of the bar; the agenda's is always lightly cut and only deepens.
   *
   * This used to be pinned as the agenda's OPEN MULTIPLIER, copied from its
   * file. That stopped being possible on 2026-12-18 — "keep the notch
   * subtle and small … on both sides when there's no thumb" put the rest at
   * the agenda's own 6.5-ish while the open has to cross 20pt of page to a
   * panel held clear of a thumb, which the agenda never does. So what is
   * pinned is the part that was always the point: a resting depth in the
   * agenda's register, and a scale that starts there rather than at zero.
   */
  test('it rests cut and deepens, at the agenda\'s own resting depth', () => {
    const AGENDA = require('fs').readFileSync(
      require('path').join(__dirname, '../../../TasksScreen/components/TimelineTaskRow.jsx'),
      'utf8',
    );
    const agendaDepth = Number(/const NOTCH_DEPTH = ([\d.]+);/.exec(AGENDA)[1]);
    const rest = Number(/const LUMP_REST = ([\d.]+);/.exec(SCRUB)[1]);
    expect(Math.abs(rest - agendaDepth)).toBeLessThanOrEqual(2);
    // Cut, never nothing — the whole difference between breathing and
    // popping in and out.
    expect(rest).toBeGreaterThan(0);
    // And it deepens on the agenda's own multipliers again. They were
    // briefly not the agenda's, while the swerve had to cross the page and
    // run into the letter panel; nothing has to be crossed now, so there is
    // no reason for them to differ and the agenda's file is the source.
    const openS = AGENDA.match(/const NOTCH_OPEN_S = ([\d.]+);/)[1];
    const beatS = AGENDA.match(/const NOTCH_BEAT_S = ([\d.]+);/)[1];
    expect(SCRUB).toMatch(new RegExp(`const LUMP_OPEN_S = ${openS};`));
    expect(SCRUB).toMatch(new RegExp(`const LUMP_BEAT_S = ${beatS};`));
    // The springs are taken from the agenda THROUGH Origami's conversion,
    // not transcribed. Writing friction/tension straight across as
    // damping/stiffness is a different, bouncier spring, and shipping that
    // is what "don't make the notch bounce twice" was about.
    expect(AGENDA).toMatch(/friction: 7,\s*\n\s*tension: 90,/);
    expect(AGENDA).toMatch(/friction: 5, tension: 140/);
    expect(SCRUB).toMatch(/const LUMP_SPRING = origami\(90, 7\);/);
    expect(SCRUB).toMatch(/origami\(140, 5\)/);
    expect(SCRUB).toMatch(/stiffness: \(tension - 30\) \* 3\.62 \+ 194/);
    expect(SCRUB).toMatch(/damping: \(friction - 8\) \* 3 \+ 25/);
  });

  /**
   * ONE OVERSHOOT, NOT TWO. Mark, 2026-12-18: "don't make the notch bounce
   * twice, just once."
   *
   * How many times a spring bounces is its damping RATIO and nothing else:
   * ζ = damping / 2√(stiffness·mass). Below ~0.4 it crosses the target
   * three times or more; around 0.5–0.65 it overshoots once and settles; at
   * 1 it never overshoots at all. Asserted as the RATIO rather than as the
   * numbers, so tuning the feel is free and losing the behaviour is not.
   */
  test('every spring on the lump overshoots at most once', () => {
    const zeta = (damping, stiffness) => damping / (2 * Math.sqrt(stiffness));
    const origami = (t, f) => ({ stiffness: (t - 30) * 3.62 + 194, damping: (f - 8) * 3 + 25 });

    const open = origami(90, 7);
    expect(zeta(open.damping, open.stiffness)).toBeGreaterThanOrEqual(0.5);

    const beatDamping = Number(/origami\(140, 5\), damping: (\d+) \}/.exec(SCRUB)[1]);
    const beat = origami(140, 5);
    expect(zeta(beatDamping, beat.stiffness)).toBeGreaterThanOrEqual(0.5);
    // …and still a bounce rather than a dead slide, or the bite stops
    // reading as a bite.
    expect(zeta(beatDamping, beat.stiffness)).toBeLessThan(0.9);

    // The travel never bounces at all — the mark overshooting its letter and
    // coming back would be worse than the lurch it is there to smooth.
    const slot = /SLOT_SPRING = \{ damping: (\d+), stiffness: (\d+)/.exec(SCRUB);
    expect(zeta(Number(slot[1]), Number(slot[2]))).toBeGreaterThanOrEqual(0.9);
    // RESTS FLUSH, in every sort. The slab used to rest lightly cut, which
    // is the agenda's own character; a permanent bulge on one physical
    // pixel of line is not a breath, and the thumb on the track is the
    // resting mark. Mark, 2026-12-18: "only bring out the notch on thumb
    // drag move." The BITE rides the same progress, or a letter crossed
    // while scrolling pops a lobe out of a line that has no swerve on it.
    expect(SCRUB).toMatch(/return awake\.value \* out \* \(LUMP_DRAG_S \+ lumpKick\.value \* LUMP_BITE_S\);/);
    // One dress, so there is no branch left to pick the wrong side of.
    expect(SCRUB).not.toMatch(/bareBar/);
    expect(SCRUB).not.toMatch(/LUMP_REST_S/);
  });

  /**
   * ── THE SHAPE GOES BEFORE THE LIGHT ──────────────────────────────────
   *
   * Mark, 2026-12-23: "on inactivity or stop scroll let the notch collapse
   * in fluid like motion to the line before it fades out as it does on
   * inactivity."
   *
   * Both halves are pinned, because either one alone is the old bug: a
   * retract that runs WITH the fade is still a shape dissolving, and a
   * retract on a clock of its own drifts into the middle of one.
   */
  describe('the notch closes into the line before the rail fades', () => {
    const zeta = (damping, stiffness) => damping / (2 * Math.sqrt(stiffness));
    const num = (name) => Number(new RegExp(`const ${name} = (\\d+);`).exec(SCRUB)[1]);

    test('one call arms both deadlines, and the retract is not on the fade clock', () => {
      const hide = SCRUB.slice(SCRUB.indexOf('const scheduleHide = ('), SCRUB.indexOf('const armHide'));
      // The light, unchanged — the rail is still gone on the clock it
      // always was ("as it does on inactivity").
      expect(hide).toContain('withDelay(HIDE_DELAY_MS, withTiming(0, { duration: 420 })),');
      // …and the shape on a clock of its OWN, handed in by the caller that
      // knows how the movement ended. Hanging it off HIDE_DELAY_MS is the
      // bug Mark reported on 2026-12-24: 1040 ms of stillness before a
      // retract that was supposed to answer the thumb lifting.
      expect(hide).toContain('withDelay(retractDelay, withSpring(0, LUMP_CLOSE_SPRING)),');
      expect(hide).not.toContain('HIDE_DELAY_MS -');
      expect((hide.match(/withTiming\(1, \{ duration: 90 \}\)/g) || []).length).toBe(2);
      // Both out of ONE function: a second place that armed only the fade
      // would leave the swerve out through it.
      expect(SCRUB.match(/visible\.value = withSequence\(/g) || []).toHaveLength(1);
      expect(SCRUB.match(/awake\.value = withSequence\(/g) || []).toHaveLength(1);
    });

    test('a release retracts at once; a scroll waits only for the stop to be real', () => {
      // The finger lifting IS the stop — onFinalize knows it on the frame it
      // happens, so nothing is waited for beyond the shared 90 ms lead-in.
      expect(num('RETRACT_AFTER_DRAG_MS')).toBe(0);
      expect(SCRUB).toContain('scheduleHide(RETRACT_AFTER_DRAG_MS);');
      expect(SCRUB).toContain('scheduleHide(RETRACT_AFTER_SCROLL_MS);');

      /**
       * A SCROLL ending is not an event, it is the absence of the next
       * frame — and the rail only looks every ARM_COALESCE_MS, because
       * re-arming costs 229 µs. So the retract must not be able to fire
       * BETWEEN two arms of a scroll that never stopped: the slab's resting
       * cut would wobble shut and snap back four times a second.
       *
       * This is the invariant, not the number. 100 ms of margin is one late
       * scroll frame on a busy JS thread.
       */
      const retractStart = 90 + num('RETRACT_AFTER_SCROLL_MS');
      expect(retractStart).toBeGreaterThanOrEqual(num('ARM_COALESCE_MS') + 100);
      // …and still nowhere near the fade. "Much sooner than it does now"
      // was 1130 ms; anything approaching that is the old bug back.
      expect(retractStart).toBeLessThan(num('HIDE_DELAY_MS') / 2);
    });

    test('the retract is a collapse, not a switch — and it is done before the fade', () => {
      /**
       * INTEGRATED, not estimated. The rule of thumb (4/ζω) is for a
       * CRITICALLY damped spring and under-reads an overdamped one by
       * half — it said 210 ms for a spring that really took 420, which
       * would have put the last tenth of the swerve inside the fade.
       * Semi-implicit Euler at 1 ms, mass 1 (Reanimated's default), from
       * the constants the file actually declares.
       */
      const close = /LUMP_CLOSE_SPRING = \{ stiffness: (\d+), damping: (\d+)/.exec(SCRUB);
      const k = Number(close[1]);
      const c = Number(close[2]);
      let x = 1;      // full reach
      let v = 0;
      let t = 0;
      const dt = 0.001;
      while (t < 2 && Math.abs(x) > 0.01) {
        v += (-k * x - c * v) * dt;
        x += v * dt;
        t += dt;
      }
      const settleMs = t * 1000;
      // Not so fast that it reads as being switched off: it is a collapse,
      // and Mark asked for a fluid one.
      expect(settleMs).toBeGreaterThan(200);
      // The slowest start the retract can have is the scroll one, and even
      // that is flush well before the opacity moves — the shape still goes
      // before the light, which is what the 2026-12-23 pass was for.
      expect(90 + num('RETRACT_AFTER_SCROLL_MS') + settleMs).toBeLessThan(num('HIDE_DELAY_MS'));
    });

    test('closing never overshoots — a swerve cannot turn inside out', () => {
      // scaleX below zero for a frame, which is what the OPEN spring's
      // deliberate overshoot would do if it were reused backwards.
      const close = /LUMP_CLOSE_SPRING = \{ stiffness: (\d+), damping: (\d+), overshootClamping: true \}/.exec(SCRUB);
      expect(close).not.toBeNull();
      expect(zeta(Number(close[2]), Number(close[1]))).toBeGreaterThanOrEqual(1);
    });

    test('it does not come home on the spring it went out on', () => {
      /**
       * The open spring overshoots once by design, so run backwards it
       * undershoots PAST flush — and `lumpGrow` clamps that at zero, which
       * cut the last tenth off the close and then popped a hair of the
       * swerve back out. On the LINE, where the swerve is the only thing
       * drawn, that WAS the collapse. Direction picks the spring.
       */
      const open = SCRUB.slice(SCRUB.indexOf('const lumpOpen = useDerivedValue'), SCRUB.indexOf('// The agenda\'s multipliers'));
      expect(open).toContain('withSpring(LUMP_OPEN_S - 1, LUMP_SPRING)');
      expect(open).toContain('withSpring(0, LUMP_CLOSE_SPRING)');
      // One spring per direction — not the old single call with a ternary
      // on the TARGET, which is what gave the close the open's curve.
      expect(open).not.toMatch(/withSpring\(dragging\.value === 1 \?/);
    });

    test('a thumb landing mid-retract finds the shape there', () => {
      const begin = SCRUB.slice(SCRUB.indexOf('.onBegin((e) => {'), SCRUB.indexOf('.onUpdate'));
      expect(begin).toContain('cancelAnimation(awake);');
      expect(begin).toContain('awake.value = withTiming(1, { duration: 80 });');
    });

    test('the close is MULTIPLIED into the reach, not another term', () => {
      // A term would have to be arbitrated against the drag and the bite;
      // a multiplier means 0 is flush, whatever else is running.
      const grow = SCRUB.slice(SCRUB.indexOf('const lumpGrow = useDerivedValue'), SCRUB.indexOf('const slotY'));
      expect((grow.match(/awake\.value \*/g) || []).length).toBe(1);
    });
  });

  /**
   * NOTHING IS EVER MAGNIFIED.
   *
   * The swell is `scaleX` on a view holding an SVG, and an SVG on iOS is a
   * layer with a bitmap drawn at its LAYOUT size — a transform resamples
   * it, it does not redraw it. Solve the profile at the RESTING depth and
   * every frame of the open is a magnified bitmap with soft, fuzzy flanks,
   * on the one shape the whole control is made of. Solved at the top of its
   * travel, every state is a scale down.
   *
   * It fails silently in two directions, so both are pinned: solve it small
   * and it blurs; let the spring's overshoot carry the scale past 1 and it
   * blurs for the handful of frames anybody is actually watching.
   */
  test('the profile is solved at the deepest reach, so every state scales DOWN', () => {
    expect(SCRUB).toMatch(/const LUMP_MAX = Math\.ceil\(LUMP_REST \* \(1 \+ 1\.14 \* \(LUMP_OPEN_S - 1\) \+ LUMP_BEAT_S\)\);/);
    expect(SCRUB).toMatch(/notchGeometry\(\{ depth: LUMP_MAX,/);
    const n = (name) => Number(new RegExp(`const ${name} = ([\\d.]+);`).exec(SCRUB)[1]);
    // The 1.14 is the open spring's single overshoot at ζ ≈ 0.54; the same
    // expression the file uses, recomputed here so a typo in it fails.
    const peak = n('LUMP_REST') * (1 + 1.14 * (n('LUMP_OPEN_S') - 1) + n('LUMP_BEAT_S'));
    expect(peak / Math.ceil(peak)).toBeLessThanOrEqual(1);
  });

  /**
   * THE BITE HAS TO LAND ON THE GESTURE IT WAS WRITTEN FOR.
   *
   * It fired only from the scroll reaction, which tests `nextMark !==
   * markIdx` — and the pan writes `markIdx` itself as the finger moves,
   * because the pan is what decides which letter the finger is on. So by
   * the time the reaction looked, the crossing had already been recorded
   * and the kick was skipped on every dragged letter: the one gesture the
   * agenda's day-crossing kick exists for.
   *
   * Pinned as "both paths call it", because the failure is silent — the
   * swerve simply travels smoothly and never nips, which looks like a
   * design decision rather than a dropped frame.
   */
  test('the swerve bites on a letter crossed by DRAGGING, not only by scrolling', () => {
    expect(SCRUB).toMatch(/const bite = \(\) => \{\s*\n\s*'worklet';/);
    // The touch path's copy, on the branch that moves markIdx. It lives in
    // `seekTo` now rather than inline in the pan — the bar is touched
    // absolutely, so both onBegin and onUpdate go through the one place
    // that turns a y into a position, and the bite belongs with them.
    const seek = SCRUB.slice(SCRUB.indexOf('const seekTo = (y)'), SCRUB.indexOf('const pan = useMemo'));
    expect(seek).toMatch(/if \(i !== markIdx\.value\) \{\s*\n\s*markIdx\.value = i;\s*\n\s*bite\(\);/);
    const pan = SCRUB.slice(SCRUB.indexOf('const pan = useMemo'), SCRUB.indexOf('}), [scrubTotal'));
    expect(pan).toMatch(/if \(slots\.value\.bar\) seekTo\(e\.y\);/);
    expect(pan).toMatch(/if \(S\.bar\) \{\s*\n\s*seekTo\(e\.y\);/);
    // …and the reaction's, still guarded so the two cannot double up.
    expect(SCRUB).toMatch(/if \(indexBar && \(!slots\.value\.on \|\| nextMark !== markIdx\.value\)\) bite\(\);/);
    // One definition. Two copies of the sequence is how they drift apart.
    expect(SCRUB_CODE.match(/withSpring\(0, LUMP_BEAT_SPRING\)/g) || []).toHaveLength(1);
  });

  /**
   * IT HAS TO MOVE WHILE YOU SCROLL ONE LETTER.
   *
   * Mark, 2026-12-17: "the notch doesn't move with the index scroll." Drawn
   * at the whole slot, it could only move when the LETTER changed — and on
   * his library that is barely ever, because CD1-Track No01 through No50 are
   * all one C. It parked there through hundreds of rows, which is
   * indistinguishable from broken.
   */
  test('the mark travels INSIDE a letter, not just between letters', () => {
    // A continuous slot, interpolated between the printed letters…
    expect(SCRUB).toMatch(/const slotPos = useSharedValue\(0\)/);
    expect(SCRUB).toMatch(/slotPos\.value = i \+ \(i \+ 1 < S\.n \? t : 0\)/);
    // …updated on EVERY frame of the reaction, not only on a boundary. The
    // boundary-only block is the one that starts `if (ans !== monthIdx`, so
    // the assignment must come before it.
    const posAt = SCRUB.indexOf('slotPos.value = i +');
    const boundaryAt = SCRUB.indexOf('if (ans !== monthIdx.value)');
    expect(posAt).toBeGreaterThan(-1);
    expect(posAt).toBeLessThan(boundaryAt);
    // markIdx stays WHOLE — it names the letter and fires the bite, and a
    // readout that changed letter mid-section would be a lie.
    expect(SCRUB).toMatch(/labelText\.value = data\.labels\[ans\]/);
  });

  /**
   * NOTHING TRAVELS, SO NOTHING CAN BE POSTED NEXT DOOR.
   *
   * Mark, 2026-12-18: "because we used translate X to hide the index bar it
   * is now in the middle of the tab next to music." The rail lives on a page
   * of a PAGER — there is no off-screen to its right, the Files page is
   * butted against it — so a 180pt slide did not hide the bar, it delivered
   * it to the neighbour. That cost the strip a clip to contain.
   *
   * The reveal is a fade again ("make the animation be simply that it fades
   * out"), so the whole mechanism goes: a rail that does not move cannot
   * leave its page. What the strip keeps is its WIDTH — the readout has to
   * have somewhere to be drawn, and a child outside its parent's bounds
   * draws on iOS and is clipped on Android.
   */
  test('the rail fades rather than travelling, and needs no clip for it', () => {
    expect(SCRUB).toMatch(/const railStyle = useAnimatedStyle\(\(\) => \(\{ opacity: visible\.value \}\)\);/);
    // No transform on the reveal, in either dress, and no clip to contain one.
    expect(SCRUB_CODE).not.toMatch(/INDEX_SLIDE/);
    expect(SCRUB_CODE).not.toMatch(/overflow: 'hidden' \}/);
    expect(SCRUB).toMatch(/indexBar && \{ width: INDEX_STRIP_W \}/);
    // The strip is still bounded by the furthest thing the index draws —
    // the letters and a readout stood off the GRAB rather than off the
    // hairline at the bezel. The MAX of the two.
    expect(SCRUB).toMatch(/const INDEX_STRIP_W = Math\.max\(/);
    expect(SCRUB).toMatch(
      /INDEX_BAR_REACH \+ LUMP_MAX_REACH \+ CALLOUT_GAP \+ CALLOUT_W_DATE \+ \d+,/,
    );
    expect(SCRUB).toMatch(/CALLOUT_LINE_RIGHT \+ CALLOUT_W_DATE \+ \d+,/);
  });

  test('the bay closes ON the line\'s edge, never lapped over it', () => {
    // The agenda laps its bay a point past its band. This one has nothing
    // to lap: its box is placed so edgeX lands on the line's own edge, and
    // both are the one opaque fill, so the two abut with no seam.
    expect(SCRUB).toMatch(/LUMP\.bayD\(LUMP\.edgeX\)/);
    expect(SCRUB).not.toMatch(/LUMP\.bayD\(LUMP\.svgW\)/);
  });

  test('the lump swells from the bar\'s edge, and its letter does not stretch', () => {
    // scaleX anchored on the edge — the shared helper, because deriving the
    // anchor by hand does not fail loudly: the swerve just slides along the
    // bar as it opens instead of growing out of one spot.
    expect(SCRUB).toMatch(/notchAnchor\(LUMP\.edgeX, LUMP\.svgW, lumpGrow\.value\)/);
    expect(SCRUB).toMatch(/scaleX: lumpGrow\.value/);
    // The scaled box holds the SVG and NOTHING else. Any text inside it
    // would be smeared by the very scale that makes the lump grow, on
    // exactly the frames it is being read — which is why the agenda keeps
    // its readout beside the bay rather than in it.
    const scaled = SCRUB.match(/styles\.lump,[\s\S]*?lumpStyle\]\}[\s\S]*?<\/Reanimated\.View>/);
    expect(scaled).toBeTruthy();
    expect(scaled[0]).toMatch(/<Svg/);
    expect(scaled[0]).not.toMatch(/AnimatedTextInput/);
    // The swerve carries no letter AT ALL now — Mark, 2026-12-18: it should
    // "not have the letters in it but just point towards the letter
    // overlay". The callout is the only large reading, and it rides the
    // same slot on its own node.
    expect(SCRUB).not.toMatch(/lumpReading|lumpLetter/);
    expect(SCRUB).toMatch(/styles\.callout,[\s\S]*?calloutStyle/);
  });

  /**
   * THE SAME SWERVE AT 'A' AS AT 'H'.
   *
   * Mark, 2026-12-18: "fix notch styling discrepancy at ends." The air at
   * the ends was 9pt and the swerve's curve is 33pt tall either side of its
   * tip, so the first and last letters had no bar for it to melt into and
   * the clip took it off square — a 4pt cliff where the shape should have
   * been. It is the kind of number that looks arbitrary and is not: it is
   * the shape's own `shoulderY`, so it has to be read off the shape.
   */
  test('the ends make room for the whole swerve, measured off the swerve', () => {
    expect(SCRUB).toMatch(
      /const INDEX_PAD_V = Math\.max\(\d+, Math\.ceil\(LUMP\.shoulderY - LETTER_H \/ 2\)\)/,
    );
    // A literal here is the regression: it was 9, and 9 is what cut the
    // swerve in half on the first and last letters.
    expect(SCRUB_CODE).not.toMatch(/const INDEX_PAD_V = \d+;/);
  });

  /**
   * NOTHING CUTS THE NOSE OFF.
   *
   * Mark, 2026-12-18: "on thumb over let the notch be subtle, and don't let
   * its end taper cut off." It was cut because the swerve was being
   * truncated on the letter panel's edge to join the two into one
   * silhouette, which also forced it open to 26 — a wedge, not a swerve.
   *
   * The clip stays, because it is the backstop at the bar's ends, and that
   * is exactly what makes this worth pinning: it is one number away from
   * taking the nose off again and the failure is a flat-ended taper that
   * reads as a rendering glitch rather than as a bug.
   */
  test('the clip clears the swerve\'s deepest reach, so the taper always ends in a nose', () => {
    expect(SCRUB).toMatch(/const LUMP_FRONT = Math\.ceil\(LUMP_MAX_REACH\) \+ \d+;/);
    expect(SCRUB).toMatch(
      /styles\.lumpClip,\s*\n\s*\{ right: INDEX_LINE_RIGHT, width: BAR_LINE_W \+ LUMP_FRONT,/,
    );
    const n = (name) => Number(new RegExp(`const ${name} = ([\\d.]+);`).exec(SCRUB)[1]);
    const reach = n('LUMP_REST') * (n('LUMP_OPEN_S') + n('LUMP_BEAT_S'));
    expect(Math.ceil(reach) + Number(/LUMP_FRONT = Math\.ceil\(LUMP_MAX_REACH\) \+ (\d+);/.exec(SCRUB)[1]))
      .toBeGreaterThan(reach);
    // And the swerve is subtle while a thumb is on it: the agenda's third,
    // not a crossing of the page.
    expect(reach).toBeLessThan(2 * n('LUMP_REST'));
  });

  /**
   * …AND THE PANEL STANDS OFF IT, measured from the DEEPEST reach.
   *
   * Mark, 2026-12-18: "let the letter panel overlay be a margin out not
   * touching the notch." The agenda keeps `NOTCH_MAX_REACH` for the same
   * reason and says why: measure the gap off the RESTING depth and the
   * swerve grows into the reading on exactly the frames you are reading it.
   * Here the bite would close it on every letter crossing.
   */
  test('the panel is a margin off the swerve at full stretch, not at rest', () => {
    expect(SCRUB).toMatch(/const LUMP_MAX_REACH = LUMP_REST \* \(LUMP_OPEN_S \+ LUMP_BEAT_S\);/);
    expect(Number(/const CALLOUT_GAP = (\d+);/.exec(SCRUB)[1])).toBeGreaterThan(0);
    /**
     * …AND IT IS MEASURED OFF THE HAND. Mark, 2026-12-27: "let the panel
     * showing the index scroll location panel be left off the scroller
     * rail handler so the finger scroll does not cover it." Measured off
     * the bar — a hairline at the bezel — it landed at 30: inside the
     * grab, under the thumb, under the finger behind it. The grab is the
     * one thing on screen that says where a hand can be, so the readout
     * clears THAT, which clears the letters inside it as well.
     */
    expect(SCRUB).toMatch(/const CALLOUT_LINE_RIGHT = INDEX_GRAB_RIGHT \+ INDEX_GRAB_W \+ CALLOUT_GAP;/);
    expect(SCRUB).toMatch(/\{ right: CALLOUT_LINE_RIGHT, width: readoutW \}/);
    const n2 = (name) => Number(new RegExp(`const ${name} = (\\d+);`).exec(SCRUB)[1]);
    const letterIn = n2('INDEX_RIGHT') + 12 + n2('HANDLE_RAIL_W') + 2 + n2('BAR_MIN_W');
    expect(n2('INDEX_RIGHT') + n2('INDEX_GRAB_W') + n2('CALLOUT_GAP'))
      .toBeGreaterThan(letterIn);
  });

  /**
   * …AND IT IS ROUNDED THE SAME ALL ROUND.
   *
   * Mark, 2026-12-18: "border radius all its edges subtly." It wore two
   * radii while the tail ran into it — near-square on that side so the
   * tail's flat cut stayed inside its silhouette. Nothing meets it now, and
   * two radii on a free-standing tile read as a tab, which is a different
   * object.
   */
  test('the panel is one radius, and a subtle one', () => {
    const box = SCRUB.match(/callout: \{([\s\S]*?)\n {2}\},/);
    expect(box).toBeTruthy();
    expect(box[1]).toMatch(/borderRadius: CALLOUT_R,/);
    expect(box[1]).not.toMatch(/border(Top|Bottom)(Left|Right)Radius/);
    // Subtle: rounded, not a pill. A radius at half the height IS a pill.
    const n = (name) => Number(new RegExp(`const ${name} = (\\d+);`).exec(SCRUB)[1]);
    expect(n('CALLOUT_R')).toBeLessThan(n('CALLOUT_H') / 2);
    expect(n('CALLOUT_R')).toBeGreaterThan(3);
  });

  /**
   * ONE SIDE, AND IT IS THE LEFT.
   *
   * Mark, 2026-12-18: "make the notch on one side (left side)." It had a
   * mirrored lobe on the bezel side for a few hours, from "on both sides
   * when there's no thumb covering it". A swell that only ever reads as
   * the bar thickening is not worth a second SVG and a second animated
   * style, and on the line there is nothing cut at rest to mirror.
   */
  test('the swerve is on one side, and nothing mirrors it', () => {
    expect(SCRUB_CODE).not.toMatch(/lumpBack|LUMP_BACK/);
    // One scaled box holding the shape, and the scale is not negated.
    expect(SCRUB_CODE.match(/scaleX: lumpGrow\.value/g) || []).toHaveLength(1);
    expect(SCRUB_CODE).not.toMatch(/scaleX: -/);
    // …so the clip no longer has to reach past the line's other edge.
    expect(SCRUB).toMatch(/\{ right: INDEX_LINE_RIGHT, width: BAR_LINE_W \+ LUMP_FRONT, borderRadius: BAR_LINE_W \/ 2 \}/);
  });

  /**
   * …AND IT LIFTS TOWARD ITS TIP.
   *
   * Mark, 2026-12-18: "see if you can give it a slight gradient." The
   * direction is not a free choice: the swerve ABUTS the bar rather than
   * lapping it, so the stop at `edgeX` has to be the bar's own colour or
   * the gradient prints the seam three passes went into removing. And it
   * has to be in userSpaceOnUse, or the scaleX that opens the swerve
   * slides the gradient along it instead of carrying it.
   */
  test('the swerve is filled with a gradient that starts at the line\'s colour', () => {
    expect(SCRUB).toMatch(/gradientUnits="userSpaceOnUse"/);
    expect(SCRUB).toMatch(/x1=\{LUMP\.edgeX\}[\s\S]*?x2=\{LUMP\.pad\}/);
    expect(SCRUB).toMatch(/<Stop offset="0" stopColor=\{LINE_FILL\} \/>/);
    expect(SCRUB).toMatch(/<Stop offset="1" stopColor=\{LUMP_TIP\} \/>/);
    // No per-dress alpha to get wrong any more: one opaque fill, one id.
    expect(SCRUB).not.toMatch(/lumpAlpha/);
    expect(SCRUB.match(/url\(#lumpFade\)/g) || []).toHaveLength(1);
  });

  /**
   * ONE SCROLLER, WHATEVER THE LIST IS SORTED BY.
   *
   * Mark, 2026-12-18: "make the index side scroller the same between
   * different index arrangements … unify both styles into one with best
   * recommended for best practice."
   *
   * There were two dresses and the sort picked between them, so toggling
   * A–Z ⇄ Recent swapped a black bar for a hairline with a round dot and a
   * pill — two different controls for one job. Now the bar is the bar in
   * every arrangement and the only thing the sort decides is whether there
   * is a COLUMN on it. That distinction is the honest one and it has to
   * stay: a printed alphabet over a date-sorted list points at places those
   * tracks are not.
   *
   * The hairline survives for the photo grid alone, where the component's
   * own reasoning for it holds — it floats on somebody's photographs and
   * earns its keep by disappearing.
   */
  test('every LIST index in the vault is the same bar', () => {
    // Music: the bar in both orders, and the letters gated on the order
    // rather than the dress.
    expect(MUSIC).toMatch(/indexBar\s*\n\s*\/\/ …and in the other order the readout is a month/);
    expect(MUSIC_CODE).not.toMatch(/indexBar=\{sortAZ\}/);
    expect(MUSIC).toMatch(/dateReadout=\{!sortAZ\}/);
    // Boards A–Z: the same bar. Its data already carried letter marks.
    const boards = GALLERY.slice(GALLERY.indexOf('data={albumsScrubData}'));
    expect(boards.slice(0, boards.indexOf('/>'))).toMatch(/indexBar/);
    // …and nothing else may quietly go back to picking a dress by sort.
    expect(codeOnly(GALLERY)).not.toMatch(/indexBar=\{\w+Sort/);
  });

  /**
   * A BAR WITH NO COLUMN STILL HAS TO MOVE.
   *
   * `slotPos` only ever came from the walk over printed marks, so a bar
   * without them would have parked the lens, the swerve and the readout at
   * the first slot and never moved them — silently, because every one of
   * the three agrees with the others about being wrong.
   *
   * It rides the scroll instead, in the SAME units, so the one anchor
   * expression the three of them read is untouched. A second position
   * formula is how three things that must agree stop agreeing.
   */
  test('with no printed column the mark rides the scroll, through the same anchor', () => {
    expect(SCRUB).toMatch(/\} else if \(S\.bar\) \{\s*\n[\s\S]{0,200}?slotPos\.value = inverted \? 1 - f : f;/);
    // One slot that runs the whole way down, rather than a second formula.
    expect(SCRUB).toMatch(/const slotStep = hasSlots \? Math\.max\(1, slotRun \/ \(slotCount - 1\)\) : slotRun;/);
    // Still exactly one anchor expression, read by the lens, the swerve and
    // the readout.
    const anchored = SCRUB.match(/translateY: markY\.value/g) || [];
    expect(anchored.length).toBeGreaterThanOrEqual(3);
    // And the drag maps to the HANDLE's travel, not the photo thumb's, or
    // the mark outruns the finger.
    expect(SCRUB).toMatch(/const span = Math\.max\(1, S\.bar \? S\.run : trackH\.value - THUMB\);/);
  });

  /**
   * THE RAIL BELONGS TO THE PAGE IT IS ON.
   *
   * Both of the gallery's rails have been gated on their own tab since they
   * were written; the Music page's never was, so it was mounted and live
   * over Boards and Files too — one mid-swipe frame from being drawn on
   * somebody else's page, which is what the index bar's own clip exists to
   * prevent from the other direction.
   */
  test('the music rail exists only on the music page', () => {
    expect(MUSIC).toMatch(/const musicScrubEnabled = pageActive && visibleTracks\.length >= 20;/);
    expect(GALLERY).toMatch(/pageActive=\{pagerTab === 'music'\}/);
    // Defaulted true, so a host that does not pass it keeps the rail rather
    // than silently losing it.
    expect(MUSIC).toMatch(/pageActive = true,/);
  });

  /**
   * …AND THE WHOLE ASSEMBLY STANDS CLEAR OF THE HAND HOLDING IT.
   *
   * Mark, 2026-12-18: "expand the letter and notch to be more far out left
   * from index bar and push index bar more far left with a greater space
   * from right edge of screen so that thumb can hitbox it more easily and
   * that the letter overlay won't be covered by my thumb."
   *
   * Both halves are reachable by a scan, and they are pinned together
   * because they are one measurement: the panel's near edge is INDEX_RIGHT
   * + the measured bar + the swerve's reach + the gap, so trimming any of
   * them puts the letter back under the thumb. A thumb on the bar covers
   * roughly 45pt in from the edge; the bar measures 19–21 at any font scale
   * the alphabet still fits at, so 19 is the safe stand-in here.
   */
  test('the letter panel clears a thumb, and the bar stands off the bezel', () => {
    const n = (name) => Number(new RegExp(`const ${name} = ([\\d.]+);`).exec(SCRUB)[1]);
    const reach = n('LUMP_REST') * (n('LUMP_OPEN_S') + n('LUMP_BEAT_S'));
    expect(n('INDEX_RIGHT') + 19 + reach + n('CALLOUT_GAP')).toBeGreaterThanOrEqual(45);
    // Off the edge in its own right: at 2 the bar sat on the bezel, and on
    // a phone with rounded sides part of it sat on the curve.
    expect(n('INDEX_RIGHT')).toBeGreaterThanOrEqual(8);
  });

  test('ONE dress, and every part of it sits in one place', () => {
    /**
     * Mark, 2026-12-27: "match exactly the design for the alphabet index
     * ruler to match exactly the design style of the recent index bar but
     * place the reference letters next to the ruler with the alphabet
     * letters."
     *
     * There were two dresses and the sort picked between them: a 21pt slab
     * of near-black with the letters on it, or a hairline with a thumb.
     * Toggling A–Z ⇄ Recent changed what the scrollbar WAS. The slab is
     * gone — it was only ever the backdrop thin white type needed — and
     * what the sort decides now is whether an alphabet is printed beside
     * the ruler. Pinned as the ABSENCE of a dress branch, because that is
     * the thing that would come back.
     */
    const n = (name) => Number(new RegExp(`const ${name} = ([\\d.]+);`).exec(SCRUB)[1]);
    expect(SCRUB).not.toMatch(/bareBar/);
    expect(SCRUB).not.toMatch(/barRight|barWidth|barInk/);
    // THE SILHOUETTE IS THREE VIEWS. The line, the swerve's clip and the
    // swerve inside it describe one shape between them, and all three are
    // measured from the bezel — one of them reading another number is a
    // step in the line.
    expect(SCRUB).toMatch(/styles\.indexBackdrop,[\s\S]{0,120}?\{ right: INDEX_LINE_RIGHT, width: BAR_LINE_W,/);
    expect(SCRUB).toMatch(/\{ right: INDEX_LINE_RIGHT, width: BAR_LINE_W \+ LUMP_FRONT/);
    expect(SCRUB).toMatch(/\{ right: BAR_LINE_W - LUMP\.pad \}/);
    // The notch comes out of the bezel itself (2026-12-26, "make the notch
    // edge be flush with the right edge").
    expect(n('INDEX_LINE_RIGHT')).toBe(0);
    // …and the GRAB stays inboard, where the thumb and the letters are:
    // same place in every arrangement (2026-12-18), and the bezel band
    // outboard of it belongs to the rows' ⋯.
    expect(SCRUB).toMatch(/const INDEX_GRAB_RIGHT = INDEX_RIGHT;/);
    expect(n('INDEX_RIGHT')).toBeGreaterThan(n('INDEX_LINE_RIGHT'));
  });

  test('the rail draws the grab it is asking you to use', () => {
    // Mark, 2026-12-26: "on scroll put a placeholder handle to grab and
    // scroll (on the left of the notch)." With the line out at the bezel
    // and the grab still at INDEX_RIGHT, the rail was asking to be held
    // somewhere it had drawn nothing.
    const handleAt = SCRUB.indexOf('styles.handle,');
    expect(handleAt).toBeGreaterThan(-1);
    /**
     * …AND IT IS THE WIDTH OF THE TRACK IT RIDES. Mark, 2026-12-27: "let
     * the scroll handler dot be the width of the rail."
     *
     * It was a 26pt disc on a 2pt line — a ball resting against the rail
     * rather than a thumb sliding along it, and 26pt of page covered
     * wherever it stood, which is how it came to be printed on top of its
     * own readout. A scrollbar's thumb is its track's width; that is what
     * makes the two read as one control.
     */
    expect(SCRUB).toMatch(/\[styles\.handle, \{ right: HANDLE_LANE, backgroundColor: handleInk \}, handleStyle\]/);
    expect(SCRUB).toMatch(/const HANDLE_W = HANDLE_RAIL_W;/);
    const handleStyleBlock = SCRUB.match(/ {2}handle: \{([\s\S]*?)\n {2}\},/)[1];
    expect(handleStyleBlock).toMatch(/width: HANDLE_W,/);
    expect(handleStyleBlock).toMatch(/borderRadius: HANDLE_W \/ 2,/);   // capsule ends
    // LAID OUT AT THE DRAGGING LENGTH, and shortened to the dot by a
    // scale — so the growth is free and the resting mark is the same
    // object as the grip. Mark, 2026-12-26: "a small dot that gets bigger
    // on drag so that it looks sleek."
    expect(handleStyleBlock).toMatch(/height: HANDLE_D,/);
    expect(Number(/const HANDLE_DOT = (\d+);/.exec(SCRUB)[1])).toBeLessThan(
      Number(/const HANDLE_D = (\d+);/.exec(SCRUB)[1]),
    );
    expect(SCRUB).toMatch(/const HANDLE_REST_S = HANDLE_DOT \/ HANDLE_D;/);
    // No blur left on it: 2pt of frost is a smudge, and a backdrop filter
    // re-sampled every frame of a scroll for two points of width is the
    // mood-gradient bet taken for nothing. Contrast carries it instead.
    expect(SCRUB).not.toMatch(/BlurView/);
    expect(SCRUB).not.toMatch(/HANDLE_BLUR/);
    expect(SCRUB).toMatch(/const handleInk = dark \? 'rgba\(255,255,255,0\.55\)' : 'rgba\(12,12,13,0\.55\)';/);
    // IN EVERY ARRANGEMENT: the lens the lettered bar used to have for
    // this went with the slab, and the thumb does its job — it rides the
    // same letter slot, so the letter beside it is the reading.
    expect(SCRUB.slice(handleAt - 700, handleAt)).toMatch(/indexBar \?/);
    // It must not steal the strip's touches — the strip is the target.
    expect(SCRUB.slice(handleAt - 200, handleAt)).toMatch(/pointerEvents="none"/);
    // …and it rides the same point the notch does, so the two move as one.
    expect(SCRUB).toMatch(
      /transform: \[\s*\n\s*\{ translateY: markY\.value - HANDLE_D \/ 2 \},/,
    );
  });

  test('…on a thin track, centred under it, that arrives with the rail', () => {
    // Mark, 2026-12-26: "make the scroll handler drag be on a thin rail".
    // Without a track the handle is a chip floating in a row — nothing says
    // how far it can travel, so its position means nothing.
    expect(SCRUB).toMatch(/ {2}handleRail: \{/);
    // ONE LANE for the track and the thumb, so the thumb is a stretch OF
    // the line rather than a mark beside it. The number is where the 26pt
    // chip used to centre it — the chip went, the line did not move.
    expect(SCRUB).toMatch(/const HANDLE_LANE = INDEX_RIGHT \+ 12;/);
    expect(SCRUB).toMatch(/right: HANDLE_LANE,\s*\n\s*bottom: bottomTail,/);
    expect(Number(/const HANDLE_RAIL_W = (\d+);/.exec(SCRUB)[1])).toBeLessThan(4);
    // A plain View inside the travelling layer: it fades with the rail and
    // owns no animation of its own.
    const railAt = SCRUB.indexOf('styles.handleRail,');
    expect(railAt).toBeGreaterThan(-1);
    expect(SCRUB.slice(railAt - 400, railAt)).toMatch(/indexBar \?/);
    expect(SCRUB.slice(railAt - 200, railAt)).toMatch(/pointerEvents="none"/);
    // …and the ALPHABET stands beside it rather than on it. Two points of
    // air off the track's inner edge: closer and the glyphs touch the
    // line they are a scale for.
    expect(SCRUB).toMatch(/const LETTER_LANE = HANDLE_LANE \+ HANDLE_RAIL_W \+ 2;/);
    expect(column()).toMatch(/right: LETTER_LANE,/);
    expect(column()).not.toMatch(/backgroundColor/);
  });

  test('…and the handle answers a thumb on its OWN spring', () => {
    // A derived value, never a withSpring inside the animated style — the
    // note by thumbScale measured that mistake at ~6ms of UI-thread work
    // per second of scrolling, to animate nothing.
    expect(SCRUB).toMatch(/const handleScale = useDerivedValue\(/);
    // scaleY, not scale: the width belongs to the track now, and a thumb
    // that fattens under the finger is no longer the track's width.
    expect(SCRUB).toMatch(/\{ scaleY: handleScale\.value \},/);
    // …and the DRAGGING end of it is 1, with the resting end below it:
    // the box is laid out at the size it reaches under a thumb, so the
    // small dot is a scale down and nothing is ever magnified.
    expect(SCRUB).toMatch(
      /handleScale = useDerivedValue\(\s*\n\s*\(\) => withSpring\(dragging\.value === 1 \? 1 : HANDLE_REST_S,/,
    );
  });

  test('the line is painted UNDER the grab, and the letters over it', () => {
    // Order is the whole thing. The line, then the touch strip, then the
    // alphabet — so the strip takes the drag and the letters are never
    // painted over by anything that is pointing at one of them.
    const backdrop = SCRUB.indexOf('styles.indexBackdrop');
    const handle = SCRUB.indexOf('<GestureDetector gesture={pan}>');
    const letters = SCRUB.indexOf('styles.indexColumn,');
    expect(backdrop).toBeGreaterThan(-1);
    expect(backdrop).toBeLessThan(handle);
    expect(handle).toBeLessThan(letters);
    // And the column paints nothing: it is type on the page, not a panel.
    expect(column()).not.toMatch(/backgroundColor/);
    // Its ink is the PAGE's, per render — white letters are what a slab
    // was needed for, and there is no slab. On a cream page they vanish.
    expect(SCRUB).toMatch(/const letterInk = dark \? 'rgba\(255,255,255,[\d.]+\)' : 'rgba\(12,12,13,[\d.]+\)';/);
    expect(SCRUB).toMatch(/\[styles\.indexLetter, \{ color: letterInk \}\]/);
    const letterStyle = SCRUB.match(/indexLetter: \{([\s\S]*?)\n {2}\},/)[1];
    expect(letterStyle).not.toMatch(/color:/);
  });

  test('the alphabet declares NO width — it takes its content\'s', () => {
    // An absolutely-positioned box with only `right` set measures itself. A
    // hardcoded width is the bug being fixed: it was 22, which was a number
    // that looked right at one font scale and clipped at the next.
    expect(column()).not.toMatch(/\bwidth:/);
    expect(column()).toMatch(/right: LETTER_LANE/);
    // …against a floor, so the lane the rows keep clear does not breathe
    // with the glyph, and a column with nothing printed on it cannot
    // collapse to its two paddings.
    expect(SCRUB).toMatch(/styles\.indexColumn, \{ bottom: bottomTail, minWidth: BAR_MIN_W \}/);
    /**
     * …AND NOTHING IS POSITIONED OFF THAT MEASUREMENT ANY MORE. The
     * backdrop, the clip and the swerve were all sized from the measured
     * column while the column WAS the bar; the bar is a declared hairline
     * now, so the measurement is nobody's business but the letters' and
     * the onLayout that read it is gone with the slab.
     */
    expect(SCRUB_CODE).not.toMatch(/\bbarW\b|setBarW/);
    // The line is one physical pixel, so there is no number to compare —
    // what matters is that it is declared and not measured.
    expect(SCRUB).toMatch(/const BAR_LINE_W = StyleSheet\.hairlineWidth;/);
    /**
     * AND NO PERMANENT MARK EITHER. This test asked for a `dot` until
     * 2026-12-23; the dot had already been taken out, and the assertion
     * was simply left behind — Mark, 2026-12-18: "when there's no thumb
     * remove the ball on the index, and on change of timeline index mark
     * let it show the date timeline mark … only on index mark delta
     * though." What replaced it is the readout's one-shot flash, so the
     * answer appears exactly when it changes instead of sitting there.
     */
    expect(SCRUB_CODE).not.toMatch(/\bDOT_D\b|styles\.dot\b|\bdotStyle\b/);
    expect(SCRUB).toMatch(/const markFlash = useSharedValue\(0\);/);
    expect(SCRUB).toMatch(/markFlash\.value = withSequence\(/);
    // The line is OPAQUE: the swerve sits on it, and two translucent fills
    // overlapping print as a darker patch. ONE ink for the whole rail —
    // the slab's 0.92 went with the slab.
    expect(SCRUB).toMatch(/const LINE_FILL = '#[0-9A-Fa-f]{6}';/);
    expect(SCRUB).not.toMatch(/BAR_FILL/);
  });

  test('the letters are evenly spaced, never placed by fraction', () => {
    // `space-between` is what makes collision impossible. The placement it
    // replaced put each letter at the fraction of the list where its tracks
    // began, which piles a dozen letters into one line on a library with a
    // single big section.
    expect(column()).toMatch(/justifyContent: 'space-between'/);
    // No letter may carry a per-mark `top` again.
    expect(SCRUB).not.toMatch(/styles\.indexLetter, \{ top:/);
  });

  test('how many letters fit is MEASURED against the pitch', () => {
    // A rail too short for the whole alphabet drops letters rather than
    // overprinting them.
    expect(SCRUB).toMatch(/LETTER_PITCH/);
    expect(SCRUB).toMatch(/const markCap = indexBar/);
  });

  test('the letter box is FIXED, because the lens travel is computed from it', () => {
    // A font-decided line height drifts the lens off the letters by a point
    // per slot, which compounds all the way down the bar.
    expect(SCRUB).toMatch(/height: LETTER_H,\s*\n\s*lineHeight: LETTER_H,/);
    expect(SCRUB).toMatch(/slotTop \+ slotY\.value \* slotStep/);
  });

  test('the slot geometry does NOT ride in the gesture\'s deps', () => {
    // It changes with `data`, and `data` is new on every keystroke in the
    // music search field — the one thing the memoised gesture above exists to
    // survive. It goes through a shared value instead.
    expect(SCRUB).toMatch(/const slots = useSharedValue\(/);
    expect(SCRUB).toMatch(/const S = slots\.value;/);
  });
});

describe('the handle is operable without a drag', () => {
  test('it is an ADJUSTABLE, which is what an index rail is', () => {
    expect(SCRUB).toMatch(/accessibilityRole="adjustable"/);
    expect(SCRUB).toMatch(/accessibilityActions=\{A11Y_ACTIONS\}/);
    expect(SCRUB).toMatch(/const A11Y_ACTIONS = \[\{ name: 'increment' \}, \{ name: 'decrement' \}\]/);
  });

  test('…and it steps by a GROUP, not by a percentage', () => {
    // The rail is an index OF something. "The next month" is the thing
    // somebody wants; a percentage step would make it a scrollbar.
    const fn = SCRUB.slice(SCRUB.indexOf('const onA11yAction'));
    expect(fn.slice(0, fn.indexOf('\n  }, ['))).toMatch(/starts\[next\] \/ Math\.max\(1, total - 1\)/);
  });
});

describe('what the gesture is rebuilt for', () => {
  test('a COUNT, not the whole data object', () => {
    // The pan's worklets read `data.total` and nothing else, but closing over
    // `data` meant the memo was keyed on it — and `data` is a new object on
    // every keystroke in the music search field, so every keystroke tore down
    // the native pan handler and built another.
    expect(SCRUB).toMatch(/const scrubTotal = Math\.max\(1, data\.total \|\| 0\);/);
    // `indexBar` joined them when the grab zone learnt to branch. It is a
    // boolean that changes only with the list's sort — what must stay out is
    // anything that changes as you type.
    expect(SCRUB).toMatch(/\}\), \[scrubTotal, inverted, onJump, indexBar\]\);/);
    const pan = SCRUB.slice(SCRUB.indexOf('const pan = useMemo'), SCRUB.indexOf('}), [scrubTotal'));
    expect(pan).not.toMatch(/data\./);
  });
});
