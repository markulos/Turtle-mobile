import React, { useState, useCallback, useEffect, useRef } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  Platform,
  ActivityIndicator,
  ScrollView,
} from 'react-native';
/**
 * ── THE KEYBOARD IS NOT FOLLOWED, IT IS MATCHED ─────────────────────────
 *
 * Mark, 2026-12-10: "fix why the keyboard push up is abrupt."
 *
 * This screen used to be wrapped in the keyboard controller's avoiding view
 * — technique 4 of the four `utils/keyboardMotion` was written to replace. It
 * is a view CHASING the keyboard: each frame it is told where the keyboard
 * got to and moves there one frame later, which at the start of the motion,
 * where the keyboard is fastest, is the whole of what reads as abrupt. It
 * also animates padding, so the screen reflows rather than moving.
 *
 * It now reads `useKeyboardFrame` — the one source, on the keyboard's own
 * spring, started the instant the keyboard starts. See `keyboardFloor` below
 * for WHAT it moves, which is not the screen.
 */
import Reanimated, { useAnimatedStyle } from 'react-native-reanimated';
import { useKeyboardFrame } from '../../../utils/keyboardMotion';
import { depth } from '../../../utils/surfaceDepth';
import AppTextInput from '../../../components/AppTextInput';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '../../../context/ThemeContext';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import { tapHaptic, impactHaptic, notifyHaptic } from '../../../utils/haptics';
import { INPUT_FIELD } from '../../../utils/inputField';
import { SCROLL_INDICATOR } from '../../../utils/scrollIndicator';

/**
 * ── FACE ID IS THE WAY IN ────────────────────────────────────────────────
 *
 * Mark, 2026-12-09: "make vault open with Face ID rather than master password
 * also because master password wasn't working."
 *
 * Both halves of that were true and the second caused the first. The master
 * password could not open a vault whose newest entry would not decrypt (see
 * useVault.tryPassword), and Face ID could only ever be ENROLLED from the far
 * side of a successful master-password unlock — so a broken password path
 * meant there was no way to reach the thing that would have gone round it.
 *
 * So this screen leads with the face and keeps the password behind it:
 *
 *   • enrolled → the prompt fires on its own when the screen opens, and the
 *     big key re-fires it. No SMS code: the biometric IS the second factor.
 *   • "Use master password instead" opens the field. That path still does the
 *     SMS step-up, and finishing it enrols Face ID for next time.
 *   • nothing enrolled yet → the password field is the screen, as before.
 *     There is no way around that one: every entry is encrypted with a key
 *     derived from the master password, so the password has to be given once
 *     before a face can stand in for it.
 */
