/**
 * useMessageMedia — which of a thread's attachments are videos.
 *
 * ── Why a lookup at all, when the pictures need none ───────────────────────
 *
 * A bubble draws its attachment from `/api/media/display/:id` and asks the
 * vault nothing (MessagePhotos explains why that is the ONLY thing that works
 * for a photo somebody sent you). That stays true. But the display tier
 * answers for a video too — with its poster — so the first frame of a video
 * and the first frame of a photo are the same still image, and the bubble has
 * no way to tell that it should offer to PLAY one of them. Mark, 2026-11-18:
 * "but it just picture, no video".
 *
 * So this resolves the TYPE, and only the type. It is deliberately NOT on the
 * path to the first pixel: the poster paints from the id while this is still
 * in flight, and when the answer lands the play badge appears on the frames
 * that earned it. A thread with no attachments never makes a request.
 *
 * `/media/by-ids` is owner-scoped PLUS whatever has been shared with the
 * caller, and a message is one of the three things that share it — so both
 * ends of the conversation get an answer here. (That was not always so; a
 * recipient used to get `{items: []}`, which is the whole reason the bubble
 * draws from the display tier instead of from this.)
 *
 * Shaped after NotesScreen/useNoteThumbs, which solves the same problem for a
 * page of notes: ask about each id once, batch, and fail quietly.
 *
 * ── Why the request outlives the render that started it ────────────────────
 *
 * An id is marked asked BEFORE its answer comes back, so that a re-render does
 * not fire a second request for the same id. That pairing is load-bearing: if
 * anything throws the answer away, the id is still marked asked and nothing
 * ever asks again — the video draws as its poster with no play disc, for good,
 * and tapping it opens the still instead of playing it.
 *
 * Which is what used to happen. The lookup is keyed on the thread, and the
 * thread is rebuilt (mergeThread returns a fresh array) by every refetch — the
 * bell ping when a message lands, and the one `send` awaits. So a refetch that
 * landed inside the round trip cancelled the request it had no quarrel with,
 * found every id already marked asked, and asked nothing. Mark, 2026-12-18:
 * videos "sometimes show up as photos". Sometimes = a refetch happened to land
 * in that window, which for a video you have only just been SENT is the
 * likeliest moment of all.
 *
 * So the request is tied to the hook's LIFETIME, not to the effect run that
 * started it: "is id 41 a video" cannot go stale because the thread re-rendered
 * around it. Only unmounting stops it. And a request that genuinely fails
 * un-marks its ids, so the next refetch retries rather than inheriting a
 * permanent wrong answer.
 */
import { useEffect, useRef, useState } from 'react';
import { useServer } from '../../../context/ServerContext';
import { BY_IDS_MAX, chunkIds, isVideo } from '../../../utils/mediaAttachments';
import { attachmentIdsOf } from '../../../utils/messageAttachments';

/** Every attachment id in the thread that we have not already asked about. */
export function unaskedIds(messages, asked) {
  const out = [];
  const seen = new Set();
  for (const m of messages || []) {
    for (const id of attachmentIdsOf(m)) {
      if (asked?.has(id) || seen.has(id)) continue;
      seen.add(id);
      out.push(id);
    }
  }
  return out;
}

/**
 * @returns {Set<string>} the ids known to be videos. An id missing from it is
 *   "a picture, or not answered for yet" — which are the same thing to a
 *   caller, because both draw as the still the display tier already gave them.
 */
export default function useMessageMedia(messages) {
  const { api } = useServer();
  const [videos, setVideos] = useState(() => new Set());
  const askedRef = useRef(new Set());
  // The hook's own life, which is what a request in flight is allowed to
  // outlive a render by. Declared above the lookup so it is armed first on a
  // remount, where the ref survives from the mount before.
  const aliveRef = useRef(true);
  useEffect(() => {
    aliveRef.current = true;
    return () => { aliveRef.current = false; };
  }, []);

  useEffect(() => {
    const wanted = unaskedIds(messages, askedRef.current);
    if (wanted.length === 0) return;
    for (const id of wanted) askedRef.current.add(id);

    (async () => {
      for (const batch of chunkIds(wanted, BY_IDS_MAX)) {
        if (!aliveRef.current) return;
        try {
          const r = await api.get(`/media/by-ids?ids=${encodeURIComponent(batch.join(','))}`);
          if (!aliveRef.current) return;
          const found = (Array.isArray(r?.items) ? r.items : []).filter(isVideo);
          if (found.length === 0) continue;
          setVideos((prev) => {
            const next = new Set(prev);
            for (const m of found) next.add(String(m.id));
            return next;
          });
        } catch {
          // Quiet, but NOT forgotten: un-marked, so the next refetch of the
          // thread asks again. Staying marked would spend one failed request
          // to make a video a photo for as long as the thread stays open.
          for (const id of batch) askedRef.current.delete(id);
        }
      }
    })();
  }, [messages, api]);

  return videos;
}
