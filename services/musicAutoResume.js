/**
 * musicAutoResume — surviving a network blip while the phone is in a pocket.
 *
 * Mark, 2026-11-18: "why music playing in the background when the app is
 * closed stops playing after a few minutes?"
 *
 * ── What was actually happening ──────────────────────────────────────────
 *
 * Nothing in this app is cached to disk: `setupPlayer` is called without a
 * `cache` config, so AVPlayer streams every second of every track live from
 * the pond. That is fine on a desk and fragile in a pocket — one lost
 * connection (Wi-Fi roaming to another access point, Wi-Fi handing over to
 * cellular, the tailnet re-keying, the pond answering a range read in 40
 * seconds as the logs show it sometimes does) and the item fails.
 *
 * And a failed item was TERMINAL. The native player sets `playWhenReady =
 * false` and `state = .failed` and stops there — correctly, because deciding
 * what to do next is not its job. It hands the decision up as
 * `Event.PlaybackError` and offers `retry()` to act on it.
 *
 * This app listened to two events — a media-item transition and a remote
 * Next — so it never heard the error and never called retry. Playback simply
 * ended, silently, with no screen on to say so. The delay before the silence
 * is the already-buffered audio draining: a few minutes, exactly as reported,
 * and the reason this never looked like a network fault.
 *
 * ── What this does ───────────────────────────────────────────────────────
 *
 * It is a LADDER, not a single retry: re-prepare the item, seek back to where
 * the music was, play, and if that did not take, wait a little longer and try
 * again. A blip that lasted one second costs one second of music; a blip that
 * lasts a minute still recovers.
 *
 * ── WHAT "IF THAT DID NOT TAKE" HAS TO MEAN (2026-12-17) ─────────────────
 *
 * The first version of this asked the player whether it was playing and
 * seeked back to the remembered position on every rung. Both were wrong, and
 * together they produced a lie you could watch: see `quiet()` for Mark's
 * description of his car stereo counting 4, 5, 6, 7 and snapping back to 4,
 * over and over, with no sound and a playhead that had never moved.
 *
 *   · AN ATTEMPT IS JUDGED BY THE PLAYHEAD, NOT BY THE PLAYER'S WORD.
 *     `isPlaying()` is intent — it is true the instant `play()` is accepted.
 *     Two readings of a position that really advanced is the only evidence
 *     that audio is happening, and it is now the only thing that ends a
 *     recovery.
 *   · THE SEEK BACK HAPPENS ONCE. Re-seeking each rung dragged the card
 *     backwards and threw away whatever progress an attempt had made.
 *   · AN ATTEMPT THAT MADE NO SOUND IS SILENCED BEFORE THE NEXT ONE.
 *     Otherwise it is left publishing a rate the system clocks forward on
 *     its own, which is the counting.
 *
 * Two more things keep it honest:
 *
 *   · it only ever retries what is worth retrying. The player classifies its
 *     own failures, and a `source` error (a 404, a container AVPlayer cannot
 *     read) will fail identically forever — retrying it would burn battery in
 *     a pocket and never make a sound.
 *
 *   · it gives up OUT LOUD. When the ladder is exhausted the caller is told,
 *     so the transport bar can say the connection went and offer the tap that
 *     starts again. Audio that stops needs a reason on screen; that was half
 *     of this bug.
 *
 * Deliberately dependency-free: timers and the player are injected, so the
 * whole ladder is exercised in milliseconds by its tests rather than being
 * the kind of thing you can only find out about on a phone, in a pocket,
 * twenty minutes in.
 */

/**
 * The ladder, in milliseconds between attempts.
 *
 * Front-loaded because most of these are momentary: a second after the
 * failure the connection is usually back. The long rungs are for walking out
 * of range of the house and back in — about two minutes of patience in total,
 * which is as long as this is likely to get to run at all. On iOS an app with
 * the audio background mode is kept awake BY the audio; once the sound stops
 * the system is free to suspend it, and a suspended app's timers do not fire.
 * So the early rungs are the ones that save a session and the late ones are a
 * bonus when something else is holding the app up.
 */
