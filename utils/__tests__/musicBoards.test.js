import {
  formatTrackLabel,
  isAudioRow,
  musicBoardCounts,
  musicBoardFacts,
  rowDestination,
  sharedBoardFacts,
  tracksForBoard,
} from '../musicBoards';
import { buildPhotoVaultBoards } from '../photoVaultBoards';

// The shape /media/gallery?kind=audio answers with: tags are a JSON STRING on
// the wire, which is the form that has actually bitten callers before.
const track = (id, tags) => ({ id, type: 'audio', tags: JSON.stringify(tags) });

describe('musicBoardCounts', () => {
  it('counts the audio rows carrying each tag, keyed lower-case', () => {
    const counts = musicBoardCounts([
      track('1', ['Audio', 'Deep Work']),
      track('2', ['Audio', 'deep work']),
      track('3', ['Audio']),
    ]);
    expect(counts.get('audio')).toBe(3);
    // Both spellings are the same board — the pond's registry is COLLATE
    // NOCASE, so a case-sensitive count would split one playlist in two.
    expect(counts.get('deep work')).toBe(2);
  });

  it('takes several lists, so recordings count alongside the library', () => {
    const counts = musicBoardCounts([track('1', ['Sermons'])], [track('2', ['Sermons'])]);
    expect(counts.get('sermons')).toBe(2);
  });

  it('never counts the Voice recordings tag', () => {
    const counts = musicBoardCounts([track('1', ['Voice recordings', 'Sermons'])]);
    expect(counts.has('voice recordings')).toBe(false);
    expect(counts.get('sermons')).toBe(1);
  });

  it('survives rows with no tags, bad tags, or no list at all', () => {
    expect(musicBoardCounts(null).size).toBe(0);
    expect(musicBoardCounts([{ id: 'a' }, { id: 'b', tags: 'not json' }, { id: 'c', tags: [7] }]).size).toBe(0);
  });
});

describe('musicBoardFacts', () => {
  const counts = musicBoardCounts([
    track('1', ['Deep Work']),
    track('2', ['Deep Work']),
    track('3', ['Holiday']),
  ]);

  it('calls a board music only when every item in it is audio', () => {
    expect(musicBoardFacts('Deep Work', 2, counts)).toEqual({ isMusic: true, trackCount: 2 });
  });

  it('leaves a MIXED board alone — one song does not make a holiday a playlist', () => {
    expect(musicBoardFacts('Holiday', 240, counts)).toEqual({ isMusic: false, trackCount: 1 });
  });

  it('matches the board name case-insensitively', () => {
    expect(musicBoardFacts('deep WORK', 2, counts).isMusic).toBe(true);
  });

  it('says no when there is no music library to answer from', () => {
    expect(musicBoardFacts('Deep Work', 2, null)).toEqual({ isMusic: false, trackCount: 0 });
  });

  it('says no for a board with no audio at all', () => {
    expect(musicBoardFacts('Norway', 300, counts)).toEqual({ isMusic: false, trackCount: 0 });
  });
});

describe('tracksForBoard', () => {
  it('returns the board\'s rows in library order, across both lists', () => {
    const a = track('1', ['Deep Work']);
    const b = track('2', ['Other']);
    const c = track('3', ['deep work']);
    expect(tracksForBoard('Deep Work', [a, b], [c]).map((t) => t.id)).toEqual(['1', '3']);
  });

  it('is empty for a name nothing carries, and for no name', () => {
    expect(tracksForBoard('Nope', [track('1', ['Deep Work'])])).toEqual([]);
    expect(tracksForBoard('', [track('1', ['Deep Work'])])).toEqual([]);
  });
});

describe('formatTrackLabel', () => {
  it('counts in tracks, and gets the singular right', () => {
    expect(formatTrackLabel(1)).toBe('1 track');
    expect(formatTrackLabel(12)).toBe('12 tracks');
    expect(formatTrackLabel(0)).toBe('0 tracks');
    expect(formatTrackLabel(undefined)).toBe('0 tracks');
  });
});

/**
 * The join: the grid's own view-model. This is the test that would have
 * caught the shipped bug — eleven boards on the live pond that are entirely
 * music, none of them marked.
 */
describe('the boards grid, told about music', () => {
  const names = ['Deep Work', 'Norway', 'Holiday'];
  const countsByName = { 'Deep Work': 3, Norway: 2276, Holiday: 240 };
  const musicCounts = musicBoardCounts([
    track('1', ['Deep Work']), track('2', ['Deep Work']), track('3', ['Deep Work']),
    track('4', ['Holiday']),
  ]);
  const build = (extra) => buildPhotoVaultBoards({ names, countsByName, ...extra });
  const byName = (boards, name) => boards.find((b) => b.name === name);

  it('marks the all-audio board, counts it in tracks, and leaves the rest alone', () => {
    const boards = build({ musicCounts });
    const music = byName(boards, 'Deep Work');
    expect(music.isMusic).toBe(true);
    expect(music.trackCount).toBe(3);
    expect(music.itemLabel).toBe('3 tracks');

    const photos = byName(boards, 'Norway');
    expect(photos.isMusic).toBe(false);
    expect(photos.itemLabel).toBe('2276 items');

    // One song in a 240-photo board. Still a photo board.
    expect(byName(boards, 'Holiday').isMusic).toBe(false);
    expect(byName(boards, 'Holiday').itemLabel).toBe('240 items');
  });

  it('leaves every board a photo board when nobody passes a music library', () => {
    expect(build({}).every((b) => b.isMusic === false)).toBe(true);
  });

  it('keeps the " · " join in metadata, which the card splits on for "updated"', () => {
    const boards = build({ musicCounts, latestDatesByName: { 'Deep Work': Date.now() - 3 * 86400000 } });
    const music = byName(boards, 'Deep Work');
    expect(music.metadata).toBe('3 tracks · 3d');
    expect(music.metadata.split(' · ')[1]).toBe('3d');
  });
});

