import React, { memo, useEffect, useMemo, useRef } from 'react';
import { Animated, Dimensions, Easing, Pressable, StyleSheet, Text, View } from 'react-native';
import { Image } from 'expo-image';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import { FONTS } from '../../../utils/fonts';
import { TAP_ONLY_PRESSABLE } from '../../../utils/pressBehavior';
import { depth } from '../../../utils/surfaceDepth';
import { along, pathOf, repeat } from '../../../utils/nativeLoop';
import FaceStack from '../../../components/FaceStack';

// How far a cover drifts inside its pane as the row crosses the screen, each
// way from centre. Ten points over a whole screen of travel is a DEPTH CUE,
// not a movement you watch — at twenty the covers visibly slide and the grid
// stops feeling like a wall of photographs.
const PARALLAX = 10;

// `hiResPath` is an OPTIONAL larger source for a pane that renders big enough to
// show the grid thumbnail's softness (currently only the All Photos hero). It's
// handed to expo-image as the real source with the small thumb as the
// placeholder, so the cheap already-cached image paints on the first frame and
// the big one swaps in when it lands — a lazy upgrade, not a blocking load.
// Every other pane keeps requesting the small thumbnail alone.
const Cover = ({ path, slot, resolveCoverUrl, hiResPath }) => {
  const uri = resolveCoverUrl(hiResPath || path);
  return (
    <>
      <Image
        testID={`board-cover-${slot}`}
        source={{ uri }}
        placeholder={hiResPath ? { uri: resolveCoverUrl(path) } : undefined}
        placeholderContentFit="cover"
        // Low priority so the upgrade never competes with the grid's own
        // thumbnails for the connection.
        priority={hiResPath ? 'low' : 'normal'}
        style={StyleSheet.absoluteFillObject}
        contentFit="cover"
        transition={160}
        recyclingKey={`${slot}:${hiResPath || path}`}
      />
      {/* THE MULTIPLY. Mark, 2026-12-28: "make the dark overlay be more of a
          multiply overlay rather than just a normal low opacity overlay
          black". A flat black at low alpha already IS a multiply — by a
          uniform grey — which is why it flattened the pictures: it scales
          every tone by the same factor, so the darks lose as much as the
          lights and nothing gains depth.

          What reads as "multiplied" is the picture multiplied by ITSELF:
          out = (1-a)·src + a·src². Highlights are barely touched, midtones
          and shadows deepen, colour gets denser — a photograph with more in
          it rather than a photograph behind a grey pane.

          The same URI as the layer under it, so this is the cache's own
          bitmap a second time, not a second fetch or a second decode. */}
      <View pointerEvents="none" testID={`board-multiply-${slot}`} style={styles.multiply}>
        <Image
          testID={`board-multiply-src-${slot}`}
          source={{ uri }}
          style={StyleSheet.absoluteFillObject}
          contentFit="cover"
          recyclingKey={`${slot}:multiply:${hiResPath || path}`}
        />
      </View>
    </>
  );
};

/** STYLE-RULES §3: nothing you can press is smaller than this. */
const TOUCH_TARGET = 44;

const withAlpha = (color, hexAlpha) => (
  typeof color === 'string' && /^#[0-9a-f]{6}$/i.test(color) ? color + hexAlpha : undefined
);

// Published-to-the-web cue for the boards grid: a flashing dot plus a SHARED
// caps label in the info tint, so "this board is out on the web" reads at a
// glance while scrolling. It sits at the RIGHT END OF THE CAPTION, not over
// the collage — the covers are the content, and a badge floating on them would
// compete with the photos on every card in the grid.
//
// Tapping it opens that board's share insights page: the badge is the only
// place the grid admits a board is public, so it should also be the way in to
// who has opened it.
//
// Only shared boards mount this, so no animation runs for the ordinary case.
//
// `compact` drops the caps label and keeps the flashing dot. The panel layout
// (Mark, 2026-12-30) gives the words half a panel, and a title plus a 78pt
// pill plus the cog does not fit in it — "MBC 2026" wrapped onto two lines to
// make room for a word. The name is the content; the badge is a note about
// it, so the badge is what gives way. Same target, same label, same way in to
// the insights page — it is the SEARCH ROW's marker, which is a bare dot for
// exactly this reason.
//
// `awake` is the card's: a dot nobody can see does not flash. `front` is the
// page's (utils/liveValue): the same, for a page behind another tab. Told to the
// dot itself, so changing tabs draws no card again.
//
// A FLASH, not a breath: fade down fast, hold dark for a beat, come back, then
// rest lit for longer than it was out. The long lit rest is what keeps a grid
// full of badges from reading as strobing noise.
const FLASH = pathOf([
  [260, 1, Easing.out(Easing.quad)],
  [140, 1],
  [260, 0, Easing.in(Easing.quad)],
  [700, 0],
]);
const SharedBadge = memo(function SharedBadge({ theme, boardName, onPress, compact = false, awake = true, front = null }) {
  const tint = theme.colors.accentInfo || theme.colors.primary;
  const flash = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (!awake) return undefined;
    let loop = null;
    const rest = () => {
      if (!loop) return;
      loop.stop();
      loop = null;
      flash.setValue(0);
    };
    const look = () => {
      if (front && !front.get()) { rest(); return; }
      if (loop) return;
      flash.setValue(0);
      loop = repeat(flash, FLASH);
      loop.start();
    };
    look();
    const off = front?.subscribe(look);
    return () => { off?.(); rest(); };
  }, [flash, awake, front]);

  return (
    <Pressable
      testID="board-shared-badge"
      accessibilityRole="button"
      accessibilityLabel={`${boardName} is shared on the web. See who has opened it`}
      onPress={onPress}
      // The pill is ~20pt tall by design; the touch target is not.
      hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
      style={({ pressed }) => [
        styles.sharedPill,
        compact && styles.sharedPillCompact,
        { backgroundColor: withAlpha(tint, pressed ? '3D' : '24'), opacity: pressed ? 0.9 : 1 },
      ]}
    >
      <Animated.View
        style={[
          styles.sharedDot,
          {
            backgroundColor: tint,
            opacity: along(flash, FLASH, 1, 0.15),
            transform: [{ scale: along(flash, FLASH, 1, 0.7) }],
          },
        ]}
      />
      {compact ? null : (
        <Text style={[styles.sharedPillText, { color: theme.colors.accentInk }]}>SHARED</Text>
      )}
    </Pressable>
  );
});

