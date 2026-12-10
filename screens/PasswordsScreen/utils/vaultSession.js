/**
 * THE OPEN VAULT, for the one thing outside the vault screen that needs it.
 *
 * Mark, 2026-12-10: "just approve unlock by biometrics if I am already in the
 * app."
 *
 * The web-unlock approval sheet (components/VaultUnlockApproval) has to SEAL
 * the master password to the browser that asked, so it needs the plaintext.
 * Its only source was the biometric copy in the keychain — so with nothing
 * enrolled it was a dead end that said "set up biometric unlock first", even
 * with the vault sitting open on the next tab.
 *
 * ── Why a module variable and not a context ──────────────────────────────
 *
 * Because the point is to add NO reach. A React context would put the
 * plaintext in a provider near the app root, where every component below it
 * can take it by calling a hook. This is a private variable in one module
 * that two named files import, which is the smallest seam that answers the
 * question.
 *
 * ── What this does and does not widen ────────────────────────────────────
 *
 * It does NOT persist anything. The password is already in `useVault`'s
 * React state for exactly as long as the vault is open; this is the same
 * process, the same memory, the same lifetime. Locking the vault clears it,
 * and so does the process ending.
 *
 * It is NOT a way round the approval. The sheet still requires the number
 * shown by the browser AND a live Face/Touch ID check before it seals
 * anything — this only changes where the password is fetched from once those
 * have passed.
 */

let open = null;

/** Called by useVault when an unlock completes. */
export const holdVaultSession = (password) => {
  open = password || null;
};

/** Called by useVault on lock. Also safe to call when nothing is held. */
export const releaseVaultSession = () => {
  open = null;
};

/** The master password of the vault open in this app, or null. */
export const openVaultPassword = () => open;

export default { holdVaultSession, releaseVaultSession, openVaultPassword };
