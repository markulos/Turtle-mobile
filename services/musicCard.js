/**
 * musicCard - puts the music's card back after a video player has gone.
 *
 * The lock-screen and Control Center card is one dictionary for the whole app.
 * @rntp/player writes it when the music changes state; expo-video EMPTIES it
 * whenever one of its players is freed and no player of its own is on the card
 * (ios `VideoPlayer.deinit`, `NowPlayingManager.unregisterPlayer`), which in this
 * app is every time. So closing a video, or a grid preview ending, left the
 * music playing behind a card with nothing on it until the next press.
 *
 * `services/musicPlayerService.republishCard` says the card again without
 * touching the sound. The music context registers it here, so the screens that
 * free a player need to know nothing about the music.
 */

/** After the freeing: the wipe is native and has to have happened first. */
export const MEND_DELAY_MS = 150;

let mender = null;
let timer = null;

/** Who puts the card back. Null when there is no music player. */
export function setCardMender(fn) {
  mender = typeof fn === 'function' ? fn : null;
  if (!mender && timer != null) {
    clearTimeout(timer);
    timer = null;
  }
}

/** A video player was just freed. Several at once are one mend. */
export function mendMusicCard() {
  if (!mender || timer != null) return;
  timer = setTimeout(() => {
    timer = null;
    try {
      mender?.();
    } catch {
      // A player that will not answer has no card to put back.
    }
  }, MEND_DELAY_MS);
}
