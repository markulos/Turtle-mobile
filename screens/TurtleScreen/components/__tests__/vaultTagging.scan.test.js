/**
 * The gallery cannot be mounted here, so its half of tagging is pinned as
 * text: every list the viewer can walk is patched by the one local applier,
 * every single-photo save goes through the one writer, and the pager's list is
 * not rebuilt for a viewer that is closed.
 */
import fs from 'fs';
import path from 'path';

const SRC = fs.readFileSync(path.join(__dirname, '..', 'MediaGallery.jsx'), 'utf8').replace(/\r\n/g, '\n');
const CODE = SRC.split('\n').filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).join('\n');
const between = (from, to) => {
  const at = CODE.indexOf(from);
  expect(at).toBeGreaterThan(-1);
  return CODE.slice(at, CODE.indexOf(to, at));
};

test('a tag reaches every list the viewer can be walking', () => {
  const body = between('const applyTagsLocally = useCallback', 'const patchMediaLocally');
  for (const setter of ['setSelectedMedia', 'setUploadItems', 'patchSparseTags', 'setServerSearch', 'setViewerListOverride', 'setViewerSoloItem']) {
    expect(body).toContain(`${setter}(`);
  }
});

test('one photo is saved by the writer only', () => {
  const taps = between('const commitTags = useCallback', 'const [bulkTagsOpen');
  expect(taps).not.toContain('sendOrQueue(');
  expect(taps.match(/tagWriterRef\.current\.write\(/g)).toHaveLength(2);
});

test('the pager list is asked for only while a photo is open, still reversed', () => {
  expect(CODE).toMatch(/const viewerSourceItems = selectedMedia !== null\s*\? viewerSourceFor\(/);
  expect(between('const viewerSourceFor = useCallback', 'const viewerSourceItems')).toContain('base.slice().reverse()');
});

test('a photo tapped before its page has settled opens when the GRID catches up', () => {
  // The pager's list does not move while the viewer is closed, so waiting on
  // it would leave the tap to the fallback timer.
  const waiting = between('const waiting = pendingOpenRef.current;\n    if (!waiting', 'useEffect(() => () => { if (pendingOpenRef');
  expect(waiting).toContain('readViewerSourceRef.current()');
  expect(waiting).toMatch(/\[activeTab, uploadDisplayItems, displayItems, openViewer\]/);
});
