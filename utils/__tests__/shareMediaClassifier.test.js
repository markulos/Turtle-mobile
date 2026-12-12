import {
  classifySharedFile,
  isHttpImportUrl,
  supportedAudioVideoFiles,
  supportedDocumentFiles,
  supportedFolderFiles,
} from '../shareMediaClassifier';

describe('shareMediaClassifier', () => {
  test.each([
    [{ path: 'file:///tmp/not-really.pdf', mimeType: 'audio/mpeg' }, 'audio'],
    [{ path: 'file:///tmp/not-really.doc', mimeType: 'VIDEO/QUICKTIME' }, 'video'],
    [{ path: 'file:///tmp/photo.bin', mimeType: 'image/jpeg' }, 'image'],
  ])('uses a specific MIME type before the file extension', (entry, expected) => {
    expect(classifySharedFile(entry)).toBe(expected);
  });

  test.each([
    [{ path: 'file:///tmp/VOICE.M4A', mimeType: 'application/octet-stream' }, 'audio'],
    [{ path: 'content://share/clip', fileName: 'HOLIDAY.MOV', mimeType: '*/*' }, 'video'],
    [{ path: 'file:///tmp/interview.WAV', mimeType: '   ' }, 'audio'],
    [{ path: 'file:///tmp/COVER.JPEG' }, 'image'],
    [{ path: 'file:///tmp/session.OPUS?token=temporary' }, 'audio'],
  ])('falls back to a case-insensitive extension for missing or generic MIME', (entry, expected) => {
    expect(classifySharedFile(entry)).toBe(expected);
  });

  test('uses a specific document MIME over an audio-looking extension', () => {
    expect(
      classifySharedFile({
        path: 'file:///tmp/meeting.mp3',
        fileName: 'meeting.mp3',
        mimeType: 'application/pdf',
      })
    ).toBe('document');
  });

  test.each([
    { path: 'file:///tmp/recording.mp3', mimeType: 'audio/' },
    { path: 'file:///tmp/movie.mov', mimeType: 'video/ ' },
    { path: 'file:///tmp/recording.mp3', mimeType: 7 },
    { path: 'file:///tmp/movie.mov', mimeType: { type: 'video/mp4' } },
    { path: 'file:///tmp/recording.mp3', mimeType: null },
    { path: 'file:///tmp/movie.mov', mimeType: undefined },
    { path: 'file:///tmp/recording.mp3', mimeType: 'audio/m peg' },
  ])('does not use a media extension when a present MIME value is malformed', (entry) => {
    expect(classifySharedFile(entry)).toBe('unsupported');
  });

  test.each([
    null,
    undefined,
    'file:///tmp/song.mp3',
    {},
    { path: 42 },
    { mimeType: 7 },
    { mimeType: 'audio/mpeg' },
  ])(
    'treats malformed native entries as unsupported',
    (entry) => {
      expect(classifySharedFile(entry)).toBe('unsupported');
    }
  );

  test('returns only supported audio and video entries without rewriting them', () => {
    const audio = { path: 'file:///tmp/song.mp3', mimeType: 'audio/mpeg' };
    const video = { path: 'file:///tmp/movie.mp4', mimeType: 'video/mp4' };
    const document = { path: 'file:///tmp/notes.pdf', mimeType: 'application/pdf' };

    expect(supportedAudioVideoFiles([audio, null, document, video])).toEqual([audio, video]);
    expect(supportedAudioVideoFiles({ files: [audio] })).toEqual([]);
  });

  test.each([
    ['https://example.com/watch?v=7', true],
    ['HTTP://EXAMPLE.COM/live', true],
    ['  https://example.com/audio  ', true],
    ['ftp://example.com/song.mp3', false],
    ['file:///tmp/song.mp3', false],
    ['data:audio/mpeg;base64,AAA', false],
    ['example.com/song.mp3', false],
    ['not a url', false],
    [null, false],
  ])('accepts only valid HTTP(S) import URLs', (value, expected) => {
    expect(isHttpImportUrl(value)).toBe(expected);
  });

  it('recognises documents by mime or extension', () => {
    expect(classifySharedFile({ path: '/x/a.pdf', mimeType: 'application/pdf' })).toBe('document');
    expect(classifySharedFile({ path: '/x/a.docx' })).toBe('document');
    expect(classifySharedFile({ path: '/x/a.zip', mimeType: 'application/octet-stream' })).toBe('document');
    expect(classifySharedFile({ path: '/x/a.exe' })).toBe('unsupported');
    expect(supportedDocumentFiles([{ path: '/x/a.pdf' }, { path: '/x/b.jpg' }]).length).toBe(1);
  });

  // What the folder page's "Add from phone storage" row will take: a folder
  // shows documents AND a photo/video grid, so all three come along. Audio is
  // the deliberate exclusion — it has the Music vault's own import.
  it('takes documents, photos and videos into a folder but leaves audio out', () => {
    const pdf = { path: '/x/lease.pdf', mimeType: 'application/pdf' };
    const jpg = { path: '/x/b.jpg', mimeType: 'image/jpeg' };
    const mov = { path: '/x/c.mov', mimeType: 'video/quicktime' };
    const mp3 = { path: '/x/d.mp3', mimeType: 'audio/mpeg' };
    const exe = { path: '/x/e.exe' };

    expect(supportedFolderFiles([pdf, jpg, mp3, mov, exe, null])).toEqual([pdf, jpg, mov]);
    expect(supportedFolderFiles(undefined)).toEqual([]);
  });
});

