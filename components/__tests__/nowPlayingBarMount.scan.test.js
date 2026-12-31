const fs = require('fs');
const path = require('path');

const BAR = fs.readFileSync(
  path.join(__dirname, '..', 'NowPlayingBar.jsx'),
  'utf8',
);
const CARD = fs.readFileSync(
  path.join(__dirname, '..', '..', 'screens', 'TurtleScreen', 'components', 'NowPlayingCard.jsx'),
  'utf8',
);

/**
 * ── THE WIDGET BELONGS TO THE MUSIC TAB; THE BALL DOES NOT ───────────────
 *
 * Mark, 2026-11-28: "it is the music widget that lags behind and moves to
 * the next tab before it disappears."
 *
 * The card is assembled at the app ROOT, so it does not travel with a page
 * and nothing about the navigator's transition removes it. It was unmounted
 * by `vault` going null — which MusicVault publishes from its blur, and a
 * tab blur fires at the END of the transition. So the bar outlived the page
 * it belonged to and was still sitting over the new tab when it arrived.
 *
 * Making the sink faster could never fix that, because the sink was not
 * what was holding it there. This is a scan and not a render test because
 * what matters is WHICH signal gates the mount, and the difference between
 * the two is several frames of real time that jest does not have.
 */
describe('when the now playing widget stops existing', () => {
  test('THE PRESS ENDS IT, not the blur', () => {
    expect(BAR).toContain('if (!activeTrack) return null;');
    expect(BAR).toContain('if (inPlace ? !expanded : (!vault || balled)) return null;');
    expect(BAR).toContain('const balled = ball?.balled ?? false;');
  });

  /**
   * `balled` is set by the dock in `sink()`, before the navigator starts
   * moving. If that ever became something the card raised on its own, this
   * would quietly go back to being late.
   */
  test('…and the dock is what raises it', () => {
    const DOCK = fs.readFileSync(
      path.join(__dirname, '..', 'DockTabBar.jsx'),
      'utf8',
    );
    expect(DOCK).toContain('ball?.sink?.(slotCenterX(i, width, count));');
    // …where there is a strip to put away. The bar over the dock stays.
    expect(DOCK).toContain('if (sinksPlayer) ball?.sink');
  });

  /**
   * The other way in is a pull-down, and that one must NOT be cut short.
   * It is safe for a stronger reason than I assumed when I wrote this:
   * the card never raises `balled` at all. It morphs its own sheet to
   * MINI and the ball follows that on the UI thread, so a pull-down
   * leaves this gate untouched and the card stays mounted and tucked off
   * screen, exactly as before.
   *
   * Which also means `balled` is purely the DOCK saying you asked for
   * another tab — and that is what makes it the right signal here.
   */
  test('A PULL-DOWN DOES NOT TOUCH THIS GATE — the card never balls itself', () => {
    expect(CARD).not.toContain('setBalled(true)');
    // It morphs its own sheet instead, and the ball follows it there.
    expect(CARD).toContain('(now) => { morph.value = now; }');
  });
});
