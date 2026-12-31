import React from 'react';
import { act, render, screen, userEvent } from '@testing-library/react-native';

jest.mock('react-native-reanimated', () => {
  const mock = require('react-native-reanimated/mock');
  const pass = (f) => f || ((t) => t);
  return {
    ...mock,
    Easing: {
      out: pass, in: pass, inOut: pass,
      cubic: (t) => t, quad: (t) => t, linear: (t) => t, ease: (t) => t,
      bezier: () => (t) => t,
    },
    useAnimatedReaction: mock.useAnimatedReaction || (() => {}),
    cancelAnimation: mock.cancelAnimation || (() => {}),
    withDecay: mock.withDecay || (() => 0),
    runOnJS: mock.runOnJS || ((fn) => fn),
  };
});

/** The press-and-hold the stage built, so a test can actually press and hold. */
const mockLongPress = { enabled: null, onStart: null, onFinalize: null };
jest.mock('react-native-gesture-handler', () => {
  const { View } = require('react-native');
  const chain = () => new Proxy(function chainFn() {}, {
    get: (_target, key) => (key === 'then' ? undefined : () => chain()),
    apply: () => chain(),
  });
  return {
    Gesture: {
      Pan: () => chain(), Pinch: () => chain(), Tap: () => chain(),
      // Recorded rather than swallowed: the press-and-hold is the whole Live
      // Photo interaction, and a chain() stub would let it be wired to
      // nothing and still pass.
      LongPress: () => {
        const api = {
          enabled: (v) => { mockLongPress.enabled = v; return api; },
          minDuration: () => api,
          maxDistance: () => api,
          onStart: (fn) => { mockLongPress.onStart = fn; return api; },
          onFinalize: (fn) => { mockLongPress.onFinalize = fn; return api; },
        };
        return api;
      },
      Race: () => chain(), Simultaneous: () => chain(), Exclusive: () => chain(),
    },
    GestureDetector: ({ children }) => children,
    GestureHandlerRootView: View,
  };
});

jest.mock('expo-image', () => {
  const React = require('react');
  const { View } = require('react-native');
  return {
    Image: (props) => {
      if (props.source?.uri) mockImages.set(props.source.uri, props);
      return React.createElement(View, {
        testID: `img:${props.source?.uri}`,
        accessibilityLabel: props.accessibilityLabel,
      });
    },
  };
});
/** The last props each address was drawn with, to answer as the phone would. */
const mockImages = new Map();
/** The stage's shared values, to read what the zoom was told. */
const mockStage = { sv: null };
jest.mock('../stageValues', () => {
  const actual = jest.requireActual('../stageValues');
  return { ...actual, useStageValues: (w, h) => { mockStage.sv = actual.useStageValues(w, h); return mockStage.sv; } };
});
const mockFullscreen = { calls: 0, options: null };
/** Every player expo-video was asked for, in creation order. */
const mockPlayers = [];
jest.mock('expo-video', () => {
  const React = require('react');
  const { View } = require('react-native');
  return {
    // Runs the caller's setup against the player, so what a page configures
    // (muted, loop, and whether it starts itself) is observable.
    useVideoPlayer: (source, setup) => {
      const player = { source, play: jest.fn(), pause: jest.fn(), playing: false, muted: true };
      if (typeof setup === 'function') setup(player);
      mockPlayers.push(player);
      return player;
    },
    // Records what the page asked for, and exposes the imperative handle the
    // chrome's fullscreen key reaches through.
    VideoView: React.forwardRef((props, ref) => {
      // Only the VIDEO page passes these; the Live Photo clip's view must not
      // clobber them with undefined.
      if (props.fullscreenOptions) mockFullscreen.options = props.fullscreenOptions;
      React.useImperativeHandle(ref, () => ({
        enterFullscreen: () => { mockFullscreen.calls += 1; return Promise.resolve(); },
      }));
      return React.createElement(View, { testID: props.testID, style: props.style });
    }),
  };
});
jest.mock('expo-linear-gradient', () => ({ LinearGradient: () => null }));
jest.mock('expo-blur', () => {
  const { View } = require('react-native');
  return { BlurView: View };
});
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 47, bottom: 34, left: 0, right: 0 }),
  SafeAreaInsetsContext: require('react').createContext(null),
}));
jest.mock('react-native-vector-icons/MaterialCommunityIcons', () => 'Icon');

