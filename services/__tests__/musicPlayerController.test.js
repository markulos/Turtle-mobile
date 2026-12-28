import { createMusicPlayerController } from '../musicPlayerController';

function makeAdapter(overrides = {}) {
  return {
    setup: jest.fn().mockResolvedValue(undefined),
    setQueue: jest.fn().mockResolvedValue(undefined),
    play: jest.fn().mockResolvedValue(undefined),
    pause: jest.fn().mockResolvedValue(undefined),
    previous: jest.fn().mockResolvedValue(undefined),
    next: jest.fn().mockResolvedValue(undefined),
    seekTo: jest.fn().mockResolvedValue(undefined),
    clear: jest.fn().mockResolvedValue(undefined),
    setNextEnabled: jest.fn().mockResolvedValue(undefined),
    setRepeatMode: jest.fn().mockResolvedValue(undefined),
    setShuffle: jest.fn().mockResolvedValue(undefined),
    updateMetadata: jest.fn().mockResolvedValue(undefined),
    ...overrides,
  };
}

describe('musicPlayerController', () => {
  test('deduplicates concurrent native setup', async () => {
    const adapter = makeAdapter();
    const controller = createMusicPlayerController(adapter);

    await Promise.all([controller.ensureReady(), controller.ensureReady()]);

    expect(adapter.setup).toHaveBeenCalledTimes(1);
    expect(controller.isReady()).toBe(true);
  });

  test('allows setup to retry after a setup failure', async () => {
    const adapter = makeAdapter({
      setup: jest
        .fn()
        .mockRejectedValueOnce(new Error('native unavailable'))
        .mockResolvedValueOnce(undefined),
    });
    const controller = createMusicPlayerController(adapter);

    await expect(controller.ensureReady()).rejects.toThrow('native unavailable');
    await expect(controller.ensureReady()).resolves.toBeUndefined();
    expect(adapter.setup).toHaveBeenCalledTimes(2);
  });

  test('sets a validated queue at the selected index before playing', async () => {
    const adapter = makeAdapter();
    const controller = createMusicPlayerController(adapter);
    const items = [{ mediaId: 'a', url: 'https://example/a.mp3' }];

    await controller.playQueue(items, 0);

    expect(adapter.setQueue).toHaveBeenCalledWith(items, 0);
    expect(adapter.play).toHaveBeenCalledTimes(1);
    expect(adapter.setQueue.mock.invocationCallOrder[0]).toBeLessThan(
      adapter.play.mock.invocationCallOrder[0]
    );
  });

  test('rejects an invalid queue before touching the active native queue', async () => {
    const adapter = makeAdapter();
    const controller = createMusicPlayerController(adapter);

    await expect(controller.playQueue([], 0)).rejects.toThrow('Music queue is empty');
    expect(adapter.setQueue).not.toHaveBeenCalled();
  });

  test('routes transport, seek, and clear commands through the adapter', async () => {
    const adapter = makeAdapter();
    const controller = createMusicPlayerController(adapter);
    await controller.playQueue([{ mediaId: 'one' }, { mediaId: 'two' }], 0);
    adapter.play.mockClear();

    await controller.togglePlayback(true);
    await controller.togglePlayback(false);
    await controller.previous();
    await controller.next();
    await controller.seekTo(12.5);
    await controller.clear();

    expect(adapter.pause).toHaveBeenCalledTimes(2);
    expect(adapter.play).toHaveBeenCalledTimes(1);
    expect(adapter.previous).toHaveBeenCalledTimes(1);
    expect(adapter.next).toHaveBeenCalledTimes(1);
    expect(adapter.seekTo).toHaveBeenCalledWith(12.5);
    expect(adapter.clear).toHaveBeenCalledTimes(1);
  });

  test('disables native Next for an initial final item and makes Next harmless', async () => {
    const adapter = makeAdapter();
    const controller = createMusicPlayerController(adapter);

    await controller.playQueue([{ mediaId: 'only' }], 0);
    await controller.next();

    expect(adapter.setNextEnabled).toHaveBeenLastCalledWith(false);
    expect(adapter.next).not.toHaveBeenCalled();
  });

  test('disables Next after automatic advance reaches the final item', async () => {
    const adapter = makeAdapter();
    const controller = createMusicPlayerController(adapter);
    await controller.playQueue([{ mediaId: 'one' }, { mediaId: 'two' }], 0);

    await controller.handleActiveIndexChanged(1);

    expect(adapter.setNextEnabled).toHaveBeenLastCalledWith(false);
  });

  test('re-enables Next after moving previous from the final item', async () => {
    const adapter = makeAdapter();
    const controller = createMusicPlayerController(adapter);
    await controller.playQueue([{ mediaId: 'one' }, { mediaId: 'two' }], 1);

    await controller.previous();

    expect(adapter.previous).toHaveBeenCalledTimes(1);
    expect(adapter.setNextEnabled).toHaveBeenLastCalledWith(true);
  });

  test('recomputes native Next when the queue is replaced', async () => {
    const adapter = makeAdapter();
    const controller = createMusicPlayerController(adapter);

    await controller.playQueue([{ mediaId: 'only' }], 0);
    await controller.playQueue([{ mediaId: 'one' }, { mediaId: 'two' }], 0);

    expect(adapter.setNextEnabled.mock.calls.map(([enabled]) => enabled)).toEqual([false, true]);
  });
});

