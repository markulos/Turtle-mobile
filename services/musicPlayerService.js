import TrackPlayer, { Event, PlaybackState, PlayerCommand, RepeatMode } from '@rntp/player';
import { Platform } from 'react-native';
import { createMusicPlayerController } from './musicPlayerController';
import { createAutoResume } from './musicAutoResume';
import { takeAudioSession } from './audioSessionKeeper';
import { REPEAT_ALL, REPEAT_OFF, REPEAT_ONE } from '../utils/musicPlayMode';

/**
 * This app's stored mode → the player's enum.
 *
 * They happen to be the same three strings today, and this table is here so
 * that staying true is the package's business and not a coincidence this code
 * depends on.
 */
const REPEAT_NATIVE = {
  [REPEAT_OFF]: RepeatMode.Off,
  [REPEAT_ALL]: RepeatMode.All,
  [REPEAT_ONE]: RepeatMode.One,
};

let nativePlayerReady = false;

/**
 * Whoever is drawing the transport bar, told that playback was interrupted.
 *
 * A module-level list rather than a context value because the thing that
 * hears the failure is a native event, which arrives whether or not anything
 * is mounted — the whole point being that this happens with the screen off.
 */
const interruptionListeners = new Set();
let lastInterruption = null;

const announceInterruption = (info) => {
  lastInterruption = info;
  for (const listener of interruptionListeners) {
    try {
      listener(info);
    } catch {
      // One bad subscriber must not stop the others hearing it.
    }
  }
};

/** Subscribe to interruptions. Returns an unsubscribe. */
export function onPlaybackInterrupted(listener) {
  if (typeof listener !== 'function') return () => {};
  interruptionListeners.add(listener);
  // Immediately, with whatever the state already is: a bar that mounts after
  // the failure must show it, not wait for a second one.
  try {
    listener(lastInterruption);
  } catch {
    /* ignore */
  }
  return () => interruptionListeners.delete(listener);
}

/**
 * The ladder that keeps background playback alive across a network blip —
 * see musicAutoResume.js for why a failed item used to be the end of it.
 */
export const musicAutoResume = createAutoResume(
  {
    retry: () => TrackPlayer.retry(),
    play: () => TrackPlayer.play(),
    // The RAW pause, not the adapter's: the adapter's cancels this very
    // ladder, and the settle calls it from inside the ladder's last rung.
    pause: () => TrackPlayer.pause(),
    seekTo: (seconds) => TrackPlayer.seekTo(seconds),
    // The ladder's only evidence. `isPlaying()` used to be here too and is
    // deliberately gone: it reports the player's INTENT, which is true the
    // moment play() is accepted and says nothing about whether audio is
    // happening. Believing it is what made the Now Playing card count
    // forward over silence — see `quiet` in musicAutoResume.
    getProgress: () => TrackPlayer.getProgress(),
  },
  { onInterrupted: announceInterruption }
);

/**
 * ── EVERY COMMAND IS ANSWERED NATIVELY, AND THAT IS THE POINT ───────────────
 *
 * Mark, 2026-12-17: "when out of the app the music controller on press of play
 * goes back to pause right away on its own without ever playing anything."
 *
 * `handling: 'native'` means a press out of the app runs ONE line inside the
 * player — `player.play()` (ios/TrackPlayer.swift, makeCommandHandlers) — and
 * sends nothing to this runtime. That is a real virtue: it is instant, and it
 * works when the app is SUSPENDED, which out of the app it very often is. Ten
 * minutes after the music pauses the keeper lets the audio session go, iOS
 * suspends the process, and from then on a press has no JS to be answered by.
 *
 * The first attempt at this bug moved play/pause to `'js'` so the app could
 * mend the player at the moment of the press. It works awake and it is dead
 * asleep, which is exactly the half Mark was pressing (2026-12-17, on the
 * build that shipped it: "it's 1" — the suspended case). So the press is the
 * player's again, and the mending happens BEFORE the press instead, while
 * something is still running to do it:
 *
 *   · `ended` — the queue played out and AVPlayer is parked at the end of its
 *     item, where `play()` does nothing until something seeks back. Rewound
 *     the moment the state arrives: see rewindEndedQueue.
 *   · `error` (the player's `.failed`) — the item died mid-pocket and only
 *     `retry()` re-prepares it. Done when the resume ladder gives up: see
 *     `settle` in musicAutoResume.
 *
 * Both matter because `handlePlaybackStateChange` refuses to leave either
 * state on a paused report, so the reported rate stays 0 and the button
 * springs back having made no sound — and nothing had cleared the Now Playing
 * card, so the press lands on a control that looks alive. Out of the app the
 * card's only control IS play: no track row to re-tap, no "Try again" to reach.
 *
 * KEEP THIS NATIVE. Anything that needs the app awake to answer a transport
 * button is a button that does nothing with the screen off, which is the one
 * place these buttons exist for.
 */
