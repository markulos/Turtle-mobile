/**
 * notificationRows — GET /api/notifications, as rows the list can draw.
 *
 * The server sends the caller's notifications newest first, with the actor and
 * whatever the notice is ABOUT already joined in:
 *
 *   { success, unread, notifications: [{ id, type, actorId, actorName,
 *     actorAvatarUrl, createdAt, readAt,
 *     // a comment on a task:
 *     taskId, commentId, taskTitle, taskItemType, taskExists, preview,
 *     // or something somebody shared with you:
 *     subjectType, subjectId, subjectLabel }] }
 *
 * Two kinds today — 'comment' (someone commented on your task, or on one you
 * have commented on) and 'share' (someone gave you a board, a playlist, a
 * song, a folder, a planner board or their whole calendar). An unknown type
 * still gets a sentence rather than being dropped: a row you cannot explain is
 * better than a count that does not match the list under it.
 *
 * A share row carries NO task fields (the pond sends them empty on purpose, so
 * a build that had never heard of shares could not draw a struck-through
 * "(deleted)" task for a board that is perfectly fine), which is why
 * everything below branches on `kind` rather than on the task being missing.
 *
 * Pure: no React, no network. The page and the tests both read it.
 */

const text = (v) => (typeof v === 'string' ? v.trim() : '');

/**
 * What a shared thing is called in front of a person. The pond's own nouns
 * (services/shareNotices.js) — kept in step with it deliberately rather than
 * read off the wire, because the wire carries the KIND and the sentence is the
 * client's to compose.
 */
const SHARE_NOUNS = {
  album: 'board',
  playlist: 'playlist',
  track: 'song',
  folder: 'folder',
  project: 'planner board',
  // "canvas" is the code's word for it; the app calls it a board.
  canvas: 'board',
};

/** The glyph for a shared thing, by kind. MaterialCommunityIcons names. */
export function shareGlyph(subjectType) {
  switch (subjectType) {
    case 'playlist': return 'playlist-music';
    case 'track': return 'music-note';
    case 'folder': return 'folder-outline';
    case 'project': return 'clipboard-text-outline';
    case 'canvas': return 'view-dashboard-outline';
    case 'all-tasks': return 'calendar-heart';
    case 'album': return 'image-multiple-outline';
    case 'board-add': return 'image-plus';
    // Not shared things: the two focus modes, which ride the same column.
    // Same two glyphs the chat's finished-block line uses (utils/focusLog).
    case 'focus': return 'brain';
    case 'break': return 'coffee';
    // …nor are the things the POND did while you were elsewhere. One glyph
    // per outcome, because "finished" and "could not" are the two answers a
    // person is looking for and a single arrow makes them read the same.
    case 'download': return 'download';
    case 'download-failed': return 'download-off';
    case 'upload': return 'tray-arrow-up';
    case 'transcript': return 'text-recognition';
    default: return 'share-variant';
  }
}

/**
 * ── A FINISHED FOCUS BLOCK IS A NOTICE ABOUT NOTHING AND NOBODY ─────────
 *
 * Mark, 2026-12-10: starting a new block clears the last one's card out of
 * the chat, "and just have a saved notification log in notification tab just
 * for logging purposes".
 *
 * So the pond writes one row per completed block (type 'focus'). It is the
 * same SUBJECT shape a share uses — no task, the three subject columns
 * carrying the detail — with the MODE in `subjectType` and the length in the
 * label, so the words and the glyph are the client's to choose.
 *
 * Two things it is not. It is not from anybody: you are both the actor and
 * the audience, so the line never says "Someone". And it arrives already
 * read — a badge for a break you took on purpose is a chore the app invented
 * for itself (the pond stamps `read_at`).
 */
/** Does this row name its own subject rather than a task? */
const SUBJECT_KINDS = new Set([
  'share',
  'focus',
  // The pond reporting its own work (server services/batchNotices.js): a
  // burst of downloads, an upload that landed through one of your links, a
  // transcription that is ready. Like a focus row they name no task — and
  // unlike a share they name no PERSON either, so the sentence never starts
  // with "Someone".
  'download',
  'upload',
  'transcript',
]);
export const carriesSubject = (kind) => SUBJECT_KINDS.has(kind);

