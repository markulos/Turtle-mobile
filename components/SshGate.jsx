/**
 * SshGate — the machine's SSH door, opened from this phone.
 *
 * The owner, 2026-12-03: "firewall should accept port 22 connections only if
 * the appropriate owner auth is granted and let it also have a push
 * authorization that needs a faceid to ssh from the app".
 *
 * Two pieces, one door (server: services/sshGate.js):
 *
 *   SshGatePanel       in Settings: what the door is doing, Open for 2 hours,
 *                      Close now.
 *   default export     a top-level card. When someone at a keyboard asks for
 *                      the door (a "knock"), the pond pushes this phone and
 *                      the card asks: open it, or not.
 *
 * Opening ALWAYS goes through Face/Touch ID first, on this phone — the pond
 * cannot check a face, so the check is here, and the pond refuses any token
 * that is not the owner's own. Closing needs none: shutting a door is never
 * the dangerous direction.
 *
 * Shown only to the owner, on a pond that manages its door; anyone else gets
 * a 403 or `supported: false` and sees nothing.
 */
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
import { gateWords, knockWords, optimistic, OPEN_HOURS } from '../utils/sshGate';

/** Read the door. Null when it is not ours to see (not the owner, older pond, offline). */
async function readGate(getBaseUrl) {
  try {
    const r = await fetch(`${getBaseUrl()}/ssh-gate`);
    if (!r.ok) return null;
    const d = await r.json().catch(() => null);
    return d && d.success ? d : null;
  } catch { return null; }
}

