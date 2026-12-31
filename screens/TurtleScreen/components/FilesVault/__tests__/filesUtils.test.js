import {
  folderHue, folderColor, folderTint, formatSize, documentIcon, isDocument, isPdf, collapseCrumbs, sortFolderItems, messageOf, gridCellSize, pictureOf,
} from '../filesUtils';

describe('filesUtils', () => {
  it('hues are stable per name and inside 0..359', () => {
    expect(folderHue('Taxes')).toBe(folderHue('Taxes'));
    expect(folderHue('Taxes')).not.toBe(folderHue('Receipts'));
    for (const n of ['a', 'Taxes', 'Ünïcode 🎉']) expect(folderHue(n)).toBeGreaterThanOrEqual(0);
    for (const n of ['a', 'Taxes', 'Ünïcode 🎉']) expect(folderHue(n)).toBeLessThan(360);
    expect(folderColor('Taxes')).toMatch(/^hsl\(\d+, 55%, 55%\)$/);
    expect(folderTint('Taxes', 0.2)).toMatch(/^hsla\(\d+, 55%, 55%, 0\.2\)$/);

    // Parity with boardColor (ConversationsOverlay.jsx): code-unit iteration, not
    // code-point — must agree on emoji/non-BMP names too. Recomputed here rather
    // than imported, since ConversationsOverlay.jsx is a component module with
    // native deps.
    const boardsWay = (name) => { let h = 0; for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) % 360; return h; };
    expect(folderHue('🎉')).toBe(boardsWay('🎉'));
    expect(folderHue('Ünïcode 🎉')).toBe(boardsWay('Ünïcode 🎉'));
    expect(folderHue('🎉')).toBe(261);
  });

  it('a file the pond could not draw has no picture, whatever its address says', () => {
    expect(pictureOf({ type: 'document', thumbnailUrl: '/t/a.webp', blurhash: 'LEHV6n' })).toBe('/t/a.webp');
    expect(pictureOf({ type: 'document', thumbnailUrl: '/t/zip.webp', blurhash: null })).toBeNull();
    // Photos and videos keep theirs: one without a blurhash is only an old one.
    expect(pictureOf({ type: 'image', thumbnailUrl: '/t/b.webp', blurhash: null })).toBe('/t/b.webp');
    expect(pictureOf({ type: 'document', thumbnailUrl: '' })).toBeNull();
    expect(pictureOf(null)).toBeNull();
  });

  it('formats sizes for a row', () => {
    expect(formatSize(0)).toBe('0 B');
    expect(formatSize(512)).toBe('512 B');
    expect(formatSize(12 * 1024)).toBe('12 KB');
    expect(formatSize(3.4 * 1024 * 1024)).toBe('3.4 MB');
    expect(formatSize(null)).toBe('');
  });

  it('picks a typed icon and recognises documents', () => {
    expect(documentIcon({ originalName: 'a.pdf' })).toBe('file-pdf-box');
    expect(documentIcon({ originalName: 'a.docx' })).toBe('file-word-box');
    expect(documentIcon({ originalName: 'a.xlsx' })).toBe('file-excel-box');
    expect(documentIcon({ originalName: 'a.pptx' })).toBe('file-powerpoint-box');
    expect(documentIcon({ originalName: 'a.zip' })).toBe('folder-zip-outline');
    expect(documentIcon({ originalName: 'a.json' })).toBe('code-json');
    expect(documentIcon({ originalName: 'notes.txt' })).toBe('file-document-outline');
    expect(documentIcon({ filename: 'x.md' })).toBe('language-markdown');
    expect(isDocument({ type: 'document' })).toBe(true);
    expect(isDocument({ type: 'image' })).toBe(false);
    expect(isDocument({})).toBe(false);
  });

  // isPdf decides whether a tap stays in the app or goes out to Quick Look, so
  // the rows the server typed badly matter as much as the ones it typed well.
  it('isPdf trusts a real mime, and falls back to the name when there is not one', () => {
    expect(isPdf({ mimeType: 'application/pdf' })).toBe(true);
    expect(isPdf({ mimeType: 'APPLICATION/PDF; charset=binary' })).toBe(true);
    // Pre-mimeType rows, and tunnelled rows the server types as octet-stream,
    // are still PDFs and still have it in the name.
    expect(isPdf({ originalName: 'lease.pdf' })).toBe(true);
    expect(isPdf({ originalName: 'lease.PDF', mimeType: 'application/octet-stream' })).toBe(true);
    expect(isPdf({ filename: 'scan.pdf?v=2' })).toBe(true);
    // A specific, non-PDF mime wins over a misleading name.
    expect(isPdf({ originalName: 'notes.pdf', mimeType: 'application/msword' })).toBe(false);
    expect(isPdf({ originalName: 'pdf-notes.docx' })).toBe(false);
    expect(isPdf({ originalName: 'report' })).toBe(false);
    expect(isPdf(null)).toBe(false);
  });

  it('collapses long crumb chains to Files › … › Parent › Name', () => {
    const chain = [{ id: 'a', name: 'Scans' }, { id: 'b', name: 'Taxes' }, { id: 'c', name: '2025' }, { id: 'd', name: 'Receipts' }];
    expect(collapseCrumbs(chain).map((c) => c.name)).toEqual(['Scans', '…', '2025', 'Receipts']);
    expect(collapseCrumbs(chain.slice(0, 3)).map((c) => c.name)).toEqual(['Scans', 'Taxes', '2025']);
    expect(collapseCrumbs([]).length).toBe(0);
    expect(collapseCrumbs(chain)[1].ellipsis).toBe(true);
  });

  it('re-sorts a page the same way the server does', () => {
    const items = [
      { id: '1', originalName: 'b.pdf', size: 5, uploadDate: 100, type: 'document' },
      { id: '2', originalName: 'a.jpg', size: 50, uploadDate: 300, type: 'image', originalDate: 50 },
      { id: '3', filename: 'C.pdf', size: 20, uploadDate: 200, type: 'document' },
    ];
    expect(sortFolderItems(items, 'name', 'asc').map((i) => i.id)).toEqual(['2', '1', '3']);
    expect(sortFolderItems(items, 'size', 'desc').map((i) => i.id)).toEqual(['2', '3', '1']);
    expect(sortFolderItems(items, 'date', 'desc').map((i) => i.id)).toEqual(['3', '1', '2']);
    expect(sortFolderItems(items, 'type', 'asc').map((i) => i.id)).toEqual(['1', '3', '2']);
    expect(sortFolderItems(items, 'nope', 'asc')).not.toBe(items);
  });

  // The folder grid showed TWO columns on every phone, for the whole life of
  // the feature: the cell width left room for the gaps BETWEEN tiles while
  // each tile also carried a marginRight, so a row of three wanted two points
  // more than the container had and the third wrapped. These pin the
  // arithmetic at the real widths — the bug was two points, so an assertion
  // that is not about exact fit would not have caught it.
  it('fits a full row of tiles inside the padded container on every phone width', () => {
    const PAD = 16;
    const GAP = 2;
    for (const width of [320, 375, 390, 393, 402, 428, 430, 440, 1024]) {
      const cell = gridCellSize(width, { cols: 3, gap: GAP, padding: PAD });
      const inner = width - PAD * 2;
      const row = cell * 3 + GAP * 2;
      expect(row).toBeLessThanOrEqual(inner);
      // And it must be a TIGHT fit — a cell small enough to always fit would
      // pass the line above while leaving a visible gutter on the right.
      expect(inner - row).toBeLessThan(3);
    }
  });

  it('is a whole number, never negative, and survives a width it cannot use', () => {
    expect(Number.isInteger(gridCellSize(402))).toBe(true);
    expect(gridCellSize(0)).toBe(0);
    expect(gridCellSize(20)).toBe(0);
    expect(gridCellSize(undefined)).toBe(0);
    // One column is the whole padded width; a silly column count cannot make
    // the tile wider than the row.
    expect(gridCellSize(400, { cols: 1, gap: 2, padding: 16 })).toBe(368);
    expect(gridCellSize(400, { cols: 0, gap: 2, padding: 16 })).toBe(368);
  });

  // I3: the sheets used to render the raw `API Error 409: {...}` blob
  // verbatim. messageOf() is the fix — three shapes a thrown Error can take.
  it('turns a thrown API/network error into words a person can read', () => {
    // 1) A JSON body with the server's own human wording (services/folders.js
    // sends exactly this for FOLDER_EXISTS/FOLDER_CYCLE/FOLDER_TOO_DEEP/
    // FOLDER_NAME_INVALID) — the embedded .message wins over the blob.
    const apiJson = new Error('API Error 409: {"success":false,"error":"FOLDER_EXISTS","message":"A folder named Taxes already exists here."}');
    expect(messageOf(apiJson)).toBe('A folder named Taxes already exists here.');

    // 2) An `API Error <status>: <text>` shape whose body is NOT JSON (e.g. a
    // plain-text 500) — the prefix is stripped and the server's text survives.
    const apiPlain = new Error('API Error 500: Internal Server Error');
    expect(messageOf(apiPlain)).toBe('Internal Server Error');

    // 3) A plain Error with no API-Error shape at all (e.g. documentOpen.js's
    // 'Could not download the file.') — passed through unchanged.
    const plain = new Error('Could not download the file.');
    expect(messageOf(plain)).toBe('Could not download the file.');

    // Bare strings and the empty/missing fallback.
    expect(messageOf('Just a string')).toBe('Just a string');
    expect(messageOf(new Error(''))).toBe('Something went wrong.');
    expect(messageOf(null)).toBe('Something went wrong.');

    // A .message/.error-less JSON body falls back to the API-Error prefix
    // strip rather than silently losing the body.
    const apiJsonNoMessage = new Error('API Error 400: {"success":false}');
    expect(messageOf(apiJsonNoMessage)).toBe('{"success":false}');
  });
});