/**
 * A BOARD SOMEBODY ELSE OWNS.
 *
 * Mark, 2026-12-17: "also make shared with me music albums redirect to music
 * to be viewed and played". The strip of boards other people gave me had the
 * same bug the grid did, and it cannot be answered the same way: their tracks
 * are not in this phone's library, so the rows are counted from the share's
 * own listing — which is paged, and that is the interesting case.
 */
describe('isAudioRow', () => {
  it('reads the type, then the mime, then the extension', () => {
    expect(isAudioRow({ type: 'audio' })).toBe(true);
    expect(isAudioRow({ type: 'AUDIO' })).toBe(true);
    expect(isAudioRow({ mimeType: 'audio/mpeg' })).toBe(true);
    expect(isAudioRow({ originalName: 'Psalm.M4A' })).toBe(true);
    expect(isAudioRow({ filename: 'take.flac' })).toBe(true);
  });

  it('is not fooled by a photograph, or by nothing at all', () => {
    expect(isAudioRow({ type: 'image', originalName: 'beach.jpg' })).toBe(false);
    expect(isAudioRow({ mimeType: 'video/mp4' })).toBe(false);
    expect(isAudioRow({})).toBe(false);
    expect(isAudioRow(null)).toBe(false);
  });
});

describe('sharedBoardFacts', () => {
  it('calls a share music only when its audio covers the whole thing', () => {
    expect(sharedBoardFacts(4, 4)).toEqual({ isMusic: true, trackCount: 4 });
    // One song in a photo album. Still a photo album — hijacking its tap
    // would be a worse bug than the one this fixes.
    expect(sharedBoardFacts(1, 12)).toEqual({ isMusic: false, trackCount: 1 });
    expect(sharedBoardFacts(0, 12)).toEqual({ isMusic: false, trackCount: 0 });
  });

  it('is not fooled into calling an empty share a playlist', () => {
    expect(sharedBoardFacts(0, 0).isMusic).toBe(false);
    expect(sharedBoardFacts(undefined, undefined).isMusic).toBe(false);
  });

  /**
   * THE PAGED READ. The listing is fetched with limit=200, so a 300-item
   * share answers with 200 rows — and if every one of them is audio, the
   * naive test ("all the rows I saw were music") would call it a playlist on
   * evidence that stops 100 items short. The server's own count is what the
   * audio is measured against, so a truncated read falls back to photos.
   */
  it('falls back to photos when the listing was cut short of the count', () => {
    expect(sharedBoardFacts(200, 300).isMusic).toBe(false);
    // And the complete read of the same board is a playlist.
    expect(sharedBoardFacts(300, 300).isMusic).toBe(true);
  });

  it('survives a count the server did not send', () => {
    // No count means nothing to clear, and a share with audio in it is more
    // usefully a playlist than a grid of sleeves.
    expect(sharedBoardFacts(3, undefined)).toEqual({ isMusic: true, trackCount: 3 });
  });
});

/**
 * ── WHERE ONE ROW LIVES ────────────────────────────────────────────────────
 *
 * Mark, 2026-12-27: "on notification of download finished ... on click
 * redirect to that notification element, for a downloaded video let it be
 * viewing this element on its board." The gallery acts on this; the rule
 * itself is here so it can be read without six thousand lines around it.
 */
describe('rowDestination', () => {
  const video = (tags) => ({ id: 'v1', type: 'video', tags: JSON.stringify(tags) });

  it('shows a video in the viewer, on its board', () => {
    expect(rowDestination(video(['Downloads', 'Trailers'])))
      .toEqual({ tab: 'albums', board: 'Downloads', viewer: true });
  });

  it('still opens a row that is filed nowhere', () => {
    // No board invented from nothing — the viewer is the point, not the grid.
    expect(rowDestination(video([]))).toEqual({ tab: 'albums', board: null, viewer: true });
    expect(rowDestination({ type: 'image' })).toEqual({ tab: 'albums', board: null, viewer: true });
  });

  it('sends a track to its playlist instead, and opens no viewer', () => {
    // The vault's viewer is a photo viewer; a song's home is the one place
    // with a transport.
    expect(rowDestination(track('a1', ['Deep Work']), { musicBoard: true }))
      .toEqual({ tab: 'music', board: 'Deep Work', viewer: false });
  });

  it('a track whose board the library cannot account for lands on the tab', () => {
    // openBoard would land on a playlist page built from the audio library,
    // and a board that library does not know is an empty page — while the
    // Music tab itself is a working one. The same safe way to be wrong as
    // musicBoardFacts.
    expect(rowDestination(track('a1', ['Deep Work']), { musicBoard: false }))
      .toEqual({ tab: 'music', board: null, viewer: false });
    expect(rowDestination(track('a1', []))).toEqual({ tab: 'music', board: null, viewer: false });
  });

  it('reads a row the pond typed loosely', () => {
    // Tags arrive as a JSON string on the wire and as an array from /meta;
    // an mp3 whose `type` never got written is still a track.
    expect(rowDestination({ type: 'video', tags: ['Downloads'] }).board).toBe('Downloads');
    expect(rowDestination({ originalName: 'Psalm.mp3', tags: '["Audio"]' }, { musicBoard: true }))
      .toEqual({ tab: 'music', board: 'Audio', viewer: false });
    // A blank tag is not a board.
    expect(rowDestination(video(['  ', 'Trailers'])).board).toBe('Trailers');
    expect(rowDestination(null)).toEqual({ tab: 'albums', board: null, viewer: true });
  });
});
