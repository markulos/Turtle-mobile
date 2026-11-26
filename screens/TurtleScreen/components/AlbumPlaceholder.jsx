/**
 * AlbumPlaceholder — a record for a track that has no cover.
 *
 * Mark, 2026-11-26: "let the album have a placeholder album cover instead of
 * being just black".
 *
 * Most of this vault has no artwork and never will: a voice memo, a file off
 * somebody's phone, a download whose source had none. What was there before
 * was a music glyph in the middle of an empty square, which is a shrug. This
 * is a RECORD — a disc with a label on it, half out of its sleeve, which is
 * what a cover-less album actually looks like.
 *
 * ── The colour is the track's own ────────────────────────────────────────
 *
 * The label takes the hue utils/trackMood derives from the title, the same
 * one washing the card behind it. So two tracks never get the same record,
 * the same track always gets its own, and the sleeve and the room it is in
 * agree without either of them being told about the other. (That module is
 * plain about where the colour comes from — the NAME, not the audio.)
 *
 * ── Static, deliberately ─────────────────────────────────────────────────
 *
 * A record that span would be the obvious next thought and it is the wrong
 * one here: this sits above a full-screen blur, and a moving layer over a
 * blur makes the system blur the region again on every frame. That is the
 * bug that made the whole app lag last week. If it ever spins, it spins
 * below the blur or not at all.
 */
import React, { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import Svg, { Circle, G } from 'react-native-svg';
import { moodOf } from '../../../utils/trackMood';

/** The disc, as a fraction of the sleeve. Off-centre, as a record in a sleeve is. */
const DISC = 0.78;
const LABEL = 0.3;

function AlbumPlaceholder({ size, trackKey, testID = 'album-placeholder' }) {
  const mood = useMemo(() => moodOf(trackKey), [trackKey]);
  const s = Math.max(1, size);
  const r = (s * DISC) / 2;
  // Pushed down and right of centre so the sleeve shows along the top-left
  // edge — a disc dead-centre reads as a target, not as a record in a cover.
  const cx = s * 0.54;
  const cy = s * 0.54;
  const label = (s * LABEL) / 2;

  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none" testID={testID}>
      <Svg width={s} height={s}>
        <G>
          {/* The vinyl. Not black — it sits ON a near-black sleeve, so it has
              to be the lighter of the two or there is nothing to see. */}
          <Circle cx={cx} cy={cy} r={r} fill="rgba(255,255,255,0.055)" />
          {/* Three grooves, falling off as they go in, which is how the light
              actually catches a record. */}
          <Circle cx={cx} cy={cy} r={r * 0.92} stroke="rgba(255,255,255,0.07)" strokeWidth={s * 0.004} fill="none" />
          <Circle cx={cx} cy={cy} r={r * 0.74} stroke="rgba(255,255,255,0.05)" strokeWidth={s * 0.004} fill="none" />
          <Circle cx={cx} cy={cy} r={r * 0.55} stroke="rgba(255,255,255,0.035)" strokeWidth={s * 0.004} fill="none" />
          {/* The label, in the track's own colour — see the note above. */}
          <Circle cx={cx} cy={cy} r={label} fill={`hsla(${mood.hue}, 58%, 52%, 0.85)`} />
          <Circle cx={cx} cy={cy} r={label * 0.58} fill={`hsla(${mood.hue2}, 54%, 44%, 0.9)`} />
          {/* The spindle hole: the one place the sleeve shows through the
              record, and the detail that makes it read as vinyl at a glance. */}
          <Circle cx={cx} cy={cy} r={Math.max(1.5, label * 0.14)} fill="rgba(0,0,0,0.55)" />
        </G>
      </Svg>
    </View>
  );
}

export default React.memo(AlbumPlaceholder);
