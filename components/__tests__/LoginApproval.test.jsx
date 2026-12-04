import React from 'react';
import { act, render, fireEvent, waitFor } from '@testing-library/react-native';

/**
 * ── THE CARD THAT SIGNS A BROWSER IN ────────────────────────────────────
 *
 * Mark, 2026-12-04: "for web or desktop login to save on text have a
 * mechanism for push through phone app if associated login account is
 * currently signed into phone app but also offer text message fallback to
 * web/desktop user".
 *
 * This card is the second factor for the whole web and desktop front door —
 * approving it hands a browser a seven-day session. So what is held here is
 * not the layout, it is the refusals:
 *
 *   · Approve cannot be pressed until the number off the browser is in. The
 *     attack this exists for (push fatigue) is a thumb saying yes without
 *     reading, and an enabled button is the entire vulnerability;
 *   · a wrong number with a try left keeps the card and clears the field —
 *     the pond counts the tries, not this component;
 *   · Deny tells the pond at once, so the browser says "your phone said no"
 *     instead of sitting through a two-minute timeout;
 *   · a face is checked where there is one to check, and its absence does
 *     not lock the owner out of their own pond.
 *
 * Fake timers for the file: the two-digit input blinks on a native-driver
 * LOOP, and a loop that fires after the renderer is torn down takes the
 * jest worker with it — not a warning, the process dies.
 */
jest.useFakeTimers();

jest.mock('expo-notifications', () => ({
  addNotificationReceivedListener: jest.fn(() => ({ remove: jest.fn() })),
  addNotificationResponseReceivedListener: jest.fn(() => ({ remove: jest.fn() })),
}));

// `mock`-prefixed, because jest hoists these factories above the consts and
// refuses any other name it finds inside one.
const mockIsEnrolled = jest.fn(async () => false);
const mockAuthenticate = jest.fn(async () => ({ success: true }));
jest.mock('expo-local-authentication', () => ({
  isEnrolledAsync: (...a) => mockIsEnrolled(...a),
  authenticateAsync: (...a) => mockAuthenticate(...a),
}));

jest.mock('../../context/ServerContext', () => ({
  useServer: () => ({ getBaseUrl: () => 'http://pond.test/api', isConnected: true }),
}));
jest.mock('../../context/AuthContext', () => ({
  useAuth: () => ({ isAuthenticated: true }),
}));
jest.mock('../../context/ThemeContext', () => ({
  useTheme: () => ({ theme: { mode: 'dark', colors: new Proxy({}, { get: () => '#888888' }) } }),
}));
jest.mock('../../utils/haptics', () => ({
  notifyHaptic: jest.fn(), impactHaptic: jest.fn(), tapHaptic: jest.fn(),
}));

import LoginApproval from '../LoginApproval';

const CHALLENGE = {
  id: 'chal-1',
  meta: { browser: 'Chrome', os: 'Windows', ip: '203.0.113.9', origin: 'internet', needsCode: true },
  expiresAt: Date.now() + 120_000,
};

/**
 * A pond that answers by URL, and remembers what it was asked.
 *
 * STATEFUL about the challenge, because the real one is: a request that has
 * been approved or finally refused stops being pending, so /pending answers
 * null from then on. A fixture that kept handing the same challenge back
 * would make the card reappear the instant anything re-polled — which is not
 * a bug in the card, it is a pond that never forgets.
 */
let posted;
const pond = ({ pending = CHALLENGE, approve = { success: true }, approveStatus = 200 } = {}) => {
  posted = [];
  let waiting = pending;
  global.fetch = jest.fn(async (url, init) => {
    const u = String(url);
    if (init?.body) posted.push({ url: u, body: JSON.parse(init.body) });
    if (u.includes('/auth/push/pending')) {
      return { ok: true, status: 200, json: async () => ({ success: true, challenge: waiting }) };
    }
    if (u.includes('/auth/push/approve')) {
      // A wrong number with a try left leaves it waiting; anything else settles it.
      const keepsWaiting = approveStatus >= 400 && approve?.error === 'WRONG_CODE' && Number(approve.attemptsLeft) > 0;
      if (!keepsWaiting) waiting = null;
      return { ok: approveStatus < 400, status: approveStatus, json: async () => approve };
    }
    if (u.includes('/auth/push/deny')) {
      waiting = null;
      return { ok: true, status: 200, json: async () => ({ success: true }) };
    }
    return { ok: false, status: 404, json: async () => ({}) };
  });
};

/** Mount, and wait for the pending request to have been read. */
const mount = async () => {
  const view = await render(<LoginApproval />);
  await waitFor(() => view.getByText('Sign in to Turtle?'));
  return view;
};

/**
 * Type into the two-digit input — the real one from VaultMatchCode, which is
 * invisible but present (see that component for why it must stay a real
 * TextInput). Its own awaited act, per RN's rules: a changeText sharing an
 * act with anything else leaves later renders null.
 */
const typeNumber = async (view, digits) => {
  await act(async () => { fireEvent.changeText(view.getByTestId('vault-match-input'), digits); });
};

beforeEach(() => {
  mockIsEnrolled.mockResolvedValue(false);
  mockAuthenticate.mockResolvedValue({ success: true });
});
afterEach(() => { delete global.fetch; jest.clearAllMocks(); });

