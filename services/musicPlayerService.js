import TrackPlayer, { Event, PlaybackState, PlayerCommand } from '@rntp/player';
import { Platform } from 'react-native';
import { createMusicPlayerController } from './musicPlayerController';
import { createAutoResume } from './musicAutoResume';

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
    seekTo: (seconds) => TrackPlayer.seekTo(seconds),
    getProgress: () => TrackPlayer.getProgress(),
    isPlaying: () => TrackPlayer.isPlaying(),
  },
  { onInterrupted: announceInterruption }
);

/**
 * ── THE PLAY BUTTON OUTSIDE THE APP IS OURS TO ANSWER ───────────────────────
 *
 * Mark, 2026-12-17: "when out of the app the music controller on press of play
 * goes back to pause right away on its own without ever playing anything."
 *
 * Every command here used to be `handling: 'native'`, which means the press on
 * the lock screen runs ONE line inside the player and nothing else:
 * `player.play()` (ios/TrackPlayer.swift, makeCommandHandlers). No event
 * reaches this runtime, so the app never learns a press happened and has no
 * say in what it does. For a healthy player that is exactly right — it is
 * instant and needs no JS awake. For a player parked in a DEAD STATE it is the
 * bug, because a bare `play()` cannot get out of either of the two:
 *
 *   · `ended` — the queue played out. AVPlayer is sitting at the end of its
 *     item, where `play()` is defined to do nothing until something seeks it
 *     back.
 *   · `error` (the player's `.failed`) — the item died, mid-pocket, and only
 *     `retry()` re-prepares it. `play()` on a failed item is a no-op for ever.
 *
 * And in BOTH, `handlePlaybackStateChange` explicitly refuses to leave the
 * state on a `.paused` report (`state != .failed && state != .ended`), so the
 * reported rate stays 0 and the button springs straight back to play — having
 * made no sound, exactly as described. Nothing had cleared the Now Playing
 * card, so the press lands on a control that looks alive. Out of the app there
 * is no way out of either state: the card's only control IS play, with no
 * track row to re-tap and no "Try again" sentence to reach.
 *
 * So PLAY/PAUSE IS HANDLED HERE and the rest stays native. Previous, Next and
 * Seek are each a single unambiguous move that wants no thought and no JS
 * runtime; a play press needs both (see resumePlayback). `hybrid` is what
 * splits them — per command, native or js — and the player picks which of the
 * two events to send by looking at its own state, so this side is simply told
 * "they meant play" or "they meant pause" and does that.
 *
 * Both platforms route a JS-side play/pause AROUND this (iOS calls
 * `player.play()` on the module; Android sends COMMAND_PLAY past the
 * ForwardingPlayer), so nothing below can loop back on itself.
 *
 * There is no in-car path in this app — no CarPlay scene, no Android Auto, no
 * browse tree — which is the one case the player's own docs warn off `'js'`.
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
      handling: 'hybrid',
      perCommandHandling: { [PlayerCommand.PlayPause]: 'js' },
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
 * Play — getting the player out of a dead state first if it is parked in one.
 *
 * Every press of play goes through here: the lock screen's, the transport
 * bar's, the music page's. The bar had the same hole as the card — it calls
 * the same `play()` — but in front of you it was survivable, because a track
 * row re-tapped rebuilds the queue from scratch and an exhausted ladder leaves
 * its sentence on screen with the tap that climbs again.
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
    musicAutoResume.cancel();
    queueIsFresh = true;
    return Promise.resolve(TrackPlayer.setMediaItems(items, startIndex));
  },
  // Changes what the lock screen shows for an item already in the queue,
  // without touching playback — see the controller's renameInQueue.
  updateMetadata: (index, metadata) =>
    Promise.resolve(TrackPlayer.updateMetadata(index, metadata)),
  play: () => Promise.resolve(resumePlayback()),
  pause: () => {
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
    musicAutoResume.cancel();
    return Promise.resolve(TrackPlayer.clear());
  },
  setNextEnabled: (enabled) => setNativeCommands(enabled),
};

export const musicPlayerService = createMusicPlayerController(nativeAdapter);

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
  } else if (event?.type === Event.RemotePlay) {
    // The lock screen, Control Centre or a headset button. Native did NOT act
    // on it — that is the point of the handling split — so the play is ours,
    // and ours knows how to get out of `ended` and `error`.
    await musicPlayerService.play();
  } else if (event?.type === Event.RemotePause) {
    // Also ours now, and it has to be: `pause()` is what cancels the resume
    // ladder, and a ladder left climbing would start the music again a few
    // seconds after somebody silenced it from the lock screen — the one place
    // this was unreachable from while the press was handled natively.
    await musicPlayerService.pause();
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
// The press on the lock screen, which native no longer answers by itself.
forward(Event.RemotePlay);
forward(Event.RemotePause);
// Both of these are the fix for background playback dying on a blip: the
// error is what says it died, and the state is what lets the ladder tell a
// recovery from a queue that simply ended.
forward(Event.PlaybackError);
forward(Event.PlaybackStateChanged);

if (Platform.OS === 'android') {
  TrackPlayer.registerBackgroundEventHandler(() => handleNativePlaybackEvent);
}