// The offline store, over a toy filesystem — see services/__tests__ for the
// store's own tests. Here it exists so the Save button has something real to
// talk to: a download that lands, and one that 404s.
const mockStore = new Map();
jest.mock('@react-native-async-storage/async-storage', () => ({
  getItem: jest.fn((k) => Promise.resolve(mockStore.has(k) ? mockStore.get(k) : null)),
  setItem: jest.fn((k, v) => { mockStore.set(k, v); return Promise.resolve(); }),
  removeItem: jest.fn((k) => { mockStore.delete(k); return Promise.resolve(); }),
}));
const mockFs = new Map();
const mockServer = { status: 200, urls: [] };
jest.mock('expo-file-system/legacy', () => ({
  documentDirectory: 'file:///docs/',
  getInfoAsync: jest.fn((uri) => Promise.resolve(
    mockFs.has(uri) ? { exists: true, size: 999, isDirectory: false } : { exists: false },
  )),
  makeDirectoryAsync: jest.fn(() => Promise.resolve()),
  deleteAsync: jest.fn((uri) => { mockFs.delete(uri); return Promise.resolve(); }),
  downloadAsync: jest.fn((url, dest) => {
    mockServer.urls.push(url);
    if (mockServer.status < 400) mockFs.set(dest, 999);
    return Promise.resolve({ uri: dest, status: mockServer.status });
  }),
}));
jest.mock('../../../../../context/MusicPlayerContext', () => ({
  useMusicPlayer: () => ({ pause: jest.fn() }),
}));

import PhotoViewer from '../PhotoViewer';
import { formatClock } from '../ViewerChrome';
import TagsSheet, { matchTags, mergeTags } from '../TagsSheet';
import { OfflineMediaProvider } from '../../../../../context/OfflineMediaContext';

describe('viewer helpers', () => {
  test('formatClock', () => {
    expect(formatClock(0)).toBe('0:00');
    expect(formatClock(7.9)).toBe('0:07');
    expect(formatClock(63)).toBe('1:03');
    expect(formatClock(3725)).toBe('1:02:05');
    expect(formatClock(NaN)).toBe('0:00');
  });
  test('matchTags ranks earlier matches first and ignores case', () => {
    expect(matchTags(['Beach', 'Trip', 'Road trip', 'Zebra'], 'tri')).toEqual(['Trip', 'Road trip']);
    expect(matchTags(['Beach', 'Trip'], '')).toEqual(['Beach', 'Trip']);
    expect(matchTags(['Beach'], 'xyz')).toEqual([]);
  });
  test('mergeTags trims, dedupes, keeps order', () => {
    expect(mergeTags(['A'], [' B ', '', 'A', 'C'])).toEqual(['A', 'B', 'C']);
  });
});

const DISPLAY = (id) => `https://pond/api/media/display/${id}.webp`;

const makeStore = () => {
  let value = null;
  const listeners = new Set();
  return {
    get: () => value,
    set: (next) => { value = next; listeners.forEach((l) => l(next)); },
    subscribe: (l) => { listeners.add(l); return () => listeners.delete(l); },
  };
};
const makeHdStore = () => {
  const ready = new Set();
  const listeners = new Set();
  return {
    get: (id) => ready.has(id),
    subscribe: (l) => { listeners.add(l); return () => listeners.delete(l); },
    mark: (id) => { ready.add(id); listeners.forEach((l) => l(id)); },
  };
};

const items = [
  { id: 'm0', type: 'image', compressedUrl: '/c/m0.jpg', width: 400, height: 300, tags: '[]', originalDate: '2026-09-08T09:00:00' },
  {
    id: 'm1', type: 'image', compressedUrl: '/c/m1.jpg', width: 4032, height: 3024, tags: '["Favourites"]',
    originalDate: '2026-09-09T14:03:00', filename: 'IMG_0001.HEIC', size: 2150000,
  },
  { id: 'm2', type: 'video', rawUrl: '/r/m2.mp4', width: 1920, height: 1080, tags: '[]' },
];

/** The same list, but m1 is an iOS Live Photo — a still that carries a clip. */
const livePhotoItems = items.map((it) => (
  it.id === 'm1' ? { ...it, motionUrl: '/api/media/raw/motion_m1.mov' } : it
));

const theme = {
  colors: {
    primary: '#3b82f6', background: '#000', surface: '#111', surfaceElevated: '#222',
    textPrimary: '#fff', textSecondary: '#ccc', textMuted: '#888', border: '#333',
  },
};

