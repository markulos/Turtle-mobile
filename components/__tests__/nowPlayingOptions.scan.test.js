/**
 * ── THE ⋯ ON THE FULL-SCREEN PLAYER ─────────────────────────────────────
 *
 * Mark, 2026-12-04: "for music in mobile in full screen have a three dot
 * button for options for the active track and let the options be overlayed
 * over the fullscreen music widget".
 *
 * The second half of that sentence is the hard half, and it is a fact about
 * WHERE THINGS ARE MOUNTED rather than about any one component:
 *
 *   · the player is mounted at the APP root, after the navigator, because
 *     that is the only way it can paint over the tab bar;
 *   · the ⋯ menu has always lived in the music vault, which is a screen
 *     UNDER the navigator, with the playlists and the sharing and the
 *     renaming;
 *   · so the menu, rendered where it lives, draws underneath the open
 *     player — invisible, with the card over it, which is exactly the bug
 *     this arrangement exists to avoid.
 *
 * The chain that fixes it is four files agreeing, and every link is
 * invisible at a glance: a missing host in App.js, or a sheet left behind in
 * the page, and the button works perfectly while the menu never appears.
 * None of it can be seen by mounting any one of them.
 */
const fs = require('fs');
const path = require('path');

const read = (...p) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8');
const APP = read('..', 'App.js');
const CARD = read('..', 'screens', 'TurtleScreen', 'components', 'NowPlayingCard.jsx');
const BAR = read('NowPlayingBar.jsx');
const VAULT = read('..', 'screens', 'TurtleScreen', 'components', 'MusicVault.jsx');
const SEAM = read('..', 'context', 'MusicBallContext.jsx');
const PORTAL = read('ScreenPortal.jsx');

/** Prose stripped — every one of these files explains the arrangement at
 *  length, and an assertion must not be satisfied by the explanation. */
const code = (src) => src
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/^\s*\/\/.*$/gm, '');

const APP_CODE = code(APP);
const CARD_CODE = code(CARD);
const VAULT_CODE = code(VAULT);

describe('the key', () => {
  test('the card draws a ⋯ when it is given something to open', () => {
    expect(CARD_CODE).toMatch(/testID="now-playing-options"/);
    expect(CARD_CODE).toMatch(/name="dots-horizontal"/);
    expect(CARD_CODE).toMatch(/onOptions \? \(/);
  });

  /**
   * ONLY on the open card. The bar is a name and three transport keys across
   * a strip; a fourth target beside them is how you mean to press pause and
   * open a menu instead. Its opacity is the exact mirror of the ball key's,
   * which belongs to the other state.
   */
  test('…and only once the card is open', () => {
    expect(CARD_CODE).toMatch(/const optionsKeyStyle = useAnimatedStyle\(\(\) => \(\{ opacity: held\(sheet\.value\) \}\)\)/);
    expect(CARD_CODE).toMatch(/pointerEvents=\{resting === FULL \? 'box-none' : 'none'\}/);
  });

  /**
   * ABSOLUTE. Every difference between the card's two states has to be a
   * transform or an opacity: the measured heights ARE the distance the
   * spring animates against, so a key that added a point to the header
   * would change the travel underneath the spring mid-flight.
   */
  test('and it adds no height to the header it sits in', () => {
    expect(CARD_CODE).toMatch(/optionsKey: \{ position: 'absolute'/);
  });

  /** Nothing to ask → no key, rather than a key that does nothing. */
  test('away from the music tab there is no key at all', () => {
    expect(code(BAR)).toMatch(/onOptions=\{ball\?\.hasOptions \? ball\.openOptions : undefined\}/);
    expect(code(SEAM)).toMatch(/setHasOptions\(!!fn\)/);
  });
});

describe('the menu appears OVER the player', () => {
  /**
   * The app-scoped portal exists for this one thing. A screen's own host is
   * the last child of that screen — still under the navigator, still under
   * the player.
   */
  test('there is an app-level portal host, and it is the last thing in the tree', () => {
    expect(APP_CODE).toMatch(/<AppPortalProvider>/);
    expect(APP_CODE).toMatch(/<AppPortalHost \/>/);
    const host = APP_CODE.indexOf('<AppPortalHost />');
    const player = APP_CODE.indexOf('<NowPlayingBar />');
    const ball = APP_CODE.indexOf('<MusicBall />');
    expect(player).toBeGreaterThan(-1);
    expect(host).toBeGreaterThan(player);
    expect(host).toBeGreaterThan(ball);
  });

  test('the host is inside the providers the sheet reads', () => {
    // It renders where the HOST is, so it sees the contexts above the host —
    // not the ones above the <AppPortal>. The player's own providers are the
    // ones its sheet needs.
    const provider = APP_CODE.indexOf('<AppPortalProvider>');
    const musicBall = APP_CODE.indexOf('<MusicBallProvider>');
    expect(musicBall).toBeGreaterThan(-1);
    expect(provider).toBeGreaterThan(musicBall);
  });

  test('the vault sends its sheet up there while the player is open', () => {
    expect(VAULT_CODE).toMatch(/<AppPortal id="music-track-options">\{actionsSheet\}<\/AppPortal>/);
  });

  /**
   * ONE home at a time. Two mounts would be two sheets with two sets of
   * internal state, and the one you were typing a new playlist name into
   * would be whichever React happened to put second.
   */
  test('…and steps out of the page while it does', () => {
    const inPage = VAULT_CODE.match(/\{!nowPlayingOpen && sheetLayer === '\w+' && actionsSheet\}/g);
    expect(inPage).toHaveLength(5);
    expect(VAULT_CODE).not.toMatch(/\{sheetLayer === '\w+' && actionsSheet\}/);
  });
});

describe('what the key opens', () => {
  /**
   * The ACTIVE track's own ⋯ — the same sheet the library row opens, with
   * the same playlists, sharing, renaming and deleting. Registered through
   * the seam the caption handler already uses, so there is one menu in the
   * app and not a second thinner one built at the root.
   */
  test('the vault registers the active track’s menu while it is mounted', () => {
    expect(VAULT_CODE).toMatch(/setOptionsHandler\(\(\) => openSheet\(activeId\)\)/);
    expect(VAULT_CODE).toMatch(/return \(\) => setOptionsHandler\(null\)/);
  });

  /** With nothing playing there is nothing to open, and the key goes. */
  test('and unregisters it when there is no active track', () => {
    expect(VAULT_CODE).toMatch(/if \(!activeId\) \{ setOptionsHandler\(null\); return undefined; \}/);
  });
});

describe('the two portal scopes stay apart', () => {
  /**
   * A `<ScreenPortal>` inside a screen that is ALSO under the app provider
   * must still find its own screen's host. Nearest-provider semantics on one
   * shared context would hand it whichever was closer — which is not a
   * choice any caller should have to think about.
   */
  test('they are separate contexts, not one shared one', () => {
    expect(PORTAL).toMatch(/const PortalContext = createContext\(null\)/);
    expect(PORTAL).toMatch(/const AppPortalContext = createContext\(null\)/);
    expect(PORTAL).toMatch(/export const ScreenPortal = makePortal\(PortalContext\)/);
    expect(PORTAL).toMatch(/export const AppPortal = makePortal\(AppPortalContext\)/);
  });
});