describe('the sign-in approval card', () => {
  test('shows nothing at all when the pond has no sign-in waiting', async () => {
    pond({ pending: null });
    const view = await render(<LoginApproval />);
    await act(async () => {});
    expect(view.queryByText('Sign in to Turtle?')).toBeNull();
  });

  test('names the browser that is asking, and where the POND says it is from', async () => {
    pond();
    const view = await mount();
    expect(view.getByText(/Chrome · Windows/)).toBeTruthy();
    expect(view.getByText('203.0.113.9')).toBeTruthy();
    // And what saying yes actually costs.
    expect(view.getByText(/7 days/)).toBeTruthy();
  });

  test('Approve is dead until the number off the browser is typed', async () => {
    pond();
    const view = await mount();
    const approve = view.getByTestId('login-approval-approve');
    expect(approve.props.accessibilityState.disabled).toBe(true);

    // One digit is not enough — the number is two.
    await typeNumber(view, '4');
    expect(view.getByTestId('login-approval-approve').props.accessibilityState.disabled).toBe(true);

    await typeNumber(view, '47');
    expect(view.getByTestId('login-approval-approve').props.accessibilityState.disabled).toBe(false);
  });

  test('approving sends the challenge and the number, and nothing else', async () => {
    pond();
    const view = await mount();
    await typeNumber(view, '47');
    await act(async () => { fireEvent.press(view.getByTestId('login-approval-approve')); });

    const call = posted.find((p) => p.url.includes('/auth/push/approve'));
    expect(call).toBeTruthy();
    expect(call.body).toEqual({ id: 'chal-1', code: '47' });
    // Answered: the card is gone.
    await waitFor(() => expect(view.queryByText('Sign in to Turtle?')).toBeNull());
  });

  test('a wrong number with a try left keeps the card and clears the field', async () => {
    pond({
      approveStatus: 401,
      approve: { success: false, error: 'WRONG_CODE', attemptsLeft: 2, message: 'That is not the number the browser is showing. 2 tries left.' },
    });
    const view = await mount();
    await typeNumber(view, '11');
    await act(async () => { fireEvent.press(view.getByTestId('login-approval-approve')); });

    // Still up — a typo must not send someone back to the browser.
    expect(view.getByText('Sign in to Turtle?')).toBeTruthy();
    expect(view.getByText(/2 tries left/)).toBeTruthy();
    // …and the field is empty again, so Approve is dead until they retype.
    expect(view.getByTestId('login-approval-approve').props.accessibilityState.disabled).toBe(true);
  });

  test('the last wrong number closes the card rather than pretending there is another go', async () => {
    pond({
      approveStatus: 401,
      approve: { success: false, error: 'WRONG_CODE', attemptsLeft: 0, final: true, message: 'This sign-in request is cancelled — start again there.' },
    });
    const view = await mount();
    await typeNumber(view, '11');
    await act(async () => { fireEvent.press(view.getByTestId('login-approval-approve')); });
    await waitFor(() => expect(view.queryByText('Sign in to Turtle?')).toBeNull());
  });

  test('Deny tells the pond at once, so the browser hears "no" rather than timing out', async () => {
    pond();
    const view = await mount();
    await act(async () => { fireEvent.press(view.getByTestId('login-approval-deny')); });

    const call = posted.find((p) => p.url.includes('/auth/push/deny'));
    expect(call).toBeTruthy();
    expect(call.body).toEqual({ id: 'chal-1' });
    expect(view.queryByText('Sign in to Turtle?')).toBeNull();
  });

  test('a face is checked where there is one, and a cancelled check approves nothing', async () => {
    mockIsEnrolled.mockResolvedValue(true);
    mockAuthenticate.mockResolvedValue({ success: false });
    pond();
    const view = await mount();
    await typeNumber(view, '47');
    await act(async () => { fireEvent.press(view.getByTestId('login-approval-approve')); });

    expect(mockAuthenticate).toHaveBeenCalled();
    expect(posted.find((p) => p.url.includes('/auth/push/approve'))).toBeUndefined();
    // The card stays: a cancelled Face ID is "not yet", not "no".
    expect(view.getByText('Sign in to Turtle?')).toBeTruthy();
  });

  test('a phone with nothing enrolled can still let its owner in', async () => {
    // Refusing here would lock someone out of their own pond for having no
    // Face ID — a worse failure than the one the prompt prevents, and the
    // number off the browser is a factor that is always there.
    mockIsEnrolled.mockResolvedValue(false);
    pond();
    const view = await mount();
    await typeNumber(view, '47');
    await act(async () => { fireEvent.press(view.getByTestId('login-approval-approve')); });

    expect(mockAuthenticate).not.toHaveBeenCalled();
    expect(posted.find((p) => p.url.includes('/auth/push/approve'))).toBeTruthy();
  });

  test('a request from the pond’s own machine says so, loudly', async () => {
    pond({
      pending: { ...CHALLENGE, meta: { ...CHALLENGE.meta, origin: 'pond', ip: "127.0.0.1 · the pond's OWN machine" } },
    });
    const view = await mount();
    expect(view.getByTestId('login-approval-caution')).toBeTruthy();
    expect(view.getByText(/Deny unless you started it/)).toBeTruthy();
  });

  test('a pond too old to have the route shows no card and does not throw', async () => {
    global.fetch = jest.fn(async () => ({ ok: false, status: 404, json: async () => ({}) }));
    const view = await render(<LoginApproval />);
    await act(async () => {});
    expect(view.queryByText('Sign in to Turtle?')).toBeNull();
  });
});
