jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'));

import React from 'react';
import { AppState, Button, Text, View } from 'react-native';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import { MusicPlayerProvider, useMusicPlayer, useMusicProgress } from '../MusicPlayerContext';
import { musicPlayerService } from '../../services/musicPlayerService';
import { RESOLVE_CEILING, preparingPercent } from '../../services/preparingProgress';

const mockApiGet = jest.fn();
const mockServer = {
  api: { get: mockApiGet },
  getBaseUrl: () => 'https://pond.example/api',
  getMediaBaseUrl: () => 'https://pond.example',
};
let mockAuthenticated = true;
let mockActiveTrack = null;
let mockPlaying = false;
/** Drives `preparing` — see the hook of the same name in the provider. */
let mockPlaybackState = 'ready';
let mockProgress = { position: 12, duration: 180, buffered: 12 };
/** How many times the provider has crossed to the native player to ask. */
let mockProgressReads = 0;
let mockMediaVersion = 0;
let mockAuth = {
  isAuthenticated: true,
  authIdentity: 'sub:account-a',
  authGeneration: 'generation-a',
};
let mockAppStateHandler;

function createDeferred() {
  let resolve;
  let reject;
  const promise = new Promise((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

jest.mock('../ServerContext', () => ({
  useServer: () => mockServer,
}));
jest.mock('../AuthContext', () => ({
  useAuth: () => ({
    ...mockAuth,
    isAuthenticated: mockAuthenticated,
  }),
}));
jest.mock('../DownloadsContext', () => ({
  useMediaVersion: () => ({ mediaVersion: mockMediaVersion }),
}));
/**
 * THE PACKAGE'S REAL SHAPE, which this mock got wrong for a fortnight.
 *
 * `getProgress` lives on the DEFAULT export and nowhere else (the index
 * re-exports the hooks and the enums by name, and the calls in audio.ts only
 * through `export default`). A mock that offered it as a named export made
 * `import { getProgress }` work in here and in nothing else: on a phone it was
 * undefined, every reading of the playhead threw into the provider's catch,
 * and the card sat at 0:00 for the whole of every track.
 *
 * So `__esModule` and `default`, the way services/__tests__ already mocks it.
 * A mock may be smaller than the real module; it may not be a different shape.
 */
jest.mock('@rntp/player', () => ({
  __esModule: true,
  default: {
    getProgress: () => {
      mockProgressReads += 1;
      return mockProgress;
    },
  },
  // The real enum, by value, so a mock state is the same string the provider
  // compares against.
  PlaybackState: { Idle: 'idle', Ready: 'ready', Buffering: 'buffering', Ended: 'ended', Error: 'error' },
  useActiveMediaItem: () => mockActiveTrack,
  useIsPlaying: () => mockPlaying,
  usePlaybackState: () => mockPlaybackState,
}));
/**
 * The interruption channel, in the test's hands.
 *
 * `mock`-prefixed because a jest.mock factory is hoisted above everything
 * else in the file and may only close over names that start with it.
 */
const mockInterruptionListeners = [];
const mockResumeNow = jest.fn();
/** Fire an interruption at the provider, the way the native event does. */
const mockInterrupt = (info) => {
  for (const listener of mockInterruptionListeners) listener(info);
};

/**
 * What the phone remembers about repeat and shuffle. `mock`-prefixed, the one
 * name a jest.mock factory may reach for; the array is what a test reads back
 * to see that a press was written down.
 */
let mockStoredPlayMode = { repeat: 'off', shuffle: false };
const mockWrotePlayMode = [];
jest.mock('../../services/musicPlayModeStore', () => ({
  readPlayMode: async () => mockStoredPlayMode,
  writePlayMode: async (mode) => { mockWrotePlayMode.push(mode); },
}));

jest.mock('../../services/musicPlayerService', () => ({
  republishCard: jest.fn(),
  musicPlayerService: {
    ensureReady: jest.fn().mockResolvedValue(undefined),
    playQueue: jest.fn().mockResolvedValue(undefined),
    togglePlayback: jest.fn().mockResolvedValue(undefined),
    previous: jest.fn().mockResolvedValue(undefined),
    next: jest.fn().mockResolvedValue(undefined),
    seekTo: jest.fn().mockResolvedValue(undefined),
    clear: jest.fn().mockResolvedValue(undefined),
    // Repeat / shuffle. The provider hands it down at launch, before anything
    // is playing, which is why a mock without it broke every test in the file.
    setPlayMode: jest.fn().mockResolvedValue(true),
  },
  // Called THROUGH a wrapper, not referenced directly: the factory runs while
  // this file's own const declarations are still in their dead zone, so
  // `resumeNow: mockResumeNow` captures nothing.
  musicAutoResume: { resumeNow: (...args) => mockResumeNow(...args) },
  onPlaybackInterrupted: (listener) => {
    mockInterruptionListeners.push(listener);
    listener(null);
    return () => {
      const at = mockInterruptionListeners.indexOf(listener);
      if (at >= 0) mockInterruptionListeners.splice(at, 1);
    };
  },
}));

/** Renders of a component that reads the PLAYER and not the playhead. */
let playerOnlyRenders = 0;
function PlayerOnly() {
  useMusicPlayer();
  playerOnlyRenders += 1;
  return null;
}

function Probe({ visible = true }) {
  const music = useMusicPlayer();
  const progress = useMusicProgress();
  if (!visible) return null;
  return (
    <View>
      <Text testID="count">{music.tracks.length}</Text>
      <Text testID="first-track">{music.tracks[0]?.id || ''}</Text>
      <Text testID="recordings">{music.recordings.map((t) => t.id).join(',')}</Text>
      <Text testID="error">{music.error || ''}</Text>
      <Text testID="setup-error">{music.setupError || ''}</Text>
      <Text testID="library-error">{music.libraryError || ''}</Text>
      <Text testID="loading">{String(music.loading)}</Text>
      <Text testID="ready">{String(music.ready)}</Text>
      <Text testID="position">{progress.position}</Text>
      <Text testID="preparing">{String(music.preparing)}</Text>
      <Text testID="preparing-pct">{String(music.preparingPct)}</Text>
      <Text testID="preparing-stalled">{String(music.preparingStalled)}</Text>
      <Text testID="repeat">{String(music.repeat)}</Text>
      <Text testID="shuffle">{String(music.shuffle)}</Text>
      <Button title="cycle-repeat" onPress={() => music.cycleRepeat()} />
      <Button title="toggle-shuffle" onPress={() => music.toggleShuffle()} />
      <Text testID="interrupted">{music.interrupted ? `${music.interrupted.code}:${music.interrupted.exhausted}` : ''}</Text>
      <Button title="resume" onPress={() => music.resumeInterrupted()} />
      <Button title="play-two" onPress={() => music.playMedia('two')} />
      <Button title="play-one" onPress={() => music.playMedia('one')} />
      <Button title="play-memo" onPress={() => music.playMedia('memo')} />
      <Button
        title="play-recordings"
        onPress={() => music.playRows(music.recordings, 'memo')}
      />
      <Button title="refresh" onPress={() => music.refreshLibrary()} />
      <Button title="toggle" onPress={() => music.togglePlayback()} />
      <Button title="previous" onPress={() => music.previous()} />
      <Button title="next" onPress={() => music.next()} />
      <Button title="seek" onPress={() => music.seekTo(60)} />
      <Button title="retry-setup" onPress={() => music.retrySetup()} />
    </View>
  );
}

describe('MusicPlayerProvider', () => {
  beforeEach(() => {
    mockAuthenticated = true;
    mockActiveTrack = null;
    mockPlaying = false;
    mockPlaybackState = 'ready';
    mockProgress = { position: 12, duration: 180, buffered: 12 };
    mockProgressReads = 0;
    playerOnlyRenders = 0;
    mockMediaVersion = 0;
    mockStoredPlayMode = { repeat: 'off', shuffle: false };
    mockWrotePlayMode.length = 0;
    mockInterruptionListeners.length = 0;
    mockResumeNow.mockClear();
    mockAuth = {
      isAuthenticated: true,
      authIdentity: 'sub:account-a',
      authGeneration: 'generation-a',
    };
    // Two things listen now — the provider (retry a failed setup) and the
    // playhead reader (stop while nobody is looking) — so a change of state
    // goes to every one of them, as it does on a phone.
    const appStateHandlers = [];
    mockAppStateHandler = (state) => appStateHandlers.forEach((handler) => handler(state));
    jest.clearAllMocks();
    jest.spyOn(AppState, 'addEventListener').mockImplementation((event, handler) => {
      if (event === 'change') appStateHandlers.push(handler);
      return { remove: jest.fn() };
    });
    musicPlayerService.ensureReady.mockResolvedValue(undefined);
    musicPlayerService.clear.mockResolvedValue(undefined);
    mockApiGet.mockResolvedValue({
      items: [
        { id: 'one', filename: 'one.mp3', rawUrl: '/media/one.mp3' },
        { id: 'two', filename: 'two.mp3', rawUrl: '/media/two.mp3' },
      ],
    });
  });

  /**
   * `preparing` is what the YouTube-preview rows and the transport bar read to
   * say "Finding the audio...". It has to mean "asked for, nothing audible
   * yet" and NOT "paused", or every pause at 0:00 would claim to be loading.
   */
  describe('preparing', () => {
    const mount = async () => render(
      <MusicPlayerProvider>
        <Probe />
      </MusicPlayerProvider>
    );

    test('is true while a loaded track is buffering and silent', async () => {
      mockActiveTrack = { mediaId: 'yt:abc' };
      mockPlaying = false;
      mockPlaybackState = 'buffering';
      const view = await mount();
      await waitFor(() => expect(view.getByTestId('preparing').props.children).toBe('true'));
    });

    test('is false for a track the user merely paused', async () => {
      // A paused track is Ready, not Buffering. This is the distinction the
      // whole flag rests on.
      mockActiveTrack = { mediaId: 'yt:abc' };
      mockPlaying = false;
      mockPlaybackState = 'ready';
      const view = await mount();
      await waitFor(() => expect(view.getByTestId('preparing').props.children).toBe('false'));
    });

    test('is false once audio is actually coming out', async () => {
      mockActiveTrack = { mediaId: 'yt:abc' };
      mockPlaying = true;
      mockPlaybackState = 'buffering';
      const view = await mount();
      await waitFor(() => expect(view.getByTestId('preparing').props.children).toBe('false'));
    });

    test('is false when nothing is loaded at all', async () => {
      mockActiveTrack = null;
      mockPlaying = false;
      mockPlaybackState = 'buffering';
      const view = await mount();
      await waitFor(() => expect(view.getByTestId('preparing').props.children).toBe('false'));
    });

    /**
     * …and how far along it is. The arithmetic is tested in
     * services/__tests__/preparingProgress.test.js; what matters here is that
     * the provider feeds it the right things and resets it per attempt.
     */
    describe('preparingPct', () => {
      const pct = (view) => Number(view.getByTestId('preparing-pct').props.children);

      test('climbs while the wait is still an estimate', async () => {
        mockActiveTrack = { mediaId: 'yt:abc' };
        mockPlaying = false;
        mockPlaybackState = 'buffering';
        // Nothing buffered ahead of where we are: the resolving half.
        mockProgress = { position: 0, duration: 0, buffered: 0 };
        const view = await mount();
        await waitFor(() => expect(pct(view)).toBeGreaterThan(0), { timeout: 3000 });
        const early = pct(view);
        await waitFor(() => expect(pct(view)).toBeGreaterThan(early), { timeout: 3000 });
      });

      test('reads the buffer the player has IN HAND, not its position', async () => {
        // `buffered` is absolute, so a track 12s in with 15s buffered has
        // three seconds in hand — which is what the number is about. Reading
        // it as fifteen would show a full ring the instant anything arrived.
        mockActiveTrack = { mediaId: 'yt:abc' };
        mockPlaying = false;
        mockPlaybackState = 'buffering';
        mockProgress = { position: 12, duration: 180, buffered: 13.5 };
        const view = await mount();
        await waitFor(() => expect(pct(view)).toBe(
          preparingPercent({ bufferedAheadSec: 1.5 }),
        ), { timeout: 3000 });
      });

      test('is nothing at all when nothing is being prepared', async () => {
        mockActiveTrack = { mediaId: 'yt:abc' };
        mockPlaying = true;
        mockPlaybackState = 'ready';
        const view = await mount();
        await waitFor(() => expect(pct(view)).toBe(0));
      });
    });

    /**
     * …and when it stops being a wait at all.
     *
     * Fake timers here and nowhere else in this file: the threshold is twenty
     * seconds, and the alternative is a test suite that really waits for it.
     * The provider reads Date.now() on the same tick as the interval, so both
     * have to come from the same fake clock to move together.
     */
    describe('preparingStalled', () => {
      const stalled = (view) => view.getByTestId('preparing-stalled').props.children;
      const pct = (view) => Number(view.getByTestId('preparing-pct').props.children);
      /** Run the provider's clock forward, letting its state settle. */
      const waitSeconds = async (seconds) => {
        await act(async () => { jest.advanceTimersByTime(seconds * 1000); });
      };

      beforeEach(() => { jest.useFakeTimers(); });
      afterEach(() => { jest.useRealTimers(); });

      test('turns true as the estimate reaches the ceiling, not later', async () => {
        // The reported bug: "it loads fast and then slows down and gets stuck
        // at 69%". 69 is the cap, and with no bytes it stays there for ever.
        //
        // Reported TWICE, because the first fix left the handover at 20s while
        // the number actually stops at ~9.2s. The screen Mark was describing
        // was the gap between the two, so what this test guards is that there
        // is no gap: by the time the number is pinned, the words have changed.
        mockActiveTrack = { mediaId: 'yt:abc' };
        mockPlaying = false;
        mockPlaybackState = 'buffering';
        mockProgress = { position: 0, duration: 0, buffered: 0 };
        const view = await mount();

        // A second before the cap the number is still climbing on its own, and
        // a moving number needs no sentence.
        await waitSeconds(9);
        expect(pct(view)).toBeLessThan(RESOLVE_CEILING - 1);
        expect(stalled(view)).toBe('false');

        await waitSeconds(1);
        expect(pct(view)).toBe(RESOLVE_CEILING - 1);
        expect(stalled(view)).toBe('true');
      });

      test('stays false for a slow buffer, because that one is really moving', async () => {
        mockActiveTrack = { mediaId: 'yt:abc' };
        mockPlaying = false;
        mockPlaybackState = 'buffering';
        // Bytes in hand: the measured half, which has a number of its own.
        mockProgress = { position: 0, duration: 600, buffered: 0.4 };
        const view = await mount();

        await waitSeconds(40);
        expect(stalled(view)).toBe('false');
        expect(pct(view)).toBeGreaterThanOrEqual(RESOLVE_CEILING);
      });

      test('clears when the next attempt starts, not when the last one ends', async () => {
        // Otherwise the sentence that asked for a tap is still on screen after
        // the tap, which reads as the retry having been ignored.
        mockActiveTrack = { mediaId: 'yt:abc' };
        mockPlaying = false;
        mockPlaybackState = 'buffering';
        mockProgress = { position: 0, duration: 0, buffered: 0 };
        const view = await mount();
        await waitSeconds(21);
        expect(stalled(view)).toBe('true');

        // A different track is now the one being prepared — a fresh attempt.
        mockActiveTrack = { mediaId: 'yt:def' };
        await view.rerender(
          <MusicPlayerProvider>
            <Probe />
          </MusicPlayerProvider>
        );
        await waitSeconds(1);
        expect(stalled(view)).toBe('false');
        expect(pct(view)).toBeLessThan(RESOLVE_CEILING - 1);
      });
    });
  });

  test('keeps library state when the Music Vault consumer unmounts and remounts', async () => {
    const view = await render(
      <MusicPlayerProvider>
        <Probe />
      </MusicPlayerProvider>
    );
    await waitFor(() => expect(view.getByTestId('count').props.children).toBe(2));

    await view.rerender(
      <MusicPlayerProvider>
        <Probe visible={false} />
      </MusicPlayerProvider>
    );
    await view.rerender(
      <MusicPlayerProvider>
        <Probe />
      </MusicPlayerProvider>
    );

    expect(view.getByTestId('count').props.children).toBe(2);
    expect(mockApiGet).toHaveBeenCalledTimes(1);
  });

  test('builds and starts the shared queue at the selected media item', async () => {
    const view = await render(
      <MusicPlayerProvider>
        <Probe />
      </MusicPlayerProvider>
    );
    await waitFor(() => expect(view.getByTestId('count').props.children).toBe(2));

    await act(async () => {
      fireEvent.press(view.getByText('play-two'));
    });

    await waitFor(() =>
      expect(musicPlayerService.playQueue).toHaveBeenCalledWith(
        expect.arrayContaining([
          expect.objectContaining({ mediaId: 'one' }),
          expect.objectContaining({ mediaId: 'two' }),
        ]),
        1
      )
    );
  });

  test('clears native playback when authentication is lost', async () => {
    const view = await render(
      <MusicPlayerProvider>
        <Probe />
      </MusicPlayerProvider>
    );
    await waitFor(() => expect(musicPlayerService.ensureReady).toHaveBeenCalled());

    mockAuthenticated = false;
    await view.rerender(
      <MusicPlayerProvider>
        <Probe />
      </MusicPlayerProvider>
    );

    expect(musicPlayerService.clear).toHaveBeenCalledTimes(1);
  });

  test('keeps the last library when refresh fails', async () => {
    const view = await render(
      <MusicPlayerProvider>
        <Probe />
      </MusicPlayerProvider>
    );
    await waitFor(() => expect(view.getByTestId('count').props.children).toBe(2));
    mockApiGet.mockRejectedValueOnce(new Error('offline'));

    await act(async () => {
      fireEvent.press(view.getByText('refresh'));
    });
    await waitFor(() => expect(mockApiGet).toHaveBeenCalledTimes(2));
    expect(view.getByTestId('count').props.children).toBe(2);
  });

  test('does not restore Account A library when its request resolves after logout', async () => {
    const accountARequest = createDeferred();
    mockApiGet.mockImplementationOnce(() => accountARequest.promise);
    const view = await render(
      <MusicPlayerProvider>
        <Probe />
      </MusicPlayerProvider>
    );
    await waitFor(() => expect(mockApiGet).toHaveBeenCalledTimes(1));

    mockAuthenticated = false;
    await view.rerender(
      <MusicPlayerProvider>
        <Probe />
      </MusicPlayerProvider>
    );

    await act(async () => {
      accountARequest.resolve({
        items: [{ id: 'account-a', filename: 'a.mp3', rawUrl: '/media/a.mp3' }],
      });
    });

    expect(view.getByTestId('count').props.children).toBe(0);
    expect(view.getByTestId('error').props.children).toBe('');
    expect(view.getByTestId('loading').props.children).toBe('false');
  });

  test('does not let Account A overwrite Account B after a new session begins', async () => {
    const accountARequest = createDeferred();
    const accountBRequest = createDeferred();
    mockApiGet
      .mockImplementationOnce(() => accountARequest.promise)
      .mockImplementationOnce(() => accountBRequest.promise);
    const view = await render(
      <MusicPlayerProvider>
        <Probe />
      </MusicPlayerProvider>
    );
    await waitFor(() => expect(mockApiGet).toHaveBeenCalledTimes(1));

    mockAuthenticated = false;
    await view.rerender(
      <MusicPlayerProvider>
        <Probe />
      </MusicPlayerProvider>
    );
    mockAuthenticated = true;
    await view.rerender(
      <MusicPlayerProvider>
        <Probe />
      </MusicPlayerProvider>
    );
    await waitFor(() => expect(mockApiGet).toHaveBeenCalledTimes(2));

    await act(async () => {
      accountBRequest.resolve({
        items: [{ id: 'account-b', filename: 'b.mp3', rawUrl: '/media/b.mp3' }],
      });
    });
    await waitFor(() =>
      expect(view.getByTestId('first-track').props.children).toBe('account-b')
    );

    await act(async () => {
      accountARequest.resolve({
        items: [{ id: 'account-a', filename: 'a.mp3', rawUrl: '/media/a.mp3' }],
      });
    });

    expect(view.getByTestId('first-track').props.children).toBe('account-b');
    expect(view.getByTestId('error').props.children).toBe('');
    expect(view.getByTestId('loading').props.children).toBe('false');
  });

  test('ignores stale refresh failures after logout', async () => {
    const accountARequest = createDeferred();
    mockApiGet.mockImplementationOnce(() => accountARequest.promise);
    const view = await render(
      <MusicPlayerProvider>
        <Probe />
      </MusicPlayerProvider>
    );
    await waitFor(() => expect(mockApiGet).toHaveBeenCalledTimes(1));

    mockAuthenticated = false;
    await view.rerender(
      <MusicPlayerProvider>
        <Probe />
      </MusicPlayerProvider>
    );

    await act(async () => {
      accountARequest.reject(new Error('account-a-offline'));
    });

    expect(view.getByTestId('count').props.children).toBe(0);
    expect(view.getByTestId('error').props.children).toBe('');
    expect(view.getByTestId('loading').props.children).toBe('false');
  });

  test('holds UI commands behind the single in-flight setup attempt', async () => {
    const readiness = createDeferred();
    musicPlayerService.ensureReady.mockImplementationOnce(() => readiness.promise);
    const view = await render(
      <MusicPlayerProvider>
        <Probe />
      </MusicPlayerProvider>
    );
    await waitFor(() => expect(view.getByTestId('count').props.children).toBe(2));
    expect(view.getByTestId('ready').props.children).toBe('false');

    for (const title of ['play-two', 'toggle', 'previous', 'next', 'seek']) {
      await act(async () => {
        fireEvent.press(view.getByText(title));
      });
    }

    expect(musicPlayerService.playQueue).not.toHaveBeenCalled();
    expect(musicPlayerService.togglePlayback).not.toHaveBeenCalled();
    expect(musicPlayerService.previous).not.toHaveBeenCalled();
    expect(musicPlayerService.next).not.toHaveBeenCalled();
    expect(musicPlayerService.seekTo).not.toHaveBeenCalled();

    await act(async () => {
      readiness.resolve();
    });
    await waitFor(() => expect(view.getByTestId('ready').props.children).toBe('true'));

    for (const title of ['play-two', 'toggle', 'previous', 'next', 'seek']) {
      await act(async () => {
        fireEvent.press(view.getByText(title));
      });
    }

    expect(musicPlayerService.playQueue).toHaveBeenCalledTimes(2);
    expect(musicPlayerService.togglePlayback).toHaveBeenCalledWith(false);
    expect(musicPlayerService.togglePlayback).toHaveBeenCalledTimes(2);
    expect(musicPlayerService.previous).toHaveBeenCalledTimes(2);
    expect(musicPlayerService.next).toHaveBeenCalledTimes(2);
    expect(musicPlayerService.seekTo).toHaveBeenCalledTimes(2);
  });

  test('debounces a burst of authenticated media-version changes into one refresh', async () => {
    const view = await render(
      <MusicPlayerProvider>
        <Probe />
      </MusicPlayerProvider>
    );
    await waitFor(() => expect(mockApiGet).toHaveBeenCalledTimes(1));

    mockMediaVersion = 1;
    await view.rerender(
      <MusicPlayerProvider>
        <Probe />
      </MusicPlayerProvider>
    );
    mockMediaVersion = 2;
    await view.rerender(
      <MusicPlayerProvider>
        <Probe />
      </MusicPlayerProvider>
    );

    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 300));
    });
    expect(mockApiGet).toHaveBeenCalledTimes(2);
  });

  test('keeps setup failure separate when a later library refresh fails', async () => {
    musicPlayerService.ensureReady.mockRejectedValueOnce(new Error('native unavailable'));
    const view = await render(
      <MusicPlayerProvider>
        <Probe />
      </MusicPlayerProvider>
    );
    await waitFor(() =>
      expect(view.getByTestId('setup-error').props.children).toBe('native unavailable')
    );

    mockApiGet.mockRejectedValueOnce(new Error('library offline'));
    await act(async () => {
      fireEvent.press(view.getByText('refresh'));
    });
    await waitFor(() =>
      expect(view.getByTestId('library-error').props.children).toBe('library offline')
    );

    expect(view.getByTestId('setup-error').props.children).toBe('native unavailable');
    expect(view.getByTestId('error').props.children).toBe('native unavailable');
  });

  test('recovers from initial setup failure through explicit retry', async () => {
    musicPlayerService.ensureReady
      .mockRejectedValueOnce(new Error('native unavailable'))
      .mockResolvedValueOnce(undefined);
    const view = await render(
      <MusicPlayerProvider>
        <Probe />
      </MusicPlayerProvider>
    );
    await waitFor(() =>
      expect(view.getByTestId('setup-error').props.children).toBe('native unavailable')
    );

    await act(async () => {
      fireEvent.press(view.getByText('retry-setup'));
    });

    await waitFor(() => expect(view.getByTestId('ready').props.children).toBe('true'));
    expect(view.getByTestId('setup-error').props.children).toBe('');
    expect(musicPlayerService.ensureReady).toHaveBeenCalledTimes(2);
  });

  test('retries setup on the next playback command after initial failure', async () => {
    musicPlayerService.ensureReady
      .mockRejectedValueOnce(new Error('native unavailable'))
      .mockResolvedValueOnce(undefined);
    const view = await render(
      <MusicPlayerProvider>
        <Probe />
      </MusicPlayerProvider>
    );
    await waitFor(() =>
      expect(view.getByTestId('setup-error').props.children).toBe('native unavailable')
    );

    await act(async () => {
      fireEvent.press(view.getByText('play-two'));
    });

    await waitFor(() => expect(musicPlayerService.playQueue).toHaveBeenCalledTimes(1));
    expect(musicPlayerService.ensureReady).toHaveBeenCalledTimes(2);
  });

  test('retries failed setup once when the app returns to the foreground', async () => {
    musicPlayerService.ensureReady
      .mockRejectedValueOnce(new Error('native unavailable'))
      .mockResolvedValueOnce(undefined);
    const view = await render(
      <MusicPlayerProvider>
        <Probe />
      </MusicPlayerProvider>
    );
    await waitFor(() =>
      expect(view.getByTestId('setup-error').props.children).toBe('native unavailable')
    );

    await act(async () => {
      mockAppStateHandler('active');
    });

    await waitFor(() => expect(view.getByTestId('ready').props.children).toBe('true'));
    expect(musicPlayerService.ensureReady).toHaveBeenCalledTimes(2);
  });

  test('waits for Account A teardown before Account B setup and playback', async () => {
    const teardown = createDeferred();
    musicPlayerService.clear.mockReturnValueOnce(teardown.promise);
    const view = await render(
      <MusicPlayerProvider>
        <Probe />
      </MusicPlayerProvider>
    );
    await waitFor(() => expect(musicPlayerService.ensureReady).toHaveBeenCalledTimes(1));

    mockAuthenticated = false;
    mockAuth = { isAuthenticated: false, authIdentity: null, authGeneration: null };
    await view.rerender(
      <MusicPlayerProvider>
        <Probe />
      </MusicPlayerProvider>
    );
    await waitFor(() => expect(musicPlayerService.clear).toHaveBeenCalledTimes(1));

    mockAuthenticated = true;
    mockAuth = {
      isAuthenticated: true,
      authIdentity: 'sub:account-b',
      authGeneration: 'generation-b',
    };
    await view.rerender(
      <MusicPlayerProvider>
        <Probe />
      </MusicPlayerProvider>
    );
    await act(async () => {
      fireEvent.press(view.getByText('play-two'));
    });

    expect(musicPlayerService.ensureReady).toHaveBeenCalledTimes(1);
    expect(musicPlayerService.playQueue).not.toHaveBeenCalled();

    await act(async () => {
      teardown.resolve();
    });
    await waitFor(() => expect(musicPlayerService.ensureReady).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(musicPlayerService.playQueue).toHaveBeenCalledTimes(1));
    expect(musicPlayerService.clear.mock.invocationCallOrder[0]).toBeLessThan(
      musicPlayerService.playQueue.mock.invocationCallOrder[0]
    );
  });

  /**
   * ── Voice recordings are not in the music library ────────────────────────
   *
   * The owner's requirement in one sentence: audio filed as a voice recording
   * "does not remain within the main music directory (does not play when
   * playing all) — only accessed within the recordings section".
   *
   * The list is the easy half. The half worth a test is the QUEUE: this
   * context is where it is built, so a recording left in `tracks` would still
   * be played by press-play-and-walk — invisible in the list and audible
   * between two songs.
   */
  describe('voice recordings', () => {
    const LIBRARY_WITH_MEMO = {
      items: [
        { id: 'one', filename: 'one.mp3', rawUrl: '/media/one.mp3', tags: '["Jazz"]' },
        { id: 'memo', filename: 'memo.m4a', rawUrl: '/media/memo.m4a', tags: '["Voice recordings"]' },
        { id: 'two', filename: 'two.mp3', rawUrl: '/media/two.mp3' },
      ],
    };

    test('a filed recording leaves the library and lands in its own list', async () => {
      mockApiGet.mockResolvedValue(LIBRARY_WITH_MEMO);
      const view = await render(
        <MusicPlayerProvider>
          <Probe />
        </MusicPlayerProvider>
      );
      await waitFor(() => expect(view.getByTestId('count').props.children).toBe(2));
      expect(view.getByTestId('recordings').props.children).toBe('memo');
      // One request for both lists — the gallery knows nothing about this.
      expect(mockApiGet).toHaveBeenCalledTimes(1);
    });

    test('it is NOT in the queue the library plays', async () => {
      mockApiGet.mockResolvedValue(LIBRARY_WITH_MEMO);
      const view = await render(
        <MusicPlayerProvider>
          <Probe />
        </MusicPlayerProvider>
      );
      await waitFor(() => expect(view.getByTestId('count').props.children).toBe(2));

      await act(async () => { fireEvent.press(view.getByText('play-one')); });

      await waitFor(() => expect(musicPlayerService.playQueue).toHaveBeenCalledTimes(1));
      const [queue] = musicPlayerService.playQueue.mock.calls[0];
      // THE assertion: press play on the music and your own voice is not in
      // what Next will walk to.
      expect(queue.map((item) => item.mediaId)).toEqual(['one', 'two']);
    });

    test('asking the library to play one by id does nothing', async () => {
      mockApiGet.mockResolvedValue(LIBRARY_WITH_MEMO);
      const view = await render(
        <MusicPlayerProvider>
          <Probe />
        </MusicPlayerProvider>
      );
      await waitFor(() => expect(view.getByTestId('count').props.children).toBe(2));

      await act(async () => { fireEvent.press(view.getByText('play-memo')); });

      // Not playable from the library — which is what "only accessed within
      // the recordings section" means at this layer. The section plays it by
      // handing over its own rows (below).
      expect(musicPlayerService.playQueue).not.toHaveBeenCalled();
    });

    test('the section plays it, in a queue of its own', async () => {
      mockApiGet.mockResolvedValue(LIBRARY_WITH_MEMO);
      const view = await render(
        <MusicPlayerProvider>
          <Probe />
        </MusicPlayerProvider>
      );
      await waitFor(() => expect(view.getByTestId('count').props.children).toBe(2));

      await act(async () => { fireEvent.press(view.getByText('play-recordings')); });

      await waitFor(() => expect(musicPlayerService.playQueue).toHaveBeenCalledTimes(1));
      const [queue, startIndex] = musicPlayerService.playQueue.mock.calls[0];
      expect(queue.map((item) => item.mediaId)).toEqual(['memo']);
      expect(startIndex).toBe(0);
    });

    test('signing out empties both lists', async () => {
      mockApiGet.mockResolvedValue(LIBRARY_WITH_MEMO);
      const view = await render(
        <MusicPlayerProvider>
          <Probe />
        </MusicPlayerProvider>
      );
      await waitFor(() => expect(view.getByTestId('recordings').props.children).toBe('memo'));

      mockAuthenticated = false;
      await view.rerender(
        <MusicPlayerProvider>
          <Probe />
        </MusicPlayerProvider>
      );
      await waitFor(() => expect(view.getByTestId('recordings').props.children).toBe(''));
    });
  });
  describe('playback that stopped on its own', () => {
    /**
     * Mark, 2026-11-18: background music "stops playing after a few minutes".
     * services/musicAutoResume.js gets the music back; this is the half that
     * reaches a screen. The provider is only a conduit, and the thing worth
     * pinning is that it IS one — a dropped subscription leaves audio stopping
     * in silence again, which is exactly how this went unnoticed.
     */
    const mount = () => render(
      <MusicPlayerProvider>
        <Probe />
      </MusicPlayerProvider>
    );

    test('the interruption reaches the UI', async () => {
      const view = await mount();
      await waitFor(() => expect(view.getByTestId('interrupted').props.children).toBe(''));

      await act(async () => {
        mockInterrupt({ code: 'network', message: 'lost', exhausted: false });
      });
      expect(view.getByTestId('interrupted').props.children).toBe('network:false');

      await act(async () => {
        mockInterrupt({ code: 'network', message: 'lost', exhausted: true });
      });
      expect(view.getByTestId('interrupted').props.children).toBe('network:true');
    });

    test('…and so does the recovery, which takes it back off the screen', async () => {
      const view = await mount();
      await act(async () => {
        mockInterrupt({ code: 'network', message: 'lost', exhausted: false });
      });
      await act(async () => { mockInterrupt(null); });
      expect(view.getByTestId('interrupted').props.children).toBe('');
    });

    test('AUDIBLE MUSIC CLEARS IT, whatever recovered the playback', async () => {
      // The safety net for every path that does not go through the ladder: a
      // manual Play, a skip, a new queue. A bar saying the connection is gone
      // over music that is playing is worse than saying nothing.
      mockPlaying = false;
      const view = await mount();
      await act(async () => {
        mockInterrupt({ code: 'network', message: 'lost', exhausted: true });
      });
      expect(view.getByTestId('interrupted').props.children).toBe('network:true');

      mockPlaying = true;
      await view.rerender(
        <MusicPlayerProvider>
          <Probe />
        </MusicPlayerProvider>
      );
      await waitFor(() => expect(view.getByTestId('interrupted').props.children).toBe(''));
    });

    test('Resume asks the ladder to climb again', async () => {
      const view = await mount();
      await act(async () => {
        mockInterrupt({ code: 'network', message: 'lost', exhausted: true });
      });
      await act(async () => {
        fireEvent.press(view.getByText('resume'));
      });
      expect(mockResumeNow).toHaveBeenCalledTimes(1);
    });

    test('the subscription is dropped when the provider goes', async () => {
      const view = await mount();
      expect(mockInterruptionListeners).toHaveLength(1);
      await act(async () => { view.unmount(); });
      expect(mockInterruptionListeners).toHaveLength(0);
    });
  });

  /**
   * The playhead used to be read twice a second for the life of the app —
   * paused, nothing loaded, phone locked — and every reading re-rendered
   * every reader of the player. These pin the three halves of the fix: it is
   * read only while it can move and be seen; the moves that happen outside
   * those times still land; and a reader of the PLAYER is left alone.
   */
  describe('the playhead', () => {
    const mount = () => render(
      <MusicPlayerProvider>
        <Probe />
        <PlayerOnly />
      </MusicPlayerProvider>
    );
    const wait = (ms) => act(async () => {
      await new Promise((resolve) => { setTimeout(resolve, ms); });
    });
    const position = (view) => view.getByTestId('position').props.children;

    test('is not read on a timer while nothing is playing', async () => {
      mockActiveTrack = { mediaId: 'one' };
      mockPlaying = false;
      const view = await mount();
      await waitFor(() => expect(view.getByTestId('ready').props.children).toBe('true'));
      expect(position(view)).toBe(12);
      const before = mockProgressReads;
      await wait(1300);
      expect(mockProgressReads).toBe(before);
    });

    test('is read while audio plays, and the bar follows it', async () => {
      mockActiveTrack = { mediaId: 'one' };
      mockPlaying = true;
      const view = await mount();
      const before = mockProgressReads;
      mockProgress = { position: 13, duration: 180, buffered: 20 };
      await wait(1300);
      expect(mockProgressReads).toBeGreaterThanOrEqual(before + 2);
      expect(position(view)).toBe(13);
    });

    test('stops while the app is away, and catches up when it comes back', async () => {
      mockActiveTrack = { mediaId: 'one' };
      mockPlaying = true;
      const view = await mount();
      await act(async () => { mockAppStateHandler('background'); });
      const before = mockProgressReads;
      mockProgress = { position: 95, duration: 180, buffered: 110 };
      await wait(1300);
      expect(mockProgressReads).toBe(before);
      expect(position(view)).toBe(12);

      await act(async () => { mockAppStateHandler('active'); });
      await waitFor(() => expect(position(view)).toBe(95));
    });

    test('a seek while paused still moves the bar', async () => {
      mockActiveTrack = { mediaId: 'one' };
      mockPlaying = false;
      const view = await mount();
      await waitFor(() => expect(view.getByTestId('ready').props.children).toBe('true'));
      mockProgress = { position: 60, duration: 180, buffered: 60 };
      await act(async () => { fireEvent.press(view.getByText('seek')); });
      await waitFor(() => expect(position(view)).toBe(60));
    });

    test('a different track is read once, without waiting for play', async () => {
      mockActiveTrack = { mediaId: 'one' };
      mockPlaying = false;
      const view = await mount();
      mockActiveTrack = { mediaId: 'two' };
      mockProgress = { position: 0, duration: 240, buffered: 0 };
      await view.rerender(
        <MusicPlayerProvider>
          <Probe />
          <PlayerOnly />
        </MusicPlayerProvider>
      );
      await waitFor(() => expect(position(view)).toBe(0));
    });

    test('does not re-render something that only reads the player', async () => {
      mockActiveTrack = { mediaId: 'one' };
      mockPlaying = true;
      const view = await mount();
      await waitFor(() => expect(view.getByTestId('ready').props.children).toBe('true'));
      await waitFor(() => expect(view.getByTestId('loading').props.children).toBe('false'));
      const before = playerOnlyRenders;
      for (let second = 20; second < 23; second += 1) {
        mockProgress = { position: second, duration: 180, buffered: second + 5 };
        // eslint-disable-next-line no-await-in-loop
        await wait(600);
      }
      expect(position(view)).toBeGreaterThanOrEqual(20);
      expect(playerOnlyRenders).toBe(before);
    });
  });

  /**
   * ── HOW THE QUEUE PLAYS ───────────────────────────────────────────────────
   *
   * Mark, 2026-12-28: "an option for replay all or replay one and shuffle."
   *
   * The provider holds what to draw and what to remember; the native player does
   * the playing. What is pinned here is the handover — the stored mode reaches
   * the player at launch, a press reaches it at once, and neither of them is
   * what starts the audio session.
   */
  describe('repeat and shuffle', () => {
    const mounted = async () => {
      // AWAITED: `render` is async in this harness, and a bare call hands back a
      // promise whose getByTestId does not exist.
      const view = await render(
        <MusicPlayerProvider>
          <Probe />
        </MusicPlayerProvider>,
      );
      await waitFor(() => expect(view.getByTestId('count').props.children).toBe(2));
      return view;
    };

    test('starts from what was stored, and hands it straight to the player', async () => {
      mockStoredPlayMode = { repeat: 'one', shuffle: true };
      const view = await mounted();

      await waitFor(() => expect(view.getByTestId('repeat').props.children).toBe('one'));
      expect(view.getByTestId('shuffle').props.children).toBe('true');
      expect(musicPlayerService.setPlayMode).toHaveBeenCalledWith({ repeat: 'one', shuffle: true });
    });

    test('a phone that has never been told plays in order, with shuffle off', async () => {
      const view = await mounted();
      expect(view.getByTestId('repeat').props.children).toBe('off');
      expect(view.getByTestId('shuffle').props.children).toBe('false');
    });

    test('a press steps the cycle, tells the player, and writes it down', async () => {
      const view = await mounted();
      await waitFor(() => expect(musicPlayerService.setPlayMode).toHaveBeenCalled());
      musicPlayerService.setPlayMode.mockClear();

      await act(async () => { fireEvent.press(view.getByText('cycle-repeat')); });
      expect(view.getByTestId('repeat').props.children).toBe('all');
      expect(musicPlayerService.setPlayMode).toHaveBeenLastCalledWith({ repeat: 'all', shuffle: false });
      expect(mockWrotePlayMode.at(-1)).toEqual({ repeat: 'all', shuffle: false });

      await act(async () => { fireEvent.press(view.getByText('cycle-repeat')); });
      expect(view.getByTestId('repeat').props.children).toBe('one');
      await act(async () => { fireEvent.press(view.getByText('cycle-repeat')); });
      expect(view.getByTestId('repeat').props.children).toBe('off');
    });

    test('shuffle is its own switch, and keeps the repeat mode as it is', async () => {
      const view = await mounted();
      await act(async () => { fireEvent.press(view.getByText('cycle-repeat')); });
      await act(async () => { fireEvent.press(view.getByText('toggle-shuffle')); });

      expect(view.getByTestId('shuffle').props.children).toBe('true');
      expect(view.getByTestId('repeat').props.children).toBe('all');
      expect(musicPlayerService.setPlayMode).toHaveBeenLastCalledWith({ repeat: 'all', shuffle: true });

      await act(async () => { fireEvent.press(view.getByText('toggle-shuffle')); });
      expect(view.getByTestId('shuffle').props.children).toBe('false');
    });

    test('a press does not go through runCommand, so it starts nothing', async () => {
      // The transport goes through a guard that sets the player up if it is not
      // already (retrySetup). Turning shuffle on must not be what takes the
      // audio session — the controller holds the mode until something plays.
      const view = await mounted();
      musicPlayerService.ensureReady.mockClear();

      await act(async () => { fireEvent.press(view.getByText('toggle-shuffle')); });
      expect(musicPlayerService.ensureReady).not.toHaveBeenCalled();
      expect(musicPlayerService.playQueue).not.toHaveBeenCalled();
    });
  });

});