/**
 * THE MUSIC BOARD'S MARK, and its play key — one control, bottom-left of the
 * collage.
 *
 * Mark, 2026-12-17: an album/board that is music should SAY so and should be
 * playable. A board whose every item is audio is a playlist (utils/
 * musicBoards says why the two are the same object), and the pond makes
 * sleeve art for audio — so without this a playlist is four square covers
 * that look exactly like a holiday board.
 *
 * ON the collage rather than in the caption, unlike the SHARED badge: the
 * sleeves are what makes a playlist look like photographs, so the correction
 * belongs where the misreading happens. The caption already carries the other
 * half of the indicator ("12 tracks" instead of "12 items"), which is the part
 * that survives being glanced at.
 *
 * It is a PLAY key, not a decoration: the glyph is the state, so a board that
 * is the one currently playing shows a pause bar and the press pauses it. A
 * mark you can press is worth more than a mark you cannot, and the card's own
 * press already means "open this".
 */
const MusicKey = memo(function MusicKey({ boardName, trackCount, playing, onPress }) {
  return (
    <Pressable
      testID="board-music-key"
      accessibilityRole="button"
      accessibilityState={{ selected: !!playing }}
      accessibilityLabel={
        playing
          ? `Pause ${boardName}`
          : `Play ${boardName}, ${trackCount} track${trackCount === 1 ? '' : 's'}`
      }
      onPress={(event) => { event?.stopPropagation?.(); onPress?.(boardName); }}
      // The pill is 26pt; the target is not (§3).
      hitSlop={{ top: 14, bottom: 14, left: 14, right: 14 }}
      style={({ pressed }) => [
        styles.musicKey,
        {
          // Its own scrim, not the theme's surface: it sits on somebody's
          // album art, which can be any colour at all, and a translucent
          // theme tint over a pale sleeve leaves the glyph unreadable.
          backgroundColor: pressed ? 'rgba(0,0,0,0.78)' : 'rgba(0,0,0,0.58)',
        },
      ]}
    >
      {/* WHITE, not the theme's ink: this glyph never sits on a theme
          surface. It sits on the scrim above, which is near-black in both
          modes, so an ink chosen for a light page would vanish on it. */}
      <Icon name={playing ? 'pause' : 'play'} size={15} color="#FFFFFF" />
    </Pressable>
  );
});

/**
 * The right end of a board's caption: who it is shared with, and the way in to
 * changing that.
 *
 * VERY LIGHT GREY ON PURPOSE (Mark, 2026-12-28) — every card in the grid
 * carries one, and in the ink of the title a column of cogs competes with the
 * covers, which are the content. The quiet is the muted RUNG now rather than
 * an opacity on primary ink: the glyph then dims on press like the card does,
 * instead of being the one control that brightens. Its TOUCH TARGET is the
 * full 44 (§3) even though the glyph is 16.
 *
 * The stack is given the room the caption can spare rather than a face count,
 * so a long board name and six people cannot between them push anything off
 * the card — see `utils/faceStack`.
 */
