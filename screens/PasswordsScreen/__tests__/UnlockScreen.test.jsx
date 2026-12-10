/**
 * ── THE UNLOCK SCREEN LEADS WITH THE FACE ───────────────────────────────
 *
 * Mark, 2026-12-09: "make vault open with Face ID rather than master password."
 *
 * The screenshot he sent is the whole brief: a shield, "Enter your master
 * password", a field, and an Unlock key — with no mention of Face ID anywhere,
 * because the biometric key only drew once a master password had already been
 * saved behind it. What is pinned here is the new order: the face first, the
 * password folded behind it, and the prompt raised without being asked for.
 *
 * The hook's half (which rows verify a password, when a biometric is enrolled)
 * is next door in useVault.test.js.
 */
import React from 'react';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';

jest.mock('react-native-vector-icons/MaterialCommunityIcons', () => 'Icon');
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
// No local stand-in for react-native-keyboard-controller: the root __mocks__
// one is picked up automatically and is the DRIVABLE keyboard the rest of the
// app's suites use. The narrow `{ KeyboardAvoidingView: View }` that was here
// stopped working the moment this screen moved onto utils/keyboardMotion,
// which needs the context and the handler too.
jest.mock('../../../utils/haptics', () => ({ tapHaptic: jest.fn(), impactHaptic: jest.fn(), notifyHaptic: jest.fn() }));
jest.mock('../../../context/ThemeContext', () => ({
  useTheme: () => ({
    isDark: false,
    theme: {
      mode: 'light',
      colors: new Proxy({}, { get: (_, k) => `#${String(k).slice(0, 6)}` }),
      spacing: { lg: 16 },
    },
  }),
}));

import { UnlockScreen } from '../components/UnlockScreen';

const props = (over = {}) => ({
  tryPassword: jest.fn(async () => ({ ok: true })),
  finishUnlock: jest.fn(async () => true),
  requestOtp: jest.fn(async () => ({ ok: true })),
  verifyOtp: jest.fn(async () => ({ ok: true })),
  biometricUnlock: jest.fn(async () => ({ ok: true })),
  bioAvailable: true,
  bioHasSaved: true,
  bioKind: 'face',
  autoBioArmed: false,
  isProcessing: false,
  ...over,
});

describe('with Face ID enrolled', () => {
  it('offers the face by name, and keeps the password field folded away', async () => {
    const view = await render(<UnlockScreen {...props()} />);
    view.getByText('Unlock with Face ID');
    view.getByText('Use Face ID to open your passwords');
    // The thing Mark was looking at, gone from the first screen.
    expect(view.queryByTestId('vault-master-password')).toBeNull();
    view.getByTestId('vault-use-password');
  });

  it('the fallback link opens the master-password field', async () => {
    const view = await render(<UnlockScreen {...props()} />);
    await act(async () => { fireEvent.press(view.getByTestId('vault-use-password')); });
    view.getByTestId('vault-master-password');
    // …and the face is still offered above it, because it is still the way in.
    view.getByText('Unlock with Face ID');
  });

  it('calls it Touch ID on a phone with a fingerprint reader', async () => {
    const view = await render(<UnlockScreen {...props({ bioKind: 'fingerprint' })} />);
    view.getByText('Unlock with Touch ID');
  });

  it('the key raises the prompt', async () => {
    const p = props();
    const view = await render(<UnlockScreen {...p} />);
    await act(async () => { fireEvent.press(view.getByTestId('vault-bio-unlock')); });
    expect(p.biometricUnlock).toHaveBeenCalledTimes(1);
  });
});

