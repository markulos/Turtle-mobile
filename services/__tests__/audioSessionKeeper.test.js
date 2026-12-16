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
jest.mock('../../assets/silence-long.m4a', () => 1, { virtual: true });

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

/**
 * The system pauses the keeper when another app interrupts, and tells nobody.
 * The music coming back is when it is put back.
 */
test('holding again plays the keeper again; letting go twice pauses once', () => {
  const { holdAudioSession } = load();
  holdAudioSession(true);
  holdAudioSession(true);
  expect(made[0].play).toHaveBeenCalledTimes(2);
  holdAudioSession(false);
  holdAudioSession(false);
  expect(made[0].pause).toHaveBeenCalledTimes(1);
});

/**
 * Mark, 2026-12-16: "the music widget outside the app keeps popping up and
 * then popping out in a loop". A keeper that reaches the end of its file
 * pauses for an instant, and the card leaves with it. So its file is hours
 * long. And it plays at normal speed: slowed to a twentieth, the card never
 * appeared on the phone at all, so the rate is never assigned.
 */
test('one lap of the file is hours, and it is played at normal speed', () => {
  const { holdAudioSession, KEEPER_LAP_S } = load();
  holdAudioSession(true);
  expect(KEEPER_LAP_S).toBeGreaterThanOrEqual(4 * 3600);
  expect(made[0].assigned).not.toContain('playbackRate');
  expect(mockCreate).toHaveBeenCalledWith(1);
});

describe('a pause lingers', () => {
  beforeEach(() => { jest.useFakeTimers(); });
  afterEach(() => { jest.useRealTimers(); });

  test('lingering keeps holding, then lets go', () => {
    const { holdAudioSession, lingerAudioSession, isHoldingAudioSession, LINGER_MS } = load();
    holdAudioSession(true);
    lingerAudioSession();
    jest.advanceTimersByTime(LINGER_MS - 1);
    expect(isHoldingAudioSession()).toBe(true);
    expect(made[0].pause).not.toHaveBeenCalled();
    jest.advanceTimersByTime(1);
    expect(isHoldingAudioSession()).toBe(false);
    expect(made[0].pause).toHaveBeenCalledTimes(1);
  });

  test('the music coming back cancels the linger', () => {
    const { holdAudioSession, lingerAudioSession, isHoldingAudioSession, LINGER_MS } = load();
    holdAudioSession(true);
    lingerAudioSession();
    holdAudioSession(true);
    jest.advanceTimersByTime(LINGER_MS * 2);
    expect(isHoldingAudioSession()).toBe(true);
    expect(made[0].pause).not.toHaveBeenCalled();
  });

  test('lingering again does not restart the clock; lingering unheld does nothing', () => {
    const { holdAudioSession, lingerAudioSession, isHoldingAudioSession, LINGER_MS } = load();
    lingerAudioSession();
    jest.advanceTimersByTime(LINGER_MS);
    expect(mockCreate).not.toHaveBeenCalled();
    holdAudioSession(true);
    lingerAudioSession();
    jest.advanceTimersByTime(LINGER_MS - 10);
    lingerAudioSession();
    jest.advanceTimersByTime(10);
    expect(isHoldingAudioSession()).toBe(false);
  });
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
