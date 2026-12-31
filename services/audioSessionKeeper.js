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
 * own rule, so this uses it: while music is playing, expo-video players of
 * our own are kept playing with `audioMixingMode: 'doNotMix'`. That mode
 * outranks every other player's, so each of expo-video's recomputes now
 * REMOVES `.mixWithOthers` instead of inserting it, whatever the grid or the
 * viewer is doing.
 *
 * The keepers play SILENCE (assets/keeper-silence.wav, ten seconds of zeros),
 * have no view, and keep going in the background, which is where the lock
 * screen is.
 *
 * --- NOT MUTED: a muted player hides the card -------------------------------
 *
 * Four keepers were muted, and the phone's own log (2026-12-16, a track
 * playing, Control Center saying "Not Playing") shows why none of them held
 * the card: the session was NOT mixable, the music was playing, Turtle had
 * set its Now Playing info, and iOS still named nobody. What it did record,
 * for each muted keeper, was "DoesntActuallyPlayAudio = YES". A muted player
 * that is playing tells the system the app is not really playing audio, and
 * the system believes it over the music beside it. The one keeper that ever
 * showed a card (the looped chime) showed it only in the instants between
 * laps, when it was not playing. That was read as the card BLINKING OUT at
 * the lap end. It was the reverse: the card got IN there.
 *
 * So the keepers are unmuted and what they play is silence. To the system
 * that is a player really outputting audio: expo-video drops
 * `.mixWithOthers` for it without being asked, and nothing says the app
 * "doesn't actually play".
 *
 * --- THE HALF LAP IS MEASURED, NOT TIMED (2026-12-17) -----------------------
 *
 * Mark, having run the two keepers for a day: "make the music notifier widget
 * outside of the app not jump in and out of notification every few seconds".
 *
 * With the screen off the keepers are the ONLY expo-video players alive —
 * every other one in this app belongs to a grid cell, a viewer page or a
 * lightbox — so the only thing that can call `setAudioSession` at all is a
 * keeper reaching the end of its own lap. If the two are properly half a lap
 * apart that recompute always finds the other one playing and nothing moves.
 * The card blinking means the half lap was not there. Two reasons it was not:
 *
 *   THE OFFSET WAS TAKEN FROM A WALL CLOCK. `start()` played the first, waited
 *   STAGGER_MS on a JS timer, and played the second. But `play()` on a player
 *   whose item has not finished loading returns at once and begins LATER, when
 *   it is ready — and the two load at different moments. The real offset is
 *   between the two instants they actually began, which could be anything,
 *   including nothing. Landing near zero means both pause at the same lap end,
 *   for ever, and the card leaves at every one of them.
 *
 *   AND NOTHING NOTICED FOR THREE MINUTES. `GAP_CHECK_MS` was three minutes,
 *   so even when the drift watcher did its job the card could blink ninety
 *   times first.
 *
 * So the offset is now read off the PLAYERS: both are played, and once both
 * are actually advancing the second is seeked to half a lap ahead of where the
 * first has got to. The gap is then looked at about once a lap rather than
 * once every ninety of them. And the lap itself is ten seconds instead of two
 * (assets/keeper-silence.wav, the same 22050 Hz mono 16-bit PCM, just longer),
 * which is five times fewer ends to cover, five times less drift between
 * checks, and — if one is ever missed anyway — a blink a minute instead of
 * thirty.
 *
 * --- TWO players, half a lap apart, and what was tried first -----------------
 *
 * Each of these was judged on the phone, with a track playing:
 *
 *   1. ONE player looping the two-second focus chime. Mark: "the music widget
 *      outside the app keeps popping up and then popping out in a loop". At
 *      the end of an item AVPlayer pauses, expo-video sees `isPlaying` go
 *      false and recomputes the session with no `doNotMix` player playing, so
 *      `.mixWithOthers` goes back in; the loop then seeks to zero and plays,
 *      and it comes back out. Once per lap, the card left and returned. (That
 *      reading had it backwards: see NOT MUTED above.)
 *   2. An hour of silence (8 kHz AAC) at a twentieth of its speed: no card at
 *      all on the lock screen.
 *   3. Four hours of the same silence at normal speed: Control Center said
 *      "Not Playing" with the track playing. So it was never the rate. That
 *      file does not count as playing at all (a 254 bit/s AAC stream; why
 *      iOS will not run it was not chased).
 *
 *   4. Two muted players on the chime, half a lap apart: "Not Playing" again.
 *      No gaps left, so no card left. See "NOT MUTED" above.
 *
 * There are still TWO keepers on the same file, started
 * half a lap apart. When one reaches its end and pauses for an instant, the
 * other is in the middle of its lap, still playing, still `doNotMix`, and
 * expo-video's recompute finds it.
 *
 * They can drift toward each other (each lap's restart costs a few
 * milliseconds, not the same few for both), so the gap is checked every few
 * minutes and the second player is moved back to half a lap when it has
 * closed up. Moving it is a seek, which is itself an instant of not playing,
 * so it is only done while the first is safely inside its lap.
 *
 * --- A PAUSE RESTS: nothing of ours may play (2026-12-30) --------------------
 *
 * Mark, of Control Center: "on click for pause the glyph changes back to play
 * on its own after a few seconds".
 *
 * Until then a pause kept both keepers playing for ten minutes, first out loud
 * (2026-12-16) and then muted (2026-12-25, after the same complaint about the
 * lock screen), so that no video could take the session and the paused card
 * with it. The phone's own log says what that cost: the session is held as
 * PLAYING for as long as any player in the app plays, muted or not, and every
 * lap end tells the system "playing" once more. Two keepers half a lap apart
 * is one of those every five seconds, over a card that had just said paused.
 *
 * So a pause leaves nothing playing. HOW is the delicate part, because the
 * obvious way loses the card:
 *
 *   PAUSING a keeper makes expo-video recompute the session. The second of the
 *   two leaves nobody playing, the session goes mixable, and iOS drops the app
 *   from Now Playing ("because of new interruption style", in its words).
 *   FREEING a keeper stops it without a recompute (`VideoPlayer.deinit`), so
 *   the session stays the music's. It does empty the card (services/musicCard),
 *   which is why `afterFree` is called to put it back.
 *   BUILDING a keeper recomputes too. A pair built when the music comes back
 *   would go up with the music already playing and no keeper beside it, mixable
 *   for an instant, and an app that lost its place then is not given it back
 *   until its next start. So the replacements are built at the pause, while the
 *   old pair is still playing, and simply played when they are wanted.
 *
 * The price: a video that plays while the music is paused may take the paused
 * card, as it could before the first of those fixes. The music starting again
 * brings it back.
 *
 * It must NOT set `showNowPlayingNotification`: assigning that property, even
 * to false, makes expo-video's NowPlayingManager clear the system's Now
 * Playing info when its own list is empty (ios/NowPlayingManager.swift
 * `unregisterPlayer`), which is the music's card. And it never assigns
 * `playbackRate`.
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

