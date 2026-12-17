jest.mock('@rntp/player', () => {
  const player = {
    setupPlayer: jest.fn().mockResolvedValue(undefined),
    setCommands: jest.fn().mockResolvedValue(undefined),
    setMediaItems: jest.fn().mockResolvedValue(undefined),
    play: jest.fn().mockResolvedValue(undefined),
    pause: jest.fn().mockResolvedValue(undefined),
    skipToPrevious: jest.fn().mockResolvedValue(undefined),
    skipToNext: jest.fn().mockResolvedValue(undefined),
    seekTo: jest.fn().mockResolvedValue(undefined),
    clear: jest.fn().mockResolvedValue(undefined),
    retry: jest.fn(),
    getProgress: jest.fn(() => ({ position: 0, duration: 0, buffered: 0 })),
    isPlaying: jest.fn(() => false),
    getPlaybackState: jest.fn(() => 'ready'),
    addEventListener: jest.fn(() => ({ remove: jest.fn() })),
    registerBackgroundEventHandler: jest.fn(),
  };
  return {
    __esModule: true,
    default: player,
    Event: {
      MediaItemTransition: 'event.media-item-transition',
      RemoteNext: 'event.remote-next',
      RemotePlay: 'event.remote-play',
      RemotePause: 'event.remote-pause',
      PlaybackError: 'event.playback-error',
      PlaybackStateChanged: 'event.playback-state-changed',
    },
    PlaybackState: {
      Idle: 'idle',
      Ready: 'ready',
      Buffering: 'buffering',
      Ended: 'ended',
      Error: 'error',
    },
    PlayerCommand: {
      Previous: 'previous',
      PlayPause: 'playPause',
      Next: 'next',
      Seek: 'seek',
    },
  };
});
/**
 * `mock`-prefixed on purpose: jest's babel plugin refuses any other
 * out-of-scope identifier inside a module factory, and read through a getter
 * so a test can change the platform after the module is mocked.
 */
let mockPlatformOS = 'android';
jest.mock('react-native', () => ({
  Platform: { get OS() { return mockPlatformOS; } },
}));

/**
 * The most recently loaded resume ladder, so it can be switched off.
 *
 * It runs on REAL timers here (the ladder's own tests inject a clock), and
 * anything of its left running holds the node event loop open — which hangs
 * the suite rather than failing it. There are TWO of those and `cancel()`
 * stops only one: the ladder itself, for its full two minutes. The other is
 * the position sampler, an interval started by any loaded state and stopped
 * only by `idle` or `ended` — so it is told the player went idle first.
 */
let liveResume = null;
afterEach(() => {
  liveResume?.noteStateChange('idle');
  liveResume?.cancel();
  liveResume = null;
  mockPlatformOS = 'android';
});

const loadService = () => {
  jest.resetModules();
  const playerModule = require('@rntp/player');
  const serviceModule = require('../musicPlayerService');
  liveResume = serviceModule.musicAutoResume;
  return {
    TrackPlayer: playerModule.default,
    Event: playerModule.Event,
    musicPlayerService: serviceModule.musicPlayerService,
    musicAutoResume: serviceModule.musicAutoResume,
    onPlaybackInterrupted: serviceModule.onPlaybackInterrupted,
  };
};

