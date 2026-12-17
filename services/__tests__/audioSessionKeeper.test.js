/**
 * The lock-screen music controller went missing "sometimes" (Mark, 2026-12-16).
 * The cause is in two libraries' native code and cannot be exercised here; what
 * CAN be pinned is the one lever this app has on it: while music plays, UNMUTED
 * expo-video players are kept playing silence in `doNotMix`, half a lap apart, and
 * they never touch `showNowPlayingNotification`. See services/audioSessionKeeper
 * for the why, and for the three versions the phone rejected.
 */
const made = [];
const mockCreate = jest.fn(() => {
  const p = {
    play: jest.fn(),
    pause: jest.fn(),
    currentTime: 0,
    assigned: [],
  };
  const proxy = new Proxy(p, {
    set(target, key, value) { target.assigned.push(key); target[key] = value; return true; },
  });
  made.push(proxy);
  return proxy;
});
jest.mock('expo-video', () => ({ createVideoPlayer: (...a) => mockCreate(...a) }), { virtual: true });
jest.mock('../../assets/keeper-silence.wav', () => 7, { virtual: true });

const load = () => {
  let mod;
  jest.isolateModules(() => { mod = require('../audioSessionKeeper'); });
  return mod;
};

beforeEach(() => { made.length = 0; mockCreate.mockClear(); jest.useFakeTimers(); });
afterEach(() => { jest.useRealTimers(); });

/**
 * Muted was the bug, four times: iOS marks a muted playing player "doesn't
 * actually play audio" and then names nobody as Now Playing, music or not
 * (phone log, 2026-12-16). The keepers play a silent file out loud instead.
 */
test('holding builds two UNMUTED, looping, doNotMix players that survive the background', () => {
  const { holdAudioSession, isHoldingAudioSession } = load();
  holdAudioSession(true);
  expect(mockCreate).toHaveBeenCalledTimes(2);
  made.forEach((p) => {
    expect(p.muted).toBe(false);
    expect(p.volume).toBe(1);
    expect(p.loop).toBe(true);
    expect(p.audioMixingMode).toBe('doNotMix');
    expect(p.staysActiveInBackground).toBe(true);
  });
  expect(isHoldingAudioSession()).toBe(true);
});

/**
 * Mark, 2026-12-16: "the music widget outside the app keeps popping up and
 * then popping out in a loop". One looping player pauses for an instant at
 * the end of each lap and the card leaves with it. The second player is
 * there to be mid-lap at that instant, so it starts half a lap later.
 */
test('the second player starts half a lap after the first', () => {
  const { holdAudioSession, STAGGER_MS, KEEPER_LAP_S } = load();
  expect(STAGGER_MS).toBe((KEEPER_LAP_S * 1000) / 2);
  holdAudioSession(true);
  expect(made[0].play).toHaveBeenCalledTimes(1);
  expect(made[1].play).not.toHaveBeenCalled();
  jest.advanceTimersByTime(STAGGER_MS - 1);
  expect(made[1].play).not.toHaveBeenCalled();
  jest.advanceTimersByTime(1);
  expect(made[1].play).toHaveBeenCalledTimes(1);
});

/**
 * Both play the same silent file, and the rate is never assigned.
 */
test('both play the silence file, at normal speed', () => {
  const { holdAudioSession } = load();
  holdAudioSession(true);
  expect(mockCreate).toHaveBeenNthCalledWith(1, 7);
  expect(mockCreate).toHaveBeenNthCalledWith(2, 7);
  made.forEach((p) => expect(p.assigned).not.toContain('playbackRate'));
});

/**
 * Assigning it, even to false, makes expo-video clear the system's Now Playing
 * info (NowPlayingManager.unregisterPlayer), which is the music's own card.
 */
test('it never assigns showNowPlayingNotification', () => {
  const { holdAudioSession, STAGGER_MS } = load();
  holdAudioSession(true);
  jest.advanceTimersByTime(STAGGER_MS);
  holdAudioSession(false);
  made.forEach((p) => expect(p.assigned).not.toContain('showNowPlayingNotification'));
});

test('letting go pauses both; holding again reuses them and plays both at once', () => {
  const { holdAudioSession, isHoldingAudioSession, STAGGER_MS } = load();
  holdAudioSession(true);
  jest.advanceTimersByTime(STAGGER_MS);
  holdAudioSession(false);
  expect(made[0].pause).toHaveBeenCalledTimes(1);
  expect(made[1].pause).toHaveBeenCalledTimes(1);
  expect(isHoldingAudioSession()).toBe(false);
  holdAudioSession(true);
  expect(mockCreate).toHaveBeenCalledTimes(2);
  // Paused together, so their half lap was kept: no second stagger.
  expect(made[0].play).toHaveBeenCalledTimes(2);
  expect(made[1].play).toHaveBeenCalledTimes(2);
});

