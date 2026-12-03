/**
 * ── THE SETTINGS SECTION PICKER, AND WHERE ANALYTICS LIVES ──────────────
 *
 * Mark, 2026-12-02, with a screenshot of "Calend[ar]" and "Connectio[n]"
 * sitting on top of each other and the icons overlapping the words:
 * "put the analytics tab (for owner) under profile and not under settings
 * and make the tabs for settings be under a dropdown so they dont overlap
 * the way they currently do".
 *
 * Then 2026-12-03: "the reveal for settings dropdown is clunky and slow see
 * what is slowing down this animation and unify the dropdown with settings
 * header (put search bar under the dropdown) and optimize it and on dropdown
 * focus make the occluded view of the rest of the screen also apply to the
 * top notch".
 *
 * All of it is layout and frame-budget facts that no unit test would notice
 * and no snapshot would explain, so they are asserted against the source —
 * the same way the other scans in this app pin a rule rather than a
 * rendering.
 *
 * The failure modes being locked out:
 *   · a segmented control that divides the screen width by the tab count —
 *     fine at three, tight at five, broken at six, which means it breaks on
 *     the day somebody adds a tab and never on the day they wrote it;
 *   · a reveal that animates a LAYOUT property, which is the thing that was
 *     slow and the thing anybody rewriting this will reach for first.
 */
const fs = require('fs');
const path = require('path');

const read = (...p) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8');
const SETTINGS = read('SettingsScreen.js');
const SELECTOR = read('..', 'components', 'SettingsSectionSelector.jsx');
const PROFILE = read('ProfileScreen', 'index.jsx');

/** Prose stripped, for the assertions that must not be satisfied by a
 *  comment explaining the very thing they forbid — both files are heavily
 *  commented and several of the banned strings appear in that prose. */
const code = (src) => src
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/^\s*\/\/.*$/gm, '');

const SELECTOR_CODE = code(SELECTOR);
const SETTINGS_CODE = code(SETTINGS);