const ShareCog = memo(function ShareCog({ board, theme, onPress, size = 16, overlay = false }) {
  const people = board.sharedWith || [];
  // DERIVED from the glyph, not a fixed pair of numbers. It was a flat 14/12,
  // which bought 44 from an 18pt glyph and silently stopped at 37 the moment
  // the panel's cog was halved to 9 (Mark, 2026-12-30). The target is the
  // invariant (§3); the glyph is the thing that varies, so the slop is what
  // has to give.
  const slop = Math.ceil((TOUCH_TARGET - size) / 2);
  /**
   * OVERLAID, in the panel's top-right corner, on the photographs (Mark,
   * 2026-12-30: "let the settings button be low opacity on the top right
   * corner of the overall board panel overlaid on top of the thumbnail").
   *
   * White, not the muted ink. The muted rung is a fraction of BLACK chosen
   * against a pale surface; over somebody's photograph it is whatever the
   * photograph is, and on a dark cover it disappears. The covers are darkened
   * by their own multiply, so white is the one ink that holds across them —
   * the same call `MusicKey` makes two components down, and it brings a soft
   * shadow for the pale-sky case rather than a scrim, because a scrim is a
   * second object and the owner asked for less, not more.
   *
   * A board with no covers at all has no photograph to sit on, only the
   * band's own grey, so there the ink goes back to the page's.
   */
  const onPictures = overlay && (board.covers || []).length > 0;
  return (
    <Pressable
      testID="board-share-settings"
      accessibilityRole="button"
      accessibilityLabel={
        people.length
          ? `Sharing for ${board.name}: ${people.length} ${people.length === 1 ? 'person' : 'people'}`
          : `Sharing for ${board.name}`
      }
      onPress={() => onPress?.(board.name)}
      hitSlop={{ top: slop, bottom: slop, left: slop, right: slop }}
      style={({ pressed }) => [
        styles.cog,
        overlay && styles.cogOverlay,
        { opacity: overlay ? overlayCogOpacity(pressed) : (pressed ? 0.5 : 1) },
      ]}
    >
      <Icon
        testID="board-cog-glyph"
        name="cog-outline"
        size={size}
        color={onPictures ? '#FFFFFF' : theme.colors.textMuted}
        style={onPictures ? styles.cogOnPictures : null}
      />
    </Pressable>
  );
});

const BoardShareControls = memo(function BoardShareControls({
  board, theme, baseUrl, available, onPress, wide,
}) {
  const people = board.sharedWith || [];
  return (
    <View style={styles.shareControls}>
      {people.length ? (
        <FaceStack
          people={people}
          available={available}
          size={FACE_SIZE}
          theme={theme}
          baseUrl={baseUrl}
        />
      ) : null}
      {/* Scales with the caption it ends, for the same reason the type does. */}
      <ShareCog board={board} theme={theme} onPress={onPress} size={wide ? 18 : 16} />
    </View>
  );
});

