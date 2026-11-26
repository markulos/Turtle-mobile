/**
 * Pulling the artist out of a filename.
 *
 * Mark, 2026-11-26: "make the title of the song left side align and a | to
 * the author".
 *
 * There is no author to show. Nothing in this vault stores one: a media row
 * has a filename and a source hostname, and `sourceOf` gives you
 * "youtube.com", which is not an artist. But the files are named the way
 * downloaded music is always named —
 *
 *     Metric_-_Help_I_m_Alive_Album_Version
 *     Technotronic_-_Pump_Up_The_Jam_Official_Music_Video
 *     Tony Anderson - Chasm
 *     Detlef_Schwerter-Sunrise
 *
 * — so the artist IS there, in front of a dash. This reads it off.
 *
 * ── Being wrong is worse than saying nothing ─────────────────────────────
 *
 * A hyphen inside a word is the trap: "Spider-Man", "Lo-Fi", "Re-Entry". Cut
 * at one of those and the card confidently credits a song to half of its own
 * name. So a bare hyphen only splits when BOTH sides look like what they
 * claim to be — a multi-word name on the left, a new word starting on the
 * right. A dash with space or underscore around it needs no such care,
 * because nobody writes one inside a word.
 */

/** The separators people actually use between an artist and a title. */
const SPACED = /\s[-–—]\s|_-_|\s[-–—]_|_[-–—]\s/;

/** A name with more than one word in it — "Tony Anderson", "Detlef_Schwerter". */
const MULTI_WORD = /[\s_]/;

/**
 * `{ title, artist }` for a track name. `artist` is null when the name does
 * not say — which is most voice memos, and every file somebody renamed.
 */
export function splitTitle(name) {
  const whole = String(name == null ? '' : name).trim();
  if (!whole) return { title: '', artist: null };

  const spaced = SPACED.exec(whole);
  if (spaced && spaced.index > 0) {
    const artist = whole.slice(0, spaced.index).trim();
    const title = whole.slice(spaced.index + spaced[0].length).trim();
    if (artist && title) return { title, artist };
  }

  // A bare hyphen, under the conditions above.
  const bare = whole.indexOf('-');
  if (bare > 0 && bare < whole.length - 1) {
    const left = whole.slice(0, bare);
    const right = whole.slice(bare + 1);
    const startsAnew = /^[A-Z0-9]/.test(right);
    if (MULTI_WORD.test(left) && startsAnew && right.trim()) {
      return { title: right.trim(), artist: left.trim() };
    }
  }

  return { title: whole, artist: null };
}

/**
 * The one line the card shows: the song, then the artist after a bar.
 *
 * The TITLE leads. It is what you are looking for when you glance at a
 * player, and the name of the band is the answer to a second question.
 */
export function titleLine(name, fallbackArtist = null) {
  const { title, artist } = splitTitle(name);
  const who = artist || (fallbackArtist ? String(fallbackArtist).trim() : '');
  if (!title) return who || '';
  return who ? `${title}  |  ${who}` : title;
}

export default { splitTitle, titleLine };
