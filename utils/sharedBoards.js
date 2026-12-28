/**
 * Shared boards: the shapes the pond sends, and what the screens say about them.
 *
 * A board is named by (kind, owner, name), never by its name alone: two people
 * can each own a "Trip" and they are different boards. `kind` is the pond's
 * word: 'album' is a photo board (a playlist too), 'project' a planner board.
 * Everyone on one sees all of it. Who may add things of their OWN is the pond's
 * answer (`canAdd`): on a photo board the owner picks them person by person, on
 * a planner board it is everyone. Whoever added a thing, or the board's owner,
 * takes it off again.
 *
 * Server: routes/sharedBoards.js. Pure: no React.
 */
export const ITEM_TYPES = ['media', 'note', 'canvas'];
export const TYPE_LABEL = { media: 'Photos & videos', note: 'Notes', canvas: 'Canvases' };
/** The pond takes this many in one add. */
export const MAX_PICK = 200;

const enc = encodeURIComponent;

/** Does this say the pond has no such route, rather than that a board is gone? */
export const isMissingRoute = (e) => {
  const said = String(e?.message || '');
  return /\b404\b/.test(said) && !/BOARD_NOT_FOUND/.test(said);
};

/** One of the pond's boards as the row the strip and the page read. */
export function boardRow(b) {
  const counts = b.counts || {};
  return {
    kind: b.kind,
    album: b.board,
    ownerUserId: b.ownerUserId,
    ownerName: b.owner?.name || 'Someone',
    ownerAvatarUrl: b.owner?.avatarUrl || null,
    mine: !!b.mine,
    canAdd: !!b.canAdd,
    // What takes me off this board. Null on my own.
    shareId: b.shareId || null,
    people: b.people || [],
    counts,
    count: ITEM_TYPES.reduce((n, t) => n + (counts[t] || 0), 0),
    covers: b.covers || [],
  };
}

/**
 * Every shared board I am on, mine included.
 *
 * A pond that has not learned this answers 404, and then the older list of
 * boards given to me stands in. Those rows carry no `kind`, which is what tells
 * the page to open them the old way: to look at, not to add to.
 */
export async function fetchSharedBoards(api) {
  try {
    const res = await api.get('/shared-boards');
    return (Array.isArray(res?.boards) ? res.boards : []).map(boardRow);
  } catch (e) {
    if (!isMissingRoute(e)) throw e;
    const res = await api.get('/shared-albums');
    return Array.isArray(res?.albums) ? res.albums : [];
  }
}

/** What tells one row from another. Mine have no share id. */
export const boardKey = (b) => String(b?.shareId || `${b?.kind}:${b?.ownerUserId}:${b?.album}`);

/** The pond's address for one page of one kind of thing on a board. */
export function itemsPath(b, type, page, limit) {
  if (!b.kind) return `/shared-albums/${b.shareId}/items?page=${page}&limit=${limit}`;
  return `/shared-boards/items?kind=${b.kind}&owner=${enc(b.ownerUserId)}&board=${enc(b.album)}`
    + `&type=${type}&page=${page}&limit=${limit}`;
}

/** The request that takes me off a board somebody gave me. */
export const leavePath = (b) => `${b.kind === 'project' ? '/shares' : '/album-access'}/${b.shareId}`;

/** "You, Bea and 2 others". */
export function peopleLine(people) {
  const names = (people || []).map((p) => (p.me ? 'You' : p.name))
    .sort((a, b) => Number(b === 'You') - Number(a === 'You'));
  if (names.length <= 1) return names[0] || '';
  if (names.length <= 3) return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
  return `${names.slice(0, 2).join(', ')} and ${names.length - 2} others`;
}

/** What an add that did not take everything has to say, or null. */
export function skippedLine(skipped) {
  const n = (why) => (skipped || []).filter((s) => s.why === why).length;
  const theirs = n('not-yours');
  const there = n('already-there');
  const bits = [
    theirs ? `${theirs} ${theirs === 1 ? 'is' : 'are'} not yours to add` : '',
    there ? `${there} ${there === 1 ? 'was' : 'were'} already on the board` : '',
  ].filter(Boolean);
  return bits.length ? `${bits.join(', ')}.` : null;
}