function PhotoVaultBoardCard({
  board,
  width,
  theme,
  resolveCoverUrl,
  onPress,
  onLongPress,
  onPressIn,
  onPressShared,
  onPressShareSettings,
  /** (name) => void — play (or pause) a board that is entirely music. Absent
   *  on a host with no player, in which case the board keeps its mark and
   *  loses only the key. */
  onPressPlay,
  /** This board is the one the player is on, and it is running. */
  playing = false,
  baseUrl,
  /**
   * Run the collage edge to edge, with square corners.
   *
   * Mark, 2026-11-26: "make the all photos viewer portion extend full width,
   * no border radius". A rounded card floating in a 7pt gutter is right for
   * the two-up grid below, where the inset is what separates one board from
   * the next — but All Photos is not one of a set, it is the whole library,
   * and giving it the screen is what says so.
   *
   * It is the COLLAGE that bleeds, not the card: `captionInset` holds the
   * name and the count at the page's own gutter, so the title still lines up
   * with the search field above it instead of sitting on the screen edge.
   */
  fullBleed = false,
  captionInset = 0,
  /**
   * This board has the row to itself — a PANEL (the grid's default, one board
   * per row). The shape it draws is documented at the branch itself, below.
   *
   * Two things follow for the pictures and the type. The COLLAGE becomes a
   * square cover plus a strip of smaller previews, because the two-up
   * collage's 65/35 split across a whole screen is one enormous crop and two
   * slivers. And the TYPE goes up a step: a 14pt title under a 186pt card is
   * the same optical size as a 16pt one under a card twice as wide, and
   * leaving it alone made the name look like a footnote to its own collage.
   */
  wide = false,
  /**
   * An explicit collage height, in points, INSTEAD of the reference aspect.
   *
   * For a panel this is NOT a number anybody chose: the band takes half the
   * panel's content box (Mark, 2026-12-30: "the thumbnail in the midway
   * mark"), and its height follows from that width — `picturesHeightFor`,
   * exported below, is what the page calls to get it. The panes divide this
   * height the same way.
   */
  collageHeight = null,
  /**
   * The list's scroll offset, as a natively-driven Animated.Value, and this
   * card's own y inside that list. Together they are the parallax: the covers
   * drift against their panes as the row crosses the screen, so the grid has
   * a little depth instead of being a flat wall.
   *
   * Both or neither. Without an anchor there is nothing to interpolate
   * against and the card simply holds still — which is what every host but
   * the one-per-row grid does.
   */
  scrollY = null,
  anchorY = null,
  /**
   * On screen or close to it. A sleeping card looks the same and moves
   * nothing: its covers hold still and its SHARED dot stays lit. See
   * `isAwake` on the page for why that matters.
   */
  awake = true,
  front = null,
}) {
  const covers = board.covers || [];

  /**
   * ONE moving layer per row, never one per cover.
   *
   * "Native-driven" is not free. On every frame of a scroll React Native walks
   * every node fed by the offset and pushes its view a new set of props, on
   * the main thread, whether or not the row is on screen and whether or not
   * the number changed; and each time a finger lifts, every one of them
   * renders again in JS: about 45 microseconds a layer on an iPhone 13
   * (2026-12-30). The covers of a row all move by the same amount, so the band
   * moves as one and the picture is the same for a third of the cost. (What
   * made the page drop frames was not this but building rows mid-fling: see
   * LIST_WINDOW on the page.)
   */
  const drift = useMemo(() => {
    if (!awake || !scrollY || anchorY == null) return null;
    // A screen of scrolling each side of the row's own position. The window
    // is what makes it LIGHT — the same 10pt spread over a longer travel.
    const screenH = Dimensions.get('window').height;
    return scrollY.interpolate({
      inputRange: [anchorY - screenH, anchorY + screenH],
      outputRange: [-PARALLAX, PARALLAX],
      extrapolate: 'clamp',
    });
  }, [awake, scrollY, anchorY]);
  const updated = board.metadata.includes(' · ')
    ? `, updated ${board.metadata.split(' · ')[1]}`
    : '';
  // A music board says what it IS in its own label, so the reader is not left
  // to infer "playlist" from a count that happens to say tracks.
  const what = board.isMusic
    ? `, playlist, ${board.trackCount} track${board.trackCount === 1 ? '' : 's'}`
    : `, ${board.count} item${board.count === 1 ? '' : 's'}`;

  const press = ({ pressed }) => ({ opacity: pressed ? 0.86 : 1 });

  const collage = (
    <View
      testID="board-collage"
      style={[
        styles.collage,
        // One or the other, never both: Yoga cannot honour an explicit
        // height and an aspect against the same width.
        collageHeight ? { height: collageHeight } : styles.collageAspect,
        // HALF the panel, which is the whole of the 50/50 split — the words
        // flex into what is left. Stated as half the panel rather than as
        // the panes' total, so the split survives the panes changing.
        wide ? { width: width / 2 } : null,
        // A step up from the panel it sits on, not the same tone: the band's
        // own ground IS `surfaceElevated`, which is what a panel is painted
        // in, so a board with no covers at all would otherwise be a floating
        // glyph with no band under it.
        { backgroundColor: wide ? theme.colors.surfaceHighlight : theme.colors.surfaceElevated },
        fullBleed && styles.collageFlush,
        // In a panel the band is the panel's TOP: the panel's own arc where
        // it meets the page, square where it meets the words below it.
        wide && styles.collageInPanel,
      ]}
    >
      {covers.length ? (wide ? (
        /* The panel's pictures: the board's own photograph, then a preview of
           each of the next things on it (Mark, 2026-12-28), across the panel's
           FULL width (Mark, 2026-12-30).

           By FLEX, not by measured widths. The band used to be sized from its
           own height — a square face plus two narrower previews — because what
           it did not take was what the words got. It spans the panel now, so
           the only thing left to say is the PROPORTION: one face to 0.7 of a
           preview, the ratio those measured widths worked out to, now stated
           once instead of multiplied out. The face stops being square, which
           it only ever was because the band was as tall as the row.

           AS MANY PANES AS THERE ARE COVERS, up to the three slots. Empty
           slots used to be drawn as the bare field, because the band was
           half a panel and a missing preview was a sliver at the end of it.
           Full width it is not a sliver: a one-item board was 41 % of its
           own photograph and 59 % grey, which is most of the panel. So the
           covers a board HAS divide the band between them.
           The shares make that safe. The old worry — "a two-cover board
           would get previews wider than its own face" — was about dividing
           the width EQUALLY; the face keeps flex 1 against a preview's 0.7
           however many there are, so it is always the widest thing in the
           band and the group still reads as "the board, then what else is
           on it". */
        <Animated.View
          testID="board-drift"
          style={[styles.driftLayer, drift && { transform: [{ translateY: drift }] }]}
        >
          <View testID="board-hero-pane" style={[styles.pane, styles.heroShare]}>
            <Cover
              path={covers[0]}
              slot="hero"
              resolveCoverUrl={resolveCoverUrl}
              hiResPath={board.heroHiRes}
            />
          </View>
          {STRIP_SLOTS.slice(0, covers.length - 1).map((slot, i) => (
            <View
              key={slot}
              testID={`board-strip-pane-${i}`}
              style={[styles.pane, styles.previewShare]}
            >
              <Cover path={covers[i + 1]} slot={slot} resolveCoverUrl={resolveCoverUrl} />
            </View>
          ))}
        </Animated.View>
      ) : (
        <>
          <View testID="board-hero-pane" style={[styles.pane, styles.heroPane]}>
            <Cover
              path={covers[0]}
              slot="hero"
              resolveCoverUrl={resolveCoverUrl}
              hiResPath={board.heroHiRes}
            />
          </View>
          <View style={styles.sideColumn}>
            <View style={[styles.pane, styles.topPane]}>
              {covers[1]
                ? <Cover path={covers[1]} slot="top" resolveCoverUrl={resolveCoverUrl} />
                : <View style={[StyleSheet.absoluteFillObject, { backgroundColor: theme.colors.surfaceHighlight }]} />}
            </View>
            <View style={[styles.pane, styles.bottomPane]}>
              {covers[2]
                ? <Cover path={covers[2]} slot="bottom" resolveCoverUrl={resolveCoverUrl} />
                : <View style={[StyleSheet.absoluteFillObject, { backgroundColor: theme.colors.surfaceHighlight }]} />}
            </View>
          </View>
        </>
      )) : (
        <View testID="board-empty-cover" style={styles.emptyCover}>
          {/* A playlist the pond has made no sleeves for still says which
              kind of empty it is. */}
          <Icon
            name={board.isMusic ? 'music-note-outline' : 'image-multiple-outline'}
            size={28}
            color={theme.colors.textMuted}
          />
        </View>
      )}
      {board.isMusic && onPressPlay ? (
        <MusicKey
          boardName={board.name}
          trackCount={board.trackCount}
          playing={playing}
          onPress={onPressPlay}
        />
      ) : null}
    </View>
  );

  const label = `${board.name}${what}${updated}${board.isLive ? ', shared on the web' : ''}`;
  // A board fills most of the screen either way, so almost every vertical
  // scroll starts on one. Without the tap-only delay the row dims the instant
  // you begin scrolling the grid.
  const pressProps = {
    ...TAP_ONLY_PRESSABLE,
    accessibilityRole: 'button',
    accessibilityLabel: label,
    onPress: () => onPress(board.name),
    onLongPress: () => onLongPress(board.name),
    onPressIn,
    delayLongPress: 500,
  };

  /**
   * ONE BOARD TO A PANEL (Mark, 2026-12-30: "change each of these boards to be
   * a border radius panel with settings on the top right and the thumbnail in
   * the midway mark and let the header text wrap around").
   *
   * This replaces the full-bleed row divided by a ridge that shipped two days
   * earlier, and it is a deliberate exception to STYLE-RULES §8 — see the note
   * added there. §8 is about spending chrome on rows whose content is text;
   * these rows ARE photographs, and a band of them running off the screen edge
   * had nowhere to put the cog but between the words and the pictures, and
   * nowhere to let a long name go but into an ellipsis.
   *
   * The panel is what buys back both:
   *
   *   · THE HEADER has the panel's whole width to wrap in, so "Harry Potter
   *     Exhibition 2026" reads in full instead of stopping at "Exhibiti…".
   *     Two lines is the cap — the list's parallax anchors assume rows of a
   *     uniform height (see `anchorFor` on the page), and at the full width
   *     almost every name fits on one line anyway.
   *   · THE PICTURES ARE THE PANEL'S RIGHT-HAND END: half of it, running its
   *     full height, with the band's right corners the panel's own at the
   *     same arc and its left edge square. The words are the other half.
   *   · THE COG IS OVERLAID on the pictures, in the panel's top-right corner,
   *     at low opacity (Mark, 2026-12-30: "let the settings button be low
   *     opacity on the top right corner of the overall board panel overlaid
   *     on top of the thumbnail"). It is out of the words' way entirely, so
   *     the title has the whole left half to itself.
   *
   * THE SPLIT WENT THE OTHER WAY FOR AN HOUR — pictures above, caption below,
   * two thirds to one. The owner asked for the vertical 50/50 back. What is
   * kept from that pass, because neither was about the split: the cog's touch
   * target is derived from its glyph rather than a fixed slop (halving the
   * glyph had silently taken it to 37pt), and the band draws as many panes as
   * the board HAS covers rather than padding out to three with empty grey.
   *
   * The panel is LIGHTER than the page in both modes — `surfaceRaised`, the
   * one rung the light ramp has above the page. See ThemeContext.
   *
   * The gutter between panels belongs to the LIST, not to the panel, for the
   * same reason the ridge did — see `panelSlot` on the page.
   */
  if (wide) {
    // What the count line can spare for faces, once the count has had its
    // floor. The words have half the panel, less their own padding.
    const faceRoom = Math.max(
      0,
      width / 2 - PANEL_PAD_LEFT - PANEL_PAD_RIGHT - NAME_FLOOR,
    );
    return (
      <Pressable
        {...pressProps}
        style={({ pressed }) => [
          styles.panel,
          { width, backgroundColor: theme.colors.surfaceRaised },
          // Empty in dark mode, where tone already separates the panel from
          // the page (utils/surfaceDepth). No border either way: the fill and
          // the lift are the edge.
          //
          // And NO `overflow: 'hidden'` to clip the band's corners — that is
          // `masksToBounds` on iOS, which clips the shadow away with them.
          // The band rounds its own two corners instead.
          depth(theme),
          press({ pressed }),
        ]}
      >
        <View style={styles.panelWords}>
          <View style={styles.panelHeader}>
            <Text
              style={[styles.name, styles.nameWide, styles.panelTitle, { color: theme.colors.textPrimary }]}
              numberOfLines={2}
            >
              {board.name}
            </Text>
            {/* Still the DOT and not the caps word: the title has half a
                panel again, and the two cannot share a line. The cog leaving
                for the pictures bought the title 26pt back; the pill needs
                86 of them. */}
            {board.isLive ? (
              <SharedBadge
                compact
                awake={awake}
                front={front}
                theme={theme}
                boardName={board.name}
                onPress={() => onPressShared?.(board.name)}
              />
            ) : null}
          </View>

          <View style={styles.panelCount}>
            <Text
              style={[styles.metadata, styles.metadataWide, { color: theme.colors.textMuted }]}
              numberOfLines={1}
            >
              {board.itemLabel ?? board.metadata}
              {board.recency ? `  ${board.recency}` : ''}
            </Text>
            {/* Beside the count, not under it: the words are only as tall as
                the pictures, and a third line does not fit in that. */}
            {board.sharedWith?.length ? (
              <FaceStack
                people={board.sharedWith}
                available={faceRoom}
                size={FACE_SIZE}
                theme={theme}
                baseUrl={baseUrl}
              />
            ) : null}
          </View>
        </View>

        {collage}

        {/* LAST, so it is over the photographs rather than under them, and
            outside the words so it can sit in the panel's own corner. All
            Photos carries none — the whole library is not a thing you
            share. */}
        {onPressShareSettings ? (
          <ShareCog overlay board={board} theme={theme} onPress={onPressShareSettings} size={18} />
        ) : null}
      </Pressable>
    );
  }

  return (
    <Pressable {...pressProps} style={({ pressed }) => [styles.card, { width }, press({ pressed })]}>
      {collage}
      {/* Caption = text column + an optional state badge pinned to the right
          edge. The column is the flexible side so a long board name truncates
          instead of shoving the badge off the card. */}
      <View style={[styles.caption, captionInset ? { paddingHorizontal: captionInset } : null]}>
        <View style={styles.captionText}>
          <Text
            style={[styles.name, wide && styles.nameWide, { color: theme.colors.textPrimary }]}
            numberOfLines={1}
          >
            {board.name}
          </Text>
          {/* One tone, the lightest the app has: the count and the age are the
              same kind of note about the board and splitting them across two
              greys made the caption a third line of hierarchy. Falls back to the
              single metadata string for boards built before the model split the
              two. */}
          <Text
            style={[styles.metadata, wide && styles.metadataWide, { color: theme.colors.textMuted }]}
            numberOfLines={1}
          >
            {board.itemLabel ?? board.metadata}
            {board.recency ? `  ${board.recency}` : ''}
          </Text>
        </View>
        {board.isLive ? (
          <SharedBadge
            awake={awake}
            front={front}
            theme={theme}
            boardName={board.name}
            onPress={() => onPressShared?.(board.name)}
          />
        ) : null}
        {/* Only real boards. All Photos is the whole library, not something
            that can be shared or unshared, so it carries no cog. */}
        {onPressShareSettings ? (
        <BoardShareControls
          board={board}
          theme={theme}
          baseUrl={baseUrl}
          // What the caption can spare for faces: the card, less the cog and
          // the gaps, less the room a SHARED badge is already taking, less a
          // floor for the name itself — a stack is never allowed to take the
          // title's last few characters.
          available={Math.max(0, width - NAME_FLOOR - COG_SLOT - (board.isLive ? SHARED_PILL_SLOT : 0))}
          onPress={onPressShareSettings}
          wide={wide}
        />
        ) : null}
      </View>
    </Pressable>
  );
}

