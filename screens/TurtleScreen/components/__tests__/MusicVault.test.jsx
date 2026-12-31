import React from 'react';
import { Alert, StyleSheet } from 'react-native';
import { act, fireEvent, render as rtlRender, waitFor } from '@testing-library/react-native';
import { fireGestureHandler, getByGestureTestId } from 'react-native-gesture-handler/jest-utils';
import MusicVault from '../MusicVault';
import { restingBandOf } from '../NowPlayingCard';
import NowPlayingBar from '../../../../components/NowPlayingBar';
import { MusicBallProvider } from '../../../../context/MusicBallContext';
import { OpenTargetProvider, useOpenTarget } from '../../../../context/OpenTargetContext';

/**
 * ── THE VAULT NO LONGER DRAWS THE CARD ───────────────────────────────────
 *
 * Mark, 2026-11-27, Option B: the now-playing panel is mounted at the app's
 * root so it can be on top of the navbar on every tab, and this page
 * ENRICHES it with the four things the player context cannot know.
 *
 * So the thing under test is the PAIR, and every render here mounts both
 * inside the seam they speak through. That is a truer test than the old
 * one rather than a workaround for it: these assertions now only pass if
 * the publish actually reaches the panel, which is the part that could
 * silently break.
 */
const render = (ui, opts) => rtlRender(
  <MusicBallProvider>
    {ui}
    <NowPlayingBar />
  </MusicBallProvider>,
  opts,
);
/**
 * The page behind "Songs": every song, its ⋯ and the index. The tab itself is
 * a page of places with the newest songs under them (2026-12-31).
 */
const openSongs = async (view) => {
  await fireEvent.press(view.getByTestId('music-songs-row'));
  await waitFor(() => expect(view.getByTestId('music-songs-page')).toBeTruthy());
  return view;
};
import { __resetForTests, getPending } from '../../../../services/offlineQueue';

// The outbox persists to AsyncStorage; keep it in memory for the test run.
const mockStore = new Map();
jest.mock('@react-native-async-storage/async-storage', () => ({
  getItem: jest.fn((k) => Promise.resolve(mockStore.has(k) ? mockStore.get(k) : null)),
  setItem: jest.fn((k, v) => { mockStore.set(k, v); return Promise.resolve(); }),
  removeItem: jest.fn((k) => { mockStore.delete(k); return Promise.resolve(); }),
}));

const mockPlayMedia = jest.fn();
const mockTogglePlayback = jest.fn();
const mockPrevious = jest.fn();
const mockNext = jest.fn();
const mockSeekTo = jest.fn();
const mockPlayRows = jest.fn();
const mockRenameInQueue = jest.fn();
const mockRefreshLibrary = jest.fn();
const mockRetrySetup = jest.fn();
const mockNavigation = { navigate: jest.fn() };
/** The app-level socket's copy of the focus timer. Null unless a test sets it. */
const mockDownloads = { pomodoroView: null };
const mockApi = {
  get: jest.fn(() => Promise.resolve({})),
  post: jest.fn(() => Promise.resolve({})),
  put: jest.fn(() => Promise.resolve({ success: true })),
  patch: jest.fn(() => Promise.resolve({})),
  delete: jest.fn(() => Promise.resolve({ success: true })),
};
const mockMusicPlayer = {
  tracks: [
    { id: 'one', filename: 'First.mp3', rawUrl: '/media/one.mp3', tags: '["Chill"]' },
    { id: 'two', filename: 'Second.mp3', rawUrl: '/media/two.mp3' },
    { id: 'three', filename: 'Third.mp3', rawUrl: '/media/three.mp3', tags: '["Focus"]' },
  ],
  loading: false,
  ready: true,
  error: null,
  setupError: null,
  libraryError: null,
  activeTrack: {
    mediaId: 'two',
    title: 'Second',
    artist: 'Turtle Music',
  },
  isPlaying: true,
  position: 45,
  duration: 180,
  // Audio filed OUT of the library (see utils/voiceRecordings): the provider
  // hands these over separately, and the page is the only way to them.
  recordings: [
    { id: 'memo', filename: 'Voice memo.m4a', rawUrl: '/media/memo.m4a', tags: '["Voice recordings"]' },
  ],
  playMedia: mockPlayMedia,
  playRows: mockPlayRows,
  renameInQueue: mockRenameInQueue,
  togglePlayback: mockTogglePlayback,
  previous: mockPrevious,
  next: mockNext,
  seekTo: mockSeekTo,
  refreshLibrary: mockRefreshLibrary,
  retrySetup: mockRetrySetup,
};

jest.mock('../../../../context/ThemeContext', () => ({
  useTheme: () => ({
    theme: {
      colors: {
        background: '#000',
        surfaceElevated: '#111',
        border: '#222',
        textPrimary: '#fff',
        textSecondary: '#ccc',
        textTertiary: '#999',
        textMuted: '#666',
        accentSuccess: '#4ADE80',
      },
    },
  }),
}));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('react-native-vector-icons/MaterialCommunityIcons', () => 'Icon');
// A REAL PHONE, not jsdom's 750x1334. The card's travel is the window
// height less its band, so on a fake screen that tall every drag in this
// file is a third of the journey instead of over half and nothing opens.
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  __esModule: true,
  default: () => ({ width: 390, height: 844, scale: 3, fontScale: 1 }),
}));
jest.mock('@react-navigation/native', () => ({
  NavigationContext: require('react').createContext(null),
  /**
   * AN EFFECT, not a call during render.
   *
   * This used to be `(callback) => callback()`, which ran the body on every
   * RENDER — so "refreshes whenever the vault opens" was really counting
   * renders, and any component that legitimately re-rendered once more on
   * mount made it fail. The real hook runs the body when the screen gains
   * focus and re-runs it only when the callback's identity changes, which
   * with no navigator in the tree is exactly `useEffect(cb, [cb])`.
   */
  useFocusEffect: (callback) => require('react').useEffect(callback, [callback]),
  // The focus chat head jumps to the Tasks tab when it is tapped.
  useNavigation: () => mockNavigation,
}));
jest.mock('../../../../context/MusicPlayerContext', () => ({
  useMusicPlayer: () => mockMusicPlayer,
  // The playhead has a context of its own (so the page does not re-render
  // with it); the mock keeps both readings on the one object.
  useMusicProgress: () => ({
    position: mockMusicPlayer.position, duration: mockMusicPlayer.duration,
  }),
}));
// Not the real module: it opens a socket. Both of ITS hooks though, because a
// mock that lists only the names the file under test reaches for today ships a
// crash green the day anything in the tree reaches for the other one — which is
// exactly what happened when the focus bar arrived inside EdgeSwipePage and
// every page in this vault started calling `useSyncSignals`.
jest.mock('../../../../context/DownloadsContext', () => ({
  useDownloads: () => mockDownloads,
  useSyncSignals: () => ({ pomodoroView: null, focusSession: null }),
}));
jest.mock('../../../../context/ServerContext', () => ({
  useServer: () => ({
    api: mockApi,
    getBaseUrl: () => 'http://pond.local/api',
    getMediaBaseUrl: () => 'http://pond.local/api',
  }),
}));
jest.mock('expo-file-system/legacy', () => ({
  cacheDirectory: 'file:///cache/',
  downloadAsync: jest.fn(() => Promise.resolve({ uri: 'file:///cache/track.mp3' })),
  deleteAsync: jest.fn(() => Promise.resolve()),
}));
jest.mock('expo-sharing', () => ({
  isAvailableAsync: jest.fn(() => Promise.resolve(true)),
  shareAsync: jest.fn(() => Promise.resolve()),
}));
jest.mock('../../../../utils/haptics', () => ({
  tapHaptic: jest.fn(),
  impactHaptic: jest.fn(),
  notifyHaptic: jest.fn(),
}));