async function renderViewer(overrides = {}) {
  const props = {
    visible: true,
    items,
    initialIndex: 1,
    origin: null,
    activeStore: makeStore(),
    hdStore: makeHdStore(),
    dragStore: makeStore(),
    getFullUrl: (p) => `https://pond${p}`,
    tagSuggestions: ['Trip', 'Favourites', 'All'],
    onIndexSettled: jest.fn(),
    onCommitTags: jest.fn(),
    onToggleFavourite: jest.fn(),
    onShare: jest.fn(),
    onEditImage: jest.fn(),
    onClosed: jest.fn(),
    theme,
    insets: { top: 47, bottom: 34 },
    bottomInset: 90,
    ...overrides,
  };
  const view = await render(<PhotoViewer {...props} />);
  return { view, props, user: userEvent.setup() };
}

/** The same viewer, wrapped in the real offline store. */
async function renderViewerOffline(overrides = {}) {
  const props = {
    visible: true,
    items,
    initialIndex: 1,
    origin: null,
    activeStore: makeStore(),
    hdStore: makeHdStore(),
    dragStore: makeStore(),
    getFullUrl: (p) => `https://pond${p}`,
    tagSuggestions: [],
    onIndexSettled: jest.fn(),
    onCommitTags: jest.fn(),
    onToggleFavourite: jest.fn(),
    onShare: jest.fn(),
    onEditImage: jest.fn(),
    onClosed: jest.fn(),
    theme,
    insets: { top: 47, bottom: 34 },
    bottomInset: 90,
    ...overrides,
  };
  const view = await render(
    <OfflineMediaProvider><PhotoViewer {...props} /></OfflineMediaProvider>,
  );
  return { view, props, user: userEvent.setup() };
}