test('exposes the complete controller contract', () => {
  const controller = createMusicPlayerController(makeAdapter());
  expect(Object.keys(controller).sort()).toEqual(
    [
      'clear',
      'ensureReady',
      'handleActiveIndexChanged',
      'isReady',
      'next',
      // The two halves of the transport as well as the toggle: a press on the
      // lock screen arrives already decided as one or the other.
      'pause',
      'play',
      'playQueue',
      'previous',
      'renameInQueue',
      'seekTo',
      // How the queue plays — repeat all / one / off and shuffle, pushed down
      // to the native player so the lock screen gets them too.
      'setPlayMode',
      'togglePlayback',
    ].sort()
  );
});

describe('renaming a track that is PLAYING', () => {
  // The queue is handed to the player once, when playback starts, and nothing
  // rebuilds it afterwards — so a rename updated every list in the app and
  // left the lock screen, Control Centre and the car showing the name the
  // track had when you pressed play.
  const QUEUE = [
    { mediaId: 'a', url: 'http://p/a.m4a', title: 'First' },
    { mediaId: 'b', url: 'http://p/b.m4a', title: 'Second' },
  ];

  test('moves the name on the lock screen, by index, without touching playback', async () => {
    const adapter = makeAdapter();
    const controller = createMusicPlayerController(adapter);
    await controller.playQueue(QUEUE, 0);
    adapter.play.mockClear();
    adapter.setQueue.mockClear();

    await expect(controller.renameInQueue('b', 'Second, renamed')).resolves.toBe(true);

    expect(adapter.updateMetadata).toHaveBeenCalledWith(1, { title: 'Second, renamed' });
    // Not a rebuild and not a restart: the point of updateMetadata is that the
    // audio keeps playing through it.
    expect(adapter.setQueue).not.toHaveBeenCalled();
    expect(adapter.play).not.toHaveBeenCalled();
  });

  test('a track that is not in the queue is a no-op, not an error', async () => {
    // The common case: you usually rename something you are not listening to.
    const adapter = makeAdapter();
    const controller = createMusicPlayerController(adapter);
    await controller.playQueue(QUEUE, 0);

    await expect(controller.renameInQueue('not-queued', 'Whatever')).resolves.toBe(false);
    expect(adapter.updateMetadata).not.toHaveBeenCalled();
  });

  test('ignores an empty name rather than blanking the lock screen', async () => {
    const adapter = makeAdapter();
    const controller = createMusicPlayerController(adapter);
    await controller.playQueue(QUEUE, 0);

    await expect(controller.renameInQueue('a', '')).resolves.toBe(false);
    await expect(controller.renameInQueue('', 'Name')).resolves.toBe(false);
    expect(adapter.updateMetadata).not.toHaveBeenCalled();
  });

  test('degrades on a player that cannot update metadata', async () => {
    const adapter = makeAdapter({ updateMetadata: undefined });
    const controller = createMusicPlayerController(adapter);
    await controller.playQueue(QUEUE, 0);

    await expect(controller.renameInQueue('a', 'Renamed')).resolves.toBe(false);
  });

  test('follows the queue it was last given', async () => {
    // Play something else and the indices move; the rename has to find the
    // track in the CURRENT queue or write the wrong row's name.
    const adapter = makeAdapter();
    const controller = createMusicPlayerController(adapter);
    await controller.playQueue(QUEUE, 0);
    await controller.playQueue([{ mediaId: 'z' }, { mediaId: 'b' }, { mediaId: 'a' }], 0);

    await controller.renameInQueue('a', 'Moved');
    expect(adapter.updateMetadata).toHaveBeenCalledWith(2, { title: 'Moved' });
  });
});

/**
 * ── HOW THE QUEUE PLAYS ───────────────────────────────────────────────────
 *
 * Mark, 2026-12-28: "an option for replay all or replay one and shuffle."
 *
 * The mode itself is the native player's — these pin the two decisions that
 * are NOT, both of which are about the lock screen's next key: whether it is
 * live, and whether a press on it is forwarded. Getting either wrong is a
 * dead key on a queue that can plainly go on, or a live key that does nothing.
 */