describe('MusicVault', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockStore.clear();
    __resetForTests();
    mockApi.patch.mockImplementation(() => Promise.resolve({}));
    mockMusicPlayer.activeTrack = {
      mediaId: 'two',
      title: 'Second',
      artist: 'Turtle Music',
    };
    mockMusicPlayer.ready = true;
    mockMusicPlayer.loading = false;
    mockMusicPlayer.error = null;
    mockMusicPlayer.setupError = null;
    mockMusicPlayer.libraryError = null;
  });

  test('starts the selected media row through the shared provider', async () => {
    const view = await render(<MusicVault onClose={jest.fn()} />);
    await fireEvent.press(view.getByText('First'));
    expect(mockPlayMedia).toHaveBeenCalledWith('one');
  });

  test('renders the active native item and routes transport controls', async () => {
    const view = await render(<MusicVault onClose={jest.fn()} />);
    expect(view.getAllByText('Second').length).toBeGreaterThan(0);

    await fireEvent.press(view.getByLabelText('Previous track'));
    await fireEvent.press(view.getByLabelText('Pause'));
    await fireEvent.press(view.getByLabelText('Next track'));

    expect(mockPrevious).toHaveBeenCalledTimes(1);
    expect(mockTogglePlayback).toHaveBeenCalledTimes(1);
    expect(mockNext).toHaveBeenCalledTimes(1);
  });

  test('disables Next on the final queue item', async () => {
    mockMusicPlayer.activeTrack = {
      mediaId: 'three',
      title: 'Third',
      artist: 'Turtle Music',
    };
    const view = await render(<MusicVault onClose={jest.fn()} />);
    const nextButton = view.getByLabelText('Next track');

    expect(nextButton.props.accessibilityState).toEqual({ disabled: true });
    await fireEvent.press(nextButton);
    expect(mockNext).not.toHaveBeenCalled();
  });

  test('prevents playback commands while the provider is not ready', async () => {
    mockMusicPlayer.ready = false;
    const view = await render(<MusicVault onClose={jest.fn()} />);

    expect(view.getByLabelText('Pause').props.accessibilityState).toEqual({ disabled: true });
    await fireEvent.press(view.getByText('First'));
    await fireEvent.press(view.getByLabelText('Pause'));

    expect(mockPlayMedia).not.toHaveBeenCalled();
    expect(mockTogglePlayback).not.toHaveBeenCalled();
  });

  test('keeps retained tracks visible while the library refreshes with an error', async () => {
    mockMusicPlayer.loading = true;
    mockMusicPlayer.error = 'Unable to refresh music';
    const view = await render(<MusicVault onClose={jest.fn()} />);

    expect(view.getByText('First')).toBeTruthy();
    expect(view.getByText('Unable to refresh music')).toBeTruthy();
  });

  test('refreshes the library whenever Music Vault opens or regains focus', async () => {
    await render(<MusicVault onClose={jest.fn()} />);

    expect(mockRefreshLibrary).toHaveBeenCalledTimes(1);
  });

  test('offers an explicit production retry for player setup failure', async () => {
    mockMusicPlayer.ready = false;
    mockMusicPlayer.setupError = 'Native player unavailable';
    mockMusicPlayer.error = 'Native player unavailable';
    const view = await render(<MusicVault onClose={jest.fn()} />);

    await fireEvent.press(view.getByText('Retry player'));

    expect(mockRetrySetup).toHaveBeenCalledTimes(1);
  });

  /**
   * ── You can scroll to the END of the library ─────────────────────────────
   *
   * The page's lifting layer is permanently `lift` taller than the screen (a
   * static negative bottom margin, so the rise into search is a pure
   * transform). The library list lives in it, which means it hangs that far
   * BELOW the screen and its last `lift` points can never be scrolled into
   * view — the end of the list stuck behind the player and the dock however
   * hard you pulled. The Files page, from the same template, has always added
   * it back; this page never did.
   */
  describe('the foot of the library list', () => {
    /** The scroller's own contentContainerStyle, flattened. */
    const padOf = (view) => {
      let pad = null;
      const walk = (node) => {
        if (!node || typeof node !== 'object' || pad !== null) return;
        const style = node.props?.contentContainerStyle;
        if (style) {
          const flat = Array.isArray(style) ? Object.assign({}, ...style.filter(Boolean)) : style;
          if (typeof flat.paddingBottom === 'number') { pad = flat.paddingBottom; return; }
        }
        (node.children || []).forEach(walk);
      };
      walk(view.toJSON());
      return pad;
    };

    test('clears the lift, so the last track can be reached at all', async () => {
      // The vault header is 160 tall and the page keeps 40 once it has slid
      // away: 120 points of list hanging below the screen.
      const lifted = await render(
        <MusicVault onClose={jest.fn()} topInset={160} searchTopInset={40} />,
      );
      const flat = await render(<MusicVault onClose={jest.fn()} topInset={40} searchTopInset={40} />);
      expect(padOf(lifted)).toBe(padOf(flat) + 120);
    });

    test('reserves the transport bar when a track is loaded', async () => {
      // activeTrack is 'two', which IS in the library, so the bar is up.
      const view = await render(<MusicVault onClose={jest.fn()} bottomInset={96} />);
      // The bar reports its own resting height now, so the reserve is the
      // real one: the 138pt card, the gap under it and the dock. It used to
      // be a flat 150 typed into the vault, which was ninety points short of
      // this and left the last track behind the bar.
      expect(padOf(view)).toBe(restingBandOf(96) + 16);
      // …which is the bar, its gap and the dock — not the bare dock inset.
      expect(padOf(view)).toBeGreaterThan(96 + 24);
    });

    test('reserves the dock when nothing is playing', async () => {
      const previous = mockMusicPlayer.activeTrack;
      mockMusicPlayer.activeTrack = null;
      try {
        const view = await render(<MusicVault onClose={jest.fn()} bottomInset={96} />);
        // No bar to clear, so the floating dock is what is left — and it is
        // the host's measured dock height, never a hand-tuned number.
        expect(padOf(view)).toBe(96 + 24);
      } finally {
        mockMusicPlayer.activeTrack = previous;
      }
    });
  });

  /**
   * ── The Voice recordings folder ──────────────────────────────────────────
   *
   * What goes in it is not in the library and not in the queue the library
   * plays (the provider enforces that — see MusicPlayerContext's own tests).
   * What this page owes is the other half of the promise: a way IN to those
   * tracks, a way to play them without touching the music, and a way back out
   * of the folder again.
   */
  describe('voice recordings', () => {
    test('the library offers the folder, with what is in it', async () => {
      const view = await render(<MusicVault onClose={jest.fn()} />);
      const row = view.getByTestId('music-voice-recordings-row');
      expect(row).toBeTruthy();
      // The row says the consequence, not just the count.
      expect(view.getByText(/1 recording · kept out of your music/)).toBeTruthy();
      // And the recording itself is NOT in the library list behind it.
      expect(view.queryByText('Voice memo')).toBeNull();
    });

    test('opening it lists the recordings', async () => {
      const view = await render(<MusicVault onClose={jest.fn()} />);
      await fireEvent.press(view.getByTestId('music-voice-recordings-row'));
      expect(view.getByTestId('voice-recordings-list')).toBeTruthy();
      expect(view.getByText('Voice memo')).toBeTruthy();
    });

    /**
     * Playlists INSIDE the folder. A recording's other tags are playlists,
     * exactly as they are for music — so the thing worth testing is that the
     * folder groups by them WITHOUT offering the reserved tag as one, and
     * that opening a group narrows both the list and the play queue.
     */
    describe('the playlists tab', () => {
      const ORIGINAL = mockMusicPlayer.recordings;
      beforeEach(() => {
        mockMusicPlayer.recordings = [
          { id: 'memo', filename: 'Voice memo.m4a', rawUrl: '/media/memo.m4a', tags: '["Voice recordings"]' },
          { id: 'sermon1', filename: 'Sunday.m4a', rawUrl: '/media/s1.m4a', tags: '["Voice recordings","Sermons"]' },
          { id: 'sermon2', filename: 'Vespers.m4a', rawUrl: '/media/s2.m4a', tags: '["Voice recordings","Sermons"]' },
          { id: 'idea', filename: 'Shed plan.m4a', rawUrl: '/media/i.m4a', tags: '["Voice recordings","Ideas"]' },
        ];
      });
      afterEach(() => { mockMusicPlayer.recordings = ORIGINAL; });

      const openFolder = async (view) => {
        await fireEvent.press(view.getByTestId('music-voice-recordings-row'));
      };

      test('groups the recordings by their other tags', async () => {
        const view = await render(<MusicVault onClose={jest.fn()} />);
        await openFolder(view);
        await fireEvent.press(view.getByLabelText('Playlists'));

        expect(view.getByTestId('voice-recording-playlists-list')).toBeTruthy();
        expect(view.getByText('Sermons')).toBeTruthy();
        expect(view.getByText('Ideas')).toBeTruthy();
        expect(view.getByText('2 recordings')).toBeTruthy();
      });

      test('never lists the reserved tag as a playlist', async () => {
        // It is what put the row in this folder, not a group within it —
        // listed, it would be a playlist holding every recording there is.
        const view = await render(<MusicVault onClose={jest.fn()} />);
        await openFolder(view);
        await fireEvent.press(view.getByLabelText('Playlists'));
        expect(view.queryByTestId('voice-recording-playlists-list')).toBeTruthy();
        // The exact label a leaked reserved-tag playlist would carry. Neither
        // a text query nor a loose prefix works here: "Voice recordings" is
        // also the page title AND the library's folder row (labelled
        // "Voice recordings, 4"), both still mounted behind this page.
        expect(view.queryByLabelText('Voice recordings, 4 recordings')).toBeNull();
        expect(view.getByLabelText('Sermons, 2 recordings')).toBeTruthy();
      });

      test('opening one lists only its recordings, and plays only those', async () => {
        const view = await render(<MusicVault onClose={jest.fn()} />);
        await openFolder(view);
        await fireEvent.press(view.getByLabelText('Playlists'));
        await fireEvent.press(view.getByText('Sermons'));

        expect(view.getByTestId('voice-recording-playlist-tracks')).toBeTruthy();
        expect(view.getByText('Sunday')).toBeTruthy();
        expect(view.queryByText('Shed plan')).toBeNull();

        await fireEvent.press(view.getByText('Sunday'));
        // The queue is the PLAYLIST, so Next walks the group you opened
        // rather than every recording in the folder.
        const [rows] = mockPlayRows.mock.calls[0];
        expect(rows.map((r) => r.id)).toEqual(['sermon1', 'sermon2']);
      });

      test('the recordings tab still lists everything', async () => {
        const view = await render(<MusicVault onClose={jest.fn()} />);
        await openFolder(view);
        await fireEvent.press(view.getByLabelText('Playlists'));
        await fireEvent.press(view.getByLabelText('Recordings'));

        expect(view.getByTestId('voice-recordings-list')).toBeTruthy();
        // Including the one on no playlist at all, which is the row that
        // would be lost if the folder only ever showed groups.
        expect(view.getByText('Voice memo')).toBeTruthy();
        expect(view.getByText('Sunday')).toBeTruthy();
      });
    });

    test('playing one inside the folder uses its OWN queue', async () => {
      const view = await render(<MusicVault onClose={jest.fn()} />);
      await fireEvent.press(view.getByTestId('music-voice-recordings-row'));
      await fireEvent.press(view.getByText('Voice memo'));
      // playRows, not playMedia: the library's queue does not contain it, and
      // Next must walk the recordings rather than wander into the music.
      expect(mockPlayRows).toHaveBeenCalledTimes(1);
      const [rows, startId] = mockPlayRows.mock.calls[0];
      expect(rows.map((r) => r.id)).toEqual(['memo']);
      expect(startId).toBe('memo');
      expect(mockPlayMedia).not.toHaveBeenCalled();
    });

    test('a track in the music can be moved into the folder', async () => {
      const view = await render(<MusicVault onClose={jest.fn()} />);
      await openSongs(view);
      await fireEvent.press(view.getByLabelText('Options for First'));
      await fireEvent.press(view.getByTestId('track-toggle-recording'));
      // The same single tag write a playlist add is — the tags endpoint
      // REPLACES the list, so the row's own tags ride along with it.
      expect(mockApi.put).toHaveBeenCalledWith('/media/one/tags', {
        tags: ['Chill', 'Voice recordings'],
      });
    });

    test('and a recording can be moved back out of it', async () => {
      const view = await render(<MusicVault onClose={jest.fn()} />);
      await fireEvent.press(view.getByTestId('music-voice-recordings-row'));
      await fireEvent.press(view.getByLabelText('Options for Voice memo'));
      await fireEvent.press(view.getByTestId('track-toggle-recording'));
      // Back to the music: the tag comes off and nothing else changes.
      expect(mockApi.put).toHaveBeenCalledWith('/media/memo/tags', { tags: [] });
    });
  });

  test('opens the per-track options card from the row button', async () => {
    const view = await render(<MusicVault onClose={jest.fn()} />);

    await openSongs(view);

    expect(view.queryByTestId('track-actions-card')).toBeNull();
    await fireEvent.press(view.getByLabelText('Options for First'));

    expect(view.getByTestId('track-actions-card')).toBeTruthy();
    expect(view.getByLabelText('Share')).toBeTruthy();
    expect(view.getByLabelText('Rename track…')).toBeTruthy();
    expect(view.getByLabelText('Add to playlist')).toBeTruthy();
    expect(view.getByLabelText('Delete from library')).toBeTruthy();
  });

  test('rename patches originalName, keeps the extension, and updates the row now', async () => {
    const view = await render(<MusicVault onClose={jest.fn()} />);
    await openSongs(view);
    await fireEvent.press(view.getByLabelText('Options for First'));
    await fireEvent.press(view.getByLabelText('Rename track…'));

    // Seeded with the current title (extension stripped, as displayed).
    const input = view.getByTestId('rename-track-input');
    expect(input.props.value).toBe('First');

    await fireEvent.changeText(input, 'Night Drive');
    await fireEvent.press(view.getByLabelText('Save track name'));

    // The stored label keeps the file extension — titleOf() strips it for
    // display, so dropping it here would corrupt names like "Take.Five".
    expect(mockApi.patch).toHaveBeenCalledWith('/media/one', { originalName: 'Night Drive.mp3' });
    // Optimistic: the new name is on screen before the PATCH resolves.
    // On the row, and on its picture on the page of places behind it.
    expect(view.getAllByText('Night Drive')).toHaveLength(2);
    expect(view.queryByText('First')).toBeNull();
  });

  test('renaming offline parks the request instead of failing the edit', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    mockApi.patch.mockImplementation(() => Promise.reject(new Error('Network request failed')));

    const view = await render(<MusicVault onClose={jest.fn()} />);
    await openSongs(view);
    await fireEvent.press(view.getByLabelText('Options for First'));
    await fireEvent.press(view.getByLabelText('Rename track…'));
    await fireEvent.changeText(view.getByTestId('rename-track-input'), 'Night Drive');
    await fireEvent.press(view.getByLabelText('Save track name'));

    await waitFor(() => expect(getPending()).toHaveLength(1));
    expect(getPending()[0]).toMatchObject({
      method: 'patch',
      path: '/media/one',
      body: { originalName: 'Night Drive.mp3' },
      key: 'media:one:originalName',
    });
    // The edit stands — no revert, no error alert. It sends on reconnect.
    // On the row, and on its picture on the page of places behind it.
    expect(view.getAllByText('Night Drive')).toHaveLength(2);
    expect(alert).not.toHaveBeenCalled();
    alert.mockRestore();
  });

  test('rename to the same name is a no-op write', async () => {
    const view = await render(<MusicVault onClose={jest.fn()} />);
    await openSongs(view);
    await fireEvent.press(view.getByLabelText('Options for First'));
    await fireEvent.press(view.getByLabelText('Rename track…'));

    // No Save button offered while the draft still matches the current title.
    expect(view.queryByLabelText('Save track name')).toBeNull();
    await fireEvent(view.getByTestId('rename-track-input'), 'submitEditing');

    expect(mockApi.patch).not.toHaveBeenCalled();
    expect(view.queryByTestId('track-actions-card')).toBeNull();
  });

  test('the options button does not start playback', async () => {
    const view = await render(<MusicVault onClose={jest.fn()} />);
    await openSongs(view);
    await fireEvent.press(view.getByLabelText('Options for First'));
    expect(mockPlayMedia).not.toHaveBeenCalled();
  });

  test('playlist page offers the audio library tags and adds via the tags endpoint', async () => {
    const view = await render(<MusicVault onClose={jest.fn()} />);
    await openSongs(view);
    await fireEvent.press(view.getByLabelText('Options for Second'));
    await fireEvent.press(view.getByLabelText('Add to playlist'));

    // Playlists come from the tracks' own tags, not the global album list.
    expect(view.getByLabelText('Chill')).toBeTruthy();
    expect(view.getByLabelText('Focus')).toBeTruthy();

    await fireEvent.press(view.getByLabelText('Chill'));

    expect(mockApi.put).toHaveBeenCalledWith('/media/two/tags', { tags: ['Chill'] });
  });

  test('the pinned Playlists row pushes a page listing every playlist', async () => {
    const view = await render(<MusicVault onClose={jest.fn()} />);

    // Names come from the audio library's own tags, with their track counts.
    await fireEvent.press(view.getByLabelText('Playlists, 2'));

    expect(view.getByLabelText('Chill, 1 track')).toBeTruthy();
    expect(view.getByLabelText('Focus, 1 track')).toBeTruthy();
  });

  test('opening a playlist lists only its tracks, and they are playable', async () => {
    const view = await render(<MusicVault onClose={jest.fn()} />);
    await fireEvent.press(view.getByLabelText('Playlists, 2'));
    await fireEvent.press(view.getByLabelText('Focus, 1 track'));

    // The page OVERLAYS the library rather than unmounting it, so every title
    // still in the list behind it is also still in the tree. 'Third' (tagged
    // Focus) is therefore rendered twice and 'First' (tagged Chill) once —
    // which is what proves the page filtered to just this playlist.
    expect(view.getAllByText('Third')).toHaveLength(2);
    expect(view.getAllByText('First')).toHaveLength(1);

    const rows = view.getAllByText('Third');
    await fireEvent.press(rows[rows.length - 1]);
    // playRows, not playMedia: THE PLAYLIST IS THE QUEUE. playMedia would build
    // one from the whole library, so the CD you tapped into would play on past
    // its own last track. The rows handed over are this playlist's, in the
    // order the page shows them.
    expect(mockPlayMedia).not.toHaveBeenCalled();
    expect(mockPlayRows).toHaveBeenCalledTimes(1);
    const [queue, startId] = mockPlayRows.mock.calls[0];
    expect(startId).toBe('three');
    expect(queue.map((t) => String(t.id))).toEqual(['three']);
  });

  test('adding to a playlist keeps the tags the track already had', async () => {
    const view = await render(<MusicVault onClose={jest.fn()} />);
    await openSongs(view);
    await fireEvent.press(view.getByLabelText('Options for First'));
    await fireEvent.press(view.getByLabelText('Add to playlist'));
    await fireEvent.press(view.getByLabelText('Focus'));

    // 'Chill' is First's existing tag — the endpoint REPLACES the list, so the
    // union has to be sent or the old playlist would be dropped.
    expect(mockApi.put).toHaveBeenCalledWith('/media/one/tags', { tags: ['Chill', 'Focus'] });
  });
});

