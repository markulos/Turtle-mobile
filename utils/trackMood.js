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
 * rides the track's own progress and costs nothing per frame. `washAngle`
 * below has the whole story, including why the version that did not is the
 * reason this note exists.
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
    // 0.7…1.3, so two tracks do not sweep their light at the same rate.
    drift: 0.7 + a * 0.6,
  };
}

/**
 * The wash, as ONE gradient's colours.
 *
 * It used to be two crossed layers. One is half the compositing, and over a
 * full-screen blur that is not a micro-optimisation — see MoodWash. Four
 * stops carry the same idea: the track's hue at one corner, its neighbour at
 * the other, and the middle of the card nearly clear so the album art is
 * never sitting on colour.
 */
export function moodWash(mood) {
  const m = mood || moodOf('');
  return [
    `hsla(${m.hue}, 72%, 62%, ${WASH_ALPHA})`,
    `hsla(${m.hue}, 72%, 62%, ${WASH_ALPHA_SOFT})`,
    `hsla(${m.hue2}, 68%, 58%, ${WASH_ALPHA_SOFT})`,
    `hsla(${m.hue2}, 68%, 58%, ${WASH_ALPHA})`,
  ];
}

/**
 * ── THE AMBIENCE, WITHOUT AN ANIMATION ───────────────────────────────────
 *
 * Where the light is coming from, for a track `progress` of the way through.
 *
 * The first version of this drifted on a repeating UI-thread clock. It made
 * the whole app lag, and the reason is worth writing down so nobody puts it
 * back: the wash sits ABOVE a full-screen BlurView, and anything that
 * changes above a blur forces the system to blur that region again. Two
 * full-screen layers changing opacity sixty times a second meant re-blurring
 * the entire screen sixty times a second, for the life of the card —
 * including while it was a strip at the bottom with the wash barely visible.
 *
 * So the drift is driven by the one thing that is already moving and costs
 * nothing extra: how far through the track you are. The card re-renders
 * twice a second anyway for the progress bar, and this rides that. A whole
 * song sweeps the light a third of the way across the card, which is slower
 * than the old clock and reads better for it — you never catch it moving,
 * you only notice the light is not where it was.
 *
 * Pure, so the one claim worth making ("it moves, and it never leaves the
 * card") is a test rather than a thing to squint at.
 */
export function washAngle(progress, drift = 1) {
  const t = Math.min(1, Math.max(0, Number(progress) || 0))
    * Math.min(1.3, Math.max(0.7, Number(drift) || 1));
  // A third of the card, and never past its edge: a gradient whose stops
  // walk off the corner stops being a gradient and becomes a flat colour.
  const slide = Math.min(0.34, 0.34 * t);
  return {
    start: { x: 0.08 + slide, y: 0 },
    end: { x: 0.92 - slide * 0.5, y: 1 },
  };
}

export default { hashUnit, moodOf, moodWash, washAngle, WASH_ALPHA, WASH_ALPHA_SOFT };