describe('repeat and shuffle', () => {
  const twoTracks = [{ mediaId: 'a' }, { mediaId: 'b' }];

  test('is handed to the player as soon as it is set up, not before', async () => {
    const adapter = makeAdapter();
    const controller = createMusicPlayerController(adapter);

    // Pressed with nothing playing: remembered, and the player is left alone.
    // Setting it up here would be taking the audio session for a button press.
    await controller.setPlayMode({ repeat: 'all', shuffle: true });
    expect(adapter.setup).not.toHaveBeenCalled();
    expect(adapter.setRepeatMode).not.toHaveBeenCalled();

    await controller.playQueue(twoTracks, 0);
    expect(adapter.setRepeatMode).toHaveBeenCalledWith('all');
    expect(adapter.setShuffle).toHaveBeenCalledWith(true);
  });

  test('a press on a running player reaches it at once', async () => {
    const adapter = makeAdapter();
    const controller = createMusicPlayerController(adapter);
    await controller.playQueue(twoTracks, 0);
    adapter.setRepeatMode.mockClear();

    await controller.setPlayMode({ repeat: 'one', shuffle: false });
    expect(adapter.setRepeatMode).toHaveBeenCalledWith('one');
    expect(adapter.setShuffle).toHaveBeenLastCalledWith(false);
  });

  test('a mode that makes no sense is the default, never passed on as it came', async () => {
    const adapter = makeAdapter();
    const controller = createMusicPlayerController(adapter);
    await controller.playQueue(twoTracks, 0);
    adapter.setRepeatMode.mockClear();

    await controller.setPlayMode({ repeat: 'sometimes', shuffle: 'yes' });
    expect(adapter.setRepeatMode).toHaveBeenCalledWith('off');
    // A boolean or nothing: only `true` is on. Anything else stored under that
    // name is a value this app did not write, and guessing at it would turn
    // shuffle on for somebody who never asked for it.
    expect(adapter.setShuffle).toHaveBeenLastCalledWith(false);
  });

  test('REPEAT ALL keeps the next key live on the last track, and the press works', async () => {
    const adapter = makeAdapter();
    const controller = createMusicPlayerController(adapter);
    await controller.playQueue(twoTracks, 1); // the final item
    expect(adapter.setNextEnabled).toHaveBeenLastCalledWith(false);

    await controller.setPlayMode({ repeat: 'all', shuffle: false });
    expect(adapter.setNextEnabled).toHaveBeenLastCalledWith(true);
    await controller.next();
    expect(adapter.next).toHaveBeenCalledTimes(1);
  });

  test('SHUFFLE keeps it live too — the order is the player’s, not ours', async () => {
    const adapter = makeAdapter();
    const controller = createMusicPlayerController(adapter);
    await controller.playQueue(twoTracks, 1);

    await controller.setPlayMode({ repeat: 'off', shuffle: true });
    expect(adapter.setNextEnabled).toHaveBeenLastCalledWith(true);
    await controller.next();
    expect(adapter.next).toHaveBeenCalledTimes(1);
    // …and the index is NOT guessed forward: where a shuffled queue goes is
    // only known once the player says so (handleActiveIndexChanged).
    expect(adapter.setNextEnabled).toHaveBeenLastCalledWith(true);
  });

  test('REPEAT ONE is not a reason to advance: it loops what ends on its own', async () => {
    // The press means "the next one"; the mode means "this one again when it
    // runs out". The web player's nextIndex draws the same line.
    const adapter = makeAdapter();
    const controller = createMusicPlayerController(adapter);
    await controller.playQueue(twoTracks, 1);

    await controller.setPlayMode({ repeat: 'one', shuffle: false });
    expect(adapter.setNextEnabled).toHaveBeenLastCalledWith(false);
    await controller.next();
    expect(adapter.next).not.toHaveBeenCalled();
  });

  test('an empty player has nothing to advance through, whatever the mode', async () => {
    const adapter = makeAdapter();
    const controller = createMusicPlayerController(adapter);
    await controller.setPlayMode({ repeat: 'all', shuffle: true });
    await controller.ensureReady();

    expect(adapter.setNextEnabled).not.toHaveBeenCalledWith(true);
    await controller.next();
    expect(adapter.next).not.toHaveBeenCalled();
  });

  test('a player with no mode support is not broken by one', async () => {
    // Every other adapter capability is optional here; this one is too.
    const adapter = makeAdapter({ setRepeatMode: undefined, setShuffle: undefined });
    const controller = createMusicPlayerController(adapter);
    await controller.setPlayMode({ repeat: 'all', shuffle: true });
    await expect(controller.playQueue(twoTracks, 0)).resolves.toBeUndefined();
  });

  test('…nor by one that REFUSES it — the music matters more than the mode', async () => {
    // An app binary older than the JS driving it is exactly what an
    // over-the-air update can produce, and a toggle must never be the reason
    // there is no music at all.
    const adapter = makeAdapter({
      setRepeatMode: jest.fn().mockRejectedValue(new Error('unrecognized selector')),
    });
    const controller = createMusicPlayerController(adapter);
    await controller.setPlayMode({ repeat: 'all', shuffle: false });

    await expect(controller.playQueue(twoTracks, 0)).resolves.toBeUndefined();
    expect(adapter.play).toHaveBeenCalledTimes(1);
    // …and a press after that still reaches the player rather than throwing.
    await expect(controller.setPlayMode({ repeat: 'one', shuffle: true })).resolves.toBe(true);
  });
});
