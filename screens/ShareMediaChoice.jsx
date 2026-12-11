/**
 * ShareMediaChoice — video, or just the sound.
 *
 * Mark, 2026-12-11: "if it is a video ask if user wants to save as video or
 * just audio … keep it minimalist, and just some placeholder for the motion
 * graphics for the icon that will be next to the text (just do text now to
 * match the aesthetic centered vertically in each half) just have a soundwave
 * in the middle that is dividing the top half of the screen from the bottom
 * with the other button there which is just the text."
 *
 * So: two halves, a word in the middle of each, and the wave on the line
 * between them. There is no card, no tile, no icon and no chrome — the HALF
 * is the button, which is why neither word needs anything round it to say so.
 *
 * The icon slot is held open beside each word (`iconSlot`) rather than left
 * out. It is the width the motion graphic will take, so when it arrives the
 * words do not move — and until it does, the space reads as margin rather
 * than as something missing.
 */
import React from 'react';
import { Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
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

function Half({ label, hint, onPress, theme, testID, glyph }) {
  const c = theme.colors;
  return (
    <Pressable
      {...TAP_ONLY}
      onPressIn={() => impactHaptic('medium')}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${label}. ${hint}`}
      testID={testID}
      // The half IS the button, so it takes the whole half and the press
      // feedback is the whole half dimming. A ripple on a 400pt target would
      // read as a bug rather than as a press.
      style={({ pressed }) => [styles.half, pressed && styles.pressed]}
    >
      <View style={styles.row}>
        <View style={styles.iconSlot}>
          <ShareChoiceGlyph kind={glyph} size={ICON_SLOT} ink={c.textPrimary} />
        </View>
        <View>
          <Text style={[styles.label, { color: c.textPrimary }]}>{label}</Text>
          <Text style={[styles.hint, { color: c.textTertiary }]}>{hint}</Text>
        </View>
      </View>
    </Pressable>
  );
}

export default function ShareMediaChoice({ theme, onVideo, onAudio, onCancel }) {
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

      <Half
        theme={theme}
        glyph="video"
        label="Video"
        hint="Keep the picture too"
        onPress={onVideo}
        testID="share-choose-video"
      />

      {/* The divide. Absolutely placed and centred on the seam so neither
          half has to reserve room for it — a band that took layout space
          would make the two halves unequal, and "centred vertically in each
          half" is the whole brief. */}
      <View pointerEvents="none" style={[styles.wave, { top: '50%', marginTop: -WAVE_H / 2 }]}>
        <HalftoneWave width={width} height={WAVE_H} ink={c.textPrimary} />
      </View>

      <Half
        theme={theme}
        glyph="audio"
        label="Just the sound"
        hint="Into the Music Vault"
        onPress={onAudio}
        testID="share-choose-audio"
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  // Two equal halves. `flex: 1` each rather than a measured height, so a
  // notch, a focus bar or a rotation never splits them unevenly.
  half: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 28 },
  pressed: { opacity: 0.55 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  iconSlot: { width: ICON_SLOT, height: ICON_SLOT },
  label: { fontSize: 26, fontWeight: '700', letterSpacing: 0.2 },
  hint: { fontSize: 13, marginTop: 3 },
  wave: { position: 'absolute', left: 0, right: 0 },
  close: { position: 'absolute', left: 16, zIndex: 2 },
});
