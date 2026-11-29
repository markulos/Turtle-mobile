import React from 'react';
import { act, render } from '@testing-library/react-native';
import {
  MusicBallProvider, useMusicBall, useMusicBallActions,
} from '../MusicBallContext';

/**
 * ── THE WRITE-ONLY HANDLE ─────────────────────────────────────────────────
 *
 * The read context changes identity whenever a rect, a solid or the now
 * playing line moves — several times a second while someone is typing into
 * the composer. Everything that reads it re-renders with it.
 *
 * The DOCK only ever writes: a tab press sends the player home. It has no
 * business re-rendering because a rectangle moved, and it is the one
 * component in the app where a dropped frame is felt directly — the chip
 * tracks the thumb 1:1. So the setters are handed out separately, from a
 * memo that can hold forever.
 */
describe('the write-only handle', () => {
  const mount = async () => {
    const reads = [];
    const writes = [];
    function Probe() {
      reads.push(useMusicBall());
      writes.push(useMusicBallActions());
      return null;
    }
    const view = await render(
      <MusicBallProvider><Probe /></MusicBallProvider>,
    );
    return { reads, writes, view };
  };

  test('IT SURVIVES A CHANGE THAT REMAKES THE READ CONTEXT', async () => {
    const { reads, writes, view } = await mount();
    const actions = writes[0];

    await act(async () => { actions.setBalled(true); });

    // The read side really did change identity — otherwise this proves
    // nothing at all.
    expect(reads.length).toBeGreaterThan(1);
    expect(reads[reads.length - 1]).not.toBe(reads[0]);
    expect(reads[reads.length - 1].balled).toBe(true);

    // …and the write side did not.
    for (const w of writes) expect(w).toBe(actions);
    view.unmount();
  });

  test('…and it carries what a tab press needs', async () => {
    const { writes, view } = await mount();
    expect(typeof writes[0].setBalled).toBe('function');
    expect(typeof writes[0].setLandX).toBe('function');
    view.unmount();
  });

  /**
   * `landX` is read inside the value memo, so leaving it off the dependency
   * list hands every consumer a stale landing spot — the ball would go to
   * wherever the PREVIOUS tab press was. Same class as the `soundwave` dep
   * missing from ThemeContext.
   */
  test('THE LANDING SPOT IS NOT STALE', async () => {
    const { reads, writes, view } = await mount();
    expect(reads[0].landX).toBeUndefined();

    await act(async () => { writes[0].setLandX(217); });
    expect(reads[reads.length - 1].landX).toBe(217);

    await act(async () => { writes[0].setLandX(42); });
    expect(reads[reads.length - 1].landX).toBe(42);
    view.unmount();
  });
});