/**
 * ── A VIDEO LINK, AND AN ARTICLE ───────────────────────────────────────
 *
 * Mark, 2026-12-11: an article link should just be saved on a board as a
 * note; "if it is a video ask if user wants to save as video or just audio".
 * The sheet had no way to tell them apart — `isHttpImportUrl` only asks
 * whether a string is an http URL.
 */
describe('isMediaLink', () => {
  const { isMediaLink } = require('../shareMediaClassifier');

  it('knows the places a link IS a video or a track', () => {
    for (const u of [
      'https://www.youtube.com/watch?v=abc123',
      'https://youtu.be/abc123',
      'https://m.youtube.com/watch?v=abc',
      'https://music.youtube.com/watch?v=abc',
      'https://vimeo.com/12345',
      'https://soundcloud.com/artist/track',
      'https://www.tiktok.com/@someone/video/123',
      'https://bandcamp.com/track/x',
    ]) {
      expect([u, isMediaLink(u)]).toEqual([u, true]);
    }
  });

  it('…and a direct file is media whoever serves it', () => {
    expect(isMediaLink('https://example.com/clip.mp4')).toBe(true);
    expect(isMediaLink('https://example.com/song.MP3?x=1')).toBe(true);
    expect(isMediaLink('https://example.com/talk.m4a#t=10')).toBe(true);
  });

  it('LEAVES AN ARTICLE ALONE — this is the whole point', () => {
    for (const u of [
      'https://estore.wacom.com/en-de/tablets-for-architects.html',
      'https://en.wikipedia.org/wiki/Brutalism',
      'https://example.com/recipe',
      'https://example.com/mp4-explained',       // the word, not the file
      'https://notyoutube.com/watch?v=abc',      // a suffix is not a host
    ]) {
      expect([u, isMediaLink(u)]).toEqual([u, false]);
    }
  });

  /**
   * ── INSTAGRAM IS JUDGED BY ITS PATH ──────────────────────────────────
   *
   * Mark, 2026-12-12, sharing a reel: "why does send to turtle not ask
   * first if user wants to save it as video or audio or inbox??" Because
   * the whole host was excluded — right when it was written, half-right
   * now that the chooser has a third answer and no longer finishes the
   * share. A reel is a piece of media by the shape of its URL.
   */
  it('knows an Instagram reel or post IS media', () => {
    for (const u of [
      'https://www.instagram.com/reel/DAbc123/',
      'https://instagram.com/reels/DAbc123/',
      'https://www.instagram.com/p/abc/',
      'https://www.instagram.com/tv/abc/',
      'https://instagram.com/reel/x/?igsh=abc',
      // What Instagram's own share sheet hands out now: opaque, and a
      // share of a THING by construction.
      'https://www.instagram.com/share/_kYbQ3xQ1/',
      'https://www.instagram.com/share/reel/abc/',
    ]) {
      expect([u, isMediaLink(u)]).toEqual([u, true]);
    }
  });

  /** …but a PERSON is not a piece of media. */
  it('…and that a profile is not', () => {
    for (const u of [
      'https://www.instagram.com/vintagevoyage/',
      'https://instagram.com/',
      'https://www.instagram.com/explore/tags/architecture/',
    ]) {
      expect([u, isMediaLink(u)]).toEqual([u, false]);
    }
  });

  /**
   * The cost of being wrong is asymmetric, so the still-ambiguous hosts
   * stay OUT: a media link mistaken for an article still saves perfectly
   * as a note with its preview, while an article mistaken for a video puts
   * a menu in front of somebody who wanted one tap.
   */
  it('does not guess at hosts whose links are usually a post', () => {
    for (const u of [
      'https://x.com/someone/status/1',
      'https://www.reddit.com/r/a/comments/b/c/',
      'https://www.facebook.com/someone/posts/1',
    ]) {
      expect([u, isMediaLink(u)]).toEqual([u, false]);
    }
  });

  it('is false for anything that is not a link', () => {
    for (const u of ['', '   ', 'not a url', 'ftp://host/f.mp4', null, undefined, 42]) {
      expect(isMediaLink(u)).toBe(false);
    }
  });
});
