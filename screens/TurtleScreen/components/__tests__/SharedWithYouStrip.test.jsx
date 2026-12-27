/**
 * The "Shared with you" strip — boards other people gave me, pinned above my
 * own in the boards grid.
 *
 * The claim worth testing is mostly about ABSENCE: on a vault where nobody has
 * ever shared anything, this must render nothing at all rather than an empty
 * heading promising a feature.
 */
import React from 'react';
import { StyleSheet } from 'react-native';
import { render, fireEvent } from '@testing-library/react-native';
import SharedWithYouStrip from '../SharedWithYouStrip';

const theme = {
  colors: {
    textPrimary: '#fff',
    textSecondary: '#bbb',
    textTertiary: '#999',
    textMuted: '#777',
    surfaceHighlight: '#222',
  },
};

const board = (over = {}) => ({
  shareId: 'share_1',
  album: 'Trip',
  ownerUserId: 'u_bea',
  ownerName: 'Bea',
  ownerAvatarUrl: null,
  permission: 'view',
  count: 2,
  covers: ['/api/media/thumbnails/a.jpg'],
  ...over,
});

const draw = (props = {}) => render(
  <SharedWithYouStrip
    boards={[board()]}
    theme={theme}
    resolveCoverUrl={(u) => `https://pond${u}`}
    baseUrl="https://pond"
    onOpen={() => {}}
    {...props}
  />,
);

