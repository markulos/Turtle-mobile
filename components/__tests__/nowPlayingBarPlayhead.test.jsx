/**
 * ── THE PLAYHEAD MOVES TWICE A SECOND; THE CARD MUST NOT ─────────────────
 *
 * Written while looking for why scrolling photos under the bar drops frames
 * (Mark, 2026-12-27). It was not the reason: the phone measured the same
 * before and after, and the same with the music paused. The blur was the next
 * suspect (utils/barBlurBand). This stays because it is still true that:
 *
 * The bar read the playhead itself and handed it down as a prop, so every
 * tick — two a second for as long as anything plays — rendered the whole
 * card: three thousand lines of it, for a line that moved a point.
 *
 * The time is drawn in three places (the line, and the wash on the two
 * glasses). Those read it now; the card is handed a `Playhead` to read it
 * THROUGH and is not told the time at all.
 */
import React from 'react';
import { act, render } from '@testing-library/react-native';

let mockCardRenders = 0;
let mockCardProps = null;
jest.mock('../../screens/TurtleScreen/components/NowPlayingCard', () => {
  const { Text } = require('react-native');
  return {
    __esModule: true,
    default: function MockCard(props) {
      mockCardRenders += 1;
      mockCardProps = props;
      const { Playhead } = props;
      const draw = ({ position, duration }) => <Text testID="clock">{`${position}/${duration}`}</Text>;
      return Playhead ? <Playhead>{draw}</Playhead> : draw(props);
    },
  };
});

// The playhead as the provider really hands it out: a value of its own that
// re-renders whoever reads it and nobody else.
const mockPlayhead = { value: { position: 0, duration: 0 }, readers: new Set() };
const tick = (value) => act(() => {
  mockPlayhead.value = value;
  mockPlayhead.readers.forEach((wake) => wake());
});

const mockPlayer = {
  activeTrack: { id: 't1', title: 'Being the Beloved', duration: 300 },
  isPlaying: true,
  preparing: false,
  preparingPct: 0,
  preparingStalled: false,
  interrupted: false,
  ready: true,
  togglePlayback: jest.fn(),
  previous: jest.fn(),
  next: jest.fn(),
  seekTo: jest.fn(),
};
jest.mock('../../context/MusicPlayerContext', () => {
  const { useSyncExternalStore } = require('react');
  return {
    useMusicPlayer: () => mockPlayer,
    useMusicProgress: () => useSyncExternalStore(
      (wake) => { mockPlayhead.readers.add(wake); return () => mockPlayhead.readers.delete(wake); },
      () => mockPlayhead.value,
    ),
  };
});
jest.mock('../../context/MusicBallContext', () => ({
  useMusicBall: () => ({
    nowPlaying: { title: 'Being the Beloved', subtitle: 'Audio', canPrev: true, canNext: true },
    balled: false,
    hasOptions: false,
  }),
}));
jest.mock('../../context/ThemeContext', () => ({
  useTheme: () => ({
    theme: { mode: 'light', colors: { accent: '#b8b400' } },
    soundwave: false,
    grain: 1,
    musicBubble: true,
  }),
}));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 47, bottom: 34, left: 0, right: 0 }),
}));
jest.mock('../tabBarLayout', () => ({ dockOccupied: (bottom) => bottom + 80 }));
jest.mock('../../services/musicTrackMapper', () => ({
  UNKNOWN_TRACK: 'Unknown track',
  titleOf: () => 'Being the Beloved',
  sourceOf: () => 'Audio',
}));
jest.mock('../../services/preparingProgress', () => ({ preparingLabel: () => 'Getting it ready' }));

import NowPlayingBar from '../NowPlayingBar';

beforeEach(() => {
  mockCardRenders = 0;
  mockCardProps = null;
  mockPlayhead.value = { position: 0, duration: 0 };
  mockPlayer.activeTrack = { id: 't1', title: 'Being the Beloved', duration: 300 };
});

describe('the bar and the playhead', () => {
  test('a tick moves the time on screen and does not render the card again', async () => {
    const view = await render(<NowPlayingBar />);
    const before = mockCardRenders;
    expect(before).toBeGreaterThan(0);

    await tick({ position: 12, duration: 300 });
    await tick({ position: 12.5, duration: 300 });
    await tick({ position: 13, duration: 300 });

    expect(view.getByTestId('clock').props.children).toBe('13/300');
    expect(mockCardRenders).toBe(before);
  });

  test('the card is handed something to read the time through, not the time', async () => {
    await render(<NowPlayingBar />);
    expect(typeof mockCardProps.Playhead).toBe('function');
    expect(mockCardProps.position).toBeUndefined();
    expect(mockCardProps.duration).toBeUndefined();
  });

  test('a length the player has not worked out yet is the track\'s own, as before', async () => {
    const view = await render(<NowPlayingBar />);
    // 0 until the native player has parsed the item; the queue item knows 300.
    await tick({ position: 3, duration: 0 });
    expect(view.getByTestId('clock').props.children).toBe('3/300');
    // …and the player's answer wins the moment it has one.
    await tick({ position: 4, duration: 287 });
    expect(view.getByTestId('clock').props.children).toBe('4/287');
  });
});
