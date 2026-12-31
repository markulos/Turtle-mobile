import React, { forwardRef, memo, useCallback, useEffect, useRef, useState } from 'react';
import {
  Animated,
  Dimensions,
  Keyboard,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  useWindowDimensions,
} from 'react-native';
import { Image } from 'expo-image';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import { TAP_ONLY } from '../../../utils/pressBehavior';
import { tapHaptic } from '../../../utils/haptics';
import PhotoVaultBoardCard, { panelHeightFor } from './PhotoVaultBoardCard';
import SharedWithYouStrip from './SharedWithYouStrip';
import { useBoardColumns } from '../../../utils/boardColumns';
import { useStableHandler } from '../../../utils/useStableHandler';
import { createLiveValue, useLiveSelector } from '../../../utils/liveValue';
import { useScreenFocusRef } from '../../../utils/useScreenFocusRef';
import { SCROLL_INDICATOR } from '../../../utils/scrollIndicator';
import { insetRule, listGlyphInk } from '../../../utils/surfaceDepth';
import {
  HIT_SLOP_8,
  PICKER_GAP,
  ROW_COVER,
  SEARCH_ENTER,
  SEARCH_EXIT,
  VaultResultRow,
  VaultSearchDock,
  useVaultSearch,
} from './VaultSearchDock';

// Re-exported because MediaGallery imports them from here: the vault header
// slides away on the same curve this page lifts on. They are defined once, in
// the dock both vault tabs share.
export { SEARCH_ENTER, SEARCH_EXIT };

const SORTS = [
  { mode: 'recent', label: 'Recent', icon: 'clock-outline' },
  { mode: 'alphabetical', label: 'A–Z', icon: 'sort-alphabetical-ascending' },
  { mode: 'largest', label: 'Largest', icon: 'image-multiple-outline' },
];

// Grid proportions taken from the Pinterest boards reference (1170px wide @3x,
// i.e. a 390pt screen): cards sit 20px (≈7pt) from the screen edges with the
// same 20px between columns, which lands each card at ~185pt.
const EDGE_PAD = 7;
const COLUMN_GAP = 7;
// Long-press does nothing on All Photos: it is not renameable or deletable.
const NOOP = () => {};
const { width: SCREEN_WIDTH, height: SCREEN_HEIGHT } = Dimensions.get('window');

/**
 * ONE BOARD TO A PANEL, which is the default (Mark, 2026-12-30: "change each
 * of these boards to be a border radius panel"). Replaces the full-bleed row
 * divided by a ridge, so the geometry is an INSET and a GUTTER again rather
 * than the screen's own width.
 *
 * 12pt from the screen edge, not the two-up grid's 7: a panel wants to look
 * placed on the page, and at 7 a rounded corner that close to the bezel reads
 * as a full-bleed row somebody forgot to square off.
 *
 * The gutter belongs to the LIST, not to the panel (`panelSlot`), for the same
 * reason the ridge did — nothing above the first board, nothing under the
 * last.
 */
const PANEL_INSET = 12;
const PANEL_GAP = 10;
const PANEL_WIDTH = SCREEN_WIDTH - PANEL_INSET * 2;

/**
 * A card's width for the chosen density. The 7pt gutter is what divides one
 * board from the next in the two-up grid; one to a row it is the panel's own
 * inset.
 */
const TWO_UP_WIDTH = (SCREEN_WIDTH - EDGE_PAD * 2 - COLUMN_GAP) / 2;
const cardWidth = (columns) => (columns === 2 ? TWO_UP_WIDTH : PANEL_WIDTH);

/**
 * How many screens of panels stay mounted: enough that a real library is built
 * ONCE, when the page opens, and then left alone.
 *
 * What costs a fling its frames is building rows, not having them. Profiled on
 * an iPhone 13 with 113 boards (2026-12-30): each batch of new rows held the
 * main thread for about 20ms, and FlatList's default of ten screens a side
 * still built and dropped rows at its edges all the way down. Five screens in
 * all was no better, because then every fling builds rows.
 *
 * All of it, from either end, up to KEEP_WHOLE boards. At the top only the half
 * below counts, and a fixed twenty screens fell six short of the library: each
 * trip up threw the last boards away, each way down built them again, and that
 * was 0.8 to 1.5 lost frames a second (2026-12-31). A longer library is
 * windowed, for its memory.
 */
const KEEP_WHOLE = 400;
const LIST_WINDOW = 41;
export const windowFor = (rows, step) => (rows > KEEP_WHOLE
  ? LIST_WINDOW
  : Math.max(OPENING_WINDOW, 2 * (Math.ceil((rows * step) / SCREEN_HEIGHT) + 1) + 1));

/**
 * …but not while it is moving. The page opens with the rows around the screen
 * (OPENING_WINDOW screens), and once it has been still for REST_MS the window
 * grows a step every GROW_EVERY_MS until it holds the library. A finger stops
 * the growing; the next rest picks it up where it was.
 *
 * Small steps, because a row costs the main thread about 8 ms to put up.
 * Measured on an iPhone 13 with 113 boards: all of them in one go froze the
 * page for 811 ms, and building from the moment it opened ran the first
 * seconds' flings at 26 to 42 frames a second in tens, 40 to 51 in threes.
 *
 * And only while it is the page in front. Growing takes about ten seconds, and
 * someone who has gone on to the Planner by then was paying for it there: the
 * Agenda lost 5.4 frames a second to rows nobody could see (2026-12-31).
 */