export const RESUME_DELAYS_MS = [1000, 2000, 4000, 8000, 15000, 30000, 60000];

/** How often playback position is remembered while a track plays. */
export const SAMPLE_MS = 1000;

/**
 * How far the playhead must REALLY move between two readings for the music
 * to count as playing.
 *
 * A quarter of a second against a one-second sample: generous enough that
 * the jitter in two bridge reads can never look like a stall, small enough
 * that a stall can never look like movement. Zero would be too strict — a
 * position can tick a hair without audio.
 */
export const MOVED_S = 0.25;

/**
 * Failures worth trying again.
 *
 * The player's own classification (see PlaybackErrorCode): `network` is a
 * transient connectivity fault and is the whole reason this file exists.
 * `unknown` is included because it is what an unclassifiable mid-stream drop
 * arrives as, and one wasted ladder is a far smaller cost than a listening
 * session ending in silence.
 *
 * `source` (a bad or missing file), `renderer` (the decoder) and
 * `play-not-permitted` (the web autoplay gate) are left out on purpose: each
 * will fail exactly the same way on every attempt.
 */
const RETRYABLE_CODES = ['network', 'unknown'];

export function isRetryable(code) {
  return RETRYABLE_CODES.includes(String(code || 'unknown'));
}

/** States in which there is a loaded track whose position is worth sampling. */
const LOADED_STATES = ['ready', 'buffering', 'playing'];

