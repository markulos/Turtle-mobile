import {
  REPEAT_ALL, REPEAT_CYCLE, REPEAT_OFF, REPEAT_ONE, nextRepeat, normalizePlayMode,
} from '../musicPlayMode';

/**
 * Repeat all / repeat one / shuffle — the rule, apart from the player.
 *
 * Mark, 2026-12-28: "for music in the web app and mobile app, have an option
 * for replay all or replay one and shuffle."
 *
 * The web app has had both for a while and keeps them under these exact names
 * and in this exact cycle (src/context/MusicPlayerContext.tsx). Two players
 * that disagreed about what "repeat" meant would be worse than one of them not
 * having it, so the agreement is pinned here.
 */
describe('the repeat cycle', () => {
  it('is off → all → one → off, like the web’s', () => {
    expect(REPEAT_CYCLE).toEqual(['off', 'all', 'one']);
    expect(nextRepeat(REPEAT_OFF)).toBe(REPEAT_ALL);
    expect(nextRepeat(REPEAT_ALL)).toBe(REPEAT_ONE);
    expect(nextRepeat(REPEAT_ONE)).toBe(REPEAT_OFF);
  });

  it('starts from the beginning when it is given something it has never heard of', () => {
    // A value written by a newer build, or a corrupted one. Pressing the key
    // must still get somewhere rather than sticking on a mode with no exit.
    expect(nextRepeat('sometimes')).toBe(REPEAT_OFF);
    expect(nextRepeat(undefined)).toBe(REPEAT_OFF);
  });
});

describe('a stored mode, on its way to the player', () => {
  it('is kept as it was written', () => {
    expect(normalizePlayMode({ repeat: 'one', shuffle: true }))
      .toEqual({ repeat: 'one', shuffle: true });
  });

  it('is the default when there is nothing, or nonsense', () => {
    // Off and in order: the state somebody who has pressed neither key is in.
    for (const junk of [null, undefined, 'all', 42, []]) {
      expect(normalizePlayMode(junk)).toEqual({ repeat: 'off', shuffle: false });
    }
    expect(normalizePlayMode({ repeat: 'loop', shuffle: 1 }))
      .toEqual({ repeat: 'off', shuffle: false });
  });

  it('only a real `true` is shuffle on', () => {
    // Anything else under that name was written by something that is not this
    // app, and guessing at it would shuffle somebody's library for them.
    expect(normalizePlayMode({ shuffle: 'yes' }).shuffle).toBe(false);
    expect(normalizePlayMode({ shuffle: 1 }).shuffle).toBe(false);
    expect(normalizePlayMode({ shuffle: true }).shuffle).toBe(true);
  });
});
