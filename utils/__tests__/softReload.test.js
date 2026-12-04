import {
  SOFT_RELOAD_DEBOUNCE_MS, SOFT_RELOAD_MIN_GAP_MS,
  reconcileRows, sameRow, softReloadDelay,
} from '../softReload';

const row = (id, extra = {}) => ({
  id, filename: `${id}.jpg`, tags: ['a', 'b'], width: 400, height: 300, ...extra,
});

describe('reconcileRows', () => {
  test('an identical answer is the SAME array, so the grid does not rebuild', () => {
    const prev = [row('a'), row('b'), row('c')];
    const next = [row('a'), row('b'), row('c')];
    expect(reconcileRows(prev, next)).toBe(prev);
  });

  test('a changed row is replaced; its neighbours keep their objects', () => {
    const prev = [row('a'), row('b'), row('c')];
    const next = [row('a'), row('b', { blurhash: 'LKO2' }), row('c')];
    const out = reconcileRows(prev, next);
    expect(out).not.toBe(prev);
    expect(out[0]).toBe(prev[0]);
    expect(out[1]).toBe(next[1]);
    expect(out[2]).toBe(prev[2]);
  });

  test('a new row at the front shifts the rest without replacing them', () => {
    const prev = [row('b'), row('c')];
    const next = [row('a'), row('b'), row('c')];
    const out = reconcileRows(prev, next);
    expect(out.map((r) => r.id)).toEqual(['a', 'b', 'c']);
    expect(out[1]).toBe(prev[0]);
    expect(out[2]).toBe(prev[1]);
  });

  test('a removed row is gone, and that is a different list', () => {
    const prev = [row('a'), row('b'), row('c')];
    const out = reconcileRows(prev, [row('a'), row('c')]);
    expect(out).not.toBe(prev);
    expect(out.map((r) => r.id)).toEqual(['a', 'c']);
    expect(out[1]).toBe(prev[2]);
  });

  test('the server decides the order', () => {
    const prev = [row('a'), row('b')];
    const out = reconcileRows(prev, [row('b'), row('a')]);
    expect(out).not.toBe(prev);
    expect(out[0]).toBe(prev[1]);
    expect(out[1]).toBe(prev[0]);
  });

  test('a nested field that changed counts as a change', () => {
    const prev = [row('a')];
    const next = [row('a', { tags: ['a', 'b', 'c'] })];
    expect(reconcileRows(prev, next)[0]).toBe(next[0]);
  });

  test('a field that went away counts as a change', () => {
    const prev = [row('a', { albumCover: 1 })];
    const next = [row('a')];
    expect(reconcileRows(prev, next)[0]).toBe(next[0]);
  });

  test('nothing on screen yet: the answer is taken as it is', () => {
    const next = [row('a')];
    expect(reconcileRows([], next)).toBe(next);
    expect(reconcileRows(undefined, next)).toBe(next);
  });

  test('an answer that is not a list empties the grid rather than throwing', () => {
    expect(reconcileRows([row('a')], undefined)).toEqual([]);
  });

  test('rows without an id are never mistaken for one another', () => {
    const prev = [{ filename: 'x' }, { filename: 'y' }];
    const next = [{ filename: 'x' }, { filename: 'y' }];
    const out = reconcileRows(prev, next);
    expect(out[0]).toBe(next[0]);
    expect(out[1]).toBe(next[1]);
  });
});

describe('sameRow', () => {
  test('compares by content, not identity', () => {
    expect(sameRow(row('a'), row('a'))).toBe(true);
    expect(sameRow(row('a'), row('a', { width: 401 }))).toBe(false);
    expect(sameRow(row('a'), null)).toBe(false);
  });
});

describe('softReloadDelay', () => {
  const T = 1_000_000;

  test('a lone event waits only the debounce, as before', () => {
    expect(softReloadDelay({ now: T, lastReloadAt: 0, pendingSince: T }))
      .toBe(SOFT_RELOAD_DEBOUNCE_MS);
  });

  test('an event just after a refetch waits out the gap', () => {
    expect(softReloadDelay({ now: T + 1000, lastReloadAt: T, pendingSince: T + 1000 }))
      .toBe(SOFT_RELOAD_MIN_GAP_MS - 1000);
  });

  test('a steady stream cannot push the refetch back for ever', () => {
    // Events every 300 ms since T: each one used to restart a 600 ms timer.
    let fireAt = 0;
    for (let now = T; now < T + 20_000; now += 300) {
      fireAt = now + softReloadDelay({ now, lastReloadAt: 0, pendingSince: T });
      if (fireAt <= now + 300) break;
    }
    expect(fireAt).toBeLessThanOrEqual(T + SOFT_RELOAD_MIN_GAP_MS);
  });

  test('never negative', () => {
    expect(softReloadDelay({ now: T, lastReloadAt: 0, pendingSince: T - 60_000 })).toBe(0);
  });
});
