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
    release: jest.fn(),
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

/**
 * Mark, 2026-12-30: "on click for pause the glyph changes back to play on its
 * own after a few seconds". The keepers used to play on (muted) for ten minutes
 * after a pause. The phone's log: iOS held Turtle as PLAYING the whole time, and
 * heard "playing" again every five seconds, at each keeper's lap end.
 *
 * So nothing of ours may be playing once the music is paused. But PAUSING a
 * keeper makes expo-video recompute the session, find nobody playing, and make
 * it mixable, which costs the card. FREEING one does not recompute. Hence: an
 * idle pair is built while the old one still plays, then the old one is freed.
 */
describe('taking the session before the music starts', () => {
  test('a third player plays, is freed and never paused; the pair is built first and stays idle', async () => {
    const { takeAudioSession, TAKE_POLL_MS, TAKE_SETTLE_MS } = load();
    let done = false;
    const taking = takeAudioSession().then(() => { done = true; });
    expect(mockCreate).toHaveBeenCalledTimes(3);
    const [a, b, extra] = made;
    expect(extra.play).toHaveBeenCalledTimes(1);
    expect(extra.muted).toBe(false);

    await jest.advanceTimersByTimeAsync(TAKE_POLL_MS * 3);
    expect(extra.release).not.toHaveBeenCalled();   // not begun: not taken yet
    extra.playing = true;
    await jest.advanceTimersByTimeAsync(TAKE_POLL_MS + TAKE_SETTLE_MS);
    expect(extra.release).toHaveBeenCalledTimes(1);
    expect(extra.pause).not.toHaveBeenCalled();
    expect(done).toBe(false);                       // and gone before the music starts
    await jest.advanceTimersByTimeAsync(TAKE_SETTLE_MS);
    await taking;
    [a, b].forEach((p) => expect(p.play).not.toHaveBeenCalled());
  });

  test('already held: there is nothing to take, and no waiting', async () => {
    const { holdAudioSession, takeAudioSession } = load();
    holdAudioSession(true);
    await takeAudioSession();
    expect(mockCreate).toHaveBeenCalledTimes(2);
  });

  test('a player that never begins or throws does not keep the music waiting for ever', async () => {
    const { takeAudioSession, TAKE_POLL_MS, TAKE_TRIES, TAKE_SETTLE_MS } = load();
    const slow = takeAudioSession();
    await jest.advanceTimersByTimeAsync(TAKE_POLL_MS * TAKE_TRIES + TAKE_SETTLE_MS * 2);
    await slow;
    expect(made[2].release).toHaveBeenCalledTimes(1);

    mockCreate.mockImplementationOnce(() => { throw new Error('no player'); });
    await expect(takeAudioSession()).resolves.toBeUndefined();
  });
});