const OPENING_WINDOW = 5;
/**
 * Two, because a row is about 5 ms and the frame it lands in has a scroll to
 * draw as well: in threes most of those frames were 18 to 25 ms (2026-12-31).
 * Asked for every frame instead of every 50 ms, so the list fills no slower.
 */
const BUILD_ROWS = 2;
const BUILD_EVERY_MS = 16;
const REST_MS = 250;
const GROW_EVERY_MS = 80;

/** Boards to a STRETCH: about one screen of panels. See `isAwake`. */
const STRETCH = 10;
/** Within a stretch behind the screen or two ahead of it. */
const isAwake = (index, stretch) => {
  const ahead = Math.floor(index / STRETCH) - stretch;
  return ahead >= -1 && ahead <= 2;
};

/** A panel that hears for itself when it comes near the screen, or leaves it. */
const Panel = memo(function Panel({ index, stretch, anchorY, ...card }) {
  const awake = useLiveSelector(stretch, (at) => isAwake(index, at));
  // The anchors all change when the header above them grows, so only a row that
  // moves by its own is told it: that would redraw every card.
  return <PhotoVaultBoardCard {...card} awake={awake} anchorY={awake ? anchorY : null} />;
});

/** Told at once: the default waits until a row has been up for 250ms. */
const VIEWABILITY = { minimumViewTime: 0, itemVisiblePercentThreshold: 1 };
const LOAD_ERROR_COPY = 'Unable to load boards';
const REFRESH_ERROR_COPY = 'Couldn’t refresh boards.';

/**
 * One search result, in the vault's shared row (VaultSearchDock): cover square,
 * name, count. The leading square and the shared dot are this page's; the shape
 * around them is the same one the Files tab's folder results use.
 */
const BoardRow = React.memo(function BoardRow({ board, theme, resolveCoverUrl, onPress, onLongPress, onPressIn }) {
  const cover = board.covers?.[0];
  // Searching is where the two kinds are hardest to tell apart: a row is a
  // name, a count and one small square, and a sleeve at 20pt is just a
  // picture. The glyph in front of the name is what separates them, and it
  // rides WITH the name rather than at the trailing edge so it is read in the
  // same glance — the trailing slot already belongs to the shared dot.
  return (
    <VaultResultRow
      theme={theme}
      name={board.name}
      meta={`${board.itemLabel ?? board.metadata}${board.recency ? `  ${board.recency}` : ''}`}
      accessibilityLabel={`${board.name}, ${board.isMusic
        ? `playlist, ${board.trackCount} track${board.trackCount === 1 ? '' : 's'}`
        : `${board.count} item${board.count === 1 ? '' : 's'}`}${board.isLive ? ', shared on the web' : ''}`}
      onPress={() => onPress(board.name)}
      onLongPress={() => onLongPress(board.name)}
      onPressIn={onPressIn}
      leading={cover ? (
        <>
          <Image
            source={{ uri: resolveCoverUrl(cover) }}
            style={StyleSheet.absoluteFillObject}
            contentFit="cover"
            transition={120}
            recyclingKey={`row:${cover}`}
          />
          {board.isMusic ? (
            <View testID="board-row-music" style={styles.rowMusicWash}>
              <Icon name="music-note" size={13} color="#FFFFFF" />
            </View>
          ) : null}
        </>
      ) : (
        <Icon
          name={board.isMusic ? 'music-note-outline' : 'image-multiple-outline'}
          size={20}
          color={theme.colors.textMuted}
        />
      )}
      trailing={board.isLive ? (
        <View style={[styles.rowSharedDot, { backgroundColor: theme.colors.accentInfo || theme.colors.primary }]} />
      ) : null}
    />
  );
});

// Shaped like the thing it stands in for, at whichever density is on — a
// placeholder the wrong shape is a jump when the real thing lands. One board
// to a row is a panel: the words on the left, and a band of pictures running
// its full height on the right. Two-up is a collage with its caption
// underneath.
function BoardSkeleton({ index, theme, width, rowHeight }) {
  if (rowHeight) {
    return (
      <View
        testID={`board-skeleton-${index}`}
        style={[styles.skeletonPanel, { width, height: rowHeight, backgroundColor: theme.colors.surfaceRaised }]}
      >
        <View style={styles.skeletonPanelWords}>
          <View style={[styles.skeletonLine, { marginTop: 0, backgroundColor: theme.colors.surfaceHighlight }]} />
          <View style={[styles.skeletonMeta, { backgroundColor: theme.colors.surface }]} />
        </View>
        <View
          style={[
            styles.skeletonPictures,
            { width: width / 2, backgroundColor: theme.colors.surfaceHighlight },
          ]}
        />
      </View>
    );
  }
  return (
    <View testID={`board-skeleton-${index}`} style={[styles.skeleton, { width }]}>
      <View style={[styles.skeletonCollage, styles.skeletonCollageAspect, { backgroundColor: theme.colors.surfaceElevated }]} />
      <View style={[styles.skeletonLine, { marginLeft: 2, backgroundColor: theme.colors.surfaceHighlight }]} />
      <View style={[styles.skeletonMeta, { marginLeft: 2, backgroundColor: theme.colors.surface }]} />
    </View>
  );
}

