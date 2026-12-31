/**
 * The Music tab's search field, pointed at the WEB.
 *
 * `query` is a PROP of MusicVault (the vault owns it so it survives a swipe
 * away and back), and a non-empty one is what puts the page into search mode —
 * so these drive the feature the way the vault does, without reaching for the
 * text input's focus.
 */
import React from 'react';
import { Alert, Keyboard } from 'react-native';
import { fireEvent, render as rtlRender, waitFor } from '@testing-library/react-native';
import MusicVault from '../MusicVault';
import NowPlayingBar from '../../../../components/NowPlayingBar';
import { MusicBallProvider } from '../../../../context/MusicBallContext';
/**
 * The vault no longer draws the now-playing card: since 2026-11-27 the
 * panel is mounted at the app's root so it can be over the navbar on every
 * tab, and this page enriches it through MusicBallContext. So the unit
 * under test is the pair, and every render here mounts both inside the
 * seam they speak through — which is a truer test than the old one, since
 * these assertions now only pass if the publish really reaches the panel.
 */
const render = (ui, opts) => rtlRender(
  <MusicBallProvider>
    {ui}
    <NowPlayingBar />
  </MusicBallProvider>,
  opts,
);

import { __resetForTests } from '../../../../services/offlineQueue';
import { pondOrigin, webPreviewRow } from '../../../../services/webMusicSearch';

const mockStore = new Map();
jest.mock('@react-native-async-storage/async-storage', () => ({
  getItem: jest.fn((k) => Promise.resolve(mockStore.has(k) ? mockStore.get(k) : null)),
  setItem: jest.fn((k, v) => { mockStore.set(k, v); return Promise.resolve(); }),
  removeItem: jest.fn((k) => { mockStore.delete(k); return Promise.resolve(); }),
}));

const RESULT = {
  videoId: 'MV_3Dpw-BRY',
  title: 'Kavinsky - Nightcall',
  channel: 'Record Makers',
  duration: 257,
  durationLabel: '4:17',
  thumbnail: 'https://i.ytimg.com/vi/MV_3Dpw-BRY/mqdefault.jpg',
  url: 'https://www.youtube.com/watch?v=MV_3Dpw-BRY',
  previewUrl: '/api/music/web/preview/MV_3Dpw-BRY?token=abc.def',
};

const mockPlayMedia = jest.fn();
const mockPlayRows = jest.fn();
const mockApi = {
  get: jest.fn(() => Promise.resolve({ success: true, results: [RESULT] })),
  post: jest.fn(() => Promise.resolve({ success: true, id: 'job_1' })),
  put: jest.fn(() => Promise.resolve({ success: true })),
  patch: jest.fn(() => Promise.resolve({})),
  delete: jest.fn(() => Promise.resolve({ success: true })),
};
const mockMusicPlayer = {
  tracks: [
    { id: 'one', filename: 'Nightcall in my library.mp3', rawUrl: '/media/one.mp3' },
    { id: 'two', filename: 'Second.mp3', rawUrl: '/media/two.mp3' },
  ],
  recordings: [],
  loading: false,
  ready: true,
  error: null,
  setupError: null,
  activeTrack: null,
  isPlaying: false,
  preparing: false,
  preparingPct: 0,
  preparingStalled: false,
  position: 0,
  duration: 0,
  playMedia: mockPlayMedia,
  playRows: mockPlayRows,
  togglePlayback: jest.fn(),
  previous: jest.fn(),
  next: jest.fn(),
  seekTo: jest.fn(),
  refreshLibrary: jest.fn(),
  retrySetup: jest.fn(),
};

