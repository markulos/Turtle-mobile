const fs = require('fs');
const path = require('path');

/**
 * EVERY NAME THIS APP IMPORTS FROM THE PLAYER HAS TO BE A NAME THE PLAYER
 * EXPORTS.
 *
 * Mark, 2026-12-17: "the timelapse still shows always 0:00 even though it is
 * not @ 0:00".
 *
 * The playhead had been dead on the phone since the day the provider started
 * reading it itself. `@rntp/player`'s index is:
 *
 *   import * as TrackPlayer from './audio';
 *   export * from './interfaces'; export * from './events'; export * from './hooks';
 *   export default TrackPlayer;
 *
 * The hooks and the enums are named exports. The CALLS in audio.ts —
 * getProgress, play, seekTo, isPlaying — are on the default object and
 * nowhere else. `import { getProgress } from '@rntp/player'` is therefore
 * `undefined`: no build error, no red box, no warning. It throws a TypeError
 * at the call, the provider's `readProgress` catch turns that into zeros, and
 * a zero is indistinguishable from "a track that has just started". Jest saw
 * none of it because the provider's own mock offered `getProgress` as a named
 * export — a mock in a shape the real module has never had.
 *
 * A scan, because the only honest check is against the package on disk, and
 * requiring the package for real pulls in its TurboModule.
 */

const ROOT = path.resolve(__dirname, '../..');
const PKG = path.join(ROOT, 'node_modules/@rntp/player');
/** Where app code lives. Not ios/, android/, node_modules/. */
const APP_DIRS = ['components', 'context', 'screens', 'services', 'utils'];

const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
  const full = path.join(dir, entry.name);
  if (entry.isDirectory()) return entry.name === 'node_modules' ? [] : walk(full);
  return /\.(js|jsx)$/.test(entry.name) ? [full] : [];
});

const APP_FILES = APP_DIRS.flatMap((d) => walk(path.join(ROOT, d)));

/**
 * The file with its comment lines dropped.
 *
 * Every rule here is explained in a comment beside the code it governs, and
 * an explanation has to be able to name the thing it forbids — the note on
 * the provider's import quotes the broken line in full. A scan that cannot
 * tell the two apart teaches people to delete the explanation.
 */
const codeOnly = (src) => src.split('\n').filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).join('\n');

/** `{ a, b as c }` from every `import … from '@rntp/player'` in app code. */
const namedImports = () => {
  const found = new Map(); // name -> the file that asked for it
  for (const file of APP_FILES) {
    if (/__tests__|__mocks__/.test(file)) continue;
    const src = codeOnly(fs.readFileSync(file, 'utf8'));
    // `[^;]` so the clause cannot run backwards through an earlier import
    // statement and swallow ITS names — the whole file is one string here.
    const imports = src.matchAll(/import\s+([^;]*?)\s+from\s+'@rntp\/player'/g);
    for (const [, clause] of imports) {
      const braces = clause.match(/\{([\s\S]*)\}/);
      if (!braces) continue;
      for (const part of braces[1].split(',')) {
        const name = part.trim().split(/\s+as\s+/)[0].trim();
        if (name && !found.has(name)) found.set(name, path.relative(ROOT, file));
      }
    }
  }
  return found;
};

/** Every `export function|const|enum|class X` under the package's src. */
const exportsIn = (file) => {
  const src = fs.readFileSync(file, 'utf8');
  return [...src.matchAll(/^export\s+(?:async\s+)?(?:function|const|enum|class)\s+(\w+)/gm)]
    .map((m) => m[1]);
};

const TS_FILES = [...new Set(
  (function ts(dir) {
    return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) return ts(full);
      return /\.tsx?$/.test(e.name) ? [full] : [];
    });
  }(path.join(PKG, 'src')))
)];

/** The default-only module: its exports are reachable as `TrackPlayer.x`. */
const AUDIO_ONLY = new Set(exportsIn(path.join(PKG, 'src/audio.ts')));
/** Everything the index re-exports by name, from anywhere but audio.ts. */
const BY_NAME = new Set(
  TS_FILES.filter((f) => f !== path.join(PKG, 'src/audio.ts'))
    .flatMap(exportsIn)
);

describe('what the app may import by name from @rntp/player', () => {
  test('the index still exports audio.ts through the DEFAULT alone', () => {
    const index = fs.readFileSync(path.join(PKG, 'src/index.tsx'), 'utf8');
    expect(index).toMatch(/import \* as TrackPlayer from '\.\/audio'/);
    expect(index).toMatch(/export default TrackPlayer/);
    // The rule below only means anything while this is true. If a version of
    // the package starts re-exporting the calls by name, delete the rule
    // rather than working around it.
    expect(index).not.toMatch(/export \*\s*from '\.\/audio'/);
    // …and the scan itself is reading something, not an empty file.
    expect(AUDIO_ONLY.has('getProgress')).toBe(true);
    expect(BY_NAME.has('useIsPlaying')).toBe(true);
  });

  test('NO CALL FROM audio.ts IS TAKEN AS A NAMED IMPORT', () => {
    for (const [name, file] of namedImports()) {
      // `${file}` in the message because the failure is about one line in one
      // file and the name alone does not say which.
      expect({ name, file, onDefaultOnly: AUDIO_ONLY.has(name) })
        .toEqual({ name, file, onDefaultOnly: false });
    }
  });

  test('…and every name taken really is exported', () => {
    for (const [name, file] of namedImports()) {
      expect({ name, file, exported: BY_NAME.has(name) })
        .toEqual({ name, file, exported: true });
    }
  });

  test('the playhead is read off the default export', () => {
    const src = fs.readFileSync(path.join(ROOT, 'context/MusicPlayerContext.jsx'), 'utf8');
    const read = src.slice(src.indexOf('function readProgress()'), src.indexOf('const isForeground'));
    expect(read).toContain('TrackPlayer.getProgress()');
  });
});
