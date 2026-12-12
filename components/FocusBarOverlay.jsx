import React from 'react';
import { StyleSheet, View } from 'react-native';
import { useFocusChrome } from '../utils/focusChromeShare';
import FocusTopBar, { FOCUS_BAR_HEIGHT } from './FocusTopBar';

/**
 * The focus bar again, for a page presented in its OWN native root.
 *
 * A react-native `Modal` is drawn above everything `FocusChrome` can reach, so
 * a full-screen page in modal form — every default `EdgeSwipePage` — covers
 * the app's copy of the band while still holding its height open, because the
 * page clears the hood from the same grown inset. This puts the band back,
 * inside that page, in the strip the page has already left empty.
 *
 * NO REVEAL ANIMATION, deliberately: the page this lives in is itself sliding
 * in over one that already had the bar. Something fading in on top of that
 * would be a second motion for a thing that was never away.
 *
 * It reads everything it draws off FocusChrome's own context rather than
 * working any of it out again — see utils/focusChromeShare for what that cost
 * the first time round. Nothing above it means no block, and nothing drawn.
 */
export default function FocusBarOverlay() {
  const chrome = useFocusChrome();
  if (!chrome?.card) return null;

  return (
    <>
      {/* The hood above the band, in the band's own ground: see FocusChrome.
          Without it a page whose rows scroll up under the status bar shows
          them above the countdown as well as below it. */}
      <View
        pointerEvents="none"
        testID="focus-bar-overlay-hood"
        style={[
          styles.hood,
          { height: chrome.hoodTop, backgroundColor: chrome.theme.colors.background },
        ]}
      />
      <View testID="focus-bar-overlay" style={[styles.clip, { top: chrome.hoodTop }]}>
        <FocusTopBar card={chrome.card} onStop={chrome.stop} theme={chrome.theme} />
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  clip: {
    position: 'absolute',
    left: 0,
    right: 0,
    height: FOCUS_BAR_HEIGHT,
    overflow: 'hidden',
    // Over the page's own content, which fills the modal absolutely.
    zIndex: 10,
    elevation: 10,
  },
  hood: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    zIndex: 10,
    elevation: 10,
  },
});