describe('PhotoViewer', () => {
  test('renders the active photo, both neighbours, and the chrome', async () => {
    const { props } = await renderViewer();
    expect(screen.getByTestId(`img:${DISPLAY('m1')}`)).toBeTruthy();
    expect(screen.getByTestId('viewer-page-m0')).toBeTruthy();
    expect(screen.getByTestId('viewer-page-m2')).toBeTruthy();
    expect(screen.getByText(/Sep 9, 2026/)).toBeTruthy();
    expect(screen.getByText('4032 × 3024')).toBeTruthy();
    expect(screen.getByTestId('viewer-favourite').props.accessibilityLabel).toBe('Remove from favourites');
    expect(props.activeStore.get()).toBe('m1');
  });

  test('a neighbour asks for its picture only once it is on the phone', async () => {
    const { props } = await renderViewer();
    expect(screen.queryByTestId(`img:${DISPLAY('m0')}`)).toBeNull();
    await act(async () => { props.hdStore.mark('m0'); });
    expect(screen.getByTestId(`img:${DISPLAY('m0')}`)).toBeTruthy();
  });

  test('the heavy copy of an old photo is never asked for, unless the light one fails', async () => {
    await renderViewer();
    expect(screen.queryByTestId('img:https://pond/c/m1.jpg')).toBeNull();
    await act(async () => { mockImages.get(DISPLAY('m1')).onError({ error: 'gone' }); });
    expect(screen.getByTestId('img:https://pond/c/m1.jpg')).toBeTruthy();
  });

  test('the tile’s own picture stands in until the photo has landed, then goes', async () => {
    const withTiles = items.map((it) => ({ ...it, thumbnailUrl: `/t/${it.id}.webp` }));
    await renderViewer({ items: withTiles });
    // The video too: it has nothing to show before its first frame.
    for (const id of ['m0', 'm1', 'm2']) expect(screen.getByTestId(`img:https://pond/t/${id}.webp`)).toBeTruthy();
    jest.useFakeTimers();
    try {
      await act(async () => { mockImages.get(DISPLAY('m1')).onLoad({ source: { width: 1600, height: 1200 } }); });
      expect(screen.getByTestId('img:https://pond/t/m1.webp')).toBeTruthy(); // under the fade
      await act(async () => { jest.advanceTimersByTime(400); });
      expect(screen.queryByTestId('img:https://pond/t/m1.webp')).toBeNull();
      expect(screen.getByTestId('img:https://pond/t/m0.webp')).toBeTruthy();
    } finally { jest.useRealTimers(); }
  });

  test('a zoomed drag is measured on the photo as it is DRAWN, not as it was written down', async () => {
    // m1 is stored 4032 x 3024 and arrives upright: the camera's numbers.
    await renderViewer();
    expect(mockStage.sv.aspect.value).toBeCloseTo(4 / 3);
    await act(async () => { mockImages.get(DISPLAY('m1')).onLoad({ source: { width: 1200, height: 1600 } }); });
    expect(mockStage.sv.aspect.value).toBeCloseTo(0.75);
  });

  test('the tags button opens the sheet, and every add commits immediately', async () => {
    const { props, user } = await renderViewer();
    expect(screen.queryByTestId('tags-sheet')).toBeNull();
    await user.press(screen.getByTestId('viewer-tags'));
    expect(screen.getByTestId('tags-sheet')).toBeTruthy();
    // Favourites is on the photo, so only Trip is offered (All is a system album).
    expect(screen.queryByTestId('tag-suggest-Favourites')).toBeNull();
    expect(screen.queryByTestId('tag-suggest-All')).toBeNull();
    await user.press(screen.getByTestId('tag-suggest-Trip'));
    expect(props.onCommitTags).toHaveBeenCalledWith('m1', ['Favourites', 'Trip']);
    await user.type(screen.getByTestId('tags-input'), 'Beach', { submitEditing: true });
    // The gallery has not handed the new tags back yet; the first add is kept.
    expect(props.onCommitTags).toHaveBeenLastCalledWith('m1', ['Favourites', 'Trip', 'Beach']);
    // Favourites can't be removed from here.
    await user.press(screen.getByTestId('tag-chip-Favourites'));
    expect(props.onCommitTags).toHaveBeenCalledTimes(2);
  });

  test('favourite, share and edit hand the active item to the gallery', async () => {
    const { props, user } = await renderViewer();
    await user.press(screen.getByTestId('viewer-favourite'));
    expect(props.onToggleFavourite).toHaveBeenCalledWith(items[1]);
    await user.press(screen.getByTestId('viewer-share'));
    expect(props.onShare).toHaveBeenCalledWith(items[1]);
    await user.press(screen.getByTestId('viewer-edit'));
    expect(props.onEditImage).toHaveBeenCalledWith(items[1]);
  });

  test('a video page shows play and mute instead of edit', async () => {
    await renderViewer({ initialIndex: 2 });
    expect(screen.getByTestId('viewer-play')).toBeTruthy();
    expect(screen.getByTestId('viewer-mute')).toBeTruthy();
    expect(screen.queryByTestId('viewer-edit')).toBeNull();
  });

  test('the fullscreen key hands the video to the native landscape player', async () => {
    mockFullscreen.calls = 0;
    const { user } = await renderViewer({ initialIndex: 2 });

    // Landscape, and back out when the phone is turned upright again.
    expect(mockFullscreen.options).toEqual({
      enable: true, orientation: 'landscape', autoExitOnRotate: true,
    });

    await user.press(screen.getByTestId('viewer-fullscreen'));
    expect(mockFullscreen.calls).toBe(1);
  });

  test('a photo has no fullscreen key — it is the video player going landscape', async () => {
    await renderViewer();
    expect(screen.queryByTestId('viewer-fullscreen')).toBeNull();
  });

  test('renders nothing while hidden', async () => {
    await renderViewer({ visible: false });
    expect(screen.queryByTestId('photo-viewer')).toBeNull();
  });

  test('the open item vanishing from the list closes the viewer', async () => {
    const { view, props } = await renderViewer();
    await view.rerender(<PhotoViewer {...props} items={[items[0], items[2]]} />);
    expect(props.onClosed).toHaveBeenCalled();
  });

  test('Android back is offered to the gallery overlay on top before it closes the viewer', async () => {
    // The image editor is a full-screen overlay inside THIS Modal, and
    // BackHandler listeners never fire inside a Modal on Android — the dialog
    // routes the key straight here. Without the offer, one back press closes
    // the viewer out from under an edit in progress.
    const onBackIntercept = jest.fn(() => true);
    const { props } = await renderViewer({ onBackIntercept });
    const modal = screen.getByTestId('photo-viewer-modal');

    await act(async () => { modal.props.onRequestClose(); });
    expect(onBackIntercept).toHaveBeenCalledTimes(1);
    expect(props.onClosed).not.toHaveBeenCalled();

    // Nothing on top any more: the key is the viewer's again.
    onBackIntercept.mockReturnValue(false);
    await act(async () => { modal.props.onRequestClose(); });
    expect(props.onClosed).toHaveBeenCalled();
  });

  test('a Live Photo wears the badge; an ordinary photo does not', async () => {
    await renderViewer({ items: livePhotoItems, initialIndex: 1 });
    // The badge IS the affordance — press-and-hold is invisible without it.
    expect(screen.getByTestId('viewer-live-badge')).toBeTruthy();

    await renderViewer({ items, initialIndex: 1 });
    expect(screen.queryByTestId('viewer-live-badge')).toBeNull();
  });

  test('the press-and-hold is armed ONLY on a photo that has motion', async () => {
    // An always-armed long press wins the race and cancels the pan, so on an
    // ordinary photo it would eat the swipe of anyone who rests a finger for
    // a third of a second before flicking.
    await renderViewer({ items, initialIndex: 1 });
    expect(mockLongPress.enabled).toBe(false);

    await renderViewer({ items: livePhotoItems, initialIndex: 1 });
    expect(mockLongPress.enabled).toBe(true);
  });

  test('holding plays the clip OVER the still, and letting go puts it away', async () => {
    await renderViewer({ items: livePhotoItems, initialIndex: 1 });
    mockPlayers.length = 0;
    expect(screen.queryByTestId('viewer-motion-m1')).toBeNull();

    await act(async () => { mockLongPress.onStart(); });
    expect(screen.getByTestId('viewer-motion-m1')).toBeTruthy();
    // Silent and mixing — the viewer may be sitting over the music player,
    // and three seconds of room tone is not worth taking the audio session.
    const player = mockPlayers.at(-1);
    expect(player.source).toBe('https://pond/api/media/raw/motion_m1.mov');
    expect(player.muted).toBe(true);
    expect(player.loop).toBe(false);
    expect(player.play).toHaveBeenCalled();

    // The still is still there underneath the whole time, so the lift has
    // nothing to reload.
    expect(screen.getByTestId(`img:${DISPLAY('m1')}`)).toBeTruthy();

    await act(async () => { mockLongPress.onFinalize(); });
    expect(screen.queryByTestId('viewer-motion-m1')).toBeNull();
  });

  test('a release the system never delivered as an end still stops the clip', async () => {
    // onFinalize, not onEnd: a cancelled gesture (a call arriving, the app
    // backgrounding) skips onEnd, and a clip left playing under a still that
    // nobody is touching is the failure anyone would notice.
    await renderViewer({ items: livePhotoItems, initialIndex: 1 });
    await act(async () => { mockLongPress.onStart(); });
    expect(screen.getByTestId('viewer-motion-m1')).toBeTruthy();
    expect(typeof mockLongPress.onFinalize).toBe('function');
    await act(async () => { mockLongPress.onFinalize(); });
    expect(screen.queryByTestId('viewer-motion-m1')).toBeNull();
  });

  test('closing the viewer mid-press does not leave a player running behind it', async () => {
    const { view, props } = await renderViewer({ items: livePhotoItems, initialIndex: 1 });
    await act(async () => { mockLongPress.onStart(); });
    expect(screen.getByTestId('viewer-motion-m1')).toBeTruthy();

    await view.rerender(<PhotoViewer {...props} items={livePhotoItems} visible={false} />);
    expect(screen.queryByTestId('viewer-motion-m1')).toBeNull();
  });

  test('with no overlay to ask, back closes the viewer as it always did', async () => {
    const { props } = await renderViewer();
    await act(async () => { screen.getByTestId('photo-viewer-modal').props.onRequestClose(); });
    expect(props.onClosed).toHaveBeenCalled();
  });
});

