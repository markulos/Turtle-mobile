/**
 * ── THE SETTINGS SECTION PICKER, AND WHERE ANALYTICS LIVES ──────────────
 *
 * Mark, 2026-12-02, with a screenshot of "Calend[ar]" and "Connectio[n]"
 * sitting on top of each other and the icons overlapping the words:
 * "put the analytics tab (for owner) under profile and not under settings
 * and make the tabs for settings be under a dropdown so they dont overlap
 * the way they currently do".
 *
 * Both halves are layout facts that no unit test would notice and no
 * snapshot would explain, so they are asserted against the source — the
 * same way the other scans in this app pin a rule rather than a rendering.
 *
 * The failure mode being locked out: a segmented control that divides the
 * screen width by the number of tabs. It is fine at three, tight at five
 * and broken at six, which means it breaks on the day somebody adds a tab
 * and never on the day they wrote the control.
 */
const fs = require('fs');
const path = require('path');

const read = (...p) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8');
const SETTINGS = read('SettingsScreen.js');
const PROFILE = read('ProfileScreen', 'index.jsx');

describe('the settings sections are a dropdown, not a rail', () => {
  /** THE BUG, as the thing that must not come back. */
  test('nothing divides the screen width by the number of tabs', () => {
    expect(SETTINGS).not.toMatch(/screenW[^\n]*\/\s*SETTINGS_TABS\.length/);
    // …and the sliding pill that control was built around is gone with it.
    expect(SETTINGS).not.toMatch(/tabIndicatorX/);
    expect(SETTINGS).not.toMatch(/styles\.tabPill/);
  });

  test('there is ONE control, and it opens a menu', () => {
    expect(SETTINGS).toMatch(/testID="settings-tab-select"/);
    expect(SETTINGS).toMatch(/onPress=\{openTabMenu\}/);
    // Every tab is a row in the menu, so a label is never truncated to fit
    // a slice of the width.
    expect(SETTINGS).toMatch(/testID=\{`settings-tab-\$\{t\.key\}`\}/);
  });

  /**
   * A menu you can only dismiss by choosing something is a trap, and a tap
   * anywhere outside is the first thing anybody tries.
   */
  test('the menu can be dismissed without choosing', () => {
    expect(SETTINGS).toMatch(/onPress=\{closeTabMenu\}/);
    expect(SETTINGS).toMatch(/pointerEvents=\{tabMenuOpen \? 'auto' : 'none'\}/);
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
    expect(SETTINGS).not.toMatch(/<Modal/);
    expect(SETTINGS).not.toMatch(/measureInWindow/);
    // Its height is what animates, so the page opens to make room.
    expect(SETTINGS).toMatch(/height: tabMenuAnim\.interpolate\(\{ inputRange: \[0, 1\], outputRange: \[0, tabMenuH\] \}\)/);
    expect(SETTINGS).toMatch(/tabMenuClip:[\s\S]{0,80}overflow: 'hidden'/);
  });

  /** Measured, not estimated: a guessed row height cuts the last row off or
   *  leaves a gap under it, and both look like a rendering fault. */
  test('the height it opens to is the list’s real one', () => {
    expect(SETTINGS).toMatch(/onLayout=\{\(e\) => \{[\s\S]{0,160}setTabMenuH/);
  });

  test('the backdrop is actually dark, and fades with the reveal', () => {
    expect(SETTINGS).toMatch(/tabScrim:[\s\S]{0,220}backgroundColor: theme\.mode === 'dark' \? 'rgba\(0,0,0,0\.55\)' : 'rgba\(0,0,0,0\.38\)'/);
    // ONE value drives both, so the dim and the slide cannot disagree.
    expect(SETTINGS).toMatch(/styles\.tabScrim, \{ opacity: tabMenuAnim \}/);
  });

  /** The control and its list sit above the scrim together — that is what
   *  makes the open list the lit thing and the rest of the page the dimmed
   *  one. Backwards, the menu would be behind its own backdrop. */
  test('the control stays lit while everything else dims', () => {
    expect(SETTINGS).toMatch(/tabZone: \{ zIndex: 20 \}/);
    expect(SETTINGS).toMatch(/tabScrim:[\s\S]{0,120}zIndex: 10/);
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
