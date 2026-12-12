/**
 * ShareMediaChoice — video, the sound, or just the link.
 *
 * Mark, 2026-12-11: "if it is a video ask if user wants to save as video or
 * just audio … keep it minimalist, and just some placeholder for the motion
 * graphics for the icon that will be next to the text (just do text now to
 * match the aesthetic centered vertically in each half) just have a soundwave
 * in the middle that is dividing the top half of the screen from the bottom
 * with the other button there which is just the text."
 *
 * …and 2026-12-12: "show option of whether user wants to save as audio, video
 * or add inbox, full width and three even height parts. then follow it
 * through with picking the board to save it under."
 *
 * So: THIRDS now, not halves. A word in the middle of each, full width, and
 * the wave on the line between them. There is no card, no tile and no chrome
 * — the THIRD is the button, which is why no word needs anything round it to
 * say so.
 *
 * ── Why the wave stayed on one seam ──────────────────────────────────────
 *
 * There are two seams in a three-part screen and only one wave. It sits on
 * the FIRST, between Video and Just-the-sound, because that is the seam it
 * means something on: it is the audio mark, drawn where the picture stops
 * being part of the answer. A second copy on the lower seam would make it a
 * divider rather than a sign, and the lower seam divides "keep the media"
 * from "keep the address", which a soundwave says nothing about.
 *
 * ── Three parts, three answers, then the board ───────────────────────────
 *
 * None of the three finishes the share any more. Each one records what to DO
 * with the link and hands back to the sheet, which then asks the only
 * question left — where it goes. That is the "follow it through" half, and it
 * is why `onPick` takes a kind rather than there being three callbacks that
 * each dismiss.
 *
 * The icon slot is held open beside each word (`iconSlot`) rather than left
 * out. It is the width the motion graphic will take, so when it arrives the
 * words do not move — and until it does, the space reads as margin rather
 * than as something missing.
 */
import React from 'react';
import { Pressable, StatusBar, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import HalftoneWave from '../components/HalftoneWave';
import ShareChoiceGlyph from '../components/ShareChoiceGlyph';
import { TAP_ONLY } from '../utils/pressBehavior';
import { impactHaptic } from '../utils/haptics';

/** The lens beside each word. Was an empty slot held open for it; the mark
 *  arrived 2026-12-11 and fits the space exactly, so nothing moved. */
const ICON_SLOT = 44;
/** The wave's band height. Enough for a crest and its fade, no more. */
const WAVE_H = 132;

function Part({ label, hint, onPress, theme, testID, glyph }) {
  const c = theme.colors;
  return (
    <Pressable
      {...TAP_ONLY}
      onPressIn={() => impactHaptic('medium')}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${label}. ${hint}`}
      testID={testID}
      // The part IS the button, so it takes the whole third and the press
      // feedback is the whole third dimming. A ripple on a 260pt target
      // would read as a bug rather than as a press.
      style={({ pressed }) => [styles.part, pressed && styles.pressed]}
    >
      <View style={styles.row}>
        <View style={styles.iconSlot}>
          <ShareChoiceGlyph kind={glyph} size={ICON_SLOT} ink={c.textPrimary} />
        </View>
        <View style={styles.words}>
          <Text style={[styles.label, { color: c.textPrimary }]}>{label}</Text>
          <Text style={[styles.hint, { color: c.textTertiary }]}>{hint}</Text>
        </View>
      </View>
    </Pressable>
  );
}

export default function ShareMediaChoice({ theme, onPick, onCancel }) {
  const { width } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const c = theme.colors;

  return (
    // No fill of its own: the share sheet paints one black gradient behind
    // every state it has (ShareTargetScreen's SheetBackdrop), and a surface
    // filling itself with the raw `background` token would be the one truly
    // flat-black thing on a page of lifted off-black — which reads as a seam
    // the moment you cancel out of this and land on the picker.
    <View style={styles.root} testID="share-media-choice">
      {/* 2026-12-12: black sheet, so the clock and the back-to-app
          breadcrumb draw light. Restored when this unmounts. */}
      <StatusBar barStyle="light-content" />
      <Pressable
        {...TAP_ONLY}
        onPress={onCancel}
        accessibilityRole="button"
        accessibilityLabel="Cancel"
        hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
        testID="share-choice-cancel"
        style={[styles.close, { top: insets.top + 10 }]}
      >
        <Icon name="close" size={24} color={c.textSecondary} />
      </Pressable>

      <Part
        theme={theme}
        glyph="video"
        label="Video"
        hint="Keep the picture too"
        onPress={() => onPick('video')}
        testID="share-choose-video"
      />

      {/* The divide. Absolutely placed and centred on the FIRST seam so no
          part has to reserve room for it — a band that took layout space
          would make the three unequal, and "three even height parts" is the
          whole brief. One third down, because that is where the seam is. */}
      <View pointerEvents="none" style={[styles.wave, { top: '33.333%', marginTop: -WAVE_H / 2 }]}>
        <HalftoneWave width={width} height={WAVE_H} ink={c.textPrimary} />
      </View>

      <Part
        theme={theme}
        glyph="audio"
        label="Just the sound"
        hint="Into the Music Vault"
        onPress={() => onPick('audio')}
        testID="share-choose-audio"
      />

      {/* The lower seam takes a plain rule, not a second wave. The wave is
          the AUDIO mark — it belongs where the picture stops being part of
          the answer. What divides here is keeping the media from keeping
          only the address, which a soundwave says nothing about, and a
          second copy of it would turn a sign into a divider. */}
      <View
        pointerEvents="none"
        style={[styles.seam, { backgroundColor: c.border }]}
      />

      <Part
        theme={theme}
        glyph="link"
        label="Just the link"
        hint="Nothing is downloaded"
        onPress={() => onPick('inbox')}
        testID="share-choose-inbox"
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  // THREE EVEN PARTS. `flex: 1` each rather than a measured height, so a
  // notch, a focus bar or a rotation never splits them unevenly — and so
  // "even" survives a screen nobody tested on.
  part: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 28 },
  pressed: { opacity: 0.55 },
  // FULL WIDTH: the row fills its part and the words take what the glyph
  // leaves, so a long label wraps inside the third instead of pushing the
  // mark off the side of the screen.
  row: { flexDirection: 'row', alignItems: 'center', gap: 14, alignSelf: 'stretch', justifyContent: 'center' },
  words: { flexShrink: 1 },
  iconSlot: { width: ICON_SLOT, height: ICON_SLOT },
  // 24, down from 26: three labels have to fit where two did, and the
  // longest ("Just the sound") is the one that sets the size.
  label: { fontSize: 24, fontWeight: '700', letterSpacing: 0.2 },
  hint: { fontSize: 13, marginTop: 3 },
  wave: { position: 'absolute', left: 0, right: 0 },
  // The lower seam, on the two-thirds line. A hairline takes no layout
  // space for the same reason the wave does not: the parts stay even.
  seam: { position: 'absolute', left: 0, right: 0, top: '66.666%', height: StyleSheet.hairlineWidth },
  close: { position: 'absolute', left: 16, zIndex: 2 },
});
