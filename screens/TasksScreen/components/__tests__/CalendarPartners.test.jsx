import React from 'react';
import { fireEvent, render, waitFor } from '@testing-library/react-native';

const mockApi = { get: jest.fn(), delete: jest.fn() };
let mockConnected = true;
jest.mock('../../../../context/ServerContext', () => ({
  useServer: () => ({ api: mockApi, isConnected: mockConnected }),
}));

// Built INSIDE the factory: a module-level const is still in its dead zone
// when jest hoists this, so a reference to one would capture undefined.
jest.mock('../../../../context/ThemeContext', () => ({
  useTheme: () => ({
    theme: { mode: 'dark', colors: new Proxy({}, { get: () => '#334155' }) },
  }),
}));

import CalendarPartners from '../CalendarPartners';

/**
 * Linking other calendars, PHASED OUT.
 *
 * Mark, 2026-12-09: "under calendar can you phase out linking other
 * calendars". Both halves of that fail silently and in opposite directions —
 * a stray add button means the feature never actually winds down, and a block
 * that renders when it is empty means a heading sitting in Settings › Calendar
 * over nothing at all. Neither shows up in a smoke test.
 */
beforeEach(() => {
  mockConnected = true;
  mockApi.get.mockReset();
  mockApi.delete.mockReset();
  mockApi.delete.mockResolvedValue({ success: true });
});

const shares = ({ partnersIn = [], partnersOut = [] } = {}) => {
  mockApi.get.mockResolvedValue({ partnersIn, partnersOut });
};

const IN = { id: 's1', fromName: 'Michelle Boulos', withUserId: 'u2' };
const OUT = { id: 's2', withName: 'Mark Boulos', withUserId: 'u3' };

test('NOTHING is offered for making a new link', async () => {
  // The whole of the phasing out. An "Add a partner" button — or the pond
  // picker behind it — would mean the feature can still grow.
  shares({ partnersIn: [IN], partnersOut: [OUT] });
  const view = await render(<CalendarPartners />);
  await waitFor(() => view.getByText('Linked calendars'));

  expect(view.queryByText(/add a partner/i)).toBeNull();
  expect(view.queryByText(/share my calendar with/i)).toBeNull();
  // And it never asks who the candidates would BE: one call, for the shares
  // that exist. The /friends fetch only ever fed the picker.
  expect(mockApi.get).toHaveBeenCalledTimes(1);
  expect(mockApi.get).toHaveBeenCalledWith('/shares');
});

test('with nothing linked it renders NOTHING — heading included', async () => {
  // Not an empty-state blurb: the row has to leave Settings › Calendar
  // altogether for everybody who never used this.
  shares();
  const view = await render(<CalendarPartners />);
  await waitFor(() => expect(mockApi.get).toHaveBeenCalled());

  expect(view.toJSON()).toBeNull();
});

test('…and nothing while the first load is still in flight', async () => {
  // A heading that appears and then takes itself away is worse than one that
  // was never there.
  mockApi.get.mockReturnValue(new Promise(() => {}));
  const view = await render(<CalendarPartners />);

  expect(view.toJSON()).toBeNull();
});

test('a link that already EXISTS is still listed, and still removable', async () => {
  // The reason this is a wind-down and not a delete: /api/shares rows outlive
  // the UI, and this is the only place in the phone app that can end one.
  shares({ partnersIn: [IN] });
  const view = await render(<CalendarPartners />);
  await waitFor(() => view.getByText('Michelle Boulos'));

  fireEvent.press(view.getByText('Hide'));
  expect(mockApi.delete).toHaveBeenCalledWith('/shares/s1');
});

test('…in both directions — the one I share OUT too', async () => {
  shares({ partnersOut: [OUT] });
  const view = await render(<CalendarPartners />);
  await waitFor(() => view.getByText('Mark Boulos'));

  fireEvent.press(view.getByText('Stop'));
  expect(mockApi.delete).toHaveBeenCalledWith('/shares/s2');
});

test('it says it is going away', async () => {
  // Said out loud, so nobody plans their week around a feature on its way out.
  shares({ partnersIn: [IN] });
  const view = await render(<CalendarPartners />);

  await waitFor(() => view.getByText(/being retired/i));
});
