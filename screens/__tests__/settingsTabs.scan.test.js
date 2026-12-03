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
    expect(SETTINGS).toMatch(/<Pressable style=\{StyleSheet\.absoluteFill\} onPress=\{closeTabMenu\}/);
    expect(SETTINGS).toMatch(/onRequestClose=\{closeTabMenu\}/);
  });

  /** It is anchored to the button it came from — a menu that opens somewhere
   *  else is a menu you have to go and find. */
  test('the menu opens where the button is', () => {
    expect(SETTINGS).toMatch(/measureInWindow/);
    expect(SETTINGS).toMatch(/top: tabMenuAt\.y \+ tabMenuAt\.h/);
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
