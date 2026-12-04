import React from 'react';
import fs from 'fs';
import path from 'path';
import { StyleSheet } from 'react-native';
import { act, render, fireEvent } from '@testing-library/react-native';

import VaultMatchCode, { STAR_REST } from '../VaultMatchCode';

/**
 * ── THE TWO-DIGIT NUMBER, AS TWO ASTERISKS ──────────────────────────────
 *
 * Mark, 2026-12-03: "fix the style of inputting the two digit confirm prompt
 * in mobile to not have a input box edge, backdrop and just show two dashes
 * that blink one at a time as user inputs but allows for a few retries in
 * case user typos". Then, looking at it: "instead of two dashes can you
 * make it two asteriks ** ?"
 *
 * Three things to hold, each quietly easy to undo:
 *
 *   · NO BOX. The next person to touch this reaches for a bordered field,
 *     because that is what a text input looks like everywhere else;
 *   · ONE blink, on the slot waiting for the next key — two blinking marks
 *     is a pulse rather than a cursor, and a blink on a slot already filled
 *     is a fault;
 *   · the input is still THERE. It is invisible, and the tempting
 *     simplification is to stop rendering it and drive the slots from a
 *     hand-rolled keypad — at which point the keyboard has nothing to focus
 *     and a card that opens with the number pad up cannot be typed into.
 *
 * It lives in a file of its own for that last reason as much as any:
 * rendered directly it takes its theme as a prop and talks to nothing else,
 * so none of the approval card's push / Face ID / sealing machinery — nor
 * the contexts those drag in — has to be mocked to look at it.
 */

// Fake timers for the whole file. The blink is a native-driver LOOP, and a
// loop by definition starts another animation at every cycle boundary: if
// one lands after jest has torn the renderer down, RN reaches for a view
// that no longer exists and takes the worker with it (not a warning — the
// process dies). Nothing here is watching the blink move, so the honest
// answer is to let no timer fire at all.
jest.useFakeTimers();

const theme = {
  mode: 'light',
  colors: {
    textPrimary: '#111',
    textMuted: '#8a8781',
    accentWarning: '#B4690E',
  },
};

const show = (props) => render(
  <VaultMatchCode code="" onChange={() => {}} note="" busy={false} theme={theme} {...props} />,
);

/** The style of a node, flattened — the component passes an array. */
const styleOf = (node) => StyleSheet.flatten(node.props.style) || {};

/** Every style object in the tree, for the assertions about what is NOT there. */
function allStyles(json) {
  const out = [];
  const walk = (n) => {
    if (!n || typeof n !== 'object') return;
    if (Array.isArray(n)) { n.forEach(walk); return; }
    if (n.props && n.props.style) out.push(StyleSheet.flatten(n.props.style) || {});
    (n.children || []).forEach(walk);
  };
  walk(json);
  return out;
}

describe('the number has no field around it', () => {
  it('draws no edge and no backdrop, anywhere in the control', async () => {
    const { toJSON } = await show({ code: '9' });
    // The whole control, walked: an outline or a fill on ANY of it is the
    // box coming back, wherever somebody decides to put it. Nothing in the
    // control is allowed a radius at all now that the mark is a glyph.
    for (const s of allStyles(toJSON())) {
      expect(s.borderWidth).toBeUndefined();
      expect(s.borderTopWidth).toBeUndefined();
      expect(s.borderBottomWidth).toBeUndefined();
      expect(s.borderRadius).toBeUndefined();
    }
  });

  it('is two slots: an asterisk for each digit not yet typed', async () => {
    const { getByTestId, queryByTestId } = await show({ code: '' });
    expect(getByTestId('vault-match-star-0')).toBeTruthy();
    expect(getByTestId('vault-match-star-1')).toBeTruthy();
    expect(queryByTestId('vault-match-digit-0')).toBeNull();
  });

  it('a typed digit replaces its own asterisk and leaves the other one', async () => {
    const { getByTestId, queryByTestId } = await show({ code: '9' });
    expect(getByTestId('vault-match-digit-0').props.children).toBe('9');
    expect(queryByTestId('vault-match-star-0')).toBeNull();
    expect(getByTestId('vault-match-star-1')).toBeTruthy();
  });
});