// One lap of the keeper's file (assets/keeper-silence.wav), in seconds.
export const KEEPER_LAP_S = 10;
// Where the second keeper rides: half a lap ahead of the first, so it is in
// the middle of its own lap whenever the first reaches an end.
export const STAGGER_S = KEEPER_LAP_S / 2;
// How often the gap between the two is checked while holding: about a lap.
export const GAP_CHECK_MS = KEEPER_LAP_S * 1000;
// When the gap needs mending but the first keeper is near an end of its lap.
export const GAP_RETRY_MS = 300;
// Closer than this to each other (either way round the lap) and the second
// keeper is put back to half a lap.
export const GAP_MIN_S = 1;
// How often the pair is looked at while waiting for both to start moving.
export const START_POLL_MS = 150;
// …and how many of those looks before the offset is set on trust anyway. A
// player that never reports a position is a player this cannot help; setting
// the offset blind is what the old wall clock did, and is no worse.
export const START_TRIES = 20;
// Between building the idle pair and freeing the playing one at a pause: the
// recomputes the building asked for must have run while somebody still played.
export const REST_SETTLE_MS = 250;
// A song being loaded says "not playing" for an instant, exactly as a pause does.
// Only one that lasts this long is a pause.
export const PAUSE_SETTLE_MS = 200;
// Taking the session: how often the throwaway player is asked whether it has
// begun, how many times, and how long each change is given to reach the system.
export const TAKE_POLL_MS = 25;
export const TAKE_TRIES = 20;
export const TAKE_SETTLE_MS = 80;

