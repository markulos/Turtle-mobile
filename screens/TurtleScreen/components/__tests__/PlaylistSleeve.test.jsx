import React from 'react';
import { render, screen } from '@testing-library/react-native';
import PlaylistSleeve, { coversOfLists, playlistCovers, recordKey } from '../PlaylistSleeve';

jest.mock('../AlbumPlaceholder', () => {
  const { View } = require('react-native');
  const R = require('react');
  return (p) => R.createElement(View, { testID: `record:${p.trackKey}` });
});
jest.mock('expo-image', () => {
  const { View } = require('react-native');
  const R = require('react');
  return { Image: (p) => R.createElement(View, { testID: `cover:${p.source.uri}`, style: p.style }) };
});

// Hashes of real pictures; a black one is not a cover (utils/blurhashAverage).
const HASHES = ['LEHV6nWB2yk8pyo0adR*.7kCMdnj', 'LGF5]+Yk^6#M@-5c,1J5@[or[Q6.', 'L6PZfSi_.AyE_3t7t7R**0o#DgR4', 'LKO2?U%2Tw=w]~RBVZRi};RPxuwH'];
const song = (n, hash = HASHES[n]) => ({ id: `s${n}`, thumbnailUrl: `/t/s${n}.webp`, blurhash: hash });
const base = 'https://pond';

test('four different covers share the tile', async () => {
  const covers = playlistCovers([0, 1, 2, 3].map((n) => song(n)), base);
  expect(covers).toHaveLength(4);
  await render(<PlaylistSleeve covers={covers} size={44} />);
  expect(screen.getByTestId(`cover:${covers[3]}`).props.style).toEqual({ width: 22, height: 22 });
});

test('fewer than four: one fills it, never a mosaic with a hole', () => {
  expect(playlistCovers([song(0), song(1), song(2)], base)).toEqual(['https://pond/t/s0.webp']);
});

test('a row for many playlists shows one cover of each', () => {
  const bare = { id: 'x', thumbnailUrl: '/t/x.webp', blurhash: null };
  const lists = [[song(0), song(1)], [bare], [bare, song(2)], [song(0), song(3)], [song(1)], [song(3)]];
  expect(coversOfLists(lists, base)).toEqual([0, 2, 1, 3].map((n) => `https://pond/t/s${n}.webp`));
  expect(coversOfLists([[bare]], base)).toEqual([]);
  expect(coversOfLists([], base)).toEqual([]);
});

test('a CD, twelve files of one sleeve, is one cover', () => {
  const cd = Array.from({ length: 12 }, (_, i) => ({ ...song(0), id: `c${i}`, thumbnailUrl: `/t/c${i}.webp` }));
  expect(playlistCovers(cd, base)).toHaveLength(1);
});

test('songs without a cover are passed over; with none at all, its own record', async () => {
  const bare = { id: 'x', thumbnailUrl: '/t/x.webp', blurhash: null };
  expect(playlistCovers([bare, song(1)], base)).toEqual(['https://pond/t/s1.webp']);
  expect(playlistCovers([bare], base)).toEqual([]);
  await render(<PlaylistSleeve name="Hymns" covers={[]} />);
  expect(screen.queryByTestId('playlist-sleeve')).toBeNull();
  expect(screen.getByTestId('record:snmyH')).toBeTruthy();
});

test('the CDs of one box are not all one colour', () => {
  const { moodOf } = require('../../../../utils/trackMood');
  const hues = [1, 2, 3, 4, 5, 6, 7, 8].map((n) => moodOf(recordKey(`Pope Shenouda / CD${n}`)).hue);
  const apart = hues.slice(1).map((h, i) => { const d = Math.abs(h - hues[i]); return Math.min(d, 360 - d); });
  expect(Math.min(...apart)).toBeGreaterThan(20);
});
