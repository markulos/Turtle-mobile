const fs = require('fs');
const path = require('path');

const {
  holdVaultSession, releaseVaultSession, openVaultPassword,
} = require('../utils/vaultSession');

/**
 * THE OPEN VAULT, as the web-unlock approval's second source.
 *
 * Mark, 2026-12-10: "just approve unlock by biometrics if I am already in the
 * app." The approval card could only read the biometric copy in the keychain,
 * so with nothing enrolled it was a dead end — even with the vault open on
 * the next tab.
 *
 * The module is four lines; what is worth pinning is the LIFETIME (it must
 * not outlive the open vault) and the wiring at both ends, since a seam
 * nobody fills is just a null.
 */
describe('the open-vault seam', () => {
  afterEach(() => releaseVaultSession());

  it('holds nothing until a vault is opened', () => {
    expect(openVaultPassword()).toBeNull();
  });

  it('holds the password while the vault is open', () => {
    holdVaultSession('correct horse');
    expect(openVaultPassword()).toBe('correct horse');
  });

  it('LETS GO ON LOCK — the whole point of the lifetime', () => {
    holdVaultSession('correct horse');
    releaseVaultSession();
    expect(openVaultPassword()).toBeNull();
  });

  it('treats an empty password as nothing held', () => {
    holdVaultSession('');
    expect(openVaultPassword()).toBeNull();
    holdVaultSession(undefined);
    expect(openVaultPassword()).toBeNull();
  });

  it('a later unlock replaces an earlier one', () => {
    // A master password changed mid-session: the live one is the right one,
    // where the enrolled copy would still be the old.
    holdVaultSession('old');
    holdVaultSession('new');
    expect(openVaultPassword()).toBe('new');
  });
});

/**
 * Both ends of the seam, by scan: these are one-line calls in large files and
 * either of them going missing leaves the feature silently off.
 */
describe('the seam is actually wired up', () => {
  const read = (...p) => fs.readFileSync(path.resolve(__dirname, ...p), 'utf8');
  const HOOK = read('..', 'hooks', 'useVault.js');
  const CARD = read('..', '..', '..', 'components', 'VaultUnlockApproval.jsx');

  it('useVault holds on unlock and releases on lock', () => {
    expect(HOOK).toMatch(/import \{ holdVaultSession, releaseVaultSession \} from '\.\.\/utils\/vaultSession'/);
    expect(HOOK).toMatch(/holdVaultSession\(password\);/);
    expect(HOOK).toMatch(/releaseVaultSession\(\);/);
  });

  it('the approval card prefers the open vault, then the keychain', () => {
    expect(CARD).toMatch(/openVaultPassword\(\)\s*\n\s*\|\| await SecureStore\.getItemAsync\(BIO_PW_KEY\)/);
  });

  it('…and still requires the number AND a live biometric before sealing', () => {
    // The seam changes WHERE the password comes from, nothing about what has
    // to be proved first. If either of these goes, this is a hole.
    const approve = CARD.slice(CARD.indexOf('const approve = useCallback'), CARD.indexOf('const deny = useCallback'));
    expect(approve).toMatch(/if \(!challenge \|\| !canApprove\(\{ needsCode, code, busy \}\)\) return;/);
    expect(approve).toMatch(/LocalAuthentication\.authenticateAsync\(/);
    expect(approve).toMatch(/if \(!auth\.success\) return;/);
    // …and the seal happens after both, not before.
    expect(approve.indexOf('sealTo(')).toBeGreaterThan(approve.indexOf('authenticateAsync('));
  });

  it('the dead-end message is gone', () => {
    // It told you to go and enable something, which is not what this phone
    // needs any more.
    expect(CARD).not.toContain('Set up biometric unlock first');
  });
});