const setNativeCommands = (nextEnabled) =>
  Promise.resolve(
    TrackPlayer.setCommands({
      capabilities: [
        PlayerCommand.Previous,
        PlayerCommand.PlayPause,
        ...(nextEnabled ? [PlayerCommand.Next] : []),
        PlayerCommand.Seek,
      ],
      handling: 'native',
    })
  );

/**
 * A queue handed over but not yet started, whose state may not be asked.
 *
 * `getPlaybackState` is a BLOCKING-SYNCHRONOUS read on the JS thread
 * (TrackPlayerBridge.mm) while `setMediaItems` is a void method queued to the
 * main one, so in the moment between the handover and the play it still
 * answers with the LAST queue's `error` or `ended`. Mending on that reading
 * would re-prepare an item nobody is listening to any more and put
 * "reconnecting" over a track that is starting perfectly well.
 *
 * A fresh queue is a fresh item at its top in any case: there is nothing there
 * to mend.
 */
let queueIsFresh = false;

/**
 * How many songs the native player holds, counted here and not asked for: the
 * getter answers at once while the calls below wait their turn on the main
 * thread, so a second change right after a first would be told the old number.
 */
let loaded = 0;

/**
 * Hand the player a queue WITHOUT EMPTYING IT FIRST (iOS).
 *
 * `setMediaItems` is a clear and an add, and the clear closes the audio session
 * (ios AudioPlayer.clear, `deactivateAudioSession`). iOS stops the silent keepers
 * with it (services/audioSessionKeeper), so the session goes mixable, and the
 * lock-screen card goes to another app while this one plays on. Read in the
 * phone's log on 2026-12-30, at every other song change.
 *
 * So the new queue goes in FRONT, is skipped to, and the old one is dropped from
 * behind it. In front, so that the index the player reports for the skip is
 * already the new queue's own.
 */
const giveQueue = (items, startIndex) => {
  const old = loaded;
  loaded = items.length;
  if (Platform.OS !== 'ios' || old === 0) return TrackPlayer.setMediaItems(items, startIndex);
  TrackPlayer.insertMediaItems(0, items);
  TrackPlayer.skipToIndex(startIndex);
  TrackPlayer.removeMediaItems(items.length, items.length + old);
  return undefined;
};

/**
 * Play from IN the app — getting the player out of a dead state first if it
 * is parked in one.
 *
 * The transport bar and the music page, not the lock screen: a press out of
 * the app never reaches this runtime and must not need to (see
 * setNativeCommands). In front of you the same two dead states are survivable
 * — a track row re-tapped rebuilds the queue, and an exhausted ladder leaves
 * its sentence on screen with the tap that climbs again — but there is no
 * reason to make somebody find the workaround when the press can just work.
 */
const resumePlayback = () => {
  if (queueIsFresh) {
    queueIsFresh = false;
    return TrackPlayer.play();
  }
  let state = null;
  try {
    state = TrackPlayer.getPlaybackState();
  } catch {
    // A player that will not say where it is gets a plain press.
  }
  if (state === PlaybackState.Error) {
    // `retry()` is the only thing that re-prepares a failed item, and the
    // ladder is where it lives: it re-prepares, seeks back to where the music
    // was, plays, and keeps climbing if the connection is still coming back.
    // It also puts "reconnecting" on the bar, which a press that makes no
    // sound otherwise has no words for.
    return musicAutoResume.resumeNow();
  }
  // Back to the top of the item AVPlayer is parked at the end of. Harmless on
  // a queue that is merely paused — this only runs for `ended`.
  if (state === PlaybackState.Ended) TrackPlayer.seekTo(0);
  return TrackPlayer.play();
};

/**
 * The last thing asked of the player. Starting waits a moment for the audio
 * session (takeAudioSession), and whoever pauses, clears or picks another song in
 * that moment must not have the first one start over them.
 */
let asked = 0;

