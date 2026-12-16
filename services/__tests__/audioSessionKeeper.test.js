/**
 * The lock-screen music controller went missing "sometimes" (Mark, 2026-12-16).
 * The cause is in two libraries' native code and cannot be exercised here; what
 * CAN be pinned is the one lever this app has on it: while music plays, a
 * muted expo-video player is kept playing in `doNotMix`, and it never touches
 * `showNowPlayingNotification`. See services/audioSessionKeeper for the why.
 */
const made = [];
const mockCreate = jest.fn(() => {
  const p = {
    play: jest.fn(),
    pause: jest.fn(),
    assigned: [],
  };
  const proxy = new Proxy(p, {
    set(target, key, value) { target.assigned.push(key); target[key] = value; return true; },
  });
  made.push(proxy);
  return proxy;
});
jest.mock('expo-video', () => ({ createVideoPlayer: (...a) => mockCreate(...a) }), { virtual: true });
jest.mock('../../assets/focus-complete.wav', () => 1, { virtual: true });

const load = () => {
  let mod;
  jest.isolateModules(() => { mod = require('../audioSessionKeeper'); });
  return mod;
};

beforeEach(() => { made.length = 0; mockCreate.mockClear(); });

test('holding builds one muted, looping, doNotMix player that survives the background, and plays it', () => {
  const { holdAudioSession, isHoldingAudioSession } = load();
  holdAudioSession(true);
  expect(mockCreate).toHaveBeenCalledTimes(1);
  const p = made[0];
  expect(p.muted).toBe(true);
  expect(p.loop).toBe(true);
  expect(p.audioMixingMode).toBe('doNotMix');
  expect(p.staysActiveInBackground).toBe(true);
  expect(p.play).toHaveBeenCalledTimes(1);
  expect(isHoldingAudioSession()).toBe(true);
});

/**
 * Assigning it, even to false, makes expo-video clear the system's Now Playing
 * info (NowPlayingManager.unregisterPlayer), which is the music's own card.
 */
test('it never assigns showNowPlayingNotification', () => {
  const { holdAudioSession } = load();
  holdAudioSession(true);
  holdAudioSession(false);
  expect(made[0].assigned).not.toContain('showNowPlayingNotification');
});

test('letting go pauses the same player; holding again reuses it', () => {
  const { holdAudioSession, isHoldingAudioSession } = load();
  holdAudioSession(true);
  holdAudioSession(false);
  expect(made[0].pause).toHaveBeenCalledTimes(1);
  expect(isHoldingAudioSession()).toBe(false);
  holdAudioSession(true);
  expect(mockCreate).toHaveBeenCalledTimes(1);
  expect(made[0].play).toHaveBeenCalledTimes(2);
});

test('asking for what it is already doing does nothing', () => {
  const { holdAudioSession } = load();
  holdAudioSession(true);
  holdAudioSession(true);
  holdAudioSession(true);
  expect(made[0].play).toHaveBeenCalledTimes(1);
  holdAudioSession(false);
  holdAudioSession(false);
  expect(made[0].pause).toHaveBeenCalledTimes(1);
});

test('letting go before ever holding builds nothing', () => {
  const { holdAudioSession } = load();
  holdAudioSession(false);
  expect(mockCreate).not.toHaveBeenCalled();
});

test('a player that cannot be built never throws, and is not retried on every call', () => {
  mockCreate.mockImplementationOnce(() => { throw new Error('no native module'); });
  const { holdAudioSession } = load();
  expect(() => holdAudioSession(true)).not.toThrow();
  expect(() => holdAudioSession(true)).not.toThrow();
  expect(mockCreate).toHaveBeenCalledTimes(1);
});

test('a player that throws on play is dropped, and the next hold builds a fresh one', () => {
  const { holdAudioSession } = load();
  holdAudioSession(true);
  made[0].play.mockImplementation(() => { throw new Error('released'); });
  holdAudioSession(false);
  holdAudioSession(true);
  holdAudioSession(false);
  holdAudioSession(true);
  expect(mockCreate.mock.calls.length).toBeGreaterThanOrEqual(2);
});