jest.mock('../../../../context/ThemeContext', () => ({
  useTheme: () => ({
    theme: {
      colors: {
        background: '#000', surface: '#0a0a0a', surfaceElevated: '#111',
        border: '#222', borderStrong: '#333',
        textPrimary: '#fff', textSecondary: '#ccc', textTertiary: '#999', textMuted: '#666',
        accent: '#4ADE80', accentSuccess: '#4ADE80', danger: '#F87171',
      },
    },
  }),
}));
jest.mock('react-native-safe-area-context', () => ({
  SafeAreaInsetsContext: require('react').createContext(null),
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('react-native-vector-icons/MaterialCommunityIcons', () => 'Icon');
jest.mock('expo-image', () => ({ Image: 'ExpoImage' }));
jest.mock('@react-navigation/native', () => ({
  // An EFFECT, not a call during render — the real hook runs on focus, not
  // on every re-render.
  useFocusEffect: (callback) => require('react').useEffect(callback, [callback]),
  // The focus chat head jumps to the Tasks tab when it is tapped.
  useNavigation: () => ({ navigate: jest.fn() }),
}));
jest.mock('../../../../context/MusicPlayerContext', () => ({
  useMusicPlayer: () => mockMusicPlayer,
  useMusicProgress: () => ({
    position: mockMusicPlayer.position, duration: mockMusicPlayer.duration,
  }),
}));
jest.mock('../../../../context/ServerContext', () => ({
  useServer: () => ({
    api: mockApi,
    // ENDS IN /api, exactly like the real one (ServerContext.getBaseUrl).
    // It did not, and that single missing segment is why a doubled-/api 404
    // shipped green: every path assertion below passed against a base the
    // app never actually uses.
    getBaseUrl: () => 'http://pond.local/api',
    getMediaBaseUrl: () => 'http://pond.local/api',
    isConnected: true,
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
  tapHaptic: jest.fn(), impactHaptic: jest.fn(), notifyHaptic: jest.fn(),
}));

/**
 * What the LIST says, with the now-playing bar's own line excluded.
 *
 * Since the panel moved to the app's root it is mounted alongside the vault
 * in these tests, and it says the same waiting sentence the tapped row does
 * — on purpose: the vault builds that sentence once so one wait cannot read
 * as two different numbers on the same screen. These assertions are about
 * the ROWS, so they ask the rows.
 */
const outsideTheBar = (view, matcher) => view.queryAllByText(matcher)
  .filter((n) => n.props?.testID !== 'music-transport-sub');

/** The 700ms debounce is real time, so every wait has to clear it. */
const AFTER_DEBOUNCE = { timeout: 5000 };

/** The vault fetches shares and track access of its own on mount, so "did it
 *  search the web" has to be asked of the web search's own endpoint. */
const webSearches = () => mockApi.get.mock.calls.filter(([path]) => String(path).startsWith('/music/web/search'));

/** Open the vault already searching, and switch the scope to the web. */
async function searchingTheWeb(query = 'nightcall') {
  const view = await render(<MusicVault query={query} onQueryChange={jest.fn()} />);
  await fireEvent.press(view.getByTestId('music-search-scope-web'));
  return view;
}

describe('the search scope toggle', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockStore.clear();
    __resetForTests();
    mockMusicPlayer.activeTrack = null;
    mockMusicPlayer.preparing = false;
    mockMusicPlayer.preparingPct = 0;
    mockMusicPlayer.preparingStalled = false;
    mockApi.get.mockImplementation(() => Promise.resolve({ success: true, results: [RESULT] }));
    mockApi.post.mockImplementation(() => Promise.resolve({ success: true, id: 'job_1' }));
  });

  test('is not on the page until you are searching', async () => {
    const view = await render(<MusicVault onQueryChange={jest.fn()} />);
    expect(view.queryByTestId('music-search-scope')).toBeNull();
  });

  test('appears with both scopes once you are, library lit', async () => {
    const view = await render(<MusicVault query="nightcall" onQueryChange={jest.fn()} />);
    expect(view.getByTestId('music-search-scope')).toBeTruthy();
    // The library is the default: it is still the common errand.
    expect(view.getByTestId('music-search-scope-library').props.accessibilityState)
      .toMatchObject({ selected: true });
    expect(view.getByTestId('music-search-scope-web').props.accessibilityState)
      .toMatchObject({ selected: false });
  });

  test('the library scope does not touch the network', async () => {
    await render(<MusicVault query="nightcall" onQueryChange={jest.fn()} />);
    // Matching my own tracks is a loop over an array; a search of the web is a
    // process on the pond. Browsing must never pay for the second.
    await waitFor(() => expect(webSearches()).toHaveLength(0));
  });
});

describe('searching the web', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockStore.clear();
    __resetForTests();
    mockMusicPlayer.activeTrack = null;
    mockApi.get.mockImplementation(() => Promise.resolve({ success: true, results: [RESULT] }));
    mockApi.post.mockImplementation(() => Promise.resolve({ success: true, id: 'job_1' }));
  });

  test('asks the pond after the debounce and lists what came back', async () => {
    const view = await searchingTheWeb();
    await waitFor(() => {
      expect(mockApi.get).toHaveBeenCalledWith(
        expect.stringContaining('/music/web/search?q=nightcall'),
        expect.anything(),
      );
    }, AFTER_DEBOUNCE);
    await waitFor(() => expect(view.getByText('Kavinsky - Nightcall')).toBeTruthy(), AFTER_DEBOUNCE);
    expect(view.getByText('Record Makers · 4:17')).toBeTruthy();
    expect(view.getByText('1 result on YouTube')).toBeTruthy();
  });

  test('says it is searching before it says it found nothing', async () => {
    const view = await searchingTheWeb();
    // The status line is the ONE place this is reported, so it must never read
    // "nothing found" over a search that has not returned.
    expect(view.getByText(/Searching YouTube/)).toBeTruthy();
  });

  test('a query too short to mean anything is not sent', async () => {
    const view = await searchingTheWeb('n');
    expect(view.getByText('Keep typing…')).toBeTruthy();
    await waitFor(() => expect(webSearches()).toHaveLength(0), AFTER_DEBOUNCE);
  });

  test('a pond that predates the feature says so, rather than finding nothing', async () => {
    mockApi.get.mockImplementation(() => Promise.reject(new Error('API 404 on GET /music/web/search')));
    const view = await searchingTheWeb();
    await waitFor(
      () => expect(view.getByText(/pond needs an update/)).toBeTruthy(),
      AFTER_DEBOUNCE,
    );
  });

  test('a pond with no yt-dlp passes its own sentence through', async () => {
    mockApi.get.mockImplementation(() => Promise.reject(new Error(
      'API 503 on GET /music/web/search — {"success":false,"error":"This pond cannot search the web — yt-dlp is not installed."}',
    )));
    const view = await searchingTheWeb();
    await waitFor(() => expect(view.getByText(/yt-dlp is not installed/)).toBeTruthy(), AFTER_DEBOUNCE);
  });

  test('switching back to my library shows my tracks again', async () => {
    const view = await searchingTheWeb();
    await waitFor(() => expect(view.getByText('Kavinsky - Nightcall')).toBeTruthy(), AFTER_DEBOUNCE);
    await fireEvent.press(view.getByTestId('music-search-scope-library'));
    expect(view.getByText('Nightcall in my library')).toBeTruthy();
    expect(view.queryByText('Kavinsky - Nightcall')).toBeNull();
  });
});

