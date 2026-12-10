/**
 * ── OPENING THE VAULT ON THE PHONE ───────────────────────────────────────
 *
 * Mark, 2026-12-09: "make vault open with Face ID rather than master password
 * also because master password wasn't working."
 *
 * Both halves, and the second is why the first was unreachable. The password
 * check read ONE entry — `rows[0]`, which `/api/passwords` returns newest
 * first — so a single undecryptable row locked the right password out. And
 * Face ID could only ever be enrolled from the far side of a successful
 * password unlock, so a broken password path meant there was no way to reach
 * the thing that would have gone round it.
 *
 * These are the rules that keep the door open, at the level the complaint was
 * made at. The crypto itself is NOT exercised here (it is mocked to a plain
 * key check): what is being pinned is which rows get asked, and what happens
 * to the biometric afterwards.
 */
import { act, renderHook, waitFor } from '@testing-library/react-native';

// babel-plugin-jest-hoist lifts jest.mock() above this file's own consts, so a
// factory may only close over a name starting with "mock" — the same
// convention as useFolderData.test.js next door.
const mockSecure = new Map();
jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn((k) => Promise.resolve(mockSecure.get(k) ?? null)),
  setItemAsync: jest.fn((k, v) => { mockSecure.set(k, v); return Promise.resolve(); }),
  deleteItemAsync: jest.fn((k) => { mockSecure.delete(k); return Promise.resolve(); }),
}));
const mockStore = new Map();
jest.mock('@react-native-async-storage/async-storage', () => ({
  getItem: jest.fn((k) => Promise.resolve(mockStore.get(k) ?? null)),
  setItem: jest.fn((k, v) => { mockStore.set(k, v); return Promise.resolve(); }),
  removeItem: jest.fn((k) => { mockStore.delete(k); return Promise.resolve(); }),
}));
const mockBio = {
  hasHardware: true,
  enrolled: true,
  types: [2], // FACIAL_RECOGNITION
  authOk: true,
};
jest.mock('expo-local-authentication', () => ({
  AuthenticationType: { FINGERPRINT: 1, FACIAL_RECOGNITION: 2 },
  hasHardwareAsync: () => Promise.resolve(mockBio.hasHardware),
  isEnrolledAsync: () => Promise.resolve(mockBio.enrolled),
  supportedAuthenticationTypesAsync: () => Promise.resolve(mockBio.types),
  authenticateAsync: () => Promise.resolve({ success: mockBio.authOk }),
}));
/**
 * The crypto, stood in for by "the row's salt names the password that wrote
 * it". Real AES is covered by the util's own behaviour; what these tests need
 * is a decrypt that FAILS for a specific row, which is the whole bug.
 */
jest.mock('../utils/crypto', () => ({
  checkVaultSetup: jest.fn(() => Promise.resolve(false)),
  setupVault: jest.fn(() => Promise.resolve({ success: true })),
  unlockVault: jest.fn(() => Promise.reject(new Error('Vault not set up'))),
  lockVault: jest.fn(() => Promise.resolve({ success: true })),
  resetVault: jest.fn(() => Promise.resolve()),
  encryptEntry: jest.fn((e, pw) => ({ ...e, salt: pw })),
  decryptEntry: jest.fn((row, pw) => {
    if (row.salt !== pw) throw new Error('Failed to decrypt - wrong master password?');
    return { id: row.id, title: row.title, lines: [] };
  }),
  decryptEntries: jest.fn((rows, pw) => rows.map((r) => ({ id: r.id, title: r.title, lines: r.salt === pw ? ['ok'] : [] }))),
}));

import * as SecureStore from 'expo-secure-store';
import { useVault } from '../hooks/useVault';

const BIO_PW_KEY = 'turtleVaultMasterPwBio';
const BIO_OPTED_OUT_KEY = 'turtleVaultBioOptOut';
const PW = 'correct horse battery';

/** A vault whose NEWEST row cannot be read — the shape that broke it. */
const rows = (...salts) => salts.map((salt, i) => ({ id: `e${i}`, title: `Entry ${i}`, salt }));