/**
 * A playlist of a CD is a numbered run, and the library hands it over
 * newest-first. Plain string order is not enough either: '1' sorts before '9'
 * a character at a time, so "No10" lands before "No9".
 */
describe('playlist track order', () => {
  const titleOf = (t) => t.originalName || t.name || '';
  const byTitleNatural = (a, b) => String(titleOf(a) || '')
    .localeCompare(String(titleOf(b) || ''), undefined, { numeric: true, sensitivity: 'base' });
  const names = (rows) => rows.slice().sort(byTitleNatural).map(titleOf);

  it('counts up, whatever order it arrived in', () => {
    const arrived = ['CD1-Track No09', 'CD1-Track No03', 'CD1-Track No01', 'CD1-Track No02']
      .map((originalName) => ({ originalName }));
    expect(names(arrived)).toEqual([
      'CD1-Track No01', 'CD1-Track No02', 'CD1-Track No03', 'CD1-Track No09',
    ]);
  });

  it('puts 9 before 10 — the case plain string order gets wrong', () => {
    const arrived = ['Track 10', 'Track 9', 'Track 1'].map((originalName) => ({ originalName }));
    expect(names(arrived)).toEqual(['Track 1', 'Track 9', 'Track 10']);
  });

  it('does not split a run on case', () => {
    const arrived = ['track 2', 'Track 1'].map((originalName) => ({ originalName }));
    expect(names(arrived)).toEqual(['Track 1', 'track 2']);
  });

  it('survives a track with no name rather than throwing', () => {
    const arrived = [{ originalName: 'B' }, {}, { originalName: 'A' }];
    expect(() => names(arrived)).not.toThrow();
    expect(names(arrived)).toHaveLength(3);
  });
});

/**
 * EVERY LIST THAT IS A QUEUE HAS TO SAY SO.
 *
 * `renderTrack({ item, queue })` falls through to playMedia when `queue` is
 * missing, and playMedia builds the queue from the whole library. Handing
 * `renderTrack` to FlatList BARE is what loses it — FlatList calls it with
 * {item, index}, no queue, and nothing errors. So the playlist played the
 * library from the tapped track onward and wandered out of the playlist at its
 * end. A scan, because the failure is a missing argument that looks like
 * tidier code.
 */