const PhotoVaultBoardsPage = forwardRef(({
  boards,
  allPhotos,
  onOpenAllPhotos,
  /** () => void — open the canvases. Optional: a host that has no canvas
   *  page simply does not offer the row. */
  onOpenCanvases,
  /** () => void — start a new album: name it, then pick what goes in it.
   *  Optional, same as above. */
  onNewAlbum,
  loading,
  error,
  hasLoadedAlbums = false,
  /** Is this the page being looked at, as far as the Library knows? False with
   *  Music or Files in front, or a board open over it. Which TAB is in front
   *  the page asks the navigator itself. */
  pageActive = true,
  query,
  sortMode,
  theme,
  topInset,
  // How much of the bottom of the screen the floating dock covers. The list
  // may run under it, but its last board has to be able to scroll clear.
  bottomInset = 0,
  resolveCoverUrl,
  onQueryChange,
  onSortModeChange,
  onAdd,
  onRetry,
  onOpenBoard,
  onLongPressBoard,
  onCardPressIn,
  // A board that is entirely music is a playlist (utils/musicBoards): the
  // card wears a play key, and this starts or pauses it without leaving the
  // grid. Optional — a host with no player simply does not pass it and the
  // boards keep their mark.
  onPlayBoard,
  // The name of the music board the player is on right now, when it is
  // actually running. Drives the one key that shows a pause bar.
  playingBoard = null,
  onOpenShareInsights,
  // The cog at the right of every board's caption — opens that board's sharing
  // card (people + the public link, in one place).
  onOpenShareSettings,
  // Origin for relative avatar paths on the shared-with faces.
  baseUrl,
  // Boards OTHER people have given me (GET /api/shared-albums). Pinned above
  // my own; absent entirely when there are none.
  sharedBoards,
  onOpenSharedBoard,
  // A shared board can be a PLAYLIST too — the pond models both as one tag,
  // so somebody else's music arrives in this strip wearing album sleeves.
  // Same pair as the grid's own: play it where it stands, or open it (which
  // for music means the Music tab, not a photo grid).
  onPlaySharedBoard,
  playingSharedBoard = null,
  onScroll,
  onContentSizeChange,
  onLayout,
  // Fires when the page enters / leaves search mode, so the vault's title +
  // Boards/Music tabs can stand down and let the field rise to the top.
  onSearchActiveChange,
  // The top inset the page keeps while SEARCHING — the bare safe area, once
  // the vault header has slid away. The difference between this and `topInset`
  // is how far the page lifts.
  searchTopInset,
  // POINTS the chrome is currently pushed off the top, tracking the scroll
  // one-for-one (utils/scrollChrome). Pixels rather than a 0→1 progress so the
  // dock and the header above it move at the SAME rate as each other and as
  // the finger, instead of each covering its own distance in the same time.
  chromePx,
  // Reports the measured dock height up, so the parent can cap the travel
  // budget at the larger of the two things that hide.
  onDockHeight,
  // The list's RAW scroll offset as a natively-driven Animated.Value (not
  // `chromePx`, which is clamped to the chrome's own travel and stops). The
  // covers drift against it — see `anchorY` below.
  scrollY,
}, ref) => {
  const visibleBoards = hasLoadedAlbums ? boards : [];
  const onPrimary = theme.colors.onPrimary ?? theme.colors.background;
  // One board per row, or two. Remembered between sessions — it is how you
  // like to look at your library, not a thing about this visit.
  const [columns, setColumns] = useBoardColumns();
  const cardW = cardWidth(columns);
  // Measured so the list can reserve exactly the dock's height and the dock can
  // travel exactly its own height when it hides — no guesses, no gap.
  const [dockH, setDockH] = useState(0);

  // ── Where a row sits in the list, for the parallax ──────────────────────
  // Each cover drifts against the scroll, which means every card has to know
  // its own y. MEASURED, not threaded: a card's `onLayout` reports its
  // position inside its own cell (always 0), and reaching for the cell would
  // mean a custom CellRendererComponent and a state write per cell.
  //
  // One-up rows are all one stated height (`panelHeightFor`), so the only
  // measurements are what stands above them: the header, and the dock, which
  // is the list's top padding. Arithmetic does the rest, and the list lays
  // itself out by the same numbers (`getItemLayout`).
  const { fontScale } = useWindowDimensions();
  const panelH = panelHeightFor(PANEL_WIDTH, fontScale);
  const [headerH, setHeaderH] = useState(0);
  const anchorFor = (index) => (
    columns === 1 && headerH ? dockH + headerH + index * (panelH + PANEL_GAP) : null
  );
  const panelLayout = useCallback((_, index) => ({
    length: panelH + PANEL_GAP,
    offset: dockH + headerH + index * (panelH + PANEL_GAP),
    index,
  }), [dockH, headerH, panelH]);

  /**
   * Which boards are allowed to MOVE: the ones on screen and the stretch or so
   * either side. The other half of LIST_WINDOW: every row stays mounted, and
   * React Native moves an animated view on every frame whether or not it is on
   * screen. 113 drifting rows were a third of the main thread in a fling.
   *
   * Counted in stretches, so it changes about once a screen of travel, and a
   * live value, so a change draws the rows that fell asleep or woke and nothing
   * else. They do it a full screen away, where nobody sees the drift put down.
   */
  const [stretch] = useState(() => createLiveValue(0));
  const noteVisible = useCallback(({ viewableItems }) => {
    if (viewableItems.length) stretch.set(Math.floor(viewableItems[0].index / STRETCH));
  }, [stretch]);

  // ── The lift ────────────────────────────────────────────────────────────
  // How far the page rises when search takes over: exactly the height of the
  // vault header it is being allowed to use (topInset covers that header;
  // searchTopInset is the bare safe area left once it has gone).
  //
  // The mode, the lift, the exit glide and the dock's geometry all live in
  // VaultSearchDock now — this page and the Files tab are the same search, so
  // they are the same code. What stays here is what is actually about BOARDS:
  // which list is on screen, the sort chips, the pinned All Photos card.
  const lift = Math.max(0, topInset - (searchTopInset ?? topInset));
  const search = useVaultSearch({
    query,
    items: visibleBoards,
    onQueryChange,
    onSearchActiveChange,
    lift,
  });
  const { searching, displayQuery, displayItems: displayBoards } = search;

  // How many screens of rows are kept: see OPENING_WINDOW. Starts over for
  // each list, since a change of layout or a search mounts a new one.
  const panels = !searching && columns === 1;
  const [screens, setScreens] = useState(OPENING_WINDOW);
  const size = useRef(OPENING_WINDOW);
  const enough = useRef(OPENING_WINDOW);
  enough.current = windowFor(displayBoards.length, panelH + PANEL_GAP);
  const growTimer = useRef(null);
  const inFront = useRef(pageActive);
  inFront.current = pageActive;
  // Whether anyone is looking, for what moves on the cards. See SharedBadge.
  const [front] = useState(() => createLiveValue(pageActive));
  const moving = useCallback(() => clearTimeout(growTimer.current), []);
  const tabInFront = useScreenFocusRef({
    onFocus: () => { front.set(inFront.current); if (panels && hasLoadedAlbums) resting(); },
    onBlur: () => { front.set(false); moving(); },
  });
  const resting = useCallback(() => {
    clearTimeout(growTimer.current);
    if (!inFront.current || !tabInFront.current) return;
    const grow = () => {
      if (size.current >= enough.current) return;
      size.current += 1;
      setScreens(size.current);
      growTimer.current = setTimeout(grow, GROW_EVERY_MS);
    };
    growTimer.current = setTimeout(grow, REST_MS);
  }, [tabInFront]);
  useEffect(() => {
    size.current = OPENING_WINDOW;
    setScreens(OPENING_WINDOW);
    if (panels && hasLoadedAlbums) resting();
    return moving;
  }, [panels, hasLoadedAlbums, moving, resting]);
  // Picks up where it was when a board is closed or the pager comes back.
  useEffect(() => {
    front.set(pageActive && tabInFront.current);
    if (!pageActive) moving();
    else if (panels && hasLoadedAlbums) resting();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pageActive]);

  /**
   * Opening a result ends the typing, so the keyboard goes — the board you were
   * hunting for is about to fill the screen and nothing is left to type into.
   * `keyboardShouldPersistTaps="handled"` means the tap lands on the row with
   * the keyboard still up, so it has to be dismissed here rather than by the
   * usual tap-outside.
   *
   * Only the KEYBOARD, though — deliberately not the whole search. Search mode
   * survives (same reason the field has no onBlur exit): come back from the
   * board and your query and its results are still there to pick the next one
   * from, instead of a page that threw the search away behind your back.
   */
  const openBoard = useStableHandler((name) => {
    Keyboard.dismiss();
    onOpenBoard(name);
  });

  // What the cards are given to call. Stable, because the gallery remakes
  // these whenever its data moves and a card redraws for a new one.
  const longPressBoard = useStableHandler(onLongPressBoard);
  const cardPressIn = useStableHandler(onCardPressIn);
  const pressShared = useStableHandler(onOpenShareInsights);
  const pressShareSettings = useStableHandler(onOpenShareSettings);
  const pressPlay = useStableHandler(onPlayBoard);

  const openAllPhotos = useCallback((name) => {
    Keyboard.dismiss();
    onOpenAllPhotos(name);
  }, [onOpenAllPhotos]);

  // The search dock is OUTSIDE the list, always. It used to ride in the list's
  // header, which made the field a child of whichever list was mounted — and
  // switching between the two-up grid and the results rows remounts the list
  // (numColumns can only change across a remount). That would have torn the
  // focused TextInput out mid-keystroke and dropped the keyboard.
  const renderSearchDock = () => (
    <View style={[styles.searchDock, { paddingTop: topInset + PICKER_GAP, backgroundColor: theme.colors.background }]}>
      <VaultSearchDock
        search={search}
        theme={theme}
        placeholder="Search your boards"
        accessibilityLabel="Search your boards"
        cancelLabel="Cancel board search"
        clearLabel="Clear board search"
        trailingIcon="plus"
        trailingLabel="Add photos to a board"
        onTrailingPress={onAdd}
        onChangeText={onQueryChange}
        testIDPrefix="board-search"
      />

      {/* Sort chips — in the DOCK, not in the list header, so they stay put
          while the boards scroll under them. They used to ride in
          ListHeaderComponent and left the screen with the first flick, which
          meant re-sorting a long library was: scroll all the way back up,
          then choose. The field above them was already fixed; these are the
          other half of the same control surface and belong beside it.

          Still gone while SEARCHING — results are relevance-ordered, so a
          sort choice would not describe them. */}
      {!searching ? (
      <View style={styles.sortRow}>
        <ScrollView
          testID="board-sort-scroll"
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.sorts}
          style={styles.sortScroller}
        >
          {SORTS.map(({ mode, label, icon }) => {
            const selected = sortMode === mode;
            return (
              <Pressable
                key={mode}
                accessibilityRole="button"
                accessibilityLabel={`Sort boards by ${mode}`}
                accessibilityState={{ selected }}
                onPress={() => onSortModeChange(mode)}
                hitSlop={HIT_SLOP_8}
                style={[
                  styles.sort,
                  // Filled, borderless pills as in the reference — the unselected
                  // fill does the work the border used to.
                  { backgroundColor: selected ? theme.colors.primary : theme.colors.surfaceElevated },
                ]}
              >
                <Icon
                  testID={selected ? `sort-selected-${mode}` : undefined}
                  name={selected ? 'check' : icon}
                  size={16}
                  color={selected ? onPrimary : theme.colors.textSecondary}
                />
                <Text style={[styles.sortLabel, { color: selected ? onPrimary : theme.colors.textSecondary }]}>{label}</Text>
              </Pressable>
            );
          })}
        </ScrollView>

        {/* DENSITY, top right of the page (Mark, 2026-12-28). One board per
            row is the default; this is where you ask for two.

            A key of its own rather than an entry in a sheet: it is one bit,
            you change it by looking at the result, and a setting you have to
            open a sheet to find is one nobody knows is there. It sits at the
            right end of the sort row — the page's own control strip, fixed
            above the boards — and OUTSIDE the chips' scroller, so a long row
            of sort chips can never carry it off the screen.

            The glyph is what you will GET, not what you have: the layout you
            are in is already the whole page behind it. */}
        <Pressable
          testID="board-layout-toggle"
          accessibilityRole="button"
          accessibilityLabel={columns === 1 ? 'Show boards two to a row' : 'Show boards one to a row'}
          accessibilityState={{ selected: columns === 2 }}
          onPress={() => { tapHaptic(); setColumns(columns === 1 ? 2 : 1); }}
          hitSlop={HIT_SLOP_8}
          style={({ pressed }) => [
            styles.layoutKey,
            { backgroundColor: theme.colors.surfaceElevated, opacity: pressed ? 0.7 : 1 },
          ]}
        >
          <Icon
            name={columns === 1 ? 'view-grid-outline' : 'view-agenda-outline'}
            size={18}
            color={theme.colors.textSecondary}
          />
        </Pressable>
      </View>
      ) : null}

      {/* A refresh that failed is reported under the field in BOTH modes. It
          used to live with the sort chips, which search takes away — and
          "nothing matched" reads very differently when the list you searched
          is a stale one. */}
      {error && hasLoadedAlbums && (
        <View style={[styles.retryBanner, { backgroundColor: theme.colors.surfaceElevated, borderColor: theme.colors.border }]}>
          <Text style={[styles.retryBannerText, { color: theme.colors.textSecondary }]}>{REFRESH_ERROR_COPY}</Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Retry loading boards"
            onPress={onRetry}
            style={styles.retryBannerAction}
          >
            <Text style={[styles.retryBannerActionText, { color: theme.colors.primary }]}>Retry</Text>
          </Pressable>
        </View>
      )}
    </View>
  );

  // Everything the grid shows ABOVE the boards: the sort chips and the pinned
  // All Photos card. None of it survives into search mode — the results start
  // directly under the field, which is the whole ask.
  const renderGridHeader = () => (
    <View
      testID="boards-grid-header"
      style={styles.gridHeader}
      // Half of the parallax anchor: everything above the first board.
      // Thresholded like the dock's — onLayout fires on every sub-pixel
      // wobble and a state write per frame would re-render the page.
      onLayout={(e) => {
        const h = Math.round(e.nativeEvent.layout.height);
        if (h > 0) setHeaderH((prev) => (Math.abs(prev - h) >= 1 ? h : prev));
      }}
    >

      {/* All Photos — the whole library as a board, pinned above the user's own.
          Deliberately outside the grid data: it is never reordered by the sort
          chips, because it is a fixed entry point rather than content.

          FULL BLEED, square corners (Mark, 2026-11-26). Everything else on
          this page sits in the 7pt gutter because the gutter is what divides
          one board from its neighbour; All Photos has no neighbour — it is
          the whole library — so it takes the screen instead, and that is what
          reads as the parent of the two-column boards below. Only the collage
          goes wide: the caption is held back at the gutter so the title still
          lines up with the search field above it.

          It does go away WHILE SEARCHING, though. Pinned, it sat above the
          results claiming to be one — a card that matches every query because
          it was never filtered at all. During a search the only thing on the
          page should be what matched. */}
      {allPhotos && !displayQuery ? (
        <View style={styles.allPhotosSlot}>
          <PhotoVaultBoardCard
            board={allPhotos}
            width={SCREEN_WIDTH}
            fullBleed
            captionInset={EDGE_PAD}
            theme={theme}
            resolveCoverUrl={resolveCoverUrl}
            onPress={openAllPhotos}
            onLongPress={NOOP}
          />
        </View>
      ) : null}

      {/* The group's own top edge. FULL-BLEED, not inset: §8 says a rule
          between two REGIONS runs the width, and this one divides the All
          Photos card above from the two doors below it. The inset one
          between the doors separates two ITEMS, which is the other case. */}
      {(onNewAlbum || onOpenCanvases) && !displayQuery ? (
        <View pointerEvents="none" style={[insetRule(theme), styles.canvasEdge]} />
      ) : null}

      {/* New album. First of the fixed entries, because making one is the
          thing you came to this page to do that the grid below cannot offer.

          It names the album and then asks what goes in it, which is the order
          Photos uses — and here it is also the only order that can work: an
          album on this pond exists because a photo carries its name as a tag,
          so there is no such thing as an empty one to create first. */}
      {onNewAlbum && !displayQuery ? (
        <TouchableOpacity
          {...TAP_ONLY}
          activeOpacity={0.7}
          accessibilityRole="button"
          accessibilityLabel="New board"
          testID="vault-new-album-row"
          onPress={() => { tapHaptic(); onNewAlbum(); }}
          style={styles.canvasRow}
        >
          <Icon name="plus-box-outline" size={20} color={listGlyphInk(theme)} />
          <View style={styles.canvasRowBody}>
            <Text style={[styles.canvasRowTitle, { color: theme.colors.textPrimary }]} numberOfLines={1}>
              New board
            </Text>
            <Text style={[styles.canvasRowMeta, { color: theme.colors.textTertiary }]} numberOfLines={1}>
              Name it, then choose the photos
            </Text>
          </View>
          <Icon name="chevron-right" size={20} color={theme.colors.textTertiary} />
        </TouchableOpacity>
      ) : null}

      {/* STYLE-RULES §8: a LIST, not a stack of panels. The rule is an
          element between the two rather than a border on either, and it only
          exists when both rows do. */}
      {onNewAlbum && onOpenCanvases && !displayQuery ? (
        <View pointerEvents="none" style={[insetRule(theme), styles.canvasSep]} />
      ) : null}

      {/* The canvases. A fixed entry point like All Photos above — not a
          board, and never filtered by the search, so it stands down while one
          is running for the same reason its neighbours do.

          It is here because a canvas is the freeform cousin of these boards:
          the same vault media, arranged by hand instead of by tag. Arranged
          on the desktop, that is — the phone's page is a view of them. */}
      {onOpenCanvases && !displayQuery ? (
        <TouchableOpacity
          {...TAP_ONLY}
          activeOpacity={0.7}
          accessibilityRole="button"
          accessibilityLabel="Canvases"
          testID="vault-canvases-row"
          onPress={() => { tapHaptic(); onOpenCanvases(); }}
          style={styles.canvasRow}
        >
          <Icon name="shape-outline" size={20} color={listGlyphInk(theme)} />
          <View style={styles.canvasRowBody}>
            <Text style={[styles.canvasRowTitle, { color: theme.colors.textPrimary }]} numberOfLines={1}>
              Canvases
            </Text>
            <Text style={[styles.canvasRowMeta, { color: theme.colors.textTertiary }]} numberOfLines={1}>
              The walls you arrange on the desktop
            </Text>
          </View>
          <Icon name="chevron-right" size={20} color={theme.colors.textTertiary} />
        </TouchableOpacity>
      ) : null}

      {/* …and the group's bottom edge, the same full-bleed rule. The two
          doors read as one block now rather than as two lines that happen to
          have a score between them. */}
      {(onNewAlbum || onOpenCanvases) && !displayQuery ? (
        <View pointerEvents="none" style={[insetRule(theme), styles.canvasEdge]} />
      ) : null}

      {/* Boards other people gave me. Hidden while SEARCHING for the same
          reason All Photos is — the search filters my own boards, so leaving
          an unfiltered strip above the results would put things on screen that
          do not match what was typed. */}
      {!displayQuery ? (
        <SharedWithYouStrip
          boards={sharedBoards}
          theme={theme}
          resolveCoverUrl={resolveCoverUrl}
          baseUrl={baseUrl}
          onOpen={onOpenSharedBoard}
          onPlay={onPlaySharedBoard}
          playingShareId={playingSharedBoard}
        />
      ) : null}
    </View>
  );

  const renderEmpty = () => {
    if (!hasLoadedAlbums && !error) {
      // As many as fill a screen at the chosen density — four small ones, or
      // three full-width.
      const slots = columns === 2 ? [0, 1, 2, 3] : [0, 1, 2, 3, 4, 5, 6];
      return (
        <View style={[styles.skeletonGrid, columns === 1 && styles.panelColumn]}>
          {slots.map((index) => (
            <BoardSkeleton
              key={index}
              index={index}
              theme={theme}
              width={cardW}
              rowHeight={columns === 1 ? panelH : null}
            />
          ))}
        </View>
      );
    }

    if (!hasLoadedAlbums) {
      return (
        <View style={styles.empty}>
          <Text style={[styles.emptyText, { color: theme.colors.textSecondary }]}>{LOAD_ERROR_COPY}</Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Retry loading boards"
            onPress={onRetry}
            style={[styles.emptyAction, { backgroundColor: theme.colors.surfaceElevated }]}
          >
            <Text style={[styles.emptyActionText, { color: theme.colors.textPrimary }]}>Retry</Text>
          </Pressable>
        </View>
      );
    }

    return (
      <View style={styles.empty}>
        <Text style={[styles.emptyText, { color: theme.colors.textSecondary }]}>
          {displayQuery ? `No boards match “${displayQuery}”.` : 'Create your first board by adding photos.'}
        </Text>
        {!displayQuery && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Add photos to create a board"
            onPress={onAdd}
            style={[styles.emptyAction, { backgroundColor: theme.colors.surfaceElevated }]}
          >
            <Text style={[styles.emptyActionText, { color: theme.colors.textPrimary }]}>Add photos</Text>
          </Pressable>
        )}
      </View>
    );
  };

  return (
    <View style={[styles.page, { backgroundColor: theme.colors.background }]}>
      <Animated.View style={[styles.lift, { marginBottom: -lift }, search.liftStyle]}>
      {/* The dock is ABSOLUTE over the list now, not stacked above it in flow.
          That is what lets it leave: in flow, sliding it up would drag the list
          with it and there would be nothing underneath. Over the list, it
          travels its own height and the boards are already there behind it —
          which is the whole Pinterest read. The list reserves the same height
          as top padding, so at rest nothing has moved. */}
      <Animated.View
        style={[
          styles.dockWrap,
          chromePx && dockH > 0 ? {
            transform: [{
              translateY: chromePx.interpolate({
                inputRange: [0, dockH],
                outputRange: [0, -dockH],
                extrapolate: 'clamp',
              }),
            }],
          } : null,
        ]}
        onLayout={(e) => {
          const h = Math.round(e.nativeEvent.layout.height);
          // Thresholded: onLayout fires on every sub-pixel wobble, and a state
          // write per frame would re-render the whole page mid-scroll.
          if (h > 0) {
            setDockH((prev) => (Math.abs(prev - h) >= 1 ? h : prev));
            onDockHeight?.(h);
          }
        }}
      >
        {renderSearchDock()}
      </Animated.View>
      <Animated.FlatList {...SCROLL_INDICATOR}
        // The key is what swaps the layout: numColumns cannot change on a
        // mounted list (RN says so outright), so grid ⇄ rows is a remount —
        // and so is one-up ⇄ two-up, which is why the density is in the key
        // too. The search field is deliberately not inside this subtree, so
        // the remount costs nothing but the scroll offset.
        key={searching ? 'boards-rows' : `boards-grid-${columns}`}
        ref={ref}
        // displayBoards, not visibleBoards: through a cancel the parent has
        // already gone back to the full set, and these rows must keep showing
        // the matches until the page has landed.
        data={displayBoards}
        keyExtractor={(board) => board.name}
        numColumns={searching ? 1 : columns}
        renderItem={({ item, index }) => (searching ? (
          <BoardRow
            board={item}
            theme={theme}
            resolveCoverUrl={resolveCoverUrl}
            onPress={openBoard}
            onLongPress={onLongPressBoard}
            onPressIn={onCardPressIn}
          />
        ) : (
          // The slot is where a panel's inset and the gutter under it live —
          // the list owns both, so there is none above the first board or
          // under the last. It is also what HOLDS every row to one height.
          <View
            testID="board-slot"
            style={columns === 1 ? [styles.panelSlot, { height: panelH }] : null}
          >
          <Panel
            index={index}
            stretch={stretch}
            board={item}
            width={cardW}
            wide={columns === 1}
            collageHeight={columns === 1 ? panelH : null}
            // The parallax. One-up only: the two-up grid puts two cards on a
            // line and a drift that size inside a 125pt pane is a wobble,
            // not depth.
            scrollY={columns === 1 ? scrollY : null}
            anchorY={anchorFor(index)}
            front={front}
            theme={theme}
            resolveCoverUrl={resolveCoverUrl}
            onPress={openBoard}
            onLongPress={longPressBoard}
            onPressIn={cardPressIn}
            onPressShared={pressShared}
            onPressShareSettings={pressShareSettings}
            onPressPlay={pressPlay}
            playing={!!item.isMusic && playingBoard === item.name}
            baseUrl={baseUrl}
          />
          </View>
        ))}
        // NO SEPARATOR, at either density (Mark, 2026-12-30). The ridge was
        // what divided one full-bleed row from the next; a panel carries its
        // own edge, and a rule between two of them would be a line drawn in
        // the gutter that already does the dividing.
        //
        // Elements, NOT functions. VirtualizedList renders a function-valued
        // ListHeaderComponent as `<ListHeaderComponent />`; a header function
        // defined in this render body is a new identity — and therefore a new
        // element type — on every render, so React tore down and rebuilt the
        // header on each keystroke. (The field has since moved out of the list
        // entirely, but the sort chips would still churn.)
        ListHeaderComponent={searching ? null : renderGridHeader()}
        ListEmptyComponent={renderEmpty()}
        contentContainerStyle={[styles.content, { backgroundColor: theme.colors.background, paddingTop: dockH, paddingBottom: 24 + lift + bottomInset }]}
        // Only a multi-column list may carry one — RN warns on a single-column
        // list, which one-up boards and the search rows both are.
        columnWrapperStyle={!searching && columns > 1 && displayBoards.length ? styles.gridRow : undefined}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        onScroll={onScroll}
        onViewableItemsChanged={noteVisible}
        viewabilityConfig={VIEWABILITY}
        // Panels only: two-up cards and search rows are other shapes, and far
        // fewer of them are ever mounted.
        windowSize={panels ? screens : undefined}
        maxToRenderPerBatch={panels ? BUILD_ROWS : undefined}
        updateCellsBatchingPeriod={BUILD_EVERY_MS}
        onScrollBeginDrag={panels ? moving : undefined}
        onMomentumScrollBegin={panels ? moving : undefined}
        onScrollEndDrag={panels ? resting : undefined}
        onMomentumScrollEnd={panels ? resting : undefined}
        // The third part of keeping every row mounted. On each commit and each
        // step of a scroll React Native walks every view in the list; told
        // this, it takes a row that is off screen out of the page and does not
        // look inside it. 60% of the main thread in a fling without it.
        // Never flips on a mounted list: `key` changes with the layout.
        removeClippedSubviews={panels}
        getItemLayout={panels ? panelLayout : undefined}
        // The chrome rides an Animated.event on this prop. Left at the default
        // iOS coalesces scroll events down to a trickle, and one-for-one
        // tracking of a signal that only arrives now and then is a header that
        // steps rather than follows.
        scrollEventThrottle={16}
        onContentSizeChange={onContentSizeChange}
        onLayout={onLayout}
      />
      </Animated.View>
    </View>
  );
});

