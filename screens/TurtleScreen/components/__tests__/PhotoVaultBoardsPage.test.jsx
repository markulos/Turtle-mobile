import React from 'react';
import { Animated, Dimensions, Keyboard, StyleSheet, View } from 'react-native';
import { act, fireEvent, render, waitFor, within } from '@testing-library/react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { NavigationContext } from '@react-navigation/native';
import PhotoVaultBoardsPage, { windowFor } from '../PhotoVaultBoardsPage';
import { panelHeightFor, picturesHeightFor } from '../PhotoVaultBoardCard';

// How far a panel sits from the screen edge. The page's own constant, written
// out here for the same reason the two-up gutter is: a test that imports the
// number it is checking cannot catch the number changing.
const PANEL_INSET = 12;

jest.mock('react-native-vector-icons/MaterialCommunityIcons', () => 'Icon');
jest.mock('expo-image', () => ({ Image: 'ExpoImage' }));
jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'));

const theme = {
  mode: 'dark',
  colors: {
    background: '#000',
    surface: '#0a0a0a',
    surfaceElevated: '#111',
    surfaceRaised: '#131313',
    surfaceHighlight: '#1a1a1a',
    border: '#222',
    primary: '#fff',
    onPrimary: '#000',
    textPrimary: '#fff',
    textSecondary: '#aaa',
    textMuted: '#666',
  },
};

const boards = [{
  name: 'Warm interiors',
  covers: [],
  count: 47,
  latestDate: 1,
  metadata: '47 items · 2d',
}];

const renderPage = async (overrides = {}) => {
  const props = {
    boards,
    loading: false,
    error: null,
    hasLoadedAlbums: true,
    query: '',
    sortMode: 'recent',
    theme,
    topInset: 90,
    resolveCoverUrl: (path) => path,
    onQueryChange: jest.fn(),
    onSortModeChange: jest.fn(),
    onAdd: jest.fn(),
    onRetry: jest.fn(),
    onOpenBoard: jest.fn(),
    onLongPressBoard: jest.fn(),
    onCardPressIn: jest.fn(),
    onScroll: jest.fn(),
    onContentSizeChange: jest.fn(),
    onLayout: jest.fn(),
    ...overrides,
  };
  return { props, view: await render(<PhotoVaultBoardsPage {...props} />) };
};

