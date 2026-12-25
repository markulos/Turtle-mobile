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
 * Get past the measuring: report both players advancing and let one poll run,
 * which is what puts the second half a lap ahead and sets `staggered`.
 */
const settled = ({ START_POLL_MS }) => {
  made[0].currentTime = 0.4;
  made[1].currentTime = 0.4;
  jest.advanceTimersByTime(START_POLL_MS);
};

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
 * there to be mid-lap at that instant.
 *
 * Mark, 2026-12-17, with two of them running: it still jumps in and out every
 * few seconds. THE HALF LAP WAS TIMED AND NOT MEASURED — `play()` on a player
 * whose item is still loading begins when it is ready, not when it is asked,
 * so the gap between two wall-clock-spaced `play()` calls could be anything.
 * These three tests are over the measuring.
 */
describe('the half lap is measured off the players, not timed', () => {
  const settle = (a, b) => { made[0].currentTime = a; made[1].currentTime = b; };

  test('both are played at once, and moved apart once both are really moving', () => {
    const { holdAudioSession, START_POLL_MS, STAGGER_S } = load();
    holdAudioSession(true);
    // Together, so neither is sitting silent while the other loads.
    expect(made[0].play).toHaveBeenCalledTimes(1);
    expect(made[1].play).toHaveBeenCalledTimes(1);
    // Still loading: nothing is moved, because an offset from a standstill is
    // the bug this replaces. (The positions are set first and the record of
    // assignments cleared after, since writing them is itself an assignment.)
    settle(0, 0);
    made[1].assigned.length = 0;
    jest.advanceTimersByTime(START_POLL_MS * 3);
    expect(made[1].assigned).not.toContain('currentTime');
    // Both advancing: the second goes half a lap ahead of where the FIRST has
    // actually got to.
    settle(0.42, 0.4);
    jest.advanceTimersByTime(START_POLL_MS);
    expect(made[1].currentTime).toBeCloseTo(0.42 + STAGGER_S);
  });

  test('…and it wraps round the lap rather than running off the end', () => {
    const { holdAudioSession, START_POLL_MS, STAGGER_S, KEEPER_LAP_S } = load();
    holdAudioSession(true);
    settle(KEEPER_LAP_S - 1, 0.3);
    jest.advanceTimersByTime(START_POLL_MS);
    expect(made[1].currentTime).toBeCloseTo(STAGGER_S - 1);
    expect(made[1].currentTime).toBeLessThan(KEEPER_LAP_S);
  });

  test('a player that never reports a position is offset on trust and given up on', () => {
    const { holdAudioSession, START_POLL_MS, START_TRIES } = load();
    holdAudioSession(true);
    settle(0, 0);
    made[1].assigned.length = 0;
    jest.advanceTimersByTime(START_POLL_MS * (START_TRIES - 1));
    expect(made[1].assigned).not.toContain('currentTime');
    jest.advanceTimersByTime(START_POLL_MS);
    expect(made[1].assigned).toContain('currentTime');
    // …and it stops looking: a poll that never ends is a timer for the life
    // of the track.
    made[1].assigned.length = 0;
    jest.advanceTimersByTime(START_POLL_MS * 10);
    expect(made[1].assigned).not.toContain('currentTime');
  });
});

/**
 * A lap end is the only moment the card can be dropped, so there should be as
 * few of them as the asset allows. Ten seconds is five times fewer than the
 * two it shipped with, five times less drift between checks, and the gap is
 * now looked at about once a lap instead of once every ninety of them.
 */
test('the lap is long and the gap is checked about once a lap', () => {
  const { KEEPER_LAP_S, STAGGER_S, GAP_CHECK_MS } = load();
  expect(KEEPER_LAP_S).toBe(10);
  expect(STAGGER_S).toBe(5);
  expect(GAP_CHECK_MS).toBe(KEEPER_LAP_S * 1000);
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
  const mod = load();
  const { holdAudioSession } = mod;
  holdAudioSession(true);
  settled(mod);
  holdAudioSession(false);
  made.forEach((p) => expect(p.assigned).not.toContain('showNowPlayingNotification'));
});

