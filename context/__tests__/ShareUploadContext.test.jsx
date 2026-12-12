import React from 'react';
import { Text } from 'react-native';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import ShareUploadToast from '../../components/ShareUploadToast';
import ShareTargetScreen from '../../screens/ShareTargetScreen';
import { ShareUploadProvider, useShareUpload } from '../ShareUploadContext';

const mockApiGet = jest.fn();
const mockApiPost = jest.fn();
const mockGetInfoAsync = jest.fn();
const mockMakeDirectoryAsync = jest.fn();
const mockCopyAsync = jest.fn();
const mockDeleteAsync = jest.fn();
const mockReadAsStringAsync = jest.fn();
const mockWriteAsStringAsync = jest.fn();
const mockReadDirectoryAsync = jest.fn();
const mockGetFreeDiskStorageAsync = jest.fn();
const mockStreamMultipartUpload = jest.fn();
const mockChunkedUpload = jest.fn();
const mockNotifyHaptic = jest.fn();
const mockImpactHaptic = jest.fn();
const mockRandomUUID = jest.fn();

let latestShareUpload;
let mockAuth;

const mockServer = {
  api: {
    get: mockApiGet,
    post: mockApiPost,
  },
  serverIP: 'https://pond.example',
  isConnected: true,
  getBaseUrl: () => 'https://pond.example/api',
};

jest.mock('../ServerContext', () => ({
  useServer: () => mockServer,
  getApiAuthToken: () => 'token-7',
}));
jest.mock('../AuthContext', () => ({
  useAuth: () => mockAuth,
}));
jest.mock('expo-crypto', () => ({
  randomUUID: () => mockRandomUUID(),
}));
jest.mock('expo-file-system/legacy', () => ({
  cacheDirectory: 'file:///app-cache/',
  EncodingType: { Base64: 'base64' },
  FileSystemUploadType: { MULTIPART: 'multipart' },
  getInfoAsync: (...args) => mockGetInfoAsync(...args),
  makeDirectoryAsync: (...args) => mockMakeDirectoryAsync(...args),
  copyAsync: (...args) => mockCopyAsync(...args),
  deleteAsync: (...args) => mockDeleteAsync(...args),
  readAsStringAsync: (...args) => mockReadAsStringAsync(...args),
  writeAsStringAsync: (...args) => mockWriteAsStringAsync(...args),
  readDirectoryAsync: (...args) => mockReadDirectoryAsync(...args),
  getFreeDiskStorageAsync: (...args) => mockGetFreeDiskStorageAsync(...args),
}));
jest.mock('../../services/streamMultipartUpload', () => ({
  streamMultipartUpload: (...args) => mockStreamMultipartUpload(...args),
}), { virtual: true });
// The real threshold, a stubbed transport: which of the two uploaders a file
// gets is the thing under test, and the line has to be the shipped one.
jest.mock('../../services/chunkedUpload', () => ({
  ...jest.requireActual('../../services/chunkedUpload'),
  chunkedUpload: (...args) => mockChunkedUpload(...args),
}));
jest.mock('@react-native-async-storage/async-storage', () => ({
  getItem: jest.fn().mockResolvedValue(null),
  setItem: jest.fn().mockResolvedValue(undefined),
}));
/**
 * SPREAD, not replaced. A mock that lists only the export the test happens
 * to think about hands every OTHER export back as `undefined`, and the
 * failure lands nowhere near the mock: ShareTargetScreen reads `DARK_THEME`
 * to build the share sheet's own palette, and a bare `{ useTheme }` turned
 * that into "cannot read colors of undefined" inside a render, which this
 * file reported as "the boards never loaded".
 */
jest.mock('../ThemeContext', () => ({
  ...jest.requireActual('../ThemeContext'),
  useTheme: () => ({
    isDark: false,
    theme: {
      colors: {
        background: '#000',
        surface: '#111',
        surfaceElevated: '#181818',
        border: '#333',
        textPrimary: '#fff',
        textSecondary: '#ccc',
        textMuted: '#888',
        primary: '#4f9',
        accentInfo: '#39f',
        accentSuccess: '#4f9',
        accentError: '#f55',
      },
    },
  }),
}));
/**
 * This suite is about what the UPLOADER does with a share, and it asserts on
 * `api.get` / `api.post` call counts to do it. The sheet's link card asks the
 * pond to unfurl the URL, which is two more calls on the same two mocks —
 * `expect(mockApiPost).not.toHaveBeenCalled()` would be answering for a
 * question this file is not asking.
 *
 * Stubbed to its real first frame (nothing known yet), not to a fiction. What
 * the card does once a preview lands is `screens/__tests__/shareLinkPreview`.
 */
jest.mock('../../utils/useLinkPreview', () => ({
  ...jest.requireActual('../../utils/useLinkPreview'),
  __esModule: true,
  default: () => null,
  // BOTH SHAPES. The screen moved to the state-carrying one when the card
  // grew a placeholder, and stubbing only the old name let the real hook
  // run again — its GET ate the `mockResolvedValueOnce` queued for the
  // boards, and its POST showed up as the share this file was asserting
  // had not been sent. Neither failure named the mock.
  useLinkPreviewState: () => ({ preview: null, pending: false }),
}));
jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: ({ children }) => children,
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('react-native-vector-icons/MaterialCommunityIcons', () => 'Icon');
// Same reason as ThemeContext above: the two this file asserts on are
// stubbed, the rest stay real rather than becoming undefined.
jest.mock('../../utils/haptics', () => ({
  ...jest.requireActual('../../utils/haptics'),
  notifyHaptic: (...args) => mockNotifyHaptic(...args),
  impactHaptic: (...args) => mockImpactHaptic(...args),
  tapHaptic: jest.fn(),
}));

function Probe({ withToast = false }) {
  latestShareUpload = useShareUpload();
  return (
    <>
      <Text testID="jobs">{JSON.stringify(latestShareUpload.jobs)}</Text>
      {withToast ? <ShareUploadToast /> : null}
    </>
  );
}

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

const queuedUpload = (jobId) => ({
  status: 202,
  body: JSON.stringify({ success: true, queued: true, jobId }),
});

function audioDestinationOnPress(view) {
  let fiber = view.getByLabelText('Audio - just the sound').unstable_fiber;
  while (fiber) {
    if (typeof fiber.memoizedProps?.onPress === 'function') {
      return fiber.memoizedProps.onPress;
    }
    fiber = fiber.return;
  }
  throw new Error('Expected the Audio destination to expose an onPress handler');
}

/**
 * `pastChooser` — step through the "video / audio / just the link"
 * question, which since 2026-12-12 stands in front of EVERY share that
 * carries a URL ("always prompt first what to download as"). Cancelling is
 * the state most of these tests want: answered with nothing, so no
 * outputKind rides along and the board tap behaves as it always did.
 *
 * The tests that are ABOUT the chooser pass false and press its keys
 * themselves.
 */
