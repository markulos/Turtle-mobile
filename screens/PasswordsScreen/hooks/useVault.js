import { useState, useEffect, useCallback } from 'react';
import { Alert } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import * as LocalAuthentication from 'expo-local-authentication';
import {
  checkVaultSetup,
  setupVault,
  unlockVault,
  lockVault,
  resetVault,
  encryptEntry,
  decryptEntry,
  decryptEntries,
} from '../utils/crypto';
import { holdVaultSession, releaseVaultSession } from '../utils/vaultSession';

// SecureStore key holding the master password for biometric unlock. Written only
// AFTER a successful master-password unlock (with the user's opt-in); read only
// behind a fresh device biometric prompt. SecureStore is the OS keychain/keystore
// (hardware-encrypted at rest); the biometric is the gate to retrieving it.
const BIO_PW_KEY = 'turtleVaultMasterPwBio';

/**
 * The user turned biometric unlock OFF by hand. Persisted, because "I do not
 * want my master password in the keychain" has to survive a relaunch.
 *
 * Its absence is NOT consent — see `finishUnlock`, which only enrols after the
 * user has just proved the master password on a device that has Face/Touch ID
 * enrolled. This key is what the header's Face ID switch writes.
 */
const BIO_OPTED_OUT_KEY = 'turtleVaultBioOptOut';

