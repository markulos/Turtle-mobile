import { nightAt, placeOfOffsets, placeOfPhone, placeOfZone, sunHeight } from '../nightTime';

const at = (iso) => Date.parse(iso);
/** How many minutes the next change is from the published time. */
const off = (from, zone, published) => (nightAt(at(from), placeOfZone(zone)).until - at(published)) / 60000;

describe('when the sun is down', () => {
  test('sunset and sunrise as an almanac has them, on both sides of the world', () => {
    // Toronto, New Year: down 16:51, up 07:51 the next morning.
    expect(Math.abs(off('2026-12-31T17:00:00Z', 'America/Toronto', '2026-12-31T21:51:00Z'))).toBeLessThan(3);
    expect(Math.abs(off('2027-01-01T02:00:00Z', 'America/Toronto', '2027-01-01T12:51:00Z'))).toBeLessThan(3);
    // London, midsummer: down 21:21 summer time.
    expect(Math.abs(off('2026-06-21T12:00:00Z', 'Europe/London', '2026-06-21T20:21:00Z'))).toBeLessThan(3);
    // Sydney, New Year's Eve: down 20:09 summer time.
    expect(Math.abs(off('2026-12-31T01:00:00Z', 'Australia/Sydney', '2026-12-31T09:09:00Z'))).toBeLessThan(3);
  });

  test('light by day, dark by night, and the next change really is one', () => {
    const place = placeOfZone('America/Toronto');
    const noon = nightAt(at('2026-12-31T17:00:00Z'), place);
    expect(noon.dark).toBe(false);
    expect(nightAt(noon.until + 1000, place).dark).toBe(true);
    expect(nightAt(at('2027-01-01T04:00:00Z'), place).dark).toBe(true);
  });

  test('a place where the sun does not set, or does not rise, has no next change', () => {
    const north = placeOfZone('Arctic/Longyearbyen');
    expect(nightAt(at('2026-06-21T23:00:00Z'), north)).toEqual({ dark: false, until: null });
    expect(nightAt(at('2026-12-21T11:00:00Z'), north)).toEqual({ dark: true, until: null });
  });

  test('the old names a phone may still say are the same place', () => {
    expect(placeOfZone('Asia/Calcutta')).toEqual(placeOfZone('Asia/Kolkata'));
    expect(placeOfZone('America/Montreal')).toEqual(placeOfZone('America/Toronto'));
    expect(placeOfZone('Nowhere/Atall')).toBeNull();
    expect(placeOfZone(undefined)).toBeNull();
  });

  test('without a name the clock says enough: half an hour out at most, right half of the world', () => {
    const guess = nightAt(at('2026-12-31T17:00:00Z'), placeOfOffsets(300, 240)).until;
    expect(Math.abs(guess - at('2026-12-31T21:51:00Z')) / 60000).toBeLessThan(30);
    expect(placeOfOffsets(-660, -600)).toEqual({ lat: -35, lon: 150 }); // Sydney
    expect(placeOfOffsets(-330, -330)).toEqual({ lat: 15, lon: 82.5 }); // India, no summer time
  });

  test('a phone with no Intl at all still gets an answer', () => {
    const real = Intl.DateTimeFormat;
    Intl.DateTimeFormat = () => { throw new Error('none'); };
    try { expect(Number.isFinite(placeOfPhone().lon)).toBe(true); } finally { Intl.DateTimeFormat = real; }
  });

  test('the sun is overhead at noon on the equator at an equinox', () => {
    expect(sunHeight(at('2026-03-20T12:07:00Z'), { lat: 0, lon: 0 })).toBeGreaterThan(89);
  });
});
