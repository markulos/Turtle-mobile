/**
 * FolderTile — a folder as a ROUNDED SQUARE coloured from its name, filled with
 * a collage of the four newest covers in its subtree (0 → tinted initial;
 * 1 full; 2 columns; 3 big-left + two stacked; 4 → 2×2, reading order
 * (TL, TR, BL, BR)), the name and count under it. A cover that fails to load is
 * dropped so the layout degrades 4→3→2→1→initial instead of leaving a hole.
 *
 * It was a DISC, in the boards' visual language. A circle is the right shape
 * for a board — a board is a subject, and subjects are round here the way faces
 * and avatars are. A folder is not a subject; it is a container of rectangular
 * things, and every cover inside it is a photograph. Cropping four photographs
 * into quarters of a circle cost the corners of all four to say something the
 * name already said. The square keeps them whole, and the small radius is what
 * stops it reading as a hard-edged thumbnail.
 */
import React, { memo, useCallback, useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Image } from 'expo-image';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import { tapHaptic } from '../../../../utils/haptics';
import { folderColor, folderTint } from './filesUtils';

export const TILE_SIZE = 72;

/**
 * The corner. FIXED rather than a fraction of the tile, because "small" is what
 * it has to stay — a proportional radius stops being small the moment anything
 * asks for a bigger tile, and at that point it is on its way back to a circle.
 *
 * 14 on 72 sits just inside the vault's own family (the boards page crops a
 * 46 pt cover at 10), tight enough to read as a square with the corners taken
 * off rather than as a squircle.
 *
 * Exported because the Unfiled tile beside these is the same shape drawn by a
 * different file, twice — the root page and the folder picker. One number, or
 * they drift.
 */
export const TILE_RADIUS = 14;

/**
 * The gutter between the cell's edge and the tile's, and so the inset the
 * caption under it has to carry to line up with the thumbnail.
 *
 * Half of the 16 that `wrap` adds to `size` for the grid's breathing room. One
 * constant because the name line and the count line both need it and a caption
 * whose two rows disagree by a point is worse than one that is plainly inset.
 */
const CAPTION_INSET = 8;

/**
 * The share mark. A folder you have given someone access to looks exactly like
 * one you have not, which is the whole problem: the only way to find out was to
 * open the folder's sheet, one folder at a time. This answers it for the whole
 * grid at a glance.
 *
 * BESIDE THE NAME, and bare — an icon and a number, no pill. It sat in the
 * tile's corner first, which kept the caption's layout simple but put a chip of
 * chrome on top of the photographs the tile exists to show. The name line is
 * where a folder's facts already live (the count is right under it), so the
 * mark belongs with them and the collage stays a collage.
 *
 * It states the COUNT, not just "shared". "Shared with 3" and "shared with 1"
 * are different facts about a folder, and the number is the one you actually
 * want when you are checking who can see what.
 */
function ShareMark({ count, theme, testID }) {
  return (
    <View
      style={styles.shareMark}
      testID={testID}
      // Decorative to a reader: the fact is already in the tile's one label,
      // and a second stop on it would read the folder's name twice.
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <Icon name="account-multiple" size={11} color={theme.colors.accentInk} />
      <Text style={[styles.shareCount, { color: theme.colors.accentInk }]} numberOfLines={1}>{count}</Text>
    </View>
  );
}

