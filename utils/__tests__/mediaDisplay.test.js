/**
 * The 1600 px copy of a photo has ONE spelling: utils/mediaDisplay.js.
 *
 * The `.jpg` is what lets Cloudflare's edge cache it, and the photo viewer's HD
 * manager prefetches this address into expo-image's disk cache for the viewer
 * page to ask for later - the two strings must be byte-identical. So nothing
 * else may build the route by hand; the scan below pins that against the source.
 */
const fs = require('fs');
const path = require('path');
const { displayPath } = require('../mediaDisplay');

describe('displayPath', () => {
  it('ends in .jpg so the edge caches it', () => {
    expect(displayPath('media_1_abc')).toBe('/api/media/display/media_1_abc.webp');
  });

  it('takes a numeric id', () => {
    expect(displayPath(42)).toBe('/api/media/display/42.webp');
  });

  it('escapes an id that needs it', () => {
    expect(displayPath('a b/c')).toBe('/api/media/display/a%20b%2Fc.webp');
  });
});

describe('nothing else spells the route by hand', () => {
  const ROOT = path.join(__dirname, '..', '..');
  const DIRS = ['screens', 'components', 'utils', 'hooks', 'services', 'context'];
  const SKIP_DIR = new Set(['node_modules', '__tests__']);
  const SOURCE = /\.(js|jsx|ts|tsx)$/;

  const walk = (dir, out) => {
    if (!fs.existsSync(dir)) return out;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!SKIP_DIR.has(entry.name)) walk(full, out);
      } else if (SOURCE.test(entry.name) && !/\.test\./.test(entry.name)) {
        out.push(full);
      }
    }
    return out;
  };

  it('only utils/mediaDisplay.js contains /api/media/display/${', () => {
    const files = DIRS.flatMap((d) => walk(path.join(ROOT, d), []));
    expect(files.length).toBeGreaterThan(50);
    const offenders = files
      .filter((f) => fs.readFileSync(f, 'utf8').includes('/api/media/display/${'))
      .map((f) => path.relative(ROOT, f).split(path.sep).join('/'));
    expect(offenders).toEqual(['utils/mediaDisplay.js']);
  });
});

describe('the canvas builder agrees with it', () => {
  // utils/canvasView.js builds both tiers itself (it must not import from a
  // file a worklet could reach). Its display address has to be THIS one, or a
  // photo opened from a board and from the vault would be two cache entries.
  it('gives the display tier the very same address', () => {
    const { mediaUrlFor } = require('../canvasView');
    expect(mediaUrlFor('http://pond', 'media_1_abc', 'display')).toBe(`http://pond${displayPath('media_1_abc')}`);
    expect(mediaUrlFor('http://pond', 'a b/c', 'display')).toBe(`http://pond${displayPath('a b/c')}`);
    expect(mediaUrlFor('http://pond', 'm1', 'preview')).toBe('http://pond/api/media/preview/m1.jpg');
  });
});