/**
 * ENTER, when my own music had nothing.
 *
 * Asked for on 2026-12-30: typing a song you do not own leaves you looking at
 * an empty library with the way out spelled in a toggle. The return key is
 * what you press at that point, so it is what hands the query over.
 *
 * `submitEditing` rather than a real keypress: the field is a plain
 * TextInput, and that is the event iOS sends it when the key goes down.
 */
describe('pressing enter over a library that had nothing', () => {
  // 'nightcall' matches a track in the mocked library; this one matches none
  // of it, which is the whole precondition.
  const MISS = 'blinding lights';
  let dismiss;

  beforeEach(() => {
    jest.clearAllMocks();
    mockStore.clear();
    __resetForTests();
    mockMusicPlayer.activeTrack = null;
    mockMusicPlayer.loading = false;
    mockApi.get.mockImplementation(() => Promise.resolve({ success: true, results: [RESULT] }));
    mockApi.post.mockImplementation(() => Promise.resolve({ success: true, id: 'job_1' }));
    // Restored in afterEach: a spy left on the Keyboard module is shared by
    // every later test in the worker.
    dismiss = jest.spyOn(Keyboard, 'dismiss').mockImplementation(() => {});
  });
  afterEach(() => { dismiss.mockRestore(); });

  const submit = (view) => fireEvent(view.getByTestId('music-search-input'), 'submitEditing');

  test('moves the scope to the web and asks it', async () => {
    const view = await render(<MusicVault query={MISS} onQueryChange={jest.fn()} />);
    expect(view.getByText(/Nothing matches/)).toBeTruthy();

    await submit(view);

    expect(view.getByTestId('music-search-scope-web').props.accessibilityState)
      .toMatchObject({ selected: true });
    // …and WITHOUT the 700ms wait. That wait is for a thumb still typing; a
    // deliberate Enter has already stopped. A pass inside 400ms is the proof.
    await waitFor(() => expect(webSearches()).toHaveLength(1), { timeout: 400, interval: 20 });
    expect(mockApi.get).toHaveBeenCalledWith(
      expect.stringContaining('/music/web/search?q=blinding%20lights'),
      expect.anything(),
    );
  });

  test('puts the keyboard away, and keeps the results it just asked for', async () => {
    const view = await render(<MusicVault query={MISS} onQueryChange={jest.fn()} />);
    await submit(view);
    expect(dismiss).toHaveBeenCalled();
    // Search mode SURVIVES the keyboard going: focus is only half of it, so
    // the results keep the half screen the keyboard was covering.
    await waitFor(() => expect(view.getByText('Kavinsky - Nightcall')).toBeTruthy(), AFTER_DEBOUNCE);
    expect(view.getByTestId('music-search-scope')).toBeTruthy();
  });

  test('leaves my own matches alone when there ARE some', async () => {
    const view = await render(<MusicVault query="nightcall" onQueryChange={jest.fn()} />);
    await submit(view);
    // The keyboard still goes — Enter means "done typing" either way — but the
    // rows you asked for are not thrown away for a web search you did not.
    expect(dismiss).toHaveBeenCalled();
    expect(view.getByTestId('music-search-scope-library').props.accessibilityState)
      .toMatchObject({ selected: true });
    expect(view.getByText('Nightcall in my library')).toBeTruthy();
    await waitFor(() => expect(webSearches()).toHaveLength(0), AFTER_DEBOUNCE);
  });

  test('a query too short to search with stays home', async () => {
    const view = await render(<MusicVault query="n" onQueryChange={jest.fn()} />);
    await submit(view);
    // "Keep typing…" over a hidden library is a worse place to be stranded
    // than the library itself.
    expect(view.getByTestId('music-search-scope-library').props.accessibilityState)
      .toMatchObject({ selected: true });
    await waitFor(() => expect(webSearches()).toHaveLength(0), AFTER_DEBOUNCE);
  });

  test('does not jump while the library is still arriving', async () => {
    // Empty because nothing has loaded yet, not because I do not own it.
    mockMusicPlayer.loading = true;
    try {
      const view = await render(<MusicVault query={MISS} onQueryChange={jest.fn()} />);
      await submit(view);
      expect(view.getByTestId('music-search-scope-library').props.accessibilityState)
        .toMatchObject({ selected: true });
      await waitFor(() => expect(webSearches()).toHaveLength(0), AFTER_DEBOUNCE);
    } finally {
      mockMusicPlayer.loading = false;
    }
  });
});