describe('Save for offline', () => {
  beforeEach(() => {
    mockStore.clear();
    mockFs.clear();
    mockServer.status = 200;
    mockServer.urls = [];
  });

  test('with no provider the button is simply absent — never a crash', async () => {
    await renderViewer();
    expect(screen.queryByTestId('viewer-offline')).toBeNull();
  });

  test('the button saves the DISPLAY tier and then reads the picture off disk', async () => {
    const { user } = await renderViewerOffline();
    const button = screen.getByTestId('viewer-offline');
    expect(button.props.accessibilityLabel).toBe('Save for offline');

    await user.press(button);

    // The bytes asked for are the ~1600px display variant, not the original.
    expect(mockServer.urls).toEqual(['https://pond/api/media/display/m1.webp']);
    // The button now offers the way back out...
    expect(screen.getByTestId('viewer-offline').props.accessibilityLabel).toBe('Remove offline copy');
    // ...and the page paints from the local file, which is what makes it work
    // with the pond unreachable.
    expect(screen.getByTestId('img:file:///docs/offline-media/m1__IMG_0001.jpg')).toBeTruthy();
  });

  test('pressing it again removes the copy and hands the page back to the server', async () => {
    const { user } = await renderViewerOffline();
    await user.press(screen.getByTestId('viewer-offline'));
    await user.press(screen.getByTestId('viewer-offline'));
    expect(screen.getByTestId('viewer-offline').props.accessibilityLabel).toBe('Save for offline');
    expect(screen.queryByTestId('img:file:///docs/offline-media/m1__IMG_0001.jpg')).toBeNull();
    expect(screen.getByTestId(`img:${DISPLAY('m1')}`)).toBeTruthy();
  });

  test('a failed download leaves nothing saved', async () => {
    mockServer.status = 500;
    const { user } = await renderViewerOffline();
    await user.press(screen.getByTestId('viewer-offline'));
    expect(screen.getByTestId('viewer-offline').props.accessibilityLabel).toBe('Save for offline');
    expect(screen.getByTestId(`img:${DISPLAY('m1')}`)).toBeTruthy();
  });

  test('a video has no offline button — its original is a different decision', async () => {
    await renderViewerOffline({ initialIndex: 2 });
    expect(screen.queryByTestId('viewer-offline')).toBeNull();
    expect(screen.getByTestId('viewer-play')).toBeTruthy();
  });
});

