import { LOGIN_CAP, isLoginPush, loginCardWords, LOGIN_APPROVAL_WARNING } from '../loginApproval';

/**
 * ── LETTING A BROWSER IN, FROM THIS PHONE ───────────────────────────────
 *
 * Mark, 2026-12-04: "for web or desktop login to save on text have a
 * mechanism for push through phone app if associated login account is
 * currently signed into phone app but also offer text message fallback to
 * web/desktop user".
 *
 * The decisions, away from the Modal: which notification this card is for,
 * what it says about who is asking, and the one string that has to agree
 * with the server word for word.
 */

describe('the capability this build claims', () => {
  /**
   * The pond rings a phone for a sign-in ONLY if one of the account's devices
   * has registered this exact word (server: services/loginPush.js LOGIN_CAP).
   * A typo here is not a crash — it is a feature that silently never happens,
   * with every sign-in quietly falling back to a paid text and nothing
   * anywhere saying why.
   */
  test('is the word the server looks for', () => {
    expect(LOGIN_CAP).toBe('login-approve');
  });
});

describe('which pushes this card answers', () => {
  const received = (data) => ({ request: { content: { data } } });
  const tapped = (data) => ({ notification: { request: { content: { data } } } });

  test('a sign-in request, arriving or tapped', () => {
    expect(isLoginPush(received({ type: 'login-approval', challengeId: 'x' }))).toBe(true);
    expect(isLoginPush(tapped({ type: 'login-approval', challengeId: 'x' }))).toBe(true);
  });

  test.each([
    ['a vault unlock', { type: 'vault-unlock' }],
    ['an SSH knock', { type: 'ssh-knock' }],
    ['a message', { type: 'message' }],
    ['no type at all', {}],
  ])('%s is somebody else’s', (_label, data) => {
    expect(isLoginPush(received(data))).toBe(false);
    expect(isLoginPush(tapped(data))).toBe(false);
  });

  test('a malformed notification does not throw inside a push handler', () => {
    for (const n of [null, undefined, {}, { request: {} }, { notification: { request: { content: {} } } }]) {
      expect(isLoginPush(n)).toBe(false);
    }
  });
});

describe('what the card says', () => {
  test('it names the browser and asks for the number it is showing', () => {
    const w = loginCardWords({ browser: 'Chrome', os: 'Windows', ip: '203.0.113.9', origin: 'internet' });
    expect(w.sub).toMatch(/Chrome · Windows/);
    expect(w.sub).toMatch(/sign in as you/);
    expect(w.sub).toMatch(/number it is showing/);
    expect(w.from).toBe('203.0.113.9');
    expect(w.caution).toBe('');
  });

  /**
   * The one case worth shouting about. A browser someone is sitting at
   * reaches the pond over the tunnel, the tailnet or the LAN; something
   * asking from the machine the pond runs on is a script.
   */
  test('a request from the pond’s own machine is called what it is', () => {
    const w = loginCardWords({ browser: 'Chrome', origin: 'pond', ip: "127.0.0.1 · the pond's OWN machine" });
    expect(w.sub).toMatch(/pond’s own machine/);
    expect(w.caution).toMatch(/Deny unless you started it/);
  });

  test('a request with nothing in it still reads as a sentence', () => {
    const w = loginCardWords(undefined);
    expect(w.sub).toMatch(/A browser/);
    expect(w.from).toMatch(/A browser/);
    expect(w.caution).toBe('');
  });

  /** What is being approved, said plainly: not "allow", but a 7-day session. */
  test('the warning says what approving actually costs', () => {
    expect(LOGIN_APPROVAL_WARNING).toMatch(/7 days/);
    expect(LOGIN_APPROVAL_WARNING).toMatch(/looking at it right now/);
  });
});