describe('previewing and downloading a result', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockStore.clear();
    __resetForTests();
    mockMusicPlayer.activeTrack = null;
    mockApi.get.mockImplementation(() => Promise.resolve({ success: true, results: [RESULT] }));
    mockApi.post.mockImplementation(() => Promise.resolve({ success: true, id: 'job_1' }));
  });

  test('tapping a result plays it THROUGH THE POND, as a queue of one', async () => {
    const view = await searchingTheWeb();
    await waitFor(() => expect(view.getByText('Kavinsky - Nightcall')).toBeTruthy(), AFTER_DEBOUNCE);
    await fireEvent.press(view.getByLabelText('Preview Kavinsky - Nightcall'));

    expect(mockPlayRows).toHaveBeenCalledTimes(1);
    const [rows, startId] = mockPlayRows.mock.calls[0];
    expect(startId).toBe('yt:MV_3Dpw-BRY');
    // A queue of one: skip must not walk out of a preview into my library.
    expect(rows).toHaveLength(1);
    // Never a googlevideo URL — that one is bound to the pond's IP.
    expect(rows[0].rawUrl).toBe('http://pond.local/api/music/web/preview/MV_3Dpw-BRY?token=abc.def');
    // And nothing was downloaded by listening.
    expect(mockApi.post).not.toHaveBeenCalled();
  });

  test('the transport bar names the preview, with skip off both ends', async () => {
    // The player is already reporting the preview as the active track — the
    // bar's condition is "the playing id is the previewed row", and the tap
    // below is what supplies the other half of it.
    mockMusicPlayer.activeTrack = { mediaId: 'yt:MV_3Dpw-BRY', title: 'Kavinsky - Nightcall' };
    mockMusicPlayer.isPlaying = true;
    try {
      const view = await searchingTheWeb();
      await waitFor(() => expect(view.getByText('Kavinsky - Nightcall')).toBeTruthy(), AFTER_DEBOUNCE);
      // THE BAR IS ALREADY THERE, and since 2026-11-27 that is the point:
      // a track this page's list has not heard of still has a player, or a
      // song somebody shared with you would play with no widget at all.
      // What it does not have yet is this page's knowledge — so the skip
      // keys are live, because nothing has told it the queue is one long.
      expect(view.getByLabelText('Pause')).toBeTruthy();
      expect(view.getByLabelText('Previous track').props.accessibilityState)
        .toMatchObject({ disabled: false });

      await fireEvent.press(view.getByLabelText('Preview Kavinsky - Nightcall'));

      // …so now the page has a pause button for it, not just the lock screen.
      await waitFor(() => expect(view.getByLabelText('Pause')).toBeTruthy());
      // Skip walks the QUEUE, and a preview's queue is one track long.
      expect(view.getByLabelText('Previous track').props.accessibilityState)
        .toMatchObject({ disabled: true });
      expect(view.getByLabelText('Next track').props.accessibilityState)
        .toMatchObject({ disabled: true });
    } finally {
      mockMusicPlayer.isPlaying = false;
    }
  });

  /**
   * The pond spends seconds resolving a YouTube video to a signed audio URL
   * before a byte can play. That wait used to be indistinguishable from a tap
   * that did nothing, so people pressed play again - which cancels the wait
   * and starts it over. These pin that it is now said out loud.
   */
  describe('while the pond is still finding the audio', () => {
    test('the tapped row says so, in place of its channel line', async () => {
      mockMusicPlayer.activeTrack = { mediaId: 'yt:MV_3Dpw-BRY' };
      mockMusicPlayer.preparing = true;
      mockMusicPlayer.preparingPct = 42;
      const view = await searchingTheWeb();
      await waitFor(() => expect(view.getByText('Kavinsky - Nightcall')).toBeTruthy(), AFTER_DEBOUNCE);
      // With how far along it is: a bare spinner says "something is
      // happening", a number says whether it is worth waiting out.
      // getAllByText: the ROW says this and so does the now-playing bar,
      // and that is deliberate — the vault builds the sentence once so one
      // wait cannot read as two different numbers on the same screen. The
      // row's own label on the next line is what pins it to the row.
      expect(view.getAllByText('Finding the audio... 42%').length).toBeGreaterThan(0);
      expect(view.getByLabelText('Finding the audio... 42% for Kavinsky - Nightcall')).toBeTruthy();
    });

    test('the ring in the row is filled to the same number', async () => {
      mockMusicPlayer.activeTrack = { mediaId: 'yt:MV_3Dpw-BRY' };
      mockMusicPlayer.preparing = true;
      mockMusicPlayer.preparingPct = 42;
      const view = await searchingTheWeb();
      await waitFor(() => expect(view.getByText('Kavinsky - Nightcall')).toBeTruthy(), AFTER_DEBOUNCE);
      const [ring] = view.getAllByRole('progressbar');
      expect(ring.props.accessibilityValue).toMatchObject({ min: 0, max: 100, now: 42 });
    });

    test('the transport bar says it where the play button is', async () => {
      mockMusicPlayer.activeTrack = { mediaId: 'yt:MV_3Dpw-BRY' };
      mockMusicPlayer.preparing = true;
      mockMusicPlayer.preparingPct = 42;
      const view = await searchingTheWeb();
      await waitFor(() => expect(view.getByText('Kavinsky - Nightcall')).toBeTruthy(), AFTER_DEBOUNCE);
      // Pressed by its waiting label: the row renames itself the moment it
      // starts waiting, which is the point of the test above.
      await fireEvent.press(view.getByLabelText('Finding the audio... 42% for Kavinsky - Nightcall'));
      // The bar's play control reads as busy rather than as an idle Play that
      // was just pressed and ignored - and carries the SAME number as the row,
      // because it is the same wait.
      await waitFor(() => expect(view.getByLabelText('Finding the audio... 42%')).toBeTruthy());
      expect(view.queryByLabelText('Play')).toBeNull();
    });

    test('a row that is NOT the one waiting keeps its channel line', async () => {
      // Another track entirely is loading; this row must not borrow its state.
      mockMusicPlayer.activeTrack = { mediaId: 'yt:SOMETHINGELSE' };
      mockMusicPlayer.preparing = true;
      const view = await searchingTheWeb();
      await waitFor(() => expect(view.getByText('Kavinsky - Nightcall')).toBeTruthy(), AFTER_DEBOUNCE);
      expect(outsideTheBar(view, /Finding the audio/)).toHaveLength(0);
      expect(view.getByLabelText('Preview Kavinsky - Nightcall')).toBeTruthy();
    });

    /**
     * …and when it never finds it. Reported 2026-11-12: a preview that
     * produced no bytes sat on "Finding the audio... 69%" indefinitely,
     * because 69 is the cap on the estimated half and the measured half never
     * started. A frozen number reads as an app that has stopped noticing.
     */
    describe('and when it has been looking too long', () => {
      const stalled = () => {
        mockMusicPlayer.activeTrack = { mediaId: 'yt:MV_3Dpw-BRY' };
        mockMusicPlayer.preparing = true;
        mockMusicPlayer.preparingPct = 69;
        mockMusicPlayer.preparingStalled = true;
      };

      test('the row drops the frozen number and names the way out', async () => {
        stalled();
        const view = await searchingTheWeb();
        await waitFor(() => expect(view.getByText('Kavinsky - Nightcall')).toBeTruthy(), AFTER_DEBOUNCE);
        // The ROW says it — and so does the bar, which is the same sentence
        // built once (see `outsideTheBar`).
        expect(outsideTheBar(view, 'Still finding the audio - tap to try again'))
          .toHaveLength(1);
        // The number is GONE, not appended to. It is the part that was lying.
        expect(outsideTheBar(view, /69%/)).toHaveLength(0);
      });

      test('and the tap it asks for is the row itself', async () => {
        stalled();
        const view = await searchingTheWeb();
        await waitFor(() => expect(view.getByText('Kavinsky - Nightcall')).toBeTruthy(), AFTER_DEBOUNCE);
        const row = view.getByLabelText('Still finding the audio for Kavinsky - Nightcall, tap to try again');
        await fireEvent.press(row);
        // Pressed it, and it previews again — the control was always there,
        // nothing had ever said so.
        expect(mockPlayRows).toHaveBeenCalled();
      });

      test('the ring goes, because it has nothing left to report', async () => {
        stalled();
        const view = await searchingTheWeb();
        await waitFor(() => expect(view.getByText('Kavinsky - Nightcall')).toBeTruthy(), AFTER_DEBOUNCE);
        // A progress ring stuck at 69 beside the words "tap to try again" is
        // two different claims about one wait.
        expect(view.queryAllByRole('progressbar')).toHaveLength(0);
      });

      test('the transport bar agrees, and its play key is a play key again', async () => {
        stalled();
        const view = await searchingTheWeb();
        await waitFor(() => expect(view.getByText('Kavinsky - Nightcall')).toBeTruthy(), AFTER_DEBOUNCE);
        await fireEvent.press(
          view.getByLabelText('Still finding the audio for Kavinsky - Nightcall, tap to try again'),
        );
        await waitFor(() => expect(view.getByLabelText('Still finding the audio - tap to try again')).toBeTruthy());
      });
    });

    test('once it plays, the wait is gone', async () => {
      mockMusicPlayer.activeTrack = { mediaId: 'yt:MV_3Dpw-BRY' };
      mockMusicPlayer.preparing = false;
      mockMusicPlayer.isPlaying = true;
      try {
        const view = await searchingTheWeb();
        await waitFor(() => expect(view.getByText('Kavinsky - Nightcall')).toBeTruthy(), AFTER_DEBOUNCE);
        expect(view.queryByText(/Finding the audio/)).toBeNull();
      } finally {
        mockMusicPlayer.isPlaying = false;
      }
    });
  });

  test('the download key sends the watch link to the queue, then becomes a receipt', async () => {
    const view = await searchingTheWeb();
    await waitFor(() => expect(view.getByText('Kavinsky - Nightcall')).toBeTruthy(), AFTER_DEBOUNCE);
    await fireEvent.press(view.getByLabelText('Download Kavinsky - Nightcall'));

    expect(mockApi.post).toHaveBeenCalledWith('/downloads', {
      url: 'https://www.youtube.com/watch?v=MV_3Dpw-BRY',
      outputKind: 'audio',
    });
    // Enqueuing twice is two copies in the library, and the second tap is the
    // one you make while wondering whether the first worked.
    await waitFor(() => expect(view.queryByLabelText('Download Kavinsky - Nightcall')).toBeNull());
    expect(view.getByLabelText('Kavinsky - Nightcall is downloading')).toBeTruthy();
    // Downloading is not listening.
    expect(mockPlayRows).not.toHaveBeenCalled();
  });

  test('a refused download says so and offers the key back', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    mockApi.post.mockImplementation(() => Promise.reject(new Error(
      'API 400 on POST /downloads — {"success":false,"error":"Only http(s) URLs"}',
    )));
    const view = await searchingTheWeb();
    await waitFor(() => expect(view.getByText('Kavinsky - Nightcall')).toBeTruthy(), AFTER_DEBOUNCE);
    await fireEvent.press(view.getByLabelText('Download Kavinsky - Nightcall'));

    await waitFor(() => expect(alert).toHaveBeenCalledWith(
      'Could not start that download',
      'Only http(s) URLs',
    ));
    await waitFor(() => expect(view.getByLabelText('Retry downloading Kavinsky - Nightcall')).toBeTruthy());
    alert.mockRestore();
  });
});