/** What happened, as the row's headline. */
export function notificationLine(row) {
  const who = row.actor || 'Someone';
  if (row.kind === 'focus') {
    return row.subjectType === 'break' ? 'Break finished' : 'Focus session finished';
  }
  /**
   * ── WHAT THE POND DID WHILE YOU WERE ELSEWHERE ───────────────────────
   *
   * Mark, 2026-12-23: "notify on more actions and group uploads". These
   * rows are a burst reported ONCE — the count is already in the label the
   * pond composed ("3 downloads"), so the headline is the same short
   * sentence whether it was one track or forty.
   *
   * No actor: a download finishing is not somebody doing something to you,
   * and "Someone finished a download" about your own queue would be the one
   * kind of wrong a notification must never be.
   */
  if (row.kind === 'download') {
    return row.subjectType === 'download-failed' ? 'Download failed' : 'Download finished';
  }
  if (row.kind === 'upload') return 'New upload';
  if (row.kind === 'transcript') return 'Transcription ready';
  if (row.kind === 'share') {
    // The whole of somebody's list is not a thing with a name.
    if (row.subjectType === 'all-tasks') return `${who} shared their calendar with you`;
    // Something arrived on a board you share; the second line says what and where.
    if (row.subjectType === 'board-add') return `${who} added to a shared board`;
    const noun = SHARE_NOUNS[row.subjectType] || 'item';
    // The NAME goes on the row's second line, so the headline stays one short
    // sentence whatever the board is called. (The push says the name instead —
    // a lock screen has no second line to put it on.)
    return `${who} shared ${/^[aeiou]/i.test(noun) ? 'an' : 'a'} ${noun} with you`;
  }
  const thing = row.itemType === 'event' ? 'event' : 'task';
  if (row.kind === 'comment') return `${who} commented on your ${thing}`;
  if (row.kind === 'mention') return `${who} mentioned you`;
  return `${who} updated a ${thing}`;
}

export function notificationRows(payload) {
  const list = payload && Array.isArray(payload.notifications) ? payload.notifications : [];
  return list
    .filter((n) => n && n.id != null)
    .map((n) => {
      const kind = text(n.type) || 'comment';
      // `shared` was the name when a share was the only notice that named its
      // own subject. A finished focus block is the second.
      const shared = carriesSubject(kind);
      return {
        id: String(n.id),
        kind,
        subjectType: shared ? (text(n.subjectType) || null) : null,
        subjectId: shared && n.subjectId != null ? String(n.subjectId) : null,
        taskId: !shared && n.taskId != null ? String(n.taskId) : null,
        // A deleted task comes back as '(deleted)' with taskExists false. A
        // share never claims a task exists — it has none.
        taskExists: !shared && n.taskExists !== false && n.taskId != null,
        // The thing the row is about: the board's name, or the task's title.
        // A partner share has nothing to name and must not invent a title.
        title: shared
          ? text(n.subjectLabel)
          : (text(n.taskTitle) || 'Untitled'),
        itemType: shared ? '' : (text(n.taskItemType) || 'task'),
        actorId: n.actorId != null ? String(n.actorId) : '',
        actor: text(n.actorName),
        avatarUrl: n.actorAvatarUrl || null,
        preview: text(n.preview),
        at: Number(n.createdAt) || 0,
        unread: !n.readAt,
      };
    });
}

/**
 * The MEDIA ROW a notice is about, or null — its picture, and the thing a tap
 * opens.
 *
 * Mark, 2026-12-27: "on notification of download finished, let the
 * notifications show the thumbnail of what was downloaded and on click
 * redirect to that notification element." Both halves are this one id, which
 * the pond puts on a finished download's notice (services/batchNotices.js).
 *
 * Narrow on purpose. `subjectId` is a different thing on every other kind — an
 * album name on an upload, a board's name on a share, a bucket key on a
 * transcription — and treating one of those as a media id would send a tap to
 * a photo that does not exist. So: a DOWNLOAD, and one that FINISHED. A failed
 * one never became a row, which is why it still has nothing to open.
 *
 * Null against a pond that predates this and sends no id at all: the row is
 * then exactly what it was, a sentence with a glyph.
 *
 * The web app has the same function over the same field
 * (components/notifications/notificationRows.ts) — if one of them changes
 * which rows count, so must the other.
 */
