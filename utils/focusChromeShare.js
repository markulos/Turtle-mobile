import { createContext, createElement, useContext } from 'react';
import { SafeAreaInsetsContext, useSafeAreaInsets } from 'react-native-safe-area-context';

/**
 * What `components/FocusChrome` already knows, published for the ONE kind of
 * page it cannot reach.
 *
 * A react-native `Modal` is presented in its own native root, above every view
 * FocusChrome draws — and the app's top-level pages are exactly that (an
 * `EdgeSwipePage` in its default form is a transparent full-screen modal). So
 * opening a folder or a PDF during a focus block would hide the bar while the
 * page still held 40pt open for it, because it clears the hood from the same
 * grown inset. Those pages put the band back inside their own modal.
 *
 * ── WHY THIS FILE EXISTS AND IS THIS EMPTY ───────────────────────────────
 *
 * The first version of that had `EdgeSwipePage` call FocusChrome's own hooks,
 * which meant every page in the app importing ThemeContext, ServerContext and
 * DownloadsContext — and DownloadsContext pulls socket.io in with it. The
 * module graph of two dozen pages grew by a websocket client, and the jest run
 * answered immediately: two unrelated suites lost their `react-native-svg`
 * mock and started asserting against the real renderer.
 *
 * So the block, the way to stop it, the theme and the real top of the screen
 * are WORKED OUT ONCE, where they already were, and handed down. A page that
 * draws the band imports this (which imports no context of ours) and the band.
 *
 * Null when no FocusChrome is above — a page rendered bare in a test, say —
 * and every reader treats that as "no block", which is the honest answer.
 */
export const FocusChromeContext = createContext(null);

/**
 * What the music bars ask of a page (given by components/FocusChrome).
 *
 *   rise   how much of the TOP safe area is the music bar. That part goes up
 *          with the page's header; the rest stays under the clock.
 *   below  the room the bar over the dock needs, on top of the dock's own.
 *
 * Not in the safe area's own `bottom`: a sheet in a window of its own reads
 * that too, and there is neither a dock nor a bar under it.
 */
export const NO_ROOM = { rise: 0, below: 0 };
export const ChromeRoomContext = createContext(NO_ROOM);
export const useChromeRoom = () => useContext(ChromeRoomContext);

/**
 * THE BOTTOM OF A PAGE WITH THE DOCK UNDER IT. Hand this to `dockOccupied` and
 * `panelBottomInset` instead of the bare safe area: it has the music bar in it
 * whenever there is one, so nothing pinned to the bottom ends up behind it.
 */
export const useDockInset = () => useSafeAreaInsets().bottom + useChromeRoom().below;

/**
 * `{ card, stop, theme, hoodTop, insets, MusicBar }`, or null outside FocusChrome.
 * `insets` are the phone's own; `MusicBar` is the song's bar while it is up.
 */
export const useFocusChrome = () => useContext(FocusChromeContext);

/**
 * The phone's own insets, without the room the bars take.
 *
 * For a window that draws NO bars: a photo viewer, a full-screen editor, a
 * sheet with a window of its own. It reads the same grown number every page
 * does, so its top keys sat 40 points too low during a focus block with nothing
 * in the gap. A page that draws the bars (EdgeSwipePage) must keep the grown one.
 */
export function useScreenInsets() {
  const grown = useSafeAreaInsets();
  return useFocusChrome()?.insets || grown;
}

/** The same, for everything inside: what is in here reads the phone's own insets. */
export function OutsideChrome({ children }) {
  const insets = useScreenInsets();
  return createElement(
    SafeAreaInsetsContext.Provider,
    { value: insets },
    createElement(ChromeRoomContext.Provider, { value: NO_ROOM }, children),
  );
}
