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
  carriesSubject, notificationLine, notificationRows, notificationsLabel, rowGlyph,
  noticeMediaId, rowTarget, shareGlyph, unreadNotifications,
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

  test('something added to a board I share says so, and opens the board the adder is on', () => {
    const row = one(share({ subjectType: 'board-add', subjectLabel: 'Beach.mov · Trip' }));
    expect(notificationLine(row)).toBe('Bea added to a shared board');
    expect(row.title).toBe('Beach.mov · Trip');
    expect(rowTarget(row)).toEqual({ kind: 'sharedBoard', id: 'Trip', ownerId: '', memberId: 'u3', tab: 'Photos' });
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

describe('where a tapped share goes', () => {
  test('each vault kind names its own screen, on the Photos tab', () => {
    // Every vault share lands on Photos: its gallery holds the whole pager —
    // boards, music and files — and each panel consumes its own kind.
    expect(rowTarget(one(share({ subjectType: 'album', subjectId: 'Trip' }))))
      .toEqual({ kind: 'sharedBoard', id: 'Trip', ownerId: 'u3', tab: 'Photos' });
    expect(rowTarget(one(share({ subjectType: 'playlist', subjectId: 'Roadtrip' }))))
      .toEqual({ kind: 'sharedPlaylist', id: 'Roadtrip', ownerId: 'u3', tab: 'Photos' });
    expect(rowTarget(one(share({ subjectType: 'track', subjectId: 'a2' }))))
      .toEqual({ kind: 'sharedTrack', id: 'a2', ownerId: 'u3', tab: 'Photos' });
    expect(rowTarget(one(share({ subjectType: 'folder', subjectId: 'fld_1' }))))
      .toEqual({ kind: 'sharedFolder', id: 'fld_1', ownerId: 'u3', tab: 'Photos' });
  });

  test('THE OWNER travels with it — a board is a name, not an id', () => {
    // Two members can both have shared a "Trip" with you. The notice's actor
    // is the owner, and the pair is what identifies the row to open; the name
    // alone would open whichever came back first.
    const target = rowTarget(one(share({ actorId: 'u_bea', subjectId: 'Trip' })));
    expect(target.ownerId).toBe('u_bea');
    expect(target.id).toBe('Trip');
  });

  test('a planner share is somewhere to GO, with nothing to open', () => {
    // Its rows are already mixed into the planner's own lists.
    expect(rowTarget(one(share({ subjectType: 'project', subjectId: 'Kitchen' }))))
      .toEqual({ kind: null, id: 'Kitchen', ownerId: 'u3', tab: 'Tasks' });
    const cal = rowTarget(one(share({ subjectType: 'all-tasks', subjectId: '*' })));
    expect(cal.kind).toBe(null);
    expect(cal.tab).toBe('Tasks');
    // The sentinel item_id is not an id anything can open.
    expect(cal.id).toBe('');
  });

  test('a CANVAS opens nothing — neither client can show another member\'s', () => {
    // The phone's canvas list is your own settings.canvasBoards, and nothing
    // reads /api/shared-canvases yet. Opening the canvases page would land on
    // a list that cannot contain it.
    expect(rowTarget(one(share({ subjectType: 'canvas', subjectId: 'cnv_1' })))).toBe(null);
  });

  test('an unknown kind opens NOTHING rather than guessing', () => {
    // The pond ships ahead of the phone. Landing somewhere wrong is worse than
    // a row that only tells you — which it still does.
    expect(rowTarget(one(share({ subjectType: 'wormhole' })))).toBe(null);
    expect(rowTarget(one(share({ subjectType: null })))).toBe(null);
  });

  test('a comment row has no share target at all', () => {
    expect(rowTarget(one(comment()))).toBe(null);
    expect(rowTarget(null)).toBe(null);
  });
});

/**
 * ── A FINISHED FOCUS BLOCK ─────────────────────────────────────────────
 *
 * Mark, 2026-12-10: starting a new block clears the last one's card out of
 * the chat, "and just have a saved notification log in notification tab just
 * for logging purposes".
 *
 * The pond writes one row per completed block: type 'focus', the MODE in
 * subjectType, the length in the label, no task, already read.
 */
describe('a finished focus block', () => {
  const row = (over = {}) => notificationRows({
    notifications: [{
      id: 'n1', type: 'focus', actorId: 'user_owner', actorName: 'Mark',
      createdAt: 1700, readAt: 1700,
      subjectType: 'focus', subjectId: 'sess-1', subjectLabel: '25 min',
      taskId: null, taskTitle: null, taskExists: false,
      ...over,
    }],
  })[0];

  it('names the block, not a person — you are both ends of it', () => {
    expect(notificationLine(row())).toBe('Focus session finished');
    expect(notificationLine(row({ subjectType: 'break' }))).toBe('Break finished');
  });

  it('carries its own subject, and invents no task', () => {
    const r = row();
    expect(r.subjectType).toBe('focus');
    expect(r.subjectId).toBe('sess-1');
    expect(r.title).toBe('25 min');
    // THE BUG this guards: before, a non-share kind fell through to the task
    // branch — "Untitled", itemType 'task', and a line reading "Mark updated
    // a task".
    expect(r.taskId).toBeNull();
    expect(r.taskExists).toBe(false);
    expect(r.itemType).toBe('');
  });

  it('arrives already read — a break you took on purpose is not a chore', () => {
    expect(row().unread).toBe(false);
  });

  it('gets the two glyphs the chat line uses', () => {
    expect(shareGlyph('focus')).toBe('brain');
    expect(shareGlyph('break')).toBe('coffee');
  });

  it('opens nothing: it is a log', () => {
    expect(rowTarget(row())).toBeNull();
  });
});


/**
 * ── WHAT THE POND DID WHILE YOU WERE ELSEWHERE ───────────────────────────
 *
 * Mark, 2026-12-23: "notify on more actions and group uploads and any other
 * action that is worth having in notifications."
 *
 * Three new kinds, and they are a third shape: no task (like a share) AND no
 * person (like a focus block). The count is already in the label the pond
 * composed, so the headline is the same sentence for one download or forty —
 * which is the whole point of grouping them at the source.
 */
describe('the pond reporting its own work', () => {
  const wire = (over = {}) => notificationRows({
    notifications: [{
      id: 'n1', type: 'download', subjectType: 'download', subjectLabel: 'Caribbean Blue',
      createdAt: 5, readAt: null, ...over,
    }],
  })[0];

  it('names no person — nobody did this to you', () => {
    const row = wire();
    expect(notificationLine(row)).toBe('Download finished');
    expect(notificationLine(row)).not.toMatch(/Someone/);
    expect(row.actor).toBe('');
  });

  it('says which outcome it was', () => {
    expect(notificationLine(wire({ subjectType: 'download-failed' }))).toBe('Download failed');
    expect(notificationLine(wire({ type: 'upload', subjectType: 'upload' }))).toBe('New upload');
    expect(notificationLine(wire({ type: 'transcript', subjectType: 'transcript' }))).toBe('Transcription ready');
  });

  it('carries the label the pond counted, whether one thing or many', () => {
    expect(wire().title).toBe('Caribbean Blue');
    expect(wire({ subjectLabel: '12 downloads' }).title).toBe('12 downloads');
  });

  it('claims no task, so nothing is ever struck through', () => {
    // The trap these all share: a kind the mapper does not know names its own
    // subject would fall through to the task branch and draw "(deleted)".
    for (const kind of ['download', 'upload', 'transcript']) {
      const row = wire({ type: kind, subjectType: kind });
      expect(carriesSubject(row.kind)).toBe(true);
      expect(row.taskId).toBeNull();
      expect(row.taskExists).toBe(false);
      expect(row.title).not.toBe('(deleted)');
    }
  });

  it('has a glyph of its own, per outcome', () => {
    expect(rowGlyph(wire())).toBe('download');
    expect(rowGlyph(wire({ subjectType: 'download-failed' }))).toBe('download-off');
    expect(rowGlyph(wire({ type: 'upload', subjectType: 'upload' }))).toBe('tray-arrow-up');
    // …and falls back to the KIND, so a pond that sends no grain still draws
    // a download rather than the share icon.
    expect(rowGlyph({ kind: 'download', subjectType: null })).toBe('download');
    expect(shareGlyph('transcript')).toBe('text-recognition');
  });

  /**
   * ── WHAT A FINISHED DOWNLOAD IS ABOUT ────────────────────────────────────
   *
   * Mark, 2026-12-27: "let the notifications show the thumbnail of what was
   * downloaded and on click redirect to that notification element." One id
   * carries both halves, and the whole of the risk is reading another kind's
   * `subjectId` as a media id — an upload's is an album name, a share's is a
   * board, a transcription's is a bucket key, and a tap sent to any of those
   * as a photo opens nothing.
   */
  it('names the media row it became, and only a FINISHED download does', () => {
    expect(noticeMediaId(wire({ subjectId: 'm_blue' }))).toBe('m_blue');
    // A failed one never became a row: no picture, nothing to open.
    expect(noticeMediaId(wire({ subjectType: 'download-failed', subjectId: null }))).toBeNull();
    expect(noticeMediaId(wire({ type: 'upload', subjectType: 'upload', subjectId: 'Holidays' }))).toBeNull();
    expect(noticeMediaId(wire({ type: 'transcript', subjectType: 'transcript', subjectId: 'job_7' }))).toBeNull();
    expect(noticeMediaId(one(share({ subjectType: 'album', subjectId: 'Trip' })))).toBeNull();
    expect(noticeMediaId(one(comment()))).toBeNull();
    expect(noticeMediaId(null)).toBeNull();
  });

  it('opens that item in the vault, which needs no owner', () => {
    // The vault resolves the id and puts the item up on its board. No owner:
    // unlike a board — which is a NAME two members can both have shared — a
    // downloaded row is your own and an id is the whole address.
    expect(rowTarget(wire({ subjectId: 'm_blue' })))
      .toEqual({ kind: 'media', id: 'm_blue', ownerId: '', tab: 'Photos' });
  });

  it('opens nothing without one: a log is not an errand', () => {
    // An upload, a transcription and a failed download are all logs — and so
    // is a finished download against a pond that has not been deployed yet
    // and sends no id. A tap that lands nowhere is worse than no tap.
    expect(rowTarget(wire())).toBeNull();
    expect(rowTarget(wire({ subjectType: 'download-failed', subjectId: null }))).toBeNull();
    expect(rowTarget(wire({ type: 'upload', subjectType: 'upload' }))).toBeNull();
    expect(rowTarget(wire({ type: 'transcript', subjectType: 'transcript', subjectId: 'job_7' }))).toBeNull();
  });

  it('is still counted as unread, so the bell is honest', () => {
    expect(unreadNotifications([wire()])).toBe(1);
    expect(unreadNotifications([wire({ readAt: 9 })])).toBe(0);
  });
});
