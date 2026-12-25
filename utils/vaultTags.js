/**
 * Tags in the photo vault: the parts that do not need the screen.
 *
 * A tag tap has to survive three things a slow moment does to it: a second tap
 * before the first has rendered, two saves for one photo overtaking each other
 * on the way to the pond, and a save that fails after a newer one was made.
 */

const NOT_ALBUMS = new Set(['All', 'image', 'video']);

/**
 * The tag names the loaded photos carry. Hands back `previous` itself when the
 * set of names has not changed, so what is built from it is not built again.
 */
export function loadedTagNames(items, tagsOf, previous = []) {
  const names = new Set();
  for (const item of items || []) {
    for (const tag of tagsOf(item)) if (!NOT_ALBUMS.has(tag)) names.add(tag);
  }
  if (names.size === previous.length && previous.every((n) => names.has(n))) return previous;
  return Array.from(names);
}

/** Rows with `tagsById` (id to JSON string) applied; the SAME array when none of them is in it. */
export function patchRowTags(rows, tagsById) {
  if (!Array.isArray(rows)) return rows;
  let next = rows;
  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i];
    const tags = row ? tagsById[row.id] : undefined;
    if (tags === undefined || row.tags === tags) continue;
    if (next === rows) next = rows.slice();
    next[i] = { ...row, tags };
  }
  return next;
}

/** `[pageIndex, rows]` for only the pages that hold one of those photos. */
export function patchPageTags(pages, tagsById) {
  const changed = [];
  for (const [pageIdx, rows] of pages || []) {
    const next = patchRowTags(rows, tagsById);
    if (next !== rows) changed.push([pageIdx, next]);
  }
  return changed;
}

/**
 * One save at a time per photo, always ending on the last thing asked for.
 *
 * `send(id, tags, meta)` resolves when the pond (or the offline outbox) has it
 * and rejects when it never will. `onRejected(id, savedTags, meta)` is called
 * once, with the tags the pond is known to have, and only when nothing newer
 * is waiting: a failed save must not wipe out the tap that came after it.
 */
export function createTagWriter({ send, onRejected }) {
  const open = new Map(); // id -> { saved, want, meta }

  const run = async (id, entry) => {
    let sent;
    do {
      sent = entry.want;
      const { meta } = entry;
      try {
        await send(id, sent, meta);
        entry.saved = sent;
      } catch (error) {
        if (entry.want === sent) {
          open.delete(id);
          onRejected(id, entry.saved, meta, error);
          return;
        }
      }
    } while (entry.want !== sent);
    open.delete(id);
  };

  return {
    /** Save `tags`; `before` is what the photo carried until now. */
    write(id, tags, before, meta) {
      const entry = open.get(id);
      if (entry) {
        entry.want = tags;
        entry.meta = meta;
        return undefined;
      }
      const fresh = { saved: before, want: tags, meta };
      open.set(id, fresh);
      return run(id, fresh);
    },
  };
}