let served = [];
beforeEach(() => {
  jest.clearAllMocks();
  /**
   * …AND DRAIN THE ONCE-QUEUE, which `clearAllMocks` does not.
   *
   * `mockResolvedValueOnce` adds to a FIFO queue that only `mockReset`
   * empties. One test here queues a value it deliberately never consumes (it
   * asserts `unlockVault` is NOT called), so without this the NEXT test to
   * reach the local verifier gets that stale value instead of the default —
   * and reads as "the password was accepted" when nothing checked it.
   */
  const crypto = require('../utils/crypto');
  crypto.unlockVault.mockReset();
  crypto.unlockVault.mockRejectedValue(new Error('Vault not set up'));
  mockSecure.clear();
  mockStore.clear();
  Object.assign(mockBio, { hasHardware: true, enrolled: true, types: [2], authOk: true });
  served = rows(PW);
  global.fetch = jest.fn(() => Promise.resolve({ ok: true, json: () => Promise.resolve(served) }));
});

/**
 * STABLE, and it has to be: `useVault` keys its callbacks on `getBaseUrl`, so a
 * fresh arrow per render re-runs the mount effect every render — which is an
 * infinite loop, and in this file it was an out-of-memory crash rather than a
 * failed assertion. The real provider hands down one function per render of
 * itself, not per render of this hook.
 */
const getBaseUrl = () => 'http://pond/api';

const open = async () => {
  const { result } = await renderHook(() => useVault(getBaseUrl, true));
  await waitFor(() => expect(result.current.isLoading).toBe(false));
  return result;
};

describe('verifying the master password', () => {
  it('one readable entry is enough, wherever it sits in the list', async () => {
    const result = await open();
    await act(async () => { expect(await result.current.tryPassword(PW)).toEqual({ ok: true }); });
  });

  /**
   * THE BUG. `/api/passwords` is ordered `created_at DESC`, so row 0 is the
   * NEWEST — and `decryptEntries` keeps a placeholder for anything it cannot
   * read, so a row left behind by an unfinished master-password change sits
   * exactly there. Reading only that row answered "Wrong master password" to
   * the right one, every time, with no way to tell the difference.
   */
  it('an unreadable row at the TOP of the list no longer locks the vault', async () => {
    served = rows('a-stale-password', PW, PW);
    const result = await open();
    await act(async () => { expect(await result.current.tryPassword(PW)).toEqual({ ok: true }); });
  });

  it('a genuinely wrong password is still wrong', async () => {
    served = rows(PW, PW);
    const result = await open();
    await act(async () => { expect(await result.current.tryPassword('nope')).toEqual({ ok: false, reason: 'wrong' }); });
  });

  /**
   * With rows on the server, THEY are the answer. The local verifier must not
   * get a second vote: it would say yes to a password that cannot open a
   * single row, and unlock an empty vault over a full one.
   */
  it('does not fall back to the local verifier when the server has rows', async () => {
    const crypto = require('../utils/crypto');
    crypto.unlockVault.mockResolvedValueOnce({ success: true });
    served = rows('something-else');
    const result = await open();
    await act(async () => { expect(await result.current.tryPassword(PW)).toEqual({ ok: false, reason: 'wrong' }); });
    expect(crypto.unlockVault).not.toHaveBeenCalled();
  });

  /** A brand-new vault has no rows to try, so the local verifier IS the check. */
  it('an empty vault falls back to the local verifier', async () => {
    const crypto = require('../utils/crypto');
    crypto.unlockVault.mockResolvedValueOnce({ success: true });
    served = [];
    const result = await open();
    await act(async () => { expect(await result.current.tryPassword(PW)).toEqual({ ok: true }); });
    expect(crypto.unlockVault).toHaveBeenCalledWith(PW);
  });

  /**
   * ── "COULD NOT CHECK" IS NOT "WRONG" ──────────────────────────────────
   *
   * Mark, 2026-12-10. Every one of these used to come back as a bare `false`,
   * which the unlock screen printed as "Wrong master password" and
   * biometricUnlock acted on by DELETING the enrolment.
   */
  it('a pond that cannot be reached is not a wrong password', async () => {
    global.fetch = jest.fn(() => Promise.reject(new Error('Network request failed')));
    const result = await open();
    await act(async () => {
      expect(await result.current.tryPassword(PW)).toEqual({ ok: false, reason: 'unreachable' });
    });
  });

  it('…nor is a pond that answers with something other than the vault', async () => {
    for (const bad of [
      { ok: false, status: 401, json: () => Promise.resolve({}) },
      { ok: false, status: 500, json: () => Promise.resolve({}) },
      { ok: true, json: () => Promise.reject(new Error('not json')) },
      { ok: true, json: () => Promise.resolve({ message: 'nope' }) },  // not an array
    ]) {
      global.fetch = jest.fn(() => Promise.resolve(bad));
      const result = await open();
      // eslint-disable-next-line no-await-in-loop
      await act(async () => {
        expect(await result.current.tryPassword(PW)).toEqual({ ok: false, reason: 'unreachable' });
      });
    }
  });

  it('…nor is a phone that has never set this vault up, offline', async () => {
    // unlockVault rejects with "Vault not set up" — the default reinstated in
    // beforeEach, which is also what keeps this test independent.
    const { result } = await renderHook(() => useVault(getBaseUrl, false));
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    await act(async () => {
      expect(await result.current.tryPassword(PW)).toEqual({ ok: false, reason: 'unreachable' });
    });
  });

  it('but a local verifier that says no IS wrong', async () => {
    const crypto = require('../utils/crypto');
    crypto.unlockVault.mockRejectedValueOnce(new Error('Invalid password'));
    const { result } = await renderHook(() => useVault(getBaseUrl, false));
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    await act(async () => {
      expect(await result.current.tryPassword('nope')).toEqual({ ok: false, reason: 'wrong' });
    });
  });
});