// Proportions measured off the Pinterest boards reference (1170px @3x = 390pt):
// a 555x380px collage (1.46 aspect, noticeably wider than tall), a 360px hero
// pane (65% of the card), and ~85px (26pt) of breathing room under the
// metadata before the next row of cards.
//
// The panes used to be divided by a two-pixel seam in the page's own colour.
// Mark, 2026-12-28: "remove the line in between the images". They butt up
// against each other now — with the shade along the top and bottom giving the
// strip its edges, the covers read as one picture rather than as a diagram of
// one.

const COLLAGE_ASPECT = 1.48;

// The previews beside a row's square face, and how wide each one is against
// that face. TWO, not three: the pictures only have the right-hand side of
// the row now, and the words need the rest — a third preview took the count
// line down to a hundred points and started truncating "1944 items today".
const STRIP_SLOTS = ['strip-0', 'strip-1'];
const PREVIEW_OF_FACE = 0.7;

// ── The panel, one board to a row ────────────────────────────────────────────
// The words' own padding. The pictures have NONE: they are the panel's top
// now, edge to edge and corner to corner (Mark, 2026-12-30).
const PANEL_PAD_H = 14;

// Shared by the panel and the band, because the band's top corners ARE the
// panel's top corners.
const PANEL_RADIUS = 18;