async function renderTarget(shareIntent, { boards, pastChooser = true } = {}) {
  mockApiGet.mockResolvedValueOnce({
    boards: boards || [
      { kind: 'album', name: 'Audio', isPinned: true },
      { kind: 'tag', name: 'Recipes', isPinned: true },
    ],
  });
  const onDismiss = jest.fn();
  const view = await render(
    <ShareUploadProvider>
      <ShareTargetScreen shareIntent={shareIntent} onDismiss={onDismiss} />
      <Probe />
    </ShareUploadProvider>
  );
  await waitFor(() => expect(mockApiGet).toHaveBeenCalled());
  if (pastChooser) {
    const cancel = view.queryByTestId('share-choice-cancel');
    if (cancel) await act(async () => { fireEvent.press(cancel); });
  }
  view.onDismiss = onDismiss;
  return view;
}

describe('ShareTargetScreen Audio destination', () => {
  beforeEach(() => {
    latestShareUpload = null;
    mockAuth = {
      isAuthenticated: true,
      token: 'token-7',
      authIdentity: 'sub:account-a',
      authGeneration: 'generation-a',
    };
    jest.clearAllMocks();
    mockRandomUUID
      .mockReturnValueOnce('client-import-1')
      .mockReturnValueOnce('client-import-2')
      .mockReturnValue('client-import-extra');
    mockStreamMultipartUpload.mockReset();
    mockGetInfoAsync.mockResolvedValue({ exists: true });
    mockMakeDirectoryAsync.mockResolvedValue(undefined);
    mockCopyAsync.mockResolvedValue(undefined);
    mockDeleteAsync.mockResolvedValue(undefined);
    mockReadAsStringAsync.mockResolvedValue('base64-image');
    mockWriteAsStringAsync.mockResolvedValue(undefined);
    mockReadDirectoryAsync.mockResolvedValue([]);
    mockGetFreeDiskStorageAsync.mockResolvedValue(10 * 1024 * 1024 * 1024);
  });

  test.each([
    [{ files: [{ path: 'file:///os/song.mp3', fileName: 'song.mp3', mimeType: 'audio/mpeg' }] }],
    [{ files: [{ path: 'file:///os/movie.mov', fileName: 'movie.mov', mimeType: 'video/quicktime' }] }],
  ])('shows one first-class Audio row for a shared media FILE', async (shareIntent) => {
    const view = await renderTarget(shareIntent);

    expect(view.getByText('Just the sound')).toBeTruthy();
    expect(view.getAllByText('Audio')).toHaveLength(1);
  });

  /**
   * A media LINK takes a different road since 2026-12-11. Mark: "if it is a
   * video ask if user wants to save as video or just audio" — so a YouTube
   * share does not reach the sheet at all; it gets the two-half chooser, and
   * the sheet is what is behind it if the question is dismissed.
   *
   * This used to be the third row of the `.each` above, on a fixture of
   * `https://example.com/watch?v=7` that stood for "a link you can rip audio
   * from" back when EVERY link offered Audio.
   */
  test('a LINK is asked about before the sheet is reached', async () => {
    const view = await renderTarget(
      { webUrl: 'https://www.youtube.com/watch?v=7' }, { pastChooser: false },
    );

    view.getByTestId('share-media-choice');
    view.getByText('Video');
    view.getByText('Just the sound');
    view.getByText('Just the link');
    // Three parts is the whole screen — no board picker under it.
    expect(view.queryByText('Send to Turtle')).toBeNull();
  });

  /**
   * ALWAYS, not only for a video host. Mark, 2026-12-12: "always prompt
   * first what to download as". The host list that used to decide this is
   * gone — an article has a right answer now ("Just the link"), and the
   * board picker follows whichever way it is answered.
   */
  test('…for an ARTICLE too, not just a video site', async () => {
    const view = await renderTarget(
      { webUrl: 'https://example.com/an-article' }, { pastChooser: false },
    );
    view.getByTestId('share-media-choice');
  });

  /** A share with no link has nothing to fetch, so nothing to ask. */
  test('…but a text-only share is not asked at all', async () => {
    const view = await renderTarget({ text: 'Remember the pond' }, { pastChooser: false });
    expect(view.queryByTestId('share-media-choice')).toBeNull();
    view.getByText('Send to Turtle');
  });

  test('…and dismissing the question drops to the board picker, not out', async () => {
    const view = await renderTarget(
      { webUrl: 'https://www.youtube.com/watch?v=7' }, { pastChooser: false },
    );

    await act(async () => { fireEvent.press(view.getByTestId('share-choice-cancel')); });

    view.getByText('Send to Turtle');
    expect(view.queryByTestId('share-media-choice')).toBeNull();
    expect(view.onDismiss).not.toHaveBeenCalled();
  });

  test('does not offer any destination that can turn an unsupported file-only share into an empty payload', async () => {
    const view = await renderTarget({
      files: [{ path: 'file:///os/setup.exe', fileName: 'setup.exe', mimeType: 'application/x-msdownload' }],
    });

    expect(view.queryByText('Just the sound')).toBeNull();
    expect(view.queryByText('Audio')).toBeNull();
    expect(view.queryByText('Recipes')).toBeNull();
    expect(view.queryByText('Files')).toBeNull();
    expect(mockApiPost).not.toHaveBeenCalled();
  });

  test('copies an OS media reference into app storage before dismissing the share target', async () => {
    const copy = deferred();
    mockCopyAsync.mockReturnValueOnce(copy.promise);
    mockStreamMultipartUpload.mockResolvedValueOnce(queuedUpload('upload-job-1'));
    const view = await renderTarget({
      files: [{ path: 'file:///os/recording.m4a', fileName: 'recording.m4a', mimeType: 'audio/mp4' }],
    });

    fireEvent.press(view.getByText('Audio'));
    await waitFor(() => expect(mockCopyAsync).toHaveBeenCalledTimes(1));
    expect(view.onDismiss).not.toHaveBeenCalled();

    await act(async () => {
      copy.resolve();
    });
    await waitFor(() => expect(view.onDismiss).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(latestShareUpload.jobs[0]?.status).toBe('queued'));
    await act(async () => {
      latestShareUpload.dismissJob(latestShareUpload.jobs[0].id);
    });
  });

  test('keeps Audio staging single-flight across rapid and post-success presses', async () => {
    const copy = deferred();
    mockCopyAsync.mockReturnValueOnce(copy.promise);
    mockStreamMultipartUpload.mockResolvedValueOnce(queuedUpload('upload-job-single-flight'));
    const view = await renderTarget({
      files: [{ path: 'file:///os/recording.m4a', fileName: 'recording.m4a', mimeType: 'audio/mp4' }],
    });

    await act(() => {
      const onPress = audioDestinationOnPress(view);
      void onPress();
      void onPress();
    });

    await waitFor(() => expect(mockCopyAsync).toHaveBeenCalledTimes(1));
    expect(latestShareUpload.jobs).toHaveLength(1);
    expect(view.onDismiss).not.toHaveBeenCalled();
    expect(view.getByLabelText('Audio - just the sound').props.accessibilityState).toEqual({
      busy: true,
      disabled: true,
    });

    await act(async () => {
      copy.resolve();
    });
    await waitFor(() => expect(latestShareUpload.jobs[0]?.status).toBe('queued'));
    expect(mockStreamMultipartUpload).toHaveBeenCalledTimes(1);
    expect(view.onDismiss).toHaveBeenCalledTimes(1);

    await act(() => {
      void audioDestinationOnPress(view)();
    });

    expect(mockCopyAsync).toHaveBeenCalledTimes(1);
    expect(mockStreamMultipartUpload).toHaveBeenCalledTimes(1);
    expect(latestShareUpload.jobs).toHaveLength(1);
    expect(view.onDismiss).toHaveBeenCalledTimes(1);
    await act(async () => {
      latestShareUpload.jobs.forEach((job) => latestShareUpload.dismissJob(job.id));
    });
  });

  test('re-enables Audio staging after a copy failure so the user can retry', async () => {
    const firstCopy = deferred();
    const retryUpload = deferred();
    mockCopyAsync
      .mockReturnValueOnce(firstCopy.promise)
      .mockResolvedValueOnce(undefined);
    mockStreamMultipartUpload.mockReturnValueOnce(retryUpload.promise);
    const view = await renderTarget({
      files: [{ path: 'file:///os/retry.m4a', fileName: 'retry.m4a', mimeType: 'audio/mp4' }],
    });

    fireEvent.press(view.getByText('Just the sound'));
    await waitFor(() => expect(mockCopyAsync).toHaveBeenCalledTimes(1));

    await act(async () => {
      firstCopy.reject(new Error('copy failed'));
    });
    await waitFor(() =>
      expect(view.getByLabelText('Audio - just the sound').props.accessibilityState).toEqual({
        busy: false,
        disabled: false,
      })
    );
    expect(view.onDismiss).not.toHaveBeenCalled();

    fireEvent.press(view.getByText('Just the sound'));
    await waitFor(() => expect(view.onDismiss).toHaveBeenCalledTimes(1));
    expect(mockCopyAsync).toHaveBeenCalledTimes(2);
    expect(mockStreamMultipartUpload).toHaveBeenCalledTimes(1);
    await act(async () => {
      retryUpload.resolve(queuedUpload('upload-job-after-retry'));
    });
    await waitFor(() =>
      expect(latestShareUpload.jobs.some((job) => job.status === 'queued')).toBe(true)
    );
    await act(async () => {
      latestShareUpload.jobs.forEach((job) => latestShareUpload.dismissJob(job.id));
    });
  });

  test('ignores late Audio staging completion after the share target unmounts', async () => {
    const copy = deferred();
    mockCopyAsync.mockReturnValueOnce(copy.promise);
    mockStreamMultipartUpload.mockReturnValueOnce(new Promise(() => {}));
    const view = await renderTarget({
      files: [{ path: 'file:///os/late.m4a', fileName: 'late.m4a', mimeType: 'audio/mp4' }],
    });

    fireEvent.press(view.getByText('Just the sound'));
    await waitFor(() => expect(mockCopyAsync).toHaveBeenCalledTimes(1));
    await view.rerender(
      <ShareUploadProvider>
        <Probe />
      </ShareUploadProvider>
    );

    await act(async () => {
      copy.resolve();
    });

    expect(view.onDismiss).not.toHaveBeenCalled();
    expect(mockNotifyHaptic).not.toHaveBeenCalledWith('success');
  });

  /**
   * ── THE ANSWER, THEN THE DESTINATION ─────────────────────────────────
   *
   * Mark, 2026-12-12: "show option of whether user wants to save as audio,
   * video or add inbox … then follow it through with picking the board to
   * save it under."
   *
   * Until then, pressing Audio posted the share on the spot with the
   * "Audio" album — so the destination was decided for you. Now the answer
   * is recorded, the board picker follows, and the two leave together:
   * the chosen board, plus `outputKind` saying what to do with the link.
   *
   * The URL here is a media HOST with no media extension, which is what
   * makes the sheet ask the question at all.
   */
  const MEDIA_URL = 'https://www.youtube.com/not-media-by-extension';

  test('choosing Audio does NOT send — it waits for a board', async () => {
    const view = await renderTarget({ webUrl: MEDIA_URL }, { pastChooser: false });
    fireEvent.press(view.getByTestId('share-choose-audio'));

    // The sheet is still up, nothing has been posted, nothing dismissed.
    await waitFor(() => view.getByText('Recipes'));
    expect(mockApiPost).not.toHaveBeenCalled();
    expect(view.onDismiss).not.toHaveBeenCalled();
  });

  test('…and the board tap carries the answer out with it', async () => {
    const pending = deferred();
    mockApiPost.mockReturnValueOnce(pending.promise);
    const view = await renderTarget({ webUrl: MEDIA_URL }, { pastChooser: false });

    fireEvent.press(view.getByTestId('share-choose-audio'));
    await waitFor(() => view.getByText('Recipes'));
    fireEvent.press(view.getByText('Recipes'));

    await waitFor(() =>
      expect(mockApiPost).toHaveBeenCalledWith('/share', {
        // THE BOARD THE USER PICKED, not the Audio album.
        board: { kind: 'tag', name: 'Recipes' },
        payload: { text: undefined, url: MEDIA_URL },
        channel: expect.stringMatching(/^(ios|android)-share$/),
        // …and what to do with it, said separately. The server reads this
        // instead of inferring the action from the board's name.
        outputKind: 'audio',
      })
    );
    expect(view.onDismiss).toHaveBeenCalledTimes(1);

    await act(async () => {
      pending.resolve({ success: true, downloadJobId: 'download-job-1' });
    });
    await waitFor(() => expect(latestShareUpload.jobs[0]?.status).toBe('success'));
    await act(async () => {
      latestShareUpload.dismissJob(latestShareUpload.jobs[0].id);
    });
  });

  test('cancelling the question sends no outputKind at all', async () => {
    // Answered with nothing: the link is filed on the board as a note, and
    // the pond must not be told to fetch anything.
    const pending = deferred();
    mockApiPost.mockReturnValueOnce(pending.promise);
    const view = await renderTarget({ webUrl: MEDIA_URL }, { pastChooser: false });

    fireEvent.press(view.getByTestId('share-choice-cancel'));
    await waitFor(() => view.getByText('Recipes'));
    fireEvent.press(view.getByText('Recipes'));

    await waitFor(() => expect(mockApiPost).toHaveBeenCalled());
    const [, body] = mockApiPost.mock.calls[0];
    expect(body).not.toHaveProperty('outputKind');

    await act(async () => { pending.resolve({ success: true }); });
    await waitFor(() => expect(latestShareUpload.jobs[0]?.status).toBe('success'));
    await act(async () => {
      latestShareUpload.dismissJob(latestShareUpload.jobs[0].id);
    });
  });
});