describe('PhotoVaultBoardsPage', () => {
  test('keeps search and add directly visible and delegates input', async () => {
    const { props, view } = await renderPage();
    await fireEvent.changeText(view.getByLabelText('Search your boards'), 'warm');
    const addButton = view.getByLabelText('Add photos to a board');
    await fireEvent.press(addButton);

    expect(props.onQueryChange).toHaveBeenCalledWith('warm');
    expect(props.onAdd).toHaveBeenCalledTimes(1);
    expect(addButton.props.accessibilityRole).toBe('button');
    // A bare glyph in the reference, not a filled circle — so the visible box
    // is under 44pt and the accessible target comes from hitSlop instead.
    const addBox = StyleSheet.flatten(addButton.props.style);
    expect(addBox.backgroundColor).toBeUndefined();
    expect(addBox.width).toBe(44);
    expect(addButton.props.hitSlop).toEqual({ top: 8, bottom: 8, left: 8, right: 8 });
  });

  test('keeps the search field mounted across query renders so the keyboard stays up', async () => {
    // VirtualizedList renders a FUNCTION-valued ListHeaderComponent as
    // `<ListHeaderComponent />`. A header function defined in the render body has
    // a new identity every render, so React sees a NEW element type, unmounts the
    // old header, and mounts a fresh one — killing the focused TextInput and
    // closing the keyboard on every keystroke. An element keeps the type stable.
    const ref = React.createRef();
    await renderPage({ ref });
    const list = ref.current;

    expect(typeof list.props.ListHeaderComponent).not.toBe('function');
    expect(React.isValidElement(list.props.ListHeaderComponent)).toBe(true);
    expect(typeof list.props.ListEmptyComponent).not.toBe('function');
  });

  test('uses standard incremental-search input and keyboard behaviour', async () => {
    const ref = React.createRef();
    const { view } = await renderPage({ ref });
    const input = view.getByLabelText('Search your boards');
    const list = ref.current;

    expect(input.props.autoCorrect).toBe(false);
    expect(input.props.autoCapitalize).toBe('none');
    expect(input.props.spellCheck).toBe(false);
    expect(input.props.returnKeyType).toBe('search');
    expect(input.props.blurOnSubmit).toBe(false);
    // Tap a board while typing: one tap opens it, keyboard closes on drag.
    expect(list.props.keyboardShouldPersistTaps).toBe('handled');
    expect(list.props.keyboardDismissMode).toBe('on-drag');
  });

  test('shows an accessible 44-point search-clear button for a non-empty query', async () => {
    const { props, view } = await renderPage({ query: 'warm' });
    const clearButton = view.getByLabelText('Clear board search');

    expect(clearButton.props.accessibilityRole).toBe('button');
    expect(StyleSheet.flatten(clearButton.props.style)).toEqual(expect.objectContaining({
      width: 44,
      height: 44,
    }));

    await fireEvent.press(clearButton);
    expect(props.onQueryChange).toHaveBeenCalledWith('');
  });

  test('pins All Photos above the grid while not searching', async () => {
    const onOpenAllPhotos = jest.fn();
    const allPhotos = { name: 'All Photos', covers: [], count: 12480, metadata: '12480 items' };
    const { view } = await renderPage({ allPhotos, onOpenAllPhotos });

    const card = view.getByLabelText(/^All Photos, 12480 items/);
    expect(card).toBeTruthy();

    await fireEvent.press(card);
    expect(onOpenAllPhotos).toHaveBeenCalledWith('All Photos');
  });

  test('ALL PHOTOS TAKES THE WHOLE SCREEN, edge to edge', async () => {
    // Mark, 2026-11-26: "make the all photos viewer portion extend full
    // width, no border radius". Everything else on this page sits in the 7pt
    // gutter because the gutter is what divides one board from its
    // neighbour. All Photos has no neighbour — it is the library — so the
    // card is the screen's own width and the slot around it gives back the
    // page's padding to get there. Half of this done is a card that overruns
    // its own gutter and sits 7pt off centre.
    const allPhotos = { name: 'All Photos', covers: [], count: 12480, metadata: '12480 items' };
    const { view } = await renderPage({ allPhotos });

    const screen = Dimensions.get('window').width;
    const card = view.getByLabelText(/^All Photos, 12480 items/);
    expect(StyleSheet.flatten(card.props.style).width).toBe(screen);

    // Scoped to THIS card — the grid below is full of collages, and they are
    // the ones that must keep their corners.
    const collage = within(card).getByTestId('board-collage');
    expect(StyleSheet.flatten(collage.props.style).borderRadius).toBe(0);
  });

  test('takes All Photos away while searching — it is not a result', async () => {
    const allPhotos = { name: 'All Photos', covers: [], count: 12480, metadata: '12480 items' };
    // Pinned during a search it sat above the matches pretending to be one,
    // and matched every query precisely because it was never filtered.
    const { view } = await renderPage({ allPhotos, boards: [], query: 'zzz' });

    expect(view.queryByLabelText(/^All Photos/)).toBeNull();
    expect(view.getByText('No boards match “zzz”.')).toBeTruthy();
  });

  test('omits the All Photos card when the caller supplies none', async () => {
    const { view } = await renderPage();
    expect(view.queryByLabelText(/^All Photos/)).toBeNull();
  });

  test('the placeholder is our own Text, and it leaves as soon as there is a query', async () => {
    // iOS draws the `placeholder` prop OUTSIDE the app's text pipeline, so
    // under Figtree it came out wide-tracked and off-size. components/
    // AppTextInput keeps that prop — VoiceOver and getByPlaceholderText both
    // hang off it — but makes it TRANSPARENT and draws a real <Text> instead.
    const empty = await renderPage();
    const input = empty.view.getByLabelText('Search your boards');
    expect(input.props.placeholder).toBe('Search your boards');
    expect(input.props.placeholderTextColor).toBe('transparent');

    const placeholder = empty.view.getByTestId('board-search-placeholder');
    expect(placeholder.props.children).toBe('Search your boards');
    // Invisible to touch and to a screen reader — the field already carries
    // the label, and a second copy would be read twice.
    expect(placeholder.props.pointerEvents).toBe('none');
    expect(placeholder.props.accessible).toBe(false);
    // Same size as the text it stands in for, and no tracking of its own.
    const style = StyleSheet.flatten(placeholder.props.style);
    expect(style.fontSize).toBe(15);
    expect(style.letterSpacing).toBeUndefined();

    const typed = await renderPage({ query: 'warm' });
    expect(typed.view.queryByTestId('board-search-placeholder')).toBeNull();
  });

  test('renders sort chips in a horizontal non-wrapping scroller', async () => {
    const { props, view } = await renderPage();
    const sortScroll = view.getByTestId('board-sort-scroll');
    await fireEvent.press(view.getByText('A–Z'));
    await fireEvent.press(view.getByText('Largest'));

    expect(sortScroll.props.horizontal).toBe(true);
    expect(sortScroll.props.showsHorizontalScrollIndicator).toBe(false);
    expect(StyleSheet.flatten(sortScroll.props.contentContainerStyle).flexWrap).not.toBe('wrap');
    expect(props.onSortModeChange).toHaveBeenNthCalledWith(1, 'alphabetical');
    expect(props.onSortModeChange).toHaveBeenNthCalledWith(2, 'largest');
  });

  test('uses a high-contrast checked selected chip and 44-point sort targets via hitSlop', async () => {
    const { view } = await renderPage();
    const selected = view.getByLabelText('Sort boards by recent');
    const alphabetical = view.getByLabelText('Sort boards by alphabetical');
    const largest = view.getByLabelText('Sort boards by largest');

    expect(view.getByLabelText('Sort boards by recent').props.accessibilityState).toEqual({ selected: true });
    expect(selected.props.accessibilityRole).toBe('button');
    // 34pt visible pill (reference proportions) + 8pt hitSlop per side = a 50pt
    // target, so matching the design never shrank the tap area.
    expect(StyleSheet.flatten(selected.props.style)).toEqual(expect.objectContaining({
      height: 34,
      backgroundColor: theme.colors.primary,
    }));
    expect(selected.props.hitSlop).toEqual({ top: 8, bottom: 8, left: 8, right: 8 });
    expect(StyleSheet.flatten(view.getByText('Recent').props.style).color).toBe(theme.colors.onPrimary);
    expect(view.getByTestId('sort-selected-recent')).toBeTruthy();

    for (const chip of [alphabetical, largest]) {
      expect(chip.props.accessibilityRole).toBe('button');
      const box = StyleSheet.flatten(chip.props.style);
      expect(box.height + chip.props.hitSlop.top + chip.props.hitSlop.bottom).toBeGreaterThanOrEqual(44);
      expect(box.borderWidth).toBeUndefined();   // borderless: the fill carries the chip
    }
  });

  // ── Density: one board per row, or two ───────────────────────────────────
  // Mark, 2026-12-28: "make every board be one row on its own, with the
  // ability to change it in the board page settings to be two — top right".
  describe('one board per row', () => {
    beforeEach(() => AsyncStorage.clear());

    test('is the default, and the board is a panel inset from the screen', async () => {
      // Mark, 2026-12-30: "change each of these boards to be a border radius
      // panel". The full-bleed row it replaces WAS the screen's width; a
      // panel is the screen less its inset, on both sides.
      const ref = React.createRef();
      const { view } = await renderPage({ ref });

      expect(ref.current.props.numColumns).toBe(1);
      // A single-column list may carry no columnWrapperStyle — RN warns.
      expect(ref.current.props.columnWrapperStyle).toBeUndefined();

      const screen = Dimensions.get('window').width;
      const panel = view.getByLabelText('Warm interiors, 47 items, updated 2d');
      const box = StyleSheet.flatten(panel.props.style);
      const panelW = screen - PANEL_INSET * 2;
      expect(box.width).toBe(panelW);
      expect(box.borderRadius).toBeGreaterThan(0);
      // Lighter than the page it sits on (Mark, 2026-12-30).
      expect(box.backgroundColor).toBe(theme.colors.surfaceRaised);

      // The pictures are the panel's right-hand half, running its full
      // height, with the height following from that width rather than from a
      // number tuned against the old row.
      const band = StyleSheet.flatten(within(panel).getByTestId('board-collage').props.style);
      expect(band.height).toBe(panelHeightFor(panelW, Dimensions.get('window').fontScale));
      expect(band.aspectRatio).toBeUndefined();
      expect(band.width).toBe(panelW / 2);
      // Rounded on the right edge only, matching the panel's own arc.
      expect(band.borderTopRightRadius).toBe(box.borderRadius);
      expect(band.borderBottomRightRadius).toBe(box.borderRadius);
      expect(band.borderRadius).toBe(0);
    });

    test('NO rule between panels — the gutter is what divides them', async () => {
      // The ridge was right while the rows bled off both edges (Mark,
      // 2026-12-28). A panel carries its own edge, so a rule drawn in the
      // gutter on top of it would be the chrome twice.
      const ref = React.createRef();
      await renderPage({ ref });
      expect(ref.current.props.ItemSeparatorComponent).toBeUndefined();
    });

    // Its own test, not a second half: a press into a tree after another has
    // been mounted does not settle (the act() family in the mobile jest
    // memory).
    test('…and two-up has none either — a gutter already divides those cards', async () => {
      const ref = React.createRef();
      const { view } = await renderPage({ ref });

      await fireEvent.press(view.getByLabelText('Show boards two to a row'));
      await waitFor(() => expect(ref.current.props.numColumns).toBe(2));
      expect(ref.current.props.ItemSeparatorComponent).toBeUndefined();
    });

    test('the key at the top right asks for two, and the grid obeys', async () => {
      const ref = React.createRef();
      const { view } = await renderPage({ ref });

      const key = view.getByLabelText('Show boards two to a row');
      await fireEvent.press(key);

      await waitFor(() => expect(ref.current.props.numColumns).toBe(2));
      const screen = Dimensions.get('window').width;
      const card = view.getByLabelText('Warm interiors, 47 items, updated 2d');
      expect(StyleSheet.flatten(card.props.style).width).toBe((screen - 14 - 7) / 2);
      // Two-up is the old grid exactly: the gutter is what divides one board
      // from the next, so the corners come back with it.
      const collage = StyleSheet.flatten(within(card).getByTestId('board-collage').props.style);
      expect(collage.borderRadius).toBe(9);
      expect(collage.aspectRatio).toBeCloseTo(1.48, 2);
      // …and it now offers the way back.
      expect(view.getByLabelText('Show boards one to a row')).toBeTruthy();
    });

    test('the choice is remembered between sessions', async () => {
      const first = await renderPage();
      await fireEvent.press(first.view.getByLabelText('Show boards two to a row'));
      await waitFor(() => expect(AsyncStorage.getItem('vault.boardColumns.v1')).resolves.toBe('2'));

      // A cold start reads it back rather than falling to the default.
      const ref = React.createRef();
      await renderPage({ ref });
      await waitFor(() => expect(ref.current.props.numColumns).toBe(2));
    });

    // The parallax needs every row's y, and a card cannot measure its own —
    // `onLayout` inside a list cell reports a position relative to that cell,
    // which is always zero. The page measures the header, states one height for
    // every row and does the arithmetic; until it has, nothing drifts.
    test('the covers drift only once the page knows where its rows are', async () => {
      const withCovers = [{ ...boards[0], covers: ['/a', '/b', '/c', '/d'] }];
      const { view } = await renderPage({ scrollY: new Animated.Value(0), boards: withCovers });
      const drift = () => StyleSheet.flatten(view.getByTestId('board-drift').props.style).transform;
      expect(drift()).toBeUndefined();

      await fireEvent(view.getByTestId('boards-grid-header'), 'layout', { nativeEvent: { layout: { height: 300, width: 402 } } });
      expect(drift()).toHaveLength(1);
    });

    const library = (n) => Array.from({ length: n }, (_, i) => ({ ...boards[0], name: `Board ${i}` }));

    // Building rows is what costs a fling its frames, so a real library is
    // built once and kept; and the list knows its full length from the start.
    test('the list keeps a whole library mounted and lays it out by arithmetic', async () => {
      const ref = React.createRef();
      const { view } = await renderPage({ ref });
      await fireEvent(view.getByTestId('boards-grid-header'), 'layout', { nativeEvent: { layout: { height: 300, width: 402 } } });
      const { getItemLayout, contentContainerStyle } = ref.current.props;
      const above = 300 + StyleSheet.flatten(contentContainerStyle).paddingTop;
      const slot = StyleSheet.flatten(view.getByTestId('board-slot').props.style);
      const step = slot.height + slot.marginBottom;

      // WHOLE from the top, where only the half below counts. A fixed twenty
      // screens fell six short of a real library on a phone: every trip to the
      // top threw the last boards away and every way down built them again.
      const { height } = Dimensions.get('window');
      for (const rows of [1, 30, 113, 270, 400]) {
        expect(((windowFor(rows, step) - 1) / 2) * height).toBeGreaterThanOrEqual(rows * step);
        expect(((windowFor(rows, step) - 1) / 2) * height).toBeLessThan(rows * step + 3 * height);
      }
      // Past that a library costs too much memory to hold, and is windowed.
      expect(windowFor(401, step)).toBe(41);
      expect(windowFor(5000, step)).toBe(41);
      expect(getItemLayout(null, 0)).toEqual({ index: 0, length: step, offset: above });
      expect(getItemLayout(null, 112)).toEqual({ index: 112, length: step, offset: above + 112 * step });

      // …and what is mounted but off screen is not walked on every frame.
      expect(ref.current.props.removeClippedSubviews).toBe(true);

      // Two-up cards and search rows are other shapes, so neither may use it.
      await fireEvent.press(view.getByLabelText('Show boards two to a row'));
      await waitFor(() => expect(ref.current.props.numColumns).toBe(2));
      expect(ref.current.props.getItemLayout).toBeUndefined();
      const found = React.createRef();
      await renderPage({ ref: found, query: 'warm' });
      expect(found.current.props.getItemLayout).toBeUndefined();
    });

    test('the rest of the library is built when the list is still, never while it moves', async () => {
      jest.useFakeTimers();
      try {
        const ref = React.createRef();
        await renderPage({ ref, boards: library(40) });
        const slot = panelHeightFor(Dimensions.get('window').width - 24) + 10;
        const list = () => ref.current.props;
        const wait = (ms) => act(async () => { jest.advanceTimersByTime(ms); });
        expect(list().windowSize).toBe(5);

        // A finger lands before it was still for long enough, then flings.
        await wait(200);
        await act(async () => list().onScrollBeginDrag());
        await wait(2000);
        await act(async () => list().onScrollEndDrag());
        await act(async () => list().onMomentumScrollBegin());
        await wait(2000);
        expect(list().windowSize).toBe(5);

        // At rest it grows by small steps, never the lot at once.
        await act(async () => list().onMomentumScrollEnd());
        await wait(300);
        expect(list().windowSize).toBe(6);
        expect(list().maxToRenderPerBatch).toBeLessThanOrEqual(5);

        // A finger stops it where it is, and the next rest carries on.
        await act(async () => list().onScrollBeginDrag());
        await wait(2000);
        expect(list().windowSize).toBe(6);
        await act(async () => list().onScrollEndDrag());
        for (let i = 0; i < 30; i += 1) await wait(100);
        expect(list().windowSize).toBe(windowFor(40, slot));
      } finally {
        jest.useRealTimers();
      }
    });

    test('nothing is built while another page or another tab is in front', async () => {
      jest.useFakeTimers();
      try {
        const ref = React.createRef();
        const told = {};
        const nav = {
          isFocused: () => true,
          addListener: (name, fn) => { told[name] = fn; return () => {}; },
        };
        const page = (props) => (
          <NavigationContext.Provider value={nav}>
            <PhotoVaultBoardsPage {...props} />
          </NavigationContext.Provider>
        );
        const { props } = await renderPage({ boards: library(40) });
        const view = await render(page({ ...props, ref, pageActive: true }));
        const size = () => ref.current.props.windowSize;
        const wait = (ms) => act(async () => { jest.advanceTimersByTime(ms); });
        await wait(300);
        expect(size()).toBe(6);

        // Off to the Planner: it stops where it is, whatever the list says…
        await act(async () => told.blur());
        await act(async () => ref.current.props.onMomentumScrollEnd());
        await wait(3000);
        expect(size()).toBe(6);
        // …and carries on when the Library is back.
        await act(async () => told.focus());
        await wait(300);
        expect(size()).toBe(7);

        // The same for a board opened over it, or Music beside it.
        await view.rerender(page({ ...props, ref, pageActive: false }));
        await wait(3000);
        expect(size()).toBe(7);
        await view.rerender(page({ ...props, ref, pageActive: true }));
        await wait(300);
        expect(size()).toBe(8);
      } finally {
        jest.useRealTimers();
      }
    });

    test('a panel is as tall as its pictures, until big text needs more', () => {
      expect(panelHeightFor(366)).toBe(picturesHeightFor(366));
      expect(panelHeightFor(366, 1.5)).toBe(103);
    });

    test('only the rows near the screen move, and they follow the scroll', async () => {
      const many = Array.from({ length: 60 }, (_, i) => ({
        ...boards[0], name: `Board ${i}`, covers: ['/a', '/b', '/c'],
      }));
      const ref = React.createRef();
      const page = await renderPage({ ref, scrollY: new Animated.Value(0), boards: many });
      await fireEvent(page.view.getByTestId('boards-grid-header'), 'layout', { nativeEvent: { layout: { height: 300, width: 402 } } });
      // A finger is down, so the list is not adding rows meanwhile.
      await act(async () => ref.current.props.onScrollBeginDrag());
      const { renderItem } = ref.current.props;
      const rows = await render(
        <>{many.map((item, index) => <View key={item.name} testID={`row-${index}`}>{renderItem({ item, index }).props.children}</View>)}</>,
      );
      const awakeAt = (index) => !!StyleSheet.flatten(
        within(rows.getByTestId(`row-${index}`)).getByTestId('board-drift').props.style,
      ).transform;

      expect([0, 9, 29].map(awakeAt)).toEqual([true, true, true]);
      expect([30, 59].map(awakeAt)).toEqual([false, false]);

      // The 35th board reaches the top of the screen. The rows hear of it, the
      // page does not: drawing it again held JavaScript for 180 ms, twice a
      // second, all through a fling over 270 boards.
      await act(async () => ref.current.props.onViewableItemsChanged({ viewableItems: [{ index: 35 }] }));
      expect(ref.current.props.renderItem).toBe(renderItem);
      expect([0, 19].map(awakeAt)).toEqual([false, false]);
      // On screen, and a full screen either side of it.
      expect([20, 35, 45, 55].map(awakeAt)).toEqual([true, true, true, true]);
    });

    test('the cards hear when the page leaves the front and when it is back', async () => {
      const ref = React.createRef();
      const { props, view } = await renderPage({ ref });
      const front = ref.current.props.renderItem({ item: boards[0], index: 0 }).props.children.props.front;
      expect(front.get()).toBe(true);
      await view.rerender(<PhotoVaultBoardsPage {...props} ref={ref} pageActive={false} />);
      expect(front.get()).toBe(false);
      await view.rerender(<PhotoVaultBoardsPage {...props} ref={ref} pageActive={true} />);
      expect(front.get()).toBe(true);
    });

    test('the last board can scroll clear of the dock', async () => {
      const ref = React.createRef();
      await renderPage({ ref, bottomInset: 111 });
      // No header to hide here, so no lift: the dock and a breath.
      expect(StyleSheet.flatten(ref.current.props.contentContainerStyle).paddingBottom).toBe(111 + 24);
    });

    test('new handlers and one changed board redraw one card, and the newest handler answers', async () => {
      const three = ['A', 'B', 'C'].map((name) => ({ ...boards[0], name, covers: [`/${name}`] }));
      const resolveCoverUrl = jest.fn((path) => path);
      const first = jest.fn();
      const second = jest.fn();
      const { props, view } = await renderPage({ boards: three, resolveCoverUrl, onOpenBoard: first });
      resolveCoverUrl.mockClear();

      await view.rerender(
        <PhotoVaultBoardsPage
          {...props}
          boards={[three[0], { ...three[1], count: 48 }, three[2]]}
          onOpenBoard={second}
          onLongPressBoard={jest.fn()}
        />,
      );
      expect([...new Set(resolveCoverUrl.mock.calls.map(([path]) => path))]).toEqual(['/B']);

      await fireEvent.press(view.getByLabelText(/^A, /));
      expect(first).not.toHaveBeenCalled();
      expect(second).toHaveBeenCalledWith('A');
    });

    test('two-up never drifts — that much travel inside a small pane is a wobble', async () => {
      const scrollY = new Animated.Value(0);
      const withCovers = [{ ...boards[0], covers: ['/a', '/b', '/c', '/d'] }];
      const ref = React.createRef();
      const { view } = await renderPage({ ref, scrollY, boards: withCovers });
      await fireEvent.press(view.getByLabelText('Show boards two to a row'));
      await waitFor(() => expect(ref.current.props.numColumns).toBe(2));

      expect(view.queryByTestId('board-drift')).toBeNull();
    });

    test('the key is a 44-point target and leaves with the sort chips during a search', async () => {
      const browsing = await renderPage();
      const key = browsing.view.getByLabelText('Show boards two to a row');
      const style = key.props.style;
      const box = StyleSheet.flatten(typeof style === 'function' ? style({ pressed: false }) : style);
      expect(box.height + key.props.hitSlop.top + key.props.hitSlop.bottom).toBeGreaterThanOrEqual(44);
      // Same pill as the sort chips it stands beside, not a floating button.
      expect(box.height).toBe(34);

      // Searching is a single column of name rows whatever the density is, so
      // the control would describe nothing.
      const searching = await renderPage({ query: 'warm' });
      expect(searching.view.queryByTestId('board-layout-toggle')).toBeNull();
    });
  });

  test('opens a rendered board', async () => {
    const { props, view } = await renderPage();
    await fireEvent.press(view.getByLabelText('Warm interiors, 47 items, updated 2d'));
    expect(props.onOpenBoard).toHaveBeenCalledWith('Warm interiors');
  });

  test('shows a searchable empty state and a library-empty add action', async () => {
    const searched = await renderPage({ boards: [], query: 'missing' });
    expect(searched.view.getByText('No boards match “missing”.')).toBeTruthy();

    const empty = await renderPage({ boards: [], query: '' });
    expect(empty.view.getByText('Create your first board by adding photos.')).toBeTruthy();
    const addAction = empty.view.getByLabelText('Add photos to create a board');
    expect(addAction.props.accessibilityRole).toBe('button');
    expect(StyleSheet.flatten(addAction.props.style).minHeight).toBeGreaterThanOrEqual(44);
    await fireEvent.press(addAction);
    expect(empty.props.onAdd).toHaveBeenCalledTimes(1);
  });

  test('shows an accessible 44-point retry action on initial load failure', async () => {
    const failed = await renderPage({
      boards: [],
      error: 'Unable to load boards',
      hasLoadedAlbums: false,
    });
    const retry = failed.view.getByLabelText('Retry loading boards');
    await fireEvent.press(retry);

    expect(failed.props.onRetry).toHaveBeenCalledTimes(1);
    expect(retry.props.accessibilityRole).toBe('button');
    expect(StyleSheet.flatten(retry.props.style).minHeight).toBeGreaterThanOrEqual(44);
  });

  test('shows initial skeletons despite the seeded Phone Uploads board', async () => {
    const loading = await renderPage({
      boards: [{ ...boards[0], name: 'Phone Uploads' }],
      loading: true,
      hasLoadedAlbums: false,
    });

    // Seven, because the default density is one board to a LIST ROW: as many
    // as fill a screen, not a fixed number.
    expect(loading.view.getAllByTestId(/board-skeleton-/)).toHaveLength(7);
    expect(loading.view.queryByLabelText('Phone Uploads, 47 items, updated 2d')).toBeNull();
  });

  test('shows a blocking initial error despite the seeded Phone Uploads board', async () => {
    const unsafeError = 'upstream token=secret failed at https://internal.example';
    const failed = await renderPage({
      boards: [{ ...boards[0], name: 'Phone Uploads' }],
      loading: false,
      error: unsafeError,
      hasLoadedAlbums: false,
    });

    expect(failed.view.getByText('Unable to load boards')).toBeTruthy();
    expect(failed.view.queryByText('Couldn’t refresh boards.')).toBeNull();
    expect(failed.view.queryByText(unsafeError)).toBeNull();
    expect(failed.view.queryByLabelText('Phone Uploads, 47 items, updated 2d')).toBeNull();
  });

  test('keeps retained boards visible behind a safe retry banner after a refresh failure', async () => {
    const unsafeError = 'upstream token=secret failed at https://internal.example';
    const { props, view } = await renderPage({ error: unsafeError, hasLoadedAlbums: true });

    expect(view.getByText('Couldn’t refresh boards.')).toBeTruthy();
    expect(view.queryByText(unsafeError)).toBeNull();
    expect(view.getByLabelText('Warm interiors, 47 items, updated 2d')).toBeTruthy();

    const retry = view.getByLabelText('Retry loading boards');
    expect(StyleSheet.flatten(retry.props.style).minHeight).toBeGreaterThanOrEqual(44);
    await fireEvent.press(retry);
    expect(props.onRetry).toHaveBeenCalledTimes(1);
  });

  test('prioritizes a load error over initial-load skeletons', async () => {
    const failed = await renderPage({
      boards: [],
      loading: true,
      error: 'Unable to load boards',
      hasLoadedAlbums: false,
    });

    expect(failed.view.getByText('Unable to load boards')).toBeTruthy();
    expect(failed.view.queryAllByTestId(/board-skeleton-/)).toHaveLength(0);
    await fireEvent.press(failed.view.getByText('Retry'));
    expect(failed.props.onRetry).toHaveBeenCalledTimes(1);
  });

  test('keeps refresh-error banner semantics after search filters retained data to zero', async () => {
    const unsafeError = 'upstream token=secret failed at https://internal.example';
    const failedRefresh = await renderPage({
      boards: [],
      query: 'missing',
      error: unsafeError,
      hasLoadedAlbums: true,
    });

    expect(failedRefresh.view.getByText('Couldn’t refresh boards.')).toBeTruthy();
    expect(failedRefresh.view.getByText('No boards match “missing”.')).toBeTruthy();
    expect(failedRefresh.view.queryByText('Unable to load boards')).toBeNull();
    expect(failedRefresh.view.queryByText(unsafeError)).toBeNull();
  });

  // ── Search mode: the field takes the screen, results come back as rows ────
  // The grid spends a whole screen on four collages. Searching, you are after
  // ONE board by name — so the page turns into a name column (Instagram's user
  // search), the chrome above the field steps aside, and the matches start
  // directly under it.
  test('searching swaps the two-up grid for single-column rows', async () => {
    const ref = React.createRef();
    const { view } = await renderPage({ ref, query: 'warm' });

    expect(ref.current.props.numColumns).toBe(1);
    // Rows, not cards: the card builds a three-pane collage, the row does not.
    expect(view.queryByTestId('board-collage')).toBeNull();
    expect(view.getByLabelText('Warm interiors, 47 items')).toBeTruthy();
  });

  test('a search takes the sort chips away and keeps the field', async () => {
    const browsing = await renderPage();
    expect(browsing.view.getByTestId('board-sort-scroll')).toBeTruthy();

    const searching = await renderPage({ query: 'warm' });
    // Nothing between the field and the first match.
    expect(searching.view.queryByTestId('board-sort-scroll')).toBeNull();
    expect(searching.view.getByLabelText('Search your boards')).toBeTruthy();
  });

  test('reports search mode so the vault header can stand down', async () => {
    const onSearchActiveChange = jest.fn();
    const { view } = await renderPage({ query: 'warm', onSearchActiveChange });

    expect(onSearchActiveChange).toHaveBeenCalledWith(true);
    expect(view.getByTestId('board-search-cancel')).toBeTruthy();
  });

  // Cancel is one movement, and the trick to it is that WHAT IS ON SCREEN and
  // WHAT THE PARENT HOLDS part company for its duration.
  //
  // Clearing the query is the expensive half — the parent rebuilds every board
  // model from the filtered set back to the full one, rebuilds the A–Z index
  // off that, and mounts the rail. It goes on the FIRST frame, so that work
  // happens while the native glide runs (the UI thread does not care that JS is
  // busy) instead of landing in one long frame at the end, which is what made
  // the close stutter. The page is held still meanwhile by a frozen copy.
  test('Cancel clears the query at once but holds the screen until the page lands', async () => {
    const onSearchActiveChange = jest.fn();
    const onQueryChange = jest.fn();
    const dismiss = jest.spyOn(Keyboard, 'dismiss');
    dismiss.mockClear();
    const { props, view } = await renderPage({ query: 'warm', onSearchActiveChange, onQueryChange });

    await fireEvent.press(view.getByTestId('board-search-cancel'));

    // Keyboard, header and query all go on frame one, together.
    expect(dismiss).toHaveBeenCalledTimes(1);
    expect(onSearchActiveChange).toHaveBeenLastCalledWith(false);
    expect(onQueryChange).toHaveBeenCalledWith('');

    // The parent obeys immediately — and NOTHING the user can see may move.
    // Still in search posture: the sort chips have not come back, and the
    // field still reads what they typed rather than blanking under them.
    view.rerender(<PhotoVaultBoardsPage {...props} query="" />);
    expect(view.queryByTestId('board-sort-scroll')).toBeNull();
    expect(view.getByLabelText('Search your boards').props.value).toBe('warm');
    expect(view.queryByTestId('board-search-placeholder')).toBeNull();

    // Only once the glide has landed does the grid come back.
    await waitFor(() => expect(view.queryByTestId('board-sort-scroll')).toBeTruthy());
    expect(view.getByLabelText('Search your boards').props.value).toBe('');
    dismiss.mockRestore();
  });

  // NOT COVERED HERE: re-focusing the field mid-glide, which must take the exit
  // back (cancelRunRef makes the pending landing a no-op, and onFocus drops the
  // frozen copy). A test for it re-focuses while the exit timing is still in
  // flight, and an animation crossing a test boundary in this harness leaves
  // every LATER test in the file rendering nothing — draining it inside act()
  // did not help. The behaviour is real; the harness is what is missing.

  // Both keys are MOUNTED at all times now, and which one is live is decided by
  // pointerEvents rather than by rendering one of them. That is deliberate: the
  // field is flex:1, so unmounting the trailing key would let it grow into the
  // freed space and relayout the row mid-animation, which is exactly what the
  // slide is there to avoid. So the invariant to hold is not "only one exists"
  // — it is "only one can be pressed".
  test('only one of add / back is reachable at a time', async () => {
    const browsing = await renderPage();
    await fireEvent.press(browsing.view.getByLabelText('Add photos to a board'));
    expect(browsing.props.onAdd).toHaveBeenCalled();
    // The back key sits over the field's leading edge while browsing; if it
    // were live it would eat the tap that opens search.
    await fireEvent.press(browsing.view.getByTestId('board-search-cancel'));
    expect(browsing.props.onQueryChange).not.toHaveBeenCalled();

    const searching = await renderPage({ query: 'warm' });
    await fireEvent.press(searching.view.getByLabelText('Add photos to a board'));
    expect(searching.props.onAdd).not.toHaveBeenCalled();
    expect(searching.view.getByLabelText('Cancel board search')).toBeTruthy();
  });

  test('opens a board from a result row', async () => {
    const { props, view } = await renderPage({ query: 'warm' });
    await fireEvent.press(view.getByLabelText('Warm interiors, 47 items'));
    expect(props.onOpenBoard).toHaveBeenCalledWith('Warm interiors');
  });

  // `keyboardShouldPersistTaps="handled"` hands the tap to the row with the
  // keyboard still up, so opening a result has to drop it itself — otherwise
  // the board slides in under a keyboard nothing is typing into.
  test('drops the keyboard when a result is opened, without leaving search', async () => {
    // jest-expo's Keyboard.dismiss is already a mock, so spyOn hands back the
    // SAME function every test shares — clear it or you count the whole file.
    const dismiss = jest.spyOn(Keyboard, 'dismiss');
    dismiss.mockClear();
    const onSearchActiveChange = jest.fn();
    const { props, view } = await renderPage({ query: 'warm', onSearchActiveChange });

    await fireEvent.press(view.getByLabelText('Warm interiors, 47 items'));

    expect(dismiss).toHaveBeenCalledTimes(1);
    expect(props.onOpenBoard).toHaveBeenCalledWith('Warm interiors');
    // Only the keyboard. Come back from the board and the query — and the
    // results you were picking from — are still there.
    expect(props.onQueryChange).not.toHaveBeenCalled();
    expect(onSearchActiveChange).not.toHaveBeenCalledWith(false);
    dismiss.mockRestore();
  });

  // The pinned All Photos card is only reachable while browsing, but it is the
  // same journey out of the page and must not leave a keyboard behind either.
  test('drops the keyboard when All Photos is opened', async () => {
    const dismiss = jest.spyOn(Keyboard, 'dismiss');
    dismiss.mockClear();
    const onOpenAllPhotos = jest.fn();
    const allPhotos = { name: 'All Photos', covers: [], count: 12480, metadata: '12480 items' };
    const { view } = await renderPage({ allPhotos, onOpenAllPhotos });

    await fireEvent.press(view.getByLabelText(/^All Photos, 12480 items/));

    expect(dismiss).toHaveBeenCalledTimes(1);
    expect(onOpenAllPhotos).toHaveBeenCalledWith('All Photos');
    dismiss.mockRestore();
  });

  // Sticky, not scrolling: the chips moved out of ListHeaderComponent and into
  // the fixed dock beside the field. In the list header they left the screen on
  // the first flick, so re-sorting a long library meant scrolling back to the
  // top first.
  test('keeps the sort chips OUT of the scrolling list header', async () => {
    const ref = React.createRef();
    const { view } = await renderPage({ ref });

    // Visible on the page…
    expect(view.getByTestId('board-sort-scroll')).toBeTruthy();

    // …but not inside the part of it that scrolls away.
    const header = await render(ref.current.props.ListHeaderComponent);
    expect(header.queryByTestId('board-sort-scroll')).toBeNull();
  });

  test('forwards the list ref and A–Z scrubber callbacks', async () => {
    const ref = React.createRef();
    const { props, view } = await renderPage({ ref });
    const list = ref.current;
    const scrollEvent = { nativeEvent: { contentOffset: { y: 240 } } };
    const layoutEvent = { nativeEvent: { layout: { height: 640, width: 320 } } };

    expect(ref.current).toBeTruthy();
    expect(list.props.onScroll).toBe(props.onScroll);
    expect(list.props.onContentSizeChange).toBe(props.onContentSizeChange);
    expect(list.props.onLayout).toBe(props.onLayout);
    await list.props.onScroll(scrollEvent);
    await list.props.onContentSizeChange(320, 1280);
    await list.props.onLayout(layoutEvent);

    expect(props.onScroll).toHaveBeenCalledWith(scrollEvent);
    expect(props.onContentSizeChange).toHaveBeenCalledWith(320, 1280);
    expect(props.onLayout).toHaveBeenCalledWith(layoutEvent);
  });
});