describe('the prompt that fires by itself', () => {
  it('is raised once when armed, without a tap', async () => {
    const p = props({ autoBioArmed: true });
    await render(<UnlockScreen {...p} />);
    await waitFor(() => expect(p.biometricUnlock).toHaveBeenCalledTimes(1));
  });

  it('is not raised when the vault was just locked by hand', async () => {
    const p = props({ autoBioArmed: false });
    await render(<UnlockScreen {...p} />);
    expect(p.biometricUnlock).not.toHaveBeenCalled();
  });

  it('is not raised when there is nothing saved to unlock with', async () => {
    const p = props({ autoBioArmed: true, bioHasSaved: false });
    await render(<UnlockScreen {...p} />);
    expect(p.biometricUnlock).not.toHaveBeenCalled();
  });

  /** A dismissed prompt is silent — it is not an error, it is a choice. */
  it('says nothing when the prompt is dismissed', async () => {
    const p = props({ autoBioArmed: true, biometricUnlock: jest.fn(async () => ({ ok: false, error: 'cancelled' })) });
    const view = await render(<UnlockScreen {...p} />);
    await waitFor(() => expect(p.biometricUnlock).toHaveBeenCalled());
    expect(view.queryByText('cancelled')).toBeNull();
  });

  /** A real failure has to be readable, or the fallback is a guess. */
  it('shows a real failure so the master password can be reached for', async () => {
    const p = props({
      autoBioArmed: true,
      biometricUnlock: jest.fn(async () => ({ ok: false, error: 'Saved login is out of date — enter your master password.' })),
    });
    const view = await render(<UnlockScreen {...p} />);
    await waitFor(() => view.getByText('Saved login is out of date — enter your master password.'));
  });
});

describe('with no biometric on the phone', () => {
  const bare = { bioAvailable: false, bioHasSaved: false };

  it('is the master-password screen, with no dead link to a face', async () => {
    const view = await render(<UnlockScreen {...props(bare)} />);
    view.getByTestId('vault-master-password');
    view.getByText('Enter your master password to view your passwords');
    expect(view.queryByTestId('vault-bio-unlock')).toBeNull();
    expect(view.queryByTestId('vault-use-password')).toBeNull();
  });

  /**
   * The first unlock on a phone that HAS a face but has not enrolled one yet.
   * The field is the screen — there is no way round giving the password once,
   * since every entry's key is derived from it — and the screen says what is
   * about to happen rather than asking afterwards.
   */
  it('a phone with a face but nothing saved says what the next unlock will do', async () => {
    const view = await render(<UnlockScreen {...props({ bioAvailable: true, bioHasSaved: false })} />);
    view.getByTestId('vault-master-password');
    view.getByText('Face ID will open the vault next time.');
  });

  it('a successful password unlock goes through the SMS step-up and finishes', async () => {
    const p = props({ ...bare });
    const view = await render(<UnlockScreen {...p} />);
    await act(async () => { fireEvent.changeText(view.getByTestId('vault-master-password'), 'hunter2hunter2'); });
    await act(async () => { fireEvent.press(view.getByTestId('vault-unlock-submit')); });
    await waitFor(() => expect(p.requestOtp).toHaveBeenCalled());
    view.getByText("Verify it's you");
  });

  it('a wrong password says so and stays put', async () => {
    const p = props({ ...bare, tryPassword: jest.fn(async () => ({ ok: false, reason: 'wrong' })) });
    const view = await render(<UnlockScreen {...p} />);
    await act(async () => { fireEvent.changeText(view.getByTestId('vault-master-password'), 'nope'); });
    await act(async () => { fireEvent.press(view.getByTestId('vault-unlock-submit')); });
    await waitFor(() => view.getByText('Wrong master password.'));
    expect(p.requestOtp).not.toHaveBeenCalled();
    expect(p.finishUnlock).not.toHaveBeenCalled();
  });
});

/**
 * Mark, 2026-12-09: the unlock screen "wasn't giving any feedback on password
 * input." A rejection was one small line of red text and nothing else — no
 * buzz, no change to the field, and the stale message sat there while you
 * retyped. These pin that a wrong try is felt and seen, and that editing
 * clears it.
 */