const nativeAdapter = {
  async setup() {
    if (!nativePlayerReady) {
      await Promise.resolve(
        TrackPlayer.setupPlayer({
          contentType: 'music',
          handleAudioBecomingNoisy: true,
          // OFF, and deliberately. When true (the player's default) any
          // ICY/ID3 metadata the file carries OVERWRITES the queued item's
          // title, artist and artwork on the lock screen — see
          // handleMetadataReceived in the package's TrackPlayer.swift, which
          // calls updateMetadata with whatever the stream said.
          //
          // That is right for radio, where the stream is the only thing that
          // knows what is playing, and wrong for a library, where the POND
          // knows: the name a person typed lives in originalName and is what
          // every list in the app shows. Leaving it on means a file whose
          // embedded tag disagrees — an old upload, or a download that never
          // had one — quietly replaces the name you just chose, seconds after
          // playback starts, on the one screen you cannot correct it from.
          autoUpdateMetadataFromStream: false,
          android: {
            wakeMode: 'network',
            taskRemovedBehavior: 'stop',
          },
        })
      );
      nativePlayerReady = true;
    }
    await setNativeCommands(false);
  },
  // The three deliberate stops cancel the resume ladder. Pause is the one
  // that matters: a rung still pending would otherwise start the music again
  // seconds after somebody silenced it.
  setQueue: (items, startIndex) => {
    asked += 1;
    musicAutoResume.cancel();
    queueIsFresh = true;
    return Promise.resolve(giveQueue(items, startIndex));
  },
  // Changes what the lock screen shows for an item already in the queue,
  // without touching playback — see the controller's renameInQueue.
  updateMetadata: (index, metadata) =>
    Promise.resolve(TrackPlayer.updateMetadata(index, metadata)),
  play: async () => {
    asked += 1;
    const mine = asked;
    if (Platform.OS === 'ios') await takeAudioSession();
    return mine === asked ? resumePlayback() : undefined;
  },
  pause: () => {
    asked += 1;
    musicAutoResume.cancel();
    return Promise.resolve(TrackPlayer.pause());
  },
  previous: () => Promise.resolve(TrackPlayer.skipToPrevious()),
  next: () => Promise.resolve(TrackPlayer.skipToNext()),
  seekTo: (seconds) => {
    // Where a resume belongs is now where the user just put the playhead.
    musicAutoResume.noteSeek(seconds);
    return Promise.resolve(TrackPlayer.seekTo(seconds));
  },
  clear: () => {
    asked += 1;
    musicAutoResume.cancel();
    loaded = 0;
    return Promise.resolve(TrackPlayer.clear());
  },
  setNextEnabled: (enabled) => setNativeCommands(enabled),
  /**
   * Repeat and shuffle are the PLAYER's, not this app's.
   *
   * Mark, 2026-12-28: "an option for replay all or replay one and shuffle."
   * Both are native settings, which is the whole reason they are worth having:
   * a track that ends on the lock screen, in the car, or with the phone in a
   * pocket is followed by the right next one with no JS awake to pick it. The
   * enum's own values are the strings this app stores ('off' | 'all' | 'one'),
   * so the mode travels as itself.
   *
   * On the DEFAULT export, like every other call in here — see the note on the
   * import in MusicPlayerContext and context/__tests__/rntpNamedImports.
   */
  setRepeatMode: (mode) => Promise.resolve(
    TrackPlayer.setRepeatMode(REPEAT_NATIVE[mode] || RepeatMode.Off),
  ),
  setShuffle: (enabled) => Promise.resolve(TrackPlayer.setShuffleEnabled(!!enabled)),
};

export const musicPlayerService = createMusicPlayerController(nativeAdapter);

/**
 * Say the lock-screen card again, exactly as it was. For when somebody else
 * emptied it (services/musicCard). An update that names no field changes none,
 * and the player re-reads its own position and rate while it is at it, so the
 * sound is not touched and the glyph is the truth.
 */
export function republishCard() {
  if (Platform.OS !== 'ios') return;
  try {
    const index = TrackPlayer.getActiveMediaItemIndex();
    if (index != null) TrackPlayer.updateMetadata(index, {});
  } catch {
    // A player that is not up yet has no card.
  }
}

/**
 * A queue that played out, put back to the start of its last track.
 *
 * Belt and braces for the `ended` half of the press above, and the half that
 * holds even when this runtime is NOT awake to hear the press. It is done here
 * because here the audio has only just stopped, so the app is certainly still
 * running; ten minutes later the keeper has let the session go, the app can be
 * suspended, and a press then is answered by the player alone — which is fine
 * once the playhead is somewhere `play()` works from.
 *
 * iOS only. Media3 seeks to the default position for a play button on an ended
 * player itself, and a seek there while play intent is still set would start
 * the music rather than wait for the press.
 */
const rewindEndedQueue = (state) => {
  if (Platform.OS !== 'ios' || state !== PlaybackState.Ended) return;
  try {
    TrackPlayer.seekTo(0);
  } catch {
    // Nothing to rewind is nothing to mend.
  }
};

const handleNativePlaybackEvent = async (event) => {
  if (event?.type === Event.MediaItemTransition) {
    musicAutoResume.noteTrackChanged();
    await musicPlayerService.handleActiveIndexChanged(event.index);
  } else if (event?.type === Event.RemoteNext) {
    await musicPlayerService.next();
  } else if (event?.type === Event.PlaybackError) {
    // The event this app used to not be listening to at all.
    musicAutoResume.handleError(event);
  } else if (event?.type === Event.PlaybackStateChanged) {
    musicAutoResume.noteStateChange(event.state);
    rewindEndedQueue(event.state);
  }
};

const forward = (type) => {
  // The promise is returned, not just swallowed: nothing native reads it, and
  // it is what lets a test wait for a press to have been acted on.
  TrackPlayer.addEventListener(type, (event) =>
    handleNativePlaybackEvent({ ...event, type }).catch(() => {}));
};

forward(Event.MediaItemTransition);
// Both of these are the fix for background playback dying on a blip: the
// error is what says it died, and the state is what lets the ladder tell a
// recovery from a queue that simply ended.
forward(Event.PlaybackError);
forward(Event.PlaybackStateChanged);

if (Platform.OS === 'android') {
  TrackPlayer.registerBackgroundEventHandler(() => handleNativePlaybackEvent);
}