describe('TagsSheet over a selection (list mode)', () => {
  test('chips edit a plain tag list through onChange; the header tap flips the detent', async () => {
    const onChange = jest.fn();
    const user = userEvent.setup();
    await render(
      <TagsSheet
        tags={['Trip']}
        suggestions={['Trip', 'Beach', 'All']}
        onChange={onChange}
        onClose={jest.fn()}
        theme={theme}
        subtitle="3 photos selected"
      />,
    );
    expect(screen.getByText('3 photos selected')).toBeTruthy();
    await user.press(screen.getByTestId('tag-suggest-Beach'));
    expect(onChange).toHaveBeenCalledWith(['Trip', 'Beach']);
    await user.press(screen.getByTestId('tag-chip-Trip'));
    expect(onChange).toHaveBeenLastCalledWith(['Beach']);

    expect(screen.getByTestId('tags-sheet-grab').props.accessibilityLabel).toBe('Expand sheet');
    await user.press(screen.getByTestId('tags-sheet-grab'));
    expect(screen.getByTestId('tags-sheet-grab').props.accessibilityLabel).toBe('Collapse sheet');
    await user.press(screen.getByTestId('tags-sheet-grab'));
    expect(screen.getByTestId('tags-sheet-grab').props.accessibilityLabel).toBe('Expand sheet');
  });
});

describe('TagsSheet tapped faster than it renders', () => {
  test('the second tap keeps the first one\'s tag', async () => {
    // The parent never re-renders with the new tags here: that IS the gap.
    const onChange = jest.fn();
    const user = userEvent.setup();
    await render(
      <TagsSheet tags={['Trip']} suggestions={['Beach', 'Home']} onChange={onChange} onClose={jest.fn()} theme={theme} />,
    );
    await user.press(screen.getByTestId('tag-suggest-Beach'));
    await user.press(screen.getByTestId('tag-suggest-Home'));
    await user.press(screen.getByTestId('tag-chip-Trip'));
    expect(onChange.mock.calls.map((c) => c[0])).toEqual([
      ['Trip', 'Beach'], ['Trip', 'Beach', 'Home'], ['Beach', 'Home'],
    ]);
  });
});

describe('TagsSheet with its own Done action (the upload sheet)', () => {
  test('Done runs onDone and never onClose; the scrim still closes', async () => {
    const onDone = jest.fn();
    const onClose = jest.fn();
    const user = userEvent.setup();
    await render(
      <TagsSheet tags={['Trip']} suggestions={[]} onChange={jest.fn()} onClose={onClose} onDone={onDone} doneLabel="Upload" theme={theme} />,
    );
    await user.press(screen.getByTestId('tags-sheet-done'));
    expect(onDone).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByTestId('tags-sheet-done').props.accessibilityLabel).toBe('Upload');
  });
});