describe('musicPlayerService native controls', () => {
  test('retries command registration without initializing the native player twice', async () => {
    const { TrackPlayer, musicPlayerService } = loadService();
    TrackPlayer.setCommands
      .mockRejectedValueOnce(new Error('command registration unavailable'))
      .mockResolvedValueOnce(undefined);

    await expect(musicPlayerService.ensureReady()).rejects.toThrow(
      'command registration unavailable'
    );
    await expect(musicPlayerService.ensureReady()).resolves.toBeUndefined();

    expect(TrackPlayer.setupPlayer).toHaveBeenCalledTimes(1);
    expect(TrackPlayer.setCommands).toHaveBeenCalledTimes(2);
  });

  test('removes Next when a queue starts on its final item', async () => {
    const { TrackPlayer, musicPlayerService } = loadService();

    await musicPlayerService.playQueue([{ mediaId: 'only' }], 0);

    expect(TrackPlayer.setCommands).toHaveBeenLastCalledWith({
      capabilities: ['previous', 'playPause', 'seek'],
      handling: 'hybrid',
      perCommandHandling: { playPause: 'js' },
    });
  });

  test('updates Next when native automatic playback advances to the final item', async () => {
    const { TrackPlayer, Event, musicPlayerService } = loadService();
    await musicPlayerService.playQueue([{ mediaId: 'one' }, { mediaId: 'two' }], 0);
    const transition = TrackPlayer.addEventListener.mock.calls.find(
      ([event]) => event === Event.MediaItemTransition
    )[1];

    await transition({ index: 1, item: { mediaId: 'two' } });

    expect(TrackPlayer.setCommands).toHaveBeenLastCalledWith({
      capabilities: ['previous', 'playPause', 'seek'],
      handling: 'hybrid',
      perCommandHandling: { playPause: 'js' },
    });
  });

  test('handles final-item transitions in the Android background service', async () => {
    const { TrackPlayer, Event, musicPlayerService } = loadService();
    await musicPlayerService.playQueue([{ mediaId: 'one' }, { mediaId: 'two' }], 0);
    const backgroundHandler = TrackPlayer.registerBackgroundEventHandler.mock.calls[0][0]();

    await backgroundHandler({ type: Event.MediaItemTransition, index: 1, item: { mediaId: 'two' } });

    expect(TrackPlayer.setCommands).toHaveBeenLastCalledWith({
      capabilities: ['previous', 'playPause', 'seek'],
      handling: 'hybrid',
      perCommandHandling: { playPause: 'js' },
    });
  });

  test('makes a stale background Remote Next harmless at the final item', async () => {
    const { TrackPlayer, Event, musicPlayerService } = loadService();
    await musicPlayerService.playQueue([{ mediaId: 'only' }], 0);
    const backgroundHandler = TrackPlayer.registerBackgroundEventHandler.mock.calls[0][0]();

    await backgroundHandler({ type: Event.RemoteNext });

    expect(TrackPlayer.skipToNext).not.toHaveBeenCalled();
  });
});

describe('background playback survives a blip', () => {
  /**
   * Mark, 2026-11-18: background music "stops playing after a few minutes".
   * The cause was here: this module subscribed to exactly two events, so the
   * player's own `PlaybackError` — the thing that says playback has stopped
   * and can be retried — was never heard by anyone.
   */
  test('IT LISTENS FOR THE FAILURE, which is what it never used to do', () => {
    const { TrackPlayer, Event } = loadService();
    const subscribed = TrackPlayer.addEventListener.mock.calls.map(([event]) => event);
    expect(subscribed).toContain(Event.PlaybackError);
    expect(subscribed).toContain(Event.PlaybackStateChanged);
    // …and nothing is registered against an undefined event, which is what a
    // renamed constant would silently become.
    expect(subscribed.every(Boolean)).toBe(true);
  });

  test('a network error re-prepares the item and plays it again', async () => {
    const { TrackPlayer, Event } = loadService();
    const onError = TrackPlayer.addEventListener.mock.calls.find(
      ([event]) => event === Event.PlaybackError
    )[1];

    onError({ code: 'network', message: 'The request timed out' });

    expect(TrackPlayer.retry).toHaveBeenCalledTimes(1);
    expect(TrackPlayer.play).toHaveBeenCalledTimes(1);
  });

  test('…ON ANDROID TOO, where the handler runs with no app in front of it', async () => {
    // The platform where the event arrives in a headless task — and the only
    // one where "the app is closed" can mean the process is not even up.
    const { TrackPlayer, Event } = loadService();
    const backgroundHandler = TrackPlayer.registerBackgroundEventHandler.mock.calls[0][0]();

    await backgroundHandler({ type: Event.PlaybackError, code: 'network', message: 'lost' });

    expect(TrackPlayer.retry).toHaveBeenCalledTimes(1);
  });

  test('the transport bar is TOLD, so the silence has a reason on it', () => {
    const { TrackPlayer, Event, onPlaybackInterrupted } = loadService();
    const seen = [];
    const unsubscribe = onPlaybackInterrupted((info) => seen.push(info));
    // Subscribing reports the state as it already is — a bar that mounts
    // after the failure has to show it.
    expect(seen).toEqual([null]);

    const onError = TrackPlayer.addEventListener.mock.calls.find(
      ([event]) => event === Event.PlaybackError
    )[1];
    onError({ code: 'network', message: 'lost' });
    expect(seen[1]).toMatchObject({ code: 'network', exhausted: false });

    unsubscribe();
    onError({ code: 'source', message: 'gone' });
    expect(seen).toHaveLength(2);
  });

  test('PAUSE CANCELS IT — nothing may start the music after a deliberate stop', async () => {
    const { TrackPlayer, Event, musicPlayerService, musicAutoResume } = loadService();
    await musicPlayerService.playQueue([{ mediaId: 'one' }], 0);
    const onError = TrackPlayer.addEventListener.mock.calls.find(
      ([event]) => event === Event.PlaybackError
    )[1];
    onError({ code: 'network', message: 'lost' });
    expect(musicAutoResume.isRecovering()).toBe(true);

    await musicPlayerService.togglePlayback(true);   // the user pressed pause

    expect(TrackPlayer.pause).toHaveBeenCalled();
    expect(musicAutoResume.isRecovering()).toBe(false);
  });

  test('a new queue starts with no memory of where the last track was', async () => {
    const { TrackPlayer, musicPlayerService, musicAutoResume } = loadService();
    musicAutoResume.noteSeek(120);
    await musicPlayerService.playQueue([{ mediaId: 'one' }], 0);
    expect(musicAutoResume.position()).toBe(0);
    expect(TrackPlayer.setMediaItems).toHaveBeenCalled();
  });

  test('a user seek is where a resume goes back to', async () => {
    const { musicPlayerService, musicAutoResume } = loadService();
    await musicPlayerService.playQueue([{ mediaId: 'one' }], 0);
    await musicPlayerService.seekTo(64);
    expect(musicAutoResume.position()).toBe(64);
  });
});

