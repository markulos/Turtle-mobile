/**
 * GET /api/notifications, as rows — utils/notificationRows.
 *
 * Two kinds share one list and one table: a COMMENT on a task, and a SHARE
 * (someone gave you a board, a playlist, a song, a folder, a planner board or
 * their whole calendar). The mapper is where they are told apart, and the thing
 * worth pinning is that neither kind borrows the other's fields — a share has
 * no task, and the row must not claim one is missing.
 */
import {
  notificationLine, notificationRows, notificationsLabel, shareGlyph, unreadNotifications,
} from '../notificationRows';

const comment = (over = {}) => ({
  id: 'ntf-1', type: 'comment', taskId: 't9', commentId: 'c1',
  actorId: 'u2', actorName: 'Ana', actorAvatarUrl: null,
  taskTitle: 'Order the tiles', taskItemType: 'task', taskExists: true,
  preview: 'Which grey?', createdAt: 1700, readAt: null, ...over,
});

/** A share as the pond sends it: subject fields set, task fields EMPTY. */
const share = (over = {}) => ({
  id: 'ntf-2', type: 'share',
  taskId: null, commentId: null, taskTitle: '', taskItemType: '', taskExists: false,
  actorId: 'u3', actorName: 'Bea', actorAvatarUrl: null,
  subjectType: 'album', subjectId: 'Trip', subjectLabel: 'Trip',
  preview: '', createdAt: 1800, readAt: null, ...over,
});

const one = (payload) => notificationRows({ notifications: [payload] })[0];

describe('a share row', () => {
  test('is about its subject, and claims no task at all', () => {
    const row = one(share());
    expect(row.kind).toBe('share');
    expect(row.subjectType).toBe('album');
    expect(row.subjectId).toBe('Trip');
    expect(row.title).toBe('Trip');
    // Not "a task that has been deleted" — there was never a task. The page
    // draws a strikethrough off exactly this, so getting it wrong would cross
    // out a board that is perfectly fine.
    expect(row.taskId).toBe(null);
    expect(row.taskExists).toBe(false);
    expect(row.itemType).toBe('');
  });

  test('says who shared what kind of thing', () => {
    expect(notificationLine(one(share()))).toBe('Bea shared a board with you');
    expect(notificationLine(one(share({ subjectType: 'playlist', subjectLabel: 'Roadtrip' }))))
      .toBe('Bea shared a playlist with you');
    expect(notificationLine(one(share({ subjectType: 'track', subjectLabel: 'Vienna' }))))
      .toBe('Bea shared a song with you');
    expect(notificationLine(one(share({ subjectType: 'folder', subjectLabel: 'Tax' }))))
      .toBe('Bea shared a folder with you');
    expect(notificationLine(one(share({ subjectType: 'project', subjectLabel: 'Kitchen' }))))
      .toBe('Bea shared a planner board with you');
    // A canvas is called a board in front of a person.
    expect(notificationLine(one(share({ subjectType: 'canvas', subjectLabel: 'House' }))))
      .toBe('Bea shared a board with you');
  });

  test('a whole calendar has no name, and the row does not invent one', () => {
    const row = one(share({ subjectType: 'all-tasks', subjectId: '*', subjectLabel: '' }));
    expect(notificationLine(row)).toBe('Bea shared their calendar with you');
    expect(row.title).toBe('');
  });

  test('a kind this build has never heard of still gets a sentence', () => {
    // The pond ships ahead of the phone, so a newer subject WILL arrive here.
    const row = one(share({ subjectType: 'wormhole', subjectLabel: 'X' }));
    expect(notificationLine(row)).toBe('Bea shared an item with you');
    expect(row.title).toBe('X');
    expect(shareGlyph('wormhole')).toBe('share-variant');
  });

  test('an unnamed actor is "Someone", never a blank', () => {
    expect(notificationLine(one(share({ actorName: '' })))).toBe('Someone shared a board with you');
  });

  test('every kind has its own glyph', () => {
    const kinds = ['album', 'playlist', 'track', 'folder', 'project', 'canvas', 'all-tasks'];
    const glyphs = kinds.map(shareGlyph);
    expect(glyphs.every((g) => typeof g === 'string' && g.length > 0)).toBe(true);
    // Music is the one distinction that carries real information in a list of
    // shares: a playlist and a photo board are otherwise the same row.
    expect(shareGlyph('playlist')).not.toBe(shareGlyph('album'));
    expect(shareGlyph('track')).not.toBe(shareGlyph('album'));
  });
});

describe('a comment row is unchanged by any of that', () => {
  test('still names its task, its preview and whether it still exists', () => {
    const row = one(comment());
    expect(row.kind).toBe('comment');
    expect(row.taskId).toBe('t9');
    expect(row.taskExists).toBe(true);
    expect(row.title).toBe('Order the tiles');
    expect(row.preview).toBe('Which grey?');
    expect(row.subjectType).toBe(null);
    expect(notificationLine(row)).toBe('Ana commented on your task');
  });

  test('an event says event, and a deleted task is still flagged', () => {
    expect(notificationLine(one(comment({ taskItemType: 'event' })))).toBe('Ana commented on your event');
    expect(one(comment({ taskExists: false, taskTitle: '(deleted)' })).taskExists).toBe(false);
  });

  test('a missing title falls back rather than rendering empty', () => {
    expect(one(comment({ taskTitle: '' })).title).toBe('Untitled');
  });
});

describe('the list as a whole', () => {
  test('keeps the pond\'s order and counts what is unread', () => {
    const rows = notificationRows({ notifications: [share(), comment({ readAt: 5 })] });
    expect(rows.map((r) => r.id)).toEqual(['ntf-2', 'ntf-1']);
    expect(unreadNotifications(rows)).toBe(1);
  });

  test('survives a payload with nothing in it', () => {
    expect(notificationRows(null)).toEqual([]);
    expect(notificationRows({})).toEqual([]);
    expect(notificationRows({ notifications: [null, { nope: true }] })).toEqual([]);
    expect(unreadNotifications(null)).toBe(0);
  });

  test('the card\'s subtitle names both kinds when nothing is waiting', () => {
    expect(notificationsLabel(0)).toBe('Comments and shares');
    expect(notificationsLabel(3)).toBe('3 new');
  });
});
