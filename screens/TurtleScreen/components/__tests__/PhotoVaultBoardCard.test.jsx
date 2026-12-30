import React from 'react';
import { Animated, StyleSheet } from 'react-native';
import { fireEvent, render, within } from '@testing-library/react-native';
import PhotoVaultBoardCard, { picturesHeightFor } from '../PhotoVaultBoardCard';

jest.mock('expo-image', () => ({ Image: 'ExpoImage' }));
jest.mock('react-native-vector-icons/MaterialCommunityIcons', () => 'Icon');

const theme = {
  mode: 'dark',
  colors: {
    background: '#000',
    surfaceElevated: '#111',
    surfaceRaised: '#131313',
    surfaceHighlight: '#1a1a1a',
    border: '#222',
    textPrimary: '#fff',
    textSecondary: '#aaa',
    textMuted: '#666',
  },
};

const board = {
  name: 'Warm interiors',
  covers: ['/one', '/two', '/three', '/four'],
  count: 47,
  latestDate: 1,
  metadata: '47 items · 2d',
};

describe('PhotoVaultBoardCard', () => {
  test('renders a three-pane collage with title and metadata outside the image', async () => {
    const view = await render(
      <PhotoVaultBoardCard
        board={board}
        width={180}
        theme={theme}
        resolveCoverUrl={(path) => `https://pond${path}`}
        onPress={jest.fn()}
        onLongPress={jest.fn()}
      />,
    );

    expect(view.getAllByTestId(/board-cover-/)).toHaveLength(3);
    expect(view.getByText('Warm interiors')).toBeTruthy();
    expect(view.getByText('47 items · 2d')).toBeTruthy();
    expect(view.queryByTestId('board-title-overlay')).toBeNull();
  });

  test('FULL BLEED SQUARES THE COLLAGE, and holds the caption at the gutter', async () => {
    // Mark, 2026-11-26: "make the all photos viewer portion extend full
    // width, no border radius". A corner arc only reads as a corner when
    // there is page on the other side of it — and the caption must NOT come
    // with it, or the title ends up on the screen edge, out of line with
    // everything above it.
    const view = await render(
      <PhotoVaultBoardCard
        board={board}
        width={390}
        fullBleed
        captionInset={7}
        theme={theme}
        resolveCoverUrl={(path) => path}
        onPress={jest.fn()}
        onLongPress={jest.fn()}
      />,
    );
    const collage = StyleSheet.flatten(view.getByTestId('board-collage').props.style);
    expect(collage.borderRadius).toBe(0);
    const caption = StyleSheet.flatten(view.getByText('Warm interiors').parent.parent.props.style);
    expect(caption.paddingHorizontal).toBe(7);
  });

  test('…and an ordinary grid card keeps its corners and its flush caption', async () => {
    // The gutter is what divides one board from the next down there, so the
    // rounding stays: this is the half of the change that must not happen.
    const view = await render(
      <PhotoVaultBoardCard
        board={board}
        width={180}
        theme={theme}
        resolveCoverUrl={(path) => path}
        onPress={jest.fn()}
        onLongPress={jest.fn()}
      />,
    );
    const collage = StyleSheet.flatten(view.getByTestId('board-collage').props.style);
    expect(collage.borderRadius).toBe(9);
    const caption = StyleSheet.flatten(view.getByText('Warm interiors').parent.parent.props.style);
    expect(caption.paddingHorizontal).toBeUndefined();
  });

  test('exposes useful accessibility and delegates press actions by board name', async () => {
    const onPress = jest.fn();
    const onLongPress = jest.fn();
    const onPressIn = jest.fn();
    const view = await render(
      <PhotoVaultBoardCard
        board={board}
        width={180}
        theme={theme}
        resolveCoverUrl={(path) => path}
        onPress={onPress}
        onLongPress={onLongPress}
        onPressIn={onPressIn}
      />,
    );

    const card = view.getByLabelText('Warm interiors, 47 items, updated 2d');
    await fireEvent(card, 'pressIn');
    await fireEvent.press(card);
    await fireEvent(card, 'longPress');

    expect(onPress).toHaveBeenCalledWith('Warm interiors');
    expect(onLongPress).toHaveBeenCalledWith('Warm interiors');
    expect(onPressIn).toHaveBeenCalledTimes(1);
  });

  test('matches the reference board proportions', async () => {
    // Measured off the Pinterest boards reference (1170px wide @3x = 390pt):
    // collage 557x375px = 1.48 aspect on a 186pt card, hero pane 65%, a ~23px
    // corner arc, ~20px (7pt) outer/column spacing, and a 15pt semibold title
    // over 13.5pt metadata.
    const view = await render(
      <PhotoVaultBoardCard
        board={board}
        width={185}
        theme={theme}
        resolveCoverUrl={(path) => path}
        onPress={jest.fn()}
        onLongPress={jest.fn()}
      />,
    );

    const collage = StyleSheet.flatten(view.getByTestId('board-collage').props.style);
    const hero = StyleSheet.flatten(view.getByTestId('board-hero-pane').props.style);
    const card = StyleSheet.flatten(view.getByLabelText(/^Warm interiors/).props.style);

    expect(collage.aspectRatio).toBeCloseTo(1.48, 2);
    expect(collage.borderRadius).toBe(9);
    expect(collage.overflow).toBe('hidden');
    expect(hero.width).toBe('65%');
    expect(card.marginBottom).toBe(26);
    const title = StyleSheet.flatten(view.getByText('Warm interiors').props.style);
    expect(title.fontSize).toBe(14);
    // Weight comes from the family, not fontWeight — RN ignores fontWeight once
    // a custom fontFamily is set, so a numeric weight would silently do nothing.
    //
    // Bold, not semibold: the caption is a NAME with a note under it, and at a
    // half-step apart the two lines read as two labels instead.
    expect(title.fontFamily).toBe('Figtree_700Bold');
    expect(title.fontWeight).toBeUndefined();
    // Figtree does not tighten itself at 14pt, so a bolder weight reads wider
    // rather than stronger without this.
    expect(title.letterSpacing).toBeLessThan(0);
    // Metadata stays a step below the title so the hierarchy reads title-first.
    const meta = StyleSheet.flatten(view.getByText('47 items · 2d').props.style);
    expect(meta.fontSize).toBeCloseTo(13.5, 2);
    expect(meta.fontSize).toBeLessThan(title.fontSize);
    // …and it is pushed back in both ways available, because weight alone was
    // not enough under a bold line: two weights down, and onto the app's
    // lightest ink rung — "a very light grey" (Mark, 2026-12-28), one token
    // rather than a token plus an opacity correcting it.
    expect(meta.fontFamily).toBe('Figtree_300Light');
    expect(meta.color).toBe(theme.colors.textMuted);
    expect(meta.opacity).toBeUndefined();
    // The caption is ONE block: no margin between the two lines, and line-heights
    // close to the glyph size so leading slack doesn't reopen the gap.
    expect(meta.marginTop).toBe(0);
    expect(title.lineHeight).toBe(17);
    expect(meta.lineHeight).toBe(16);
  });




  // ── One board to the row: a square face, then the board's contents ───────
  // Mark, 2026-12-28: "make the board be the one square/full height thumbnail
  // followed by smaller thumbnail previews of other elements on board".
  describe('the full-row collage', () => {
    const wideCard = (over = {}, props = {}) => render(
      <PhotoVaultBoardCard
        board={{ ...board, ...over }}
        width={402}
        wide
        collageHeight={129}
        theme={theme}
        resolveCoverUrl={(path) => path}
        onPress={jest.fn()}
        onLongPress={jest.fn()}
        {...props}
      />,
    );

    test('leads with a SQUARE cover at the row’s full height', async () => {
      const view = await wideCard();
      const hero = StyleSheet.flatten(view.getByTestId('board-hero-pane').props.style);
      // Not a width in points: an aspect against a full-height pane, so the
      // square survives a different screen or a different row height.
      expect(hero.height).toBe('100%');
      expect(hero.aspectRatio).toBe(1);
      expect(hero.width).toBeUndefined();
    });

    test('…then a fixed pair of smaller previews, whatever the board holds', async () => {
      // A FIXED number, not "one per cover": sharing the width between
      // however many a board has would give a two-cover board previews wider
      // than its own face, and no two rows in the grid would be cut alike.
      // Two rather than three because the pictures only have the right-hand
      // side of the row now — a third took the count line down to ~100pt.
      const full = await wideCard();                       // four covers
      const sparse = await wideCard({ covers: ['/only'] });

      for (const view of [full, sparse]) {
        const panes = view.getAllByTestId(/board-strip-pane-/);
        expect(panes).toHaveLength(2);
        for (const pane of panes) {
          const style = StyleSheet.flatten(pane.props.style);
          // Narrower than the face, and a measured width rather than a flex:
          // the group's total is what is left over for the words, so the row
          // has to know it.
          expect(style.width).toBeLessThan(129);
          expect(style.height).toBe('100%');
        }
      }
      // The face plus the two previews; a sparse board draws what it has.
      expect(full.getAllByTestId(/board-cover-/)).toHaveLength(3);
      expect(sparse.getAllByTestId(/board-cover-/)).toHaveLength(1);
    });

    // ── The panel (Mark, 2026-12-30) ──────────────────────────────────────
    // "change each of these boards to be a border radius panel with settings
    // on the top right and the thumbnail in the midway mark and let the
    // header text wrap around". One test per clause, because each is a thing
    // that can be lost on its own.

    test('is a PANEL: a rounded surface LIGHTER than the page, with no border', async () => {
      const view = await wideCard();
      const panel = StyleSheet.flatten(view.getByLabelText(/^Warm interiors/).props.style);

      expect(panel.borderRadius).toBeGreaterThan(0);
      // Mark, 2026-12-30: "make them lighter than the backdrop". The light
      // ramp descends, so `surfaceElevated` is DARKER than the page there —
      // `surfaceRaised` is the one rung that goes the other way.
      expect(panel.backgroundColor).toBe(theme.colors.surfaceRaised);
      expect(panel.backgroundColor).not.toBe(theme.colors.surfaceElevated);
      // The fill and the lift are the edge; a drawn one on top of both is the
      // chrome §8 is about.
      expect(panel.borderWidth).toBeUndefined();
      // A ROW of two things, and the band stretches to the panel's height.
      expect(panel.flexDirection).toBe('row');
      expect(panel.alignItems).toBe('stretch');
      // NO padding of its own: the words carry theirs, the pictures want
      // none. And no `overflow: hidden` — on iOS that is masksToBounds,
      // which would clip `depth`'s shadow away with the corners.
      expect(panel.paddingHorizontal).toBeUndefined();
      expect(panel.paddingVertical).toBeUndefined();
      expect(panel.overflow).toBeUndefined();
      // The gutter between two panels belongs to the list, not to the panel.
      expect(panel.marginBottom).toBeUndefined();
    });

    test('the settings cog is in the TOP RIGHT, in the title’s own row', async () => {
      const view = await wideCard({}, { onPressShareSettings: jest.fn() });
      const cog = view.getByTestId('board-share-settings');
      const header = StyleSheet.flatten(cog.parent.props.style);

      // The title's row, with the title flexing so the cog is pushed to the
      // trailing edge…
      expect(header.flexDirection).toBe('row');
      // …and pinned to the TOP of it, so a two-line name does not drag it
      // down to the middle of the title.
      expect(header.alignItems).toBe('flex-start');
      expect(within(cog.parent).getByText('Warm interiors')).toBeTruthy();
      expect(StyleSheet.flatten(view.getByText('Warm interiors').props.style).flex).toBe(1);
    });

    test('a shared board wears the DOT here, not the SHARED word', async () => {
      // The words have half a panel. A title plus the 78pt caps pill plus the
      // cog does not fit in it — "MBC 2026" wrapped onto two lines to make
      // room for a word. The name is the content; the badge gives way, and
      // keeps its target, its label and its way in to the insights page.
      const view = await wideCard(
        { name: 'MBC 2026', isLive: true },
        { theme: { ...theme, colors: { ...theme.colors, accentInfo: '#38BDF8' } }, onPressShared: jest.fn() },
      );

      expect(view.getByTestId('board-shared-badge')).toBeTruthy();
      expect(view.queryByText('SHARED')).toBeNull();
      expect(view.getByLabelText('MBC 2026 is shared on the web. See who has opened it')).toBeTruthy();
    });

    test('…while the two-up card, which has the room, keeps the word', async () => {
      const view = await render(
        <PhotoVaultBoardCard
          board={{ ...board, isLive: true }}
          width={186}
          theme={{ ...theme, colors: { ...theme.colors, accentInfo: '#38BDF8' } }}
          resolveCoverUrl={(path) => path}
          onPress={jest.fn()}
          onLongPress={jest.fn()}
        />,
      );
      expect(view.getByText('SHARED')).toBeTruthy();
    });

    test('the header text WRAPS instead of ending in an ellipsis', async () => {
      // "Harry Potter Exhibiti…" was the whole complaint. Two lines is the
      // cap: the list's parallax anchors assume rows of a uniform height.
      const view = await wideCard({ name: 'Harry Potter Exhibition 2026' });
      expect(view.getByText('Harry Potter Exhibition 2026').props.numberOfLines).toBe(2);
    });

    test('the band is the panel’s RIGHT-HAND END: half of it, full height', async () => {
      // Mark, 2026-12-30: "make the thumbnail be full height of the board and
      // border radius only on the right edge (matching the board panel border
      // radius)".
      const width = 402;
      const height = picturesHeightFor(width);
      const view = await render(
        <PhotoVaultBoardCard
          board={board}
          width={width}
          wide
          collageHeight={height}
          theme={theme}
          resolveCoverUrl={(path) => path}
          onPress={jest.fn()}
          onLongPress={jest.fn()}
        />,
      );

      const band = view.getByTestId('board-collage');
      const style = StyleSheet.flatten(band.props.style);
      // Half the PANEL, not half its content box: it reaches the edge rather
      // than sitting inside the padding.
      expect(Math.abs(style.width - width / 2)).toBeLessThanOrEqual(2);

      // FULL HEIGHT. The band is the panel's tallest child, so its own height
      // is the panel's height — nothing above it and nothing below it.
      expect(style.height).toBe(height);
      const panel = StyleSheet.flatten(view.getByLabelText(/^Warm interiors/).props.style);
      expect(panel.alignItems).toBe('stretch');
      expect(panel.paddingVertical).toBeUndefined();
      // A direct child of the panel, not of some inner body row — that is
      // what lets it reach all four of its own edges.
      expect(band.parent.props.accessibilityLabel).toMatch(/^Warm interiors/);

      // RIGHT EDGE ONLY, at the panel's own arc: square where it meets the
      // words, the panel's corners where it meets the page.
      expect(style.borderTopRightRadius).toBe(panel.borderRadius);
      expect(style.borderBottomRightRadius).toBe(panel.borderRadius);
      expect(style.borderRadius).toBe(0);
      expect(style.borderTopLeftRadius).toBeUndefined();

      // …and the band brings its own ground. A coverless board would
      // otherwise be a glyph floating with no band under it.
      expect(style.backgroundColor).toBe(theme.colors.surfaceHighlight);
      expect(style.backgroundColor).not.toBe(theme.colors.surfaceRaised);
    });

    test('the words are a column beside it, centred against the pictures', async () => {
      const view = await wideCard();
      const name = view.getByText('Warm interiors');
      const meta = view.getByText('47 items · 2d');

      expect(StyleSheet.flatten(name.props.style).textAlign).toBeUndefined();
      // Text > count row > the words column.
      const words = StyleSheet.flatten(meta.parent.parent.props.style);
      expect(words.flex).toBe(1);
      // Centred, which is the only alignment that reads once the band runs
      // the full height of the panel.
      expect(words.justifyContent).toBe('center');
      // The words keep the padding the panel gave up.
      expect(words.paddingLeft).toBe(14);
      expect(words.paddingRight).toBeGreaterThan(0);
    });

    test('NOTHING is drawn between the covers', async () => {
      // Mark, 2026-12-28: "remove the line in between the images". The panes
      // used to carry a two-pixel border in the page's colour; the shade
      // along the band's edges is what gives the covers their definition now.
      const view = await wideCard();
      const edges = [
        view.getByTestId('board-hero-pane'),
        ...view.getAllByTestId(/board-strip-pane-/),
      ].map((pane) => StyleSheet.flatten(pane.props.style));

      for (const pane of edges) {
        expect(pane.borderRightWidth).toBeUndefined();
        expect(pane.borderBottomWidth).toBeUndefined();
      }
    });

    test('the two-up collage is untouched — 65/35 and a stacked side column', async () => {
      const view = await render(
        <PhotoVaultBoardCard
          board={board}
          width={185}
          theme={theme}
          resolveCoverUrl={(path) => path}
          onPress={jest.fn()}
          onLongPress={jest.fn()}
        />,
      );
      expect(StyleSheet.flatten(view.getByTestId('board-hero-pane').props.style).width).toBe('65%');
      expect(view.queryAllByTestId(/board-strip-pane-/)).toHaveLength(0);
    });
  });

  // ── The shade, and the drift ─────────────────────────────────────────────
  describe('the covers’ depth', () => {
    test('each cover is darkened by a copy of ITSELF, multiplied', async () => {
      // Mark, 2026-12-28: "make the dark overlay be more of a multiply
      // overlay rather than just a normal low opacity overlay black". A flat
      // black at low alpha already is a multiply — by a uniform grey — which
      // is exactly why it flattened the pictures. The picture multiplied by
      // itself is what deepens the shadows and leaves the highlights.
      const view = await render(
        <PhotoVaultBoardCard
          board={board}
          width={402}
          wide
          collageHeight={129}
          theme={theme}
          resolveCoverUrl={(path) => `https://pond${path}`}
          onPress={jest.fn()}
          onLongPress={jest.fn()}
        />,
      );

      const layer = view.getByTestId('board-multiply-hero');
      const style = StyleSheet.flatten(layer.props.style);
      expect(style.mixBlendMode).toBe('multiply');
      // Part of the way to a full self-multiply — src² outright is a look,
      // not a shade.
      expect(style.opacity).toBeGreaterThan(0);
      expect(style.opacity).toBeLessThan(1);
      expect(layer.props.pointerEvents).toBe('none');

      // The SAME uri as the cover under it: the cache's bitmap a second
      // time, not a second fetch.
      expect(view.getByTestId('board-multiply-src-hero').props.source)
        .toEqual(view.getByTestId('board-cover-hero').props.source);
    });

    test('the band is its own stacking context, or a cover multiplies with the page', async () => {
      const view = await render(
        <PhotoVaultBoardCard
          board={board}
          width={402}
          wide
          collageHeight={129}
          theme={theme}
          resolveCoverUrl={(path) => path}
          onPress={jest.fn()}
          onLongPress={jest.fn()}
        />,
      );
      expect(StyleSheet.flatten(view.getByTestId('board-collage').props.style).isolation).toBe('isolate');
    });

    test('an empty board darkens nothing — there are no pictures', async () => {
      const view = await render(
        <PhotoVaultBoardCard
          board={{ ...board, covers: [] }}
          width={402}
          wide
          theme={theme}
          resolveCoverUrl={(path) => path}
          onPress={jest.fn()}
          onLongPress={jest.fn()}
        />,
      );
      expect(view.queryAllByTestId(/board-multiply-/)).toHaveLength(0);
    });

    test('the covers drift against the scroll, natively, when given an anchor', async () => {
      const scrollY = new Animated.Value(0);
      const view = await render(
        <PhotoVaultBoardCard
          board={board}
          width={402}
          wide
          collageHeight={129}
          scrollY={scrollY}
          anchorY={600}
          theme={theme}
          resolveCoverUrl={(path) => path}
          onPress={jest.fn()}
          onLongPress={jest.fn()}
        />,
      );

      // Every cover moves, not just the face.
      expect(view.getAllByTestId(/board-cover-drift-/)).toHaveLength(3);
      const layer = StyleSheet.flatten(view.getByTestId('board-cover-drift-hero').props.style);
      // OVERSCANNED by the drift distance: without this the pane shows a
      // strip of empty surface at each end of the travel.
      expect(layer.top).toBeLessThan(0);
      expect(layer.bottom).toBe(layer.top);
      expect(layer.top).toBe(-10);
    });

    test('…and holds perfectly still without one', async () => {
      // Every host but the one-per-row grid: no anchor, no transform, no
      // Animated node per cover.
      const view = await render(
        <PhotoVaultBoardCard
          board={board}
          width={185}
          theme={theme}
          resolveCoverUrl={(path) => path}
          onPress={jest.fn()}
          onLongPress={jest.fn()}
        />,
      );
      expect(view.queryAllByTestId(/board-cover-drift-/)).toHaveLength(0);
      expect(view.getAllByTestId(/board-cover-/)).toHaveLength(3);
    });
  });

  test('a card with the row to itself takes its caption up a step', async () => {
    // The grid's default is one board per row (Mark, 2026-12-28). The card is
    // then twice as wide, and type that was right at 186pt reads as a footnote
    // at 376 — but the hierarchy must not change with the density: still Bold
    // over Light, still a name with a note under it.
    const narrow = await render(
      <PhotoVaultBoardCard
        board={board}
        width={186}
        theme={theme}
        resolveCoverUrl={(path) => path}
        onPress={jest.fn()}
        onLongPress={jest.fn()}
      />,
    );
    const wide = await render(
      <PhotoVaultBoardCard
        board={board}
        width={376}
        wide
        theme={theme}
        resolveCoverUrl={(path) => path}
        onPress={jest.fn()}
        onLongPress={jest.fn()}
      />,
    );

    const title = (view) => StyleSheet.flatten(view.getByText('Warm interiors').props.style);
    const meta = (view) => StyleSheet.flatten(view.getByText('47 items · 2d').props.style);

    expect(title(wide).fontSize).toBeGreaterThan(title(narrow).fontSize);
    expect(meta(wide).fontSize).toBeGreaterThan(meta(narrow).fontSize);
    expect(meta(wide).fontSize).toBeLessThan(title(wide).fontSize);
    expect(title(wide).fontFamily).toBe('Figtree_700Bold');
    expect(meta(wide).fontFamily).toBe('Figtree_300Light');
    expect(meta(wide).color).toBe(theme.colors.textMuted);
  });

  test('badges a published board as SHARED, and says so to screen readers', async () => {
    const view = await render(
      <PhotoVaultBoardCard
        board={{ ...board, isLive: true }}
        width={180}
        theme={{ ...theme, colors: { ...theme.colors, accentInfo: '#38BDF8' } }}
        resolveCoverUrl={(path) => path}
        onPress={jest.fn()}
        onLongPress={jest.fn()}
      />,
    );

    expect(view.getByTestId('board-shared-badge')).toBeTruthy();
    expect(view.getByText('SHARED')).toBeTruthy();
    expect(view.getByLabelText('Warm interiors, 47 items, updated 2d, shared on the web')).toBeTruthy();
  });

  test('the badge opens share insights without opening the board', async () => {
    const onPress = jest.fn();
    const onPressShared = jest.fn();
    const view = await render(
      <PhotoVaultBoardCard
        board={{ ...board, isLive: true }}
        width={180}
        theme={{ ...theme, colors: { ...theme.colors, accentInfo: '#38BDF8' } }}
        resolveCoverUrl={(path) => path}
        onPress={onPress}
        onLongPress={jest.fn()}
        onPressShared={onPressShared}
      />,
    );

    await fireEvent.press(view.getByTestId('board-shared-badge'));

    expect(onPressShared).toHaveBeenCalledWith('Warm interiors');
    expect(onPress).not.toHaveBeenCalled();
  });

  test('shows nothing at all for a private board', async () => {
    const view = await render(
      <PhotoVaultBoardCard
        board={board}
        width={180}
        theme={theme}
        resolveCoverUrl={(path) => path}
        onPress={jest.fn()}
        onLongPress={jest.fn()}
      />,
    );

    expect(view.queryByTestId('board-shared-badge')).toBeNull();
    expect(view.queryByText('SHARED')).toBeNull();
  });

  // ── The caption's right end: who it is shared with, and the way in ────────
  //
  // The overflow arithmetic is pinned in utils/__tests__/faceStack.test.js;
  // these are about the CARD — that the cog is on every real board and nothing
  // else, that it reaches the sharing card, and that faces appear only when
  // there are people to draw.
  const people = (n) => Array.from({ length: n }, (_, i) => ({ userId: `u${i}`, name: `Person ${i}` }));
  const drawCard = (over = {}, props = {}) => render(
    <PhotoVaultBoardCard
      board={{ ...board, ...over }}
      width={186}
      theme={theme}
      resolveCoverUrl={(path) => path}
      onPress={jest.fn()}
      onLongPress={jest.fn()}
      onPressShareSettings={jest.fn()}
      {...props}
    />,
  );

  test('every real board carries a sharing cog, and it opens that board’s card', async () => {
    const onPressShareSettings = jest.fn();
    const view = await drawCard({}, { onPressShareSettings });
    await fireEvent.press(view.getByTestId('board-share-settings'));
    expect(onPressShareSettings).toHaveBeenCalledWith('Warm interiors');
  });

  test('All Photos has none — the whole library is not a thing you share', async () => {
    const view = await drawCard({ name: 'All Photos' }, { onPressShareSettings: undefined });
    expect(view.queryByTestId('board-share-settings')).toBeNull();
  });

  test('the cog is quiet at rest: a column of them must not compete with the covers', async () => {
    // Quiet is the muted INK now, not an opacity on primary ink — so the glyph
    // dims on press like the card it sits on, instead of being the one control
    // on the page that brightens.
    const view = await drawCard();
    const cog = view.getByTestId('board-share-settings');
    expect(view.getByTestId('board-cog-glyph').props.color).toBe(theme.colors.textMuted);
    const style = cog.props.style;
    const rest = StyleSheet.flatten(typeof style === 'function' ? style({ pressed: false }) : style);
    expect(rest.opacity).toBe(1);
  });

  test('its label counts the people', async () => {
    const view = await drawCard({ sharedWith: people(2) });
    expect(view.getByLabelText('Sharing for Warm interiors: 2 people')).toBeTruthy();
  });

  test('and counts one of them properly', async () => {
    const view = await drawCard({ sharedWith: people(1) });
    expect(view.getByLabelText('Sharing for Warm interiors: 1 person')).toBeTruthy();
  });

  test('a board shared with nobody draws no faces at all', async () => {
    const view = await drawCard();
    expect(view.getByLabelText('Sharing for Warm interiors')).toBeTruthy();
    expect(view.queryByText(/^\+\d+$/)).toBeNull();
  });

  test('more people than the caption can spare become a +n', async () => {
    const view = await drawCard({ sharedWith: people(6) });
    expect(view.getByText(/^\+\d+$/)).toBeTruthy();
  });

  test('a SHARED board keeps both its badge and its cog', async () => {
    // Both are pinned to the same end of one caption row; the stack is handed
    // less room when the badge is there rather than either being dropped.
    const view = await drawCard(
      { isLive: true, sharedWith: people(6) },
      { theme: { ...theme, colors: { ...theme.colors, accentInfo: '#38BDF8' } } },
    );
    expect(view.getByTestId('board-shared-badge')).toBeTruthy();
    expect(view.getByTestId('board-share-settings')).toBeTruthy();
  });

  test('renders a single quiet empty-board placeholder when covers are absent', async () => {
    const view = await render(
      <PhotoVaultBoardCard
        board={{ ...board, covers: [], count: 0, metadata: '0 items' }}
        width={180}
        theme={theme}
        resolveCoverUrl={(path) => path}
        onPress={jest.fn()}
        onLongPress={jest.fn()}
      />,
    );

    expect(view.getByTestId('board-empty-cover')).toBeTruthy();
    expect(view.queryAllByTestId(/board-cover-/)).toHaveLength(0);
  });
});

