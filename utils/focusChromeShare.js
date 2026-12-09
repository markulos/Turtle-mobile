import { createContext, useContext } from 'react';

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
 * draws the band imports this (react, and nothing else) and the band itself.
 *
 * Null when no FocusChrome is above — a page rendered bare in a test, say —
 * and every reader treats that as "no block", which is the honest answer.
 */
export const FocusChromeContext = createContext(null);

/** `{ card, stop, theme, hoodTop }`, or null outside FocusChrome. */
export const useFocusChrome = () => useContext(FocusChromeContext);