async function postGate(getBaseUrl, action, body) {
  const r = await fetch(`${getBaseUrl()}/ssh-gate/${action}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body || {}),
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok || d.success === false) throw new Error(d.message || d.error || 'The pond refused.');
  return d;
}

/** Face/Touch ID, or the phone's passcode. True only on a pass. */
async function passFaceId() {
  const auth = await LocalAuthentication.authenticateAsync({
    promptMessage: 'Open SSH to the pond',
    fallbackLabel: 'Use passcode',
    cancelLabel: 'Cancel',
  });
  return !!auth.success;
}

export function SshGatePanel() {
  const { getBaseUrl, isConnected } = useServer();
  const { isAuthenticated } = useAuth();
  const { theme } = useTheme();
  const c = theme.colors;
  const [status, setStatus] = useState(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    if (!isAuthenticated || !isConnected) return;
    const d = await readGate(getBaseUrl);
    setStatus(d);
  }, [getBaseUrl, isAuthenticated, isConnected]);
  useEffect(() => { load(); }, [load]);

  // Optimistic: the panel shows the door moved at once, the pond confirms
  // behind it, and a refusal puts back what was there and says why.
  const move = useCallback(async (action) => {
    if (busy) return;
    if (action === 'open' && !(await passFaceId())) return;
    setBusy(true);
    let before = null;
    setStatus((prev) => { before = prev; return optimistic(prev, action); });
    try {
      const d = await postGate(getBaseUrl, action, action === 'open' ? { hours: OPEN_HOURS } : {});
      setStatus((prev) => ({ ...prev, ...d, supported: true }));
    } catch (e) {
      setStatus(before);
      notifyHaptic('error');
      Alert.alert(action === 'open' ? 'Could not open it' : 'Could not close it', String(e.message || e));
    } finally {
      setBusy(false);
    }
  }, [busy, getBaseUrl]);

  const w = gateWords(status);
  if (!w.shown) return null;
  const titleColor = w.tone === 'warn' ? c.accentWarning : w.tone === 'ok' ? c.accentSuccess : c.textPrimary;

  return (
    <View style={[styles.panel, { backgroundColor: c.surface, borderColor: c.border }]} accessibilityLabel="SSH door" testID="ssh-gate-panel">
      <View style={styles.head}>
        <Icon name={status.open ? 'door-open' : 'door-closed-lock'} size={18} color={titleColor} />
        <Text style={[styles.title, { color: titleColor }]} numberOfLines={2}>{w.title}</Text>
      </View>
      <Text style={[styles.detail, { color: c.textSecondary }]}>{w.detail}</Text>
      <View style={styles.actions}>
        {w.canOpen ? (
          <ActionButton
            style={[styles.key, { borderColor: c.border }]}
            activeOpacity={0.6}
            haptic="medium"
            disabled={busy}
            onPress={() => move('open')}
            accessibilityRole="button"
            accessibilityLabel={`Open SSH for ${OPEN_HOURS} hours. Face ID required`}
            testID="ssh-gate-open"
          >
            <Icon name="face-recognition" size={14} color={c.textPrimary} />
            <Text style={[styles.keyText, { color: c.textPrimary }]} numberOfLines={1}>{`Open for ${OPEN_HOURS} hours`}</Text>
          </ActionButton>
        ) : null}
        {w.canClose ? (
          <ActionButton
            style={[styles.key, { borderColor: c.border }]}
            activeOpacity={0.6}
            disabled={busy}
            onPress={() => move('close')}
            accessibilityRole="button"
            accessibilityLabel="Close SSH now"
            testID="ssh-gate-close"
          >
            <Icon name="lock" size={14} color={c.textPrimary} />
            <Text style={[styles.keyText, { color: c.textPrimary }]} numberOfLines={1}>Close now</Text>
          </ActionButton>
        ) : null}
        {busy ? <ActivityIndicator size="small" color={c.textSecondary} /> : null}
      </View>
    </View>
  );
}

export default function SshKnockApproval() {
  const { getBaseUrl, isConnected } = useServer();
  const { isAuthenticated } = useAuth();
  const { theme } = useTheme();
  const c = theme.colors;
  const [knock, setKnock] = useState(null); // { id, ip, origin, expiresAt }
  const [busy, setBusy] = useState(false);
  const checkingRef = useRef(false);
  // Once the pond has said this account may not see the door, stop asking for
  // this run of the app: a member's phone has no reason to poll it.
  const notOursRef = useRef(false);

  const check = useCallback(async () => {
    if (!isAuthenticated || !isConnected || checkingRef.current || notOursRef.current) return;
    checkingRef.current = true;
    try {
      const d = await readGate(getBaseUrl);
      if (!d || !d.supported) { notOursRef.current = true; return; }
      if (d.pending) setKnock((prev) => prev || d.pending);
    } finally {
      checkingRef.current = false;
    }
  }, [getBaseUrl, isAuthenticated, isConnected]);

  useEffect(() => {
    if (!isAuthenticated) return undefined;
    check();
    const isKnock = (n) => {
      const data = n?.request?.content?.data || n?.notification?.request?.content?.data || {};
      return data.type === 'ssh-knock';
    };
    const recv = Notifications.addNotificationReceivedListener((n) => { if (isKnock(n)) { notOursRef.current = false; check(); } });
    const resp = Notifications.addNotificationResponseReceivedListener((n) => { if (isKnock(n)) { notOursRef.current = false; check(); } });
    const app = AppState.addEventListener('change', (s) => { if (s === 'active') check(); });
    return () => { recv?.remove?.(); resp?.remove?.(); app?.remove?.(); };
  }, [isAuthenticated, check]);

  // The card goes away when the knock's window closes.
  useEffect(() => {
    if (!knock) return undefined;
    const t = setTimeout(() => setKnock(null), Math.max(1, (knock.expiresAt || 0) - Date.now()));
    return () => clearTimeout(t);
  }, [knock]);

  const approve = useCallback(async () => {
    if (!knock || busy) return;
    setBusy(true);
    try {
      if (!(await passFaceId())) return; // cancelled — the card stays
      await postGate(getBaseUrl, 'open', { hours: OPEN_HOURS, knockId: knock.id });
      setKnock(null);
    } catch (e) {
      Alert.alert('Could not open it', String(e.message || e));
      setKnock(null);
    } finally {
      setBusy(false);
    }
  }, [knock, busy, getBaseUrl]);

  const deny = useCallback(async () => {
    if (!knock) return;
    const id = knock.id;
    setKnock(null); // gone at once; the pond is told behind it
    try { await postGate(getBaseUrl, 'close', { knockId: id }); } catch { /* best effort */ }
  }, [knock, getBaseUrl]);

  if (!knock) return null;
  const words = knockWords(knock);

  return (
    <Modal visible transparent animationType="fade" onRequestClose={deny}>
      <View style={styles.backdrop}>
        <View style={[styles.card, { backgroundColor: c.surface, borderColor: c.border }]}>
          <Icon name="console-network" size={34} color={c.accentInk || c.textPrimary} style={{ alignSelf: 'center' }} />
          <Text style={[styles.cardTitle, { color: c.textPrimary }]}>Open SSH to the pond?</Text>
          <Text style={[styles.cardSub, { color: c.textSecondary }]}>
            Someone is asking for a way in to the machine the pond runs on.
          </Text>
          <View style={[styles.meta, { borderColor: c.border }]}>
            <Text style={[styles.metaLabel, { color: c.textMuted }]}>FROM</Text>
            <Text style={[styles.metaVal, { color: c.textPrimary }]} numberOfLines={2}>{words.from}</Text>
          </View>
          <Text style={[styles.warn, { color: c.textMuted }]}>
            {`Approve only if this is you or a session you started. It opens for ${words.hours} hours, then shuts by itself. Face/Touch ID is required.`}
          </Text>
          <View style={styles.row}>
            <ActionButton
              style={[styles.btn, { borderColor: c.border, borderWidth: 1 }]}
              activeOpacity={0.6}
              haptic="warning"
              onPress={deny}
              disabled={busy}
              accessibilityRole="button"
              accessibilityLabel="Deny SSH access"
              testID="ssh-knock-deny"
            >
              <Text style={[styles.btnText, { color: c.textSecondary }]}>Deny</Text>
            </ActionButton>
            <ActionButton
              style={[styles.btn, { backgroundColor: c.accentSuccess || c.primary }]}
              activeOpacity={0.6}
              haptic="medium"
              onPress={approve}
              disabled={busy}
              accessibilityRole="button"
              accessibilityLabel={`Open SSH for ${words.hours} hours. Face ID required`}
              testID="ssh-knock-approve"
            >
              {busy ? <ActivityIndicator color="#fff" /> : <Text style={[styles.btnText, { color: '#fff' }]} numberOfLines={1}>Open</Text>}
            </ActionButton>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  panel: { borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, padding: 14, marginBottom: 12, gap: 6 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  title: { fontSize: 14, fontWeight: '600', flexShrink: 1 },
  detail: { fontSize: 12, lineHeight: 17 },
  // Wraps, and each key can shrink: a long label must never run past the card.
  actions: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 10, marginTop: 8 },
  key: {
    flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 1, maxWidth: '100%',
    paddingHorizontal: 14, minHeight: 44, borderRadius: 10, borderWidth: StyleSheet.hairlineWidth,
  },
  keyText: { fontSize: 13, fontWeight: '600', flexShrink: 1 },
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.6)', justifyContent: 'center', alignItems: 'center', padding: 24 },
  card: { width: '100%', maxWidth: 380, borderRadius: 18, borderWidth: 1, padding: 22 },
  cardTitle: { fontSize: 19, fontWeight: '800', textAlign: 'center', marginTop: 10 },
  cardSub: { fontSize: 13, textAlign: 'center', marginTop: 6, lineHeight: 18 },
  meta: { borderWidth: 1, borderRadius: 12, padding: 12, marginTop: 16, gap: 4 },
  metaLabel: { fontSize: 11, fontWeight: '700', letterSpacing: 0.5 },
  metaVal: { fontSize: 13, fontWeight: '600' },
  warn: { fontSize: 11, textAlign: 'center', marginTop: 14, lineHeight: 16 },
  row: { flexDirection: 'row', gap: 10, marginTop: 18 },
  btn: { flex: 1, height: 48, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  btnText: { fontSize: 15, fontWeight: '700' },
});