let first = null;
let second = null;
let broken = false;
let holding = false;
// Has the second keeper been started half a lap behind the first?
let staggered = false;
let staggerTimer = null;
let gapTimer = null;

const clearTimer = (t) => { if (t != null) clearTimeout(t); return null; };

/** The source, required lazily so a bundler without the asset cannot throw at import. */
function source() {
  // eslint-disable-next-line global-require, import/no-unresolved
  return require('../assets/keeper-silence.wav');
}

function build() {
  const p = VideoModule.createVideoPlayer(source());
  // Never muted: see "NOT MUTED". The file is silence, so nothing is heard.
  p.muted = false;
  p.volume = 1;
  p.loop = true;
  p.audioMixingMode = 'doNotMix';
  p.staysActiveInBackground = true;
  return p;
}

function ensurePlayers() {
  if (first && second) return true;
  if (broken) return false;
  if (!VideoModule?.createVideoPlayer) { broken = true; return false; }
  try {
    first = build();
    second = build();
    staggered = false;
    return true;
  } catch {
    first = null;
    second = null;
    broken = true;
    return false;
  }
}

/** Players the system took back: forget them, build fresh ones next time. */
function drop() {
  first = null;
  second = null;
  staggered = false;
  staggerTimer = clearTimer(staggerTimer);
  gapTimer = clearTimer(gapTimer);
}

/** How far apart two positions are, round the lap: 0 to half a lap. */
export const lapGap = (a, b, lap = KEEPER_LAP_S) => {
  const d = (((b - a) % lap) + lap) % lap;
  return Math.min(d, lap - d);
};

/** Look at the gap in `delay` ms, mend it if it has closed, and look again. */
function watchGap(delay = GAP_CHECK_MS) {
  gapTimer = clearTimer(gapTimer);
  if (!holding) return;
  gapTimer = setTimeout(() => {
    gapTimer = null;
    if (!holding || !first || !second || !staggered) { watchGap(); return; }
    let next = GAP_CHECK_MS;
    try {
      const a = Number(first.currentTime);
      const b = Number(second.currentTime);
      if (Number.isFinite(a) && Number.isFinite(b) && lapGap(a, b) < GAP_MIN_S) {
        // Only while the first is well inside its lap: the seek is an instant
        // of the second not playing, and the first has to cover it.
        if (a > 0.2 && a < STAGGER_S - 0.2) second.currentTime = a + STAGGER_S;
        else next = GAP_RETRY_MS;
      }
    } catch {
      drop();
      return;
    }
    watchGap(next);
  }, delay);
}

/**
 * Put the second keeper half a lap ahead of the first, ONCE BOTH ARE MOVING.
 *
 * The waiting is the point. `play()` on a player whose item is still loading
 * returns immediately and begins when it is ready, so an offset applied at
 * that moment is an offset between two things that have not started. This
 * polls until both report a position, and only then seeks — at which point
 * `first` is a fraction of a second into a ten-second lap, which is as safe a
 * moment as there is to have `second` not playing for an instant.
 */
function beginStagger() {
  if (staggerTimer != null) return;
  let tries = 0;
  const look = () => {
    staggerTimer = null;
    if (!holding || !first || !second || staggered) return;
    tries += 1;
    let a;
    let b;
    try {
      a = Number(first.currentTime);
      b = Number(second.currentTime);
    } catch {
      drop();
      return;
    }
    const moving = Number.isFinite(a) && Number.isFinite(b) && a > 0 && b > 0;
    if (!moving && tries < START_TRIES) {
      staggerTimer = setTimeout(look, START_POLL_MS);
      return;
    }
    try {
      second.currentTime = (a + STAGGER_S) % KEEPER_LAP_S;
      staggered = true;
    } catch {
      drop();
    }
  };
  staggerTimer = setTimeout(look, START_POLL_MS);
}