export function noticeMediaId(row) {
  if (!row || row.kind !== 'download' || row.subjectType !== 'download') return null;
  return row.subjectId || null;
}

/**
 * Where a notice goes when you tap it.
 *
 * Returns `{ kind, id, ownerId, tab }`, or null for a notice that opens
 * nothing. `kind` is an OpenTarget kind for the screen that owns that sort of
 * thing (null means "just go to the tab"), and `tab` is the tab to navigate to
 * — every vault share lives on Photos, whose gallery holds the whole pager
 * (boards, music, files).
 *
 * THE OWNER IS PART OF THE ADDRESS of a share. A board is a NAME, so two
 * members can both have shared a "Trip" with you; the notice's actor is the
 * owner, and the pair is what identifies the share row to open. Leaving it out
 * would open whichever of the two happened to come back first. A download is
 * your own and names an id, so it needs no owner.
 *
 * A kind this build has never heard of returns null rather than a guess: the
 * pond ships ahead of the phone, and landing somewhere wrong is worse than a
 * row that only tells you (which it still does — the sentence is the point).
 */
export function rowTarget(row) {
  // A FINISHED DOWNLOAD OPENS THE THING ITSELF — the vault resolves the id and
  // puts the item up on its board (MediaGallery's 'media' target). A burst of
  // forty is one notice naming the first of them, which is the one the row is
  // showing, and whose board is the board the other thirty-nine landed in.
  const media = noticeMediaId(row);
  if (media) return { kind: 'media', id: media, ownerId: '', tab: 'Photos' };
  if (!row || row.kind !== 'share') return null;
  const ownerId = row.actorId || '';
  const id = row.subjectId || '';
  switch (row.subjectType) {
    case 'album': return { kind: 'sharedBoard', id, ownerId, tab: 'Photos' };
    // The person who ADDED is not always the board's owner, so they are not its
    // address: the vault looks for the board of that name they are on.
    case 'board-add': return { kind: 'sharedBoard', id, ownerId: '', memberId: ownerId, tab: 'Photos' };
    case 'playlist': return { kind: 'sharedPlaylist', id, ownerId, tab: 'Photos' };
    case 'track': return { kind: 'sharedTrack', id, ownerId, tab: 'Photos' };
    case 'folder': return { kind: 'sharedFolder', id, ownerId, tab: 'Photos' };
    // A CANVAS has nowhere to go, and that is not an oversight here: the
    // phone's canvas list is your own `settings.canvasBoards` (see
    // utils/useCanvasBoards) and nothing in either client reads
    // `/api/shared-canvases` yet, so a shared canvas is invisible in both.
    // Opening the canvases page would land on a list that cannot contain it,
    // which is worse than a row that only tells you.
    case 'canvas': return null;
    // A planner board and a whole calendar are already ON the planner, mixed
    // into the lists there. There is nothing to open — only somewhere to go.
    case 'project': return { kind: null, id, ownerId, tab: 'Tasks' };
    case 'all-tasks': return { kind: null, id: '', ownerId, tab: 'Tasks' };
    default: return null;
  }
}

/**
 * The glyph for one ROW, which is not always its subject's.
 *
 * A download row's grain lives in `subjectType` ('download' / the failed
 * one), but a row written by an older pond may carry none — and a glyph is
 * the only thing on the row that is not words, so falling through to the
 * share icon would make a finished download look like somebody handing you
 * something.
 */
export function rowGlyph(row) {
  if (!row) return shareGlyph(null);
  return shareGlyph(row.subjectType || row.kind);
}

/** How many of these have not been seen. */
export function unreadNotifications(rows) {
  return (rows || []).reduce((n, r) => n + (r && r.unread ? 1 : 0), 0);
}

/** "2 new" for the card's subtitle, or the resting line when there are none. */
export function notificationsLabel(n, { idle = 'Comments and shares' } = {}) {
  const count = Number.isFinite(Number(n)) && Number(n) > 0 ? Math.floor(Number(n)) : 0;
  return count > 0 ? `${count} new` : idle;
}