/**
 * Mark, 2026-12-17: "when out of the app the music controller on press of play
 * goes back to pause right away on its own without ever playing anything."
 *
 * The press used to be answered entirely inside the player — one bare
 * `play()`, no event to this app — and there are two states a bare play cannot
 * get out of, both reachable only while nobody is watching: a queue that
 * played out (`ended`, AVPlayer parked at the end of its item) and an item the
 * network killed in a pocket (`error`, curable only by `retry`). The player
 * refuses to leave either state on a paused report, so the card's button sprang
 * straight back with no sound, for ever.
 */
describe('the play button outside the app', () => {
  const pressRemote = (TrackPlayer, Event, type) => {
    const handler = TrackPlayer.addEventListener.mock.calls.find(
      ([event]) => event === type
    );
    expect(handler).toBeDefined();
    return handler[1]({ type });
  };

  test('THE PRESS REACHES THIS APP AT ALL, which is the whole fix', async () => {
    const { TrackPlayer, Event, musicPlayerService } = loadService();
    await musicPlayerService.ensureReady();

    // Play/pause is ours; everything else stays native, because each of the
    // others is one unambiguous move that should not wait on a JS runtime.
    expect(TrackPlayer.setCommands).toHaveBeenLastCalledWith(
      expect.objectContaining({
        handling: 'hybrid',
        perCommandHandling: { playPause: 'js' },
      })
    );
    const subscribed = TrackPlayer.addEventListener.mock.calls.map(([event]) => event);
    expect(subscribed).toContain(Event.RemotePlay);
    expect(subscribed).toContain(Event.RemotePause);
    expect(subscribed.every(Boolean)).toBe(true);
  });

  test('a queue that played out is seeked back before it is played', async () => {
    const { TrackPlayer, Event, musicPlayerService } = loadService();
    await musicPlayerService.playQueue([{ mediaId: 'one' }], 0);
    TrackPlayer.play.mockClear();
    TrackPlayer.seekTo.mockClear();
    TrackPlayer.getPlaybackState.mockReturnValue('ended');

    await pressRemote(TrackPlayer, Event, Event.RemotePlay);

    // The seek is the point: play() on an item at its end does nothing.
    expect(TrackPlayer.seekTo).toHaveBeenCalledWith(0);
    expect(TrackPlayer.play).toHaveBeenCalledTimes(1);
    expect(TrackPlayer.seekTo.mock.invocationCallOrder[0]).toBeLessThan(
      TrackPlayer.play.mock.invocationCallOrder[0]
    );
  });

  test('an item the network killed is RE-PREPARED, not played at again', async () => {
    const { TrackPlayer, Event, musicPlayerService } = loadService();
    await musicPlayerService.playQueue([{ mediaId: 'one' }], 0);
    TrackPlayer.retry.mockClear();
    TrackPlayer.getPlaybackState.mockReturnValue('error');

    await pressRemote(TrackPlayer, Event, Event.RemotePlay);

    // retry() is the only thing that re-prepares a failed item; the ladder is
    // where it lives, so the press also gets the reconnecting sentence.
    expect(TrackPlayer.retry).toHaveBeenCalledTimes(1);
  });

  test('a healthy paused player just plays, with nothing moved', async () => {
    const { TrackPlayer, Event, musicPlayerService } = loadService();
    await musicPlayerService.playQueue([{ mediaId: 'one' }], 0);
    TrackPlayer.play.mockClear();
    TrackPlayer.seekTo.mockClear();
    TrackPlayer.retry.mockClear();

    await pressRemote(TrackPlayer, Event, Event.RemotePlay);

    expect(TrackPlayer.play).toHaveBeenCalledTimes(1);
    expect(TrackPlayer.seekTo).not.toHaveBeenCalled();
    expect(TrackPlayer.retry).not.toHaveBeenCalled();
  });

  test('A LOCK-SCREEN PAUSE CANCELS THE LADDER — it could not reach it before', async () => {
    const { TrackPlayer, Event, musicPlayerService, musicAutoResume } = loadService();
    await musicPlayerService.playQueue([{ mediaId: 'one' }], 0);
    const onError = TrackPlayer.addEventListener.mock.calls.find(
      ([event]) => event === Event.PlaybackError
    )[1];
    onError({ code: 'network', message: 'lost' });
    expect(musicAutoResume.isRecovering()).toBe(true);

    await pressRemote(TrackPlayer, Event, Event.RemotePause);

    // Otherwise a pending rung starts the music again seconds after somebody
    // silenced it from the one control they had.
    expect(TrackPlayer.pause).toHaveBeenCalled();
    expect(musicAutoResume.isRecovering()).toBe(false);
  });

  test('a queue just handed over is played plainly, whatever the bridge says', async () => {
    // getPlaybackState is a blocking-synchronous read on the JS thread while
    // setMediaItems is queued to the main one, so for an instant it still
    // answers with the LAST queue's failure. Mending on that would re-prepare
    // a track nobody is listening to and say "reconnecting" over a new one.
    const { TrackPlayer, musicPlayerService } = loadService();
    TrackPlayer.getPlaybackState.mockReturnValue('error');

    await musicPlayerService.playQueue([{ mediaId: 'fresh' }], 0);

    expect(TrackPlayer.play).toHaveBeenCalledTimes(1);
    expect(TrackPlayer.retry).not.toHaveBeenCalled();
  });

  test('…and the next press after that one does mend it', async () => {
    const { TrackPlayer, Event, musicPlayerService } = loadService();
    await musicPlayerService.playQueue([{ mediaId: 'fresh' }], 0);
    TrackPlayer.getPlaybackState.mockReturnValue('error');

    await pressRemote(TrackPlayer, Event, Event.RemotePlay);

    expect(TrackPlayer.retry).toHaveBeenCalledTimes(1);
  });

  test('a queue ending rewinds itself on iOS, so a cold press still plays', () => {
    // Done while the audio that just stopped still has this runtime awake: ten
    // minutes later the app can be suspended and the press is answered by the
    // player alone, which needs the playhead already somewhere play() works.
    mockPlatformOS = 'ios';
    const { TrackPlayer, Event } = loadService();
    const onState = TrackPlayer.addEventListener.mock.calls.find(
      ([event]) => event === Event.PlaybackStateChanged
    )[1];

    onState({ state: 'ended' });

    expect(TrackPlayer.seekTo).toHaveBeenCalledWith(0);
  });

  test('…and leaves Android alone, where Media3 does it for the button', () => {
    const { TrackPlayer, Event } = loadService();
    const onState = TrackPlayer.addEventListener.mock.calls.find(
      ([event]) => event === Event.PlaybackStateChanged
    )[1];

    onState({ state: 'ended' });

    // A seek there while play intent is still set would start the music
    // instead of waiting to be asked.
    expect(TrackPlayer.seekTo).not.toHaveBeenCalled();
  });

  test('a state that is not an ending moves nothing', () => {
    mockPlatformOS = 'ios';
    const { TrackPlayer, Event } = loadService();
    const onState = TrackPlayer.addEventListener.mock.calls.find(
      ([event]) => event === Event.PlaybackStateChanged
    )[1];

    onState({ state: 'ready' });
    onState({ state: 'buffering' });

    expect(TrackPlayer.seekTo).not.toHaveBeenCalled();
  });
});

test('the pond owns the name — the stream may not overwrite it', async () => {
  // The lock screen is the one surface the user cannot correct from. A file's
  // embedded tag replacing the name they just typed is the bug this closes;
  // radio is the only case the default is built for, and the vault plays
  // files.
  const { TrackPlayer, musicPlayerService } = loadService();
  await musicPlayerService.ensureReady();
  const [config] = TrackPlayer.setupPlayer.mock.calls[0];
  expect(config.autoUpdateMetadataFromStream).toBe(false);
});
