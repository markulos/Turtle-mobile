import { REPEAT_ALL, REPEAT_OFF, normalizePlayMode } from '../utils/musicPlayMode';

export function createMusicPlayerController(adapter) {
  let ready = false;
  let setupPromise = null;
  let queueLength = 0;
  let activeIndex = -1;
  /**
   * HOW THE QUEUE PLAYS (Mark, 2026-12-28: "an option for replay all or replay
   * one and shuffle").
   *
   * Kept here as well as in the native player because two decisions are this
   * side of it: whether the lock screen's next key is live, and whether a press
   * on it is worth forwarding. Remembered rather than pushed when the player is
   * not set up yet — turning shuffle on should not be what starts the audio
   * session; `ensureReady` applies it when something actually plays.
   */
  let repeatMode = REPEAT_OFF;
  let shuffled = false;
  /**
   * The media ids in the queue, in order — the only thing that can answer
   * "where in the queue is this track?" after the fact.
   *
   * Kept because the lock screen outlives the list: renaming a track that is
   * PLAYING has to move the name on the lock screen too, and the player
   * addresses its items by index, not by id.
   */
  let queueIds = [];

  /**
   * Hand the native player the mode it is supposed to be in.
   *
   * SWALLOWED, and that is deliberate: this runs inside `ensureReady`, so a
   * player whose native side does not answer these two (an app binary older
   * than the JS that is driving it, which is exactly what an over-the-air
   * update can produce) would otherwise fail SETUP — no music at all, because
   * of a toggle. Repeat and shuffle are worth losing; the player is not.
   */
  const applyMode = async () => {
    try {
      if (adapter.setRepeatMode) await adapter.setRepeatMode(repeatMode);
      if (adapter.setShuffle) await adapter.setShuffle(shuffled);
    } catch {
      /* the queue still plays, in order */
    }
  };

  const ensureReady = async () => {
    if (ready) return;
    if (!setupPromise) {
      setupPromise = Promise.resolve(adapter.setup())
        .then(async () => {
          ready = true;
          // The mode outlives the player: it is read off disk at launch and
          // can be changed before anything has played. A player that was set
          // up without it would play the first queue of the session in order
          // with the shuffle key lit.
          await applyMode();
        })
        .catch((error) => {
          setupPromise = null;
          throw error;
        });
    }
    return setupPromise;
  };

  const runReady = async (operation) => {
    await ensureReady();
    return operation();
  };

  /**
   * The two halves of the transport, separately.
   *
   * A press on the lock screen arrives already decided — the player picks
   * `RemotePlay` or `RemotePause` by looking at its own state — so it has an
   * answer to neither "am I playing?" nor the toggle built on it.
   */
  const play = () => runReady(() => adapter.play());
  const pause = () => runReady(() => adapter.pause());

  /**
   * Is there anything for a NEXT press to do?
   *
   * The last track of a queue is the end of it — unless the queue repeats, in
   * which case next wraps to the top, or it is shuffled, in which case the
   * player's order is a permutation this side knows nothing about and the
   * player itself is the only thing that can say. Repeat ONE deliberately does
   * NOT count: it loops a track that ends on its own, and a press is somebody
   * asking for the next one. (The web player's nextIndex draws the same line.)
   */
  const canAdvance = () => queueLength > 0
    && (shuffled || repeatMode === REPEAT_ALL || (activeIndex >= 0 && activeIndex < queueLength - 1));

  const syncNextCapability = async () => {
    if (!adapter.setNextEnabled) return;
    await adapter.setNextEnabled(canAdvance());
  };

  return {
    ensureReady,
    isReady: () => ready,
    async handleActiveIndexChanged(index) {
      if (!Number.isInteger(index) || index < 0 || index >= queueLength) return;
      activeIndex = index;
      await syncNextCapability();
    },
    async playQueue(items, startIndex) {
      if (!Array.isArray(items) || items.length === 0) {
        throw new Error('Music queue is empty');
      }
      if (!Number.isInteger(startIndex) || startIndex < 0 || startIndex >= items.length) {
        throw new Error('Music queue start index is invalid');
      }
      await ensureReady();
      await adapter.setQueue(items, startIndex);
      queueLength = items.length;
      queueIds = items.map((item) => String(item?.mediaId));
      activeIndex = startIndex;
      await syncNextCapability();
      await adapter.play();
    },
    /**
     * A track got a new name — carry it to the lock screen.
     *
     * The queue is handed to the player ONCE, when playback starts, and
     * nothing rebuilds it afterwards: renaming a track updated every list in
     * the app and left the lock screen, Control Centre and the car showing
     * the name the track had when you pressed play. This is the only path
     * that fixes that without interrupting playback (the player's own
     * updateMetadata is built for exactly this).
     *
     * A no-op when the track is not in the current queue, which is the common
     * case — you usually rename something you are not listening to.
     */
    async renameInQueue(mediaId, title) {
      if (!adapter.updateMetadata || !mediaId || !title) return false;
      const index = queueIds.indexOf(String(mediaId));
      if (index < 0) return false;
      await runReady(() => adapter.updateMetadata(index, { title }));
      return true;
    },
    play,
    pause,
    togglePlayback: (isPlaying) => (isPlaying ? pause() : play()),
    /**
     * Repeat and shuffle, pushed down to the NATIVE player.
     *
     * Not implemented in JS on purpose. Out of the app there is often no JS
     * running at all — the lock screen, the car, a press on headphones — and a
     * track that ended there has to be followed by the right next one without
     * this runtime waking up to decide. The player does repeat and shuffle
     * itself; all this does is tell it which, and keep the next key in step.
     *
     * Applied immediately only if the player is already up. Otherwise it is
     * remembered: pressing shuffle while nothing is playing must not be what
     * takes the audio session (see applyMode in ensureReady).
     */
    setPlayMode: (mode) => {
      const next = normalizePlayMode(mode);
      repeatMode = next.repeat;
      shuffled = next.shuffle;
      if (!ready) return Promise.resolve(false);
      return (async () => {
        await applyMode();
        await syncNextCapability();
        return true;
      })();
    },
    previous: () =>
      runReady(async () => {
        await adapter.previous();
        if (activeIndex > 0) {
          activeIndex -= 1;
          await syncNextCapability();
        }
      }),
    next: () =>
      runReady(async () => {
        if (!canAdvance()) return;
        await adapter.next();
        // Guessed ahead only where the guess is certainly right. A wrap and a
        // shuffled queue both land somewhere only the player knows, and the
        // MediaItemTransition event says where a moment later — a guess here
        // would be a wrong `activeIndex` in between, which is one wrong answer
        // about whether the NEXT key should be live.
        if (!shuffled && activeIndex >= 0 && activeIndex < queueLength - 1) {
          activeIndex += 1;
          await syncNextCapability();
        }
      }),
    seekTo: (seconds) =>
      runReady(() => adapter.seekTo(Math.max(0, Number(seconds) || 0))),
    clear: () =>
      runReady(async () => {
        await adapter.pause();
        await adapter.clear();
        queueLength = 0;
        activeIndex = -1;
        await syncNextCapability();
      }),
  };
}