describe('feedback on a rejected password', () => {
  const { notifyHaptic } = require('../../../utils/haptics');
  const wrong = () => props({ bioAvailable: false, bioHasSaved: false, tryPassword: jest.fn(async () => ({ ok: false, reason: 'wrong' })) });

  const submitWrong = async (view) => {
    await act(async () => { fireEvent.changeText(view.getByTestId('vault-master-password'), 'nope'); });
    await act(async () => { fireEvent.press(view.getByTestId('vault-unlock-submit')); });
    await waitFor(() => view.getByText('Wrong master password.'));
  };

  it('buzzes, so the rejection is felt and not only read', async () => {
    const view = await render(<UnlockScreen {...wrong()} />);
    await submitWrong(view);
    expect(notifyHaptic).toHaveBeenCalledWith('error');
  });

  it('turns the field red, so the feedback is more than one line of text', async () => {
    const view = await render(<UnlockScreen {...wrong()} />);
    await submitWrong(view);
    const flat = [].concat(view.getByTestId('vault-password-field').props.style).filter(Boolean);
    // accentError in this harness's proxy theme is '#accent'.
    expect(flat.some((s) => s && s.borderColor === '#accent')).toBe(true);
  });

  it('clears the message the moment the field is edited again', async () => {
    const view = await render(<UnlockScreen {...wrong()} />);
    await submitWrong(view);
    await act(async () => { fireEvent.changeText(view.getByTestId('vault-master-password'), 'another try'); });
    expect(view.queryByText('Wrong master password.')).toBeNull();
  });
});

/**
 * A saved login that stops working drops `bioHasSaved` while this screen is
 * mounted. Without this the user is left looking at a folded-away password
 * field and a face key that cannot work — a dead end.
 */
it('unfolds the password field if the biometric goes away underneath it', async () => {
  const view = await render(<UnlockScreen {...props()} />);
  expect(view.queryByTestId('vault-master-password')).toBeNull();
  await act(async () => { await view.rerender(<UnlockScreen {...props({ bioHasSaved: false })} />); });
  view.getByTestId('vault-master-password');
});

/**
 * ── THE KEYBOARD RAISES THE FLOOR, IT DOES NOT THROW THE SCREEN UP ──────
 *
 * Mark, 2026-12-10, with a screenshot: the subtitle was above the status bar
 * and the field was behind the focus pill. That was `useKeyboardLiftStyle`
 * used on something that is not a pinned bar — with `rest: 0` it returns the
 * keyboard's WHOLE height, so the entire screen translated up by ~336pt.
 *
 * A centred block in a scroll view wants a floor that rises under it. These
 * pin that it is a spacer, that it follows the one keyboard source, and that
 * nothing translates the screen.
 */
describe('the keyboard on the unlock screen', () => {
  const controller = require('react-native-keyboard-controller');
  const bareProps = () => props({ bioAvailable: false, bioHasSaved: false });

  afterEach(() => controller.__resetKeyboard());

  it('stands at nothing with the keyboard down', async () => {
    const view = await render(<UnlockScreen {...bareProps()} />);
    const floor = view.getByTestId('vault-keyboard-floor');
    const flat = [].concat(floor.props.style).filter(Boolean);
    expect(flat.some((s) => s && s.height === 0)).toBe(true);
  });

  /**
   * The floor's HEIGHT is not asserted here, and deliberately. It comes from
   * a Reanimated shared value through `useAnimatedStyle`, and in jest that
   * style is evaluated once at mount and never again — so a height read back
   * after `__moveKeyboard` is testing the mock, not the screen. What the
   * mechanism is wired to is pinned in keyboardMotion.scan instead.
   */
  it('survives the keyboard moving, and stays a floor', async () => {
    const view = await render(<UnlockScreen {...bareProps()} />);
    await act(async () => { controller.__moveKeyboard(controller.__OPEN_HEIGHT); });
    view.getByTestId('vault-keyboard-floor');
    // Still the screen, not a screen shoved off the top of the display.
    view.getByText('Enter your master password to view your passwords');
  });

  it('NEVER translates the screen — that is the bug it replaced', async () => {
    const view = await render(<UnlockScreen {...bareProps()} />);
    await act(async () => { controller.__moveKeyboard(controller.__OPEN_HEIGHT); });
    const json = JSON.stringify(view.toJSON());
    expect(json).not.toMatch(/"translateY":-?\d+/);
  });
});
