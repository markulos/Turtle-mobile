import React from 'react';
import { StyleSheet } from 'react-native';
import { render } from '@testing-library/react-native';

import DetailsSheet from '../DetailsSheet';

jest.mock('react-native-vector-icons/MaterialCommunityIcons', () => 'Icon');
// The shell drags, frosts and animates; none of that is what these assertions
// are about, and its detent animation would outlive the test (see the
// Animated note in the mobile jest memory).
jest.mock('../ViewerSheet', () => {
  const { View } = require('react-native');
  return {
    __esModule: true,
    default: ({ children }) => <View>{children}</View>,
    sheetColors: () => ({
      textPrimary: '#fff',
      textSecondary: '#aaa',
      textMuted: '#666',
      border: '#333',
      primary: '#4af',
      chip: '#fff',
      chipText: '#000',
    }),
  };
});

const item = {
  filename: 'media_1798420080854_vwqudsukf.jpg',
  type: 'photo',
  size: 2023424,
  width: 3024,
  height: 4032,
  // The shape the pond stores: a JSON array in a column (utils/viewerFormat).
  // One tag plain, one carrying an emoji — the pair that exposed this.
  tags: JSON.stringify(['Phone Uploads', 'Harry Potter Exhibition 🪄']),
};

/**
 * A TAG CHIP IS THE HEIGHT OF ITS OWN WRITING. Mark, 2026-12-28: "why aren't
 * tags texts optical centered in y direction".
 *
 * A wrapping row with no `alignItems` defaults to STRETCH, which in a wrap
 * container means every chip on a line is pulled to the height of the tallest
 * chip on that line. The chip's padding stays at the top, so all the won
 * height lands under the words and the short tag's writing sits high. An
 * emoji tag is what makes one tall: the line is laid out on the emoji font's
 * metrics, which are taller than Figtree's. Measured in a browser on these
 * same numbers: a 33pt chip stretched to 40.
 */
describe('DetailsSheet tag chips', () => {
  const renderSheet = () => render(
    <DetailsSheet item={item} onEditTags={jest.fn()} onClose={jest.fn()} theme={{ colors: {} }} />,
  );

  test('the row centres its chips instead of stretching them', async () => {
    const view = await renderSheet();
    const row = view.getByText('Phone Uploads').parent.parent;
    const style = StyleSheet.flatten(row.props.style);

    expect(style.flexWrap).toBe('wrap');
    // The default — stretch — is the bug. Anything that pins a chip to its
    // own content height fixes it; centre is the one that also lines the
    // chips up with each other.
    expect(style.alignItems).toBe('center');
  });

  test('and the pill itself stays symmetrically padded', async () => {
    // With the chip at its own height the line box is centred by
    // construction: Figtree at 14pt is 13.3pt above the baseline and 3.5pt
    // below, which puts the letter tops 11.3pt from the top edge and the
    // baseline 11.5pt from the bottom. No optical nudge is needed, and one
    // added on top of this would overshoot.
    const view = await renderSheet();
    const pill = StyleSheet.flatten(view.getByText('Phone Uploads').parent.props.style);

    expect(pill.paddingVertical).toBe(8);
    expect(pill.paddingTop).toBeUndefined();
    expect(pill.paddingBottom).toBeUndefined();
  });
});