function start() {
  if (!ensurePlayers()) return;
  try {
    // BOTH, always. They begin together and are moved apart once they are
    // both really playing; starting them apart is what could not be trusted.
    // Already half a lap apart (paused together and held again) and this
    // simply resumes them where they were.
    first.play();
    second.play();
  } catch {
    // Players the system took back. Fresh ones next time they are wanted.
    drop();
    return;
  }
  if (!staggered) beginStagger();
  if (gapTimer == null) watchGap();
}

function stop() {
  // A stagger that never completed is started over next time.
  staggerTimer = clearTimer(staggerTimer);
  gapTimer = clearTimer(gapTimer);
  if (!first || !second) return;
  try {
    first.pause();
    second.pause();
  } catch {
    drop();
  }
}

/**
 * Hold the session for the music (true) or let it go (false). Safe to call
 * from a render effect: it never throws.
 *
 * Holding again while already holding plays the keepers AGAIN on purpose: the
 * system pauses them when another app interrupts (a call, another player),
 * and nothing tells this module. The music coming back is the moment to put
 * them back, and `play()` on a playing player is nothing.
 */
export function holdAudioSession(on) {
  const want = !!on;
  if (!want && !holding) return;
  holding = want;
  if (want) start();
  else stop();
}

/** Free a player, or at least stop it. */
function free(p) {
  try {
    p.release();
  } catch {
    try { p.pause(); } catch { /* already gone */ }
  }
}

/**
 * The music paused with a track still loaded: stop, and keep the session. See
 * "A PAUSE RESTS" for why this frees instead of pausing, and why the next pair
 * is built first. `afterFree` puts the card back.
 */
export function restAudioSession(afterFree) {
  if (!holding) return;
  holding = false;
  const old = [first, second].filter(Boolean);
  drop();
  if (!old.length) return;
  ensurePlayers();
  setTimeout(() => {
    old.forEach(free);
    try { afterFree?.(); } catch { /* no card to put back */ }
  }, REST_SETTLE_MS);
}

const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

/**
 * Make the session the music's BEFORE the music starts. Never throws.
 *
 * iOS gives the card to an app at the instant it STARTS playing with a session
 * nobody else may mix with, and does not look again until its next start. Any
 * video player alive, and the keepers' own building, leaves the session mixable;
 * the keepers only mend that once they play, which is after the music has begun.
 * So the first song after opening the app had no card (phone log, 2026-12-30:
 * "[Mixable] starting playing", then nothing).
 *
 * One silent player plays for a moment, which is what makes the session ours,
 * and is FREED, which leaves it ours (see "A PAUSE RESTS") and leaves nobody
 * playing, so that the music's own start is the one that counts. The pair is
 * built first: building it later would undo this.
 */
export async function takeAudioSession() {
  if (holding || !ensurePlayers()) return;
  let p = null;
  try {
    p = build();
    p.play();
    for (let i = 0; i < TAKE_TRIES && !p.playing; i += 1) {
      // eslint-disable-next-line no-await-in-loop
      await wait(TAKE_POLL_MS);
    }
    await wait(TAKE_SETTLE_MS);
  } catch {
    // The music starts without it, as it always could.
  }
  if (!p) return;
  free(p);
  await wait(TAKE_SETTLE_MS);
}

/** Rest, unless the music is back within `PAUSE_SETTLE_MS`. Returns the way to call it off. */
export function restSoon(afterFree) {
  const timer = setTimeout(() => restAudioSession(afterFree), PAUSE_SETTLE_MS);
  return () => clearTimeout(timer);
}

/** Whether the keeper is currently asked to hold. For tests and diagnostics. */
export const isHoldingAudioSession = () => holding;

/** Test seam: forget the players and the flags. */
export function _resetAudioSessionKeeper() {
  drop();
  broken = false;
  holding = false;
}
