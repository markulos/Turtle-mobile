/**
 * vaultMatch — the number on the browser, as the phone's approval card sees it.
 *
 * ── Why ────────────────────────────────────────────────────────────────────
 * The web vault unlocks by asking this phone: a push arrives, Approve is
 * tapped, Face ID passes, and the master password goes back sealed to the
 * browser that asked. A prompt that a tap can approve is, sooner or later,
 * approved by a tap that was not thinking — and on 2026-12-02 this phone was
 * asked four times in three minutes by nobody.
 *
 * So the browser that asks now SHOWS two digits, and this card will not
 * approve until it is given them. The pond tells the phone only that there is
 * a number (`meta.needsCode`); the number itself has to be read off the
 * browser by a person. Whoever is not looking at that screen cannot approve.
 *
 * Pure, so the rules are tested without a Modal, a keyboard or Face ID.
 */

/** What was typed, as digits, two at most. */
export function cleanMatchCode(text) {
  return String(text == null ? '' : text).replace(/\D/g, '').slice(0, 2);
}

/** May Approve be pressed? With a number to match: only once both digits are in. */
export function canApprove({ needsCode, code, busy } = {}) {
  if (busy) return false;
  return !needsCode || cleanMatchCode(code).length === 2;
}

/** What rides along with the approval. Nothing, for a request that carries no number. */
export function approveExtra({ needsCode, code } = {}) {
  return needsCode ? { code: cleanMatchCode(code) } : {};
}

/**
 * What to do when the pond refuses an approval.
 *   keepOpen  the card stays, the field clears, and `note` says why — a wrong
 *             number with a try left is a typo, not the end of the request.
 *   otherwise the card closes and `note` is shown as an alert.
 */
export function afterRefusal(answer) {
  const d = answer || {};
  if (d.error === 'WRONG_CODE' && Number(d.attemptsLeft) > 0) {
    return { keepOpen: true, note: d.message || 'That is not the number on the browser. Try again.' };
  }
  return { keepOpen: false, note: d.message || 'The request may have expired — try again from the browser.' };
}

/**
 * The card's two sentences, from what the pond said about the request.
 *   sub      under the title
 *   caution  a warning line, or '' — shown when the pond says this browser
 *            could have shown a number and did not.
 */
export function cardWords(meta) {
  const m = meta || {};
  if (m.needsCode) {
    return {
      sub: 'A browser is asking to open your password vault. Type the number it is showing.',
      caution: '',
    };
  }
  return {
    sub: 'A browser is asking to open your password vault.',
    caution: m.noCode ? 'This browser did not show a number. Deny unless you asked from it just now.' : '',
  };
}
