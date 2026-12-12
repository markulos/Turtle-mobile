import React from 'react';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import ShareTargetScreen from '../ShareTargetScreen';
import { __resetLinkPreviewCache } from '../../utils/useLinkPreview';

/**
 * ── A LINK, AS THE PAGE RATHER THAN AS AN ADDRESS ──────────────────────
 *
 * Mark, 2026-12-11, of the share sheet's preview card: "any way to make a
 * simple thumbnail for the url and give a title from metadata that is more
 * human friendly and relevant than the uri?"
 *
 * Nothing new was built for it — `useLinkPreview` already reads the pond's
 * cache first and unfurls only on a miss, and the pond makes the thumbnail
 * itself. What is worth pinning is the BEHAVIOUR around it, because every
 * one of these is invisible until it is in somebody's hand: this screen is
 * only ever rendered by the OS share extension.
 */

const mockApiGet = jest.fn();
const mockApiPost = jest.fn();

/**
 * ONE OBJECT, HOISTED. A context mock that builds a fresh object per call
 * gives `useServer()` a new identity on every render, so every `useCallback`
 * keyed on it is new too, so the effect that loads the boards re-runs
 * forever. It does not fail — it HANGS, and the suite reports eight timeouts
 * with nothing to point at.
 */
const mockServer = {
  api: { get: (...a) => mockApiGet(...a), post: (...a) => mockApiPost(...a) },
  serverIP: 'https://pond.example',
  isConnected: true,
  getBaseUrl: () => 'https://pond.example/api',
};
const mockShareUpload = {
  enqueueShare: jest.fn(),
  enqueueAudioShare: jest.fn(),
  enqueueFileShare: jest.fn(),
};
jest.mock('../../context/ServerContext', () => ({
  useServer: () => mockServer,
  getApiAuthToken: () => 'token-7',
}));
jest.mock('../../context/ShareUploadContext', () => ({
  useShareUpload: () => mockShareUpload,
}));
jest.mock('@react-native-async-storage/async-storage', () => ({
  getItem: jest.fn().mockResolvedValue(null),
  setItem: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: ({ children }) => children,
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('react-native-vector-icons/MaterialCommunityIcons', () => 'Icon');
jest.mock('expo-linear-gradient', () => ({ LinearGradient: 'LinearGradient' }));

const CACHED = {
  status: 'ok',
  title: 'ArchiTALK — Toronto conversation series',
  description: 'A Toronto conversation series in two formats.',
  thumb_url: '/api/media/thumbnails/linkthumb-d32b3f3b.jpg',
  media_type: 'link',
};

const BOARDS = [{ kind: 'tag', name: 'Reading', isPinned: true }];

/** Route by path, so the boards load and the unfurl cannot eat each other. */
function route(preview) {
  mockApiGet.mockImplementation(async (path) => {
    if (String(path).startsWith('/share/link-preview')) return { preview };
    if (String(path).startsWith('/boards')) return { boards: BOARDS };
    return {};
  });
  mockApiPost.mockResolvedValue({ preview: null });
}

/**
 * Render, and step PAST the chooser.
 *
 * Since 2026-12-12 every link share is asked what to download as before
 * the sheet appears ("always prompt first what to download as"), so the
 * card these tests are about is one screen deeper. Cancelling is the
 * cheapest way through and is also the state most of them want: answered
 * with nothing, so no outputKind rides along.
 */
async function show(shareIntent) {
  const view = await render(
    <ShareTargetScreen shareIntent={shareIntent} onDismiss={jest.fn()} />,
  );
  const cancel = view.queryByTestId('share-choice-cancel');
  if (cancel) await act(async () => { fireEvent.press(cancel); });
  return view;
}

beforeEach(() => {
  jest.clearAllMocks();
  __resetLinkPreviewCache();
});

describe('the link card', () => {
  it('shows the page’s title instead of its address', async () => {
    route(CACHED);
    const view = await show({ webUrl: 'https://architalk.ca/' });
    await waitFor(() => view.getByText('ArchiTALK — Toronto conversation series'));
    // …and the raw address is gone from the card once the title is there.
    expect(view.queryByText('https://architalk.ca/')).toBeNull();
  });

  /**
   * Mark, 2026-12-11: "split the header with a bold <main title> |
   * (thin)<uri>". One line, two weights, a divider between them.
   */
  it('splits the header: the name in bold, the address thin after a bar', async () => {
    route(CACHED);
    const view = await show({ webUrl: 'https://architalk.ca/' });
    await waitFor(() => view.getByText(/\|\s+architalk\.ca/));
    const { StyleSheet } = require('react-native');
    const weight = (node) => StyleSheet.flatten(node.props.style).fontWeight;
    expect(weight(view.getByText('ArchiTALK — Toronto conversation series'))).toBe('700');
    expect(weight(view.getByText(/\|\s+architalk\.ca/))).toBe('300');
  });

  /**
   * The title gives way, not the address. A long name ellipsizes; the host
   * is short and says WHERE this is from, so it is never pushed off the
   * line — RN's default flexShrink of 0 is doing that, deliberately.
   */
  it('shrinks the TITLE so the address survives a long one', async () => {
    route(CACHED);
    const view = await show({ webUrl: 'https://architalk.ca/' });
    await waitFor(() => view.getByText(/\|\s+architalk\.ca/));
    const { StyleSheet } = require('react-native');
    const title = view.getByText('ArchiTALK — Toronto conversation series');
    expect(StyleSheet.flatten(title.props.style).flexShrink).toBe(1);
    expect(title.props.numberOfLines).toBe(1);
  });

  /**
   * The pond stores a PATH. Hand that to an <Image> as-is and it resolves
   * against nothing and the frame stays empty — the same bug the folder
   * picker had, where every folder looked like it had no thumbnail.
   */
  it('resolves the thumbnail against the pond, not against nothing', async () => {
    route(CACHED);
    const view = await show({ webUrl: 'https://architalk.ca/' });
    await waitFor(() => view.getByText(/\|\s+architalk\.ca/));
    expect(view.getByTestId('share-link-thumb').props.source.uri)
      .toBe('https://pond.example/api/media/thumbnails/linkthumb-d32b3f3b.jpg');
  });

  it('shows no empty frame when there is no thumbnail to show', async () => {
    route({ ...CACHED, thumb_url: null });
    const view = await show({ webUrl: 'https://architalk.ca/' });
    await waitFor(() => view.getByText(/\|\s+architalk\.ca/));
    expect(view.queryByTestId('share-link-thumb')).toBeNull();
  });

  /**
   * IT DEGRADES RATHER THAN WAITS. A share sheet whose first frame is a
   * spinner has spent the thing it is for — the address is true straight
   * away, and the title replaces it if and when the unfurl lands.
   */
  it('draws the address immediately, before anything has been unfurled', async () => {
    route(null);
    const view = await show({ webUrl: 'https://architalk.ca/' });
    view.getByText('https://architalk.ca/');
  });

  it('stays the address for a link that can never be unfurled', async () => {
    route(null);
    const view = await show({ webUrl: 'https://architalk.ca/' });
    await waitFor(() => expect(mockApiPost).toHaveBeenCalledWith('/share/preview', { url: 'https://architalk.ca/' }));
    view.getByText('https://architalk.ca/');
  });
});

/**
 * ── THE SHAPE ARRIVES BEFORE THE CONTENT ───────────────────────────────
 *
 * Mark, 2026-12-12: "make the thumbnail have a placeholder on load as
 * blurry lazy loading that would be the same size and animation of where
 * the thumbnail and the header text would be — lazy load it."
 *
 * The point is the SIZE. Without it the sheet drew nothing, then put a
 * 200pt hero in, shoving the search box and the first three boards down
 * the screen just as a thumb was reaching for them.
 */
describe('while it is still loading', () => {
  /** A fetch held open, so the pending frame can actually be looked at. */
  function held() {
    let release;
    const gate = new Promise((r) => { release = r; });
    mockApiGet.mockImplementation(async (path) => {
      if (String(path).startsWith('/boards')) return { boards: BOARDS };
      if (String(path).startsWith('/share/link-preview')) { await gate; return { preview: CACHED }; }
      return {};
    });
    mockApiPost.mockResolvedValue({ preview: null });
    return () => release();
  }

  it('holds the place with a placeholder instead of nothing', async () => {
    const release = held();
    const view = await show({ webUrl: 'https://architalk.ca/' });
    expect(view.queryAllByTestId('share-link-skeleton').length).toBeGreaterThan(0);
    await act(async () => { release(); });
  });

  /**
   * THE FRAME IS THE SAME BLOCK either way. A placeholder of a different
   * size is the layout jump it exists to prevent, just earlier.
   *
   * 2026-12-12: it used to be pinned at the Open Graph ratio, and a portrait
   * reel then grew it to 694pt when the picture landed. The height is now
   * fixed (a share of the window) and does not depend on the picture.
   */
  it('...at the height the picture will have, which is capped', async () => {
    const release = held();
    const view = await show({ webUrl: 'https://architalk.ca/' });
    const { StyleSheet, Dimensions } = require('react-native');
    const frame = view.getByTestId('share-link-skeleton').parent;
    const flat = StyleSheet.flatten(frame.props.style);
    const winH = Dimensions.get('window').height;
    expect(flat.height).toBe(Math.round(winH * 0.33));
    expect(flat.aspectRatio).toBeUndefined();
    expect(flat.height).toBeLessThanOrEqual(winH * 0.36);
    await act(async () => { release(); });
  });

  it('keeps that height when a tall portrait picture arrives', async () => {
    route(CACHED);
    const view = await show({ webUrl: 'https://architalk.ca/' });
    const { StyleSheet } = require('react-native');
    await waitFor(() => view.getByTestId('share-link-thumb'));
    const heightOf = () => StyleSheet.flatten(view.getByTestId('share-link-thumb').parent.props.style).height;
    const before = heightOf();
    await act(async () => {
      fireEvent(view.getByTestId('share-link-thumb'), 'load', {
        nativeEvent: { source: { width: 1080, height: 1920 } },
      });
    });
    expect(heightOf()).toBe(before);
    expect(view.getByTestId('share-link-thumb').props.resizeMode).toBe('cover');
  });

  /**
   * TWO WAITS, ONE PLACEHOLDER: the unfurl, then the picture's own bytes.
   * A skeleton that stopped at the end of the first would hand over to an
   * empty frame for exactly as long as the image took.
   */
  it('stays up until the picture itself has painted', async () => {
    route(CACHED);
    const view = await show({ webUrl: 'https://architalk.ca/' });
    await waitFor(() => view.getByTestId('share-link-thumb'));
    // Unfurled, but the bytes have not landed — still covered.
    expect(view.queryAllByTestId('share-link-skeleton').length).toBeGreaterThan(0);

    await act(async () => {
      fireEvent(view.getByTestId('share-link-thumb'), 'load', {
        nativeEvent: { source: { width: 1200, height: 630 } },
      });
    });
    expect(view.queryByTestId('share-link-skeleton')).toBeNull();
  });

  /** A dead link has finished being unknown — it must not shimmer for ever. */
  it('gives up when there is nothing to unfurl', async () => {
    route(null);
    const view = await show({ webUrl: 'https://architalk.ca/' });
    await waitFor(() => expect(view.queryByTestId('share-link-skeleton')).toBeNull());
    view.getByText('https://architalk.ca/');
  });
});

/**
 * ── THE SAME ADDRESS, TWICE ────────────────────────────────────────────
 *
 * Chrome puts the page's URL in BOTH `text` and `webUrl`, so the card drew
 * it on two lines with two different icons, as though two things were being
 * sent. Mark's screenshot of the black sheet has it.
 */
describe('a share that repeats itself', () => {
  const rows = (view) => view.queryAllByText(/architalk\.ca/).length;

  it('draws the link once when the text is only the link', async () => {
    route(null);
    const view = await show({ webUrl: 'https://architalk.ca/', text: 'https://architalk.ca/' });
    expect(rows(view)).toBe(1);
  });

  it('ignores a trailing slash and case when deciding that', async () => {
    route(null);
    const view = await show({ webUrl: 'https://architalk.ca/', text: 'HTTPS://ArchiTalk.ca' });
    expect(rows(view)).toBe(1);
  });

  /** Somebody's actual words survive, even with the link inside them. */
  it('keeps text that is more than the link', async () => {
    route(null);
    const view = await show({ webUrl: 'https://architalk.ca/', text: 'look at this https://architalk.ca/' });
    view.getByText('look at this https://architalk.ca/');
  });
});

/**
 * 2026-12-12, on a real phone: the picture, the board rows and the search
 * field have to be reachable by VoiceOver, and the list must not hold the
 * keyboard up over the results.
 */
describe('the picker, for a screen reader and a keyboard', () => {
  it('names the picture as its own image', async () => {
    route(CACHED);
    const view = await show({ webUrl: 'https://architalk.ca/' });
    await waitFor(() => view.getByTestId('share-link-thumb'));
    const img = view.getByTestId('share-link-thumb');
    expect(img.props.accessibilityRole).toBe('image');
    expect(img.props.accessible).toBe(true);
  });

  it('makes every board row a button named for the board', async () => {
    route(CACHED);
    const view = await show({ webUrl: 'https://architalk.ca/' });
    await waitFor(() => view.getByText('Reading'));
    const row = view.getByLabelText('Reading');
    expect(row.props.accessibilityRole).toBe('button');
  });

  it('labels the search field', async () => {
    route(CACHED);
    const view = await show({ webUrl: 'https://architalk.ca/' });
    await waitFor(() => view.getByText('Reading'));
    view.getByLabelText('Search boards, or type a new name');
  });
});