/**
 * Creating a board from the share sheet. The name comes from the search box;
 * WHICH KIND of board gets made depends on what is being filed, and that is the
 * part worth pinning down:
 *
 *   photos  → an album, because the photo vault lists albums (and only
 *             registered ones). A tag board tagged the photos with a name the
 *             vault would never show, so the board vanished the moment it was
 *             made.
 *   words   → a tag, because the note a text/link share writes is only written
 *             for a tag board; an album would drop the caption.
 */
describe('ShareTargetScreen creating a new board', () => {
  beforeEach(() => {
    latestShareUpload = null;
    mockAuth = {
      isAuthenticated: true,
      token: 'token-7',
      authIdentity: 'sub:account-a',
      authGeneration: 'generation-a',
    };
    jest.clearAllMocks();
    mockRandomUUID.mockReturnValue('client-import-new-board');
    mockStreamMultipartUpload.mockReset();
    // The image path demands the persisted-row echo, not just success.
    mockStreamMultipartUpload.mockResolvedValue({
      status: 200,
      body: JSON.stringify({ success: true, mediaIds: ['media-1'] }),
    });
    mockGetInfoAsync.mockResolvedValue({ exists: true });
    mockMakeDirectoryAsync.mockResolvedValue(undefined);
    mockCopyAsync.mockResolvedValue(undefined);
    mockDeleteAsync.mockResolvedValue(undefined);
    mockReadAsStringAsync.mockResolvedValue('base64-image');
    mockWriteAsStringAsync.mockResolvedValue(undefined);
    mockReadDirectoryAsync.mockResolvedValue([]);
    mockGetFreeDiskStorageAsync.mockResolvedValue(10 * 1024 * 1024 * 1024);
  });

  const photo = { path: 'file:///os/wall.png', fileName: 'wall.png', mimeType: 'image/png' };

  const nameANewBoard = async (view, name) => {
    await act(async () => {
      fireEvent.changeText(view.getByPlaceholderText('Search boards, or type a new name'), name);
    });
    fireEvent.press(view.getByTestId('share-create-board'));
  };

  /** The board the multipart image upload actually carried. */
  const uploadedBoard = () => {
    const call = mockStreamMultipartUpload.mock.calls.at(-1);
    return JSON.parse(call[0].parameters.board);
  };

  test('a photo share makes the new board an ALBUM', async () => {
    const view = await renderTarget({ files: [photo] });

    await nameANewBoard(view, 'Cabin build');

    await waitFor(() => expect(mockStreamMultipartUpload).toHaveBeenCalled());
    expect(uploadedBoard()).toEqual({ kind: 'album', name: 'Cabin build', create: true });
    expect(view.onDismiss).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(latestShareUpload.jobs[0]?.status).toBe('success'));
    await act(async () => { latestShareUpload.dismissJob(latestShareUpload.jobs[0].id); });
  });

  /**
   * It used to say "New album · the photo lands here", and the test used to
   * be called "the row says it is making an album, not a board".
   *
   * Mark, 2026-12-11: "would it be hard to unify the two even if it is just
   * by naming so that every album is also a board … but not every board is
   * an album just because these correspond to the media type they have".
   *
   * So the word went and the USEFUL half stayed. What it will turn out to be
   * is a fact about what you put in it; where the photo lands is the thing
   * somebody needs to read before tapping. The KIND underneath is unchanged
   * and still 'album' — see the test below, which is the one that would
   * catch a rename quietly moving where a share goes.
   */
  test('the row says a board is being made, and where the photo will land', async () => {
    const view = await renderTarget({ files: [photo] });

    await act(async () => {
      fireEvent.changeText(view.getByPlaceholderText('Search boards, or type a new name'), 'Cabin build');
    });

    expect(view.getByText('New board · the photo lands here')).toBeTruthy();
    expect(view.queryByText(/New album/)).toBeNull();
  });

  test('a photo shared WITH a caption still makes a tag, so the caption is kept', async () => {
    const view = await renderTarget({ files: [photo], text: 'the south wall, framed' });

    await nameANewBoard(view, 'Cabin build');

    await waitFor(() => expect(mockStreamMultipartUpload).toHaveBeenCalled());
    expect(uploadedBoard()).toEqual({ kind: 'tag', name: 'Cabin build', create: true });
    await waitFor(() => expect(latestShareUpload.jobs[0]?.status).toBe('success'));
    await act(async () => { latestShareUpload.dismissJob(latestShareUpload.jobs[0].id); });
  });

  test('a link share makes a tag', async () => {
    mockApiPost.mockResolvedValue({ success: true });
    const view = await renderTarget({ webUrl: 'https://example.com/an-article' });

    await nameANewBoard(view, 'Winter reading');

    await waitFor(() => expect(mockApiPost).toHaveBeenCalledWith('/share', expect.objectContaining({
      board: { kind: 'tag', name: 'Winter reading', create: true },
    })));
    await act(async () => { latestShareUpload.dismissJob(latestShareUpload.jobs[0].id); });
  });
});

