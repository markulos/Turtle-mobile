/**
 * loginApproval — letting a browser in, from this phone.
 *
 * Mark, 2026-12-04: "for web or desktop login to save on text have a
 * mechanism for push through phone app if associated login account is
 * currently signed into phone app but also offer text message fallback to
 * web/desktop user".
 *
 * So when somebody types their number into the web or desktop sign-in, the
 * pond looks for a phone that is signed in as that number and can show this
 * card — and rings it instead of paying for a text. The card is the whole of
 * the second factor: what it approves is a seven-day session for a browser.
 *
 * ── It is NOT a tap ────────────────────────────────────────────────────────
 * The browser that asked shows two digits, and this card will not approve
 * until it is given them. Same rule, same machinery and the same reason as
 * the vault's (see utils/vaultMatch): a prompt that one tap can approve gets
 * approved, sooner or later, by a tap that was not reading — and anybody who
 * knows your number can make this card appear. The pond tells the phone only
 * that there IS a number; a person has to read it off the browser.
 *
 * Everything about counting tries, cleaning what was typed and deciding
 * whether Approve may be pressed is vaultMatch's, unchanged. What lives here
 * is only what this card SAYS, because "a browser is asking to open your
 * password vault" is the wrong sentence for a sign-in.
 *
 * Pure, so the words and the rules are tested without a Modal or a keyboard.
 */

/**
 * What this build of the app tells the pond it can do, when it registers its
 * push token. The pond will not ring a phone for a sign-in unless one of the
 * account's devices claims this — otherwise the push lands on an app that
 * cannot show the card and the browser waits for an answer that never comes.
 *
 * Must match services/loginPush.js LOGIN_CAP on the server.
 */
export const LOGIN_CAP = 'login-approve';

/** Is this notification a sign-in asking to be approved? */
export function isLoginPush(notification) {
  const data = notification?.request?.content?.data
    || notification?.notification?.request?.content?.data
    || {};
  return data.type === 'login-approval';
}

/**
 * The card's words, from what the pond said about the request.
 *
 *   sub      under the title — what is being asked, and by what
 *   from     the "FROM" row: the browser, and where the POND says it is
 *   caution  the line that matters more than the rest, or ''
 *
 * The caution is for a request made from the pond's OWN machine. A browser
 * someone is sitting at reaches the pond over the tunnel, the tailnet or the
 * LAN; something asking from the machine the pond runs on is a script, and
 * that is worth saying in as many words. (A script also cannot see the number
 * the browser shows, so it cannot be approved by accident — but the sentence
 * is what makes a person stop rather than hunt for the digits.)
 */
export function loginCardWords(meta) {
  const m = meta || {};
  const browser = m.browser || 'A browser';
  const os = m.os ? ` · ${m.os}` : '';
  return {
    sub: m.origin === 'pond'
      ? 'Something on the pond’s own machine is asking to sign in as you.'
      : `${browser}${os} is asking to sign in as you. Type the number it is showing.`,
    from: m.ip ? String(m.ip) : `${browser}${os}`,
    caution: m.origin === 'pond'
      ? 'This did not come from a browser of yours — it came from the pond itself. Deny unless you started it.'
      : '',
  };
}

/** What the sign-in is worth, said plainly under the buttons. */
export const LOGIN_APPROVAL_WARNING =
  'Approving signs that browser in as you for 7 days. Only approve if you are looking at it right now.';
