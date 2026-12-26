import { audioPicturePath, hasTrackCover, trackCoverUri } from '../trackCover';

/**
 * The numbers in these tests are MEASURED, not imagined — 2026-12-10, against
 * the live library's 331 audio rows and the webps the pond actually serves
 * for them. See trackCover.js for the census; the shapes below are the three
 * kinds of row it found.
 */
const BASE = 'http://pond.local';

// A real cover: a blurhash, and a 1–8 KB picture behind the URL.
const WITH_COVER = {
  id: 'a',
  thumbnailUrl: '/api/media/thumbnails/a.webp',
  thumbnailLgUrl: '/api/media/thumbnails/a-lg.webp',
  blurhash: 'U57msPx?04900zV]}stiNMX7xnr?,?oLE#WV',
};

// 290 of Mark's 331. The URL is there, the route answers 200, and what comes
// back is 138 bytes of pure black. The blurhash is the only tell.
const NO_COVER = {
  id: 'b',
  thumbnailUrl: '/api/media/thumbnails/b.webp',
  thumbnailLgUrl: '/api/media/thumbnails/b-lg.webp',
  blurhash: null,
};

// Has a picture, and the picture is black — audio ripped from a video gets
// the first frame. One of the 41 (White Foxes, luma 0.008).
const BLACK_COVER = {
  id: 'c',
  thumbnailUrl: '/api/media/thumbnails/c.webp',
  blurhash: 'U00J8Vj[M{WBWBfQofj[M{ayxuoft7j[Rjay',
};

describe('hasTrackCover', () => {
  test('yes when the pond made a real picture', () => {
    expect(hasTrackCover(WITH_COVER)).toBe(true);
  });

  // THE WHOLE POINT. A thumbnail URL is not a cover, and this is the case
  // that would otherwise put 290 black squares down Mark's music list.
  test('NO when there is a thumbnail URL but no blurhash behind it', () => {
    expect(hasTrackCover(NO_COVER)).toBe(false);
  });

  test('no when the picture exists and is black', () => {
    expect(hasTrackCover(BLACK_COVER)).toBe(false);
  });

  test('a real cover that merely happens to be dark is kept', () => {
    // Rejecting all dark art would be worse than the bug — blurhashAverage
    // sets the bar at luma 0.04 for exactly this reason.
    const dark = { ...WITH_COVER, blurhash: 'U00J8Vj[M{WBWBfQofj[M{ayxuoft7j[Rjay'.replace('00J8V', '04|^$') };
    expect(hasTrackCover({ ...dark })).toBe(true);
  });

  test('an attached cover needs no proof — it was not generated', () => {
    // Nothing on /media/gallery sets artworkUrl today; web-search results and
    // queue items do, and those are covers somebody chose.
    expect(hasTrackCover({ id: 'd', artworkUrl: 'https://img/cover.jpg' })).toBe(true);
    expect(hasTrackCover({ id: 'd', artworkUrl: 'https://img/cover.jpg', blurhash: null })).toBe(true);
  });

  test('no row, or a row with no picture at all', () => {
    expect(hasTrackCover(null)).toBe(false);
    expect(hasTrackCover(undefined)).toBe(false);
    expect(hasTrackCover({ id: 'e' })).toBe(false);
    expect(hasTrackCover({ id: 'e', blurhash: WITH_COVER.blurhash })).toBe(false);
  });
});

describe('trackCoverUri', () => {
  test('a list tile takes the SMALL thumbnail, the panel takes the large', () => {
    expect(trackCoverUri(WITH_COVER, BASE))
      .toBe('http://pond.local/api/media/thumbnails/a.webp');
    expect(trackCoverUri(WITH_COVER, BASE, { large: true }))
      .toBe('http://pond.local/api/media/thumbnails/a-lg.webp');
  });

  test('real artwork outranks either generated size', () => {
    const row = { ...WITH_COVER, artworkUrl: 'https://img/cover.jpg' };
    expect(trackCoverUri(row, BASE)).toBe('https://img/cover.jpg');
    expect(trackCoverUri(row, BASE, { large: true })).toBe('https://img/cover.jpg');
  });

  test('null — not a URL — for every row without a cover', () => {
    expect(trackCoverUri(NO_COVER, BASE)).toBeNull();
    expect(trackCoverUri(NO_COVER, BASE, { large: true })).toBeNull();
    expect(trackCoverUri(BLACK_COVER, BASE)).toBeNull();
    expect(trackCoverUri(null, BASE)).toBeNull();
  });

  test('falls back a size rather than giving up, when only one exists', () => {
    expect(trackCoverUri({ ...WITH_COVER, thumbnailUrl: null }, BASE))
      .toBe('http://pond.local/api/media/thumbnails/a-lg.webp');
    expect(trackCoverUri({ ...WITH_COVER, thumbnailLgUrl: null }, BASE, { large: true }))
      .toBe('http://pond.local/api/media/thumbnails/a.webp');
  });
});


/**
 * A board mixes audio with photos, and a photo with no thumbnail falls back
 * to its raw file. For audio the raw file is the SONG, so it must never be
 * what comes back from here.
 */
describe('audioPicturePath', () => {
  const RAW = '/api/media/raw/a.mp3';

  test.each([['an empty string', ''], ['null', null], ['missing', undefined]])(
    'no picture when the thumbnail is %s, whatever the raw file is',
    (_, thumbnailUrl) => {
      expect(audioPicturePath({ type: 'audio', thumbnailUrl, rawUrl: RAW, compressedUrl: RAW })).toBeNull();
      expect(audioPicturePath({ type: 'audio', thumbnailUrl, rawUrl: RAW, blurhash: null })).toBeNull();
    },
  );

  test('with a blurhash in the row, the same rule as the music pages', () => {
    expect(audioPicturePath(WITH_COVER)).toBe('/api/media/thumbnails/a.webp');
    expect(audioPicturePath(NO_COVER)).toBeNull();
    expect(audioPicturePath(BLACK_COVER)).toBeNull();
  });

  test('a row that never carried a blurhash keeps the thumbnail it has', () => {
    // The board conversation's rows have no blurhash field. Reading that as
    // "no cover" would take the real covers off that page.
    expect(audioPicturePath({ thumbnailUrl: '/api/media/thumbnails/a.webp', rawUrl: RAW }))
      .toBe('/api/media/thumbnails/a.webp');
  });

  test('no row is no picture', () => {
    expect(audioPicturePath(null)).toBeNull();
  });
});
