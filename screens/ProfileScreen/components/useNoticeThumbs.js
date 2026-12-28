/**
 * useNoticeThumbs — the picture of what a notice is about.
 *
 * Mark, 2026-12-27: "let the notifications show the thumbnail of what was
 * downloaded". A finished download travels with the id of the media row it
 * became (utils/notificationRows.noticeMediaId), and this turns those ids into
 * something the row can draw.
 *
 * ── Why a lookup, when an id alone already addresses a picture ─────────────
 *
 * `/api/media/display/:id` answers from the id and nothing else, and for a
 * photo or a video (its poster) that would do. But the thing anybody
 * downloads most is MUSIC, and that tier is images-only: an audio row gets a
 * 400 and the notice would be left with the generic arrow in the case it
 * fires in most. The vault's own `thumbnailUrl` is the embedded cover, so one
 * lookup buys the sleeve — and it is ONE request for the whole page.
 *
 * The same shape as the notes timeline's useNoteThumbs, for the same reasons:
 * ids are asked about once each per mount, an id that does not come back stays
 * marked as asked rather than turning into a request per refresh, and a
 * failure is silent — a row without its picture is the row as it was before
 * this existed, which is the correct degradation for a decoration.
 *
 * `/media/by-ids` is owner-scoped (plus whatever has been shared with you),
 * which is exactly right here: you downloaded it, so it is yours.
 */
import { useEffect, useRef, useState } from 'react';
import { useServer } from '../../../context/ServerContext';
import { BY_IDS_MAX, chunkIds, stripThumbUrl } from '../../../utils/mediaAttachments';
import { noticeMediaId } from '../../../utils/notificationRows';

/**
 * rows → Map(mediaId → absolute thumbnail URL).
 *
 * `origin` is the pond's media origin, already stripped of `/api` — a
 * thumbnailUrl starts with it. An id the pond answered for with no thumbnail
 * of its own is not in the map at all, so the row keeps its glyph.
 */
export default function useNoticeThumbs(rows, origin) {
  const { api } = useServer();
  const [thumbs, setThumbs] = useState(() => new Map());
  const askedRef = useRef(new Set());

  useEffect(() => {
    const wanted = [];
    for (const row of rows || []) {
      const id = noticeMediaId(row);
      if (id && !askedRef.current.has(id) && !wanted.includes(id)) wanted.push(id);
    }
    if (wanted.length === 0) return undefined;
    for (const id of wanted) askedRef.current.add(id);

    let alive = true;
    (async () => {
      // Sequential, like the notes timeline's: the batches exist because a
      // list can be long, and a long list is when firing every request at
      // once would compete with the scroll it is decorating.
      for (const batch of chunkIds(wanted, BY_IDS_MAX)) {
        if (!alive) return;
        try {
          const res = await api.get(`/media/by-ids?ids=${encodeURIComponent(batch.join(','))}`);
          if (!alive) return;
          const items = Array.isArray(res?.items) ? res.items : [];
          const found = items
            .map((m) => [String(m?.id ?? ''), stripThumbUrl(origin, m)])
            .filter(([id, uri]) => id && uri);
          if (found.length === 0) continue;
          setThumbs((prev) => new Map([...prev, ...found]));
        } catch {
          // Marked asked and left alone: a pond that answered once will answer
          // on the next open, and retrying here can only fail again.
        }
      }
    })();

    return () => { alive = false; };
  }, [rows, api, origin]);

  return thumbs;
}