const styles = StyleSheet.create({
  page: { flex: 1 },
  // A row, not a card: the boards below are pictures and this is a door.
  // STYLE-RULES §8. No fill, no border, no radius, no margin between: these
  // are rows of one list and `insetRule` is what separates them.
  canvasRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 14,
    paddingVertical: 14,
  },
  // Inset past the glyph (20) and its gap (12), plus the row's own padding,
  // so the rule separates the TEXT and the glyphs read as a column.
  canvasSep: { marginLeft: 46 },
  // The group's top and bottom edges. FULL-BLEED past the page's own gutter —
  // §8: a rule dividing two regions runs the width, where one dividing two
  // items is inset. The negative margins undo `content`'s padding, which is
  // what makes it reach the screen rather than stopping at the text.
  canvasEdge: { marginHorizontal: -EDGE_PAD },
  canvasRowBody: { flex: 1, minWidth: 0 },
  canvasRowTitle: { fontSize: 15, fontWeight: '600' },
  canvasRowMeta: { fontSize: 12, marginTop: 1 },
  // Over the list, not above it. zIndex keeps it on top of the boards it is
  // sliding away from; the list's own paddingTop holds the space it occupies
  // at rest, so nothing jumps when it is shown.
  dockWrap: { position: 'absolute', top: 0, left: 0, right: 0, zIndex: 6 },
  // The lifting layer. Its negative bottom margin is static: it is always
  // `lift` taller than the page, so the rise is a transform with nothing
  // underneath it to re-lay out.
  lift: { flex: 1 },
  content: { paddingHorizontal: EDGE_PAD },
  // The dock the field lives in, above the list rather than inside it.
  searchDock: { paddingHorizontal: EDGE_PAD, paddingBottom: 10 },
  gridHeader: { marginHorizontal: -EDGE_PAD, paddingHorizontal: EDGE_PAD, paddingBottom: 16 },
  // The shared row's shape lives in VaultSearchDock; only the marker this page
  // hangs off the end of it is here.
  rowSharedDot: { width: 7, height: 7, borderRadius: 3.5 },
  // Over the sleeve, bottom-right of the 20pt square, on its own scrim —
  // album art is any colour, so the glyph brings its own contrast rather
  // than hoping for a dark corner.
  rowMusicWash: {
    position: 'absolute',
    right: 0,
    bottom: 0,
    paddingHorizontal: 2,
    paddingTop: 2,
    borderTopLeftRadius: 6,
    backgroundColor: 'rgba(0,0,0,0.55)',
  },
  // The page's control strip: the sort chips scroll, the density key does not.
  sortRow: { marginTop: 14, flexDirection: 'row', alignItems: 'center', gap: 8 },
  sortScroller: { flex: 1 },
  // Square sibling of the sort chips — same height, same fill, same radius, so
  // it reads as part of the strip rather than as a floating button.
  layoutKey: { width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center' },
  // Air under the card as well as over it: the doors' top rule sits directly
  // beneath this, and a ridge flush against a photo reads as the card's own
  // bottom edge rather than as the start of something else.
  // Negates the header's own gutter so the collage inside reaches the screen
  // edges. The header already undoes the list's padding the same way — this
  // is the second half of the same trick, for the one card that needs it.
  allPhotosSlot: { marginTop: 16, marginBottom: 14, marginHorizontal: -EDGE_PAD },
  // A panel's place on the page: its inset past the list's own padding, and
  // the gutter under it. Both belong here rather than to the panel so the
  // last board has no trailing gap and the first has no leading one.
  panelSlot: { marginHorizontal: PANEL_INSET - EDGE_PAD, marginBottom: PANEL_GAP },
  // The same inset for the column of skeletons, which are panels too. `gap`
  // lands after `skeletonGrid`'s, so it is the panels' gutter that wins.
  panelColumn: { marginHorizontal: PANEL_INSET - EDGE_PAD, gap: PANEL_GAP },
  sorts: { flexDirection: 'row', gap: 8, paddingRight: EDGE_PAD },
  // Filled grey pills, no border, ~32pt tall as in the reference. The 44pt
  // accessible target comes from hitSlop rather than the visible height.
  sort: { height: 34, borderRadius: 17, paddingHorizontal: 14, flexDirection: 'row', alignItems: 'center', gap: 6 },
  sortLabel: { fontSize: 15, fontWeight: '600' },
  retryBanner: { marginTop: 12, minHeight: 44, borderWidth: 1, borderRadius: 12, paddingLeft: 12, paddingRight: 4, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  retryBannerText: { fontSize: 14, fontWeight: '600' },
  retryBannerAction: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 8 },
  retryBannerActionText: { fontSize: 14, fontWeight: '700' },
  gridRow: { gap: COLUMN_GAP },
  skeletonGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: COLUMN_GAP },
  skeleton: { marginBottom: 26 },
  // The panel's shape: the words on the left, a full-height band on the
  // right rounded only on that edge. Same radius and paddings as the real
  // one — a placeholder the wrong shape is a jump when the content lands.
  skeletonPanel: { flexDirection: 'row', alignItems: 'stretch', borderRadius: 18, overflow: 'hidden' },
  skeletonPanelWords: { flex: 1, minWidth: 0, justifyContent: 'center', paddingLeft: 14, paddingRight: 10 },
  skeletonPictures: { borderTopRightRadius: 18, borderBottomRightRadius: 18 },
  skeletonCollage: { borderRadius: 12 },
  skeletonCollageAspect: { aspectRatio: 1.46 },
  skeletonLine: { width: '68%', height: 16, borderRadius: 8, marginTop: 8, marginHorizontal: 2 },
  skeletonMeta: { width: '45%', height: 13, borderRadius: 7, marginTop: 5, marginHorizontal: 2 },
  empty: { alignItems: 'center', paddingTop: 48, paddingHorizontal: 24 },
  emptyText: { fontSize: 15, lineHeight: 22, textAlign: 'center' },
  emptyAction: { marginTop: 16, borderRadius: 22, paddingHorizontal: 18, minHeight: 44, justifyContent: 'center' },
  emptyActionText: { fontSize: 15, fontWeight: '700' },
});

export default PhotoVaultBoardsPage;