/**
 * The loading state, which exists to stop the list moving.
 *
 * The rule: between "I have typed enough to search" and "the results are
 * here", the list must never be a blank space that later fills. It is either
 * placeholder rows (the first search) or the previous results (every search
 * after that) — both the same shape as what arrives.
 */
describe('waiting for results', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockStore.clear();
    __resetForTests();
    mockMusicPlayer.activeTrack = null;
    mockApi.post.mockImplementation(() => Promise.resolve({ success: true, id: 'job_1' }));
  });

  test('the first search shows placeholder rows, not an empty page', async () => {
    // A search that never settles, so the loading frame can be inspected.
    mockApi.get.mockImplementation((path) => (
      String(path).startsWith('/music/web/search')
        ? new Promise(() => {})
        : Promise.resolve({ success: true, results: [] })
    ));
    const view = await searchingTheWeb();
    await waitFor(() => expect(view.getByTestId('music-web-skeleton')).toBeTruthy(), AFTER_DEBOUNCE);
  });

  test('the placeholders give way to the results and leave nothing behind', async () => {
    mockApi.get.mockImplementation(() => Promise.resolve({ success: true, results: [RESULT] }));
    const view = await searchingTheWeb();
    await waitFor(() => expect(view.getByText('Kavinsky - Nightcall')).toBeTruthy(), AFTER_DEBOUNCE);
    expect(view.queryByTestId('music-web-skeleton')).toBeNull();
  });

  test('a FINISHED search with no hits shows no placeholders — the status line says it', async () => {
    mockApi.get.mockImplementation(() => Promise.resolve({ success: true, results: [] }));
    const view = await searchingTheWeb();
    await waitFor(() => expect(view.getByText(/Nothing on YouTube/)).toBeTruthy(), AFTER_DEBOUNCE);
    expect(view.queryByTestId('music-web-skeleton')).toBeNull();
  });

  test('the status line is ONE line, so the list cannot shift when it changes', async () => {
    mockApi.get.mockImplementation(() => Promise.resolve({ success: true, results: [RESULT] }));
    const view = await searchingTheWeb();
    const status = await waitFor(() => view.getByText('1 result on YouTube'), AFTER_DEBOUNCE);
    expect(status.props.numberOfLines).toBe(1);
  });
});