describe('Face ID', () => {
  it('is named after the hardware the phone actually has', async () => {
    const result = await open();
    await waitFor(() => expect(result.current.bioKind).toBe('face'));

    mockBio.types = [1]; // FINGERPRINT
    const print = await open();
    await waitFor(() => expect(print.current.bioKind).toBe('fingerprint'));
  });

  /**
   * It used to be an alert on the way past — one question, and "Not now" meant
   * the master password was the only way in for good. A successful unlock
   * enrols it now, which is the half of Mark's ask that is not the bug fix.
   */
  it('is enrolled by a successful master-password unlock, without being asked for', async () => {
    const result = await open();
    await waitFor(() => expect(result.current.bioAvailable).toBe(true));
    await act(async () => { await result.current.finishUnlock(PW); });
    await waitFor(() => expect(result.current.bioHasSaved).toBe(true));
    expect(mockSecure.get(BIO_PW_KEY)).toBe(PW);
  });

  it('is not enrolled on a phone with no face or finger on it', async () => {
    mockBio.enrolled = false;
    const result = await open();
    await act(async () => { await result.current.finishUnlock(PW); });
    expect(mockSecure.get(BIO_PW_KEY)).toBeUndefined();
  });

  /** Turning it off has to STICK — including past the next unlock, which is
   *  the one that would otherwise quietly put it back. */
  it('stays off once it has been turned off by hand', async () => {
    const result = await open();
    await act(async () => { await result.current.finishUnlock(PW); });
    await waitFor(() => expect(result.current.bioHasSaved).toBe(true));

    await act(async () => { await result.current.disableBiometric(true); });
    expect(mockSecure.get(BIO_PW_KEY)).toBeUndefined();
    expect(mockStore.get(BIO_OPTED_OUT_KEY)).toBe('true');

    await act(async () => { await result.current.finishUnlock(PW); });
    expect(mockSecure.get(BIO_PW_KEY)).toBeUndefined();

    // …and a later cold start reads the opt-out back.
    const fresh = await open();
    await waitFor(() => expect(fresh.current.bioOptedOut ?? true).toBeTruthy());
    await act(async () => { await fresh.current.finishUnlock(PW); });
    expect(mockSecure.get(BIO_PW_KEY)).toBeUndefined();
  });

  /** A STALE saved login is not a preference — the next good unlock re-enrols. */
  it('a saved login that no longer works is dropped, but not recorded as a refusal', async () => {
    mockSecure.set(BIO_PW_KEY, 'an-old-password');
    const result = await open();
    await waitFor(() => expect(result.current.bioHasSaved).toBe(true));

    let r;
    await act(async () => { r = await result.current.biometricUnlock(); });
    expect(r.ok).toBe(false);
    expect(mockSecure.get(BIO_PW_KEY)).toBeUndefined();
    expect(mockStore.get(BIO_OPTED_OUT_KEY)).toBeUndefined();

    await act(async () => { await result.current.finishUnlock(PW); });
    expect(mockSecure.get(BIO_PW_KEY)).toBe(PW);
  });

  it('unlocks the vault from the saved password when the face checks out', async () => {
    mockSecure.set(BIO_PW_KEY, PW);
    const result = await open();
    await waitFor(() => expect(result.current.bioHasSaved).toBe(true));
    let r;
    await act(async () => { r = await result.current.biometricUnlock(); });
    expect(r.ok).toBe(true);
    expect(result.current.isUnlocked).toBe(true);
  });

  /**
   * ── THE ENROLMENT IS NOT DESTROYED BY A BLIP ──────────────────────────
   *
   * THE regression this file exists to stop coming back. Mark, 2026-12-10:
   * "biometrics was already unlocked before" — and it was, until a check
   * that could not reach the pond was read as "this saved password is stale"
   * and the keychain copy was deleted. Losing it is expensive: the master
   * password has to be typed again to get it back, and until then this phone
   * cannot approve a web unlock either.
   */
  it('KEEPS the saved login when the vault could not be reached', async () => {
    mockSecure.set(BIO_PW_KEY, PW);
    const result = await open();
    await waitFor(() => expect(result.current.bioHasSaved).toBe(true));

    global.fetch = jest.fn(() => Promise.reject(new Error('Network request failed')));
    let r;
    await act(async () => { r = await result.current.biometricUnlock(); });

    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/could not reach/i);
    // Still there, and still believed in.
    expect(mockSecure.get(BIO_PW_KEY)).toBe(PW);
    expect(SecureStore.deleteItemAsync).not.toHaveBeenCalled();
    await waitFor(() => expect(result.current.bioHasSaved).toBe(true));
  });

  it('…and the same for a 401 or a 500', async () => {
    mockSecure.set(BIO_PW_KEY, PW);
    const result = await open();
    await waitFor(() => expect(result.current.bioHasSaved).toBe(true));

    global.fetch = jest.fn(() => Promise.resolve({ ok: false, status: 500, json: () => Promise.resolve({}) }));
    await act(async () => { await result.current.biometricUnlock(); });
    expect(mockSecure.get(BIO_PW_KEY)).toBe(PW);
  });

  it('a cancelled prompt leaves the vault shut and says nothing alarming', async () => {
    mockSecure.set(BIO_PW_KEY, PW);
    mockBio.authOk = false;
    const result = await open();
    await waitFor(() => expect(result.current.bioHasSaved).toBe(true));
    let r;
    await act(async () => { r = await result.current.biometricUnlock(); });
    expect(r).toEqual({ ok: false, error: 'cancelled' });
    expect(result.current.isUnlocked).toBe(false);
    expect(SecureStore.deleteItemAsync).not.toHaveBeenCalled();
  });
});

describe('when the prompt fires by itself', () => {
  /** "Open with Face ID" means the screen asks on arrival, not after a tap. */
  it('is armed as soon as the vault is opened', async () => {
    const result = await open();
    expect(result.current.autoBioArmed).toBe(true);
  });

  /**
   * …and SPENT on use. The prompt backgrounds the app, which brings the
   * foreground re-check through and can remount the screen under the overlay;
   * a latch that lived in the screen would raise a second prompt each time.
   */
  it('is spent the moment the prompt is raised, so a remount cannot re-raise it', async () => {
    mockSecure.set(BIO_PW_KEY, PW);
    const result = await open();
    await waitFor(() => expect(result.current.bioHasSaved).toBe(true));
    await act(async () => { await result.current.biometricUnlock(); });
    expect(result.current.autoBioArmed).toBe(false);
  });

  /** Pressing Lock and being handed a Face ID prompt has not locked anything. */
  it('a manual lock disarms it', async () => {
    const result = await open();
    await act(async () => { await result.current.finishUnlock(PW); });
    await act(async () => { await result.current.lock(); });
    expect(result.current.autoBioArmed).toBe(false);
    expect(result.current.isUnlocked).toBe(false);
  });
});
