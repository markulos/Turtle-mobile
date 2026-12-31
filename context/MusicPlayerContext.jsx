import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
/**
 * ── THE PLAYHEAD IS ON THE DEFAULT EXPORT, AND ONLY THERE ────────────────
 *
 * `@rntp/player`'s index does `import * as TrackPlayer from './audio'` and
 * then `export default TrackPlayer`. The hooks, the events and the enums are
 * re-exported by name (`export * from './hooks'` and friends); the CALLS in
 * `audio.ts` — getProgress, play, seekTo, isPlaying — are not. They exist on
 * the default object alone.
 *
 * So `import { getProgress } from '@rntp/player'` is not a build error and
 * not a red box: it is `undefined`, and calling it throws a TypeError that
 * `readProgress`'s catch swallows into zeros. The card then showed 0:00 for
 * the whole of every track while the music played (Mark, 2026-12-17: "the
 * timelapse still shows always 0:00 even though it is not @ 0:00") — the
 * right-hand clock still read -3:36 because NowPlayingBar falls back to the
 * queue item's own length when the player reports no duration, which is
 * exactly what a never-answered getProgress reports.
 *
 * Everything that is a named import below really is one. Anything else from
 * this package goes through `TrackPlayer.`; rntpNamedImports.scan.test.js
 * holds the line.
 */
import TrackPlayer, {
  PlaybackState,
  useActiveMediaItem,
  useIsPlaying,
  usePlaybackState,
} from '@rntp/player';
import { AppState } from 'react-native';
import { useAuth } from './AuthContext';
import { useMediaVersion } from './DownloadsContext';
import { useServer } from './ServerContext';
import { buildMusicQueue } from '../services/musicTrackMapper';
import { partitionVoiceRecordings } from '../utils/voiceRecordings';
import {
  musicAutoResume, musicPlayerService, onPlaybackInterrupted, republishCard,
} from '../services/musicPlayerService';
import { musicOfflineStore } from '../services/musicOfflineStore';
import { readLastTrack, writeLastTrack } from '../services/lastPlayedTrack';
import { readPlayMode, writePlayMode } from '../services/musicPlayModeStore';
import { nextRepeat, normalizePlayMode } from '../utils/musicPlayMode';
import { holdAudioSession, restSoon } from '../services/audioSessionKeeper';
import { mendMusicCard, setCardMender } from '../services/musicCard';
import { preparingPercent, preparingStalled } from '../services/preparingProgress';
import { createLiveValue, useLiveValue } from '../utils/liveValue';

const MusicPlayerContext = createContext(null);

/**
 * ── WHERE THE PLAYHEAD IS, KEPT APART FROM EVERYTHING ELSE ──────────────
 *
 * Position and duration used to be two fields of the player context. They
 * change twice a second while audio plays, and a context has no way to tell
 * a reader which field it cares about — so every `useMusicPlayer()` caller
 * re-rendered twice a second: the 3,500-line music page (mounted even when
 * its tab is off screen) and the photo viewer, which only wanted `pause`.
 *
 * So the playhead has a context of its own, and only the things that draw
 * it subscribe: the bar, the ball's wash, and the follow-along line.
 *
 * What the context carries is a LIVE VALUE (utils/liveValue) that is always the
 * same object, not the reading itself. When a context's value changes, React
 * visits every component below it to find who reads it, and below this one is
 * the whole app: 25 ms on an iPhone 13 with every tab opened, twice a second,
 * to move one tinted layer (measured 2026-12-31). Told directly, only the
 * readers hear it.
 */
const MusicProgressContext = createContext(null);

/** How often the playhead is read while there is something moving to read. */
const PROGRESS_TICK_MS = 500;
const NO_PROGRESS = Object.freeze({ position: 0, duration: 0, buffered: 0 });

/**
 * One reading of the native player. No item loaded is zeros, not a throw.
 *
 * The catch is for the player not being set up yet — it is NOT a place for a
 * call that was never there in the first place. See the note on the import.
 */
function readProgress() {
  try {
    const p = TrackPlayer.getProgress();
    return {
      position: Number(p?.position) || 0,
      duration: Number(p?.duration) || 0,
      buffered: Number(p?.buffered) || 0,
    };
  } catch {
    return NO_PROGRESS;
  }
}

// Anything that is not plainly "gone" counts as in front: an unknown state
// must not be the reason the bar shows 0:00.
const isForeground = (state) => state !== 'background' && state !== 'inactive';

