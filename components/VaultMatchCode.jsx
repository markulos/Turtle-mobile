import React, { useEffect, useRef } from 'react';
import { View, Text, TextInput, Animated, Easing, StyleSheet } from 'react-native';

/**
 * ── THE NUMBER ON THE BROWSER, AS TWO ASTERISKS ──────────────────────────
 *
 * The thing you type into the vault-unlock approval card: the two digits the
 * browser that asked is showing. See utils/vaultMatch for why there is a
 * number at all.
 *
 * Mark, 2026-12-03: "fix the style of inputting the two digit confirm prompt
 * in mobile to not have a input box edge, backdrop and just show two dashes
 * that blink one at a time as user inputs but allows for a few retries in
 * case user typos". Then, looking at it: "instead of two dashes can you make
 * it two asteriks ** ?"
 *
 * So there is no field here at all to look at: two slots, each an asterisk
 * until it holds a digit, and the one waiting for the next key blinks like a
 * caret. Nothing else — no outline, no fill, no box. The card is already a
 * panel on a dimmed screen; a sunken field inside it was a second surface
 * saying the same thing, and a heavy one to put around two characters.
 *
 * THE INPUT IS STILL REAL. It is invisible (`opacity: 0`) and stretched over
 * the slots, so a tap anywhere on them focuses it and the delete key deletes.
 * It must not become `display: none`, and it must not be swapped for a
 * hand-rolled keypad: an input the platform cannot focus is one the keyboard
 * will not open for, and this card appears with the number pad already up.
 *
 * ONE BLINK, MOVING. A single Animated.Value, bound only by the slot that is
 * next: two marks blinking out of step is a fault and two in step is a pulse
 * rather than a cursor. The effect restarts on every keystroke, so the mark
 * that has just become the active one lights at once instead of inheriting
 * the middle of the previous fade. Native driver, and it stops the moment
 * both digits are in — a loop with nothing bound to it is a timer nobody is
 * watching.
 *
 * THE RETRIES are the pond's to count, not this component's: a wrong number
 * comes back as `note`, which is the pond's own sentence about how many
 * tries are left (MATCH_MAX_TRIES, raised to three for exactly the typo this
 * restyle is about). A count written here too would be a second opinion
 * about one rule. All this does is wear it: the asterisks take the warning
 * colour, which is the cue the vanished border used to carry.
 */

/**
 * How visible a mark is when it is NOT the one being waited on. Present, so
 * you can see there are two keys to press; quiet, so the blinking one is
 * unmistakably where the next digit goes.
 *
 * Below the blink's peak and only just above its trough: a resting mark that
 * is BRIGHTER than the live one for most of a cycle points at the wrong
 * slot, which is the one thing this control has to get right.
 */
export const STAR_REST = 0.2;

/**
 * The asterisk, and how far it has to come DOWN to sit where a digit sits.
 *
 * An asterisk is a superscript mark: it hangs off the cap line, so dropped
 * into a row of numerals it floats. Measured rather than nudged by eye —
 * Figtree Bold at 34px puts a digit's ink centre 11.5pt above the baseline
 * and `*`'s at 16.5pt, a 5pt lift, which scales to 6 at the 40 used here.
 * (40 rather than the digits' 34 because the mark's ink is less than half a
 * numeral's height; at 34 it reads as a speck beside the digit it stands in
 * for.) Re-measure if the face or either size changes.
 */
const STAR = '*';
const STAR_SIZE = 40;
const STAR_DROP = 6;

export default function VaultMatchCode({ code = '', onChange, note = '', busy = false, theme }) {
  const filled = code.length;
  const blink = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    // Both digits in: nothing is waiting, so nothing blinks.
    if (filled >= 2 || busy) return undefined;
    blink.setValue(1);
    const loop = Animated.loop(
      Animated.sequence([
        // The hold is its OWN step and not a `delay` on the dim below. A
        // delayed timing of a value that is bound to a view keeps a JS timer
        // that, when it fires, reaches for the view to go native — and after
        // an unmount there is no view, which in jest takes the whole worker
        // down. `Animated.delay` waits on a throwaway value instead. Same
        // beat, and the same shape SoundBars uses.
        Animated.delay(260),
        Animated.timing(blink, { toValue: 0.12, duration: 430, easing: Easing.in(Easing.quad), useNativeDriver: true }),
        Animated.timing(blink, { toValue: 1, duration: 230, easing: Easing.out(Easing.quad), useNativeDriver: true }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [filled, busy, blink]);

  // The marks carry the refusal, now that there is no border to colour. It
  // goes the moment a key is pressed, because by then the note is about the
  // number BEFORE the one being typed.
  const markInk = note ? theme.colors.accentWarning : theme.colors.textMuted;

  return (
    <View style={styles.wrap}>
      <View style={styles.slots}>
        {[0, 1].map((i) => (
          <View key={i} style={styles.slot}>
            {code[i] ? (
              <Text
                style={[styles.digit, { color: theme.colors.textPrimary }]}
                testID={`vault-match-digit-${i}`}
              >
                {code[i]}
              </Text>
            ) : (
              <Animated.Text
                style={[
                  styles.star,
                  { color: markInk, opacity: i === filled && !busy ? blink : STAR_REST },
                ]}
                testID={`vault-match-star-${i}`}
              >
                {STAR}
              </Animated.Text>
            )}
          </View>
        ))}
        {/* Invisible, and OVER the slots rather than beside them: the tap
            target has to be the thing you are looking at. */}
        <TextInput
          style={styles.catcher}
          value={code}
          onChangeText={onChange}
          keyboardType="number-pad"
          maxLength={2}
          autoFocus
          editable={!busy}
          caretHidden
          textContentType="none"
          autoComplete="off"
          accessibilityLabel="The two-digit number shown on the browser"
          testID="vault-match-input"
        />
      </View>
      {note ? (
        <Text style={[styles.note, { color: theme.colors.accentWarning }]} testID="vault-match-note">{note}</Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { alignItems: 'center', marginTop: 16 },
  // No box, no fill: the two slots ARE the control. The row is also the tap
  // target, which is why the invisible input is stretched across it.
  slots: { flexDirection: 'row', gap: 26, height: 48, alignItems: 'center' },
  slot: { width: 30, alignItems: 'center', justifyContent: 'center' },
  digit: {
    fontSize: 34, fontWeight: '700', textAlign: 'center',
    includeFontPadding: false, fontVariant: ['tabular-nums'],
  },
  // Bold, like the digit it stands in for, and pushed down onto the digits'
  // line — see STAR_DROP. `includeFontPadding: false` for the same reason
  // the digit has it: Android's extra line padding would undo the alignment.
  star: {
    fontSize: STAR_SIZE,
    fontWeight: '700',
    lineHeight: STAR_SIZE,
    textAlign: 'center',
    includeFontPadding: false,
    transform: [{ translateY: STAR_DROP }],
  },
  // The real input, invisible and over the slots. NOT display:none and not
  // unmounted — the keyboard only opens for a view it can focus.
  catcher: {
    ...StyleSheet.absoluteFillObject,
    opacity: 0,
    fontSize: 34,
    textAlign: 'center',
  },
  note: { fontSize: 12, textAlign: 'center', marginTop: 10, lineHeight: 17 },
});