/**
 * A board whose every item is audio is a PLAYLIST — the pond stores both as
 * the same tag, so before this the grid showed playlists as ordinary boards
 * wearing album sleeves and tapping one opened a photo grid.
 */
describe('PhotoVaultBoardCard, a music board', () => {
  const musicBoard = {
    ...board,
    name: 'Deep Work',
    count: 12,
    isMusic: true,
    trackCount: 12,
    // The shape buildPhotoVaultBoards really produces: the card draws the
    // label and the age as separate nodes so they can carry different
    // weights, and reads `metadata` only for the accessibility line.
    itemLabel: '12 tracks',
    recency: '2d',
    metadata: '12 tracks · 2d',
  };
  const mount = (props = {}) => render(
    <PhotoVaultBoardCard
      board={musicBoard}
      width={180}
      theme={theme}
      resolveCoverUrl={(path) => path}
      onPress={jest.fn()}
      onLongPress={jest.fn()}
      onPressPlay={jest.fn()}
      {...props}
    />,
  );

  test('wears a play key and counts itself in tracks, not items', async () => {
    const view = await mount();
    expect(view.getByTestId('board-music-key')).toBeTruthy();
    expect(view.getByText(/12 tracks/)).toBeTruthy();
  });

  test('says it is a playlist to a screen reader', async () => {
    const view = await mount();
    expect(view.getByLabelText('Deep Work, playlist, 12 tracks, updated 2d')).toBeTruthy();
    expect(view.getByLabelText('Play Deep Work, 12 tracks')).toBeTruthy();
  });

  test('the key plays, and does NOT also open the board underneath it', async () => {
    const onPress = jest.fn();
    const onPressPlay = jest.fn();
    const view = await mount({ onPress, onPressPlay });
    fireEvent.press(view.getByTestId('board-music-key'));
    expect(onPressPlay).toHaveBeenCalledWith('Deep Work');
    expect(onPress).not.toHaveBeenCalled();
  });

  test('the key is a PAUSE while this board is the one playing', async () => {
    const view = await mount({ playing: true });
    expect(view.getByLabelText('Pause Deep Work')).toBeTruthy();
  });

  test('a photo board carries no key at all', async () => {
    const view = await render(
      <PhotoVaultBoardCard
        board={board}
        width={180}
        theme={theme}
        resolveCoverUrl={(path) => path}
        onPress={jest.fn()}
        onLongPress={jest.fn()}
        onPressPlay={jest.fn()}
      />,
    );
    expect(view.queryByTestId('board-music-key')).toBeNull();
  });

  test('a host with no player gets the mark and no key', async () => {
    const view = await mount({ onPressPlay: undefined });
    expect(view.queryByTestId('board-music-key')).toBeNull();
    expect(view.getByText(/12 tracks/)).toBeTruthy();
  });
});