/**
 * The 404 that was blamed on the server.
 *
 * getBaseUrl() is `<origin>/api` and every api.* call appends to it, so a path
 * written as `/api/music/web/search` is fetched from
 * `/api/api/music/web/search`. That 404s — and 404 is the ONE status this
 * feature reads as "this pond predates the feature", so all three calls failed
 * with a message blaming a deploy that was already live and verified.
 *
 * It shipped green because the mock's getBaseUrl() did not end in `/api`. It
 * does now, and these pin the rule from both ends.
 */
describe('paths are relative to /api, never prefixed with it', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockStore.clear();
    __resetForTests();
    mockMusicPlayer.activeTrack = null;
    mockApi.get.mockImplementation(() => Promise.resolve({ success: true, results: [RESULT] }));
    mockApi.post.mockImplementation(() => Promise.resolve({ success: true, id: 'job_1' }));
  });

  test('NO call this screen makes starts with /api', async () => {
    const view = await searchingTheWeb();
    await waitFor(() => expect(view.getByText('Kavinsky - Nightcall')).toBeTruthy(), AFTER_DEBOUNCE);
    await fireEvent.press(view.getByLabelText('Download Kavinsky - Nightcall'));
    await waitFor(() => expect(mockApi.post).toHaveBeenCalled());

    const paths = [...mockApi.get.mock.calls, ...mockApi.post.mock.calls].map(([p]) => String(p));
    expect(paths.length).toBeGreaterThan(0);
    const doubled = paths.filter((p) => p.startsWith('/api/'));
    expect(doubled).toEqual([]);
  });

  test('a preview URL is joined to the ORIGIN, so /api appears exactly once', () => {
    // Called with the API base the real caller holds — the trap, directly.
    const row = webPreviewRow(RESULT, 'http://pond.local/api');
    expect(row.rawUrl).toBe('http://pond.local/api/music/web/preview/MV_3Dpw-BRY?token=abc.def');
    expect(row.rawUrl).not.toContain('/api/api/');
  });

  test('pondOrigin strips the API base however it is handed over', () => {
    expect(pondOrigin('http://pond.local/api')).toBe('http://pond.local');
    expect(pondOrigin('http://pond.local/api/')).toBe('http://pond.local');
    expect(pondOrigin('http://pond.local')).toBe('http://pond.local');
    expect(pondOrigin('')).toBe('');
  });
});
