/** Where the full player opens, from each of the things it is while closed. */
import React from 'react';
import { Text } from 'react-native';
import { render } from '@testing-library/react-native';

let mockMini;
const mockBall = { setBalled: jest.fn(), setExpanded: jest.fn() };
const mockTarget = jest.fn();
const mockNavigate = jest.fn();
jest.mock('../../context/ThemeContext', () => ({ useTheme: () => ({ musicMini: mockMini }) }));
jest.mock('../../context/MusicBallContext', () => ({ useMusicBall: () => mockBall }));
jest.mock('../../context/OpenTargetContext', () => ({ useOpenTarget: () => ({ open: mockTarget }) }));
jest.mock('../../services/navigationRef', () => ({ navigateToTab: (tab) => mockNavigate(tab) }));

import useOpenPlayer from '../useOpenPlayer';

let open;
function Probe() { open = useOpenPlayer(); return <Text>x</Text>; }
beforeEach(() => jest.clearAllMocks());

test('from the bar over the dock: right here, and the page under it stays', async () => {
  mockMini = 'dock';
  await render(<Probe />);
  open();
  expect(mockBall.setExpanded).toHaveBeenCalledWith(true);
  expect(mockBall.setBalled).toHaveBeenCalledWith(false);
  expect(mockNavigate).not.toHaveBeenCalled();
  expect(mockTarget).not.toHaveBeenCalled();
});

test.each(['bar', 'ball'])('from the %s: on the Music page, where its strip is', async (mini) => {
  mockMini = mini;
  await render(<Probe />);
  open();
  expect(mockTarget).toHaveBeenCalledWith({ kind: 'musicPlayer' });
  expect(mockNavigate).toHaveBeenCalledWith('Photos');
  expect(mockBall.setExpanded).not.toHaveBeenCalled();
});
