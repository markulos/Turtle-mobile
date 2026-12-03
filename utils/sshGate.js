/**
 * sshGate — the machine's SSH door, in the phone's words.
 *
 * The pond can keep the firewall's SSH rule shut and open it for a few hours
 * only when the owner says so from this phone, past Face ID (server:
 * services/sshGate.js). This is the pure half of the two places that shows
 * up: the Settings panel and the card a "knock" raises.
 */

/** How long an approval opens the door for. */
export const OPEN_HOURS = 2;

const clock = (ms) => {
  try { return new Date(ms).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }); } catch { return ''; }
};

/**
 * What the Settings panel says and offers, from GET /ssh-gate.
 *   shown     false when this pond does not manage its door (or we are not the owner)
 *   canOpen / canClose   which keys make sense right now
 */
export function gateWords(status) {
  const s = status || {};
  if (!s.supported) return { shown: false, title: '', detail: '', canOpen: false, canClose: false, tone: 'plain' };
  if (s.error) {
    return { shown: true, title: 'SSH door: could not be moved', detail: String(s.error), canOpen: true, canClose: true, tone: 'warn' };
  }
  if (!s.open) {
    return {
      shown: true, tone: 'ok', canOpen: true, canClose: false,
      title: 'SSH door: closed',
      detail: 'Nobody can reach the machine over SSH until you open it here.',
    };
  }
  if (s.mode === 'timed' && s.until) {
    return {
      shown: true, tone: 'plain', canOpen: true, canClose: true,
      title: `SSH door: open until ${clock(s.until)}`,
      detail: 'Open to the home network and your private network only. It shuts by itself.',
    };
  }
  return {
    shown: true, tone: 'warn', canOpen: false, canClose: true,
    title: 'SSH door: always open',
    detail: 'Not managed yet. Close it and it will open only when you approve from this phone.',
  };
}

/** The sentence on a knock's card: where it came from, in plain words. */
export function knockWords(pending) {
  const p = pending || {};
  const where = p.origin === 'tailnet' ? 'your private network'
    : p.origin === 'lan' ? 'the home network'
      : p.origin === 'pond' ? 'the pond machine itself' : 'an unknown place';
  return { from: `${p.ip || 'Unknown address'} · ${where}`, hours: OPEN_HOURS };
}

/** The state to show the instant a key is pressed, before the pond answers. */
export function optimistic(status, action, now = Date.now()) {
  const s = status || {};
  if (action === 'open') return { ...s, open: true, mode: 'timed', until: now + OPEN_HOURS * 3600 * 1000, error: null, pending: null };
  if (action === 'close') return { ...s, open: false, mode: 'closed', until: null, error: null };
  return s;
}
