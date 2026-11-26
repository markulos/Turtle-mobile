/**
 * trackMood — a colour for a song, and the honest account of where it is from.
 *
 * Mark, 2026-11-26: "let the backdrop have a gradient and light tint depending
 * on the mood of the song (for mood average it out based on the soundwave
 * style, keep it simple and subtle)".
 *
 * ── WHAT THIS IS NOT ─────────────────────────────────────────────────────
 *
 * It is NOT listening to the music, for the same reason SoundwaveArt is not:
 * the player hands out position, duration and a play flag, and nothing else —
 * no FFT, no amplitude, no sample buffer. There is no honest way to read a
 * song's mood off that, and a function that pretended to would be a lie with
 * a nice gradient on it.
 *
 * So this is "the soundwave style", which is what Mark asked for: the same
 * deal those bars strike. The colour is DERIVED FROM THE TRACK — its name,
 * which is the only thing about it we actually know — so it is stable. The
 * same song is the same colour every time you open it, on every device, with
 * no state and no round trip; a different song is a different colour. That
 * is most of what "a mood" does for you in practice. What it cannot do is
 * tell a requiem from a rave, and the code should not claim otherwise.
 *
 * The AMBIENCE on top of it — the slow drift that makes the wash feel alive —
 * is playback state, exactly like the bars: it moves while a track plays and
 * settles when it is paused. See MoodWash.
 *
 * ── Why these ranges ─────────────────────────────────────────────────────
 *
 * Hue is free to be anything; saturation and lightness are not. The wash sits
 * over dark glass with white text and album art on it, so it has to be a
 * TINT and never a colour field — a saturated wash behind a cover competes
 * with the cover, which is the one thing on the card worth looking at. The
 * alphas below are where it reads as "the air in here is slightly blue"
 * rather than as a blue panel.
 */

// Two hues, not one: a wash with a single colour in it is a vignette, and two
// neighbours a little apart is what reads as light coming from somewhere.
// Kept a NEIGHBOUR rather than a complement — opposite hues over a photograph
// look like a fault in the screen.
const SPREAD_MIN = 28;
const SPREAD_MAX = 92;

// The tint's weight. Low on purpose; see the note above.
export const WASH_ALPHA = 0.26;
export const WASH_ALPHA_SOFT = 0.16;

/**
 * A stable 0…1 pair from a string.
 *
 * FNV-1a, which is small, has no dependencies and spreads short strings like
 * filenames well. Two passes with different seeds so the hue and the spread
 * are not the same number wearing a hat — seeded from one hash, every track
 * with a warm base also got the same spread, and the whole library came out
 * in two or three looks.
 */
export function hashUnit(input, seed = 0x811c9dc5) {
  const text = String(input == null ? '' : input);
  let h = seed >>> 0;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return (h >>> 8) / 0x01000000;
}

/**
 * The mood of a track, as two hues and a drift speed.
 *
 * `key` should be the most stable thing about the track that a person would
 * recognise — its title. Not its id: the same song re-downloaded gets a new
 * row, and it should not change colour for that.
 */
export function moodOf(key) {
  const a = hashUnit(key);
  const b = hashUnit(key, 0x9e3779b9);
  const hue = Math.round(a * 360) % 360;
  const spread = SPREAD_MIN + b * (SPREAD_MAX - SPREAD_MIN);
  return {
    hue,
    // The second hue leans whichever way the hash says, so a track is not
    // always lit from the same side.
    hue2: Math.round((hue + (b < 0.5 ? spread : -spread) + 360)) % 360,
    // 0.7…1.3 of the base drift, so two tracks side by side do not breathe
    // in time with each other.
    drift: 0.7 + a * 0.6,
  };
}

/**
 * The two gradient stops for a mood, as colour LISTS a LinearGradient can
 * take directly. Each fades to nothing, so the wash is light at one corner
 * and absent at the other rather than a band across the card.
 */
export function moodWash(mood) {
  const m = mood || moodOf('');
  return {
    warm: [
      `hsla(${m.hue}, 72%, 62%, ${WASH_ALPHA})`,
      `hsla(${m.hue}, 72%, 62%, ${WASH_ALPHA_SOFT})`,
      `hsla(${m.hue}, 72%, 62%, 0)`,
    ],
    cool: [
      `hsla(${m.hue2}, 68%, 58%, 0)`,
      `hsla(${m.hue2}, 68%, 58%, ${WASH_ALPHA_SOFT})`,
      `hsla(${m.hue2}, 68%, 58%, ${WASH_ALPHA})`,
    ],
  };
}

export default { hashUnit, moodOf, moodWash, WASH_ALPHA, WASH_ALPHA_SOFT };