/**
 * Reads the playhead — but only while it can be moving and someone can see it.
 *
 * The library's own `useProgress` is a bare `setInterval`: it crosses to the
 * native player twice a second for as long as it is mounted, which here is
 * the life of the app. Paused, nothing loaded, phone locked with a podcast
 * on — it never stopped, and each reading set state.
 *
 * This reads on a timer only while `live` (audio is playing or being
 * fetched) AND the app is in front. Otherwise it reads ONCE when something
 * that could have moved the playhead happens: a different track, a change of
 * playback state, the app coming back, or a seek (through `nudgeRef`, since a
 * seek while paused changes neither of the first two).
 *
 * A component of its own, under the provider, so what the clock needs to know
 * is not state of the provider and everything it computes. A reading renders
 * its readers and nothing else.
 */
function MusicProgressBridge({
  live, trackKey, stateKey, bufferedAheadRef, nudgeRef, children,
}) {
  const [clock] = useState(() => {
    const { position, duration } = readProgress();
    return createLiveValue({ position, duration });
  });
  const [foreground, setForeground] = useState(() => isForeground(AppState.currentState));

  const read = useCallback(() => {
    const { position, duration, buffered } = readProgress();
    // `buffered` is an absolute position, so the amount IN HAND is the part of
    // it ahead of where we are — which is also the right quantity when this is a
    // stall in the middle of a track rather than a start.
    bufferedAheadRef.current = Math.max(0, buffered - position);
    const last = clock.get();
    if (last.position !== position || last.duration !== duration) clock.set({ position, duration });
  }, [bufferedAheadRef, clock]);

  useEffect(() => {
    nudgeRef.current = read;
    return () => { if (nudgeRef.current === read) nudgeRef.current = null; };
  }, [nudgeRef, read]);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      setForeground(isForeground(state));
    });
    return () => subscription?.remove();
  }, []);

  useEffect(() => {
    if (!foreground) return undefined;
    read();
    if (!live) return undefined;
    const id = setInterval(read, PROGRESS_TICK_MS);
    return () => clearInterval(id);
  }, [foreground, live, trackKey, stateKey, read]);

  return (
    <MusicProgressContext.Provider value={clock}>{children}</MusicProgressContext.Provider>
  );
}

/** How often the "finding the audio" percentage is recomputed. */
const PREPARING_TICK_MS = 150;

