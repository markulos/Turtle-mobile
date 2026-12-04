/**
 * MusicBallContext — where the music ball lives, so it can live everywhere.
 *
 * Mark, 2026-11-27: "make the morphed music ball appear globally across the
 * app no matter the navbar tab".
 *
 * ── WHY THE BALL CANNOT STAY IN THE VAULT ────────────────────────────────
 *
 * It was rendered inside NowPlayingCard, which is mounted inside MusicVault,
 * which is a page of the Media tab. So it existed only while you were
 * looking at the music library — switch tabs and the thing whose whole job
 * is to say "the music is still there" went away with the screen.
 *
 * Worse, nothing inside a screen can paint over the tab bar: the dock is a
 * sibling of the screen in the navigator and is drawn after everything a
 * screen draws. That is why the ball could only ever idle ABOVE the navbar
 * and never on it. Mounted at the app root, after the NavigationContainer,
 * it finally can.
 *
 * ── WHAT IS SHARED, AND WHAT IS NOT ──────────────────────────────────────
 *
 * Only the handful of things the two halves genuinely have to agree about:
 *
 *   · `balled` — is the player a ball right now. The card writes it when its
 *     own sheet settles; the ball writes it back to false when tapped.
 *   · `morph`  — a SHARED VALUE, 0 → 1, that the card drives from its drag
 *     so the ball can be the shape the bar is turning into. A shared value
 *     and not state, because this moves with a finger and state would put a
 *     React render between every frame of it.
 *   · `barRect` — where the bar IS, for the ball to morph out of. Null when
 *     the card is not mounted, which is most of the app — and then the ball
 *     simply appears rather than morphing, because there is nothing on
 *     screen for it to have come from.
 *
 * Everything else the ball needs (what is playing, whether it is playing,
 * how far through) it reads from MusicPlayerContext, which has been app-wide
 * all along.
 */
import React, {
  createContext, useCallback, useContext, useMemo, useRef, useState,
} from 'react';
import { useSharedValue } from 'react-native-reanimated';

const MusicBallContext = createContext(null);
/** Stable setters only — see `useMusicBallActions`. */
const MusicBallActions = createContext(null);

