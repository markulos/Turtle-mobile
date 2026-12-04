import React, { useCallback, useEffect, useRef, useState } from 'react';
import { View, Text, Modal, AppState, StyleSheet, Alert, ActivityIndicator } from 'react-native';
import * as Notifications from 'expo-notifications';
import * as LocalAuthentication from 'expo-local-authentication';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import ActionButton from './ActionButton';
import { useServer } from '../context/ServerContext';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import { notifyHaptic } from '../utils/haptics';
import { cleanMatchCode, canApprove, approveExtra, afterRefusal } from '../utils/vaultMatch';
import { isLoginPush, loginCardWords, LOGIN_APPROVAL_WARNING } from '../utils/loginApproval';
import VaultMatchCode from './VaultMatchCode';

/**
 * Letting a browser in, from this phone — the card the pond rings for.
 *
 * Mounted once near the app root, beside the vault's approval card and the
 * SSH door's, because a sign-in request has nothing to do with whichever tab
 * happens to be open. See utils/loginApproval for what this is and why it
 * cannot be approved with one tap.
 *
 * Three ways it wakes, same as its two neighbours: the push arriving while
 * the app is open, the push being tapped, and the app being foregrounded —
 * that last one is what covers a push that was swiped away or never shown.
 *
 * FACE ID IS ASKED FOR, NOT REQUIRED. The vault's card refuses without it
 * because it has a stored secret to unlock; this one is only saying yes, and
 * a phone with nothing enrolled must still be able to let its owner in —
 * being locked out of your own pond for having no Face ID is a worse failure
 * than the one the prompt prevents. So: used wherever it exists, skipped
 * where it does not, and the number off the browser is the factor that is
 * always there.
 */
