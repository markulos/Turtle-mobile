const fs = require('fs');
const path = require('path');

/**
 * THE COMPOSER'S HITBOX IS GATED ON FOCUS, NOT ON MOUNT.
 *
 * Mark, 2026-11-27: "if the orchestrator is not there on the page don't let
 * the collide hitbox be there also."
 *
 * The music ball floats over every tab and bounces off registered
 * furniture. TurtleScreen registers its composer — and the first version
 * cleared that registration on UNMOUNT, which never happens: the tab
 * navigator keeps a screen alive once it has been opened. So the rect
 * stayed, and the ball bounced off an invisible message box on every other
 * tab for the rest of the session.
 *
 * A scan rather than a render test because the failure is about a
 * NAVIGATOR LIFECYCLE that this screen's own suites mock away — every test
 * file here stubs `useFocusEffect`, so a render test would be interrogating
 * the stub rather than the navigator. What can be checked honestly is the
 * shape of the code: that the publish lives inside a focus effect, that the
 * effect returns a teardown which clears it, and that a blurred screen
 * cannot re-register behind your back.
 */
const SRC = fs.readFileSync(path.join(__dirname, '..', '..', 'index.jsx'), 'utf8');

describe('the composer tells the music ball where it is', () => {
  test('it registers itself at all', () => {
    expect(SRC).toContain("publishSolid?.('composer'");
  });

  test('AND CLEARS ITSELF ON BLUR, not merely on unmount', () => {
    const focusBlocks = SRC.match(
      /useFocusEffect\(\s*useCallback\(\(\) => \{[\s\S]*?\}, \[[^\]]*\]\),?\s*\)/g,
    ) || [];
    const owning = focusBlocks.filter((b) => b.includes("publishSolid?.('composer'"));
    expect(owning).toHaveLength(1);
    expect(owning[0]).toMatch(/publishSolid\?\.\('composer', composerRectRef\.current\)/);
    expect(owning[0]).toMatch(/return \(\) => \{[\s\S]*publishSolid\?\.\('composer', null\)/);
  });

  test('a blurred screen that re-lays out does NOT re-register', () => {
    // A background tab still lays out on a rotation. The onLayout guards on
    // the same flag the focus effect sets, so a screen nobody is looking at
    // cannot drop a hitbox over the one they are.
    expect(SRC).toMatch(/if \(composerVisibleRef\.current\) publishSolid\?\.\('composer', rect\)/);
  });

  test('the rect is remembered even while blurred, so focus can restore it', () => {
    expect(SRC).toMatch(/composerRectRef\.current = rect;/);
  });
});