test('let go before the second had started: the stagger starts over from the top', () => {
  const { holdAudioSession, STAGGER_MS } = load();
  holdAudioSession(true);
  jest.advanceTimersByTime(STAGGER_MS / 2);
  holdAudioSession(false);
  jest.advanceTimersByTime(STAGGER_MS * 4);
  expect(made[1].play).not.toHaveBeenCalled();
  made[0].currentTime = 0.4;
  holdAudioSession(true);
  expect(made[0].currentTime).toBe(0);
  expect(made[1].play).not.toHaveBeenCalled();
  jest.advanceTimersByTime(STAGGER_MS);
  expect(made[1].play).toHaveBeenCalledTimes(1);
});

/**
 * The system pauses the keepers when another app interrupts, and tells
 * nobody. The music coming back is when they are put back.
 */
test('holding again plays the keepers again; letting go twice pauses once', () => {
  const { holdAudioSession, STAGGER_MS } = load();
  holdAudioSession(true);
  jest.advanceTimersByTime(STAGGER_MS);
  holdAudioSession(true);
  expect(made[0].play).toHaveBeenCalledTimes(2);
  expect(made[1].play).toHaveBeenCalledTimes(2);
  holdAudioSession(false);
  holdAudioSession(false);
  expect(made[0].pause).toHaveBeenCalledTimes(1);
});

test('holding again inside the first half lap does not start the second early', () => {
  const { holdAudioSession, STAGGER_MS } = load();
  holdAudioSession(true);
  jest.advanceTimersByTime(STAGGER_MS / 2);
  holdAudioSession(true);
  expect(made[1].play).not.toHaveBeenCalled();
  jest.advanceTimersByTime(STAGGER_MS / 2);
  expect(made[1].play).toHaveBeenCalledTimes(1);
});

describe('the two drift, and the gap is mended', () => {
  test('lapGap is the distance round the lap', () => {
    const { lapGap } = load();
    expect(lapGap(0, 1)).toBeCloseTo(1);
    expect(lapGap(1.9, 0.1)).toBeCloseTo(0.2);
    expect(lapGap(0.1, 1.9)).toBeCloseTo(0.2);
    expect(lapGap(0.5, 0.5)).toBe(0);
  });

  test('a healthy gap is left alone', () => {
    const { holdAudioSession, STAGGER_MS, GAP_CHECK_MS } = load();
    holdAudioSession(true);
    jest.advanceTimersByTime(STAGGER_MS);
    made[0].currentTime = 0.4;
    made[1].currentTime = 1.4;
    made[1].assigned.length = 0;
    jest.advanceTimersByTime(GAP_CHECK_MS);
    expect(made[1].assigned).not.toContain('currentTime');
  });

  test('a closed gap is mended while the first is inside its lap', () => {
    const { holdAudioSession, STAGGER_MS, GAP_CHECK_MS, KEEPER_LAP_S } = load();
    holdAudioSession(true);
    jest.advanceTimersByTime(STAGGER_MS);
    made[0].currentTime = 0.4;
    made[1].currentTime = 0.5;
    jest.advanceTimersByTime(GAP_CHECK_MS);
    expect(made[1].currentTime).toBeCloseTo(0.4 + KEEPER_LAP_S / 2);
  });

  test('near an end of the lap it waits, then mends', () => {
    const {
      holdAudioSession, STAGGER_MS, GAP_CHECK_MS, GAP_RETRY_MS, KEEPER_LAP_S,
    } = load();
    holdAudioSession(true);
    jest.advanceTimersByTime(STAGGER_MS);
    made[0].currentTime = 1.95;
    made[1].currentTime = 1.9;
    jest.advanceTimersByTime(GAP_CHECK_MS);
    expect(made[1].currentTime).toBe(1.9);
    made[0].currentTime = 0.3;
    made[1].currentTime = 0.25;
    jest.advanceTimersByTime(GAP_RETRY_MS);
    expect(made[1].currentTime).toBeCloseTo(0.3 + KEEPER_LAP_S / 2);
  });

  test('nothing is checked once let go', () => {
    const { holdAudioSession, STAGGER_MS, GAP_CHECK_MS } = load();
    holdAudioSession(true);
    jest.advanceTimersByTime(STAGGER_MS);
    holdAudioSession(false);
    made[0].currentTime = 0.4;
    made[1].currentTime = 0.5;
    jest.advanceTimersByTime(GAP_CHECK_MS * 3);
    expect(made[1].currentTime).toBe(0.5);
    expect(jest.getTimerCount()).toBe(0);
  });
});

describe('a pause lingers', () => {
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
    expect(made[1].pause).toHaveBeenCalledTimes(1);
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

test('players that cannot be built never throw, and are not retried on every call', () => {
  mockCreate.mockImplementationOnce(() => { throw new Error('no native module'); });
  const { holdAudioSession } = load();
  expect(() => holdAudioSession(true)).not.toThrow();
  expect(() => holdAudioSession(true)).not.toThrow();
  expect(mockCreate).toHaveBeenCalledTimes(1);
});

test('players that throw on play are dropped, and the next hold builds fresh ones', () => {
  const { holdAudioSession } = load();
  holdAudioSession(true);
  made[0].play.mockImplementation(() => { throw new Error('released'); });
  holdAudioSession(false);
  holdAudioSession(true);
  holdAudioSession(false);
  holdAudioSession(true);
  expect(mockCreate.mock.calls.length).toBeGreaterThanOrEqual(4);
});