export function MusicBallProvider({ children }) {
  const [balled, setBalled] = useState(false);
  /**
   * ── MOUNTED FOR THE MORPH, NOT AFTER IT ────────────────────────────────
   *
   * Mark, 2026-11-27: "can you let on pull down a morph to the bubble form
   * vs fade to bubble form".
   *
   * He was right, and it was a regression from hoisting the ball out of
   * the card. `balled` only turns true once the card has SETTLED at the
   * bubble stop — so the root-level ball mounted after the gesture was
   * over, and all you saw was the card fading and then a ball arriving.
   * The morph machinery was intact and nothing was mounted to run it.
   *
   * This is the card saying "I am on my way", from the first point of the
   * pull. The ball mounts on it, starts life as the bar's own rectangle,
   * and `morph` carries it the rest of the way.
   */
  const [morphing, setMorphing] = useState(false);
  /**
   * The bar's rectangle, as a REF with a version counter rather than as the
   * state itself.
   *
   * The card measures this from the window and its own footer, and it would
   * otherwise publish a new object identity on every one of its renders —
   * and it re-renders twice a second for the progress bar. That would be two
   * re-renders a second of the app's root. The counter only moves when the
   * numbers actually do.
   */
  const rectRef = useRef(null);
  const [rectVersion, setRectVersion] = useState(0);
  const publishBarRect = useCallback((rect) => {
    const prev = rectRef.current;
    const same = prev && rect
      && prev.x === rect.x && prev.y === rect.y
      && prev.width === rect.width && prev.height === rect.height
      && prev.radius === rect.radius;
    if (same) return;
    if (!prev && !rect) return;
    rectRef.current = rect;
    setRectVersion((v) => v + 1);
  }, []);

  // 0 is "a bar", 1 is "a ball". Owned here so the card can drive it and the
  // ball can read it without either knowing about the other.
  const morph = useSharedValue(0);

  /**
   * ── THE FURNITURE THE BALL BOUNCES OFF ─────────────────────────────────
   *
   * Mark, 2026-11-27: "make the music ball also collide with any
   * orchestrator message box".
   *
   * The navbar the ball can work out for itself — it is the same on every
   * tab and `boundsFor` derives it from the dock's own constants. Anything
   * else has to say where it is, because only the screen drawing it knows:
   * a REGISTRY, keyed by name, so a screen registers on mount and clears on
   * unmount and the ball never has to know which screens exist.
   *
   * Same ref-plus-version shape as the bar's rect, and for the same reason:
   * the composer re-renders on every keystroke, and publishing a fresh
   * object each time would re-render the app's root with it.
   */
  const solidsRef = useRef({});
  const [solidsVersion, setSolidsVersion] = useState(0);
  const publishSolid = useCallback((key, rect) => {
    const prev = solidsRef.current[key] || null;
    const same = prev && rect
      && prev.left === rect.left && prev.top === rect.top
      && prev.right === rect.right && prev.bottom === rect.bottom;
    if (same) return;
    if (!prev && !rect) return;
    if (rect) solidsRef.current = { ...solidsRef.current, [key]: rect };
    else {
      const next = { ...solidsRef.current };
      delete next[key];
      solidsRef.current = next;
    }
    setSolidsVersion((v) => v + 1);
  }, []);

  /**
   * ── WHAT THE VAULT KNOWS AND THE PLAYER DOES NOT ───────────────────────
   *
   * Mark, 2026-11-27: "go with Option B for now" — the now-playing PANEL
   * lives at the app's root like the ball, and the Media tab enriches it
   * while it is on screen.
   *
   * MusicPlayerContext has what is playing and how to drive it. It does
   * not have which row of YOUR FILTERED LIST that is, so it cannot say
   * whether there is a previous track; it does not resolve artwork URLs
   * against the media base; and it has never heard of a transcript. Those
   * four things are the vault's, and this is where it leaves them.
   *
   * SCALARS ONLY, and that is the design. A new object identity here
   * re-renders every consumer of this context — including TurtleScreen,
   * which registers the composer's hitbox — and the vault re-renders on
   * every scroll frame and every keystroke in its search field. So the
   * publish compares field by field and says nothing when nothing moved.
   * The one callback the vault owns goes through a ref instead (below),
   * which is why there is not a function in this object.
   */
  const nowRef = useRef(null);
  const [nowVersion, setNowVersion] = useState(0);
  const publishNowPlaying = useCallback((next) => {
    const prev = nowRef.current;
    const same = prev === next || (prev && next
      && prev.title === next.title
      && prev.subtitle === next.subtitle
      && prev.artworkUri === next.artworkUri
      && prev.artworkBlurhash === next.artworkBlurhash
      && prev.canPrev === next.canPrev
      && prev.canNext === next.canNext
      && prev.toggleLabel === next.toggleLabel
      && prev.caption === next.caption
      && prev.bpm === next.bpm
      && prev.tint === next.tint);
    if (same) return;
    nowRef.current = next;
    setNowVersion((v) => v + 1);
  }, []);

  /**
   * …and the one handler, through a ref.
   *
   * `onPressCaption` is the vault's, and its identity changes with the
   * vault's renders. Passing it in the object above would defeat the
   * comparison the object exists for. The vault keeps this slot current
   * and the panel calls through a stable function, so nothing re-renders
   * and nothing goes stale.
   */
  const captionRef = useRef(null);
  const setCaptionHandler = useCallback((fn) => { captionRef.current = fn || null; }, []);
  const pressCaption = useCallback(() => { captionRef.current?.(); }, []);

  /**
   * …and the second one: the ⋯ on the expanded player.
   *
   * Mark, 2026-12-04: "for music in mobile in full screen have a three dot
   * button for options for the active track and let the options be overlayed
   * over the fullscreen music widget".
   *
   * Same ref trick, same reason, and one more besides: whether there are any
   * options AT ALL is a fact about the vault, not about the player. The vault
   * registers this while it is mounted and knows the track; everywhere else
   * the slot is empty, `hasOptions` is false, and the card simply does not
   * draw the key rather than drawing one that does nothing.
   *
   * `hasOptions` is state and not another ref because the CARD has to
   * re-render when it changes — it is the difference between a key and no
   * key. It moves twice in a session (the vault mounting and unmounting),
   * which is not a frequency worth another mechanism.
   */
  const optionsRef = useRef(null);
  const [hasOptions, setHasOptions] = useState(false);
  const setOptionsHandler = useCallback((fn) => {
    optionsRef.current = fn || null;
    setHasOptions(!!fn);
  }, []);
  const openOptions = useCallback(() => { optionsRef.current?.(); }, []);

  /**
   * The one thing that flows back the other way: whether the panel is
   * open. The vault mirrors it for its host. Low-frequency — twice per
   * gesture — so plain state is right.
   */
  const [expanded, setExpanded] = useState(false);

  /**
   * Where the ball should land next time it is sent home.
   *
   * Set by the bar when a navbar press is what balled it, so the ball
   * appears under the finger that did it rather than in the corner.
   * Plain state and not a shared value: it changes once per ball, and
   * the home it feeds is a useMemo on the JS side.
   */
  const [landX, setLandX] = useState(undefined);

  /**
   * ── SINKING, AS OPPOSED TO MORPHING ─────────────────────────────────
   *
   * Mark, 2026-11-28: on a tab switch the bar should "just disappear and
   * the bubble that was hidden would just appear… so that it is fast and
   * it doesn’t have to be reliant on any dependencies in the back until
   * it routes properly."
   *
   * He is right about the cost. A morph is worth paying for when it is
   * the thing you are looking at — pulling the bar down, you are watching
   * the shape change. On a tab switch you are watching the PAGE, and the
   * spring is competing with the navigator’s own transition for the same
   * frames. Two animations, one of which nobody asked to see.
   *
   * A counter rather than a boolean: two tab presses in a row are two
   * sinks, and a flag that is already true says nothing the second time.
   * The card reads the number, not the edge.
   */
  const [sunk, setSunk] = useState(0);

  /**
   * ── WRITERS GET THEIR OWN HANDLE ──────────────────────────────────────
   *
   * The value below changes identity whenever a rect, a solid or the now
   * playing line moves — several times a second while the composer is
   * being typed into. Anything that reads the context re-renders with it.
   *
   * The DOCK only ever writes: a tab press sends the player home. It has
   * no business re-rendering because a rectangle moved, and the dock is
   * the one component in the app where a dropped frame is felt directly
   * — the chip tracks the thumb 1:1.
   *
   * These are `useState` setters, so they are stable for the life of the
   * provider and this memo can hold forever.
   */
  /**
   * Send the player home with no transition, landing at `x`.
   *
   * One call so a caller cannot do half of it — the landing spot has to
   * be set BEFORE the ball appears or it shows up in the old place for a
   * frame and slides, which is the exact jump this exists to avoid.
   */
  /**
   * ── THE PIXELS DO NOT WAIT FOR REACT ──────────────────────────────
   *
   * Mark, 2026-11-28: "on tab change the morph back to bubble/ball has
   * to be faster almost instant."
   *
   * Sinking through state meant: dock press → provider render → card
   * render → effect → assign the sheet. Four steps, all on the JS
   * thread, at the exact moment the navigator is spending that thread
   * turning the page. The work was already instant; the QUEUE was not.
   *
   * A shared value crosses to the UI thread without a render. The card
   * watches this number and drops to the ball the moment it changes;
   * the React bookkeeping below still happens, just not in front.
   */
  const sinkTick = useSharedValue(0);

  const sink = useCallback((atX) => {
    // FIRST, and off the JS thread: this is the half you can see.
    sinkTick.value += 1;
    if (Number.isFinite(atX)) setLandX(atX);
    setSunk((n) => n + 1);
    setBalled(true);
  }, [sinkTick]);

  const actions = useMemo(
    () => ({ setBalled, setLandX, setExpanded, sink }),
    [sink],
  );

  const value = useMemo(() => ({
    balled,
    setBalled,
    morphing,
    setMorphing,
    nowPlaying: nowRef.current,
    publishNowPlaying,
    setCaptionHandler,
    pressCaption,
    setOptionsHandler,
    openOptions,
    hasOptions,
    expanded,
    setExpanded,
    morph,
    publishBarRect,
    landX,
    setLandX,
    sunk,
    sink,
    sinkTick,
    publishSolid,
    // Read through the refs so the identity below only changes when the
    // numbers do; the version counters are what make that a dependency.
    barRect: rectRef.current,
    solids: Object.values(solidsRef.current),
  }), [
    balled, morphing, morph, publishBarRect, publishSolid, rectVersion, solidsVersion,
    landX, sunk, sink,
    publishNowPlaying, setCaptionHandler, pressCaption, expanded, nowVersion,
    setOptionsHandler, openOptions, hasOptions,
  ]);

  return (
    <MusicBallContext.Provider value={value}>
      <MusicBallActions.Provider value={actions}>{children}</MusicBallActions.Provider>
    </MusicBallContext.Provider>
  );
}

/**
 * Null outside the provider rather than throwing.
 *
 * NowPlayingCard is rendered in tests that mount it on its own, and a card
 * that cannot be tested without the whole app around it is a card nobody
 * will test. Every caller treats "no provider" as "no global ball".
 */
/**
 * The write-only half. See the `actions` memo for why it is separate.
 *
 * Null outside the provider, like its sibling — the dock renders inside
 * the Settings previews with no pond around it.
 */
export function useMusicBallActions() {
  return useContext(MusicBallActions);
}
export function useMusicBall() {
  return useContext(MusicBallContext);
}

export default MusicBallContext;
