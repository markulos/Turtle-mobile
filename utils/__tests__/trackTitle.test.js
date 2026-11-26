import { splitTitle, titleLine } from '../trackTitle';

/**
 * Finding the artist in a filename.
 *
 * Mark, 2026-11-26: "make the title of the song left side align and a | to
 * the author". There is no author stored anywhere — a media row has a
 * filename and a source hostname — but these files are named the way
 * downloaded music always is, so the artist is in front of a dash.
 *
 * The fixtures are his actual library. And the thing most worth testing is
 * the refusals: crediting a song to half of its own name because it has a
 * hyphen in it is worse than showing no artist at all.
 */

describe('splitTitle', () => {
  test('the shape a download comes in', () => {
    expect(splitTitle('Metric_-_Help_I_m_Alive_Album_Version')).toEqual({
      artist: 'Metric', title: 'Help_I_m_Alive_Album_Version',
    });
    expect(splitTitle('Technotronic_-_Pump_Up_The_Jam')).toEqual({
      artist: 'Technotronic', title: 'Pump_Up_The_Jam',
    });
  });

  test('…and the shape a tidy file comes in', () => {
    expect(splitTitle('Tony Anderson - Chasm')).toEqual({
      artist: 'Tony Anderson', title: 'Chasm',
    });
    expect(splitTitle('Olafur Arnalds – Happiness Does Not Wait')).toEqual({
      artist: 'Olafur Arnalds', title: 'Happiness Does Not Wait',
    });
  });

  test('a bare hyphen between a multi-word name and a new word', () => {
    expect(splitTitle('Detlef_Schwerter-Sunrise')).toEqual({
      artist: 'Detlef_Schwerter', title: 'Sunrise',
    });
  });

  test('A HYPHENATED WORD IS NOT AN ARTIST', () => {
    // The trap, and the reason the bare-hyphen rule has conditions. Getting
    // this wrong credits "Spider-Man" to a band called Spider.
    expect(splitTitle('Spider-Man').artist).toBeNull();
    expect(splitTitle('Lo-Fi').artist).toBeNull();
    expect(splitTitle('Re-Entry').artist).toBeNull();
  });

  test('…and neither is a dash with nothing on one side of it', () => {
    expect(splitTitle('-Sunrise').artist).toBeNull();
    expect(splitTitle('Sunrise-').artist).toBeNull();
    expect(splitTitle(' - ').artist).toBeNull();
  });

  test('a name with no dash at all is all title', () => {
    expect(splitTitle('Skyrim_Exploration_Suite')).toEqual({
      artist: null, title: 'Skyrim_Exploration_Suite',
    });
    expect(splitTitle('7.4K_views_471_reactions_Shared')).toEqual({
      artist: null, title: '7.4K_views_471_reactions_Shared',
    });
  });

  test('only the FIRST dash divides — the rest belong to the title', () => {
    expect(splitTitle('Guru_Josh_Project_-_Infinity_-_Klaas_Vocal_Mix')).toEqual({
      artist: 'Guru_Josh_Project', title: 'Infinity_-_Klaas_Vocal_Mix',
    });
  });

  test('nothing in is nothing out, not a crash', () => {
    for (const junk of [undefined, null, '', '   ', 42]) {
      expect(() => splitTitle(junk)).not.toThrow();
      expect(splitTitle(junk).artist).toBeNull();
    }
  });
});

describe('titleLine', () => {
  test('THE SONG LEADS, the artist follows the bar', () => {
    // It is what you are looking for when you glance at a player; the name
    // of the band is the answer to a second question.
    expect(titleLine('Tony Anderson - Chasm')).toBe('Chasm  |  Tony Anderson');
  });

  test('a name with no artist in it falls back to what the card knows', () => {
    // Which is the source — "youtube.com", or "Audio" for a local file.
    expect(titleLine('Machinarium_OST', 'youtube.com')).toBe('Machinarium_OST  |  youtube.com');
  });

  test('…and the filename WINS over the fallback when it has one', () => {
    // "Metric" is better than "youtube.com", every time.
    expect(titleLine('Metric_-_Help_I_m_Alive', 'youtube.com')).toBe('Help_I_m_Alive  |  Metric');
  });

  test('no artist anywhere is just the song, not a trailing bar', () => {
    expect(titleLine('Machinarium_OST')).toBe('Machinarium_OST');
    expect(titleLine('Machinarium_OST', '')).toBe('Machinarium_OST');
    expect(titleLine('Machinarium_OST', '   ')).toBe('Machinarium_OST');
  });

  test('no name at all is not a lone bar', () => {
    expect(titleLine('', 'youtube.com')).toBe('youtube.com');
    expect(titleLine(null)).toBe('');
  });
});
