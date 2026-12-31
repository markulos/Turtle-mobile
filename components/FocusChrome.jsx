import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated, Easing, LayoutAnimation, Platform, StyleSheet, UIManager, View,
} from 'react-native';
import { SafeAreaInsetsContext, useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '../context/ThemeContext';
import { useServer } from '../context/ServerContext';
import { useSyncSignals } from '../context/DownloadsContext';
import { focusCardFor } from '../utils/pomodoroState';
import { dockBarRoom, DOCK_BAR_ROOM } from '../utils/dockBar';
import { ChromeRoomContext, FocusChromeContext } from '../utils/focusChromeShare';
import { frontHeader } from '../utils/frontHeader';
import { useLiveValue } from '../utils/liveValue';
import { useMusicBarPlace } from '../utils/musicBarUp';
import useReveal, { REVEAL_MS } from '../utils/useReveal';
import FocusTopBar, { FOCUS_BAR_HEIGHT } from './FocusTopBar';
import MusicTopBar, { MUSIC_BAR_HEIGHT } from './MusicTopBar';

/**
 * ── THE FOCUS BAR'S ROOM, AND WHY NO SCREEN HAD TO BE TOLD ABOUT IT ──────
 *
 * Mark, 2026-12-09: "during a focus session active keep on the very top header
 * globally between the safe zone and the very top of any page a full width bar
 * that shows the focus session countdown as it shows in the chat tab […] let
 * the pages in the app adjust for the reveal of this top header height."
 *
 * The bar is easy; the second sentence is the whole problem. "Every page comes
 * down by 40pt while a block runs" is a change to ~30 screens, panels and
 * overlays, each of which clears the top hood its own way (STYLE-RULES §4:
 * `panelTopInset(insets.top)`, `paddingTop: insets.top + 6`, a measured header
 * height). Editing all of them means every page written AFTER this one has to
 * remember too, and the one that forgets draws its title under the countdown.
 *
 * So nothing is edited. There is already exactly one number the whole app
 * agrees means "how far down the page content has to start", and every one of
 * those call sites reads it from the same place:
 *
 *     useSafeAreaInsets().top
 *
 * This component provides that context to the navigator with the bar's height
 * ADDED while a block is running. The hood grew; the app's own rule for
 * clearing the hood does the rest, on every page at once, including ones that
 * do not exist yet. 144 call sites, nothing to keep in step.
 *
 * ── WHY THE PROVIDER IS SAFE TO OVERRIDE ─────────────────────────────────
 *
 * `useSafeAreaInsets` is a plain React context read, so a nearer Provider
 * wins. react-navigation's `SafeAreaProviderCompat` — which wraps every
 * navigator — explicitly passes insets straight through when it finds some
 * already in context ("don't wrap the stack in another safe area provider"),
 * so the override survives the whole way down to the screens.
 *
 * The ONE thing it cannot reach is the library's `<SafeAreaView>`, which is a
 * NATIVE view that measures the window for itself and never looks at the
 * context. There was one on a page inside the navigator — the Notes root —
 * and it is a `View` with `paddingTop: insets.top` now, for exactly this
 * reason. (MediaGallery's is inside a `Modal` with its own native root, which
 * this bar does not cover and should not push down.)
 *
 * ── WHY THE BAR IS AN OVERLAY AND NOT A ROW ──────────────────────────────
 *
 * It is drawn absolutely, at the REAL top inset, over the navigator. As a row
 * above the navigator it would push every screen's own chrome — the frosted
 * chat header, the vault's gradient — out from under the status bar, leaving
 * a plain band across the notch on every page. As an overlay the screens keep
 * painting under the hood exactly as they do today; the bar simply sits in the
 * strip they have just been told to leave empty.
 *
 * ── THE REVEAL ───────────────────────────────────────────────────────────
 *
 * The inset changes in one commit, so the pages would jump 40pt. The relayout
 * is handed to `LayoutAnimation` — the app's existing tool for this exact
 * move (the chat's bottom inset rides the console open and shut the same way)
 * — which animates the native layout rather than re-rendering the tree per
 * frame. `update` only: a global `create`/`delete` config would also animate
 * every unrelated view that happened to mount in the same commit.
 *
 * The bar itself does NOT ride that; it fades and slides down from under the
 * hood on the native driver, so frame one is a transform rather than a height
 * and the band is never drawn half-built.
 *
 * ── THE ONE THING AN OVERLAY CANNOT COVER ────────────────────────────────
 *
 * A react-native `Modal` is presented in its OWN native root, above every view
 * this component can reach. The app's top-level pages are exactly that — an
 * `EdgeSwipePage` in its default form is a transparent full-screen modal — so
 * opening a folder, a PDF or the planner's day sheet would hide the bar while
 * the page below it still held 40pt open for it: a gap with nothing in it.
 *
 * So the band has a second mount, `components/FocusBarOverlay`, which those
 * pages render INSIDE their own modal. It works nothing out for itself: the
 * block, the way to stop it, the theme and the real top of the screen are all
 * published from here through `utils/focusChromeShare`, which exists precisely
 * so that a page does not have to import three contexts (and, through
 * DownloadsContext, socket.io) to draw a 40pt band.
 */

/**
 * ── THE MUSIC BAR STANDS HERE TOO ────────────────────────────────────────
 *
 * Mark, 2026-12-31: the closed player is "a bar on the top similar to focus
 * bar", and "fix the margins for focus on every page and the new music top
 * header". So it is the same mechanism and not a second one: both bars add
 * their height to the one number every page reads, and one place draws them,
 * the block first and the song under it. The song slides out from under the
 * block's band, and moves down by itself when a block starts.
 *
 * A window that draws no bars (the photo viewer) must not leave room for them:
 * it wraps itself in `OutsideChrome` (utils/focusChromeShare).
 */

// Android needs LayoutAnimation switched on before it will animate anything.
// Two other modules say this too (TurtleScreen, ClaudeConsole) and the call is
// idempotent — but both of those live inside the LAZY Turtle tab, so on a
// phone that has not opened it the pages would snap rather than slide.
if (Platform.OS === 'android' && UIManager.setLayoutAnimationEnabledExperimental) {
  UIManager.setLayoutAnimationEnabledExperimental(true);
}

/** The song's bar while the header in front stays put, or a page says nothing. */
const STILL = new Animated.Value(0, { useNativeDriver: true });
const liftOf = (hidden) => (hidden
  ? hidden.interpolate({ inputRange: [0, MUSIC_BAR_HEIGHT], outputRange: [0, -MUSIC_BAR_HEIGHT], extrapolate: 'clamp' })
  : STILL);
const HANDOVER_MS = 200;

/**
 * THE SONG GOES UP WITH THE PAGE'S HEADER, and comes down with it.
 *
 * Mark, 2026-12-31, of the headers that slide: "make this also the default
 * behaviour for the top bar for music". It is the first 44 points of the same
 * movement (utils/slidingHeader counts them in), read off the header in front
 * (utils/frontHeader), so the two move as one piece on the UI thread. The strip
 * under the clock and the focus block stay.
 *
 * Another page in front has its header somewhere else, and its own scroll says
 * where. The bar glides from the one to the other instead of jumping, and lets
 * go of the old page's scroll when it is there.
 *
 * Its own component, so that a change of page renders this and not the app.
 */
const Riding = memo(function Riding({ children }) {
  const front = useLiveValue(frontHeader.current);
  const [, settle] = useState(0);
  const at = useRef(null);
  if (at.current === null) at.current = { front, node: liftOf(front), blend: null };
  else if (at.current.front !== front) {
    const blend = new Animated.Value(0, { useNativeDriver: true });
    at.current = {
      front,
      blend,
      node: Animated.add(
        Animated.multiply(at.current.node, blend.interpolate({ inputRange: [0, 1], outputRange: [1, 0] })),
        Animated.multiply(liftOf(front), blend),
      ),
    };
  }
  useEffect(() => {
    const { blend } = at.current;
    if (!blend) return;
    Animated.timing(blend, {
      toValue: 1, duration: HANDOVER_MS, easing: Easing.out(Easing.cubic), useNativeDriver: true,
    }).start(({ finished }) => {
      if (!finished || at.current.blend !== blend) return;
      at.current = { front, node: liftOf(front), blend: null };
      settle((n) => n + 1);
    });
  }, [front]);
  return (
    <Animated.View testID="music-chrome-ride" style={{ transform: [{ translateY: at.current.node }] }}>
      {children}
    </Animated.View>
  );
});

export default function FocusChrome({ children }) {
  const { theme } = useTheme();
  const { api } = useServer();
  const insets = useSafeAreaInsets();
  // The SHARED read the Lock Screen's driver uses as well
  // (PomodoroLiveEffects), so the bar and the island can never disagree about
  // which block is live. Not a socket of its own: see utils/pomodoroState.
  const { pomodoroView, focusSession } = useSyncSignals();

  const card = useMemo(
    () => focusCardFor(pomodoroView, focusSession),
    [pomodoroView, focusSession],
  );
  const active = !!card;

  /**
   * Stop whatever block is running.
   *
   * REST rather than the `pomodoro-stop` socket emit, because that emit only
   * ever reached the pond's OWN pomodoro — on a task-linked block the key was
   * dead. `/pomodoro/stop` cancels whichever timer is live, task-linked first
   * (the same precedence `focusCardFor` uses to decide what to draw) and
   * bridges back over the socket, so the planner's ring and the Lock Screen
   * card go at the same moment. Offline, the pond still holds the block and
   * the next read says so.
   */
  const stop = useCallback(async () => {
    try { await api.post('/pomodoro/stop', {}); } catch { /* offline */ }
  }, [api]);

  /**
   * The card the band is drawing. LATCHED, because the band outlives the
   * block by one animation: when a session is stopped the card is null in the
   * very same commit, and a band that drew `null` would blink out instead of
   * fading — which is the frame the pages are sliding back up through.
   */
  const lastCard = useRef(card);
  if (card) lastCard.current = card;

  // The song's bar: at the top (drawn here), over the dock (MusicDockBar draws
  // that one, off the room given below), or not at all.
  const musicAt = useMusicBarPlace();
  const musicOn = musicAt === 'top';
  const below = musicAt === 'dock' ? DOCK_BAR_ROOM : 0;
  useEffect(() => { dockBarRoom.set(below); }, [below]);

  // Mounted spans the block AND its exit. `active` alone is the layout.
  const { mounted, reveal } = useReveal(active);
  const { mounted: musicMounted, reveal: musicReveal } = useReveal(musicOn);
  const barsH = (active ? FOCUS_BAR_HEIGHT : 0) + (musicOn ? MUSIC_BAR_HEIGHT : 0);

  /** The song's place: under the block, or under the hood when there is none. */
  const musicY = useMemo(() => Animated.add(
    reveal.interpolate({ inputRange: [0, 1], outputRange: [-MUSIC_BAR_HEIGHT, FOCUS_BAR_HEIGHT - MUSIC_BAR_HEIGHT] }),
    musicReveal.interpolate({ inputRange: [0, 1], outputRange: [0, MUSIC_BAR_HEIGHT] }),
  ), [reveal, musicReveal]);
  /** The strip over them, there as soon as either is. */
  const hoodShown = useMemo(() => Animated.subtract(
    Animated.add(reveal, musicReveal), Animated.multiply(reveal, musicReveal),
  ), [reveal, musicReveal]);

  /**
   * The page's half of the reveal, configured DURING RENDER — this commit is
   * the one carrying the new inset, and a `useEffect` would fire one commit
   * too late and miss the move it is meant to animate. Same shape as the chat
   * header's `chatTopLayoutSig`.
   */
  const taken = barsH + below;
  const prevTaken = useRef(taken);
  if (prevTaken.current !== taken) {
    LayoutAnimation.configureNext({
      duration: REVEAL_MS,
      update: { type: LayoutAnimation.Types.easeInEaseOut },
    });
    prevTaken.current = taken;
  }

  /**
   * The hood, as every page below reads it. The bar's height goes on `top`
   * and nothing else moves — the dock, which reads `bottom`, must not. (What the
   * bar over the dock needs is handed down beside it, as `below`.)
   *
   * EVERY tab takes it at once, the ones behind too. Holding it back for them
   * until they were opened saved a few milliseconds of the slide and cost the
   * page: the Planner and Profile took the new top in a second, heavy update
   * just after the turn, and stood there blank, deaf to touches, until another
   * tab was opened (seen every time on the iPhone, 2026-12-31).
   */
  const shifted = useMemo(
    () => (barsH ? { ...insets, top: insets.top + barsH } : insets),
    [insets, barsH],
  );

  /** What part of that room is the song's: see utils/focusChromeShare. */
  const room = useMemo(() => ({ rise: musicOn ? MUSIC_BAR_HEIGHT : 0, below }), [musicOn, below]);

  /** What a page inside its own native root needs to draw the band itself. */
  const share = useMemo(
    () => ({ card, stop, theme, hoodTop: insets.top, insets, MusicBar: musicOn ? MusicTopBar : null }),
    [card, stop, theme, insets, musicOn],
  );

  return (
    <View style={styles.root}>
      <FocusChromeContext.Provider value={share}>
        <SafeAreaInsetsContext.Provider value={shifted}>
          <ChromeRoomContext.Provider value={room}>
            {children}
          </ChromeRoomContext.Provider>
        </SafeAreaInsetsContext.Provider>
      </FocusChromeContext.Provider>
      {(mounted || musicMounted) && (
        // The hood. The band's ground is the page's own background, so the
        // strip between it and the top of the screen has to be that ground
        // too. A page whose header collapses on scroll (Profile, the vault)
        // lets its rows run up under the status bar, which is fine on its own
        // and wrong with the band there: rows showed ABOVE the countdown and
        // BELOW it, and the band read as a slab floating in the middle of the
        // list (Mark, 2026-12-11, on an iPhone 13). Fades with the band, and
        // takes no touches: there is nothing up there to press.
        <Animated.View
          pointerEvents="none"
          testID="focus-chrome-hood"
          style={[
            styles.hood,
            { height: insets.top, backgroundColor: theme.colors.background, opacity: hoodShown },
          ]}
        />
      )}
      {musicMounted && (
        // Drawn before the block's band, which it comes out from under. The
        // box is as tall as both, so it lets touches through where it is empty.
        <View
          style={[styles.clip, styles.musicClip, { top: insets.top }]}
          pointerEvents="box-none"
          testID="music-chrome-bar"
        >
          <Animated.View style={{ opacity: musicReveal, transform: [{ translateY: musicY }] }}>
            <Riding><MusicTopBar /></Riding>
          </Animated.View>
        </View>
      )}
      {mounted && (
        // The clip. The band travels out from UNDER the hood rather than over
        // it: without this the slide would draw the bar across the clock for
        // the first half of the animation.
        <View style={[styles.clip, { top: insets.top }]} testID="focus-chrome-bar">
          <Animated.View
            style={{
              opacity: reveal,
              transform: [{
                translateY: reveal.interpolate({
                  inputRange: [0, 1],
                  outputRange: [-FOCUS_BAR_HEIGHT, 0],
                }),
              }],
            }}
          >
            <FocusTopBar card={lastCard.current} onStop={stop} theme={theme} />
          </Animated.View>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  /**
   * Over the navigator, under the app's floating furniture (the music ball,
   * the portal host), which are siblings of AppContent and therefore painted
   * after this whole subtree. `elevation` says the same thing to Android,
   * where tree order alone does not decide.
   */
  clip: {
    position: 'absolute',
    left: 0,
    right: 0,
    height: FOCUS_BAR_HEIGHT,
    overflow: 'hidden',
    zIndex: 10,
    elevation: 10,
  },
  musicClip: { height: FOCUS_BAR_HEIGHT + MUSIC_BAR_HEIGHT },
  /** The status-bar strip above the band. Same layer as the band. */
  hood: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    zIndex: 10,
    elevation: 10,
  },
});
