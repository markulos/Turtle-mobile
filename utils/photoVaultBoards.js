import { formatTrackLabel, musicBoardFacts } from './musicBoards';

const DAY_MS = 24 * 60 * 60 * 1000;
const collator = new Intl.Collator(undefined, { sensitivity: 'base' });

const objectMap = (value) =>
  value && typeof value === 'object' && !Array.isArray(value) ? value : {};

export const normalizeAlbumsPayload = (response = {}) => ({
  names: Array.isArray(response.albums) ? response.albums : [],
  coversByName: objectMap(response.covers),
  countsByName: objectMap(response.counts),
  latestDatesByName: objectMap(response.latestDate),
});

export const normalizeBoardSearch = (value) =>
  String(value ?? '').trim().toLowerCase().replace(/[-_\s]+/g, '');

const safeCount = (value) => {
  const count = Number(value);
  return Number.isFinite(count) && count > 0 ? Math.floor(count) : 0;
};

const safeTimestamp = (value) => {
  const timestamp = Number(value);
  return Number.isFinite(timestamp) && timestamp > 0 ? timestamp : 0;
};

export const formatBoardRecency = (timestamp, now = Date.now()) => {
  const value = safeTimestamp(timestamp);
  if (!value) return null;
  const days = Math.max(0, Math.floor((Number(now) - value) / DAY_MS));
  if (days === 0) return 'today';
  if (days < 30) return `${days}d`;
  if (days < 365) return `${Math.floor(days / 30)}mo`;
  return `${Math.floor(days / 365)}y`;
};

export const formatBoardItemLabel = (count) => {
  const safe = safeCount(count);
  return `${safe} item${safe === 1 ? '' : 's'}`;
};

/**
 * How many there are of what is on screen, or null while nobody knows. `of` says
 * which board (and filters) the pond counted: the last board's number is not a
 * first guess at this one's. An empty board used to open on "36,512 Items".
 */
export const totalFor = (total, of) => (total && total.of === of ? total.count : null);

// Single string, used for the accessibility label and by any caller that wants
// one blob. The CARD renders itemLabel and recency separately so the count and
// the age can carry different weights, as in the reference design.
export const formatBoardMetadata = (count, latestDate, now = Date.now()) => {
  const itemLabel = formatBoardItemLabel(count);
  const recency = formatBoardRecency(latestDate, now);
  return recency ? `${itemLabel} · ${recency}` : itemLabel;
};

export const buildPhotoVaultBoards = ({
  names = [],
  coversByName = {},
  countsByName = {},
  latestDatesByName = {},
  query = '',
  sortMode = 'recent',
  now = Date.now(),
  // Names of the boards that currently have a LIVE public link (Set or array,
  // matched case-insensitively). Published state is otherwise invisible from
  // the grid — you would have to open each board's menu to find out.
  liveAlbumNames = null,
  // Who each board is shared with INSIDE the pond, keyed by lower-cased board
  // name — the shape GET /api/album-access/mine answers in, so the whole grid
  // costs one request rather than one per card. A board nobody has is simply
  // absent from the map, which is why the lookup falls back to [] rather than
  // treating a missing key as unknown.
  sharedByName = null,
  // tag → audio count, lower-cased (utils/musicBoards). A board the whole of
  // which is audio is a PLAYLIST wearing a board's clothes, and is labelled
  // and opened as one. Absent (the default) means nobody asked the question,
  // and every board stays a photo board — which is what every caller that has
  // no music library to hand should get.
  musicCounts = null,
} = {}) => {
  const seen = new Set();
  const normalizedQuery = normalizeBoardSearch(query);
  const liveNames = new Set(
    Array.from(liveAlbumNames || []).map((name) => String(name).toLowerCase()),
  );
  const sharedMap = objectMap(sharedByName);

  const boards = names
    .filter((name) => typeof name === 'string' && name.trim())
    .map((name) => name.trim())
    .filter((name) => {
      if (seen.has(name)) return false;
      seen.add(name);
      return true;
    })
    .map((name) => {
      const count = safeCount(countsByName?.[name]);
      const latestDate = safeTimestamp(latestDatesByName?.[name]);
      const normalizedName = normalizeBoardSearch(name);
      const { isMusic, trackCount } = musicBoardFacts(name, count, musicCounts);
      // A music board counts in TRACKS. The word is the quietest half of the
      // indicator and the one that is always read: it sits where the item
      // count already was, so it costs no room and no second glance.
      // A name the pond has not counted (it came from a tag on a loaded photo, or
      // the counts are still on their way) says nothing. "0 items" is an answer.
      const counted = Object.prototype.hasOwnProperty.call(objectMap(countsByName), name);
      const itemLabel = isMusic ? formatTrackLabel(trackCount) : counted ? formatBoardItemLabel(count) : ' ';
      const recency = formatBoardRecency(latestDate, now);
      return {
        name,
        normalizedName,
        covers: Array.isArray(coversByName?.[name])
          ? coversByName[name].filter(Boolean).slice(0, 4)
          : [],
        count,
        latestDate,
        isMusic,
        trackCount,
        itemLabel,
        recency,
        // Keeps the ' · ' join formatBoardMetadata uses — the card splits on
        // it to say "updated 3d" in its accessibility label.
        metadata: recency ? `${itemLabel} · ${recency}` : itemLabel,
        isLive: liveNames.has(name.toLowerCase()),
        // The card draws these as a face stack. Always an array so the card
        // never has to guard, and never shared with the caller's map.
        sharedWith: Array.isArray(sharedMap[name.toLowerCase()])
          ? sharedMap[name.toLowerCase()].slice()
          : [],
      };
    })
    .filter((board) => !normalizedQuery || board.normalizedName.includes(normalizedQuery));

  const compareName = (a, b) => collator.compare(a.name, b.name);
  const compare = sortMode === 'largest'
    ? (a, b) => b.count - a.count || compareName(a, b)
    : sortMode === 'alphabetical'
      ? compareName
      : (a, b) => b.latestDate - a.latestDate || compareName(a, b);

  return boards.sort((a, b) => {
    const aFavourite = a.name.toLowerCase() === 'favourites';
    const bFavourite = b.name.toLowerCase() === 'favourites';
    if (aFavourite !== bFavourite) return aFavourite ? -1 : 1;
    return compare(a, b);
  });
};

/**
 * The boards just built, with every one that did not change swapped for the
 * object it already was.
 *
 * The page's data lands in several replies (the albums, who has them, which
 * are on the web, the music), and each builds all the boards again. A card is
 * memoized on its board object, so without this every reply redrew every card
 * in the library, in the first seconds of the page being open.
 */
export const keepSameBoards = (previous, next) => {
  const before = new Map(previous.map((board) => [board.name, board]));
  const kept = next.map((board) => {
    const old = before.get(board.name);
    return old && JSON.stringify(old) === JSON.stringify(board) ? old : board;
  });
  return kept.length === previous.length && kept.every((board, i) => board === previous[i]) ? previous : kept;
};