export function MusicPlayerProvider({ children }) {
  const { isAuthenticated, authIdentity, authGeneration } = useAuth();
  const { mediaVersion } = useMediaVersion();
  const { api, getBaseUrl, getMediaBaseUrl } = useServer();
  /**
   * THE MUSIC LIBRARY — and deliberately not every audio row in the vault.
   *
   * Voice recordings are filed out of it (utils/voiceRecordings). This is the
   * one place that exclusion happens, and it has to be here rather than in the
   * list: `playMedia` builds the play queue out of THIS array, so a recording
   * left in it would still be played by press-play-and-walk — invisible in the
   * list and audible between two songs, which is worse than not filing it.
   */
  const [tracks, setTracks] = useState([]);
  /** The recordings themselves, for the section that owns them. They play in a
   *  queue of their own through `playRows`, the same way a track someone else
   *  shared does. */
  const [recordings, setRecordings] = useState([]);
  const [loading, setLoading] = useState(false);
  const [ready, setReady] = useState(false);
  const [setupError, setSetupError] = useState(null);
  const [libraryError, setLibraryError] = useState(null);
  const [commandError, setCommandError] = useState(null);
  const sessionGeneration = useRef(0);
  // Read by the restore effect, which runs before runCommand is declared
  // and must not see the stale activeTrack its own closure captured.
  const activeTrackRef = useRef(null);
  const runCommandRef = useRef(null);
  const libraryRequestGeneration = useRef(0);
  const activeSessionRef = useRef({ authenticated: false, generation: 0, key: null });
  const previousSessionRef = useRef({ authenticated: false, key: null });
  const lifecycleChainRef = useRef(Promise.resolve());
  const setupFlightRef = useRef(null);
  const setupErrorRef = useRef(null);
  const readyRef = useRef(false);
  const apiRef = useRef(api);
  const refreshFlightRef = useRef(null);
  const mediaRefreshPendingRef = useRef(false);
  const mediaRefreshTimerRef = useRef(null);
  const lastMediaVersionRef = useRef(mediaVersion);
  const activeTrack = useActiveMediaItem();
  const isPlaying = useIsPlaying();
  const playbackState = usePlaybackState();

  /**
   * Asked for, nothing audible yet.
   *
   * Worth telling the UI about because of ONE case in particular: a YouTube
   * search result. Playing one makes the pond resolve the video to a signed
   * audio URL first, and that is seconds of work the player spends with the
   * track loaded, not playing, and no bytes yet. On screen that looked exactly
   * like a track that had failed to start, so the honest response was to press
   * play again - which cancels and restarts the same wait.
   *
   * `Buffering` and not playing is the precise shape of it. A track the user
   * PAUSED sits in `Ready`, not `Buffering`, so pausing at 0:00 does not read
   * as loading; a stall in the middle of a track does land here, which is
   * fine - it is the same "waiting for audio", and the caller decides whether
   * a position of zero makes it worth different words.
   */
  const preparing = !!activeTrack && !isPlaying && playbackState === PlaybackState.Buffering;

  /**
   * THE LOCK-SCREEN CONTROLLER (2026-12-16). While music is sounding, or is
   * about to (a web result still resolving), hold the audio session so the
   * video players elsewhere in the app cannot switch it to a mixable one,
   * which is what removed the lock-screen card. The why is at the top of
   * services/audioSessionKeeper.
   */
  const holdsSession = !!activeTrack && (isPlaying || preparing);
  // Paused with a track still loaded: the keepers stop but the session stays the
  // music's, so the card stays and says paused. No track at all: it lets go.
  const hasTrack = !!activeTrack;
  useEffect(() => {
    if (!holdsSession && hasTrack) return restSoon(mendMusicCard);
    holdAudioSession(holdsSession);
    return undefined;
  }, [holdsSession, hasTrack]);
  useEffect(() => {
    setCardMender(republishCard);
    return () => { holdAudioSession(false); setCardMender(null); };
  }, []);

  /**
   * …and how far along that wait is, 0-99.
   *
   * The clock is kept here rather than in the two places that draw it, so the
   * row and the transport bar can never disagree about the same wait. It only
   * ticks WHILE preparing, and it starts again from zero for each track: this
   * is the progress of one attempt to play one thing, not a running total.
   *
   * services/preparingProgress.js holds the arithmetic and the argument for
   * why the first half of it is an estimate at all.
   */
  const [preparingPct, setPreparingPct] = useState(0);
  /**
   * …and whether that wait has gone on long enough to stop calling it one.
   *
   * Kept beside the percentage and on the same tick, because they are two
   * readings of one clock: the moment this turns true is the moment the
   * percentage stops being worth showing. See preparingStalled().
   */
  const [preparingStalledNow, setPreparingStalledNow] = useState(false);
  /**
   * PLAYBACK STOPPED ON ITS OWN — and what is being done about it.
   *
   * `null` almost always. `{ code, message, exhausted }` while the resume
   * ladder is climbing (exhausted: false) and after it has given up
   * (exhausted: true). See services/musicAutoResume.js: this is the half of
   * that fix that reaches a screen, because audio that stops needs a reason
   * on it — Mark's report was "stops playing after a few minutes" precisely
   * because nothing ever said anything.
   */
  const [interrupted, setInterrupted] = useState(null);
  useEffect(() => onPlaybackInterrupted(setInterrupted), []);
  const preparingSinceRef = useRef(0);
  const preparingKey = preparing ? String(activeTrack?.mediaId ?? activeTrack?.id ?? '') : '';
  // Seconds of audio in hand, ahead of the playhead. Kept current by
  // MusicProgressBridge, which is the only thing that reads the playhead.
  const bufferedAheadRef = useRef(0);
  /** The bridge's "read the playhead now", for the moves it cannot see. */
  const progressNudgeRef = useRef(null);
  const nudgeProgress = useCallback(() => {
    progressNudgeRef.current?.();
    // A seek is acknowledged before the player has moved; ask once more.
    setTimeout(() => progressNudgeRef.current?.(), 350);
  }, []);

  useEffect(() => {
    if (!preparingKey) {
      preparingSinceRef.current = 0;
      setPreparingPct(0);
      setPreparingStalledNow(false);
      return undefined;
    }
    preparingSinceRef.current = Date.now();
    setPreparingPct(0);
    // Cleared on every new attempt, including the retry this state exists to
    // invite: tapping again must look like a fresh start, or the words that
    // asked for the tap are still on screen after it.
    setPreparingStalledNow(false);
    // Faster than the playhead's half-second poll: the estimated half is a
    // local clock, and at 500ms it visibly steps rather than moves.
    const tick = setInterval(() => {
      const elapsedMs = Date.now() - preparingSinceRef.current;
      const bufferedAheadSec = bufferedAheadRef.current;
      setPreparingPct((last) => preparingPercent({ elapsedMs, bufferedAheadSec, floor: last }));
      // Set from the reading each tick rather than latched, so the bytes
      // finally arriving takes the sentence back off the screen by itself.
      setPreparingStalledNow(preparingStalled({ elapsedMs, bufferedAheadSec }));
    }, PREPARING_TICK_MS);
    return () => clearInterval(tick);
  }, [preparingKey]);

  const mediaBase = useMemo(
    () => (getMediaBaseUrl ? getMediaBaseUrl() : getBaseUrl()).replace(/\/api$/, ''),
    [getBaseUrl, getMediaBaseUrl]
  );

  useEffect(() => {
    apiRef.current = api;
  }, [api]);
  useEffect(() => {
    readyRef.current = ready;
  }, [ready]);
  useEffect(() => {
    setupErrorRef.current = setupError;
  }, [setupError]);

  const refreshLibrary = useCallback(async () => {
    const session = activeSessionRef.current;
    if (!session.authenticated) return;
    if (refreshFlightRef.current?.generation === session.generation) {
      return refreshFlightRef.current.promise;
    }
    const requestGeneration = ++libraryRequestGeneration.current;
    const currentSession = session.generation;
    const isCurrentRequest = () =>
      currentSession === activeSessionRef.current.generation &&
      activeSessionRef.current.authenticated &&
      requestGeneration === libraryRequestGeneration.current;
    const promise = (async () => {
      setLoading(true);
      try {
        const response = await apiRef.current.get(
          '/media/gallery?kind=audio&limit=300&order=desc&sortBy=upload'
        );
        if (!isCurrentRequest()) return;
        const rows = Array.isArray(response?.items) ? response.items : [];
        // One request, two lists: the gallery has no idea about this
        // distinction and does not need to — a recording is an audio row with
        // a tag on it.
        const { music, recordings: filed } = partitionVoiceRecordings(rows);
        setTracks(music);
        setRecordings(filed);
        setLibraryError(null);
      } catch (refreshError) {
        if (!isCurrentRequest()) return;
        setLibraryError(refreshError?.message || 'Unable to load music');
      } finally {
        if (isCurrentRequest()) setLoading(false);
        if (refreshFlightRef.current?.promise === promise) refreshFlightRef.current = null;
        if (mediaRefreshPendingRef.current && isCurrentRequest()) {
          mediaRefreshPendingRef.current = false;
          Promise.resolve().then(() => refreshLibrary());
        }
      }
    })();
    refreshFlightRef.current = { generation: currentSession, promise };
    return promise;
  }, []);

  const retrySetup = useCallback(async () => {
    const session = activeSessionRef.current;
    if (!session.authenticated) return false;
    if (setupFlightRef.current?.generation === session.generation) {
      return setupFlightRef.current.promise;
    }
    const isCurrent = () =>
      activeSessionRef.current.authenticated &&
      activeSessionRef.current.generation === session.generation;
    const promise = (async () => {
      await lifecycleChainRef.current.catch(() => {});
      if (!isCurrent()) return false;
      try {
        await musicPlayerService.ensureReady();
        if (!isCurrent()) return false;
        readyRef.current = true;
        setReady(true);
        setSetupError(null);
        return true;
      } catch (error) {
        if (isCurrent()) {
          readyRef.current = false;
          setReady(false);
          setSetupError(error?.message || 'Music player is unavailable');
        }
        return false;
      } finally {
        if (setupFlightRef.current?.promise === promise) setupFlightRef.current = null;
      }
    })();
    setupFlightRef.current = { generation: session.generation, promise };
    return promise;
  }, []);

  useEffect(() => {
    const key = isAuthenticated
      ? `${authIdentity || 'unknown'}:${authGeneration || 'unknown'}`
      : null;
    const previous = previousSessionRef.current;
    const generation = ++sessionGeneration.current;
    activeSessionRef.current = { authenticated: isAuthenticated, generation, key };
    libraryRequestGeneration.current += 1;
    refreshFlightRef.current = null;
    mediaRefreshPendingRef.current = false;
    if (mediaRefreshTimerRef.current) {
      clearTimeout(mediaRefreshTimerRef.current);
      mediaRefreshTimerRef.current = null;
    }
    readyRef.current = false;
    setReady(false);

    if (!isAuthenticated) {
      setTracks([]);
      setRecordings([]);
      setSetupError(null);
      setLibraryError(null);
      setCommandError(null);
      setLoading(false);
      if (previous.authenticated) {
        lifecycleChainRef.current = lifecycleChainRef.current
          .catch(() => {})
          .then(() => musicPlayerService.clear())
          .catch(() => {});
      }
      previousSessionRef.current = { authenticated: false, key: null };
      return;
    }

    setSetupError(null);
    setLibraryError(null);
    setCommandError(null);
    if (previous.authenticated && previous.key !== key) {
      lifecycleChainRef.current = lifecycleChainRef.current
        .catch(() => {})
        .then(() => musicPlayerService.clear())
        .catch(() => {});
    }
    previousSessionRef.current = { authenticated: true, key };
    retrySetup();
    refreshLibrary();
  }, [authGeneration, authIdentity, isAuthenticated, refreshLibrary, retrySetup]);

  useEffect(() => {
    if (lastMediaVersionRef.current === mediaVersion) return;
    lastMediaVersionRef.current = mediaVersion;
    if (!isAuthenticated) return;
    if (mediaRefreshTimerRef.current) clearTimeout(mediaRefreshTimerRef.current);
    mediaRefreshTimerRef.current = setTimeout(() => {
      mediaRefreshTimerRef.current = null;
      if (refreshFlightRef.current) {
        mediaRefreshPendingRef.current = true;
      } else {
        refreshLibrary();
      }
    }, 200);
    return () => {
      if (mediaRefreshTimerRef.current) {
        clearTimeout(mediaRefreshTimerRef.current);
        mediaRefreshTimerRef.current = null;
      }
    };
  }, [isAuthenticated, mediaVersion, refreshLibrary]);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (
        state === 'active' &&
        activeSessionRef.current.authenticated &&
        setupErrorRef.current
      ) {
        retrySetup();
      }
    });
    return () => subscription?.remove();
  }, [retrySetup]);

  /**
   * ── WHAT WAS PLAYING LAST TIME ──────────────────────────────────────
   *
   * Mark, 2026-11-29: "have some form of music memory of last played
   * track on opening music by showing the widget with previously played
   * on reopen app and opening music."
   *
   * The widget is drawn from `activeTrack`, which comes from the native
   * player — so a cold start has nothing to draw and the bar is simply
   * absent until you pick something. Remembering the item and loading it
   * back into the queue gives the bar its content AND makes the play key
   * work, which showing a remembered picture alone would not.
   *
   * `setQueue` and not `playQueue`: reopening the app is not a request
   * to make noise. It arrives paused, exactly where a track sits when
   * you pause it.
   */
  const restored = useRef(false);
  useEffect(() => {
    if (restored.current || activeTrack) return undefined;
    restored.current = true;
    let cancelled = false;
    (async () => {
      const saved = await readLastTrack();
      // Somebody started something while we were reading the disk; their
      // choice wins over the one we remembered.
      if (cancelled || !saved || activeTrackRef.current) return;
      await runCommandRef.current?.(() => musicPlayerService.setQueue([saved], 0));
    })();
    return () => { cancelled = true; };
  }, [activeTrack]);

  useEffect(() => {
    if (activeTrack) writeLastTrack(activeTrack);
  }, [activeTrack]);

  /**
   * ── HOW THE QUEUE PLAYS: REPEAT ALL, REPEAT ONE, SHUFFLE ────────────────
   *
   * Mark, 2026-12-28: "for music in the web app and mobile app, have an option
   * for replay all or replay one and shuffle." The web player has had both for
   * a while; this is the phone's, with the same names and the same cycle so a
   * person moving between the two finds the same thing (utils/musicPlayMode).
   *
   * The MODE IS THE NATIVE PLAYER'S. All this holds is what to draw and what
   * to remember — the player is what plays the right next track when one ends
   * on the lock screen, in the car, or in a pocket, where there is no JS awake
   * to decide (see setPlayMode in musicPlayerController).
   *
   * Read off disk once per launch, and handed down as soon as it is known: the
   * controller keeps it until the player is actually set up, so pressing
   * shuffle before anything has played is not what takes the audio session.
   */
  const [playMode, setPlayMode] = useState(() => normalizePlayMode(null));
  const playModeRef = useRef(playMode);
  useEffect(() => { playModeRef.current = playMode; }, [playMode]);
  /** Has somebody pressed one of the two keys this run? */
  const touchedModeRef = useRef(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const saved = await readPlayMode();
      // A press while the disk was being read wins: it is the newer answer,
      // and it has already been written.
      if (cancelled || touchedModeRef.current) return;
      setPlayMode(saved);
      musicPlayerService.setPlayMode(saved);
    })();
    return () => { cancelled = true; };
  }, []);

  const applyPlayMode = useCallback((next) => {
    touchedModeRef.current = true;
    setPlayMode(next);
    // Both are fire-and-forget on purpose: the press has taken effect for this
    // run either way, and neither a full disk nor a player that is not up yet
    // is worth an error message over a toggle.
    writePlayMode(next);
    musicPlayerService.setPlayMode(next);
  }, []);

  /** off → all → one → off, the web's own cycle. */
  const cycleRepeat = useCallback(() => {
    const cur = playModeRef.current;
    applyPlayMode({ ...cur, repeat: nextRepeat(cur.repeat) });
  }, [applyPlayMode]);

  const toggleShuffle = useCallback(() => {
    const cur = playModeRef.current;
    applyPlayMode({ ...cur, shuffle: !cur.shuffle });
  }, [applyPlayMode]);

  const runCommand = useCallback(async (operation) => {
    const session = activeSessionRef.current;
    if (!session.authenticated) return;
    const canRun = readyRef.current || (await retrySetup());
    if (
      !canRun ||
      !activeSessionRef.current.authenticated ||
      activeSessionRef.current.generation !== session.generation
    ) {
      return;
    }
    try {
      await operation();
      setCommandError(null);
    } catch (error) {
      if (activeSessionRef.current.generation === session.generation) {
        setCommandError(error?.message || 'Music command failed');
      }
    }
  }, [retrySetup]);

  // Kept current for the restore effect above, which is declared first so
  // it can run on the very first commit.
  useEffect(() => { runCommandRef.current = runCommand; }, [runCommand]);
  useEffect(() => { activeTrackRef.current = activeTrack; }, [activeTrack]);

  const playMedia = useCallback(
    async (mediaId) => {
      return runCommand(async () => {
        // Read at the moment the queue is built, not held in state: a track
        // downloaded while this queue's tracks were already on screen must be
        // played from the phone, and the store is the only thing that knows.
        const { items, startIndex } = buildMusicQueue(
          tracks, mediaId, mediaBase, musicOfflineStore.localUris()
        );
        await musicPlayerService.playQueue(items, startIndex);
      });
    },
    [mediaBase, runCommand, tracks]
  );

  /**
   * Play from a list the context does not own.
   *
   * `playMedia` builds its queue out of `tracks` — MY library — so a row that
   * isn't in it (a track someone in the pond shared with me) makes
   * buildMusicQueue throw "Selected track is not playable". The rows carry the
   * same media shape, so the only thing missing was somewhere to pass them.
   * The queue becomes that list, which is what makes skip walk the shared
   * tracks rather than jumping back into mine.
   */
  /**
   * A track was renamed — tell the LOCK SCREEN.
   *
   * The queue is handed to the player once, when playback starts, so a
   * rename updated every list in the app and left the lock screen, Control
   * Centre and the car showing the old name. Deliberately fire-and-forget:
   * the rename itself has already happened and must not fail because the
   * player is between states, and a track that is not in the queue is the
   * normal case rather than an error.
   */
  const renameInQueue = useCallback((mediaId, title) => {
    if (!mediaId || !title) return;
    Promise.resolve(musicPlayerService.renameInQueue(String(mediaId), String(title)))
      .catch(() => {});
  }, []);

  const playRows = useCallback(
    async (rows, mediaId) => {
      return runCommand(async () => {
        const { items, startIndex } = buildMusicQueue(
          rows, mediaId, mediaBase, musicOfflineStore.localUris()
        );
        await musicPlayerService.playQueue(items, startIndex);
      });
    },
    [mediaBase, runCommand]
  );

  const togglePlayback = useCallback(
    () => runCommand(() => musicPlayerService.togglePlayback(isPlaying)),
    [isPlaying, runCommand]
  );

  // Unconditional pause, for callers that need the music to stop regardless of
  // its current state — e.g. unmuting a video in the photo viewer, which takes
  // the audio session. togglePlayback can't serve that: it would START playback
  // if the player happened to be paused already.
  const pause = useCallback(
    () => runCommand(() => musicPlayerService.pause()),
    [runCommand]
  );

  // Each of these can move the playhead without changing the track or the
  // playback state (back to 0:00 of the same song; a seek while paused), so
  // each asks for a fresh reading afterwards.
  const previous = useCallback(
    () => runCommand(async () => {
      await musicPlayerService.previous();
      nudgeProgress();
    }),
    [nudgeProgress, runCommand]
  );

  const next = useCallback(
    () => runCommand(async () => {
      await musicPlayerService.next();
      nudgeProgress();
    }),
    [nudgeProgress, runCommand]
  );

  const seekTo = useCallback(
    (seconds) => runCommand(async () => {
      await musicPlayerService.seekTo(seconds);
      nudgeProgress();
    }),
    [nudgeProgress, runCommand]
  );

  /**
   * "Try again" after the ladder has given up — the tap the transport bar's
   * play key becomes while `interrupted` is set.
   *
   * Not routed through runCommand: the player is already set up (it was
   * playing a moment ago), and the ladder reports its own progress through
   * `interrupted` rather than through commandError.
   */
  const resumeInterrupted = useCallback(() => {
    musicAutoResume.resumeNow();
  }, []);

  // Audio is coming out of the speaker, so nothing is interrupted — whatever
  // recovered it. The ladder clears this itself; this is the safety net for
  // the paths that do not go through it (a manual Play, a skip, a new queue).
  useEffect(() => {
    if (isPlaying) setInterrupted((current) => (current ? null : current));
  }, [isPlaying]);

  const error = setupError || libraryError || commandError;

  const value = useMemo(
    () => ({
      tracks,
      recordings,
      loading,
      ready,
      error,
      setupError,
      libraryError,
      activeTrack,
      isPlaying,
      preparing,
      preparingPct,
      preparingStalled: preparingStalledNow,
      // The same two names the web player publishes, for the same two keys.
      repeat: playMode.repeat,
      shuffle: playMode.shuffle,
      cycleRepeat,
      toggleShuffle,
      interrupted,
      resumeInterrupted,
      refreshLibrary,
      retrySetup,
      playMedia,
      playRows,
      renameInQueue,
      togglePlayback,
      pause,
      previous,
      next,
      seekTo,
    }),
    [
      tracks,
      recordings,
      loading,
      ready,
      error,
      setupError,
      libraryError,
      activeTrack,
      isPlaying,
      preparing,
      preparingPct,
      preparingStalledNow,
      playMode,
      cycleRepeat,
      toggleShuffle,
      interrupted,
      resumeInterrupted,
      refreshLibrary,
      retrySetup,
      playMedia,
      playRows,
      renameInQueue,
      togglePlayback,
      pause,
      previous,
      next,
      seekTo,
    ]
  );

  return (
    <MusicPlayerContext.Provider value={value}>
      <MusicProgressBridge
        live={isPlaying || preparing}
        trackKey={String(activeTrack?.mediaId ?? activeTrack?.id ?? '')}
        stateKey={String(playbackState ?? '')}
        bufferedAheadRef={bufferedAheadRef}
        nudgeRef={progressNudgeRef}
      >
        {children}
      </MusicProgressBridge>
    </MusicPlayerContext.Provider>
  );
}

export function useMusicPlayer() {
  const value = useContext(MusicPlayerContext);
  if (!value) throw new Error('useMusicPlayer must be used inside MusicPlayerProvider');
  return value;
}

/**
 * The clock itself, a live value (utils/liveValue) of `{ position, duration }`:
 * for something that moves with the song without rendering.
 */
export function useMusicClock() {
  const clock = useContext(MusicProgressContext);
  if (!clock) throw new Error('useMusicClock must be used inside MusicPlayerProvider');
  return clock;
}

/**
 * `{ position, duration }` in seconds. Changes twice a second while audio
 * plays, so call it from the SMALLEST component that draws the playhead —
 * never from a screen.
 */
export function useMusicProgress() {
  const clock = useContext(MusicProgressContext);
  if (!clock) throw new Error('useMusicProgress must be used inside MusicPlayerProvider');
  return useLiveValue(clock);
}
