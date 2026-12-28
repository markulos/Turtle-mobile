jest.mock('expo-notifications', () => ({
  addNotificationResponseReceivedListener: jest.fn(() => ({ remove: jest.fn() })),
  getLastNotificationResponseAsync: jest.fn(),
}));

import { handleDownloadResponse } from '../DownloadNotifications';
import { navigationRef, __resetParkedNavigation } from '../../services/navigationRef';

/**
 * What a tapped "download finished" push does.
 *
 * Mark, 2026-12-27: "on notification of download finished ... on click
 * redirect to that notification element." `handleDownloadResponse` is
 * exported for this: the component around it is a `useEffect` and a
 * `return null`, and the whole of the decision is what it makes of one
 * payload.
 */
const response = (data) => ({ notification: { request: { content: { data } } } });

let opened;
const open = (t) => { opened.push(t); };

beforeEach(() => {
  __resetParkedNavigation();
  opened = [];
});

describe('a tapped download notification', () => {
  test('hands the vault the media row the download became', () => {
    expect(handleDownloadResponse(response({
      type: 'download', subjectType: 'download', subjectId: 'm_blue',
    }), open)).toBe(true);
    // By id and nothing else — the vault resolves it, and is the only thing
    // that knows where an item of that kind lives.
    expect(opened).toEqual([{ kind: 'media', id: 'm_blue' }]);
  });

  test('asks BEFORE navigating, so a cold start finds it already parked', () => {
    // The Photos tab is lazy: the vault reads the target as it mounts, and the
    // navigator is what mounts it. Reversed, the tab comes up to an empty hand.
    const order = [];
    jest.spyOn(navigationRef, 'isReady').mockImplementation(() => {
      order.push(opened.length ? 'target-was-there' : 'nothing-yet');
      return false;
    });
    handleDownloadResponse(response({ type: 'download', subjectId: 'm_blue' }), open);
    expect(order).toEqual(['target-was-there']);
    navigationRef.isReady.mockRestore();
  });

  test('a FAILED download is a notice, not an errand', () => {
    // It arrives under the same type — "tell me about downloads" is one
    // question — and never became a row, so there is nothing to open.
    expect(handleDownloadResponse(response({
      type: 'download', subjectType: 'download-failed', subjectId: null,
    }), open)).toBe(false);
    expect(opened).toEqual([]);
  });

  test('a notice from a pond that sends no id does nothing', () => {
    // The phone ships ahead of the server. Opening the vault on nothing would
    // be worse than the banner that only tells you.
    expect(handleDownloadResponse(response({ type: 'download' }), open)).toBe(false);
    expect(handleDownloadResponse(response({ type: 'download', subjectId: '  ' }), open)).toBe(false);
    expect(opened).toEqual([]);
  });

  test('somebody else’s notification is left alone', () => {
    // Every push type has its own listener and they all see every tap; one
    // that swallowed another's would be a message that opened a photo.
    for (const data of [
      { type: 'message', withUserId: 'u7' },
      { type: 'upload', subjectId: 'Holidays' },
      { type: 'transcript', subjectId: 'job_7' },
      { type: 'share', subjectId: 'Trip' },
      {},
    ]) {
      expect(handleDownloadResponse(response(data), open)).toBe(false);
    }
    expect(opened).toEqual([]);
  });

  test('survives a payload with nothing in it at all', () => {
    expect(handleDownloadResponse(null, open)).toBe(false);
    expect(handleDownloadResponse({}, open)).toBe(false);
    // …and an absent bus is not a crash inside a notification handler.
    expect(handleDownloadResponse(response({ type: 'download', subjectId: 'm1' }), null)).toBe(true);
  });
});