export const UnlockScreen = ({
  tryPassword,
  finishUnlock,
  requestOtp,
  verifyOtp,
  biometricUnlock,
  bioAvailable,
  bioHasSaved,
  bioKind = 'biometrics',
  autoBioArmed,
  isProcessing,
}) => {
  const { theme, isDark } = useTheme();
  const insets = useSafeAreaInsets();
  const styles = createStyles(theme, insets, isDark);

  const [step, setStep] = useState('password'); // 'password' | 'otp'
  /**
   * Face ID is on this device and ready, so the password field starts folded
   * away behind "Use master password instead". With nothing enrolled there is
   * nothing to fold it behind, and the field IS the screen.
   */
  const bioReady = bioAvailable && bioHasSaved;
  const [showPasswordForm, setShowPasswordForm] = useState(!bioReady);
  // It cannot stay folded once there is no biometric left to fold behind —
  // a stale saved login drops bioHasSaved mid-screen (useVault), and without
  // this the user would be looking at a dead end.
  useEffect(() => { if (!bioReady) setShowPasswordForm(true); }, [bioReady]);
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const [code, setCode] = useState('');
  const [otpInfo, setOtpInfo] = useState(null); // { dev, devCode } in OTP_DEV_MODE
  const [verifiedPw, setVerifiedPw] = useState('');

  /** What this phone calls it. "Biometrics" is nobody's hardware. */
  const bioLabel = bioKind === 'face' ? 'Face ID'
    : bioKind === 'fingerprint' ? (Platform.OS === 'ios' ? 'Touch ID' : 'your fingerprint')
      : 'biometrics';
  const bioIcon = bioKind === 'face' ? 'face-recognition' : 'fingerprint';

  const handleBiometric = useCallback(async () => {
    setError('');
    const r = await biometricUnlock();
    // On success the hook flips isUnlocked and this screen unmounts. 'cancelled'
    // is silent (user dismissed the prompt); other errors surface so they can
    // fall back to the master password.
    if (!r.ok && r.error && r.error !== 'cancelled') setError(r.error);
  }, [biometricUnlock]);

  // No "Enable biometric unlock?" alert here any more. It was a question
  // asked once, on the way past, and "Not now" left the master password as the
  // only way in for good. `finishUnlock` enrols on a successful unlock instead,
  // and the vault header carries the switch that undoes it.

  const handlePassword = useCallback(async () => {
    if (!password || busy) return;
    setError(''); setBusy(true);
    try {
      const v = await tryPassword(password);
      if (!v.ok) {
        // A rejection has to be FELT, not just printed — a single line of red
        // text under a 54pt key is easy to miss, and "I typed it and nothing
        // happened" was the report. The buzz and the field going red say
        // "that was wrong" the moment it is; the field keeps its text so a
        // near-miss can be edited rather than retyped from scratch.
        //
        // …and it has to be TRUE. A pond that could not be reached is not a
        // wrong password, and telling somebody their password is wrong when
        // it is not sends them to change it. See useVault.tryPassword.
        notifyHaptic('error');
        setError(v.reason === 'unreachable'
          ? 'Could not reach your vault — check your connection and try again.'
          : 'Wrong master password.');
        return;
      }
      setVerifiedPw(password);
      // Password is correct — now require the SMS 2FA step-up.
      const sent = await requestOtp();
      if (!sent.ok) {
        // No phone on file / SMS unavailable → finalize with the password alone
        // (still a required factor). Surface why 2FA was skipped.
        setError(sent.error || 'Could not send a code — unlocked with password only.');
        await finishUnlock(password);
        return;
      }
      setOtpInfo({ dev: sent.dev, devCode: sent.devCode });
      setStep('otp');
    } finally {
      setBusy(false);
    }
  }, [password, busy, tryPassword, requestOtp, finishUnlock]);

  const handleVerifyOtp = useCallback(async () => {
    if (!code || busy) return;
    setError(''); setBusy(true);
    try {
      const v = await verifyOtp(code);
      if (!v.ok) { notifyHaptic('error'); setError(v.error || 'Invalid or expired code.'); return; }
      await finishUnlock(verifiedPw);
    } finally {
      setBusy(false);
    }
  }, [code, busy, verifyOtp, finishUnlock, verifiedPw]);

  const handleResend = useCallback(async () => {
    setError('');
    const sent = await requestOtp();
    if (!sent.ok) setError(sent.error || 'Could not resend the code.');
    else setOtpInfo({ dev: sent.dev, devCode: sent.devCode });
  }, [requestOtp]);

  /**
   * Ask for the face as soon as the screen is up — that is what "open with
   * Face ID" means. `autoBioArmed` starts true and is SPENT by the hook the
   * moment biometricUnlock is entered, so the prompt cannot be raised twice:
   * its own overlay backgrounds the app, and the foreground re-check that
   * follows can remount this screen underneath it. A manual Lock also disarms,
   * because handing somebody a Face ID prompt one frame after they pressed
   * Lock has not locked anything.
   *
   * The ref is still here for the same race within ONE mount: `bioHasSaved`
   * arrives from an async keychain read, so this effect runs more than once
   * before anything is true.
   */
  /**
   * ── NOT A LIFT. A FLOOR THAT RISES. ───────────────────────────────────
   *
   * `useKeyboardLiftStyle` is for a PINNED BAR — its own note says so — and
   * on this screen it was flatly wrong: with `rest: 0`, `keyboardLift`
   * returns the keyboard's whole height, so the entire screen translated up
   * by ~336pt and the title went off the top of the display. That is the
   * screenshot Mark sent on 2026-12-10, and it was mine.
   *
   * This screen is not a bar. It is a block centred in a scroll view, and
   * what a centred block wants is for the FLOOR to come up under it: a
   * spacer at the end of the content, the height of the keyboard. The block
   * then rises by half of that — which is what puts a mid-screen field above
   * the keyboard without throwing the top of the screen away — and the rest
   * is scrollable if it ever is not enough.
   *
   * Still the one keyboard: the height is `useKeyboardFrame`'s shared value,
   * read in a worklet, so the floor moves on the keyboard's own spring and
   * nothing is laid out from JS on a keyboard event.
   */
  const keyboard = useKeyboardFrame();
  const keyboardFloor = useAnimatedStyle(() => {
    'worklet';
    return { height: keyboard.height.value };
  });

  const autoBioFired = useRef(false);
  useEffect(() => {
    if (autoBioArmed && bioReady && step === 'password' && !autoBioFired.current) {
      autoBioFired.current = true;
      handleBiometric();
    }
  }, [autoBioArmed, bioReady, step, handleBiometric]);

  return (
    <View style={styles.container}>
      <ScrollView {...SCROLL_INDICATOR} contentContainerStyle={styles.scrollContent} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
        <View style={styles.content}>
          <View style={styles.iconContainer}>
            <Icon
              name={step === 'otp' ? 'message-text-lock' : (bioReady ? bioIcon : 'shield-lock')}
              size={60}
              color={theme.colors.textPrimary}
            />
          </View>

          {step === 'password' ? (
            <>
              <Text style={styles.title}>Unlock Vault</Text>
              <Text style={styles.subtitle}>
                {bioReady
                  ? `Use ${bioLabel} to open your passwords`
                  : 'Enter your master password to view your passwords'}
              </Text>
              {!!error && <Text style={styles.errorText}>{error}</Text>}

              {/* THE WAY IN. First on the page and the only filled key here,
                  because it is what the screen is for. */}
              {bioReady && (
                <TouchableOpacity
                  style={[styles.bioButton, busy && styles.buttonDisabled]}
                  onPressIn={() => impactHaptic('medium')}
                  onPress={handleBiometric}
                  disabled={busy}
                  accessibilityRole="button"
                  accessibilityLabel={`Unlock with ${bioLabel}`}
                  testID="vault-bio-unlock"
                >
                  <Icon name={bioIcon} size={22} color={theme.colors.textPrimary} />
                  <Text style={styles.bioButtonText}>{`Unlock with ${bioLabel}`}</Text>
                </TouchableOpacity>
              )}

              {/* …and the master password behind it. Shown outright when there
                  is no biometric to stand in for it, which is also the state a
                  first unlock has to pass through to enrol one. */}
              {!showPasswordForm ? (
                <TouchableOpacity
                  onPressIn={() => tapHaptic()}
                  onPress={() => setShowPasswordForm(true)}
                  accessibilityRole="button"
                  accessibilityLabel="Use master password instead"
                  testID="vault-use-password"
                  style={styles.fallbackKey}
                >
                  <Text style={styles.fallbackText}>Use master password instead</Text>
                </TouchableOpacity>
              ) : (
                <>
                  <View style={[styles.inputContainer, !!error && styles.inputError]} testID="vault-password-field">
                    <Icon name="lock" size={20} color={error ? theme.colors.accentError : theme.colors.textTertiary} />
                    <AppTextInput
                      style={styles.input}
                      placeholder="Master Password"
                      placeholderTextColor={theme.colors.textPlaceholder}
                      value={password}
                      // Editing clears the stale error at once, so the field
                      // visibly goes "live" again the instant you touch it —
                      // the red outline and the message are about the LAST try,
                      // not this one.
                      onChangeText={(t) => { if (error) setError(''); setPassword(t); }}
                      secureTextEntry={!showPassword}
                      onSubmitEditing={handlePassword}
                      autoCapitalize="none"
                      autoCorrect={false}
                      autoFocus={bioReady}
                      testID="vault-master-password"
                    />
                    <TouchableOpacity onPress={() => setShowPassword(!showPassword)}>
                      <Icon name={showPassword ? 'eye-off' : 'eye'} size={20} color={theme.colors.textTertiary} />
                    </TouchableOpacity>
                  </View>

                  <TouchableOpacity
                    style={[styles.button, (!password || busy || isProcessing) && styles.buttonDisabled]}
                    onPressIn={() => impactHaptic('medium')}
                    onPress={handlePassword}
                    disabled={!password || busy || isProcessing}
                    testID="vault-unlock-submit"
                  >
                    {(busy || isProcessing) ? <ActivityIndicator color={theme.colors.textPrimary} /> : <Text style={styles.buttonText}>Unlock</Text>}
                  </TouchableOpacity>

                  {/* Enrolling happens on a successful unlock, so say so before
                      it does rather than after. */}
                  {bioAvailable && !bioHasSaved && (
                    <Text style={styles.enrolNote}>{`${bioLabel} will open the vault next time.`}</Text>
                  )}
                </>
              )}
            </>
          ) : (
            <>
              <Text style={styles.title}>Verify it's you</Text>
              <Text style={styles.subtitle}>We texted a 6-digit code to your phone. Enter it to finish unlocking.</Text>
              {otpInfo?.dev && otpInfo?.devCode ? (
                <Text style={styles.devCode}>Dev mode — code: {otpInfo.devCode}</Text>
              ) : null}
              {!!error && <Text style={styles.errorText}>{error}</Text>}

              <View style={[styles.inputContainer, !!error && styles.inputError]}>
                <Icon name="message-text" size={20} color={error ? theme.colors.accentError : theme.colors.textTertiary} />
                <AppTextInput
                  style={styles.input}
                  placeholder="6-digit code"
                  placeholderTextColor={theme.colors.textPlaceholder}
                  value={code}
                  onChangeText={(t) => { if (error) setError(''); setCode(t.replace(/[^0-9]/g, '').slice(0, 6)); }}
                  keyboardType="number-pad"
                  onSubmitEditing={handleVerifyOtp}
                  maxLength={6}
                  autoFocus
                />
              </View>

              <TouchableOpacity
                style={[styles.button, (!code || busy) && styles.buttonDisabled]}
                onPressIn={() => impactHaptic('medium')}
                onPress={handleVerifyOtp}
                disabled={!code || busy}
              >
                {busy ? <ActivityIndicator color={theme.colors.textPrimary} /> : <Text style={styles.buttonText}>Verify & unlock</Text>}
              </TouchableOpacity>

              <View style={styles.linkRow}>
                <TouchableOpacity onPressIn={() => tapHaptic()} onPress={handleResend}><Text style={styles.linkText}>Resend code</Text></TouchableOpacity>
                <TouchableOpacity onPress={() => { setStep('password'); setCode(''); setError(''); }}><Text style={styles.linkText}>Back</Text></TouchableOpacity>
              </View>
            </>
          )}
        </View>
        {/* The floor. See keyboardFloor above — this is the whole mechanism:
            the centred block rises by half of whatever stands here. */}
        <Reanimated.View testID="vault-keyboard-floor" pointerEvents="none" style={keyboardFloor} />
      </ScrollView>
    </View>
  );
};

