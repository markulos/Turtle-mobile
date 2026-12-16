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
 * The keeper is muted (it is never heard), plays the focus chime's file on a
 * loop because that asset is already in the bundle, has no view, and keeps
 * going in the background, which is where the lock screen is. It runs only
 * while Turtle's own music is playing: that is exactly when Turtle already
 * owns the audio, so it takes nothing from any other app, and it costs a
 * muted two-second loop.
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

let player = null;
let broken = false;
let holding = false;

/** The source, required lazily so a bundler without the asset cannot throw at import. */
function source() {
  // eslint-disable-next-line global-require, import/no-unresolved
  return require('../assets/focus-complete.wav');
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
 * Hold the session for the music (true) or let it go (false). Idempotent, and
 * safe to call from a render effect: it never throws.
 */
export function holdAudioSession(on) {
  const want = !!on;
  if (want === holding && (player || broken)) return;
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

/** Whether the keeper is currently asked to hold. For tests and diagnostics. */
export const isHoldingAudioSession = () => holding;

/** Test seam: forget the player and the flags. */
export function _resetAudioSessionKeeper() {
  player = null;
  broken = false;
  holding = false;
}