export const useVault = (getBaseUrl, isConnected) => {
  const [isSetup, setIsSetup] = useState(false);
  const [isUnlocked, setIsUnlocked] = useState(false);
  const [masterPassword, setMasterPassword] = useState(null);
  const [entries, setEntries] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isProcessing, setIsProcessing] = useState(false);
  // True while entries are being fetched/decrypted after an unlock. Lets the UI
  // show a "Fetching vaults…" loader instead of flashing the empty state before
  // the server responds.
  const [isLoadingEntries, setIsLoadingEntries] = useState(false);
  const [bioAvailable, setBioAvailable] = useState(false); // device has enrolled biometrics
  const [bioHasSaved, setBioHasSaved] = useState(false);   // a master pw is saved for biometric unlock
  const [bioOptedOut, setBioOptedOut] = useState(false);   // the user turned it off by hand
  /** 'face' | 'fingerprint' | 'biometrics' — what to CALL it on this device. */
  const [bioKind, setBioKind] = useState('biometrics');
  /**
   * Whether the unlock screen should fire the biometric prompt by itself.
   *
   * Mark, 2026-12-09: "make vault open with Face ID rather than master
   * password." So this starts ARMED rather than waiting for the one narrow
   * case it used to (a cold start where the vault had been left open) — the
   * screen asks for a face the moment it appears, and the master password is
   * the fallback behind it.
   *
   * IT IS CONSUMED ON USE, and the latch lives up here rather than in the
   * screen. Face ID backgrounds the app while its overlay is up, which brings
   * the foreground re-check through `checkSetup` and can remount the screen
   * underneath — a per-mount guard would re-fire the prompt each time, which
   * is the loop that comment below is about. Once spent it stays spent until
   * the vault is locked again.
   */
  const [autoBioArmed, setAutoBioArmed] = useState(true);

  // Detect biometric hardware + enrollment, what KIND it is, and whether a
  // master password is saved.
  const refreshBiometricState = useCallback(async () => {
    try {
      const hasHw = await LocalAuthentication.hasHardwareAsync();
      const enrolled = hasHw && (await LocalAuthentication.isEnrolledAsync());
      setBioAvailable(!!enrolled);
      if (enrolled) {
        // Call it what the phone calls it. "Unlock with biometrics" is a
        // phrase nobody's hardware is named after; Mark asked for Face ID.
        const types = await LocalAuthentication.supportedAuthenticationTypesAsync().catch(() => []);
        const FACE = LocalAuthentication.AuthenticationType?.FACIAL_RECOGNITION;
        const PRINT = LocalAuthentication.AuthenticationType?.FINGERPRINT;
        if (FACE != null && types?.includes?.(FACE)) setBioKind('face');
        else if (PRINT != null && types?.includes?.(PRINT)) setBioKind('fingerprint');
        else setBioKind('biometrics');
      }
      const saved = await SecureStore.getItemAsync(BIO_PW_KEY).catch(() => null);
      setBioHasSaved(!!saved);
      const off = await AsyncStorage.getItem(BIO_OPTED_OUT_KEY).catch(() => null);
      setBioOptedOut(off === 'true');
    } catch (e) {
      setBioAvailable(false);
      setBioHasSaved(false);
    }
  }, []);
  useEffect(() => { refreshBiometricState(); }, [refreshBiometricState]);

  // Check vault setup status — SERVER is source of truth (see comment below).
  // `showLoader` gates the FULL-SCREEN loading state: only the initial mount load
  // should blank the whole screen. A silent re-check (foreground recheck, post-
  // reset) must NOT flip isLoading — doing so unmounts the entire vault view (and
  // any open modal) and remounts it, which is what caused the Change-Master-
  // Password modal to re-fire Face ID endlessly: the Face ID overlay backgrounds
  // the app → AppState 'active' → checkSetup → isLoading true → modal unmounts →
  // false → modal remounts → its mount effect runs Face ID again → loop.
  const checkSetup = useCallback(async (showLoader = false) => {
    if (showLoader) setIsLoading(true);
    try {
      // If my account has any encrypted rows, the vault IS set up (and decryptable
      // with my master password on ANY device). The local SecureStore verifier is
      // only a secondary signal (a brand-new vault created locally before its first
      // save). This is what lets the owner reach an EXISTING vault on a fresh phone
      // — a missing local verifier used to make the screen offer "create vault"
      // instead of "unlock".
      let serverHasEntries = false;
      if (isConnected) {
        try {
          const r = await fetch(`${getBaseUrl()}/passwords`); // authed via ServerContext interceptor
          if (r.ok) {
            const rows = await r.json();
            serverHasEntries = Array.isArray(rows) && rows.length > 0;
          }
        } catch (e) { /* offline / transient — fall back to the local verifier */ }
      }
      const localVerifier = await checkVaultSetup().catch(() => false);
      const setup = serverHasEntries || localVerifier;
      setIsSetup(setup);
      if (!setup) {
        setIsUnlocked(false);
        setMasterPassword(null);
        setEntries([]);
      }
    } catch (error) {
      console.error('Error checking vault setup:', error);
      setIsSetup(false);
    } finally {
      if (showLoader) setIsLoading(false);
    }
  }, [getBaseUrl, isConnected]);

  // Check on mount — the ONLY call that drives the full-screen loader (isLoading
  // starts true, so this must clear it). All other callers re-check silently.
  useEffect(() => {
    checkSetup(true);
  }, [checkSetup]);

  const createVault = useCallback(async (password, confirmPassword) => {
    if (!password || password.length < 8) {
      Alert.alert('Error', 'Password must be at least 8 characters');
      return false;
    }
    if (password !== confirmPassword) {
      Alert.alert('Error', 'Passwords do not match');
      return false;
    }

    setIsProcessing(true);
    try {
      await setupVault(password);
      console.log('Vault created successfully');
      await checkSetup(); // Recheck to update state
      setIsUnlocked(true);
      setMasterPassword(password);
      return true;
    } catch (error) {
      console.error('Error creating vault:', error);
      Alert.alert('Error', 'Failed to create vault');
      return false;
    } finally {
      setIsProcessing(false);
    }
  }, [checkSetup]);

  /**
   * Verify a master password WITHOUT finalizing the unlock: fetch the vault and
   * try to decrypt it. Zero-knowledge — the server never sees the password.
   * Falls back to the local verifier for a brand-new vault with no entries yet.
   *
   * Returns a VERDICT, `{ ok }` or `{ ok: false, reason }`, and the reason is
   * the point.
   *
   * ── "WRONG" AND "COULD NOT CHECK" ARE NOT THE SAME ANSWER ─────────────
   *
   * Mark, 2026-12-10: "biometrics was already unlocked before … the master
   * password tab gives no feedback and didn't take my password."
   *
   * This used to return a bare `false` for every unhappy path — a wrong
   * password, a 401, a 500, a dropped connection, a phone that has never set
   * up the local verifier. Two things were built on top of that boolean and
   * both were wrong to:
   *
   *   · the unlock screen said "Wrong master password" to somebody typing the
   *     right one, which is the report above;
   *   · `biometricUnlock` DELETED the saved biometric login, on the reasoning
   *     that a saved password which no longer works must be stale. A pond it
   *     could not reach for one second looked exactly the same — so a
   *     perfectly good Face ID enrolment was destroyed by a blip, and the
   *     only way back is the master password path that was also mis-reporting
   *     itself. That is how "biometrics was already unlocked before" became
   *     "set up biometric unlock first".
   *
   * `reason: 'wrong'` is only ever returned when the vault was actually READ
   * and the password did not open any of it. Everything else is
   * 'unreachable', which no caller may treat as a verdict about the password.
   *
   * ── ANY entry, not the first one ──────────────────────────────────────
   *
   * Mark, 2026-12-09: "master password wasn't working".
   *
   * This used to be `decryptEntry(rows[0], password)` — ONE row, and
   * `/api/passwords` returns them `ORDER BY created_at DESC`, so that row is
   * the NEWEST one. A single entry that will not decrypt therefore locked the
   * whole vault out of this phone: the right password came back "Wrong master
   * password", every time, with no way to tell the difference.
   *
   * And such an entry is not hypothetical — it is a shape this app CREATES.
   * `decryptEntries` keeps a placeholder row titled "(⚠️ Decryption failed)"
   * for anything it cannot read rather than dropping it, so a row encrypted
   * under an older password (a master-password change that did not finish)
   * survives in the list, and `created_at DESC` is exactly where a recent one
   * lands. The web client has never had this bug: it asks whether ANY entry
   * decrypts (`enc.some(...)` in web-app/src/hooks/useVault.ts), which is the
   * right question and is what this asks now.
   */
  const tryPassword = useCallback(async (password) => {
    if (!password) return { ok: false, reason: 'wrong' };
    if (isConnected) {
      let r = null;
      try {
        r = await fetch(`${getBaseUrl()}/passwords`); // authed via ServerContext interceptor
      } catch (e) {
        return { ok: false, reason: 'unreachable' };
      }
      if (!r.ok) return { ok: false, reason: 'unreachable' };
      let rows = null;
      try { rows = await r.json(); } catch (e) { return { ok: false, reason: 'unreachable' }; }
      if (!Array.isArray(rows)) return { ok: false, reason: 'unreachable' };
      if (rows.length > 0) {
        // One readable entry proves the key. Nothing readable means the
        // password is wrong — there is no third answer worth guessing at,
        // so the local verifier is NOT consulted here: it would say yes to
        // a password that cannot open a single row, and unlock an empty
        // vault over a full one.
        const any = rows.some((row) => {
          try { decryptEntry(row, password); return true; } catch (e) { return false; }
        });
        return any ? { ok: true } : { ok: false, reason: 'wrong' };
      }
      // An EMPTY vault on a reachable pond: nothing to decrypt, so the local
      // verifier is the only thing that can answer, and it falls through.
    }
    try {
      await unlockVault(password); // the local verifier; throws if wrong
      return { ok: true };
    } catch (e) {
      // "Vault not set up" is not a wrong password. Offline on a phone that
      // has never unlocked this vault, there is simply nothing here to check
      // against, and saying "wrong master password" to somebody typing the
      // right one is the whole complaint this verdict exists to end.
      const unset = /not set up/i.test(String(e && e.message));
      return { ok: false, reason: unset ? 'unreachable' : 'wrong' };
    }
  }, [getBaseUrl, isConnected]);

  // Finalize an unlock once the password (and any 2FA) has been confirmed: adopt
  // the password in memory, load + decrypt all entries, and refresh the local
  // verifier so the next checkSetup is instant.
  const finishUnlock = useCallback(async (password) => {
    setIsProcessing(true);
    try {
      setMasterPassword(password);
      setIsUnlocked(true);
      // The web-unlock approval sheet reads this when nothing is enrolled —
      // see utils/vaultSession for what it is and what it deliberately is
      // not. Released by `lock` below.
      holdVaultSession(password);
      await loadEntries(password);
      try { await setupVault(password); } catch (e) { /* local verifier is non-fatal */ }
      /**
       * ── ENROL FACE ID HERE, not behind a question ────────────────────
       *
       * This used to raise an "Enable biometric unlock?" alert on the way
       * past, and a tap on "Not now" meant the master password stayed the
       * only way in forever. Combined with the `rows[0]` bug above that was
       * a closed door: the password path was the only path AND it was
       * broken.
       *
       * The three conditions are all of them: the device HAS a face/finger
       * enrolled, nothing is saved yet, and the user has not turned this off
       * by hand. Reaching this line at all means the master password was
       * just proved, so there is nothing here that a person did not already
       * authenticate for — and the header carries a switch that undoes it.
       */
      if (bioAvailable && !bioHasSaved && !bioOptedOut) {
        try { await SecureStore.setItemAsync(BIO_PW_KEY, password); setBioHasSaved(true); }
        catch (e) { /* no keychain → the master password simply stays the way in */ }
      }
      return true;
    } finally {
      setIsProcessing(false);
    }
  }, [getBaseUrl, isConnected, bioAvailable, bioHasSaved, bioOptedOut]);

  // ── 2FA step-up (SMS) — only on the master-password FALLBACK path ──────────
  const requestOtp = useCallback(async () => {
    try {
      const r = await fetch(`${getBaseUrl()}/vault/otp/request`, { method: 'POST', headers: { 'Content-Type': 'application/json' } });
      const data = await r.json().catch(() => ({}));
      if (!r.ok || data.success === false) return { ok: false, error: data.message || 'Could not send the code' };
      return { ok: true, dev: !!data.dev, devCode: data.devCode };
    } catch (e) {
      return { ok: false, error: 'Could not reach the server' };
    }
  }, [getBaseUrl]);

  const verifyOtp = useCallback(async (code) => {
    try {
      const r = await fetch(`${getBaseUrl()}/vault/otp/verify`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code }) });
      const data = await r.json().catch(() => ({}));
      return { ok: r.ok && data.success !== false, error: data.message };
    } catch (e) {
      return { ok: false, error: 'Could not reach the server' };
    }
  }, [getBaseUrl]);

  // ── Biometrics ────────────────────────────────────────────────────────────
  const saveBiometric = useCallback(async (password) => {
    try {
      await SecureStore.setItemAsync(BIO_PW_KEY, password);
      setBioHasSaved(true);
      // Turning it back on clears the opt-out, or the next unlock would
      // quietly undo what was just asked for.
      await AsyncStorage.removeItem(BIO_OPTED_OUT_KEY).catch(() => {});
      setBioOptedOut(false);
      return true;
    } catch (e) { return false; }
  }, []);

  /**
   * Turn biometric unlock back on from inside an OPEN vault.
   *
   * It takes no argument on purpose: the password is already in this hook's
   * memory, and a `saveBiometric(masterPassword)` call from the screen would
   * mean exporting the plaintext to a component that has no other use for it.
   * Nothing to type again either — the vault being open IS the proof.
   */
  const enableBiometric = useCallback(async () => {
    if (!masterPassword) return false;
    return saveBiometric(masterPassword);
  }, [masterPassword, saveBiometric]);

  /**
   * Forget the saved master password.
   *
   * `byUser` is the difference between "the user switched this off" and "the
   * saved copy turned out to be stale" — only the first is a standing
   * preference, and only the first must survive the next successful unlock.
   */
  const disableBiometric = useCallback(async (byUser = false) => {
    try { await SecureStore.deleteItemAsync(BIO_PW_KEY); } catch (e) { /* ignore */ }
    setBioHasSaved(false);
    if (byUser) {
      await AsyncStorage.setItem(BIO_OPTED_OUT_KEY, 'true').catch(() => {});
      setBioOptedOut(true);
    }
  }, []);

  // Biometric unlock: prompt Face/Touch ID, retrieve the stored master password,
  // confirm it still decrypts the vault, and finalize. NO 2FA on this path — the
  // biometric IS the second factor. If the saved password is stale (changed
  // elsewhere), drop it and ask for the master password instead.
  const biometricUnlock = useCallback(async () => {
    // Spend the arming the moment this is entered, however it ends. The prompt
    // backgrounds the app, which can remount the screen under it; without this
    // the remount would fire a second prompt on top of the first.
    setAutoBioArmed(false);
    try {
      const saved = await SecureStore.getItemAsync(BIO_PW_KEY).catch(() => null);
      if (!saved) return { ok: false, error: 'No biometric login saved yet' };
      const auth = await LocalAuthentication.authenticateAsync({
        promptMessage: 'Unlock your vault',
        fallbackLabel: 'Use master password',
        cancelLabel: 'Cancel',
      });
      if (!auth.success) return { ok: false, error: 'cancelled' };
      const v = await tryPassword(saved);
      if (!v.ok) {
        /**
         * ONLY A DEFINITE "WRONG" MAY FORGET THE SAVED LOGIN.
         *
         * Dropping it is destructive and the way back is long: the master
         * password has to be typed again to re-enrol, and until it is, this
         * phone cannot approve a web unlock either. So it happens only when
         * the vault was actually read and this password opened none of it —
         * which does mean the master password was changed elsewhere.
         *
         * An unreachable pond leaves the copy exactly where it is and says
         * so. Treating those as the same thing is what cost Mark his
         * enrolment (see tryPassword).
         */
        if (v.reason === 'wrong') {
          await disableBiometric(false);
          return { ok: false, error: 'Saved login is out of date — enter your master password.' };
        }
        return { ok: false, error: 'Could not reach your vault — try again in a moment.' };
      }
      await finishUnlock(saved);
      return { ok: true };
    } catch (e) {
      return { ok: false, error: 'Biometric unlock failed' };
    }
  }, [tryPassword, finishUnlock, disableBiometric]);

  const lock = useCallback(async () => {
    console.log('=== LOCK ===');
    console.log('Current master password (first 4 chars):', masterPassword?.substring(0, 4) + '...');
    await lockVault();
    setIsUnlocked(false);
    setMasterPassword(null);
    releaseVaultSession();
    setEntries([]);
    // Manual lock: do NOT walk straight back in. Somebody who just pressed
    // Lock and is handed a Face ID prompt has not locked anything. The key is
    // right there on the screen that follows.
    setAutoBioArmed(false);
    console.log('Vault locked, master password cleared');
    console.log('============\n');
  }, [masterPassword]);

  const loadEntries = useCallback(async (password) => {
    console.log('=== LOAD ENTRIES ===');
    console.log('Password provided (first 4 chars):', password?.substring(0, 4) + '...');
    console.log('Is connected:', isConnected);
    
    if (!isConnected) {
      console.log('Not connected, skipping load');
      return;
    }

    setIsLoadingEntries(true);
    try {
      const response = await fetch(`${getBaseUrl()}/passwords`);
      if (!response.ok) throw new Error('Failed to fetch');
      
      const encryptedData = await response.json();
      console.log('Server returned', encryptedData.length, 'entries');
      
      if (encryptedData.length > 0 && password) {
        console.log('Decrypting', encryptedData.length, 'entries...');
        const decrypted = decryptEntries(encryptedData, password);
        console.log('Decrypted successfully, setting entries');
        setEntries(decrypted);
      } else {
        console.log('No entries to decrypt or no password');
        setEntries([]);
      }
    } catch (error) {
      console.error('Error loading entries:', error);
      Alert.alert('Error', 'Failed to load entries');
    } finally {
      setIsLoadingEntries(false);
    }
    console.log('===================\n');
  }, [getBaseUrl, isConnected]);

  const saveEntry = useCallback(async (entry) => {
    console.log('=== SAVE ENTRY ===');
    console.log('Master password (first 4 chars):', masterPassword?.substring(0, 4) + '...');
    
    if (!masterPassword) {
      console.log('ERROR: Vault is locked');
      Alert.alert('Error', 'Vault is locked');
      return false;
    }
    if (!isConnected) {
      console.log('ERROR: Not connected to server');
      Alert.alert('Error', 'Not connected to server');
      return false;
    }

    setIsProcessing(true);
    try {
      const response = await fetch(`${getBaseUrl()}/passwords`);
      const currentData = await response.json();
      console.log('Current server data:', currentData.length, 'entries');
      
      console.log('Encrypting entry:', entry.title);
      const encryptedEntry = encryptEntry(entry, masterPassword);
      console.log('Entry encrypted successfully');
      
      const isUpdate = currentData.some(p => p.id === entry.id);
      const newData = isUpdate
        ? currentData.map(p => p.id === entry.id ? encryptedEntry : p)
        : [...currentData, encryptedEntry];
      
      console.log('Saving', newData.length, 'entries to server...');
      const saveResponse = await fetch(`${getBaseUrl()}/passwords`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(newData),
      });
      
      if (!saveResponse.ok) throw new Error('Save failed');
      console.log('Save successful');
      
      setEntries(prev => {
        const exists = prev.some(p => p.id === entry.id);
        if (exists) {
          return prev.map(p => p.id === entry.id ? entry : p);
        }
        return [...prev, entry];
      });
      
      console.log('==================\n');
      return true;
    } catch (error) {
      console.error('Error saving entry:', error);
      Alert.alert('Error', 'Failed to save entry');
      return false;
    } finally {
      setIsProcessing(false);
    }
  }, [masterPassword, getBaseUrl, isConnected]);

  const deleteEntry = useCallback(async (id) => {
    if (!isConnected) {
      Alert.alert('Error', 'Not connected to server');
      return;
    }

    try {
      const response = await fetch(`${getBaseUrl()}/passwords`);
      const currentData = await response.json();
      
      const newData = currentData.filter(p => p.id !== id);
      
      await fetch(`${getBaseUrl()}/passwords`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(newData),
      });
      
      setEntries(prev => prev.filter(p => p.id !== id));
    } catch (error) {
      console.error('Error deleting entry:', error);
      Alert.alert('Error', 'Failed to delete entry');
    }
  }, [getBaseUrl, isConnected]);

  // Change the master password. Each entry is encrypted directly with the
  // master password (per-entry PBKDF2 salt), so this must decrypt every entry
  // with the CURRENT in-memory password and re-encrypt with the new one. Order
  // is chosen so the vault is never left half-migrated:
  //   1. snapshot the old server array (rollback)   2. strictly decrypt all
  //   (abort on ANY failure → never clobber a corrupt entry)   3. re-encrypt
  //   4. verify round-trip BEFORE committing   5. POST new array   6. update the
  //   local verification hash (retry; roll the server back if it can't finalize).
  const changeMasterPassword = useCallback(async (newPassword) => {
    if (!masterPassword) return { success: false, error: 'Vault is locked' };
    if (!isConnected) return { success: false, error: 'Not connected to server' };
    if (!newPassword || newPassword.length < 8) {
      return { success: false, error: 'New password must be at least 8 characters' };
    }
    if (newPassword === masterPassword) {
      return { success: false, error: 'New password must be different from the current one' };
    }

    setIsProcessing(true);
    try {
      // 1. Fetch the current (old-password) encrypted array — also our rollback snapshot.
      const resp = await fetch(`${getBaseUrl()}/passwords`);
      if (!resp.ok) throw new Error('Could not load the vault from the server');
      const oldServer = await resp.json();
      if (!Array.isArray(oldServer)) throw new Error('Unexpected vault data from the server');

      // 2. Strictly decrypt every entry with the OLD password. Abort on ANY
      //    failure so a corrupt/placeholder entry is never re-encrypted (data loss).
      const plain = [];
      for (const enc of oldServer) {
        plain.push(decryptEntry(enc, masterPassword)); // throws on failure
      }

      // 3. Re-encrypt everything with the NEW password (fresh per-entry salt/IV).
      const newServer = plain.map((e) => encryptEntry(e, newPassword));

      // 4. Verify the re-encrypted set round-trips BEFORE committing anything.
      for (let i = 0; i < newServer.length; i++) {
        const back = decryptEntry(newServer[i], newPassword);
        if (JSON.stringify(back.lines) !== JSON.stringify(plain[i].lines)) {
          throw new Error('Verification failed — nothing was changed');
        }
      }

      // 5. Commit the re-encrypted array to the server (replaces all entries).
      const saveResp = await fetch(`${getBaseUrl()}/passwords`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(newServer),
      });
      if (!saveResp.ok) throw new Error('Failed to save the re-encrypted vault');

      // 6. Update the local verification hash. Retry; if it can't be written,
      //    roll the server back to the old array so the OLD password still works.
      let hashOk = false;
      for (let attempt = 0; attempt < 3 && !hashOk; attempt++) {
        try {
          await setupVault(newPassword);
          hashOk = true;
        } catch (e) {
          console.warn('setupVault attempt failed:', e.message);
        }
      }
      if (!hashOk) {
        try {
          await fetch(`${getBaseUrl()}/passwords`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(oldServer),
          });
        } catch (e) {
          console.error('Rollback failed:', e.message);
        }
        throw new Error('Could not finalize — rolled back; your old password still works');
      }

      // 7. Adopt the new password in memory (decrypted entries are unchanged).
      setMasterPassword(newPassword);
      return { success: true };
    } catch (error) {
      console.error('Change master password error:', error.message);
      return { success: false, error: error.message || 'Could not change the master password' };
    } finally {
      setIsProcessing(false);
    }
  }, [masterPassword, getBaseUrl, isConnected]);

  const clearAll = useCallback(() => {
    Alert.alert(
      'Reset Vault',
      'This will delete ALL entries and the master password. This cannot be undone.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Reset',
          style: 'destructive',
          onPress: async () => {
            console.log('Starting vault reset...');
            try {
              // Clear server data first
              console.log('Clearing server data...');
              const response = await fetch(`${getBaseUrl()}/passwords`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify([]),
              });
              
              if (!response.ok) {
                throw new Error('Failed to clear server data');
              }
              
              // Clear secure store
              console.log('Clearing secure store...');
              await resetVault();
              
              // Clear all state
              console.log('Clearing React state...');
              setIsSetup(false);
              setIsUnlocked(false);
              setMasterPassword(null);
              setEntries([]);
              
              // Force recheck
              console.log('Rechecking setup status...');
              await checkSetup();
              
              console.log('Vault reset complete');
              Alert.alert('Success', 'Vault has been reset. Please set up a new vault.');
            } catch (error) {
              console.error('Reset error:', error);
              Alert.alert('Error', 'Failed to reset vault: ' + error.message);
            }
          }
        }
      ]
    );
  }, [getBaseUrl, checkSetup]);

  return {
    isSetup,
    isUnlocked,
    isLoading,
    isProcessing,
    isLoadingEntries,
    entries,
    createVault,
    tryPassword,      // verify master password (try-decrypt), no finalize
    finishUnlock,     // finalize after password (+ any 2FA) confirmed
    requestOtp,       // send the SMS step-up code (fallback path)
    verifyOtp,        // verify the SMS step-up code
    biometricUnlock,  // Face/Touch ID → retrieve + finalize (no 2FA)
    saveBiometric,    // store a given master pw behind the biometric
    enableBiometric,  // …and the no-argument form, from inside an open vault
    disableBiometric,
    bioAvailable,
    bioHasSaved,
    bioKind,          // 'face' | 'fingerprint' | 'biometrics' — what to call it
    autoBioArmed,
    lock,
    saveEntry,
    deleteEntry,
    clearAll,
    changeMasterPassword,
    checkSetup, // Expose this so component can force recheck
  };
};
