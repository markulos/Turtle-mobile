const fs = require('fs');
const path = require('path');

/**
 * THE LARGE-FILE WARNING IS NOT THE DEFAULT ANY MORE.
 *
 * Mark, 2026-12-30: "remove the warning for loading large video on data and
 * only keep that as an optional option to turn on in settings but by default
 * dont have it".
 *
 * `openViewer` used to put an Alert in front of anything over 100 MB, every
 * time, for everyone. On a library that is mostly phone video that is most of
 * the taps — and the dialogue never looked at the network, only at the file's
 * size, so it said the same thing on home Wi-Fi as on a train.
 *
 * MediaGallery is seven thousand lines and a dozen contexts deep, so the
 * behaviour cannot be mounted; `warnLargeFiles.test.jsx` covers the
 * preference, and what is pinned HERE is the wiring between the two. Three
 * ways it could quietly come back, each of which would look reasonable in a
 * diff:
 *
 *   · the Alert loses its guard and is unconditional again;
 *   · the guard is kept but the setting defaults to ON;
 *   · the guard reads the context value directly instead of the ref, which
 *     works perfectly and re-renders every cell in the grid whenever the
 *     switch moves (`openViewer` is a useCallback with an EMPTY dependency
 *     list precisely so its identity can feed every cell's props).
 */

const read = (...parts) => fs.readFileSync(path.resolve(__dirname, '..', '..', ...parts), 'utf8');
const GALLERY = read('screens', 'TurtleScreen', 'components', 'MediaGallery.jsx');
const THEME = read('context', 'ThemeContext.js');
const SETTINGS = read('screens', 'SettingsScreen.js');

/** Source with its comments taken out — the notes explain the rule, the code has to keep it. */
const code = (src) => src
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/(^|[^:])\/\/.*$/gm, '$1');

describe('the large-file warning', () => {
  test('is GUARDED by the setting, not unconditional', () => {
    const body = code(GALLERY);
    // The Alert still exists — it was kept, not deleted.
    expect(body).toMatch(/Alert\.alert\(\s*'Large file'/);
    // …and the size test it rides on is never reached on its own: every
    // mention of the threshold is behind the flag.
    const guard = /warnLargeFilesRef\.current\s*&&\s*sizeMB\s*>\s*LARGE_FILE_MB/;
    expect(body).toMatch(guard);
    expect(body.match(/sizeMB\s*>\s*LARGE_FILE_MB/g)).toHaveLength(1);
  });

  test('reads the flag through a REF, so the grid is not re-rendered by it', () => {
    const body = code(GALLERY);
    expect(body).toMatch(/warnLargeFilesRef\s*=\s*useRef\(warnLargeFiles\)/);
    expect(body).toMatch(/warnLargeFilesRef\.current\s*=\s*warnLargeFiles/);
    // The callback that holds the Alert keeps its empty dependency list.
    expect(body).toMatch(/openViewerRef\.current\s*=\s*openViewer/);
  });

  test('defaults to OFF in the provider', () => {
    const body = code(THEME);
    expect(body).toMatch(/const \[warnLargeFiles, setWarnLargeFilesState\] = useState\(false\)/);
    // Persisted, and in the memo's dependency list — a value whose state
    // changes but whose dep is missing hands every consumer the same object
    // and the switch moves in Settings while nothing else hears about it.
    // That has happened twice in this file; the note above the list says so.
    expect(body).toMatch(/WARN_LARGE_FILES_KEY/);
    expect(body).toMatch(/warnLargeFiles, setWarnLargeFiles,/);
    const deps = body.slice(body.lastIndexOf('[dockGlow, dockGlowColor'));
    expect(deps.slice(0, deps.indexOf(']'))).toMatch(/warnLargeFiles/);
  });

  test('is reachable as a switch in Settings', () => {
    expect(SETTINGS).toMatch(/Ask before opening large files/);
    expect(code(SETTINGS)).toMatch(/onValueChange=\{setWarnLargeFiles\}/);
    // Findable by somebody searching the settings for the words they would
    // actually type — the search index is the only way into a deep section.
    expect(SETTINGS).toMatch(/warnLargeFiles: '[^']*\bdata\b[^']*'/);
    expect(SETTINGS).toMatch(/warnLargeFiles: '[^']*\bcellular\b[^']*'/);
  });
});