function FolderTile({ name, covers = [], count = 0, size = TILE_SIZE, base = '', pending = false, onPress, onLongPress, theme, testID, sharedWith = 0, pinned = false }) {
  const [failed, setFailed] = useState(() => new Set());
  const urls = useMemo(
    () => (covers || []).map((t) => (String(t).startsWith('http') ? String(t) : `${String(base).replace(/\/api$/, '')}${t}`)).filter((u) => !failed.has(u)).slice(0, 4),
    [covers, base, failed],
  );
  const markFailed = useCallback((u) => setFailed((s) => new Set(s).add(u)), []);
  const c = theme.colors;
  const half = size / 2;
  const cell = (u, style, i) => (
    <Image key={u + i} source={{ uri: u }} style={[styles.abs, style]} contentFit="cover" transition={80} onError={() => markFailed(u)} testID={testID ? `${testID}-cover` : undefined} />
  );
  let collage = null;
  if (urls.length === 1) collage = cell(urls[0], { left: 0, top: 0, width: size, height: size }, 0);
  else if (urls.length === 2) collage = [cell(urls[0], { left: 0, top: 0, width: half, height: size }, 0), cell(urls[1], { left: half, top: 0, width: half, height: size }, 1)];
  else if (urls.length === 3) collage = [cell(urls[0], { left: 0, top: 0, width: half, height: size }, 0), cell(urls[1], { left: half, top: 0, width: half, height: half }, 1), cell(urls[2], { left: half, top: half, width: half, height: half }, 2)];
  else if (urls.length >= 4) collage = [cell(urls[0], { left: 0, top: 0, width: half, height: half }, 0), cell(urls[1], { left: half, top: 0, width: half, height: half }, 1), cell(urls[2], { left: 0, top: half, width: half, height: half }, 2), cell(urls[3], { left: half, top: half, width: half, height: half }, 3)];

  return (
    <Pressable
      delayPressIn={0}
      onPressIn={() => { if (!pending) tapHaptic(); }}
      onPress={pending ? undefined : onPress}
      onLongPress={pending ? undefined : onLongPress}
      disabled={pending}
      accessibilityRole="button"
      // The badge is decorative to a screen reader — the fact it carries belongs
      // in the one label that is already being read, not as a second stop.
      accessibilityLabel={[
        `Open folder ${name}`,
        pinned ? 'Pinned to the top of Files.' : '',
        sharedWith > 0 ? `Shared with ${sharedWith} ${sharedWith === 1 ? 'person' : 'people'}.` : '',
      ].filter(Boolean).join('. ')}
      accessibilityState={{ disabled: pending }}
      style={({ pressed }) => [styles.wrap, { width: size + 16, opacity: pressed ? 0.6 : pending ? 0.5 : 1 }]}
      testID={testID}
    >
      <View
        style={[styles.tile, { width: size, height: size, backgroundColor: folderTint(name, 0.22), borderColor: c.border }]}
        testID={testID ? `${testID}-box` : undefined}
      >
        {collage || <Text style={[styles.initial, { color: folderColor(name), fontSize: Math.round(size * 0.42) }]}>{String(name || '?').trim().charAt(0).toUpperCase()}</Text>}
      </View>
      {/* The name and, when there is one, who else can see it. A ROW so the
          mark sits beside the name rather than under it — and the name keeps
          `flexShrink` so a long one narrows and ellipsizes instead of pushing
          the mark off the tile (STYLE-RULES §2). */}
      <View style={styles.nameRow}>
        <Text style={[styles.name, { color: c.textPrimary }]} numberOfLines={2}>{name}</Text>
        {/* With the share mark rather than on the collage, for the same
            reason: the caption is where a folder's facts live and the tile
            exists to show photographs. Accent, because a pin is STATE —
            the same thing the share mark spends it on. */}
        {pinned && (
          <Icon
            name="pin"
            size={11}
            color={c.accentInk}
            testID={testID ? `${testID}-pinned` : undefined}
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
          />
        )}
        {sharedWith > 0 && (
          <ShareMark count={sharedWith} theme={theme} testID={testID ? `${testID}-shared` : undefined} />
        )}
      </View>
      <Text style={[styles.count, { color: c.textMuted }]} numberOfLines={1}>{count}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  wrap: { alignItems: 'center', paddingVertical: 6 },
  // `overflow` is what crops the collage to the corners — without it the covers
  // are a hard-edged square sitting inside a rounded one.
  tile: { borderRadius: TILE_RADIUS, overflow: 'hidden', alignItems: 'center', justifyContent: 'center', borderWidth: StyleSheet.hairlineWidth },
  abs: { position: 'absolute' },
  initial: { fontWeight: '700' },
  // The caption's first line: the name, and the share mark when there is one.
  //
  // LEFT-ALIGNED, and to the TILE's edge rather than the cell's. The cell is
  // `size + 16` wide so the squares sit in a grid with air between them, which
  // leaves an 8pt gutter either side of the tile itself. Aligning the caption
  // to the cell would start every name 8pt left of the thumbnail above it —
  // text and image each straight, and visibly not straight with each other.
  // CAPTION_INSET is that gutter, so the name's first letter and the tile's
  // left edge are one line.
  nameRow: {
    marginTop: 6,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-start',
    gap: 3,
    alignSelf: 'stretch',
    paddingHorizontal: CAPTION_INSET,
  },
  // Bare: an icon and a number, no chip. It reads as part of the caption,
  // which is what it is.
  shareMark: { flexDirection: 'row', alignItems: 'center', gap: 1 },
  shareCount: { fontSize: 11, fontWeight: '700' },
  // `marginTop` moved to the row above — the name no longer owns the gap.
  name: { fontSize: 12.5, fontWeight: '600', textAlign: 'left', flexShrink: 1 },
  // The count follows the name rather than staying centred under it: a caption
  // half left and half centred reads as a mistake, not as two kinds of fact.
  count: {
    fontSize: 11,
    marginTop: 1,
    textAlign: 'left',
    alignSelf: 'stretch',
    paddingHorizontal: CAPTION_INSET,
  },
});

export default memo(FolderTile);
