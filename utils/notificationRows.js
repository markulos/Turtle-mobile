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
    default: return 'share-variant';
  }
}

/** What happened, as the row's headline. */
export function notificationLine(row) {
  const who = row.actor || 'Someone';
  if (row.kind === 'share') {
    // The whole of somebody's list is not a thing with a name.
    if (row.subjectType === 'all-tasks') return `${who} shared their calendar with you`;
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
      const shared = kind === 'share';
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

/** How many of these have not been seen. */
export function unreadNotifications(rows) {
  return (rows || []).reduce((n, r) => n + (r && r.unread ? 1 : 0), 0);
}

/** "2 new" for the card's subtitle, or the resting line when there are none. */
export function notificationsLabel(n, { idle = 'Comments and shares' } = {}) {
  const count = Number.isFinite(Number(n)) && Number(n) > 0 ? Math.floor(Number(n)) : 0;
  return count > 0 ? `${count} new` : idle;
}