// The words' own padding. The pictures have none — they are the panel's
// right-hand end, edge to edge.
const PANEL_PAD_LEFT = 14;
const PANEL_PAD_RIGHT = 10;
const PANEL_PAD_V = 10;

/**
 * How quiet the overlaid cog is at rest.
 *
 * "Low opacity" (Mark, 2026-12-30) with a floor under it: this glyph is the
 * only way into a board's sharing from the grid, so it has to be findable by
 * someone looking for it while staying out of the way of someone who is not.
 * Much under a half and it stops being a control you can see at all on a busy
 * cover.
 */
const OVERLAY_REST = 0.55;

/**
 * The overlaid cog's opacity, which is the whole of its press feedback.
 *
 * A function rather than two numbers inline because it is the only part of
 * this control a test can hold: RNTL hands back a Pressable's RESOLVED style,
 * so the pressed branch of a `({ pressed }) => …` is unreachable from a test
 * and `pressIn` alone does not flip it.
 *
 * It goes DOWN under the finger. The house rule is that a control dims with
 * the card beneath it rather than being the one thing on the page that lights
 * up — and a glyph that brightened on press would also be the only time this
 * one was ever at full strength.
 */
export const overlayCogOpacity = (pressed) => OVERLAY_REST * (pressed ? 0.5 : 1);

// A face plus its previews, measured in faces — the band's own width, back
// when it had one. It survives as the thing that sets the band's HEIGHT.
const PICTURE_UNITS = 1 + STRIP_SLOTS.length * PREVIEW_OF_FACE;