export default function LoginApproval() {
  const { getBaseUrl, isConnected } = useServer();
  const { isAuthenticated } = useAuth();
  const { theme } = useTheme();
  const c = theme.colors;
  const [ask, setAsk] = useState(null); // { id, meta, expiresAt }
  const [busy, setBusy] = useState(false);
  const [code, setCode] = useState('');
  const [codeNote, setCodeNote] = useState(''); // why the last try was refused
  const checkingRef = useRef(false);

  // A new request starts with an empty field: digits typed for the last one
  // must never ride along with this one.
  const askId = ask ? ask.id : null;
  useEffect(() => { setCode(''); setCodeNote(''); }, [askId]);

  const check = useCallback(async () => {
    if (!isAuthenticated || !isConnected || checkingRef.current) return;
    checkingRef.current = true;
    try {
      const r = await fetch(`${getBaseUrl()}/auth/push/pending`);
      // A pond that predates this answers 404 — nothing to show, no retry
      // needed, and nothing worth saying on screen.
      if (!r.ok) return;
      const d = await r.json().catch(() => null);
      // `prev ||` so a poll landing while a card is already up cannot swap the
      // request out from under the digits someone is halfway through typing.
      if (d && d.success && d.challenge) setAsk((prev) => prev || d.challenge);
    } catch {
      /* offline / transient — the next wake tries again */
    } finally {
      checkingRef.current = false;
    }
  }, [getBaseUrl, isAuthenticated, isConnected]);

  useEffect(() => {
    if (!isAuthenticated) return undefined;
    check();
    const recv = Notifications.addNotificationReceivedListener((n) => { if (isLoginPush(n)) check(); });
    const resp = Notifications.addNotificationResponseReceivedListener((n) => { if (isLoginPush(n)) check(); });
    const app = AppState.addEventListener('change', (s) => { if (s === 'active') check(); });
    return () => { recv?.remove?.(); resp?.remove?.(); app?.remove?.(); };
  }, [isAuthenticated, check]);

  // The card goes when the request's window closes. The browser is told by
  // its own poll; there is nothing to send from here.
  useEffect(() => {
    if (!ask) return undefined;
    const t = setTimeout(() => setAsk(null), Math.max(1, (ask.expiresAt || 0) - Date.now()));
    return () => clearTimeout(t);
  }, [ask]);

  const approve = useCallback(async () => {
    if (!ask || !canApprove({ needsCode: true, code, busy })) return;
    setBusy(true);
    try {
      // Where there is a face or a passcode to check, check it. Where there
      // is not, the two digits are the whole factor and that is enough.
      const enrolled = await LocalAuthentication.isEnrolledAsync().catch(() => false);
      if (enrolled) {
        const auth = await LocalAuthentication.authenticateAsync({
          promptMessage: 'Approve this sign-in',
          fallbackLabel: 'Use passcode',
          cancelLabel: 'Cancel',
        });
        if (!auth.success) return; // cancelled — the card stays up
      }
      const r = await fetch(`${getBaseUrl()}/auth/push/approve`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: ask.id, ...approveExtra({ needsCode: true, code }) }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || d.success === false) {
        const next = afterRefusal(d);
        if (next.keepOpen) {
          // A wrong number with a try left is a typo: the card stays and the
          // field clears, rather than sending them back to the browser.
          notifyHaptic('error');
          setCode('');
          setCodeNote(next.note);
          return;
        }
        Alert.alert('Could not approve', next.note);
      }
      setAsk(null);
    } catch {
      Alert.alert('Error', 'Could not approve that sign-in.');
      setAsk(null);
    } finally {
      setBusy(false);
    }
  }, [ask, busy, code, getBaseUrl]);

  const deny = useCallback(async () => {
    if (!ask) return;
    const id = ask.id;
    setAsk(null); // gone at once; the pond is told behind it
    try {
      await fetch(`${getBaseUrl()}/auth/push/deny`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id }),
      });
    } catch { /* best effort — an unanswered request expires on its own */ }
  }, [ask, getBaseUrl]);

  if (!ask) return null;
  const words = loginCardWords(ask.meta);
  const ready = canApprove({ needsCode: true, code, busy });

  return (
    <Modal visible transparent animationType="fade" onRequestClose={deny}>
      {/* Top-aligned: the number pad is up the whole time this card is on
          screen, and it would otherwise cover Deny and Approve. */}
      <View style={[styles.backdrop, styles.backdropTyping]}>
        <View style={[styles.card, { backgroundColor: c.surface, borderColor: c.border }]}>
          <Icon name="login-variant" size={34} color={c.accentInk || c.primary} style={{ alignSelf: 'center' }} />
          <Text style={[styles.title, { color: c.textPrimary }]}>Sign in to Turtle?</Text>
          <Text style={[styles.sub, { color: c.textSecondary }]}>{words.sub}</Text>

          <VaultMatchCode
            code={code}
            onChange={(t) => { setCode(cleanMatchCode(t)); if (codeNote) setCodeNote(''); }}
            note={codeNote}
            busy={busy}
            theme={theme}
          />

          <View style={[styles.metaBox, { borderColor: c.border }]}>
            <Text style={[styles.metaLabel, { color: c.textMuted }]}>FROM</Text>
            <Text style={[styles.metaVal, { color: c.textPrimary }]} numberOfLines={2}>{words.from}</Text>
          </View>

          {words.caution ? (
            <Text style={[styles.caution, { color: c.accentWarning }]} testID="login-approval-caution">
              {words.caution}
            </Text>
          ) : null}

          <Text style={[styles.warn, { color: c.textMuted }]}>{LOGIN_APPROVAL_WARNING}</Text>

          <View style={styles.row}>
            <ActionButton
              style={[styles.btn, { borderColor: c.border, borderWidth: 1 }]}
              activeOpacity={0.6}
              haptic="warning"
              onPress={deny}
              disabled={busy}
              accessibilityRole="button"
              accessibilityLabel="Deny this sign-in"
              testID="login-approval-deny"
            >
              <Text style={[styles.btnText, { color: c.textSecondary }]}>Deny</Text>
            </ActionButton>
            <ActionButton
              style={[styles.btn, { backgroundColor: c.accentSuccess || c.primary, opacity: ready || busy ? 1 : 0.45 }]}
              activeOpacity={0.6}
              haptic="medium"
              onPress={approve}
              disabled={!ready}
              accessibilityRole="button"
              accessibilityState={{ disabled: !ready }}
              accessibilityLabel={ready || busy ? 'Approve this sign-in' : 'Approve. Type the number the browser shows first'}
              testID="login-approval-approve"
            >
              {busy ? <ActivityIndicator color="#fff" /> : <Text style={[styles.btnText, { color: '#fff' }]}>Approve</Text>}
            </ActionButton>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.6)', justifyContent: 'center', alignItems: 'center', padding: 24 },
  backdropTyping: { justifyContent: 'flex-start', paddingTop: 64 },
  card: { width: '100%', maxWidth: 380, borderRadius: 18, borderWidth: 1, padding: 22 },
  title: { fontSize: 19, fontWeight: '800', textAlign: 'center', marginTop: 10 },
  sub: { fontSize: 13, textAlign: 'center', marginTop: 6, lineHeight: 18 },
  metaBox: { borderWidth: 1, borderRadius: 12, padding: 12, marginTop: 16, gap: 4 },
  metaLabel: { fontSize: 11, fontWeight: '700', letterSpacing: 0.5 },
  metaVal: { fontSize: 13, fontWeight: '600' },
  caution: { fontSize: 12, fontWeight: '600', textAlign: 'center', marginTop: 12, lineHeight: 17 },
  warn: { fontSize: 11, textAlign: 'center', marginTop: 14, lineHeight: 16 },
  row: { flexDirection: 'row', gap: 10, marginTop: 18 },
  btn: { flex: 1, height: 48, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  btnText: { fontSize: 15, fontWeight: '700' },
});