describe('one mark is the live one, and it is the one waiting', () => {
  // At rest the blinking slot sits at full opacity and the other at
  // STAR_REST. That contrast is the assertion: it says which slot the eye is
  // sent to, and it survives any retuning of the timing — which is the part
  // that should stay free to be tuned.
  it('the first asterisk, with nothing typed', async () => {
    const { getByTestId } = await show({ code: '' });
    expect(styleOf(getByTestId('vault-match-star-0')).opacity).toBe(1);
    expect(styleOf(getByTestId('vault-match-star-1')).opacity).toBe(STAR_REST);
  });

  it('the second, once the first digit is in', async () => {
    const { getByTestId } = await show({ code: '9' });
    expect(styleOf(getByTestId('vault-match-star-1')).opacity).toBe(1);
  });

  it('neither, while the approval is on its way', async () => {
    const { getByTestId } = await show({ code: '', busy: true });
    expect(styleOf(getByTestId('vault-match-star-0')).opacity).toBe(STAR_REST);
    expect(styleOf(getByTestId('vault-match-star-1')).opacity).toBe(STAR_REST);
  });

  /**
   * …and it genuinely blinks. The value itself cannot be watched from here —
   * a native-driver animation hands off and stops reporting to JS — so what
   * is pinned is the shape: ONE looped value, bound to the slot whose index
   * is the number of digits typed so far. Both halves of that are easy to
   * get wrong: a value per slot is two cursors, and `i === 0` is a cursor
   * that never moves.
   */
  it('is one looped value, bound to the slot the next key fills', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'VaultMatchCode.jsx'), 'utf8');
    expect(src.match(/new Animated\.Value\(/g)).toHaveLength(1);
    expect(src).toMatch(/Animated\.loop\(/);
    expect(src).toMatch(/opacity: i === filled && !busy \? blink : STAR_REST/);
    // Stopped when there is nothing left to wait for, and on unmount.
    expect(src).toMatch(/if \(filled >= 2 \|\| busy\) return undefined/);
    expect(src).toMatch(/return \(\) => loop\.stop\(\)/);
  });
});

describe('the input is invisible, not absent', () => {
  it('is rendered, and the keyboard has something to focus', async () => {
    const { getByTestId } = await show({ code: '' });
    const input = getByTestId('vault-match-input');
    expect(styleOf(input).opacity).toBe(0);
    expect(input.props.autoFocus).toBe(true);
    expect(input.props.editable).toBe(true);
    // Two digits at most, from a number pad, and no caret of its own — the
    // blinking asterisk IS the caret.
    expect(input.props.maxLength).toBe(2);
    expect(input.props.keyboardType).toBe('number-pad');
    expect(input.props.caretHidden).toBe(true);
  });

  it('hands what was typed straight out — including a delete', async () => {
    const onChange = jest.fn();
    const { getByTestId } = await show({ code: '9', onChange });
    // Each changeText in its own AWAITED act. Not ceremony: in this setup an
    // unawaited one leaves the renderer in a state where every LATER test in
    // the file mounts nothing and fails looking for a testID — which reads
    // as four broken tests somewhere else entirely. (The house note on
    // act(), paid for again.)
    await act(async () => { fireEvent.changeText(getByTestId('vault-match-input'), '94'); });
    expect(onChange).toHaveBeenCalledWith('94');
    // The typo case this whole restyle is about: backspace has to reach the
    // field even though the field cannot be seen.
    await act(async () => { fireEvent.changeText(getByTestId('vault-match-input'), ''); });
    expect(onChange).toHaveBeenLastCalledWith('');
  });

  it('takes nothing while an approval is in flight', async () => {
    const { getByTestId } = await show({ busy: true });
    expect(getByTestId('vault-match-input').props.editable).toBe(false);
  });
});

describe('a refused number', () => {
  it('colours the asterisks, since there is no longer a border to colour', async () => {
    const { getByTestId } = await show({ code: '', note: 'That is not the number on the browser. 2 more tries.' });
    expect(styleOf(getByTestId('vault-match-star-0')).color).toBe(theme.colors.accentWarning);
    expect(getByTestId('vault-match-note')).toBeTruthy();
  });

  it('says how many tries are left in the pond’s own words', async () => {
    // The pond owns that count (MATCH_MAX_TRIES); the card only repeats what
    // it was told. A number written here too would be a second opinion about
    // one rule, and the one here would be the stale one.
    const { getByTestId } = await show({ note: '1 more try.' });
    expect(getByTestId('vault-match-note').props.children).toBe('1 more try.');
  });

  it('rests quietly when there is nothing to say', async () => {
    const { queryByTestId, getByTestId } = await show({ code: '' });
    expect(queryByTestId('vault-match-note')).toBeNull();
    expect(styleOf(getByTestId('vault-match-star-0')).color).toBe(theme.colors.textMuted);
  });
});