describe('ShareTargetScreen one row per board name', () => {
  beforeEach(() => {
    latestShareUpload = null;
    mockAuth = {
      isAuthenticated: true,
      token: 'token-7',
      authIdentity: 'sub:account-a',
      authGeneration: 'generation-a',
    };
    jest.clearAllMocks();
    mockRandomUUID.mockReturnValue('client-import-merged');
    mockStreamMultipartUpload.mockReset();
    mockStreamMultipartUpload.mockResolvedValue({
      status: 200,
      body: JSON.stringify({ success: true, mediaIds: ['media-1'] }),
    });
    mockGetInfoAsync.mockResolvedValue({ exists: true });
    mockMakeDirectoryAsync.mockResolvedValue(undefined);
    mockCopyAsync.mockResolvedValue(undefined);
    mockDeleteAsync.mockResolvedValue(undefined);
    mockReadAsStringAsync.mockResolvedValue('base64-image');
    mockWriteAsStringAsync.mockResolvedValue(undefined);
    mockReadDirectoryAsync.mockResolvedValue([]);
    mockGetFreeDiskStorageAsync.mockResolvedValue(10 * 1024 * 1024 * 1024);
  });

  const boards = [
    { kind: 'project', name: 'Turtle App', isPinned: true },
    { kind: 'tag', name: 'Turtle App', isPinned: true },
    { kind: 'album', name: 'Turtle App', isPinned: true },
  ];

  test('a link shows the name once and files once, as a note-making kind', async () => {
    mockApiPost.mockResolvedValue({ success: true });
    const view = await renderTarget({ webUrl: 'https://example.com/a' }, { boards });

    expect(view.getAllByLabelText('Turtle App')).toHaveLength(1);
    fireEvent.press(view.getByLabelText('Turtle App'));

    await waitFor(() => expect(mockApiPost).toHaveBeenCalledWith('/share', expect.objectContaining({
      board: { kind: 'project', name: 'Turtle App' },
    })));
    expect(mockApiPost.mock.calls.filter((c) => c[0] === '/share')).toHaveLength(1);
    await act(async () => { latestShareUpload.dismissJob(latestShareUpload.jobs[0].id); });
  });

  test('a photo uploads once, under the album kind', async () => {
    const view = await renderTarget({ files: [{ path: 'file:///os/a.png', fileName: 'a.png', mimeType: 'image/png' }] }, { boards });

    fireEvent.press(view.getByLabelText('Turtle App'));

    await waitFor(() => expect(mockStreamMultipartUpload).toHaveBeenCalledTimes(1));
    expect(JSON.parse(mockStreamMultipartUpload.mock.calls[0][0].parameters.board))
      .toEqual({ kind: 'album', name: 'Turtle App' });
    await waitFor(() => expect(latestShareUpload.jobs[0]?.status).toBe('success'));
    await act(async () => { latestShareUpload.dismissJob(latestShareUpload.jobs[0].id); });
  });
});

