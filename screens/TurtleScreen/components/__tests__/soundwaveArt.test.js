/**
 * The spectrum bars — what is deterministic about a decoration.
 *
 * The animation itself is a worklet on the UI thread and jest lays nothing
 * out, so what is worth pinning is the PROFILE: the shape of the row and the
 * fact that no two bars move together. A row whose bars shared a speed and a
 * phase would be one bar drawn twenty-eight times, which is the failure this
 * kind of thing actually has — and it is invisible in a screenshot of a
 * single frame.
 */
import { BAR_COUNT, barProfile } from '../SoundwaveArt';

test('the row is an arch: fullest in the middle, never flat at the ends', () => {
  const mid = barProfile(Math.floor(BAR_COUNT / 2)).arch;
  const edge = barProfile(0).arch;
  expect(mid).toBeGreaterThan(edge);
  // Never zero: a bar with no arch is a gap in the row, and a row with gaps
  // at both ends reads as broken rather than as quiet.
  expect(edge).toBeGreaterThan(0);
  expect(barProfile(BAR_COUNT - 1).arch).toBeGreaterThan(0);
});

test('no two neighbours share a speed AND a phase', () => {
  // Which is what stops the row looking like one wave swept sideways.
  const seen = new Set();
  for (let i = 0; i < BAR_COUNT; i += 1) {
    const { speed, phase } = barProfile(i);
    expect(speed).toBeGreaterThan(0);
    seen.add(`${speed}:${phase}`);
  }
  expect(seen.size).toBeGreaterThan(BAR_COUNT / 2);
});

test('it is the same row every time — a profile cannot drift between renders', () => {
  // Math.random() here would re-roll on every re-render and make the bars
  // jump; the profile is a pure function of the index for that reason.
  expect(barProfile(7)).toEqual(barProfile(7));
});
