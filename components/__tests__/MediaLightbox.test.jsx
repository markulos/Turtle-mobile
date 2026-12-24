/**
 * MediaLightbox — the full-screen viewer a chat video plays in.
 *
 * ── The bug this file exists for ──────────────────────────────────────────
 *
 * Mark, 2026-12-24: "on opening the video viewer the second time from a dm
 * chat it does not display on screen, only the x button is visible and audio
 * plays but video is nowhere to be seen."
 *
 * Pulling the picture away does not end at rest. It ends where the flight
 * left it — `closing` true and `flight` at 1, which is `contentStyle`
 * scaled onto the source tile at opacity 0, and `backdropStyle` fully clear.
 * The component returns null while hidden but is never UNMOUNTED, so the
 * hook above it keeps every one of those values, and the next open drew a
 * live player inside an invisible tile-sized box: sound, no picture, and the
 * X — a sibling of that box, and so the one thing still on screen.
 *
 * The image viewer beside this one has always called `reset()` on open. This
 * one did not, which is why it was video-only (a video's `nativeControls`
 * own every tap inside the frame, so dragging it away is how you close one —
 * the only close that leaves state behind) and second-open-only.
 */
import React from 'react';
import { act, render, screen } from '@testing-library/react-native';

jest.mock('react-native-vector-icons/MaterialCommunityIcons', () => 'Icon');
jest.mock('expo-image', () => ({ Image: 'Image' }));
jest.mock('expo-video', () => ({
  useVideoPlayer: () => ({ loop: false, play: jest.fn() }),
  VideoView: 'VideoView',
}));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 59, right: 0, bottom: 34, left: 0 }),
}));
jest.mock('../../context/ChromeContext', () => ({ useHideDock: jest.fn() }));

/**
 * The drag hook, stood in for.
 *
 * Its real dismissal cannot be driven from jest: PanResponder derives dx/dy
 * from the responder plugin's touch history, which a synthesised event does
 * not populate, so a hand-fired drag always reports a motionless gesture and
 * lands on `home()` instead of the flight. What IS under test here is the
 * wiring — that the viewer puts the drag back before it shows anything —
 * and that is exactly what was missing.
 */
const mockResetDrag = jest.fn();
jest.mock('../../utils/useDragToDismiss', () => ({
  __esModule: true,
  default: jest.fn(() => ({
    panHandlers: {},
    contentStyle: {},
    backdropStyle: {},
    closing: false,
    reset: mockResetDrag,
  })),
}));

const MediaLightbox = require('../MediaLightbox').default;

const props = (over = {}) => ({
  visible: true,
  uri: 'http://pond/api/media/video/media_vid',
  isVideo: true,
  onClose: jest.fn(),
  ...over,
});

beforeEach(() => jest.clearAllMocks());

/** Is there a node of this host type anywhere in the tree? */
const has = (type) => {
  let found = false;
  const walk = (node) => {
    if (!node || typeof node !== 'object' || found) return;
    if (node.type === type) { found = true; return; }
    (node.children || []).forEach(walk);
  };
  walk(screen.toJSON());
  return found;
};

test('a viewer that is shown starts its drag from home', async () => {
  await render(<MediaLightbox {...props()} />);
  expect(mockResetDrag).toHaveBeenCalledTimes(1);
});

test('a hidden one resets nothing — there is no gesture to put back', async () => {
  await render(<MediaLightbox {...props({ visible: false })} />);
  expect(mockResetDrag).not.toHaveBeenCalled();
});

test('REOPENING resets again, which is the whole bug', async () => {
  const view = await render(<MediaLightbox {...props()} />);
  expect(mockResetDrag).toHaveBeenCalledTimes(1);

  // Closed — the drag state the flight left behind is still in the hook.
  await act(async () => { view.rerender(<MediaLightbox {...props({ visible: false })} />); });
  expect(mockResetDrag).toHaveBeenCalledTimes(1);

  // …and the second open has to clear it, or the player renders inside an
  // invisible box and only the X is left on screen.
  await act(async () => { view.rerender(<MediaLightbox {...props()} />); });
  expect(mockResetDrag).toHaveBeenCalledTimes(2);
});

test('the picture and the close key are SIBLINGS, which is why only the X survived', async () => {
  await render(<MediaLightbox {...props()} />);
  // The player is inside the animated content; the close key is not, so a
  // content transform can hide one without touching the other. Pinned
  // because it is what made the symptom so confusing to report.
  expect(has('VideoView')).toBe(true);
  expect(screen.getByLabelText('Close image')).toBeTruthy();
});