const createStyles = (theme, insets, isDark) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: theme.colors.background },
    scrollContent: { flexGrow: 1 },
    content: { flex: 1, justifyContent: 'center', padding: 24, minHeight: 400 },
    iconContainer: { alignSelf: 'center', marginBottom: 32 },
    title: { fontSize: 24, fontWeight: '700', color: theme.colors.textPrimary, textAlign: 'center', marginBottom: 8 },
    subtitle: { fontSize: 14, color: theme.colors.textSecondary, textAlign: 'center', marginBottom: 24, paddingHorizontal: 12 },
    errorText: { fontSize: 14, color: theme.colors.accentError, textAlign: 'center', marginBottom: 16, paddingHorizontal: 24 },
    devCode: { fontSize: 13, color: theme.colors.accentInk, textAlign: 'center', marginBottom: 12, fontWeight: '600' },
    // The primary key on this screen: taller than the password's Unlock and
    // the only one above the fold, because it is the way in.
    bioButton: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 10,
      height: 54,
      borderRadius: 14,
      borderWidth: 1,
      borderColor: theme.colors.border,
      backgroundColor: theme.colors.surfaceElevated,
      marginBottom: 14,
      ...depth(theme, 'control'),
    },
    bioButtonText: { color: theme.colors.textPrimary, fontSize: 16, fontWeight: '700' },
    // The fallback reads as a link, not a second button — one screen, one key.
    fallbackKey: { minHeight: 44, alignItems: 'center', justifyContent: 'center' },
    fallbackText: { color: theme.colors.textSecondary, fontSize: 14, fontWeight: '600' },
    enrolNote: { color: theme.colors.textMuted, fontSize: 12.5, textAlign: 'center', marginTop: 14, paddingHorizontal: 12 },
    inputContainer: {
      flexDirection: 'row',
      alignItems: 'center',
      backgroundColor: theme.colors.inputBackground,
      borderRadius: 8,
      paddingHorizontal: 16,
      marginBottom: 16,
      // A transparent border in the resting state, so turning it red below
      // changes the colour and not the height — no reflow when an error lands.
      borderWidth: 1,
      borderColor: 'transparent',
    },
    // The field itself carries the rejection, not just the line of text above
    // it: a wrong password turns the whole input red for as long as it stands.
    inputError: { borderColor: theme.colors.accentError },
    input: { ...INPUT_FIELD, flex: 1, height: 48, marginLeft: 12, fontSize: 16, color: theme.colors.inputText },
    button: {
      backgroundColor: theme.colors.surfaceElevated,
      height: 48,
      borderRadius: 12,
      justifyContent: 'center',
      alignItems: 'center',
      marginTop: 8,
      borderWidth: 1,
      borderColor: theme.colors.border,
      ...depth(theme, 'control'),
    },
    buttonDisabled: { opacity: 0.6 },
    buttonText: { color: theme.colors.textPrimary, fontSize: 16, fontWeight: '600' },
    linkRow: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 18, paddingHorizontal: 8 },
    linkText: { color: theme.colors.textSecondary, fontSize: 14, fontWeight: '600' },
  });