/**
 * How tall a panel's band of pictures is, given the panel's width.
 *
 * Mark, 2026-12-30: "1.5 the height of each board … make the thumbnail full
 * width and the header and settings be underneath it, the split being
 * horizontal at 2/3 instead of the current vertical 50/50".
 *
 * Those two asks are the same number arriving twice, which is why there is
 * only one function here. The panel is one and a half times the height it
 * was; the band is two thirds of the new panel. Two thirds of one and a half
 * is ONE — so the band keeps precisely the height the whole panel had, and
 * what 1.5× bought is the strip of words underneath it.
 *
 * The height itself is still the old half-width-over-the-picture-units: that
 * is the figure the covers were cut to and the one the page scrolled at, and
 * nothing in either ask moves it. The band's WIDTH is no longer derived at
 * all — it is the panel's, so the panes divide it by flex instead.
 */
export const picturesHeightFor = (panelWidth) => (
  Math.round((panelWidth / 2) / PICTURE_UNITS)
);

/**
 * How tall EVERY panel is: the pictures' height, or what the words need when
 * that is more (two lines of name and the count, on a narrow phone or at a
 * large system text size). One number for all of them, whatever a board is
 * called, because the list lays its rows out by arithmetic.
 */
export const panelHeightFor = (panelWidth, fontScale = 1) => Math.max(
  picturesHeightFor(panelWidth),
  // Two `nameWide` lines and one of `metadataWide`, inside the padding.
  Math.ceil(PANEL_PAD_V * 2 + (2 * 19 + 17) * fontScale),
);

// Caption-row budget. The stack gets what is left after the cog, the SHARED
// pill (when the board wears one) and a floor kept for the board's own name —
// a card is not wide enough for a title AND a crowd, and the title wins.
const FACE_SIZE = 18;
const COG_SLOT = 26;
const SHARED_PILL_SLOT = 64;
const NAME_FLOOR = 74;

