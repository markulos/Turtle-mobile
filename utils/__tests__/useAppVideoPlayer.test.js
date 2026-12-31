import fs from 'fs';
import path from 'path';
import React from 'react';
import { render } from '@testing-library/react-native';

const mockMend = jest.fn();
let mockPlayer = { id: 1 };
jest.mock('expo-video', () => ({ useVideoPlayer: () => mockPlayer }));
jest.mock('../../services/musicCard', () => ({ mendMusicCard: () => mockMend() }));
const { useAppVideoPlayer } = require('../useAppVideoPlayer');

const Probe = () => { useAppVideoPlayer('a.mp4'); return null; };

beforeEach(() => { mockMend.mockClear(); mockPlayer = { id: 1 }; });

test('a video going away puts the music card back; one that is only redrawn does not', async () => {
  const view = await render(<Probe />);
  await view.rerender(<Probe />);
  expect(mockMend).not.toHaveBeenCalled();
  await view.unmount();
  expect(mockMend).toHaveBeenCalledTimes(1);
});

test('a new source frees the old player, so it counts too', async () => {
  const view = await render(<Probe />);
  mockPlayer = { id: 2 };
  await view.rerender(<Probe />);
  expect(mockMend).toHaveBeenCalledTimes(1);
  await view.unmount();
});

test('nothing in the app uses the library hook directly', () => {
  const root = path.join(__dirname, '..', '..');
  const found = [];
  const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).forEach((e) => {
    if (['node_modules', '__tests__', 'ios', 'android', 'dist'].includes(e.name) || e.name.startsWith('.')) return;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) walk(full);
    else if (/\.jsx?$/.test(e.name) && e.name !== 'useAppVideoPlayer.js'
      && /import\s*{[^}]*useVideoPlayer[^}]*}\s*from\s*'expo-video'/.test(fs.readFileSync(full, 'utf8'))) found.push(path.relative(root, full));
  });
  walk(root);
  expect(found).toEqual([]);
});
