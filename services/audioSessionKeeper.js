/**
 * audioSessionKeeper - keeps the lock-screen music controller while music plays.
 *
 * Mark, 2026-12-16: "the music playing from web search, or from a notification
 * in messages or other means sometimes does not show the music controller when
 * on lockscreen or when outside the app. Fix this so that if turtle plays music
 * [...] the music controller is persistent and available outside the app."
 *
 * --- Why it went missing (read in the two libraries' iOS source) -------------
 *
 * There is ONE audio session per app, and two libraries here write to it.
 *
 *   - @rntp/player (the music) sets the category to `.playback` exactly once,
 *     in `setupPlayer`. `play()` only re-activates the session; it never sets
 *     the category again (ios/TrackPlayer.swift, ios/player/AudioPlayer.swift).
 *   - expo-video recomputes the session on EVERY video player event: created,
 *     played, paused, muted, released (ios/VideoManager.swift `setAudioSession`).
 *     Unless a video is audibly playing it inserts `.mixWithOthers`, and its own
 *     comment says what that costs: "The now playing notification won't be
 *     shown if we allow the audio to mix with others".
 *
 * So the first muted grid preview, live photo, viewer page or focus chime
 * after launch left the session mixable, and nothing ever set it back. From
 * then on the music played with no lock-screen card, no Control Center
 * controls, and other apps' audio free to play over it. "Sometimes" was
 * "whenever any video player had existed since the app started".
 *
 * --- What this does about it ------------------------------------------------
 *
 * There is no audio-session module in the build (no expo-audio, no expo-av;
 * adding one is a native dependency and cannot ship over the air), and the
 * music library has no call that re-sets the category short of tearing the
 * player down. The only hand on the session reachable from JS is expo-video's
 * own rule, so this uses it: while music is playing, one expo-video player of
 * our own is kept playing with `audioMixingMode: 'doNotMix'`. That mode
 * outranks every other player's, so each of expo-video's recomputes now
 * REMOVES `.mixWithOthers` instead of inserting it, whatever the grid or the
 * viewer is doing.
 *
 * The keeper is muted (it is never heard), has no view, and keeps going in
 * the background, which is where the lock screen is.
 *
 * --- It must never reach the end of its file ---------------------------------
 *
 * The first version looped the two-second focus chime. Mark, the same day:
 * "the music widget outside the app keeps popping up and then popping out in a
 * loop". At the end of an item AVPlayer pauses, expo-video sees `isPlaying`
 * go false and recomputes the session with no `doNotMix` player playing, so
 * `.mixWithOthers` goes back in; its loop then seeks to zero and plays, and
 * it comes back out. Once per lap of the file, the card left and returned.
 *
 * So the file is four hours of silence (assets/silence-long.m4a, 8 kHz mono
 * AAC, under 1 MB): one lap is four hours of unbroken music, and the worst
 * that is left is a single blink at the end of it.
 *
 * It is played at NORMAL speed, and that is measured too. The second version
 * played an hour of silence at a twentieth of its speed to stretch the lap to
 * twenty hours; on the phone the card then never appeared at all (lock screen
 * checked with a track playing, 2026-12-16). A player crawling at that rate
 * is not one iOS, or expo-video's `isPlaying`, counts as playing. So the
 * rate is never assigned.
 *
 * --- A pause is not the end ---------------------------------------------------
 *
 * Letting go the instant the music pauses hands the session straight back to
 * the video players, and the paused card goes with it. So a pause LINGERS:
 * the keeper holds for a while longer (`lingerAudioSession`) and lets go only
 * if the music has not come back. Music that stops for good (no track) lets
 * go at once.
 *
 * It must NOT set `showNowPlayingNotification`: assigning that property, even
 * to false, makes expo-video's NowPlayingManager clear the system's Now
 * Playing info when its own list is empty (ios/NowPlayingManager.swift
 * `unregisterPlayer`), which is the music's card.
 */

// Guarded like focusChime: expo-video is native, absent under jest. Every
// export no-ops rather than throwing; a missing keeper must never stop music.
let VideoModule = null;
try {
  // eslint-disable-next-line global-require
  VideoModule = require('expo-video');
} catch {
  VideoModule = null;
}

// One lap of the keeper's file, in seconds. See "never reach the end".
export const KEEPER_LAP_S = 4 * 3600;
// How long a paused track keeps the session before the keeper lets go.
export const LINGER_MS = 10 * 60 * 1000;

let player = null;
let broken = false;
let holding = false;
let lingerTimer = null;

const clearLinger = () => {
  if (lingerTimer != null) { clearTimeout(lingerTimer); lingerTimer = null; }
};

/** The source, required lazily so a bundler without the asset cannot throw at import. */
function source() {
  // eslint-disable-next-line global-require, import/no-unresolved
  return require('../assets/silence-long.m4a');
}

function ensurePlayer() {
  if (player || broken) return player;
  if (!VideoModule?.createVideoPlayer) { broken = true; return null; }
  try {
    const p = VideoModule.createVideoPlayer(source());
    p.muted = true;
    p.loop = true;
    p.audioMixingMode = 'doNotMix';
    p.staysActiveInBackground = true;
    player = p;
    return p;
  } catch {
    broken = true;
    return null;
  }
}

/**
 * Hold the session for the music (true) or let it go (false). Safe to call
 * from a render effect: it never throws.
 *
 * Holding again while already holding plays the keeper AGAIN on purpose: the
 * system pauses it when another app interrupts (a call, another player), and
 * nothing tells this module. The music coming back is the moment to put it
 * back, and `play()` on a playing player is nothing.
 */
export function holdAudioSession(on) {
  const want = !!on;
  clearLinger();
  if (!want && !holding) return;
  holding = want;
  const p = want ? ensurePlayer() : player;
  if (!p) return;
  try {
    if (want) p.play();
    else p.pause();
  } catch {
    // A player the system took back. Try a fresh one next time it is wanted.
    player = null;
  }
}

/**
 * The music paused with a track still loaded: keep holding for `ms`, then let
 * go. Asking again while already lingering does not restart the clock, and a
 * hold in between cancels it.
 */
export function lingerAudioSession(ms = LINGER_MS) {
  if (!holding || lingerTimer != null) return;
  lingerTimer = setTimeout(() => {
    lingerTimer = null;
    holdAudioSession(false);
  }, ms);
}

/** Whether the keeper is currently asked to hold. For tests and diagnostics. */
export const isHoldingAudioSession = () => holding;

/** Test seam: forget the player and the flags. */
export function _resetAudioSessionKeeper() {
  clearLinger();
  player = null;
  broken = false;
  holding = false;
}
