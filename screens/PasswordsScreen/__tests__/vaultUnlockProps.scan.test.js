const fs = require('fs');
const path = require('path');

/**
 * ONE UNLOCK SCREEN, TWO CALL SITES — and they have to agree.
 *
 * Mark, 2026-12-10: "maybe you keep getting it wrong cause I am not
 * specifying it is the mobile vault master password screen that does not give
 * feedback on input."
 *
 * He was right, and the specifying was the whole fix. There are two ways into
 * this component:
 *
 *   screens/PasswordsScreen/index.jsx            — the Vault TAB
 *   screens/TurtleScreen/components/VaultOverlay — the "Password Vault" page
 *                                                  on the Turtle tab, which
 *                                                  is the one in his hand
 *
 * The Face ID rewrite (2026-12-09) changed what UnlockScreen takes and updated
 * the first call site only. The second went on passing `onUnlock` and
 * `errorMessage`, props the component had stopped reading — so `tryPassword`
 * arrived UNDEFINED, `await tryPassword(password)` threw inside an async
 * handler with no catch, and pressing Unlock did nothing whatsoever. No error
 * line, no buzz, no unlock. Two days of debugging the wrong screen.
 *
 * Nothing about that is visible in a diff of either file alone, and nothing
 * fails: React does not mind a missing prop, and jest never mounted
 * VaultOverlay. So it is counted here instead — both call sites, against the
 * one list the component destructures.
 */

const ROOT = path.resolve(__dirname, '..', '..', '..');
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), 'utf8');

const SCREEN = read('screens', 'PasswordsScreen', 'components', 'UnlockScreen.jsx');
const TAB = read('screens', 'PasswordsScreen', 'index.jsx');
const OVERLAY = read('screens', 'TurtleScreen', 'components', 'VaultOverlay.jsx');

/** The props UnlockScreen actually destructures, minus the defaulted ones. */
const required = () => {
  const sig = SCREEN.slice(SCREEN.indexOf('export const UnlockScreen = ({'), SCREEN.indexOf('}) => {'));
  return sig
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => /^[a-zA-Z]\w*,$/.test(l))   // `foo,` — a default (`foo = x,`) is optional
    .map((l) => l.slice(0, -1));
};

/** What a call site hands it: `<UnlockScreen a={} b={} />`. */
const passedBy = (src) => {
  const at = src.indexOf('<UnlockScreen');
  if (at < 0) return null;
  const tag = src.slice(at, src.indexOf('/>', at));
  return (tag.match(/^\s*(\w+)=\{/gm) || []).map((m) => m.trim().replace('={', ''));
};

describe('every way into the unlock screen', () => {
  const needed = required();

  it('the component asks for the props this test thinks it does', () => {
    // A sanity check on the parser above: if the signature is reshaped and
    // this list goes empty, every assertion below would pass vacuously.
    expect(needed).toEqual(expect.arrayContaining([
      'tryPassword', 'finishUnlock', 'requestOtp', 'verifyOtp', 'biometricUnlock',
    ]));
    expect(needed.length).toBeGreaterThanOrEqual(5);
  });

  it.each([
    ['the Vault tab', () => passedBy(TAB)],
    ['the Password Vault page on the Turtle tab', () => passedBy(OVERLAY)],
  ])('%s passes every one of them', (_label, get) => {
    const passed = get();
    expect(passed).not.toBeNull();
    expect(needed.filter((p) => !passed.includes(p))).toEqual([]);
  });

  it('NEITHER still passes the props from before the Face ID rewrite', () => {
    // `onUnlock` and `errorMessage` are not read by the component. Passing
    // them is not an error — it is silence, which is worse.
    for (const [label, passed] of [['tab', passedBy(TAB)], ['overlay', passedBy(OVERLAY)]]) {
      expect([label, passed.filter((p) => p === 'onUnlock' || p === 'errorMessage')])
        .toEqual([label, []]);
    }
  });

  it('…and the component does not read them either', () => {
    const sig = SCREEN.slice(SCREEN.indexOf('export const UnlockScreen = ({'), SCREEN.indexOf('}) => {'));
    expect(sig).not.toMatch(/\bonUnlock\b|\berrorMessage\b/);
  });

  it('a third call site would be caught by this test, not by a user', () => {
    // If one appears, add it above. The count is the tripwire.
    const sites = [];
    const walk = (dir) => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        if (e.name === 'node_modules' || e.name === '__tests__') continue;
        const full = path.join(dir, e.name);
        if (e.isDirectory()) walk(full);
        else if (/\.jsx?$/.test(e.name) && fs.readFileSync(full, 'utf8').includes('<UnlockScreen')) {
          sites.push(path.relative(ROOT, full).split(path.sep).join('/'));
        }
      }
    };
    walk(path.join(ROOT, 'screens'));
    expect(sites.sort()).toEqual([
      'screens/PasswordsScreen/index.jsx',
      'screens/TurtleScreen/components/VaultOverlay.jsx',
    ]);
  });
});