export function createAutoResume(player, options = {}) {
  const delays = Array.isArray(options.delays) && options.delays.length
    ? options.delays
    : RESUME_DELAYS_MS;
  const sampleMs = Number(options.sampleMs) > 0 ? Number(options.sampleMs) : SAMPLE_MS;
  const timers = options.timers || {};
  const startTimer = timers.setTimeout || setTimeout;
  const stopTimer = timers.clearTimeout || clearTimeout;
  const startSampler = timers.setInterval || setInterval;
  const stopSampler = timers.clearInterval || clearInterval;
  const onInterrupted = options.onInterrupted || (() => {});

  let attempt = 0;
  let timer = null;
  let sampler = null;
  /**
   * Where the music was when it stopped.
   *
   * `retry()` re-prepares the item from the beginning, so without this a blip
   * ninety seconds into a track restarts the track. Sampled on a clock rather
   * than read at the moment of failure because a failed AVPlayerItem's own
   * reported time is not something to build a resume on.
   */
  let lastPosition = 0;
  let recovering = false;
  let failure = null;
  /**
   * A settle in flight — see `settle()`. One-shot: the next thing the player
   * says about itself clears it, whether that is a failure or a loaded state.
   */
  let settling = false;
  /** The playhead at the previous reading, and whether it had really moved. */
  let previousSample = null;
  let advancing = false;
  /** Whether the one seek back to where the music was has been done. */
  let seeked = false;

  const clearLadder = () => {
    if (timer) {
      stopTimer(timer);
      timer = null;
    }
    attempt = 0;
    recovering = false;
    failure = null;
    seeked = false;
  };

  /** The real playhead, or null if the player will not say. */
  const positionNow = () => {
    try {
      const position = Number(player.getProgress()?.position);
      return Number.isFinite(position) ? position : null;
    } catch {
      // A player between items has no progress to report.
      return null;
    }
  };

  const recovered = () => {
    clearLadder();
    // Takes the sentence back off the screen by itself: the music is the
    // answer, and being told about a problem that has already fixed itself is
    // worse than not being told.
    onInterrupted(null);
  };

  /**
   * Read the playhead, and decide from TWO readings whether it is moving.
   *
   * This is the only honest evidence that audio is happening. The player's
   * own `isPlaying()` is its INTENT — it says yes the moment `play()` is
   * accepted, whether or not a byte ever arrives — and the ladder used to
   * believe it. See `quiet()` for what believing it looked like on a car
   * stereo.
   */
  const sample = () => {
    const position = positionNow();
    if (position == null) return;
    advancing = previousSample != null && position > previousSample + MOVED_S;
    previousSample = position;
    // Where to come back to. Kept on a clock rather than read at the moment
    // of failure, because a failed AVPlayerItem's own reported time is not
    // something to build a resume on.
    if (position > 0) lastPosition = position;
    // The ladder's rungs check this too, but a recovery can also arrive
    // between them — the connection returning while AVPlayer was still
    // buffering the attempt before.
    if (recovering && advancing) recovered();
  };

  const ensureSampling = () => {
    if (!sampler) sampler = startSampler(sample, sampleMs);
  };

  const endSampling = () => {
    if (sampler) {
      stopSampler(sampler);
      sampler = null;
    }
  };

  /**
   * Give up, but leave the player READY rather than FAILED.
   *
   * This is the difference between a lock screen you can press and one you
   * cannot. A failed item is a dead end for the play button: the press is
   * answered inside the player by a bare `play()`, and `play()` on a failed
   * item does nothing, for ever — the button springs straight back having
   * made no sound. `retry()` is the only thing that re-prepares the item, and
   * nothing out of the app can reach it, so it has to be done HERE, while we
   * still have a runtime, rather than when the press arrives.
   *
   * `retry()` re-prepares WITHOUT playing (it loads the source and lands in
   * `ready`), which is exactly what is wanted: the music must not come back
   * on by itself two minutes after it died, in a pocket. The pause before it
   * makes that certain — it drops the play intent the last rung set, so a
   * re-prepared item cannot inherit it.
   *
   * If the connection is still down this fails again, and that failure is
   * SWALLOWED: it is the one we already gave up on, and letting it through
   * would start a second ladder on top of the one that just ended. The player
   * then stays failed and the press stays dead — no worse than before, and
   * the bar still has the sentence and the tap that climbs again.
   */
  const settle = () => {
    settling = true;
    try {
      player.pause?.();
      player.retry();
    } catch {
      settling = false;
    }
  };

  /**
   * Take the lie off the card.
   *
   * Mark, 2026-12-17, watching his car stereo while the app was closed: "it
   * will start let's say four seconds and then it will play to seven and then
   * restart and go back to four seconds but nothing is playing at all […]
   * when I go on the app, it was never playing to begin with."
   *
   * That was this ladder, and it was two mistakes compounding. An attempt
   * that makes no sound still leaves `play()` accepted and a RATE OF 1
   * published to the system — and the system's Now Playing clock then TICKS
   * THAT FORWARD BY ITSELF, with no audio and no further word from us. So the
   * car counted 4, 5, 6, 7 off its own clock. Then the next rung seeked back
   * to the same remembered position and the count snapped to 4 and set off
   * again. A whole minute of that could pass with the real playhead never
   * having moved a millisecond, which is why the app said it had never been
   * playing: it had not.
   *
   * Pausing publishes rate 0, which stops the system's clock. A card frozen
   * where the music really is, is telling the truth; a card counting over
   * silence is not.
   */
  const quiet = () => {
    try {
      player.pause?.();
    } catch {
      // A player that will not pause is one we cannot quieten.
    }
  };

  /**
   * Start a ladder from a clean slate of OBSERVATIONS, not just counters.
   *
   * `advancing` is the previous reading's verdict, and it is very likely to
   * be `true` at the instant something fails — the music was playing a second
   * ago. Carried into the first rung it would read as "already recovered" and
   * the ladder would congratulate itself and never climb. The sampler is also
   * started here, because it is the only thing that can tell us we are back
   * and the ladder is useless without it.
   */
  const beginLadder = () => {
    recovering = true;
    attempt = 0;
    seeked = false;
    advancing = false;
    previousSample = null;
    ensureSampling();
  };

  /** One rung: has it REALLY come back? no — try once more, and look again. */
  const climb = () => {
    timer = null;
    if (advancing) {
      recovered();
      return;
    }
    // The attempt before this one is making no sound. Stop it claiming
    // otherwise BEFORE the next one starts: an attempt left publishing a rate
    // it is not achieving is the marching clock above.
    if (attempt > 0) quiet();
    if (attempt >= delays.length) {
      const exhausted = { ...failure, exhausted: true };
      recovering = false;
      onInterrupted(exhausted);
      settle();
      return;
    }
    const wait = delays[attempt];
    attempt += 1;
    try {
      // retry() is a no-op unless the player is in its failed state, which is
      // the right shape here: if something else has already recovered the
      // item, the play below simply carries on from where we were.
      player.retry();
      // ONCE, on the way in. Seeking every rung is what dragged the card
      // backwards; after this the item is already in the right place, and an
      // attempt that achieved nothing has not moved it.
      if (!seeked && lastPosition > 0) {
        player.seekTo(lastPosition);
        seeked = true;
      }
      player.play();
    } catch {
      // A throwing bridge call is just this rung failing. The next one is
      // already scheduled.
    }
    timer = startTimer(climb, wait);
  };

  return {
    /** `Event.PlaybackError` — the player telling us it has stopped. */
    handleError(event) {
      const code = String(event?.code || 'unknown');
      const message = String(event?.message || '') || 'Playback stopped';
      // The settle's own failure, which is the failure we already gave up on.
      // Letting it through would start a second ladder on top of the one that
      // just ended, and the two would keep re-seeding each other.
      if (settling) {
        settling = false;
        return false;
      }
      // The ladder already owns this failure; a second report of it must not
      // start a second ladder racing the first.
      if (recovering) return false;
      if (!isRetryable(code)) {
        failure = null;
        onInterrupted({ code, message, exhausted: true, retryable: false });
        return false;
      }
      failure = { code, message, retryable: true };
      beginLadder();
      // Said before the first attempt, not after the last: the music has
      // already stopped, and "reconnecting" is the true description of the
      // next thirty seconds.
      onInterrupted({ ...failure, exhausted: false });
      climb();
      return true;
    },

    /** `Event.PlaybackStateChanged` — the sampler's on/off switch. */
    noteStateChange(state) {
      const next = String(state || '');
      if (next === 'error') {
        // Belt and braces. The error event carries the classification and
        // normally arrives first; this is the path for a player that reports
        // only the state, and `unknown` is retryable for exactly that reason.
        this.handleError({ code: 'unknown', message: 'Playback stopped' });
        return;
      }
      if (next === 'idle' || next === 'ended') {
        // A queue that finished is not an interruption. Nothing to resume,
        // nothing to say, and no clock left to run.
        endSampling();
        clearLadder();
        lastPosition = 0;
        return;
      }
      if (LOADED_STATES.includes(next)) {
        // The settle worked: the item is prepared again and the next press
        // of play will be answered. Nothing more to swallow.
        settling = false;
        ensureSampling();
        // NOT "is it ready" — ready is not sound. Only two readings of a
        // moving playhead end a recovery, and the sampler is what takes them.
        if (recovering && advancing) recovered();
      }
    },

    /**
     * A new track started — forget where the last one was.
     *
     * Without this, a failure early in track two would seek to track one's
     * position and resume in the middle of the wrong song.
     */
    noteTrackChanged() {
      clearLadder();
      lastPosition = 0;
      previousSample = null;
      advancing = false;
      ensureSampling();
    },

    /** The user moved the playhead; that is where a resume belongs now. */
    noteSeek(seconds) {
      const position = Number(seconds);
      if (Number.isFinite(position) && position >= 0) lastPosition = position;
    },

    /**
     * A deliberate stop — pause, a new queue, signing out.
     *
     * Pause is the important one: a pending rung would otherwise start the
     * music again a few seconds after someone had just silenced it.
     */
    cancel() {
      clearLadder();
      settling = false;
      lastPosition = 0;
      onInterrupted(null);
    },

    /** The visible control's action, and the only way back out of exhausted. */
    resumeNow() {
      if (!failure) failure = { code: 'network', message: 'Playback stopped', retryable: true };
      beginLadder();
      onInterrupted({ ...failure, exhausted: false });
      climb();
    },

    /** Test seams. Nothing in the app reads these. */
    position: () => lastPosition,
    isRecovering: () => recovering,
    isSampling: () => sampler !== null,
  };
}

export default {
  createAutoResume, isRetryable, RESUME_DELAYS_MS, SAMPLE_MS, MOVED_S,
};