const styles = StyleSheet.create({
  card: { marginBottom: 26 },
  // THE PANEL. A ROW of two things: the words, and the band that ends it.
  // `stretch` is what makes the band full height — it takes the panel's
  // height, and since the band is the taller child it also SETS it.
  //
  // No padding here: the words carry their own and the pictures want none.
  // No margin either — the gutter between two panels belongs to the list
  // (`panelSlot` on the page). And no border: the fill is the edge in dark
  // mode and `depth` is the edge in light.
  panel: {
    flexDirection: 'row',
    alignItems: 'stretch',
    borderRadius: PANEL_RADIUS,
  },
  // The words' half. Centred against the pictures beside it, which is the
  // only alignment that reads once the band is the full height of the panel.
  panelWords: {
    flex: 1,
    minWidth: 0,
    justifyContent: 'center',
    paddingLeft: PANEL_PAD_LEFT,
    paddingRight: PANEL_PAD_RIGHT,
    paddingVertical: PANEL_PAD_V,
  },
  // flex-start, not centre: with a name long enough to take two lines the
  // badge must stay at the TOP of it rather than drifting to the middle.
  panelHeader: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  // The flexible side, so the cog is pushed to the trailing edge and the name
  // wraps into whatever is left rather than shoving it off.
  panelTitle: { flex: 1, minWidth: 0 },
  // The count and the faces, on one line directly under the name — no margin
  // between, for the same reason the two-up caption has none: a name and its
  // note are one block.
  panelCount: { flexDirection: 'row', alignItems: 'center', gap: 6, minWidth: 0 },
  collage: {
    width: '100%',
    borderRadius: 9,
    overflow: 'hidden',
    flexDirection: 'row',
    // The multiply layers blend with what is painted UNDER them, so the band
    // has to be its own stacking context or a cover would multiply with the
    // page behind the card.
    isolation: 'isolate',
  },
  // Re-measured off the reference (1170px @3x): a 557x375px collage on a
  // 186pt card, and a corner arc of ~23px rather than the softer radius the
  // first pass used. Used unless the host gives an explicit height.
  collageAspect: { aspectRatio: COLLAGE_ASPECT },
  // Square, for the one card that owns the full width: a corner arc only
  // reads as a corner when there is page on the other side of it.
  collageFlush: { borderRadius: 0 },
  // …and inside a panel the band IS the panel's right-hand end, so it is
  // rounded on that edge only, at the panel's own arc. The two corners
  // coincide exactly with the panel's, which is why both read `PANEL_RADIUS`
  // rather than each naming a number. The left edge is square: there is
  // panel on the other side of it, not page.
  collageInPanel: {
    borderRadius: 0,
    borderTopRightRadius: PANEL_RADIUS,
    borderBottomRightRadius: PANEL_RADIUS,
  },
  pane: { overflow: 'hidden' },
  heroPane: { width: '65%', height: '100%' },
  sideColumn: { width: '35%', height: '100%' },
  // The panel band's panes, as SHARES of a full-width band rather than
  // measured widths: one face to 0.7 of a preview, which is the ratio the
  // measured widths worked out to. Stating the proportion once means the
  // band divides itself at any width, and nothing has to know the number.
  heroShare: { flex: 1, height: '100%' },
  previewShare: { flex: PREVIEW_OF_FACE, height: '100%' },
  topPane: { height: '50%' },
  bottomPane: { height: '50%' },
  // The parallax layer: the whole band of panes, overscanned by the drift so
  // it never shows daylight at either end of the travel. The band clips it.
  driftLayer: {
    position: 'absolute', left: 0, right: 0, top: -PARALLAX, bottom: -PARALLAX, flexDirection: 'row',
  },
  // A third of the way to a full self-multiply. At 1.0 the covers go to
  // src², which is a dramatic, contrasty look; at 0.35 the shadows gain
  // depth and the highlights stay where they were, which is the darkening
  // the flat wash was reaching for.
  multiply: { ...StyleSheet.absoluteFillObject, mixBlendMode: 'multiply', opacity: 0.35 },
  emptyCover: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  // Caption block under the collage, scaled 1.3x off the 12/11pt pass. Medium
  // weight keeps the collage leading the card; metadata stays below the title.
  // Custom faces carry their own weight: RN ignores fontWeight once fontFamily
  // names a bundled font, so the bold title uses the Bold family directly.
  // Title sits a step down from the 15pt pass, and the caption block is tightened:
  // the two lines were separated by a 1pt margin PLUS ~5pt of combined leading
  // slack (20/18 line-heights on 14/13.5pt text), which read as a gap rather than
  // one block. Line-heights pulled close to the glyph size and the margin dropped
  // so the count sits directly under the name.
  // The 9pt gap under the collage now belongs to the caption ROW, so the badge
  // is centred against both text lines rather than hanging off the title.
  caption: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 9 },
  captionText: { flex: 1, minWidth: 0 },
  // TYPE HIERARCHY. The two lines used to sit a half-step apart — semibold over
  // medium, both in textPrimary — so the caption read as two labels rather than
  // as a name with a note under it. Opening the gap in BOTH directions is what
  // makes it read as one block with an obvious first line:
  //
  //   · the name goes to EXTRA BOLD, with a touch of negative tracking.
  //     Figtree tightens on its own at display sizes but not at 14–16pt, and
  //     without the tracking a bolder weight reads wider rather than stronger.
  //     800, not 700 (Mark, 2026-12-30: "make the header font weights more
  //     bold") — and 800 rather than Black because ExtraBold is already one
  //     of the six faces the app loads, where 900 would bundle a seventh TTF
  //     for one line of type (see utils/fonts).
  //   · the count drops two weights to Light and all the way out to textMuted
  //     — the app's lightest rung (Mark, 2026-12-28: "a very light grey").
  //     The 0.78 opacity it used to carry on top of textSecondary is gone: one
  //     token saying the whole thing beats a token plus a correction.
  //
  // Custom faces carry their own weight: RN ignores `fontWeight` once
  // `fontFamily` names a bundled font, so these name the family directly.
  name: {
    fontSize: 14,
    lineHeight: 17,
    fontFamily: FONTS.extrabold,
    letterSpacing: -0.2,
    paddingHorizontal: 2,
  },
  metadata: {
    fontSize: 13.5,
    lineHeight: 16,
    fontFamily: FONTS.light,
    marginTop: 0,
    paddingHorizontal: 2,
  },
  // One board to the row: the card is twice as wide, so the caption takes the
  // step up the two-up grid cannot afford. Same families, same tracking — only
  // the optical size moves.
  nameWide: { fontSize: 16, lineHeight: 19 },
  metadataWide: { fontSize: 14, lineHeight: 17 },
  // A step smaller than the board-menu pill: on a two-up grid card it is a
  // margin note, not a button.
  shareControls: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  cog: { alignItems: 'center', justifyContent: 'center' },
  // The panel's own top-right corner, over the pictures. Inset by the arc's
  // own radius less a little, so the glyph sits inside the curve rather than
  // on the point where it starts to turn.
  cogOverlay: { position: 'absolute', top: 9, right: 9 },
  // A soft fall-off under the white, for the cover that is a bright sky. It
  // costs nothing on a dark one and saves the glyph on a pale one — cheaper
  // and quieter than the scrim a key would need.
  // Carries the glyph on a BRIGHT cover — a snowfield or a white sky, where
  // white at this opacity has nothing to sit against. Deeper and wider than
  // it looks like it needs to be: it is doing the job a scrim would, and at
  // half this it still vanished over cloud.
  cogOnPictures: {
    textShadowColor: 'rgba(0,0,0,0.65)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 4,
  },
  // Bottom-LEFT: the hero pane is the left 65%, so a key in that corner lands
  // on one photo rather than straddling the seam between two.
  musicKey: {
    position: 'absolute',
    left: 8,
    bottom: 8,
    width: 26,
    height: 26,
    borderRadius: 13,
    alignItems: 'center',
    justifyContent: 'center',
    // The scrim is dark so the glyph reads on a PALE sleeve; this is the
    // other end of the same problem. Over near-black album art the scrim
    // merges into it and the key loses its shape — the glyph stays legible
    // but the control looks like a rendering fault. A hairline of light
    // holds the circle on any sleeve, and is invisible against a pale one.
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.35)',
  },
  sharedPill: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 6, paddingVertical: 3, borderRadius: 999 },
  // Dot only. Square padding so it is a disc rather than a stubby pill.
  sharedPillCompact: { paddingHorizontal: 5, paddingVertical: 5, gap: 0 },
  sharedDot: { width: 5, height: 5, borderRadius: 2.5 },
  sharedPillText: { fontSize: 9, fontWeight: '800', letterSpacing: 0.6 },
});

export default memo(PhotoVaultBoardCard);
