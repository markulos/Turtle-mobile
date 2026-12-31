import React from 'react';
import { Animated, StyleSheet } from 'react-native';
import { fireEvent, render, within } from '@testing-library/react-native';
import PhotoVaultBoardCard, { picturesHeightFor, overlayCogOpacity } from '../PhotoVaultBoardCard';
import * as nativeLoop from '../../../../utils/nativeLoop';
import { createLiveValue } from '../../../../utils/liveValue';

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
    // EXTRA BOLD, not semibold: the caption is a NAME with a note under it,
    // and at a half-step apart the two lines read as two labels instead.
    // 800 since 2026-12-30 ("make the header font weights more bold"); the
    // family is the weight, so a numeric fontWeight would do nothing at all.
    expect(title.fontFamily).toBe('Figtree_800ExtraBold');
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

    test('leads with the face, and divides the band by SHARE not by points', async () => {
      // The band used to be sized from its own height, because what it did
      // not take was what the words got. It spans the panel now, so the only
      // thing left to say is the proportion — and the face stops being
      // square, which it only ever was because the band was as tall as the
      // row (Mark, 2026-12-30: "make the thumbnail full width").
      const view = await wideCard();
      const hero = StyleSheet.flatten(view.getByTestId('board-hero-pane').props.style);

      expect(hero.flex).toBe(1);
      expect(hero.height).toBe('100%');
      expect(hero.width).toBeUndefined();
      expect(hero.aspectRatio).toBeUndefined();
    });

    test('…then a preview per further cover, and NO empty slot at full width', async () => {
      // An empty slot used to be drawn as the bare field, which was a sliver
      // at the end of a half-panel band. Full width it is not a sliver: a
      // one-item board came out 41% photograph and 59% grey. So the covers a
      // board HAS divide the band between them.
      const full = await wideCard();                        // four covers
      const two = await wideCard({ covers: ['/a', '/b'] });
      const one = await wideCard({ covers: ['/only'] });

      expect(full.getAllByTestId(/board-strip-pane-/)).toHaveLength(2);
      expect(two.getAllByTestId(/board-strip-pane-/)).toHaveLength(1);
      expect(one.queryAllByTestId(/board-strip-pane-/)).toHaveLength(0);

      // The face is always the widest thing in the band, whatever the count —
      // which is what makes "as many as it has" safe. The old fixed count was
      // guarding against dividing the width EQUALLY, not against this.
      const hero = StyleSheet.flatten(full.getByTestId('board-hero-pane').props.style);
      for (const view of [full, two]) {
        for (const pane of view.getAllByTestId(/board-strip-pane-/)) {
          const style = StyleSheet.flatten(pane.props.style);
          expect(style.flex).toBeGreaterThan(0);
          expect(style.flex).toBeLessThan(hero.flex);
          expect(style.width).toBeUndefined();
          expect(style.height).toBe('100%');
        }
      }

      // Every pane drawn is a photograph now; none is a hole.
      expect(full.getAllByTestId(/board-cover-/)).toHaveLength(3);
      expect(two.getAllByTestId(/board-cover-/)).toHaveLength(2);
      expect(one.getAllByTestId(/board-cover-/)).toHaveLength(1);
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

    test('the settings cog is OVERLAID on the pictures, in the panel’s corner', async () => {
      // Mark, 2026-12-30: "let the settings button be low opacity on the top
      // right corner of the overall board panel overlaid on top of the
      // thumbnail". That corner is the band's, so the cog is absolute and a
      // direct child of the panel rather than anything in the words.
      const view = await wideCard({}, { onPressShareSettings: jest.fn() });
      const cog = view.getByTestId('board-share-settings');
      const styleOf = (el) => StyleSheet.flatten(
        typeof el.props.style === 'function' ? el.props.style({ pressed: false }) : el.props.style,
      );
      const style = styleOf(cog);

      expect(style.position).toBe('absolute');
      expect(style.top).toBeGreaterThan(0);
      expect(style.right).toBeGreaterThan(0);
      expect(style.bottom).toBeUndefined();
      expect(style.left).toBeUndefined();
      // LOW OPACITY at rest — but not so low it cannot be found, since this
      // is the only way into a board's sharing from the grid.
      expect(style.opacity).toBe(overlayCogOpacity(false));
      expect(style.opacity).toBeLessThan(1);
      expect(style.opacity).toBeGreaterThanOrEqual(0.4);
      // …and it DIMS under the finger, like every other control on the card,
      // rather than being the one thing on the page that lights up. Asserted
      // on the rule itself: RNTL hands back a Pressable's RESOLVED style, so
      // the pressed branch is unreachable from the rendered tree.
      expect(overlayCogOpacity(true)).toBeLessThan(overlayCogOpacity(false));

      // A DIRECT child of the panel, not of the words — which is what lets
      // it sit in the panel's own corner, and leaves the title the whole
      // left half to itself.
      expect(cog.parent.props.accessibilityLabel).toMatch(/^Warm interiors/);
      // The target is still the full 44 (§3), bought with hitSlop.
      const slop = cog.props.hitSlop;
      expect(18 + slop.top + slop.bottom).toBeGreaterThanOrEqual(44);
      expect(18 + slop.left + slop.right).toBeGreaterThanOrEqual(44);
    });

    test('…in WHITE over the covers, and in the page’s ink when there are none', async () => {
      // The muted rung is a fraction of black chosen against a pale surface.
      // Over somebody's photograph it is whatever the photograph is, and on
      // a dark cover it disappears — so the overlay brings its own ink and a
      // soft shadow for the bright-sky case. A board with no covers has no
      // photograph to sit on, only the band's grey, so there it goes back.
      const over = await wideCard({}, { onPressShareSettings: jest.fn() });
      const bare = await wideCard({ covers: [] }, { onPressShareSettings: jest.fn() });

      const glyph = (v) => v.getByTestId('board-cog-glyph');
      expect(glyph(over).props.color).toBe('#FFFFFF');
      expect(StyleSheet.flatten(glyph(over).props.style).textShadowColor).toBeTruthy();
      expect(glyph(bare).props.color).toBe(theme.colors.textMuted);
      expect(glyph(bare).props.style).toBeNull();
    });

    test('a shared board still wears the DOT — the title has half a panel again', async () => {
      // The cog leaving for the pictures gave the title 26pt back; the caps
      // pill needs 86 of them, so it stays a dot. Same target, same label.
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
      // Mark, 2026-12-30: "bring the boards panels back to the vertical
      // 50-50 board with the thumbnail".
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
      // HALF the panel — the whole of the 50/50 split. The words flex into
      // what is left, so this is the only number the split needs.
      expect(style.width).toBe(width / 2);
      // FULL HEIGHT. The band is the panel's tallest child, so its own
      // height is the panel's — nothing above it and nothing below it.
      expect(style.height).toBe(height);

      const panel = StyleSheet.flatten(view.getByLabelText(/^Warm interiors/).props.style);
      expect(panel.alignItems).toBe('stretch');
      expect(panel.paddingVertical).toBeUndefined();
      // A direct child of the panel, not of some inner row — that is what
      // lets it reach both right corners.
      expect(band.parent.props.accessibilityLabel).toMatch(/^Warm interiors/);
      // RIGHT EDGE ONLY, at the panel's own arc: the panel's corners where
      // it meets the page, square where it meets the words.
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

      // Every cover moves, and they move as ONE layer. A layer per cover is
      // what took this page to 51 frames a second: React Native updates each
      // of them every frame of a scroll, for every mounted row.
      expect(view.getAllByTestId(/drift/)).toHaveLength(1);
      const band = view.getByTestId('board-drift');
      expect(within(band).getAllByTestId(/^board-cover-/)).toHaveLength(3);
      const layer = StyleSheet.flatten(band.props.style);
      expect(layer.transform).toHaveLength(1);
      // The panes still sit side by side inside it.
      expect(layer.flexDirection).toBe('row');
      // OVERSCANNED by the drift distance: without this the pane shows a
      // strip of empty surface at each end of the travel.
      expect(layer.top).toBeLessThan(0);
      expect(layer.bottom).toBe(layer.top);
      expect(layer.top).toBe(-10);
    });

    test('a sleeping card moves nothing and draws the same', async () => {
      const loop = jest.spyOn(nativeLoop, 'repeat');
      const card = (awake) => (
        <PhotoVaultBoardCard
          board={{ ...board, isLive: true }}
          width={402}
          wide
          collageHeight={129}
          scrollY={new Animated.Value(0)}
          anchorY={600}
          awake={awake}
          theme={theme}
          resolveCoverUrl={(path) => path}
          onPress={jest.fn()}
          onLongPress={jest.fn()}
        />
      );
      const view = await render(card(false));
      expect(StyleSheet.flatten(view.getByTestId('board-drift').props.style).transform).toBeUndefined();
      expect(loop).not.toHaveBeenCalled();
      // Still there, still pressable: asleep is about motion only.
      expect(view.getAllByTestId(/^board-cover-/)).toHaveLength(3);
      expect(view.getByTestId('board-shared-badge')).toBeTruthy();

      await view.rerender(card(true));
      expect(StyleSheet.flatten(view.getByTestId('board-drift').props.style).transform).toHaveLength(1);
      expect(loop).toHaveBeenCalledTimes(1);
      loop.mockRestore();
    });

    test('its shared dot rests while the page is behind another tab, and no card is drawn for it', async () => {
      const runs = [];
      const loop = jest.spyOn(nativeLoop, 'repeat').mockImplementation(() => {
        const run = { start: jest.fn(), stop: jest.fn() };
        runs.push(run);
        return run;
      });
      const front = createLiveValue(true);
      const cover = jest.fn((path) => path);
      const view = await render(
        <PhotoVaultBoardCard
          board={{ ...board, isLive: true }}
          width={170}
          front={front}
          theme={theme}
          resolveCoverUrl={cover}
          onPress={jest.fn()}
          onLongPress={jest.fn()}
        />,
      );
      expect(runs).toHaveLength(1);
      cover.mockClear();
      front.set(false);
      expect(runs[0].stop).toHaveBeenCalledTimes(1);
      front.set(true);
      expect(runs).toHaveLength(2);
      expect(runs[1].start).toHaveBeenCalledTimes(1);
      expect(cover).not.toHaveBeenCalled();
      await view.unmount();
      expect(runs[1].stop).toHaveBeenCalled();
      // Nobody is told once it has gone.
      front.set(false);
      expect(runs).toHaveLength(2);
      loop.mockRestore();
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
      expect(view.queryAllByTestId(/drift/)).toHaveLength(0);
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
    expect(title(wide).fontFamily).toBe('Figtree_800ExtraBold');
    expect(meta(wide).fontFamily).toBe('Figtree_300Light');
    expect(meta(wide).color).toBe(theme.colors.textMuted);
    // Both densities carry the SAME face — a board's name is a board's name,
    // and only its optical size moves with the card.
    expect(title(narrow).fontFamily).toBe(title(wide).fontFamily);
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