describe('SharedWithYouStrip', () => {
  test('renders nothing when nobody has shared a board', async () => {
    const empty = await draw({ boards: [] });
    expect(empty.queryByTestId('shared-with-you')).toBeNull();

    // Undefined is the first-render case, before the request has answered —
    // it must be as silent as the empty one, not a flash of heading.
    const pending = await draw({ boards: undefined });
    expect(pending.queryByTestId('shared-with-you')).toBeNull();
  });

  test('names the board and who it came from', async () => {
    const view = await draw();
    expect(view.getByTestId('shared-with-you')).toBeTruthy();
    expect(view.getByText('Trip')).toBeTruthy();
    expect(view.getByText('Bea')).toBeTruthy();
  });

  test('opening a card hands back the whole row, not just its name', async () => {
    // The page it opens needs the shareId — that id IS the authorisation, and
    // the board name alone would not be enough to read anything.
    const onOpen = jest.fn();
    const view = await draw({ onOpen });
    fireEvent.press(view.getByTestId('shared-board-share_1'));
    expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ shareId: 'share_1', album: 'Trip' }));
  });

  test('says who and how many to a screen reader', async () => {
    const view = await draw({ boards: [board({ count: 1 })] });
    expect(view.getByLabelText('Trip, shared by Bea, 1 item')).toBeTruthy();
    const many = await draw({ boards: [board({ count: 4 })] });
    expect(many.getByLabelText('Trip, shared by Bea, 4 items')).toBeTruthy();
  });

  test('a board of my own says who else is on it, and opens as itself', async () => {
    const onOpen = jest.fn();
    const own = board({
      kind: 'project', shareId: null, mine: true, ownerUserId: 'u_me', ownerName: 'Mark',
      people: [{ userId: 'u_me', name: 'Mark', me: true }, { userId: 'u_bea', name: 'Bea' }],
    });
    const view = await draw({ boards: [own], onOpen });
    expect(view.getByText('You and Bea')).toBeTruthy();
    fireEvent.press(view.getByTestId('shared-board-project:u_me:Trip'));
    expect(onOpen).toHaveBeenCalledWith(own);
  });

  test('a board with no covers still draws a card rather than a hole', async () => {
    const view = await draw({ boards: [board({ covers: [] })] });
    expect(view.getByText('Trip')).toBeTruthy();
  });

  test('draws one card per share, including two boards of the same name', async () => {
    // Two people can each own a "Trip"; they are different boards and the
    // shareId is what tells them apart.
    const view = await draw({
      boards: [
        board(),
        board({ shareId: 'share_2', ownerUserId: 'u_cal', ownerName: 'Cal' }),
      ],
    });
    expect(view.getByTestId('shared-board-share_1')).toBeTruthy();
    expect(view.getByTestId('shared-board-share_2')).toBeTruthy();
    expect(view.getAllByText('Trip')).toHaveLength(2);
  });

  /**
   * IT IS A REGION, and it has to look like one.
   *
   * Mark, 2026-11-15: "create a margin between shared with you and rest of
   * albums and add a line on the right side of shared with you." Somebody
   * else's boards sat directly on top of his own with nothing between them,
   * so the first row of the grid read as part of the shared strip — which is
   * the one confusion this strip exists to prevent.
   */
  /**
   * A SHARED BOARD CAN BE A PLAYLIST.
   *
   * Mark, 2026-12-17: "also make shared with me music albums redirect to
   * music to be viewed and played". A playlist and a photo board are the same
   * object in the pond and the pond makes sleeve art for audio, so Michelle's
   * playlists arrived here wearing four album covers, indistinguishable from
   * a holiday album, and opened a photo grid with no transport.
   *
   * Whether a share is music is decided elsewhere (utils/musicBoards, from
   * the share's own listing) and arrives on the row. What is pinned here is
   * what the card does with it.
   */
  describe('a shared board that is music', () => {
    const playlist = (over = {}) => board({
      shareId: 'share_m', album: 'appetizer', isMusic: true, trackCount: 3, count: 3, ...over,
    });

    test('wears a play key, and a photo board does not', async () => {
      const view = await draw({ boards: [playlist()], onPlay: () => {} });
      expect(view.getByTestId('shared-board-music-key')).toBeTruthy();

      const photos = await draw({ boards: [board()], onPlay: () => {} });
      expect(photos.queryByTestId('shared-board-music-key')).toBeNull();
    });

    test('the key plays THAT share and does not open the card underneath', async () => {
      // The press must not fall through: opening and playing at the same time
      // would cross to the Music tab the instant you asked to listen here.
      const onPlay = jest.fn();
      const onOpen = jest.fn();
      const view = await draw({ boards: [playlist()], onPlay, onOpen });
      fireEvent.press(view.getByTestId('shared-board-music-key'));
      expect(onPlay).toHaveBeenCalledWith('share_m');
      expect(onOpen).not.toHaveBeenCalled();
    });

    test('the glyph is the state: the one playing offers PAUSE', async () => {
      const idle = await draw({ boards: [playlist()], onPlay: () => {} });
      expect(idle.getByLabelText('Play appetizer, 3 tracks')).toBeTruthy();

      const playing = await draw({ boards: [playlist()], onPlay: () => {}, playingShareId: 'share_m' });
      expect(playing.getByLabelText('Pause appetizer')).toBeTruthy();
    });

    test('counts itself in TRACKS to a screen reader, and says it is a playlist', async () => {
      const view = await draw({ boards: [playlist()] });
      expect(view.getByLabelText('appetizer, shared by Bea, playlist, 3 tracks')).toBeTruthy();
      const one = await draw({ boards: [playlist({ trackCount: 1 })] });
      expect(one.getByLabelText('appetizer, shared by Bea, playlist, 1 track')).toBeTruthy();
    });

    test('keeps the mark and loses only the key on a host with no player', async () => {
      // The share target mounts this vault to pick a board; it has no
      // transport, and a key that cannot play would be the worse half.
      const view = await draw({ boards: [playlist()] });
      expect(view.queryByTestId('shared-board-music-key')).toBeNull();
      expect(view.getByLabelText(/playlist, 3 tracks/)).toBeTruthy();
    });

    test('a playlist with no sleeves says which kind of empty it is', async () => {
      const view = await draw({ boards: [playlist({ covers: [] })] });
      expect(view.getByText('appetizer')).toBeTruthy();
    });
  });

  test('the heading carries a rule out to the edge, and the strip closes with a gutter', async () => {
    const view = await draw();
    const flat = (n) => StyleSheet.flatten(n.props.style) || {};
    const wrap = flat(view.getByTestId('shared-with-you'));
    // A gutter big enough to read as a break rather than as a row gap.
    expect(wrap.marginBottom).toBeGreaterThanOrEqual(24);

    // The rule takes the rest of the heading's line…
    const rule = flat(view.getByTestId('shared-with-you-rule'));
    expect(rule.flex).toBe(1);
    // …and it is the app's rule, not a border invented here: a hairline with
    // a colour on it, which is what insetRule returns in either mode.
    const drawn = (rule.borderBottomWidth || 0) + (rule.borderTopWidth || 0);
    expect(drawn).toBeGreaterThan(0);
    expect(rule.borderBottomColor || rule.borderTopColor).toBeTruthy();
  });
});
