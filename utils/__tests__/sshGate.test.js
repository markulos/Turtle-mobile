import { gateWords, knockWords, optimistic, OPEN_HOURS } from '../sshGate';

// The machine's SSH door, in the phone's words.
describe('gateWords', () => {
  it('shows nothing on a pond that does not manage its door, or to someone who is not the owner', () => {
    expect(gateWords({ success: true, supported: false }).shown).toBe(false);
    expect(gateWords(null).shown).toBe(false);
  });

  it('closed: says so, and offers only to open', () => {
    const w = gateWords({ supported: true, open: false, mode: 'closed' });
    expect(w.title).toBe('SSH door: closed');
    expect(w).toMatchObject({ shown: true, canOpen: true, canClose: false, tone: 'ok' });
  });

  it('open for a while: says until when, and that it shuts by itself', () => {
    const w = gateWords({ supported: true, open: true, mode: 'timed', until: Date.UTC(2026, 11, 3, 15, 5) });
    expect(w.title).toMatch(/^SSH door: open until /);
    expect(w.detail).toMatch(/shuts by itself/);
    expect(w).toMatchObject({ canOpen: true, canClose: true });
  });

  it('never managed: warns that it is always open, and offers to close', () => {
    const w = gateWords({ supported: true, open: true, mode: 'always' });
    expect(w.title).toBe('SSH door: always open');
    expect(w).toMatchObject({ canOpen: false, canClose: true, tone: 'warn' });
  });

  it('a firewall that refused is shown, not hidden', () => {
    const w = gateWords({ supported: true, open: false, error: 'Access is denied.' });
    expect(w.title).toMatch(/could not be moved/);
    expect(w.detail).toBe('Access is denied.');
    expect(w.tone).toBe('warn');
  });
});

describe('knockWords', () => {
  it('says where the knock came from in plain words', () => {
    expect(knockWords({ ip: '100.90.1.2', origin: 'tailnet' }).from).toBe('100.90.1.2 · your private network');
    expect(knockWords({ ip: '192.168.2.9', origin: 'lan' }).from).toBe('192.168.2.9 · the home network');
    expect(knockWords({ ip: '127.0.0.1', origin: 'pond' }).from).toBe('127.0.0.1 · the pond machine itself');
    expect(knockWords(null).from).toBe('Unknown address · an unknown place');
    expect(knockWords({}).hours).toBe(OPEN_HOURS);
  });
});

describe('optimistic', () => {
  it('shows the door moved the instant the key is pressed', () => {
    const opened = optimistic({ supported: true, open: false, pending: { id: 'k' } }, 'open', 1000);
    expect(opened).toMatchObject({ open: true, mode: 'timed', until: 1000 + OPEN_HOURS * 3600 * 1000, pending: null });
    expect(optimistic({ supported: true, open: true, mode: 'timed', until: 5 }, 'close')).toMatchObject({ open: false, mode: 'closed', until: null });
    const same = { supported: true };
    expect(optimistic(same, 'nothing')).toBe(same);
  });
});
