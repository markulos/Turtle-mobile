const fs = require('fs');
const path = require('path');

/**
 * ── BOTH LISTS ASK THE SAME QUESTION ───────────────────────────────────
 *
 * Mark, 2026-12-11, of the music search: "why on search for music the
 * thumbnails dont show".
 *
 * Because there are two renderers and only one of them had been told.
 * `renderTrack` (the library) grew album art on 2026-12-10; the search
 * list uses `renderSearchRow`, which hands VaultResultRow's leading slot
 * whatever it is given, and had been giving it a bare `music-note` since
 * before covers existed. Nothing failed — the second list simply never
 * learned, and no test could notice because neither list is mounted
 * anywhere in the suite.
 *
 * So this is a scan, and what it pins is the DRIFT rather than the pixels:
 * both renderers must resolve a cover the same way, and the thing with the
 * rules in it must be mounted rather than copied. A screenshot bug that
 * takes a day to find is almost always two call sites and one update.
 */
const ROOT = path.resolve(__dirname, '..');
const SRC = fs.readFileSync(path.join(ROOT, 'MusicVault.jsx'), 'utf8');
const SLEEVE = fs.readFileSync(path.join(ROOT, 'TrackSleeve.jsx'), 'utf8');
// Comments stripped, so a rule cannot pass on the strength of a note that
// says it is followed.
const code = SRC.split('\n').filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).join('\n');

/** The body of one `const <name> = useCallback(` through its dependency list. */
function renderer(name) {
  const from = code.indexOf(`const ${name} = useCallback(`);
  if (from < 0) throw new Error(`${name} is gone — this scan needs rewriting, not deleting`);
  const end = code.indexOf('}, [', from);
  return code.slice(from, end > 0 ? end : from + 6000);
}

describe('the music search row', () => {
  const search = renderer('renderSearchRow');

  test('RESOLVES A COVER, the same way the library row does', () => {
    expect(search).toMatch(/const cover = trackCoverUri\(item, mediaBase\);/);
    expect(renderer('renderTrack')).toMatch(/const cover = trackCoverUri\(item, mediaBase\);/);
  });

  test('draws the sleeve rather than a bare glyph', () => {
    expect(search).toMatch(/<TrackSleeve/);
    // The shape of the bug: a `music-note` written straight into the
    // leading slot, with nothing that could ever have shown a picture.
    expect(search).not.toMatch(/leading=\{\(\s*<Icon/);
  });

  /**
   * `mediaBase` decides where a cover resolves FROM and it arrives after
   * the first render. Left out of the deps, a row memoised before the
   * server base landed keeps resolving against nothing — which looks
   * exactly like this bug and is far harder to find.
   */
  test('…and re-renders when the media base finally arrives', () => {
    const deps = code.slice(code.indexOf('const renderSearchRow'));
    const list = /\}, \[([^\]]*)\]\)/.exec(deps)[1];
    expect(list).toMatch(/\bmediaBase\b/);
  });
});

describe('the sleeve itself', () => {
  test('is ONE component, mounted by both rows, not copied into each', () => {
    expect((code.match(/<TrackSleeve/g) || []).length).toBeGreaterThanOrEqual(2);
    expect(code).toMatch(/import TrackSleeve from '\.\/TrackSleeve';/);
  });

  test('stands the glyph down once there is a cover — except while playing', () => {
    // The playing row's glyph is the PAUSE button and the only thing on the
    // row that says "tap me to stop", so it survives the artwork.
    expect(SLEEVE).toMatch(/cover && !active \? null : \(/);
    expect(SLEEVE).toMatch(/name=\{active && isPlaying \? 'pause' : 'music-note'\}/);
  });

  test('scrims the glyph over artwork, and goes white on it', () => {
    // Somebody's album art can be any colour at all; the accent-tile ink is
    // for the accent tile, which a sleeve is not.
    expect(SLEEVE).toMatch(/color=\{cover \? '#FFFFFF' :/);
    expect(SLEEVE).toMatch(/\{cover \? \(\s*<View pointerEvents="none"/);
  });

  test('never decides FOR ITSELF whether a track has art', () => {
    // trackCover.js is the only place that question is answered, and it
    // takes a page to explain why the thumbnail URL cannot answer it.
    expect(SLEEVE).not.toMatch(/blurhash|thumbnailUrl/);
  });
});