test('letting go pauses both; holding again reuses them and plays both at once', () => {
  const mod = load();
  const { holdAudioSession, isHoldingAudioSession } = mod;
  holdAudioSession(true);
  settled(mod);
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

test('let go before the offset was measured: the next hold measures again', () => {
  const mod = load();
  const { holdAudioSession, START_POLL_MS, STAGGER_S } = mod;
  holdAudioSession(true);
  holdAudioSession(false);
  // Nothing is measured once let go, however long the timers run.
  made[0].currentTime = 0.4;
  made[1].currentTime = 0.4;
  made[1].assigned.length = 0;
  jest.advanceTimersByTime(START_POLL_MS * 20);
  expect(made[1].assigned).not.toContain('currentTime');
  // …and the next hold starts the measuring over.
  holdAudioSession(true);
  made[0].currentTime = 0.7;
  made[1].currentTime = 0.7;
  jest.advanceTimersByTime(START_POLL_MS);
  expect(made[1].currentTime).toBeCloseTo(0.7 + STAGGER_S);
});

/**
 * The system pauses the keepers when another app interrupts, and tells
 * nobody. The music coming back is when they are put back.
 */
test('holding again plays the keepers again; letting go twice pauses once', () => {
  const mod = load();
  const { holdAudioSession } = mod;
  holdAudioSession(true);
  settled(mod);
  holdAudioSession(true);
  expect(made[0].play).toHaveBeenCalledTimes(2);
  expect(made[1].play).toHaveBeenCalledTimes(2);
  holdAudioSession(false);
  holdAudioSession(false);
  expect(made[0].pause).toHaveBeenCalledTimes(1);
});

test('holding again while the measuring is pending does not measure twice', () => {
  const mod = load();
  const { holdAudioSession, START_POLL_MS, STAGGER_S } = mod;
  holdAudioSession(true);
  holdAudioSession(true);
  holdAudioSession(true);
  made[0].currentTime = 0.5;
  made[1].currentTime = 0.5;
  jest.advanceTimersByTime(START_POLL_MS);
  expect(made[1].currentTime).toBeCloseTo(0.5 + STAGGER_S);
  // One offset, and then the poll is done: a second one would seek a player
  // that is already where it belongs, which is an instant of it not playing.
  made[1].assigned.length = 0;
  jest.advanceTimersByTime(START_POLL_MS * 5);
  expect(made[1].assigned).not.toContain('currentTime');
});

describe('the two drift, and the gap is mended', () => {
  test('lapGap is the distance round the lap', () => {
    const { lapGap } = load();
    expect(lapGap(0, 5)).toBeCloseTo(5);
    expect(lapGap(9.9, 0.1)).toBeCloseTo(0.2);
    expect(lapGap(0.1, 9.9)).toBeCloseTo(0.2);
    expect(lapGap(0.5, 0.5)).toBe(0);
  });

  test('a healthy gap is left alone', () => {
    const mod = load();
    const { holdAudioSession, GAP_CHECK_MS, STAGGER_S } = mod;
    holdAudioSession(true);
    settled(mod);
    made[0].currentTime = 0.4;
    made[1].currentTime = 0.4 + STAGGER_S;
    made[1].assigned.length = 0;
    jest.advanceTimersByTime(GAP_CHECK_MS);
    expect(made[1].assigned).not.toContain('currentTime');
  });

  test('a closed gap is mended while the first is inside its lap', () => {
    const mod = load();
    const { holdAudioSession, GAP_CHECK_MS, STAGGER_S } = mod;
    holdAudioSession(true);
    settled(mod);
    made[0].currentTime = 0.4;
    made[1].currentTime = 0.5;
    jest.advanceTimersByTime(GAP_CHECK_MS);
    expect(made[1].currentTime).toBeCloseTo(0.4 + STAGGER_S);
  });

  test('near an end of the lap it waits, then mends', () => {
    const mod = load();
    const { holdAudioSession, GAP_CHECK_MS, GAP_RETRY_MS, STAGGER_S } = mod;
    holdAudioSession(true);
    settled(mod);
    made[0].currentTime = 9.95;
    made[1].currentTime = 9.9;
    jest.advanceTimersByTime(GAP_CHECK_MS);
    expect(made[1].currentTime).toBe(9.9);
    made[0].currentTime = 0.3;
    made[1].currentTime = 0.25;
    jest.advanceTimersByTime(GAP_RETRY_MS);
    expect(made[1].currentTime).toBeCloseTo(0.3 + STAGGER_S);
  });

  test('nothing is checked once let go', () => {
    const mod = load();
    const { holdAudioSession, GAP_CHECK_MS } = mod;
    holdAudioSession(true);
    settled(mod);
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

  /**
   * Mark, 2026-12-25: the lock-screen glyph said PAUSE over a track paused at
   * 0:00, and pressing it played. The press read the player's real state and
   * was right; the glyph read whether the APP was outputting audio, and an
   * unmuted keeper lingering past the pause was still saying yes.
   *
   * So the linger goes quiet. The keepers keep PLAYING — that is what holds
   * `doNotMix` and the session (expo-video keys both off `isPlaying` alone) —
   * and only their mute changes.
   */
  test('a lingering keeper goes MUTED, and keeps playing so the session holds', () => {
    const { holdAudioSession, lingerAudioSession } = load();
    holdAudioSession(true);
    made.forEach((p) => expect(p.muted).toBe(false));
    lingerAudioSession();
    made.forEach((p) => {
      expect(p.muted).toBe(true);
      // Muted, never paused: a paused keeper hands the session straight back.
      expect(p.pause).not.toHaveBeenCalled();
      expect(p.audioMixingMode).toBe('doNotMix');
    });
  });

  test('the music coming back un-quiets them in the same call that cancels the linger', () => {
    const { holdAudioSession, lingerAudioSession } = load();
    holdAudioSession(true);
    lingerAudioSession();
    expect(made[0].muted).toBe(true);
    holdAudioSession(true);
    made.forEach((p) => expect(p.muted).toBe(false));
  });

  /**
   * The other direction, and it is the one that matters: a rebuild only ever
   * happens on a hold, so a pair replaced after the system took the old one
   * back must come back LOUD even if the pair it replaces had gone quiet.
   * A silent keeper under playing music is the original 2026-12-16 bug.
   */
  test('a pair rebuilt after a quiet spell comes back loud', () => {
    const { holdAudioSession, lingerAudioSession } = load();
    holdAudioSession(true);
    lingerAudioSession();
    expect(made[0].muted).toBe(true);
    // The system takes them back: the next play throws and the pair is dropped.
    made[0].play.mockImplementationOnce(() => { throw new Error('taken back'); });
    holdAudioSession(true);
    holdAudioSession(true);
    expect(mockCreate).toHaveBeenCalledTimes(4);
    made.slice(2).forEach((p) => expect(p.muted).toBe(false));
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