describe('ShareUploadProvider audio imports', () => {
  beforeEach(() => {
    latestShareUpload = null;
    mockAuth = {
      isAuthenticated: true,
      token: 'token-7',
      authIdentity: 'sub:account-a',
      authGeneration: 'generation-a',
    };
    jest.clearAllMocks();
    mockRandomUUID
      .mockReturnValueOnce('client-import-1')
      .mockReturnValueOnce('client-import-2')
      .mockReturnValue('client-import-extra');
    mockStreamMultipartUpload.mockReset();
    mockGetInfoAsync.mockResolvedValue({ exists: true });
    mockMakeDirectoryAsync.mockResolvedValue(undefined);
    mockCopyAsync.mockResolvedValue(undefined);
    mockDeleteAsync.mockResolvedValue(undefined);
    mockWriteAsStringAsync.mockResolvedValue(undefined);
    mockReadDirectoryAsync.mockResolvedValue([]);
    mockGetFreeDiskStorageAsync.mockResolvedValue(10 * 1024 * 1024 * 1024);
  });

  test('streams supported audio and video files sequentially with exact Audio multipart parameters', async () => {
    const firstUpload = deferred();
    mockStreamMultipartUpload
      .mockReturnValueOnce(firstUpload.promise)
      .mockResolvedValueOnce(queuedUpload('upload-job-2'));
    const view = await render(
      <ShareUploadProvider>
        <Probe withToast />
      </ShareUploadProvider>
    );
    const files = [
      { path: 'file:///os/song.m4a', fileName: 'song.m4a', mimeType: 'audio/mp4' },
      { path: 'file:///os/clip.mp4', fileName: 'clip.mp4', mimeType: 'video/mp4' },
      { path: 'file:///os/notes.pdf', fileName: 'notes.pdf', mimeType: 'application/pdf' },
    ];

    let id;
    await act(async () => {
      id = await latestShareUpload.enqueueAudioShare({ mediaFiles: files });
    });

    expect(mockCopyAsync).toHaveBeenCalledTimes(2);
    expect(mockStreamMultipartUpload).toHaveBeenCalledTimes(1);
    expect(view.getByText('Sending to Music Vault…')).toBeTruthy();
    expect(view.getByText('0/2 files')).toBeTruthy();
    expect(mockStreamMultipartUpload).toHaveBeenNthCalledWith(1, {
      url: 'https://pond.example/api/media/upload',
      fileUri: expect.stringMatching(/^file:\/\/\/app-cache\/TurtleShareUploads\//),
      mimeType: 'audio/mp4',
      parameters: {
        outputKind: 'audio',
        album: 'Audio',
        tags: '["Audio"]',
        originalName: 'song.m4a',
        clientImportId: 'client-import-1',
      },
      token: 'token-7',
      label: 'song.m4a',
      onProgress: expect.any(Function),
      signal: expect.any(Object),
    });

    await act(async () => {
      firstUpload.resolve(queuedUpload('upload-job-1'));
    });
    await waitFor(() => expect(mockStreamMultipartUpload).toHaveBeenCalledTimes(2));
    expect(mockStreamMultipartUpload).toHaveBeenNthCalledWith(2, {
      url: 'https://pond.example/api/media/upload',
      fileUri: expect.stringMatching(/^file:\/\/\/app-cache\/TurtleShareUploads\//),
      mimeType: 'video/mp4',
      parameters: {
        outputKind: 'audio',
        album: 'Audio',
        tags: '["Audio"]',
        originalName: 'clip.mp4',
        clientImportId: 'client-import-2',
      },
      token: 'token-7',
      label: 'clip.mp4',
      onProgress: expect.any(Function),
      signal: expect.any(Object),
    });
    await waitFor(() =>
      expect(latestShareUpload.jobs.find((job) => job.id === id)).toEqual(
        expect.objectContaining({ status: 'queued', done: 2, total: 2 })
      )
    );
    await act(async () => {
      latestShareUpload.dismissJob(id);
    });
  });

  test('retains app-owned copies after failure and reuses them on retry', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    mockStreamMultipartUpload
      .mockResolvedValueOnce({
        status: 202,
        body: JSON.stringify({ success: true, queued: true }),
      })
      .mockResolvedValueOnce(queuedUpload('upload-job-retry'));
    await render(
      <ShareUploadProvider>
        <Probe />
      </ShareUploadProvider>
    );
    const mediaFile = {
      path: 'file:///os/interview.wav',
      fileName: 'interview.wav',
      mimeType: 'audio/wav',
    };

    let id;
    await act(async () => {
      id = await latestShareUpload.enqueueAudioShare({ mediaFiles: [mediaFile] });
    });
    await waitFor(() =>
      expect(latestShareUpload.jobs.find((job) => job.id === id)?.status).toBe('error')
    );
    const retainedUri = mockStreamMultipartUpload.mock.calls[0][0].fileUri;
    expect(mockDeleteAsync).not.toHaveBeenCalledWith(retainedUri, expect.anything());

    await act(async () => {
      latestShareUpload.retryJob(id);
    });
    await waitFor(() => expect(mockStreamMultipartUpload).toHaveBeenCalledTimes(2));
    expect(mockStreamMultipartUpload.mock.calls[1][0].fileUri).toBe(retainedUri);
    expect(mockStreamMultipartUpload.mock.calls[1][0].parameters.clientImportId).toBe(
      mockStreamMultipartUpload.mock.calls[0][0].parameters.clientImportId
    );
    expect(mockCopyAsync).toHaveBeenCalledTimes(1);
    await waitFor(() =>
      expect(latestShareUpload.jobs.find((job) => job.id === id)?.status).toBe('queued')
    );
    await act(async () => {
      latestShareUpload.dismissJob(id);
    });
    warn.mockRestore();
  });

  test('aborts Account A transport and clears it instead of using Account B token', async () => {
    const upload = deferred();
    mockStreamMultipartUpload.mockReturnValueOnce(upload.promise);
    const view = await render(
      <ShareUploadProvider>
        <Probe />
      </ShareUploadProvider>
    );

    await act(async () => {
      await latestShareUpload.enqueueAudioShare({
        mediaFiles: [
          { path: 'file:///os/song.mp3', fileName: 'song.mp3', mimeType: 'audio/mpeg' },
        ],
      });
    });
    await waitFor(() => expect(mockStreamMultipartUpload).toHaveBeenCalledTimes(1));
    const accountAUpload = mockStreamMultipartUpload.mock.calls[0][0];
    expect(accountAUpload.token).toBe('token-7');

    mockAuth = {
      isAuthenticated: true,
      token: 'token-b',
      authIdentity: 'sub:account-b',
      authGeneration: 'generation-b',
    };
    await view.rerender(
      <ShareUploadProvider>
        <Probe />
      </ShareUploadProvider>
    );

    await waitFor(() => expect(latestShareUpload.jobs).toEqual([]));
    expect(accountAUpload.signal.aborted).toBe(true);

    await act(async () => {
      upload.resolve(queuedUpload('late-account-a-job'));
    });
    expect(latestShareUpload.jobs).toEqual([]);
    expect(mockStreamMultipartUpload).toHaveBeenCalledTimes(1);
  });

  test('restores a process-death manifest as an owner-bound retry with the same import id', async () => {
    mockReadDirectoryAsync.mockResolvedValueOnce(['restored-job']);
    mockGetInfoAsync.mockResolvedValue({
      exists: true,
      isDirectory: true,
      modificationTime: Date.now() / 1000,
    });
    mockReadAsStringAsync.mockImplementation(async (uri) => {
      if (String(uri).endsWith('/manifest.json')) {
        return JSON.stringify({
          version: 1,
          id: 'restored-job',
          ownerIdentity: 'sub:account-a',
          authGeneration: 'old-generation',
          status: 'error',
          total: 1,
          done: 0,
          backendJobIds: [],
          media: [{
            localPath: 'file:///app-cache/TurtleShareUploads/restored-job/0/song.mp3',
            filename: 'song.mp3',
            mimeType: 'audio/mpeg',
            sent: false,
            clientImportId: 'stable-process-death-id',
          }],
        });
      }
      return 'base64-image';
    });
    mockStreamMultipartUpload.mockResolvedValueOnce(queuedUpload('restored-backend-job'));
    await render(
      <ShareUploadProvider>
        <Probe />
      </ShareUploadProvider>
    );

    await waitFor(() =>
      expect(latestShareUpload.jobs).toEqual([
        expect.objectContaining({ id: 'restored-job', status: 'error' }),
      ])
    );
    await act(async () => {
      latestShareUpload.retryJob('restored-job');
    });
    await waitFor(() => expect(mockStreamMultipartUpload).toHaveBeenCalledTimes(1));

    expect(mockStreamMultipartUpload.mock.calls[0][0]).toEqual(
      expect.objectContaining({
        token: 'token-7',
        parameters: expect.objectContaining({
          clientImportId: 'stable-process-death-id',
        }),
      })
    );
    await waitFor(() =>
      expect(latestShareUpload.jobs[0]?.status).toBe('queued')
    );
    await act(async () => {
      latestShareUpload.dismissJob('restored-job');
    });
  });

  test('does not surface a URL import as queued without downloadJobId', async () => {
    const error = jest.spyOn(console, 'error').mockImplementation(() => {});
    mockApiPost.mockResolvedValueOnce({ success: true });
    await render(
      <ShareUploadProvider>
        <Probe />
      </ShareUploadProvider>
    );

    let id;
    await act(async () => {
      id = await latestShareUpload.enqueueAudioShare({
        url: 'https://example.com/watch?v=9',
      });
    });

    await waitFor(() =>
      expect(latestShareUpload.jobs.find((job) => job.id === id)).toEqual(
        expect.objectContaining({
          status: 'error',
          message: null,
          error: 'Server did not queue the Music Vault import.',
        })
      )
    );
    await act(async () => {
      latestShareUpload.dismissJob(id);
    });
    error.mockRestore();
  });

  test('surfaces accepted Audio jobs as Queued for Music Vault', async () => {
    mockStreamMultipartUpload.mockResolvedValueOnce(queuedUpload('upload-job-1'));
    const view = await render(
      <ShareUploadProvider>
        <Probe withToast />
      </ShareUploadProvider>
    );

    let id;
    await act(async () => {
      id = await latestShareUpload.enqueueAudioShare({
        mediaFiles: [
          { path: 'file:///os/song.mp3', fileName: 'song.mp3', mimeType: 'audio/mpeg' },
        ],
      });
    });

    await waitFor(() => expect(latestShareUpload.jobs[0]?.status).toBe('queued'));
    expect(latestShareUpload.jobs[0]?.message).toBe('Queued for Music Vault');
    expect(view.getByText('Queued for Music Vault')).toBeTruthy();
    await act(async () => {
      latestShareUpload.dismissJob(id);
    });
  });

  test('restores a process-death files manifest as an owner-bound retry with its folder', async () => {
    mockReadDirectoryAsync.mockResolvedValueOnce(['restored-files-job']);
    mockGetInfoAsync.mockResolvedValue({
      exists: true,
      isDirectory: true,
      modificationTime: Date.now() / 1000,
    });
    mockReadAsStringAsync.mockImplementation(async (uri) => {
      if (String(uri).endsWith('/manifest.json')) {
        return JSON.stringify({
          version: 1,
          id: 'restored-files-job',
          kind: 'files',
          folderId: 'fld_aaaaaaaaaaaa',
          folderName: 'Recipes',
          ownerIdentity: 'sub:account-a',
          authGeneration: 'old-generation',
          status: 'error',
          total: 1,
          done: 0,
          backendJobIds: [],
          media: [{
            localPath: 'file:///app-cache/TurtleShareUploads/restored-files-job/0/notes.pdf',
            filename: 'notes.pdf',
            mimeType: 'application/pdf',
            sent: false,
            clientImportId: 'stable-files-process-death-id',
          }],
        });
      }
      return 'base64-image';
    });
    mockStreamMultipartUpload.mockResolvedValueOnce({ status: 200 });
    await render(
      <ShareUploadProvider>
        <Probe />
      </ShareUploadProvider>
    );

    await waitFor(() =>
      expect(latestShareUpload.jobs).toEqual([
        expect.objectContaining({
          id: 'restored-files-job',
          status: 'error',
          kind: 'files',
          folderName: 'Recipes',
        }),
      ])
    );
    await act(async () => {
      latestShareUpload.retryJob('restored-files-job');
    });
    await waitFor(() => expect(mockStreamMultipartUpload).toHaveBeenCalledTimes(1));

    expect(mockStreamMultipartUpload.mock.calls[0][0]).toEqual(
      expect.objectContaining({
        token: 'token-7',
        parameters: expect.objectContaining({
          clientImportId: 'stable-files-process-death-id',
          folderId: 'fld_aaaaaaaaaaaa',
        }),
      })
    );
    await waitFor(() => expect(latestShareUpload.jobs[0]?.status).toBe('done'));
    await act(async () => {
      latestShareUpload.dismissJob('restored-files-job');
    });
  });
});

describe('ShareUploadProvider file imports', () => {
  beforeEach(() => {
    latestShareUpload = null;
    mockAuth = {
      isAuthenticated: true,
      token: 'token-7',
      authIdentity: 'sub:account-a',
      authGeneration: 'generation-a',
    };
    jest.clearAllMocks();
    mockRandomUUID.mockReturnValue('client-import-file');
    mockStreamMultipartUpload.mockReset();
    mockChunkedUpload.mockReset();
    mockGetInfoAsync.mockResolvedValue({ exists: true });
    mockMakeDirectoryAsync.mockResolvedValue(undefined);
    mockCopyAsync.mockResolvedValue(undefined);
    mockDeleteAsync.mockResolvedValue(undefined);
    mockWriteAsStringAsync.mockResolvedValue(undefined);
    mockReadDirectoryAsync.mockResolvedValue([]);
    mockGetFreeDiskStorageAsync.mockResolvedValue(10 * 1024 * 1024 * 1024);
  });

  const notesPdf = { path: 'file:///os/notes.pdf', fileName: 'notes.pdf', mimeType: 'application/pdf' };

  test('enqueueFileShare uploads a shared document with the chosen folder and reports done', async () => {
    mockStreamMultipartUpload.mockResolvedValueOnce({ status: 200 });
    await render(
      <ShareUploadProvider>
        <Probe />
      </ShareUploadProvider>
    );

    let id;
    await act(async () => {
      id = await latestShareUpload.enqueueFileShare({
        mediaFiles: [notesPdf],
        folderId: 'fld_aaaaaaaaaaaa',
        folderName: 'Recipes',
      });
    });

    await waitFor(() =>
      expect(latestShareUpload.jobs.find((job) => job.id === id)?.status).toBe('done')
    );
    expect(mockStreamMultipartUpload).toHaveBeenCalledWith(
      expect.objectContaining({
        parameters: expect.objectContaining({ folderId: 'fld_aaaaaaaaaaaa' }),
      })
    );
    expect(latestShareUpload.jobs.find((job) => job.id === id)?.message).toBe('Filed in Recipes');
    // The staging manifest is re-persisted after the file lands (not just at
    // stage time), so a kill mid-batch won't re-upload it on the next retry.
    const manifestWrites = mockWriteAsStringAsync.mock.calls.filter(([uri]) => uri.endsWith('/manifest.json'));
    expect(manifestWrites).toHaveLength(2); // initial stage + one persist for the sent file
    expect(JSON.parse(manifestWrites[1][1]).media[0]).toEqual(
      expect.objectContaining({ filename: 'notes.pdf', sent: true })
    );
    await act(async () => {
      latestShareUpload.dismissJob(id);
    });
  });

  /**
   * The 2%-stall fix, on this door. A 176 MB PDF filed into a folder is what
   * the anomaly note was about: one body that size never reaches the pond, so
   * over the threshold the file has to go up in parts instead. Both uploaders
   * are stubbed here, so the assertion is purely about WHICH one is chosen.
   */
  test('enqueueFileShare sends a document too big for one body in chunks', async () => {
    mockGetInfoAsync.mockResolvedValue({ exists: true, size: 176 * 1024 * 1024 });
    mockChunkedUpload.mockResolvedValueOnce({ success: true });
    await render(
      <ShareUploadProvider>
        <Probe />
      </ShareUploadProvider>
    );

    let id;
    await act(async () => {
      id = await latestShareUpload.enqueueFileShare({
        mediaFiles: [notesPdf],
        folderId: 'fld_aaaaaaaaaaaa',
        folderName: 'Recipes',
      });
    });

    await waitFor(() =>
      expect(latestShareUpload.jobs.find((job) => job.id === id)?.status).toBe('done')
    );
    expect(mockStreamMultipartUpload).not.toHaveBeenCalled();
    expect(mockChunkedUpload).toHaveBeenCalledWith(
      expect.objectContaining({
        baseUrl: 'https://pond.example/api',
        fileSize: 176 * 1024 * 1024,
        originalName: 'notes.pdf',
        mimeType: 'application/pdf',
        parameters: expect.objectContaining({ folderId: 'fld_aaaaaaaaaaaa' }),
      })
    );
    await act(async () => {
      latestShareUpload.dismissJob(id);
    });
  });

  test('a document under the threshold still goes up in one request', async () => {
    mockGetInfoAsync.mockResolvedValue({ exists: true, size: 2 * 1024 * 1024 });
    mockStreamMultipartUpload.mockResolvedValueOnce({ status: 200 });
    await render(
      <ShareUploadProvider>
        <Probe />
      </ShareUploadProvider>
    );

    let id;
    await act(async () => {
      id = await latestShareUpload.enqueueFileShare({
        mediaFiles: [notesPdf],
        folderId: 'fld_aaaaaaaaaaaa',
        folderName: 'Recipes',
      });
    });

    await waitFor(() =>
      expect(latestShareUpload.jobs.find((job) => job.id === id)?.status).toBe('done')
    );
    expect(mockChunkedUpload).not.toHaveBeenCalled();
    expect(mockStreamMultipartUpload).toHaveBeenCalledTimes(1);
    await act(async () => {
      latestShareUpload.dismissJob(id);
    });
  });

  test('enqueueFileShare surfaces a failed upload as an error job', async () => {
    mockStreamMultipartUpload.mockRejectedValueOnce(new Error('Upload failed.'));
    await render(
      <ShareUploadProvider>
        <Probe />
      </ShareUploadProvider>
    );

    let id;
    await act(async () => {
      id = await latestShareUpload.enqueueFileShare({
        mediaFiles: [notesPdf],
        folderId: 'fld_aaaaaaaaaaaa',
        folderName: 'Recipes',
      });
    });

    await waitFor(() =>
      expect(latestShareUpload.jobs.find((job) => job.id === id)?.status).toBe('error')
    );
    expect(latestShareUpload.jobs.find((job) => job.id === id)?.error).toBe('1 file failed');
    await act(async () => {
      latestShareUpload.dismissJob(id);
    });
  });

  test('enqueueFileShare omits folderId from the upload parameters when filed as Unfiled', async () => {
    mockStreamMultipartUpload.mockResolvedValueOnce({ status: 200 });
    await render(
      <ShareUploadProvider>
        <Probe />
      </ShareUploadProvider>
    );

    let id;
    await act(async () => {
      id = await latestShareUpload.enqueueFileShare({
        mediaFiles: [notesPdf],
        folderId: null,
        folderName: 'Unfiled',
      });
    });

    await waitFor(() =>
      expect(latestShareUpload.jobs.find((job) => job.id === id)?.status).toBe('done')
    );
    const parameters = mockStreamMultipartUpload.mock.calls[0][0].parameters;
    expect(parameters).not.toHaveProperty('folderId');
    await act(async () => {
      latestShareUpload.dismissJob(id);
    });
  });

  // The folder page's "Add from phone storage" row picks out of the OS file
  // browser, where a photo sits next to a PDF. Without includeMedia the photo
  // is dropped on the floor and the batch looks half-broken; with it, the
  // folder gets what a folder already shows (documents + media), and audio is
  // still left to the Music vault's own import.
  test('enqueueFileShare with includeMedia files photos alongside documents but still refuses audio', async () => {
    mockStreamMultipartUpload.mockResolvedValue({ status: 200 });
    await render(
      <ShareUploadProvider>
        <Probe />
      </ShareUploadProvider>
    );

    const holidayJpg = { path: 'file:///os/holiday.jpg', fileName: 'holiday.jpg', mimeType: 'image/jpeg' };
    const songMp3 = { path: 'file:///os/song.mp3', fileName: 'song.mp3', mimeType: 'audio/mpeg' };

    let id;
    await act(async () => {
      id = await latestShareUpload.enqueueFileShare({
        mediaFiles: [notesPdf, holidayJpg, songMp3],
        folderId: 'fld_aaaaaaaaaaaa',
        folderName: 'Recipes',
        includeMedia: true,
      });
    });

    await waitFor(() =>
      expect(latestShareUpload.jobs.find((job) => job.id === id)?.status).toBe('done')
    );
    expect(latestShareUpload.jobs.find((job) => job.id === id)?.total).toBe(2);
    expect(mockStreamMultipartUpload.mock.calls.map(([call]) => call.parameters.originalName))
      .toEqual(['notes.pdf', 'holiday.jpg']);
    await act(async () => {
      latestShareUpload.dismissJob(id);
    });
  });

  // Without the flag the filter is unchanged, so the share-extension path that
  // has always meant "documents" cannot start filing images behind its back.
  test('enqueueFileShare without includeMedia still rejects a photo-only batch', async () => {
    await render(
      <ShareUploadProvider>
        <Probe />
      </ShareUploadProvider>
    );

    await act(async () => {
      await expect(
        latestShareUpload.enqueueFileShare({
          mediaFiles: [{ path: 'file:///os/holiday.jpg', fileName: 'holiday.jpg', mimeType: 'image/jpeg' }],
          folderId: 'fld_aaaaaaaaaaaa',
          folderName: 'Recipes',
        })
      ).rejects.toThrow('No document was shared.');
    });
  });
});

describe('existing share behavior', () => {
  beforeEach(() => {
    latestShareUpload = null;
    mockAuth = {
      isAuthenticated: true,
      token: 'token-7',
      authIdentity: 'sub:account-a',
      authGeneration: 'generation-a',
    };
    jest.clearAllMocks();
    mockGetInfoAsync.mockResolvedValue({ exists: true });
    mockMakeDirectoryAsync.mockResolvedValue(undefined);
    mockCopyAsync.mockResolvedValue(undefined);
    mockDeleteAsync.mockResolvedValue(undefined);
    mockReadAsStringAsync.mockResolvedValue('base64-image');
    mockWriteAsStringAsync.mockResolvedValue(undefined);
    mockReadDirectoryAsync.mockResolvedValue([]);
    mockGetFreeDiskStorageAsync.mockResolvedValue(10 * 1024 * 1024 * 1024);
  });

  test.each([
    [{ text: 'Remember the pond' }, { text: 'Remember the pond', url: undefined }],
    [{ webUrl: 'https://example.com/article' }, { text: undefined, url: 'https://example.com/article' }],
  ])('keeps text and ordinary link shares on /api/share', async (shareIntent, payload) => {
    const pending = deferred();
    mockApiPost.mockReturnValueOnce(pending.promise);
    const view = await renderTarget(shareIntent);

    fireEvent.press(view.getByText('Recipes'));

    await waitFor(() =>
      expect(mockApiPost).toHaveBeenCalledWith('/share', {
        board: { kind: 'tag', name: 'Recipes' },
        payload,
        channel: expect.stringMatching(/^(ios|android)-share$/),
      })
    );
    expect(view.onDismiss).toHaveBeenCalledTimes(1);
    await act(async () => {
      pending.resolve({ success: true });
    });
    await waitFor(() => expect(latestShareUpload.jobs[0]?.status).toBe('success'));
    await act(async () => {
      latestShareUpload.dismissJob(latestShareUpload.jobs[0].id);
    });
  });

  test('keeps image shares on the sequential base64 /api/share path', async () => {
    const pending = deferred();
    mockApiPost.mockReturnValueOnce(pending.promise);
    const image = {
      path: 'file:///os/turtle.jpg',
      fileName: 'turtle.jpg',
      mimeType: 'image/jpeg',
    };
    const view = await renderTarget({ files: [image], text: 'Turtle' });

    fireEvent.press(view.getByText('Recipes'));

    await waitFor(() => expect(mockReadAsStringAsync).toHaveBeenCalled());
    expect(mockApiPost).toHaveBeenCalledWith(
      '/share',
      expect.objectContaining({
        board: { kind: 'tag', name: 'Recipes' },
        payload: {
          text: 'Turtle',
          url: undefined,
          images: [{
            filename: 'turtle.jpg',
            mimeType: 'image/jpeg',
            dataBase64: 'base64-image',
          }],
        },
      })
    );
    expect(view.onDismiss).toHaveBeenCalledTimes(1);
    await act(async () => {
      pending.resolve({ success: true, mediaIds: ['media-1'] });
    });
    await waitFor(() => expect(latestShareUpload.jobs[0]?.status).toBe('success'));
    await act(async () => {
      latestShareUpload.dismissJob(latestShareUpload.jobs[0].id);
    });
  });
});
