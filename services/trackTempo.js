/**
 * trackTempo — asking the pond how fast a song is, and what to do with it.
 *
 * Mark, 2026-11-26: "can you figure out without causing performance issues
 * how many bpm on average the song is so the svg character can bop to that
 * rate and be in flow with it".
 *
 * ── WHAT THE PHONE DOES, WHICH IS ALMOST NOTHING ─────────────────────────
 *
 * The analysis is the pond's: it has the file and ffmpeg, the phone's player
 * hands out position and a play flag and no samples. So this is one GET per
 * track, memoised for the session, and a number. There is nothing per frame,
 * nothing on the audio path, and no second request for a track you play
 * twice — which is the whole of "without causing performance issues".
 *
 * The pond answers in a few hundred milliseconds the first time it is asked
 * about a recording and instantly for ever after, because it writes the
 * answer to the row. Until then the turtle nods at its own pace, which is
 * also what happens for a track with no beat and for a pond that has not
 * been restarted onto this yet.
 */

/** Tracks already asked about, by media id. Null means "asked, no answer". */
const known = new Map();
/** Requests in flight, so a double-tap does not become two GETs. */
const asking = new Map();

/**
 * How fast a head can comfortably nod.
 *
 * A real tempo is not always a bobbable one: drum-and-bass at 174 is a
 * twitch, and a half-time ballad at 62 is barely moving. Both have the same
 * answer that a person has — nod at the half or the double. Pure and
 * exported because it is the one piece of judgement in this file.
 */
export const BOB_MIN = 72;
export const BOB_MAX = 148;

export function bobTempo(bpm) {
  let n = Number(bpm) || 0;
  if (!(n > 0)) return null;
  // Fold rather than clamp: 174 becomes 87, not 148. Clamping would put a
  // fast track and a slow one at the same speed and lose the difference.
  for (let i = 0; i < 4 && n > BOB_MAX; i += 1) n /= 2;
  for (let i = 0; i < 4 && n < BOB_MIN; i += 1) n *= 2;
  if (n < BOB_MIN || n > BOB_MAX) return null;
  return Math.round(n * 10) / 10;
}

/** One bob, in milliseconds. */
export function periodFor(bpm) {
  const n = bobTempo(bpm);
  return n ? Math.round(60000 / n) : null;
}

/**
 * The tempo of a track, or null.
 *
 * Never throws and never rejects: a pond that does not know this route yet
 * (it ships with a server restart, and the phone ships without one) answers
 * 404, which is simply "no tempo" — the same as a track with no beat. The
 * caller has one branch for all of it.
 */
export async function tempoOf(api, mediaId) {
  const id = String(mediaId || '');
  if (!id) return null;
  if (known.has(id)) return known.get(id);
  if (asking.has(id)) return asking.get(id);

  const job = (async () => {
    try {
      const res = await api.get(`/media/${encodeURIComponent(id)}/tempo`);
      const bpm = Number(res?.data?.bpm ?? res?.bpm);
      const out = Number.isFinite(bpm) && bpm > 0 ? bpm : null;
      known.set(id, out);
      return out;
    } catch {
      // An older pond, a shared track, a file that would not decode. All of
      // them mean the same thing here and none of them is worth a retry —
      // remembered as "no", so a track on repeat asks once.
      known.set(id, null);
      return null;
    } finally {
      asking.delete(id);
    }
  })();
  asking.set(id, job);
  return job;
}

/** For tests, and for a vault that has been signed out from under it. */
export function forgetTempos() {
  known.clear();
  asking.clear();
}

export default { tempoOf, bobTempo, periodFor, forgetTempos, BOB_MIN, BOB_MAX };