describe('the settings sections are a dropdown, not a rail', () => {
  /** THE BUG, as the thing that must not come back. */
  test('nothing divides the screen width by the number of tabs', () => {
    expect(SETTINGS).not.toMatch(/screenW[^\n]*\/\s*SETTINGS_TABS\.length/);
    // …and the sliding pill that control was built around is gone with it.
    expect(SETTINGS).not.toMatch(/tabIndicatorX/);
    expect(SETTINGS).not.toMatch(/styles\.tabPill/);
  });

  test('there is ONE control, and it opens a menu', () => {
    expect(SELECTOR).toMatch(/testID="settings-tab-select"/);
    expect(SELECTOR).toMatch(/onPress=\{toggle\}/);
    // Every tab is a row in the menu, so a label is never truncated to fit
    // a slice of the width.
    expect(SELECTOR).toMatch(/testID=\{`settings-tab-\$\{t\.key\}`\}/);
  });

  /**
   * A menu you can only dismiss by choosing something is a trap, and a tap
   * anywhere outside is the first thing anybody tries.
   */
  test('the menu can be dismissed without choosing', () => {
    expect(SELECTOR).toMatch(/onPress=\{close\}/);
    expect(SELECTOR).toMatch(/pointerEvents=\{open \? 'auto' : 'none'\}/);
  });

  /**
   * ── IT IS A REVEAL, NOT A POPOVER ─────────────────────────────────────
   *
   * Mark, 2026-12-02: "make the dropdown be a reveal with an expanding of
   * the page reveal as it opens with a smooth translation and make the
   * reveal have a dark backdrop."
   *
   * It shipped for one release as a Modal floating over the page, which
   * read as something that had landed ON the settings rather than a part
   * of them opening — and with a transparent backdrop, so the rows
   * appeared to hover over the card behind them with nothing between.
   */
  test('the list is IN the page, not floating over it', () => {
    expect(SELECTOR).not.toMatch(/<Modal/);
    expect(SELECTOR).not.toMatch(/measureInWindow/);
    // Clipped, so the rows slide out from behind the control rather than
    // fading in on top of the page.
    expect(SELECTOR).toMatch(/tabMenuClip:[\s\S]{0,160}overflow: 'hidden'/);
  });

  /**
   * ── AND IT COSTS NOTHING TO RUN ───────────────────────────────────────
   *
   * Mark, 2026-12-03: "clunky and slow". It was animating a `height`, which
   * cannot ride the native driver, so every frame was a JS tick that re-ran
   * Yoga over the whole settings tree — five pager pages of sections, all
   * mounted — to move one list 230pt.
   *
   * The replacement moves the same pixels with transforms: the list slides
   * behind an absolute clip, the page below slides down on a translateY.
   * Nothing is laid out per frame. This is the assertion that matters most
   * in this file, because animating the height is the obvious way to write
   * it and looks right until you hold the phone.
   */
  test('the reveal animates transforms, never a layout property', () => {
    // No animated height/width/margin/padding/inset anywhere in the reveal.
    expect(SELECTOR_CODE).not.toMatch(/(height|width|margin\w*|padding\w*|top|bottom):\s*anim\.interpolate/);
    expect(SETTINGS_CODE).not.toMatch(/(height|width|margin\w*|padding\w*|top|bottom):\s*tabMenuAnim\.interpolate/);
    // Both halves of the motion are translateY, and both are native.
    expect(SELECTOR_CODE).toMatch(/translateY: anim\.interpolate/);
    expect(SETTINGS_CODE).toMatch(/translateY: tabMenuAnim\.interpolate/);
    expect(SELECTOR_CODE).toMatch(/useNativeDriver: true/);
    expect(SELECTOR_CODE).not.toMatch(/useNativeDriver: false/);
    expect(SETTINGS_CODE).not.toMatch(/useNativeDriver: false/);
  });

  /**
   * The other half of "slow": the motion used to be kicked off by an effect,
   * which runs after the commit. So a tap re-rendered ~2,600 lines of
   * settings BEFORE the first frame. Started in the handler, the native
   * driver has the animation before React has begun the re-render.
   */
  test('the motion starts on the tap, not after a render', () => {
    expect(SELECTOR_CODE).toMatch(/const setMenu = useCallback\(\(next\) => \{[\s\S]{0,400}Animated\.timing\(anim/);
    expect(SELECTOR_CODE).not.toMatch(/useEffect\([\s\S]{0,200}Animated\.timing\(anim/);
  });

  /**
   * …and the third: the open state is held by the SELECTOR, so opening the
   * list re-renders a button and five rows rather than the whole screen.
   * If `tabMenuOpen` ever reappears as state on SettingsScreen, that is the
   * regression.
   */
  test('opening the list does not re-render the whole settings screen', () => {
    expect(SETTINGS_CODE).not.toMatch(/\btabMenuOpen\b/);
    expect(SELECTOR_CODE).toMatch(/const \[open, setOpen\] = useState\(false\)/);
    // The stylesheet is memoised too — it is handed to every section as a
    // prop, and rebuilding it per render allocated the lot each time.
    expect(SETTINGS_CODE).toMatch(/useMemo\(\(\) => createStyles\(theme\), \[theme\]\)/);
  });

  /** Measured, not estimated: a guessed row height cuts the last row off or
   *  leaves a gap under it, and both look like a rendering fault. */
  test('the height it opens to is the list’s real one', () => {
    expect(SELECTOR).toMatch(/onLayout=\{\(e\) => \{[\s\S]{0,200}onMeasureMenu/);
    expect(SETTINGS).toMatch(/onMeasureMenu=\{onMeasureMenu\}/);
  });

  test('the backdrop is actually dark, and fades with the reveal', () => {
    expect(SELECTOR).toMatch(/tabScrim:[\s\S]{0,320}backgroundColor: theme\.mode === 'dark' \? 'rgba\(0,0,0,0\.55\)' : 'rgba\(0,0,0,0\.38\)'/);
    // ONE value drives the dim, the slide and the chevron, so they cannot
    // disagree with each other.
    expect(SELECTOR).toMatch(/styles\.tabScrim, \{ top: -chromeTop, opacity: anim \}/);
  });

  /**
   * ── THE DIM REACHES THE NOTCH ─────────────────────────────────────────
   *
   * Mark, 2026-12-03: "on dropdown focus make the occluded view of the rest
   * of the screen also apply to the top notch". An `absoluteFill` of THIS
   * screen stops at a line under the host's title, leaving the title and
   * the status bar bright — which reads as an overlay that did not finish
   * drawing. The scrim is pulled up by however much window sits above us,
   * and that number is MEASURED, because the two hosts' headers are
   * different heights and a guess shows as a bright band.
   */
  test('the scrim covers the host’s header and the status bar', () => {
    expect(SELECTOR_CODE).toMatch(/top: -chromeTop/);
    expect(SELECTOR_CODE).not.toMatch(/tabScrim:[\s\S]{0,200}absoluteFillObject/);
    expect(SETTINGS_CODE).toMatch(/onLayout=\{onChromeLayout\}/);
    expect(SETTINGS_CODE).toMatch(/const onChromeLayout[\s\S]{0,200}layout\.y/);
    expect(SETTINGS_CODE).toMatch(/chromeTop=\{chromeTop\}/);
  });

  /** The control and its list sit above the scrim together — that is what
   *  makes the open list the lit thing and the rest of the page the dimmed
   *  one. Backwards, the menu would be behind its own backdrop. */
  test('the control stays lit while everything else dims', () => {
    // Both halves sit over the scrim. They are siblings, not nested, so both
    // have to say so — the tray used to inherit it from a wrapper.
    expect(SELECTOR).toMatch(/tabSelect:[\s\S]{0,480}zIndex: 20/);
    expect(SELECTOR).toMatch(/tabMenuClip:[\s\S]{0,320}zIndex: 20/);
    expect(SELECTOR).toMatch(/tabScrim:[\s\S]{0,240}zIndex: 10/);
    // And it is OPAQUE. A translucent wash over a scrim dims along with the
    // page it is meant to stand out from — which this control did, once.
    expect(SELECTOR).toMatch(/tabSelect:[\s\S]{0,320}backgroundColor: theme\.colors\.background/);
    expect(SELECTOR_CODE).not.toMatch(/tabSelect:[\s\S]{0,320}rgba\(0,0,0,0\.04\)/);
  });

  /**
   * ── IT IS PART OF THE HEADER ──────────────────────────────────────────
   *
   * Mark, 2026-12-03: "unify the dropdown with settings header (put search
   * bar under the dropdown)". So the selector is the first thing under the
   * host's title — full-bleed, no side margins, no radius — and the search
   * field comes after it. Source order IS render order here, so it is the
   * thing to pin.
   */
  test('the selector is above the search field, and full-bleed', () => {
    const selectorAt = SETTINGS.indexOf('<SettingsSectionSelector');
    const searchAt = SETTINGS.indexOf('styles.searchWrap');
    expect(selectorAt).toBeGreaterThan(-1);
    expect(searchAt).toBeGreaterThan(-1);
    expect(selectorAt).toBeLessThan(searchAt);
    // Edge to edge, continuing the title bar rather than sitting under it
    // as a card: no horizontal margin and no corner radius on either half.
    expect(SELECTOR_CODE).not.toMatch(/tabSelect:[\s\S]{0,320}(marginHorizontal|borderRadius)/);
    expect(SELECTOR_CODE).not.toMatch(/tabMenuClip:[\s\S]{0,200}marginHorizontal/);
    expect(SELECTOR_CODE).not.toMatch(/tabMenu:[\s\S]{0,320}borderRadius/);
  });

  /**
   * It no longer unmounts during a search. It is header chrome now, so
   * hiding it made the search field jump up into the title — and a control
   * that is there anyway may as well be the way out of a search.
   */
  test('the control survives a search, and picking a section ends one', () => {
    expect(SETTINGS).toMatch(/searching=\{searching\}/);
    expect(SETTINGS).toMatch(/const onPickSection = useCallback\(\(index\) => \{[\s\S]{0,200}setSearch\(''\)/);
  });

  /**
   * STYLE-RULES §8 proper — the per-row rules (no fill, insetRule between,
   * listGlyphInk on the glyph) are enforced for every converted list at
   * once in `utils/__tests__/listRows.scan.test.js`, and this tray is
   * registered there. What belongs HERE is the one thing specific to a
   * selection list: there is no rule above the first row, because the
   * control it unfolds from already closes with a hairline and two of them
   * a pixel apart read as a seam.
   */
  test('the tray’s first row carries no rule above it', () => {
    expect(SELECTOR_CODE).toMatch(/index > 0 && <View style=\{\[insetRule\(theme\), styles\.tabMenuRule\]\} \/>/);
  });

  /** The pager is NOT the thing that was broken, so it is still there:
   *  swiping between pages is a gesture people already have, and a layout
   *  bug is no reason to take it away. */
  test('swiping between pages still works', () => {
    expect(SETTINGS).toMatch(/pagerRef\.current\?\.scrollTo/);
    expect(SETTINGS).toMatch(/onPagerEnd/);
  });
});

describe('Analytics is a door on the Profile, not a Settings tab', () => {
  test('Settings does not carry it', () => {
    expect(SETTINGS).not.toMatch(/SecurityAnalyticsPanel/);
    expect(SETTINGS).not.toMatch(/key: 'analytics'/);
  });

  test('the Profile does, as a card', () => {
    expect(PROFILE).toMatch(/key: 'analytics'/);
    expect(PROFILE).toMatch(/SecurityAnalyticsPanel/);
  });

  /**
   * Owner-only, and ABSENT rather than present-and-empty: the endpoint
   * behind it 403s a member, and a door that opens onto a refusal is worse
   * than no door. `isOwner === true` and not a truthiness check — the hook
   * answers null until it knows, and null must not read as yes OR as no.
   */
  test('…and only for the owner', () => {
    expect(PROFILE).toMatch(/isOwner === true \? \[\{/);
    expect(PROFILE).toMatch(/useIsOwner/);
  });

  /** The door log is pulled when the page opens, never because somebody
   *  scrolled past the card. */
  test('it fetches nothing until it is opened', () => {
    expect(PROFILE).toMatch(/<SecurityAnalyticsPanel enabled=\{analyticsOpen\} \/>/);
  });
});