describe('a pause rests', () => {
  test('nothing of ours is left playing: the old pair is freed, never paused', () => {
    const { holdAudioSession, restAudioSession, isHoldingAudioSession, REST_SETTLE_MS } = load();
    holdAudioSession(true);
    restAudioSession();
    expect(isHoldingAudioSession()).toBe(false);
    jest.advanceTimersByTime(REST_SETTLE_MS);
    [made[0], made[1]].forEach((p) => {
      expect(p.release).toHaveBeenCalledTimes(1);
      expect(p.pause).not.toHaveBeenCalled();
    });
    // And the pair that replaced them is idle.
    [made[2], made[3]].forEach((p) => expect(p.play).not.toHaveBeenCalled());
  });

  test('the new pair is built WHILE the old one still plays, and the old one is not muted', () => {
    const { holdAudioSession, restAudioSession, REST_SETTLE_MS } = load();
    holdAudioSession(true);
    restAudioSession();
    // Building recomputes the session, so somebody doNotMix must be playing.
    expect(mockCreate).toHaveBeenCalledTimes(4);
    jest.advanceTimersByTime(REST_SETTLE_MS - 1);
    [made[0], made[1]].forEach((p) => {
      expect(p.release).not.toHaveBeenCalled();
      expect(p.muted).toBe(false);
    });
  });

  test('no timer is left behind: a paused app is one iOS may put to sleep', () => {
    const { holdAudioSession, restAudioSession } = load();
    holdAudioSession(true);
    restAudioSession();
    jest.advanceTimersByTime(60 * 60 * 1000);
    expect(jest.getTimerCount()).toBe(0);
    expect(mockCreate).toHaveBeenCalledTimes(4);
  });

  test('freeing a video player wipes the card, so it is put back AFTER the freeing', () => {
    const { holdAudioSession, restAudioSession } = load();
    const order = [];
    holdAudioSession(true);
    made[0].release.mockImplementation(() => order.push('free'));
    made[1].release.mockImplementation(() => order.push('free'));
    restAudioSession(() => order.push('mend'));
    jest.runOnlyPendingTimers();
    jest.runOnlyPendingTimers();
    expect(order).toEqual(['free', 'free', 'mend']);
  });

  test('the music coming back plays the pair that is already there', () => {
    const { holdAudioSession, restAudioSession, REST_SETTLE_MS } = load();
    holdAudioSession(true);
    restAudioSession();
    jest.advanceTimersByTime(REST_SETTLE_MS * 4);
    holdAudioSession(true);
    // Building one now would recompute the session with the music playing and
    // no keeper up: mixable for an instant, which is what loses the card.
    expect(mockCreate).toHaveBeenCalledTimes(4);
    [made[2], made[3]].forEach((p) => {
      expect(p.play).toHaveBeenCalledTimes(1);
      expect(p.muted).toBe(false);
      expect(p.audioMixingMode).toBe('doNotMix');
    });
  });

  test('back before the old pair was freed: the new one takes over, the old one still goes', () => {
    const { holdAudioSession, restAudioSession, isHoldingAudioSession, REST_SETTLE_MS } = load();
    holdAudioSession(true);
    restAudioSession();
    jest.advanceTimersByTime(REST_SETTLE_MS / 2);
    holdAudioSession(true);
    expect(isHoldingAudioSession()).toBe(true);
    expect(made[2].play).toHaveBeenCalledTimes(1);
    jest.advanceTimersByTime(REST_SETTLE_MS);
    expect(made[0].release).toHaveBeenCalledTimes(1);
    expect(made[2].release).not.toHaveBeenCalled();
    expect(made[2].pause).not.toHaveBeenCalled();
  });

  test('a song being loaded is not a pause: called off in time, nothing is touched', () => {
    const { holdAudioSession, restSoon, isHoldingAudioSession, PAUSE_SETTLE_MS } = load();
    holdAudioSession(true);
    const callOff = restSoon();
    jest.advanceTimersByTime(PAUSE_SETTLE_MS - 1);
    callOff();
    jest.advanceTimersByTime(PAUSE_SETTLE_MS * 4);
    expect(isHoldingAudioSession()).toBe(true);
    expect(mockCreate).toHaveBeenCalledTimes(2);
  });

  test('one that lasts is a pause, and puts the card back', () => {
    const { holdAudioSession, restSoon, isHoldingAudioSession, PAUSE_SETTLE_MS, REST_SETTLE_MS } = load();
    const mend = jest.fn();
    holdAudioSession(true);
    restSoon(mend);
    jest.advanceTimersByTime(PAUSE_SETTLE_MS + REST_SETTLE_MS);
    expect(isHoldingAudioSession()).toBe(false);
    expect(made[0].release).toHaveBeenCalledTimes(1);
    expect(mend).toHaveBeenCalledTimes(1);
  });

  test('resting twice frees once; resting unheld does nothing', () => {
    const { holdAudioSession, restAudioSession } = load();
    restAudioSession();
    expect(mockCreate).not.toHaveBeenCalled();
    holdAudioSession(true);
    restAudioSession();
    restAudioSession();
    jest.runOnlyPendingTimers();
    expect(mockCreate).toHaveBeenCalledTimes(4);
    expect(made[0].release).toHaveBeenCalledTimes(1);
  });

  test('a player that cannot be freed is paused instead, and nothing throws', () => {
    const { holdAudioSession, restAudioSession, REST_SETTLE_MS } = load();
    holdAudioSession(true);
    made[0].release.mockImplementation(() => { throw new Error('gone'); });
    restAudioSession(() => { throw new Error('no card'); });
    expect(() => jest.advanceTimersByTime(REST_SETTLE_MS * 4)).not.toThrow();
    expect(made[0].pause).toHaveBeenCalledTimes(1);
    expect(made[1].release).toHaveBeenCalledTimes(1);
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