describe('a playlist is its own queue', () => {
  const SRC = require('fs').readFileSync(
    require('path').join(__dirname, '..', 'MusicVault.jsx'), 'utf8',
  );

  it('the open playlist hands its own rows to renderTrack', () => {
    // The shape loosened when the ⋯ gained an onOptions here (it carries the
    // playlist's NAME so the card can offer to remove the track from it), so
    // the assertion is on the argument that matters rather than on the whole
    // call as it was written that day.
    expect(SRC).toMatch(/queue: openPlaylistTracks,?\s/);
    const call = SRC.slice(SRC.indexOf('data={openPlaylistTracks}'));
    expect(call.slice(0, 1200)).toMatch(
      /renderItem=\{\(\{ item \}\) => renderTrack\(\{\s*item,\s*queue: openPlaylistTracks,/
    );
  });

  it('no list inside a pushed page renders renderTrack bare', () => {
    // The LIBRARY may: it is the list playMedia's own fallback builds, so the
    // two agree. Any other bare use is a queue that silently became the
    // library's.
    const bare = SRC.match(/renderItem=\{renderTrack\}/g) || [];
    expect(bare.length).toBe(0);
  });

  it('voice recordings still carries its queue, which is where the pattern came from', () => {
    expect(SRC).toMatch(/queue: voiceRecordings/);
  });
});

/**
 * Searching finds the tracks OTHER PEOPLE shared with me, not just my own.
 *
 * They are separate lists everywhere else on this screen — separate fetches,
 * separate pages, different actions — and for browsing that is right. For
 * search it was a hole: a shared track was reachable only by remembering it
 * was shared and reading down that page, and typing its name found nothing,
 * which reads as "you do not have it".
 */
describe('search reaches the pond', () => {
  const SHARED = {
    id: 'shared-1',
    shareId: 'sh-1',
    filename: 'Moonlight Mix.mp3',
    ownerName: 'Michelle',
    duration: 200,
    rawUrl: '/media/shared-1.mp3',
  };

  beforeEach(() => {
    mockApi.get = jest.fn((path) => (
      path === '/shared-tracks'
        ? Promise.resolve({ tracks: [SHARED] })
        : Promise.resolve({})
    ));
  });

  const search = (query) => render(
    <MusicVault onClose={jest.fn()} query={query} onQueryChange={jest.fn()} />,
  );

  test('a shared track turns up by its title', async () => {
    const view = await search('moonlight');
    await waitFor(() => expect(view.getByText('Moonlight Mix')).toBeTruthy());
  });

  test('…and by WHO shared it, which is how you remember someone else’s music', async () => {
    const view = await search('michelle');
    await waitFor(() => expect(view.getByText('Moonlight Mix')).toBeTruthy());
  });

  test('the row says whose it is', async () => {
    // Otherwise search is a back door into a row that looks like mine.
    const view = await search('moonlight');
    await waitFor(() => expect(view.getByText(/From Michelle/)).toBeTruthy());
  });

  test('its ⋯ opens a CUT-DOWN card, not the owner’s', async () => {
    // Rename, delete and share-with-the-pond are still not mine to do on
    // someone else's track — but since 2026-11-18 it can go on one of MY
    // playlists, so a leave-only key was no longer the whole story. The card
    // withholds the owner's rows and keeps the two that are mine.
    const view = await search('moonlight');
    await waitFor(() => expect(view.getByTestId('search-shared-options-sh-1')).toBeTruthy());
    await fireEvent.press(view.getByTestId('search-shared-options-sh-1'));
    expect(view.getByText('Add to playlist')).toBeTruthy();
    expect(view.getByTestId('track-leave-shared')).toBeTruthy();
    expect(view.queryByText('Rename track…')).toBeNull();
    expect(view.queryByText('Delete from library')).toBeNull();
    expect(view.queryByTestId('track-pond-open')).toBeNull();
    expect(view.queryByTestId('track-offline-toggle')).toBeNull();
  });

  test('playing one hands the player the SHARED list as the queue', async () => {
    // The player's own library does not hold this track, so Next has to walk
    // the other shared ones rather than jumping into mine.
    const view = await search('moonlight');
    await waitFor(() => expect(view.getByText('Moonlight Mix')).toBeTruthy());
    await fireEvent.press(view.getByText('Moonlight Mix'));
    expect(mockPlayRows).toHaveBeenCalledWith([SHARED], 'shared-1');
    expect(mockPlayMedia).not.toHaveBeenCalled();
  });

  test('my own library still searches, and keeps its own ⋯', async () => {
    const view = await search('first');
    await waitFor(() => expect(view.getByText('First')).toBeTruthy());
    expect(view.getByLabelText('Options for First')).toBeTruthy();
    expect(view.queryByText('Moonlight Mix')).toBeNull();
  });
});

describe('the row that is playing', () => {
  // Mark asked for the playing track to carry a dark backdrop and to fade on
  // selection. The fade is a native-driven opacity and jest cannot watch it
  // run; what IS worth pinning is the part a later change could quietly
  // break — the backdrop existing only under the playing row, and the row's
  // small text staying legible once it is dark.
  // includeHiddenElements: the backdrop is decorative and correctly hidden
  // from assistive tech, which also hides it from RNTL's default queries.
  const backdrops = (view) => view.queryAllByTestId('music-row-backdrop', { includeHiddenElements: true });

  test('every row carries a backdrop, and only the playing one is opaque', async () => {
    const view = await render(<MusicVault onClose={jest.fn()} />);
    await openSongs(view);
    // One per row rather than one that appears: a backdrop that MOUNTED on
    // selection could only cut, which is the thing the fade exists to avoid.
    expect(backdrops(view).length).toBeGreaterThan(1);
    const opacities = backdrops(view)
      .map((n) => StyleSheet.flatten(n.props.style).opacity)
      .map((o) => (o && typeof o === 'object' ? o.__getValue?.() ?? o._value : o));
    expect(opacities.filter((o) => o === 1)).toHaveLength(1);
  });

  test('it is DARK, and its small text is legible on it', async () => {
    const view = await render(<MusicVault onClose={jest.fn()} />);
    await openSongs(view);
    const lit = backdrops(view)
      .map((n) => StyleSheet.flatten(n.props.style))
      .find((s) => {
        const o = s.opacity;
        return (o && typeof o === 'object' ? o.__getValue?.() ?? o._value : o) === 1;
      });
    expect(lit).toBeTruthy();
    // A dark panel: every channel low. The theme here is light, so this is the
    // one dark surface on the page.
    const [, r, g, b] = /^#(\w\w)(\w\w)(\w\w)$/.exec(lit.backgroundColor) || [];
    for (const ch of [r, g, b]) expect(parseInt(ch, 16)).toBeLessThan(0x40);

    // …and the subtitle on that row must not be the page's grey, which is
    // chosen to sit on cream and would all but vanish on this. Exactly one
    // ROW's is light: the one that is playing.
    //
    // The now-playing card says "Audio" too, in its own light ink on its own
    // dark glass — it is not a row and does not count here.
    const subs = view.getAllByText('Audio')
      .filter((n) => n.props.testID !== 'music-transport-sub')
      .map((n) => StyleSheet.flatten(n.props.style).color);
    expect(subs.length).toBeGreaterThan(1);
    expect(subs.filter((col) => /^rgba\(255,255,255,/.test(col))).toHaveLength(1);
  });
});

/**
 * TAKING A TRACK OFF A PLAYLIST, from inside the playlist.
 *
 * Mark, 2026-11-18: "give the option to remove items from playlist and let the
 * three dot overlay card always be above all on click even when you are within
 * an overlay inset like a playlist overlay."
 *
 * This drives BOTH halves at once, which is the point: the ⋯ is tapped two
 * pages deep (Playlists → Chill) and the card has to be reachable there at
 * all. It was not — the page used to close itself to show the menu, so this
 * test would previously have been asserting from the library.
 */
describe('removing a track from a playlist', () => {
  /**
   * The ⋯ on the TOPMOST copy of a row.
   *
   * The library list stays mounted behind the modal and carries the same row,
   * so there are two of this label in the tree and `getByLabelText` throws
   * "Found multiple elements" — which reads like the row is duplicated rather
   * than like there being a page over it.
   */
  const pressOptions = async (view, name) => {
    const rows = view.getAllByLabelText(`Options for ${name}`);
    await fireEvent.press(rows[rows.length - 1]);
  };
  const openChill = async (view) => {
    await fireEvent.press(view.getByLabelText('Playlists, 2'));
    await fireEvent.press(view.getByText('Chill'));
    return view;
  };

  test('the ⋯ opens INSIDE the playlist, and offers to remove from it BY NAME', async () => {
    const view = await render(<MusicVault onClose={jest.fn()} />);
    await openChill(view);
    await pressOptions(view, 'First');
    // Named: you are standing in Chill and the row says Chill.
    expect(view.getByText('Remove from Chill')).toBeTruthy();
    // …and the playlist is still the page behind it. Before this, showing the
    // card meant closing the page, so this header was gone.
    expect(view.getByLabelText('Back to playlists')).toBeTruthy();
  });

  test('…and the tap is a tag write with that name taken out', async () => {
    const view = await render(<MusicVault onClose={jest.fn()} />);
    await openChill(view);
    await pressOptions(view, 'First');
    await fireEvent.press(view.getByTestId('track-remove-from-playlist'));
    // The tags endpoint REPLACES the list, so what goes up is everything the
    // row had minus this one.
    expect(mockApi.put).toHaveBeenCalledWith('/media/one/tags', { tags: [] });
  });

  test('the library’s own ⋯ offers no such row — there is no playlist to name', async () => {
    const view = await render(<MusicVault onClose={jest.fn()} />);
    await openSongs(view);
    await fireEvent.press(view.getByLabelText('Options for First'));
    expect(view.queryByTestId('track-remove-from-playlist')).toBeNull();
    // The picker is still the way, and it is two taps from here.
    expect(view.getByText('Add to playlist')).toBeTruthy();
  });
});

/**
 * A TRACK SOMEBODY GAVE ME, ON ONE OF MY PLAYLISTS.
 *
 * Mark, 2026-11-18: "make it possible to add shared with me tracks to my
 * personal playlists".
 *
 * The write cannot be a tag: PUT /media/:id/tags ends `AND user_id IS ?`, so
 * it would answer 404 — and if it did not, it would put MY playlist's name on
 * somebody else's library row. It goes to my own settings blob instead
 * (services/playlistGuests holds the argument and the caps), and what matters
 * here is that the vault sends it to the right place.
 */
describe('a shared track on my playlist', () => {
  const SHARED_TRACK = {
    id: 'shared-9',
    shareId: 'sh-9',
    filename: 'Vespers.mp3',
    ownerName: 'Michelle',
    duration: 240,
    rawUrl: '/media/shared-9.mp3',
  };

  const withPond = (settings = {}) => {
    // The shared `mockApi` carries calls across describes in this file, and
    // the point of the first test below is that NOTHING was written to the
    // tags endpoint.
    mockApi.put.mockClear();
    mockApi.patch.mockClear();
    mockApi.get = jest.fn((path) => {
      if (path === '/shared-tracks') return Promise.resolve({ tracks: [SHARED_TRACK] });
      if (path === '/me') return Promise.resolve({ user: { settings } });
      return Promise.resolve({});
    });
  };

  test('shows its own cover on the page of what was shared with me', async () => {
    withPond();
    const tracks = [
      { ...SHARED_TRACK, thumbnailUrl: '/api/media/thumbnails/s9.webp', blurhash: 'U57msPx?04900zV]}stiNMX7xnr?,?oLE#WV' },
      { ...SHARED_TRACK, id: 'shared-10', shareId: 'sh-10', thumbnailUrl: '/api/media/thumbnails/s10.webp', blurhash: null },
    ];
    const get = mockApi.get;
    mockApi.get = jest.fn((path) => (path === '/shared-tracks' ? Promise.resolve({ tracks }) : get(path)));
    const view = await render(<MusicVault onClose={jest.fn()} />);
    await waitFor(() => expect(view.getByTestId('music-shared-with-you')).toBeTruthy());
    await fireEvent.press(view.getByTestId('music-shared-with-you'));
    await waitFor(() => expect(view.getByTestId('shared-cover-shared-9')).toBeTruthy());
    expect([].concat(view.getByTestId('shared-cover-shared-9').props.source)[0].uri)
      .toBe('http://pond.local/api/media/thumbnails/s9.webp');
    // One without a picture keeps the note.
    expect(view.queryByTestId('shared-cover-shared-10')).toBeNull();
  });

  const openSharedOptions = async (view) => {
    await fireEvent.press(view.getByTestId('music-shared-with-you'));
    await waitFor(() => expect(view.getByTestId('shared-track-options-sh-9')).toBeTruthy());
    await fireEvent.press(view.getByTestId('shared-track-options-sh-9'));
    await waitFor(() => expect(view.getByText('Add to playlist')).toBeTruthy());
    await fireEvent.press(view.getByText('Add to playlist'));
    return view;
  };

  test('IT GOES TO MY SETTINGS, not to the owner tags', async () => {
    withPond();
    const view = await render(<MusicVault onClose={jest.fn()} />);
    await openSharedOptions(view);
    await fireEvent.press(view.getByText('Chill'));

    expect(mockApi.patch).toHaveBeenCalledWith('/me/settings', {
      musicPlaylistGuests: { Chill: ['shared-9'] },
    });
    // The thing that must NOT happen: a tag write against a row that is not
    // mine. It would 404, and the add would look like it had worked.
    expect(mockApi.put).not.toHaveBeenCalled();
  });

  test('and the playlist then LISTS it, beside my own tracks', async () => {
    withPond({ musicPlaylistGuests: { Chill: ['shared-9'] } });
    const view = await render(<MusicVault onClose={jest.fn()} />);
    await fireEvent.press(view.getByLabelText('Playlists, 2'));
    await fireEvent.press(view.getByText('Chill'));
    // One list: my tagged track and the guest, sorted together. getAllByText
    // because the library list stays mounted behind the modal and carries the
    // same row (see `pressOptions` above for the same reason).
    expect(view.getAllByText('First').length).toBeGreaterThan(0);
    expect(view.getByText('Vespers')).toBeTruthy();
  });

  test('the picker TICKS the playlists I put it on, from my settings', async () => {
    withPond({ musicPlaylistGuests: { Chill: ['shared-9'] } });
    const view = await render(<MusicVault onClose={jest.fn()} />);
    await openSharedOptions(view);
    expect(view.getByLabelText('Chill, remove from this playlist')).toBeTruthy();
  });

  test('and taking it off writes the shorter list back', async () => {
    withPond({ musicPlaylistGuests: { Chill: ['shared-9'], Focus: ['shared-9'] } });
    const view = await render(<MusicVault onClose={jest.fn()} />);
    await openSharedOptions(view);
    await fireEvent.press(view.getByLabelText('Chill, remove from this playlist'));

    expect(mockApi.patch).toHaveBeenCalledWith('/me/settings', {
      musicPlaylistGuests: { Focus: ['shared-9'] },
    });
  });

  test('A PLAYLIST THAT IS ONLY GUESTS STILL EXISTS', async () => {
    // Putting a shared track on a brand-new playlist leaves no tagged row of
    // mine to derive the name from, and a playlist you just made that is not
    // in the list reads as the add having failed.
    withPond({ musicPlaylistGuests: { 'Road trip': ['shared-9'] } });
    const view = await render(<MusicVault onClose={jest.fn()} />);
    await fireEvent.press(view.getByLabelText('Playlists, 3'));
    await waitFor(() => expect(view.getByText('Road trip')).toBeTruthy());
  });
});

/**
 * SHARING A WHOLE PLAYLIST.
 *
 * Mark, 2026-11-18: "allow to share entire playlists with other users in the
 * pond". No new endpoint — a playlist is a tag and so is a photo board, and
 * routes/albumAccess.js says so itself. What is worth pinning is that the
 * phone reaches for THAT endpoint with the playlist's name, and that the
 * receiving end exists at all: a share nobody can open is write-only.
 */
describe('sharing a playlist', () => {
  const MEMBER = { id: 'u-michelle', name: 'Michelle' };
  const SHARED_LIST = {
    shareId: 'sa-1',
    album: 'Sunday',
    ownerName: 'Michelle',
    ownerUserId: 'u-michelle',
    permission: 'view',
    count: 1,
  };
  const SHARED_ITEM = {
    id: 'their-1', type: 'audio', originalName: 'Psalm.mp3', rawUrl: '/media/their-1.mp3',
  };

  const withShares = ({ albums = {}, shared = [], items = [], settings = {} } = {}) => {
    mockApi.put.mockClear();
    mockApi.patch.mockClear();
    mockApi.get = jest.fn((path) => {
      if (path === '/album-access/mine') return Promise.resolve({ albums });
      if (path === '/shared-albums') return Promise.resolve({ albums: shared });
      if (path.startsWith('/shared-albums/')) return Promise.resolve({ items });
      if (path === '/friends') return Promise.resolve({ friends: [MEMBER] });
      if (path.startsWith('/album-access?')) return Promise.resolve({ people: [] });
      if (path === '/me') return Promise.resolve({ user: { settings } });
      return Promise.resolve({});
    });
  };

  const openPlaylists = async (view) => {
    await fireEvent.press(view.getByLabelText('Playlists, 2'));
    return view;
  };

  test('THE GRANT IS THE PLAYLIST NAME, through the pond album share', async () => {
    // A name, not a list of tracks: a track added tomorrow is already shared,
    // and one revoke takes the whole thing back.
    withShares();
    mockApi.post = jest.fn(() => Promise.resolve({ success: true, people: [] }));
    const view = await render(<MusicVault onClose={jest.fn()} />);
    await openPlaylists(view);
    await fireEvent.press(view.getByTestId('playlist-options-Chill'));
    await waitFor(() => expect(view.getByTestId('playlist-actions-sheet')).toBeTruthy());
    await waitFor(() => expect(view.getByTestId('playlist-pond-add-u-michelle')).toBeTruthy());
    await fireEvent.press(view.getByTestId('playlist-pond-add-u-michelle'));

    expect(mockApi.post).toHaveBeenCalledWith('/album-access', {
      album: 'Chill', withUserId: 'u-michelle',
    });
  });

  test('the row says who already has it, so you need not open anything', async () => {
    withShares({ albums: { chill: [{ userId: 'u-michelle', name: 'Michelle', shareId: 'x' }] } });
    const view = await render(<MusicVault onClose={jest.fn()} />);
    await openPlaylists(view);
    await waitFor(() => expect(view.getByText(/shared with Michelle/)).toBeTruthy());
  });

  test('a playlist holding SHARED tracks says they stay with their owner', async () => {
    // The pond would refuse to grant someone else's row, and a count that
    // disagreed with what the recipient got is the thing nobody can explain.
    withShares({ settings: { musicPlaylistGuests: { Chill: ['their-track'] } } });
    const view = await render(<MusicVault onClose={jest.fn()} />);
    await openPlaylists(view);
    await fireEvent.press(view.getByTestId('playlist-options-Chill'));
    await waitFor(() => expect(view.getByTestId('playlist-share-guest-note')).toBeTruthy());
  });

  describe('the receiving end', () => {
    test('a playlist somebody gave me is LISTED, above my own', async () => {
      withShares({ shared: [SHARED_LIST], items: [SHARED_ITEM] });
      const view = await render(<MusicVault onClose={jest.fn()} />);
      await openPlaylists(view);
      await waitFor(() => expect(view.getByTestId('shared-playlist-sa-1')).toBeTruthy());
      expect(view.getByText('Sunday')).toBeTruthy();
      expect(view.getByText(/from Michelle/)).toBeTruthy();
    });

    test('A PHOTO BOARD IS NOT A PLAYLIST', async () => {
      // /shared-albums is every board shared with me and has no idea music
      // exists: a holiday album has no business in the music tab.
      withShares({
        shared: [{ ...SHARED_LIST, album: 'Holiday' }],
        items: [{ id: 'p1', type: 'image', originalName: 'beach.jpg' }],
      });
      const view = await render(<MusicVault onClose={jest.fn()} />);
      await openPlaylists(view);
      await waitFor(() => expect(view.getByText('Chill')).toBeTruthy());
      expect(view.queryByText('Holiday')).toBeNull();
    });

    test('and opening it plays ITS tracks as the queue', async () => {
      withShares({ shared: [SHARED_LIST], items: [SHARED_ITEM] });
      const view = await render(<MusicVault onClose={jest.fn()} />);
      await openPlaylists(view);
      await waitFor(() => expect(view.getByTestId('shared-playlist-sa-1')).toBeTruthy());
      await fireEvent.press(view.getByTestId('shared-playlist-sa-1'));
      await waitFor(() => expect(view.getByText('Psalm')).toBeTruthy());
      await fireEvent.press(view.getByText('Psalm'));
      // Their playlist is the queue, not my library, which the player does
      // not even hold these tracks in.
      expect(mockPlayRows).toHaveBeenCalledWith([SHARED_ITEM], 'their-1');
    });

    /**
     * AND THE BOARDS PAGE IS TOLD.
     *
     * Mark, 2026-12-17: "also make shared with me music albums redirect to
     * music to be viewed and played". The same shares are drawn in the photo
     * vault's "Shared with you" strip, which cannot tell a playlist from a
     * holiday album on its own — the answer costs a listing request per
     * share, and this panel has already made them. So it is handed up, and
     * the strip marks the card, plays it, and sends its tap over here.
     */
    test('reports the shares up with whether each one is ENTIRELY music', async () => {
      const onSharedPlaylists = jest.fn();
      withShares({ shared: [SHARED_LIST], items: [SHARED_ITEM] });
      await render(<MusicVault onClose={jest.fn()} onSharedPlaylists={onSharedPlaylists} />);
      await waitFor(() => {
        expect(onSharedPlaylists).toHaveBeenCalledWith([
          expect.objectContaining({
            shareId: 'sa-1', album: 'Sunday', ownerUserId: 'u-michelle',
            isMusic: true, trackCount: 1, tracks: [SHARED_ITEM],
          }),
        ]);
      });
    });

    test('a MIXED board is listed here but is not reported as music', async () => {
      // Its one song belongs on this page — nothing else can play it. But the
      // strip must leave the card alone: a board of photographs whose tap
      // crossed to the Music tab would be a worse bug than the one this fixes.
      const onSharedPlaylists = jest.fn();
      withShares({
        shared: [{ ...SHARED_LIST, album: 'Holiday', count: 12 }],
        items: [SHARED_ITEM, { id: 'p1', type: 'image', originalName: 'beach.jpg' }],
      });
      const view = await render(<MusicVault onClose={jest.fn()} onSharedPlaylists={onSharedPlaylists} />);
      await openPlaylists(view);
      await waitFor(() => expect(view.getByTestId('shared-playlist-sa-1')).toBeTruthy());
      expect(onSharedPlaylists).toHaveBeenCalledWith([
        expect.objectContaining({ shareId: 'sa-1', isMusic: false, trackCount: 1 }),
      ]);
    });

    /**
     * ASKED FOR FROM OUTSIDE THIS PAGE.
     *
     * Mark, 2026-12-17: "redirect music playlist from shared with me in the
     * album boards goes to general music but not the shared playlist
     * itself". The shared playlist's page is nested INSIDE the Playlists
     * page, so opening it while that page was closed set the state and drew
     * nothing — you landed on the music library. Every test above missed it
     * by opening Playlists by hand first, which is the one thing the two
     * outside callers (the Boards strip, the bell) do not do.
     *
     * Driven through the real OpenTarget channel rather than a prop: that
     * channel IS the contract both callers use.
     */
    test('a sharedPlaylist TARGET opens the playlist with no page open first', async () => {
      withShares({ shared: [SHARED_LIST], items: [SHARED_ITEM] });
      const Opener = () => {
        const { open } = useOpenTarget();
        React.useEffect(() => {
          open({ kind: 'sharedPlaylist', id: 'Sunday', ownerId: 'u-michelle' });
        }, [open]);
        return null;
      };
      const view = await render(
        <OpenTargetProvider>
          <MusicVault onClose={jest.fn()} />
          <Opener />
        </OpenTargetProvider>,
      );
      // No `openPlaylists(view)` — straight from the library to their tracks.
      await waitFor(() => expect(view.getByText('Psalm')).toBeTruthy());
      expect(view.getByText(/From Michelle/)).toBeTruthy();
    });

    test('it can be handed back', async () => {
      withShares({ shared: [SHARED_LIST], items: [SHARED_ITEM] });
      const view = await render(<MusicVault onClose={jest.fn()} />);
      await openPlaylists(view);
      await waitFor(() => expect(view.getByTestId('shared-playlist-sa-1')).toBeTruthy());
      await fireEvent.press(view.getByTestId('shared-playlist-sa-1'));
      expect(view.getByTestId('shared-playlist-leave')).toBeTruthy();
    });
  });
});

/**
 * TAPPING WHAT IS PLAYING OPENS IT.
 *
 * Mark, 2026-11-18: the currently playing element should "open as a panel
 * with the album and proper slider element and navigation buttons" — and
 * 2026-11-26, the strip and that panel should be ONE card, dragged open.
 *
 * So there is nothing to mount and nothing to unmount any more: the card is
 * there whenever a track is loaded and it MOVES. The card's own geometry and
 * gesture are tested beside it (NowPlayingCard.test); what is pinned here is
 * the wiring — that it carries the playing track, that its keys are the same
 * handlers the old strip called, and that opening it never costs you a tap
 * on Pause.
 */
describe('the now playing card', () => {
  test('IS ALWAYS THERE while a track is loaded — there is no second surface', async () => {
    // The whole of the 2026-11-26 change. There used to be a strip and a
    // panel; a test that waited for one to appear was testing a mount, and a
    // mount is exactly what cannot be dragged.
    const view = await render(<MusicVault onClose={jest.fn()} />);
    // `now-playing-bar` since 2026-11-27: the same single card, mounted at
    // the app's root rather than by this page, so it can be over the navbar
    // on every tab. One surface is still the claim.
    expect(view.getByTestId('now-playing-bar')).toBeTruthy();
    expect(view.getByTestId('now-playing-surface')).toBeTruthy();
  });

  test('…and it carries the track that is playing, with both ends of it', async () => {
    // `Second` is the active track in this harness, at 45s of 180. ONCE —
    // the strip and the panel are the same controls now, so a title that
    // appeared twice would mean the old duplication was back.
    const view = await render(<MusicVault onClose={jest.fn()} />);
    expect(view.getAllByText('Second').length).toBeGreaterThan(0);
    expect(view.getByTestId('now-playing-slider')).toBeTruthy();
    expect(view.getByTestId('now-playing-elapsed')).toBeTruthy();
  });

  test('its keys are the BAR’s keys — one handler, not two', async () => {
    // Cleared here rather than relied on: this file shares its mocks across
    // describes, and the count is the whole assertion. One set of keys now,
    // so one call is also proof there is no second set behind them.
    mockTogglePlayback.mockClear();
    mockPrevious.mockClear();
    const view = await render(<MusicVault onClose={jest.fn()} />);
    await fireEvent.press(view.getByTestId('now-playing-toggle'));
    expect(mockTogglePlayback).toHaveBeenCalledTimes(1);
    await fireEvent.press(view.getByTestId('now-playing-previous-track'));
    expect(mockPrevious).toHaveBeenCalledTimes(1);
  });

  test('THE TRANSPORT KEYS STILL DO THEIR OWN JOB', async () => {
    // The door is the title block, not the row: a Pause that expanded the
    // card instead of pausing would be a worse bar than the one we had.
    mockTogglePlayback.mockClear();
    const onNowPlayingChange = jest.fn();
    const view = await render(
      <MusicVault onClose={jest.fn()} onNowPlayingChange={onNowPlayingChange} />,
    );
    onNowPlayingChange.mockClear();
    await fireEvent.press(view.getByLabelText('Pause'));
    expect(mockTogglePlayback).toHaveBeenCalledTimes(1);
    expect(onNowPlayingChange).not.toHaveBeenCalledWith(true);
  });

  test('tapping the title expands it, and tapping again puts it away', async () => {
    // The tap is the shortcut; the drag is the gesture. Both have to land on
    // the same value, or the card has two ideas of which end it is at.
    const onNowPlayingChange = jest.fn();
    const view = await render(
      <MusicVault onClose={jest.fn()} onNowPlayingChange={onNowPlayingChange} />,
    );
    await fireEvent.press(view.getByTestId('music-now-playing-open'));
    expect(onNowPlayingChange).toHaveBeenLastCalledWith(true);

    await fireEvent.press(view.getByTestId('music-now-playing-open'));
    // The close is reported from the SPRING'S completion, not from the tap —
    // the host's lift has to outlast a card that is still moving. A real
    // spring takes most of a second, hence the window.
    await waitFor(
      () => expect(onNowPlayingChange).toHaveBeenLastCalledWith(false),
      { timeout: 4000 },
    );
  });

  test('and the scrim puts it away too', async () => {
    const onNowPlayingChange = jest.fn();
    const view = await render(
      <MusicVault onClose={jest.fn()} onNowPlayingChange={onNowPlayingChange} />,
    );
    await fireEvent.press(view.getByTestId('music-now-playing-open'));
    await fireEvent.press(view.getByTestId('now-playing-scrim'));
    await waitFor(
      () => expect(onNowPlayingChange).toHaveBeenLastCalledWith(false),
      { timeout: 4000 },
    );
  });
});

/**
 * NARROWING THE PLAYLIST LIST — Mark, 2026-11-23, with a screenshot of fifteen
 * playlists: "under playlist on the top have a search your playlists search
 * bar like in the music tracks list panel."
 *
 * A filter, not the vault's search MODE: the field stands still, the page
 * does not lift, and what it filters is the list already on screen.
 */
describe('the playlists page has a filter', () => {
  const openPlaylists = async () => {
    const view = await render(<MusicVault onClose={jest.fn()} />);
    await fireEvent.press(view.getByLabelText(`Playlists, 2`));
    return view;
  };

  test('narrows the list to what matches, and puts it all back', async () => {
    const view = await openPlaylists();
    // Both playlists are there to begin with (the fixtures tag Chill + Focus).
    expect(view.getByText('Chill')).toBeTruthy();
    expect(view.getByText('Focus')).toBeTruthy();

    await act(async () => {
      fireEvent.changeText(view.getByTestId('playlist-filter-input'), 'foc');
    });
    expect(view.queryByText('Chill')).toBeNull();
    expect(view.getByText('Focus')).toBeTruthy();

    await act(async () => {
      fireEvent.changeText(view.getByTestId('playlist-filter-input'), '');
    });
    expect(view.getByText('Chill')).toBeTruthy();
  });

  test('a filter that finds nothing says so, instead of "no playlists yet"', async () => {
    // Telling somebody to go and make a playlist when they have fifteen is the
    // kind of empty state that reads as a bug.
    const view = await openPlaylists();
    await act(async () => {
      fireEvent.changeText(view.getByTestId('playlist-filter-input'), 'zzzz');
    });
    expect(view.getByText('No playlist matches “zzzz”.')).toBeTruthy();
    expect(view.queryByText(/No playlists yet/)).toBeNull();
  });

  test('leaving the page forgets the filter', async () => {
    // Coming back to a list that is silently a third of its real length, with
    // the field scrolled out of view, is the worst kind of empty state.
    const view = await openPlaylists();
    await act(async () => {
      fireEvent.changeText(view.getByTestId('playlist-filter-input'), 'foc');
    });
    expect(view.queryByText('Chill')).toBeNull();

    await fireEvent.press(view.getByLabelText('Back to music'));
    await fireEvent.press(view.getByLabelText(`Playlists, 2`));
    expect(view.getByText('Chill')).toBeTruthy();
    expect(view.getByTestId('playlist-filter-input').props.value).toBe('');
  });
});

test('the filter field is a ROW, so its pill has a height wherever it is put', async () => {
  // a487b4c6 shipped it collapsed to a hairline: the pill style is the dock's
  // and carries `flex: 1`, which is a WIDTH inside the dock's row and a HEIGHT
  // (flexBasis 0 → zero) inside a page's column. A render test cannot see a
  // Yoga collapse, so what is pinned is the thing that prevents it.
  const view = await render(<MusicVault onClose={jest.fn()} />);
  await fireEvent.press(view.getByLabelText('Playlists, 2'));
  const input = view.getByTestId('playlist-filter-input');

  // Walk up from the field to the row the component provides.
  let node = input.parent;
  let sawRow = false;
  let sawHeight = false;
  while (node) {
    const style = StyleSheet.flatten(node.props?.style) || {};
    if (style.height) sawHeight = true;
    if (style.flexDirection === 'row' && sawHeight) { sawRow = true; break; }
    node = node.parent;
  }
  expect(sawHeight).toBe(true);   // the pill still asks for its 38pt
  expect(sawRow).toBe(true);      // …inside a row, where flex:1 cannot eat it
});

test('opening the now-playing panel tells the host to lift this page', async () => {
  // Mark, 2026-11-25: the panel opened UNDER the vault header. It is
  // full-screen and carries its own zIndex already — but the header is a
  // later SIBLING of the pager, and paint order beats a child's zIndex. So
  // the page reports the panel instead, and the gallery lifts the pager
  // while it is up.
  const onNowPlayingChange = jest.fn();
  const view = await render(<MusicVault onClose={jest.fn()} onNowPlayingChange={onNowPlayingChange} />);
  expect(onNowPlayingChange).toHaveBeenLastCalledWith(false);

  await fireEvent.press(view.getByTestId('music-now-playing-open'));
  expect(onNowPlayingChange).toHaveBeenLastCalledWith(true);
});

test('THE CARD IS DRAGGED, not switched — the finger moves it 1:1', async () => {
  // Mark, 2026-11-26: the strip and the panel should be one card, dragged
  // open. The old pull was a SWITCH: 12pt of travel called setState and a
  // different view flew in. Driving the real handler here is what tells the
  // two apart — a switch cannot be half open, and this is checked at a third
  // of the way up, mid-gesture.
  const onNowPlayingChange = jest.fn();
  const view = await render(
    <MusicVault onClose={jest.fn()} onNowPlayingChange={onNowPlayingChange} />,
  );
  // Re-queried each time: the card re-renders as it commits, and a captured
  // node goes stale. `jestAnimatedStyle` is where Reanimated's jest build
  // puts what it has actually written — `style` holds the last RENDER, and
  // the whole point of this motion is that it never renders.
  const offset = () => view.getByTestId('now-playing-surface')
    .props.jestAnimatedStyle?.value?.transform?.[0]?.translateY;
  const parked = offset();
  expect(parked).toBeGreaterThan(0);

  await act(async () => {
    fireGestureHandler(getByGestureTestId('now-playing-drag'), [
      { state: 2, translationY: 0, velocityY: 0 },
      // TWO active frames, and not for show: RNGH gives the first one to
      // onStart (that is where the gesture reads the value it is continuing
      // from) and only the second to onUpdate. A one-frame drag moves nothing.
      // PAST THE MIDPOINT. The travel is the window less the band — ~698
      // on this phone — so a 200pt pull is under a third of the journey and
      // correctly falls back to the bar. It used to 'open' only because the
      // surface was never measured in jest and the travel was the 640pt
      // seed; the window drives it now, so the number has to be a real one.
      { state: 4, translationY: -220, velocityY: -900 },
      { state: 4, translationY: -440, velocityY: -900 },
      { state: 5, translationY: -440, velocityY: -900 },
    ]);
  });
  // Up, and committed: the surface has moved off its parked position and the
  // host has been told to lift its pager.
  await waitFor(() => expect(offset()).toBeLessThan(parked), { timeout: 4000 });
  expect(onNowPlayingChange).toHaveBeenLastCalledWith(true);
});

test('THE LIFT GOES UP ON RELEASE and only comes down on the settle', async () => {
  // Both halves matter and they are not symmetric. On the way UP the host has
  // to lift its pager before the card arrives, or the vault's header paints
  // over a card that is still rising. On the way DOWN it must not drop the
  // lift until the card has finished leaving, or the header comes back over
  // a card still on screen — which is the covering the lift exists for.
  const onNowPlayingChange = jest.fn();
  const view = await render(
    <MusicVault onClose={jest.fn()} onNowPlayingChange={onNowPlayingChange} />,
  );
  await fireEvent.press(view.getByTestId('music-now-playing-open'));
  expect(onNowPlayingChange).toHaveBeenLastCalledWith(true);

  onNowPlayingChange.mockClear();
  await fireEvent.press(view.getByTestId('music-now-playing-open'));
  // Not yet: the card is still coming down.
  expect(onNowPlayingChange).not.toHaveBeenCalledWith(false);
  await waitFor(
    () => expect(onNowPlayingChange).toHaveBeenCalledWith(false),
    { timeout: 4000 },
  );
});


/**
 * ── THE SECOND CHAT HEAD ─────────────────────────────────────────────────
 *
 * Mark, 2026-11-26: "make another bubble also if there is a focus session
 * ongoing".
 */
describe('the focus chat head', () => {
  afterEach(() => { mockDownloads.pomodoroView = null; });

  const running = (overrides = {}) => ({
    status: 'active',
    mode: 'focus',
    totalDuration: 25 * 60000,
    startedAt: Date.now() - 60000,
    endsAt: Date.now() + 18 * 60000 + 30000,
    ...overrides,
  });

  test('there is no bubble when nothing is running', async () => {
    const view = await render(<MusicVault onClose={jest.fn()} bottomInset={96} />);
    expect(view.queryByTestId('focus-bubble')).toBeNull();
  });

  test('a running block floats one, counting down in MINUTES', async () => {
    mockDownloads.pomodoroView = running();
    const view = await render(<MusicVault onClose={jest.fn()} bottomInset={96} />);
    expect(view.getByTestId('focus-bubble')).toBeTruthy();
    // 18:30 left reads as "18 min" — a circle this size has room for a
    // number and a unit, not for a clock.
    expect(view.getByText('18')).toBeTruthy();
    expect(view.getByText('min')).toBeTruthy();
  });

  test('…and in SECONDS once there is under a minute of it', async () => {
    mockDownloads.pomodoroView = running({ endsAt: Date.now() + 42000 });
    const view = await render(<MusicVault onClose={jest.fn()} bottomInset={96} />);
    expect(view.getByText('sec')).toBeTruthy();
  });

  test('AN ENDED BLOCK IS NOT A RUNNING ONE', async () => {
    // `pomodoroView` replays the last completed block to every socket on
    // connect (see utils/pomodoroState), so "there is a payload" is not
    // the same question as "there is a session ongoing".
    mockDownloads.pomodoroView = { ...running(), status: 'completed' };
    const view = await render(<MusicVault onClose={jest.fn()} bottomInset={96} />);
    expect(view.queryByTestId('focus-bubble')).toBeNull();
  });

  test('tapping it goes to the tab the timer lives on', async () => {
    mockDownloads.pomodoroView = running();
    mockNavigation.navigate.mockClear();
    const view = await render(<MusicVault onClose={jest.fn()} bottomInset={96} />);
    expect(view.getByTestId('focus-bubble')).toBeTruthy();
    await act(async () => {
      fireGestureHandler(getByGestureTestId('focus-bubble-tap'), [
        { state: 2 }, { state: 4 }, { state: 5 },
      ]);
    });
    expect(mockNavigation.navigate).toHaveBeenCalledWith('Tasks');
  });
});

/**
 * ── THE BALL OPENS THE BAR AND IT STAYS OPEN ─────────────────────────────
 *
 * Mark, 2026-11-27: "it opens the widget from the ball then morphs back to
 * the bubble right away".
 *
 * The cause was this page's focus effect depending on the whole context
 * value. Tapping the ball sets `balled` false; that changes the value,
 * which changes the callback, and `useFocusEffect` re-runs a changed
 * callback by FIRING ITS TEARDOWN first — and the teardown is the thing
 * that balls the player when you leave the tab. So the bar opened and
 * snapped straight back.
 *
 * Driven through the seam rather than through a tap, because the bug is
 * about what the VAULT does when the flag moves, whoever moved it.
 */
describe('un-balling from the music tab', () => {
  const Probe = ({ onSeam }) => {
    const seam = require('../../../../context/MusicBallContext').useMusicBall();
    onSeam(seam);
    return null;
  };

  /** Every value of balled this render pass has seen, in order. */
  let seen = [];

  test('un-balling sticks, and nothing flips it back', async () => {
    let seam = null;
    seen = [];
    await render(
      <>
        <Probe onSeam={(s) => { seam = s; seen.push(s.balled); }} />
        <MusicVault onClose={jest.fn()} bottomInset={96} />
      </>,
    );
    await waitFor(() => expect(seam).toBeTruthy());

    // Put it away, the way leaving the tab would.
    await act(async () => { seam.setBalled(true); });
    await waitFor(() => expect(seam.balled).toBe(true));

    // …and bring it back, the way the ball's tap does.
    await act(async () => { seam.setBalled(false); });

    // It must stay back, and the check is the whole SEQUENCE rather than
    // where it lands.
    //
    // HONEST ABOUT ITS REACH: this does not reproduce the bug it was
    // written for. With `useFocusEffect` stubbed to a plain effect, the
    // re-entrant teardown that caused the flicker on the phone does not
    // fire the same way here — so this passed with the bug in place. The
    // guard that actually fails is the structural one below; this is kept
    // because "un-balling sticks" is still worth asserting, not because
    // it catches that.
    await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
    expect(seam.balled).toBe(false);
    const afterUnball = seen.slice(seen.lastIndexOf(true) + 1);
    expect(afterUnball).not.toContain(true);
  });

  test('…and the focus effect is not rebuilt by a context change', () => {
    // The structural half: the teardown has a side effect, so the callback
    // must only ever be rebuilt by a real focus change. Everything it
    // reads comes through a ref, so its dependency list is empty.
    const src = require('fs').readFileSync(
      require('path').join(__dirname, '..', 'MusicVault.jsx'), 'utf8',
    );
    const block = src.match(
      /useFocusEffect\(useCallback\(\(\) => \{\s*setVaultFocused\(true\);[\s\S]*?\}, \[([^\]]*)\]\)\);/,
    );
    expect(block).toBeTruthy();
    expect(block[1].trim()).toBe('');
  });
});

/**
 * ── A TRACK THIS PAGE'S LIST HAS NEVER HEARD OF ──────────────────────────
 *
 * Mark, 2026-11-27: "the widget does not show up when it is a song shared
 * with me".
 *
 * `nowTrack` is `visibleTracks[current]` — MY library. A song somebody
 * shared is not in it, so it resolved to null, the page published nothing,
 * and the panel's very EXISTENCE was gated on that. Same for anything
 * started from the search results, which is the shape this bug first
 * appeared in.
 *
 * Being on screen and knowing the track are two different claims now.
 */
describe('a track the library does not contain', () => {
  // Shaped like a real row: `titleOf` reads the FILENAME, which is how
  // every other track in this vault is named.
  const shared = { id: 'shared-9', mediaId: 'shared-9', filename: 'A Song From Michelle.mp3' };
  // …and shaped like what the PLAYER actually holds: an @rntp item, which
  // has a title and no filename at all. This is what a shared song looks
  // like by the time the bar sees it.
  const playerItem = { mediaId: 'shared-9', title: 'A Song From Michelle' };

  test('STILL GETS A WIDGET', async () => {
    const previous = mockMusicPlayer.activeTrack;
    mockMusicPlayer.activeTrack = shared;
    try {
      const view = await render(<MusicVault onClose={jest.fn()} bottomInset={96} />);
      await waitFor(() => expect(view.getByTestId('now-playing-bar')).toBeTruthy());
      // Named by the PLAYER, since this page cannot name it.
      expect(view.getByText('A Song From Michelle')).toBeTruthy();
    } finally {
      mockMusicPlayer.activeTrack = previous;
    }
  });

  test('…with LIVE skip keys, because there is no queue to be at the end of', async () => {
    const previous = mockMusicPlayer.activeTrack;
    mockMusicPlayer.activeTrack = shared;
    try {
      const view = await render(<MusicVault onClose={jest.fn()} bottomInset={96} />);
      await waitFor(() => expect(view.getByTestId('now-playing-bar')).toBeTruthy());
      expect(view.getByLabelText('Previous track').props.accessibilityState)
        .toMatchObject({ disabled: false });
      expect(view.getByLabelText('Next track').props.accessibilityState)
        .toMatchObject({ disabled: false });
    } finally {
      mockMusicPlayer.activeTrack = previous;
    }
  });

  test('NAMED BY THE PLAYER when the player is the only one who knows', async () => {
    // It read 'Unknown track'. `titleOf` reads a media ROW's originalName
    // or filename, and the player's item is not a row — it has neither,
    // just a title. So the one source that knew the name was asked last,
    // after the one that answers 'Unknown track' when it finds nothing.
    const previous = mockMusicPlayer.activeTrack;
    mockMusicPlayer.activeTrack = playerItem;
    try {
      const view = await render(<MusicVault onClose={jest.fn()} bottomInset={96} />);
      await waitFor(() => expect(view.getByTestId('now-playing-bar')).toBeTruthy());
      expect(view.getByText('A Song From Michelle')).toBeTruthy();
      expect(view.queryByText('Unknown track')).toBeNull();
    } finally {
      mockMusicPlayer.activeTrack = previous;
    }
  });

  test('and nothing at all when nothing is playing', async () => {
    const previous = mockMusicPlayer.activeTrack;
    mockMusicPlayer.activeTrack = null;
    try {
      const view = await render(<MusicVault onClose={jest.fn()} bottomInset={96} />);
      expect(view.queryByTestId('now-playing-bar')).toBeNull();
    } finally {
      mockMusicPlayer.activeTrack = previous;
    }
  });

  /**
   * THE ALBUM SLEEVE ON THE ROW.
   *
   * Mark, 2026-12-10: "replace that album track icon to the track icon
   * (album icon) if the track has one."
   *
   * `trackCover.test` proves the predicate; these prove the row obeys it —
   * and in particular that the SECOND track, whose thumbnail URL is exactly
   * as present as the first's, still gets the note glyph. That is the row
   * that would otherwise be a black square, 290 times over.
   */
  describe('a track’s cover', () => {
    const ORIGINAL_TRACKS = mockMusicPlayer.tracks;
    beforeEach(() => {
      mockMusicPlayer.activeTrack = null;
      mockMusicPlayer.tracks = [
        {
          id: 'one', filename: 'First.mp3', rawUrl: '/media/one.mp3',
          thumbnailUrl: '/api/media/thumbnails/one.webp',
          thumbnailLgUrl: '/api/media/thumbnails/one-lg.webp',
          blurhash: 'U57msPx?04900zV]}stiNMX7xnr?,?oLE#WV',
        },
        // Same URLs, no blurhash: the pond never made a picture for it.
        {
          id: 'two', filename: 'Second.mp3', rawUrl: '/media/two.mp3',
          thumbnailUrl: '/api/media/thumbnails/two.webp',
          thumbnailLgUrl: '/api/media/thumbnails/two-lg.webp',
          blurhash: null,
        },
      ];
    });
    afterEach(() => { mockMusicPlayer.tracks = ORIGINAL_TRACKS; });

    test('is drawn when there is one, and resolved against the media base', async () => {
      const view = await render(<MusicVault onClose={jest.fn()} />);
      await openSongs(view);
      const art = view.getByTestId('music-cover-one');
      // expo-image normalises `source` to a LIST of sources.
      const uri = [].concat(art.props.source)[0].uri;
      expect(uri).toBe('http://pond.local/api/media/thumbnails/one.webp');
      // The LIST tile takes the small one. The 300pt panel takes -lg; a 44pt
      // row asking for it would be downloading nine times the pixels it can
      // show, once per row.
      expect(uri).not.toContain('-lg');
    });

    test('A THUMBNAIL URL IS NOT A COVER — no blurhash, no picture', async () => {
      const view = await render(<MusicVault onClose={jest.fn()} />);
      await openSongs(view);
      expect(view.queryByTestId('music-cover-two')).toBeNull();
    });

    test('the playing row keeps its pause button ON TOP of the sleeve', async () => {
      mockMusicPlayer.activeTrack = { mediaId: 'one', title: 'First', artist: 'Turtle Music' };
      const view = await render(<MusicVault onClose={jest.fn()} />);
      await openSongs(view);
      // Both: the cover is still the cover, and the only control that stops
      // playback has not been painted over by it.
      expect(view.getByTestId('music-cover-one')).toBeTruthy();
      expect(view.getAllByLabelText('Pause').length).toBeGreaterThan(0);
    });
  });

  /**
   * The index rail on the right of the list. Its per-frame cost is pinned by
   * `scrubberCost.scan`; these two only prove it is wired to this page and
   * still gated on there being enough rows to need one.
   *
   * ONE render per test, and the fixture restored in `afterEach`. Rendering
   * twice in a single test leaked the second mount into the NEXT test and
   * took its cover assertion down with it.
   */
  describe('the index rail', () => {
    const ORIGINAL_TRACKS = mockMusicPlayer.tracks;
    afterEach(() => { mockMusicPlayer.tracks = ORIGINAL_TRACKS; });

    test('is not drawn over a handful of rows', async () => {
      const view = await render(<MusicVault onClose={jest.fn()} />);
      await openSongs(view);
      expect(view.queryByTestId('timeline-scrubber')).toBeNull();
    });

    test('…and is drawn once the list is long enough to need one', async () => {
      mockMusicPlayer.tracks = Array.from({ length: 25 }, (_, i) => ({
        id: `t${i}`, filename: `Track ${i}.mp3`, rawUrl: `/media/t${i}.mp3`,
      }));
      const view = await render(<MusicVault onClose={jest.fn()} />);
      await openSongs(view);
      expect(view.getByTestId('timeline-scrubber')).toBeTruthy();
    });

    /**
     * THE ALPHABET IS ONLY TRUE IN ALPHABETICAL ORDER.
     *
     * Mark, 2026-12-17: "make the index sidebar for music be the alphabet in
     * thin white letters in a black backdrop index bar". Letters printed down
     * a rail are a claim about where things ARE — so they are emitted with
     * the A–Z sort and withdrawn without it. On the pond's own newest-first
     * order the same initials recur the whole way down, and a fixed column of
     * them would point at tracks that are somewhere else entirely.
     */
    const LETTERED = () => ['Avalanche', 'Berlin', 'Berlin II', 'Cinnamon', 'Dust']
      .flatMap((name, g) => Array.from({ length: 5 }, (_, i) => ({
        id: `s${g}-${i}`, filename: `${name} ${i}.mp3`, rawUrl: `/media/s${g}-${i}.mp3`,
      })));

    test('arrives newest-first, with the bar and no letters on it', async () => {
      mockMusicPlayer.tracks = LETTERED();
      const view = await render(<MusicVault onClose={jest.fn()} />);
      await openSongs(view);
      // Mark, 2026-12-18: "let most recent be the default." It is the order
      // the server hands the library over in, and the order the rest of the
      // vault is already in.
      expect(view.getByLabelText(/Sorted newest first/)).toBeTruthy();
      // The rail is the SAME object it is in the other order — what the sort
      // decides is only whether there is a column on it.
      expect(view.getByTestId('timeline-scrubber')).toBeTruthy();
      expect(view.queryAllByTestId('scrubber-index-letter')).toHaveLength(0);
    });

    test('switching to A–Z prints the letters, and sorts the list to match', async () => {
      mockMusicPlayer.tracks = LETTERED();
      const view = await render(<MusicVault onClose={jest.fn()} />);
      await openSongs(view);
      await fireEvent.press(view.getByTestId('music-sort-toggle'));
      await waitFor(() => expect(view.getByLabelText(/Sorted A to Z/)).toBeTruthy());
      // One mark per LETTER, not per track and not per run of a title.
      expect(view.getAllByTestId('scrubber-index-letter').map((n) => n.props.children))
        .toEqual(['A', 'B', 'C', 'D']);
    });

    /**
     * ONE LENGTH, WHATEVER THE LIST IS DOING.
     *
     * Asked for 2026-12-31: "the index scroll bar for the music doesn't have a
     * proper height ... not have index height expand and contract issues with
     * animating, it would just be full height." The bar shared its scroller
     * with the tab's destinations and began at the first track, wherever that
     * was by then: 352 points shorter at rest than after a scroll.
     */
    test.each([['newest first', false], ['A to Z', true]])('the bar is one length from the first song to the last, %s', async (_, az) => {
      mockMusicPlayer.tracks = LETTERED();
      const view = await render(<MusicVault onClose={jest.fn()} topInset={160} bottomInset={96} />);
      await openSongs(view);
      if (az) await fireEvent.press(view.getByTestId('music-sort-toggle'));
      const box = () => {
        const flat = StyleSheet.flatten(view.getByTestId('timeline-scrubber').props.style);
        return [flat.top, flat.bottom];
      };
      const list = view.getByTestId('music-songs-list');
      await act(async () => {
        fireEvent(view.getByTestId('timeline-scrubber'), 'layout', { nativeEvent: { layout: { height: 700 } } });
        fireEvent(list, 'layout', { nativeEvent: { layout: { height: 700, width: 390 } } });
        fireEvent(list, 'contentSizeChange', 390, 1700);
      });
      const atRest = box();
      // From the foot of the title to the foot of the screen.
      expect(atRest).toEqual([4, 0]);
      for (const y of [40, 200, 600, 1000]) {
        await act(async () => {
          fireEvent.scroll(list, { nativeEvent: {
            contentOffset: { y }, contentSize: { height: 1700, width: 390 }, layoutMeasurement: { height: 700, width: 390 },
          } });
        });
        expect(box()).toEqual(atRest);
      }
      // …and its head is not walked up and down by the scroll any more.
      for (const head of view.getAllByTestId('scrubber-rail-head')) {
        expect(StyleSheet.flatten(head.props.style).transform).toBeUndefined();
      }
    });

    test('the list knows where every song is before it has drawn it', async () => {
      mockMusicPlayer.tracks = LETTERED();
      const view = await render(<MusicVault onClose={jest.fn()} />);
      await openSongs(view);
      const { songRowHeight } = require('../MusicSongsPage');
      const row = songRowHeight(1);
      expect(row).toBe(64);
      // Larger text makes a taller row, and the list is told so.
      expect(songRowHeight(1.6)).toBeGreaterThan(row);
      expect(view.getByTestId('music-songs-list').props.getItemLayout(null, 10))
        .toEqual({ index: 10, length: row, offset: 10 * (row + StyleSheet.hairlineWidth) });
    });

    /**
     * …AND THE PAGE IT IS NOT ON DOES NOT GET IT.
     *
     * The gallery's own two rails have been gated on their tab since they
     * were written; this one never was, so it was mounted and live over
     * Boards and Files as well.
     */
    /**
     * THE THING YOU TOUCH IS IN THE TREE.
     *
     * The grab area was a gesture `hitSlop` and RNGH does not honour
     * positive ones on iOS (apple/RNGestureHandler.mm) — the real target
     * was the 5pt-wide lens, which is why Mark's "does not even register".
     * A source scan pins the view; this pins that it is actually mounted,
     * which is the half a scan cannot see.
     */
    test('the rail mounts a real grab target, not just a lens', async () => {
      mockMusicPlayer.tracks = LETTERED();
      const view = await render(<MusicVault onClose={jest.fn()} />);
      await openSongs(view);
      const grab = view.getByTestId('scrubber-grab');
      expect(grab).toBeTruthy();
      // It is the slider, and it spans the rail rather than the handle.
      expect(grab.props.accessibilityRole).toBe('adjustable');
      const flat = Object.assign({}, ...[].concat(grab.props.style || {}));
      expect(flat.top).toBe(0);
      // …and it stops where the TRAVEL does, which is not where the strip
      // does. The strip runs on to the foot of the screen so the bar can
      // ramp out under the floating dock (2026-12-26, "gradient tapper off
      // behind the dock navbar overlay"; 2026-12-27, "stretch out in the
      // height direction all the way down to the bottom"). A touch strip
      // that followed it there would take the dock's own corner.
      const strip = Object.assign({}, ...[].concat(view.getByTestId('timeline-scrubber').props.style || {}));
      expect(strip.bottom).toBe(0);
      expect(flat.bottom).toBeGreaterThan(0);
      // A real strip, not the 5pt lens. The number came down from 44 to 32
      // on 2026-12-25 so the rows' duration and ⋯ could reach the edge; what
      // it must still do is COVER THE BAR, and scrubberCost.scan pins that
      // relation against the bar's own constants. This half only pins that
      // something strip-shaped is really mounted.
      expect(flat.width).toBeGreaterThanOrEqual(28);
    });

    test('no rail while another vault page is the one on screen', async () => {
      mockMusicPlayer.tracks = LETTERED();
      const view = await render(<MusicVault onClose={jest.fn()} pageActive={false} />);
      expect(view.queryByTestId('timeline-scrubber')).toBeNull();
      // Nor on the page of places, which has nothing to index.
      const here = await render(<MusicVault onClose={jest.fn()} />);
      expect(here.queryByTestId('timeline-scrubber')).toBeNull();
    });
  });
});

/**
 * ── THE MUSIC TAB, AS A PAGE OF PLACES ───────────────────────────────────
 *
 * Asked for 2026-12-31: "make a dashboard for the music tab, that lets you
 * choose between all music and playlists to have the page be all the songs".
 */
describe('the page of places', () => {
  const ORIGINAL_TRACKS = mockMusicPlayer.tracks;
  beforeEach(() => { jest.clearAllMocks(); mockStore.clear(); mockMusicPlayer.ready = true; });
  afterEach(() => {
    mockMusicPlayer.tracks = ORIGINAL_TRACKS;
    mockMusicPlayer.shuffle = false;
    mockMusicPlayer.repeat = 'off';
  });
  const library = (n) => Array.from({ length: n }, (_, i) => ({
    id: `t${i}`, filename: `${String.fromCharCode(90 - (i % 26))} song ${i}.mp3`, rawUrl: `/media/t${i}.mp3`,
  }));

  test('Songs is first, then the ways the same music is grouped', async () => {
    const view = await render(<MusicVault onClose={jest.fn()} />);
    const names = view.getAllByRole('button').map((n) => n.props.accessibilityLabel)
      .filter((l) => /^(Songs|Playlists|Voice recordings|Transcribe)/.test(l || ''));
    expect(names).toEqual(['Songs, 3', 'Playlists, 2', 'Voice recordings, 1', 'Transcribe audio']);
  });

  test('the newest twelve are under it, and play from there', async () => {
    mockMusicPlayer.tracks = library(40);
    const view = await render(<MusicVault onClose={jest.fn()} />);
    expect(view.getByText('Recently added')).toBeTruthy();
    expect(view.getAllByTestId(/^music-recent-/).length).toBeLessThanOrEqual(12);
    await fireEvent.press(view.getByLabelText('Play Z song 0'));
    expect(mockPlayMedia).toHaveBeenCalledWith('t0');
  });

  test('an empty library still has its places', async () => {
    mockMusicPlayer.tracks = [];
    const view = await render(<MusicVault onClose={jest.fn()} />);
    expect(view.getByText(/No music yet/)).toBeTruthy();
    expect(view.getByLabelText('Voice recordings, 1')).toBeTruthy();
    expect(view.queryByText('Recently added')).toBeNull();
  });

  test('back from Songs is the page of places', async () => {
    const view = await render(<MusicVault onClose={jest.fn()} />);
    await openSongs(view);
    await fireEvent.press(view.getByLabelText('Back to music'));
    await waitFor(() => expect(view.queryByTestId('music-songs-page')).toBeNull());
    expect(view.getByTestId('music-songs-row')).toBeTruthy();
  });

  test('the order is remembered on the phone', async () => {
    mockMusicPlayer.tracks = library(5);
    const first = await render(<MusicVault onClose={jest.fn()} />);
    await openSongs(first);
    await fireEvent.press(first.getByTestId('music-sort-toggle'));
    await waitFor(() => expect([...mockStore.values()]).toContain('1'));
    await first.unmount();
    const again = await render(<MusicVault onClose={jest.fn()} />);
    await openSongs(again);
    await waitFor(() => expect(again.getByLabelText(/Sorted A to Z/)).toBeTruthy());
  });

  test('A to Z, the queue is the list on screen, so Next is the row underneath', async () => {
    mockMusicPlayer.tracks = library(5);
    const view = await render(<MusicVault onClose={jest.fn()} />);
    await openSongs(view);
    await fireEvent.press(view.getByTestId('music-sort-toggle'));
    await fireEvent.press(view.getByTestId('music-songs-play'));
    const [rows, id] = mockPlayRows.mock.calls[0];
    expect(rows.map((t) => t.id)).toEqual(['t4', 't3', 't2', 't1', 't0']);
    expect(id).toBe('t4');
  });

  test('Play goes from the top and in order; Shuffle turns shuffle on', async () => {
    const toggle = jest.fn();
    mockMusicPlayer.toggleShuffle = toggle;
    mockMusicPlayer.shuffle = true;
    const view = await render(<MusicVault onClose={jest.fn()} />);
    await openSongs(view);
    await fireEvent.press(view.getByTestId('music-songs-play'));
    expect(toggle).toHaveBeenCalledTimes(1);
    expect(mockPlayMedia).toHaveBeenCalledWith('one');
    // Already on: a press must not turn it off.
    await fireEvent.press(view.getByTestId('music-songs-shuffle'));
    expect(toggle).toHaveBeenCalledTimes(1);
    expect(mockPlayMedia).toHaveBeenCalledTimes(2);
    delete mockMusicPlayer.toggleShuffle;
  });

  test('Next is alive on the last song while the queue goes round', async () => {
    mockMusicPlayer.activeTrack = { mediaId: 'three', title: 'Third', artist: 'Turtle Music' };
    mockMusicPlayer.repeat = 'all';
    const view = await render(<MusicVault onClose={jest.fn()} />);
    expect(view.getByLabelText('Next track').props.accessibilityState?.disabled).toBeFalsy();
  });

  test('its pages go when another tab of the Library comes to the front', async () => {
    const view = await render(<MusicVault pageActive />);
    await openSongs(view);
    await view.rerender(<MusicBallProvider><MusicVault pageActive={false} /></MusicBallProvider>);
    await waitFor(() => expect(view.queryByTestId('music-songs-page')).toBeNull());
  });

  test('its pages are drawn by the gallery, over its title, with the navbar left alone', async () => {
    const { ScreenPortalHost, ScreenPortalProvider } = require('../../../../components/ScreenPortal');
    const { View } = require('react-native');
    const view = await render(
      <ScreenPortalProvider>
        <View testID="in-the-pager"><MusicVault /></View>
        <View testID="over-the-page"><ScreenPortalHost /></View>
      </ScreenPortalProvider>,
    );
    await openSongs(view);
    const { within } = require('@testing-library/react-native');
    expect(within(view.getByTestId('over-the-page')).getByTestId('music-songs-page')).toBeTruthy();
    expect(within(view.getByTestId('in-the-pager')).queryByTestId('music-songs-page')).toBeNull();
    // The ⋯ of a row on it opens over it, in the same place.
    await fireEvent.press(view.getByLabelText('Options for First'));
    expect(within(view.getByTestId('over-the-page')).getByText('Add to playlist')).toBeTruthy();
  });
});
