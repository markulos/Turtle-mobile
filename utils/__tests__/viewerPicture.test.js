import { photoBox, pictureSources, tileBox, tileSource } from '../viewerPicture';

const full = (p) => `https://pond${p}`;
const OLD = { id: 'o', type: 'image', compressedUrl: '/c/o.jpg', thumbnailUrl: '/t/o.webp', rawUrl: '/r/o.heic' };
const NEW = { id: 'n', type: 'image', thumbnailUrl: '/t/n.webp', rawUrl: '/r/n.heic' };

describe('what the viewer asks for', () => {
  test('an old photo: the small 1600 px copy first, the heavy one only if that fails', () => {
    expect(pictureSources(OLD, full)).toEqual([
      'https://pond/api/media/display/o.webp',
      'https://pond/c/o.jpg',
    ]);
  });

  test('a new photo never falls back to its original', () => {
    expect(pictureSources(NEW, full)).toEqual(['https://pond/api/media/display/n.webp']);
  });

  test('a photo the pond has no row for is read where it lies', () => {
    expect(pictureSources({ id: 'l', url: 'file:///a.jpg' }, (u) => u)).toEqual(['file:///a.jpg']);
    expect(pictureSources(null, full)).toEqual([]);
  });

  test('a turned photo asks for its turned copies, tile included', () => {
    const turned = { ...OLD, rotation: 90 };
    for (const uri of [...pictureSources(turned, full), tileSource(turned, full)]) expect(uri).toContain('r=90');
  });
});

describe('where the tile’s picture stands until then', () => {
  test('the middle square of a landscape photo is as tall as the photo', () => {
    expect(tileBox(4 / 3, 390, 844)).toMatchObject({ width: 292.5, height: 292.5, left: 48.75 });
    expect(photoBox(4 / 3, 390, 844)).toMatchObject({ width: 390, height: 292.5, left: 0 });
  });

  test('of an upright one, as wide as the screen; unknown is taken as upright', () => {
    expect(tileBox(0.75, 390, 844)).toMatchObject({ width: 390, height: 390, left: 0, top: 227 });
    expect(tileBox(0, 390, 844)).toMatchObject({ width: 390, height: 390, left: 0, top: 227 });
  });
});
