import React from 'react';
import { StyleSheet, View } from 'react-native';
import { useFocusChrome } from '../utils/focusChromeShare';
import FocusTopBar, { FOCUS_BAR_HEIGHT } from './FocusTopBar';

/**
 * The bars at the top again (the focus block and the song), for a page
 * presented in its OWN native root.
 *
 * A react-native `Modal` is drawn above everything `FocusChrome` can reach, so
 * a full-screen page in modal form — every default `EdgeSwipePage` — covers
 * the app's copy of the bars while still holding their height open, because the
 * page clears the hood from the same grown inset. This puts them back, inside
 * that page, in the strip the page has already left empty.
 *
 * NO REVEAL ANIMATION, deliberately: the page this lives in is itself sliding
 * in over one that already had the bars. Something fading in on top of that
 * would be a second motion for a thing that was never away.
 *
 * It reads everything it draws off FocusChrome's own context rather than
 * working any of it out again — see utils/focusChromeShare for what that cost
 * the first time round. Nothing above it means no bars, and nothing drawn.
 */
export default function FocusBarOverlay() {
  const chrome = useFocusChrome();
  const MusicBar = chrome?.MusicBar;
  if (!chrome?.card && !MusicBar) return null;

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
      {!!chrome.card && (
        <View testID="focus-bar-overlay" style={[styles.clip, { top: chrome.hoodTop }]}>
          <FocusTopBar card={chrome.card} onStop={chrome.stop} theme={chrome.theme} />
        </View>
      )}
      {!!MusicBar && (
        <View
          testID="music-bar-overlay"
          style={[styles.music, { top: chrome.hoodTop + (chrome.card ? FOCUS_BAR_HEIGHT : 0) }]}
        >
          <MusicBar canOpen={false} />
        </View>
      )}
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
  music: { position: 'absolute', left: 0, right: 0, zIndex: 10, elevation: 10 },
  hood: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    zIndex: 10,
    elevation: 10,
  },
});
