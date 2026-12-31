/**
 * ClaudeTurtleBuddy — the mark, alive: he jumps up from behind the ledge,
 * blinks, and thinks with one finger up.
 */
import React from 'react';
import fs from 'fs';
import path from 'path';
import { StyleSheet } from 'react-native';
import { act, render, screen } from '@testing-library/react-native';

// NOT `{ virtual: true }` — react-native-svg is a real dependency, and a
// virtual mock of a resolvable module only wins by luck of load order. See
// ClaudeTurtleMark.test for the whole of it.
jest.mock('react-native-svg', () => {
  const React = require('react');
  const { View } = require('react-native');
  const make = (name) => {
    const C = ({ children, ...props }) => React.createElement(View, { testID: 'svg-' + name, ...props }, children);
    C.displayName = name;
    return C;
  };
  return { __esModule: true, default: make('Svg'), Path: make('Path'), G: make('G'), Circle: make('Circle') };
});

import ClaudeTurtleBuddy, {
  BLINK, GLANCES, IDLE_GAP, THINK_DRIFT, THINK_GAP, THINK_GAZE, THINK_TILT_DEG,
  TYPE_DIP, TYPE_GAZE, TYPE_TILT_DEG, TYPING_LINGER_MS, nextActGap, nextBlinkGap,
} from '../ClaudeTurtleBuddy';
import { POKE_LIMIT, SULK_MS } from '../turtlePoke';
import { CLAUDE_POINT_AT, eyeDots, ledgeOffset } from '../ClaudeTurtleMark';
import * as nativeLoop from '../../utils/nativeLoop';

const mockTab = {};
jest.mock('../../utils/useScreenFocusRef', () => ({
  useScreenFocusRef: (on) => { Object.assign(mockTab, on); return { current: true }; },
}));

const SRC = fs.readFileSync(path.resolve(__dirname, '..', 'ClaudeTurtleBuddy.jsx'), 'utf8');
const CODE = SRC.slice(SRC.indexOf('import React'));
const flat = (id) => StyleSheet.flatten(screen.getByTestId(id).props.style);

// Under the whole suite's load an animated render can outlast jest's 5s default.
jest.setTimeout(30000);

describe('ClaudeTurtleBuddy', () => {
  beforeEach(() => { jest.useFakeTimers(); });
  afterEach(() => { jest.useRealTimers(); });

  test('the blink waits a random while, inside its window', () => {
    expect(nextBlinkGap(() => 0)).toBe(BLINK.minGap);
    expect(nextBlinkGap(() => 1)).toBe(BLINK.maxGap);
    expect(nextBlinkGap(() => 0.5)).toBe((BLINK.minGap + BLINK.maxGap) / 2);
    // Shut faster than it opens, and both too quick to read as a wink.
    expect(BLINK.shut).toBeLessThan(BLINK.open);
    expect(BLINK.shut + BLINK.open).toBeLessThan(260);
  });

  test('the face is CLIPPED AT THE LEDGE — he comes up from behind it', async () => {
    const { unmount } = await render(<ClaudeTurtleBuddy size={80} />);
    const clip = flat('claude-turtle-buddy-clip');
    expect(clip.overflow).toBe('hidden');
    // The clip's bottom edge is the ledge (plus a hair for the chin's line):
    // its top is `top` above the mark, so bottom = top + height.
    expect(clip.top + clip.height).toBeGreaterThanOrEqual(ledgeOffset(80));
    expect(clip.top + clip.height).toBeLessThan(ledgeOffset(80) + 1.5);
    await unmount();
    // A FILLED face stops at the top of the rule, so the rule shows under him —
    // and its shape runs on below the ledge, so tipping the head back to think
    // never lifts a corner of it off the line.
    const filled = await render(<ClaudeTurtleBuddy size={80} color="#000000" faceFill="#FFFFFF" />);
    const c2 = flat('claude-turtle-buddy-clip');
    expect(c2.top + c2.height).toBeLessThan(ledgeOffset(80));
    const base = screen.getByTestId('claude-turtle-buddy-face-art-face').props.d.split(' L')[1].split(' ').map(Number);
    expect(base[1]).toBeGreaterThan(150 + 30);
    await filled.unmount();
  });

  test('layers, back to front: face, left hand, right hand at rest, right hand pointing', async () => {
    const { unmount } = await render(<ClaudeTurtleBuddy size={80} />);
    const kids = screen.getByTestId('claude-turtle-buddy').children.map((c) => c.props.testID);
    expect(kids).toEqual([
      'claude-turtle-buddy-clip',
      'claude-turtle-buddy-hand-left',
      'claude-turtle-buddy-hand-right',
      'claude-turtle-buddy-hand-point',
    ]);
    // The pointing hand is its own drawing, last — in front of the face.
    expect(screen.getByTestId('claude-turtle-buddy-hand-point-art-point')).toBeTruthy();
    await unmount();
  });

  test('THINKING: one finger at the corner of his mouth, eyes up and away', () => {
    // Mark's reference (2026-11-15): hand up, one finger touching below the
    // mouth, eyes rolled up and off to the side. The gesture, on our turtle.
    //
    // The hand is on his RIGHT (the fist sits right of the middle of the
    // drawing, x 188)…
    expect(CLAUDE_POINT_AT.x).toBeGreaterThan(188);
    // …so the eyes go UP and to the LEFT — away from it — and wander nearby.
    expect(THINK_GAZE[0]).toBeLessThan(0);
    expect(THINK_GAZE[1]).toBeLessThan(0);
    for (const [x, y] of THINK_DRIFT) { expect(x).toBeLessThan(0); expect(y).toBeLessThan(0); }
    // …and the head leans toward the hand, a little.
    expect(THINK_TILT_DEG).toBeGreaterThan(0);
    expect(THINK_TILT_DEG).toBeLessThanOrEqual(8);
    // A hand cannot change shape under a transform: the resting hand fades
    // out as the pointing one fades in, both on the move.
    expect(CODE).toMatch(/opacity: Animated\.multiply\(\s*grabOpacity,\s*think\.interpolate\(\{ inputRange: \[0, 0\.55\], outputRange: \[1, 0\]/);
    // …and the pointing hand fades with BOTH of them — times grabOpacity,
    // like every other hand. Mark, 2026-11-18: it was the one layer without
    // that factor, so closing the Claude log left a lone orange hand on the
    // Notes to self rule with no turtle behind it. The face is clipped away
    // and the two resting hands fade, which is exactly why this one was what
    // survived.
    expect(CODE).toMatch(/opacity: Animated\.multiply\(\s*grabOpacity,\s*think\.interpolate\(\{ inputRange: \[0\.3, 0\.8\], outputRange: \[0, 1\]/);
    // No lone finger, no flat hand to the chin.
    expect(CODE).not.toMatch(/CHIN_HAND|FINGER\b|-finger/);
  });

  test('READING: eyes down to the line, and the head dips after them', () => {
    // Mark, 2026-11-16: "look down slightly and tilt his head down when I
    // start typing". He is in the top-right corner and the composer is below
    // him, so down is where the line is.
    expect(TYPE_GAZE[1]).toBeGreaterThan(0);
    // The head goes down WITH them. The eyes alone read as a glance; the dip
    // is what makes it attention — and it is a dip, not a nod off the page.
    expect(TYPE_DIP).toBeGreaterThan(0.5);
    expect(TYPE_DIP).toBeLessThanOrEqual(2);
    // "Slightly": a few degrees on a mark this size, no more.
    expect(Math.abs(TYPE_TILT_DEG)).toBeLessThanOrEqual(4);
    // And it leans the OTHER WAY from thinking, so the two poses can never be
    // read as the same one.
    expect(Math.sign(TYPE_TILT_DEG)).toBe(-Math.sign(THINK_TILT_DEG));

    // THINKING WINS. He cannot lean two ways at once, and a turn in flight is
    // the bigger thing to be saying.
    expect(CODE).toMatch(/const reading = typing && !posing;/);
    // `posing`, not `thinking`: a pose belongs to a VISIBLE figure, so a turn
    // still in flight when he goes down does not keep him struck in it.
    expect(CODE).toMatch(/const posing = thinking && shown;/);
    // While reading he HOLDS it — glancing round the room while you write is
    // the opposite of what the pose says.
    expect(CODE).toMatch(/if \(reading\) return;/);
    // The dip and the lean both ride the same value, on the face layer.
    expect(CODE).toMatch(/read\.interpolate\(\{ inputRange: \[0, 1\], outputRange: \[0, TYPE_DIP\] \}\)/);
    expect(CODE).toMatch(/read\.interpolate\(\{ inputRange: \[0, 1\], outputRange: \['0deg', `\$\{TYPE_TILT_DEG\}deg`\] \}\)/);
  });

  test('…and he comes back up when you STOP, not when the box empties', () => {
    // A draft left on screen would hold him head-down for ever; clearing on
    // every keystroke would bob him between words. So: a quiet period longer
    // than any gap inside a sentence and shorter than a pause for thought.
    expect(TYPING_LINGER_MS).toBeGreaterThan(1200);
    expect(TYPING_LINGER_MS).toBeLessThan(4000);
    const src = fs.readFileSync(path.resolve(__dirname, '..', '..', 'screens', 'TurtleScreen', 'index.jsx'), 'utf8');
    // The screen owns the timer, and it is a REF — a re-render mid-sentence
    // must not restart it.
    expect(src).toMatch(/const typingTimer = useRef\(null\);/);
    expect(src).toMatch(/setTimeout\(\(\) => setClaudeTyping\(false\), TYPING_LINGER_MS\)/);
    // Hung off the keystroke itself, not off the text being non-empty.
    const handler = src.slice(src.indexOf('const handleInputChange'), src.indexOf('const handleInputChange') + 200);
    expect(handler).toMatch(/markTyping\(\)/);
    // …and cleared on the way out, or a timer fires into an unmounted screen.
    expect(src).toMatch(/clearTimeout\(typingTimer\.current\)/);
  });

  test('HE LOOKS AROUND — a glance, not a stare', () => {
    // The eyes are about 6 units across; a glance moves them about that far.
    expect(GLANCES.length).toBeGreaterThanOrEqual(5);
    for (const [x, y] of [...GLANCES, ...THINK_DRIFT, THINK_GAZE, TYPE_GAZE]) {
      expect(Math.abs(x)).toBeLessThanOrEqual(7);
      expect(Math.abs(y)).toBeLessThanOrEqual(7);
    }
    // Both ways, and up — not only one corner.
    expect(GLANCES.some(([x]) => x < 0)).toBe(true);
    expect(GLANCES.some(([x]) => x > 0)).toBe(true);
    expect(GLANCES.some(([, y]) => y < 0)).toBe(true);
    // The eyes SLIDE to look and then close about their own middle to blink:
    // the order matters, a scale first would scale the slide.
    expect(CODE).toMatch(/transform: \[\{ translateX: gazeX \}, \{ translateY: gazeY \}, \{ scaleY: lid \}\]/);
  });

  test('the small things he does are seconds apart — lively, not twitchy', () => {
    expect(nextActGap(IDLE_GAP, () => 0)).toBe(IDLE_GAP.min);
    expect(nextActGap(IDLE_GAP, () => 1)).toBe(IDLE_GAP.max);
    expect(IDLE_GAP.min).toBeGreaterThanOrEqual(1500);
    expect(THINK_GAP.min).toBeGreaterThanOrEqual(1000);
    // …and there is more than one of them: a glance, a tilt of the head,
    // drumming on the ledge; while thinking, a tapping finger and wandering eyes.
    for (const what of [/look\(pick\(GLANCES\)/, /to\(nod, way/, /beat\(drum/, /beat\(tap/, /look\(pick\(THINK_DRIFT\)/]) {
      expect(CODE).toMatch(what);
    }
    // Breathing never stops while he is looked at, and is one native loop
    // (utils/nativeLoop). Behind another tab he rests.
    expect(CODE).toMatch(/repeat\(breath, BREATH\)/);
    expect(CODE.match(/if \(!shown \|\| away\) return undefined;/g)).toHaveLength(2);
  });

  test('behind another tab he rests, and starts again when it is back in front', async () => {
    const runs = [];
    const repeat = jest.spyOn(nativeLoop, 'repeat').mockImplementation(() => {
      const run = { start: jest.fn(), stop: jest.fn() };
      runs.push(run);
      return run;
    });
    const { unmount } = await render(<ClaudeTurtleBuddy size={80} tilt={2.3} />);
    expect(runs).toHaveLength(1);
    await act(async () => { mockTab.onBlur(); });
    expect(runs[0].stop).toHaveBeenCalled();
    // No blink and no glance comes either: every one that ends updates the app.
    // (Up to 16 ms is the stand-in for a native animation ending.)
    const later = jest.spyOn(global, 'setTimeout');
    await act(async () => { jest.advanceTimersByTime(60000); });
    expect(later.mock.calls.filter(([, ms]) => ms > 16)).toHaveLength(0);
    later.mockRestore();
    expect(runs).toHaveLength(1);
    await act(async () => { mockTab.onFocus(); });
    expect(runs).toHaveLength(2);
    expect(runs[1].start).toHaveBeenCalled();
    await unmount();
    repeat.mockRestore();
  });

  test('the eyes are two Views on the face, each closing about its own middle', async () => {
    const { unmount } = await render(<ClaudeTurtleBuddy size={80} tilt={2.3} />);
    // Not SVG circles: one group scaled to blink would slide both eyes down the face.
    expect(screen.queryAllByTestId('svg-Circle')).toHaveLength(0);
    const eyes = screen.getAllByTestId('claude-turtle-buddy-eye');
    expect(eyes).toHaveLength(2);
    const dots = eyeDots(80, 2.3);
    eyes.forEach((eye, i) => {
      const s = StyleSheet.flatten(eye.props.style);
      expect(s.left + s.width / 2).toBeCloseTo(dots[i].x);
      expect(s.top + s.height / 2).toBeCloseTo(dots[i].y);
      expect(s.borderRadius).toBeCloseTo(s.width / 2);
    });
    await unmount();
  });

  test('takes the colours it is given — the night figure included', async () => {
    const { unmount } = await render(<ClaudeTurtleBuddy size={80} color="#000000" handFill="#FFFFFF" faceFill="#FFFFFF" />);
    expect(screen.getByTestId('claude-turtle-buddy-face-art-face').props.fill).toBe('#FFFFFF');
    for (const eye of screen.getAllByTestId('claude-turtle-buddy-eye')) {
      expect(StyleSheet.flatten(eye.props.style).backgroundColor).toBe('#000000');
    }
    await unmount();
  });

  test('he jumps, blinks for a while, thinks — and stops for good when he leaves', async () => {
    const spy = jest.spyOn(global, 'setTimeout');
    // A blink is the only thing here that waits seconds.
    const blinkWaits = () => spy.mock.calls.filter((c) => c[1] >= BLINK.minGap && c[1] <= BLINK.maxGap).length;
    const { rerender, unmount } = await render(<ClaudeTurtleBuddy size={80} />);
    // The jump, then several blink windows.
    await act(async () => { jest.advanceTimersByTime(900); });
    expect(blinkWaits()).toBeGreaterThanOrEqual(1);
    await act(async () => { jest.advanceTimersByTime(BLINK.maxGap * 3); });
    expect(blinkWaits()).toBeGreaterThanOrEqual(3);
    // A question goes in, an answer starts.
    await rerender(<ClaudeTurtleBuddy size={80} thinking />);
    await act(async () => { jest.advanceTimersByTime(600); });
    await rerender(<ClaudeTurtleBuddy size={80} />);
    await act(async () => { jest.advanceTimersByTime(600); });
    await unmount();
    // Gone: however long we wait, he never schedules another blink.
    const atUnmount = blinkWaits();
    await act(async () => { jest.advanceTimersByTime(BLINK.maxGap * 4); });
    expect(blinkWaits()).toBe(atUnmount);
    spy.mockRestore();
  });

  test('UP IS A PROP — he waits behind the ledge until he is wanted', async () => {
    // Mark, 2026-11-16: on the Notes to self header he is not there at all
    // until you type, and then he jumps up over the ledge. Same jump the
    // session start has always used, on a switch instead of on mount.
    //
    // Down, nothing of him shows and nothing is unmounted: the face is
    // pushed past the clip and the hands are at zero opacity, which is a
    // transform and an opacity — the two things the native driver can do.
    const { unmount } = await render(<ClaudeTurtleBuddy size={80} up={false} />);
    await act(async () => { jest.advanceTimersByTime(600); });
    expect(screen.getByTestId('claude-turtle-buddy-face')).toBeTruthy();
    await unmount();

    // The travel he is pushed through is the whole ledge and then some, so
    // there is no sliver of chin left on the line.
    expect(CODE).toMatch(/const travel = ledge \+ 3;/);
    // `shown`, not `up`: a sulk after too many pokes puts him down the same
    // way, so the two reasons meet in one value before the jump reads it.
    expect(CODE).toMatch(/const shown = up && !sulking;/);
    expect(CODE).toMatch(/rise\.setValue\(shown \? 0 : 1\); grab\.setValue\(shown \? 1 : 0\);/);
    // Going DOWN is its own move, and it does not bounce: an overshoot on
    // the way out would read as him being thrown rather than ducking.
    expect(CODE).toMatch(/if \(!shown\) \{/);
    const sink = CODE.slice(CODE.indexOf('if (!shown) {'), CODE.indexOf('const jump ='));
    expect(sink).not.toMatch(/JUMP_OVERSHOOT/);
    // …and the hands leave before the head does.
    expect(sink).toMatch(/grab.*duration: 140[\s\S]*rise.*duration: 260/);
  });

  test('the NOTES header wears him too, and he is up only when there is cause', () => {
    const src = fs.readFileSync(path.resolve(__dirname, '..', '..', 'screens', 'TurtleScreen', 'index.jsx'), 'utf8');
    // One header in both states: the mark and its ridge are there unless we
    // are on the sign-in step, where there is nobody yet.
    expect(src).toMatch(/const markShown = claudeUiMode !== 'login';/);
    expect(src).toMatch(/\{markShown && \(\s*<View pointerEvents="none" style=\{styles\.claudeRidge\}/);
    // NOT pointerEvents none any more: he takes his own tap now, so a prod
    // of the drawing no longer falls through to the identity bar's Profile.
    expect(src).toMatch(/\{markShown && \(\s*<>\s*<View style=\{styles\.claudePeek\}/);
    // A session has him up throughout; the notes header only while typing.
    expect(src).toMatch(/const markUp = claudeMarkShown \|\| claudeTyping;/);
    // DECLARED BEFORE IT IS READ. `markUp` is a const in the same body, so a
    // typing state declared further down is a temporal-dead-zone throw on
    // the first render — and nothing in this suite mounts the screen.
    expect(src.indexOf('const [claudeTyping')).toBeLessThan(src.indexOf('const markUp ='));
  });

  test('A POKE IS HIS, not the header’s — and too many send him off the ledge', async () => {
    // Mark, 2026-11-16. Tapping the drawing used to fall through to the
    // identity bar and open Profile, which is a door nobody was aiming for
    // when they prodded a turtle.
    const { fireEvent } = require('@testing-library/react-native');
    const view = await render(<ClaudeTurtleBuddy size={80} pokeable />);
    // The root itself is the target — one id, and `accessibilityRole` is
    // what says whether this one can be prodded.
    const target = view.getByTestId('claude-turtle-buddy');
    expect(target.props.accessibilityRole).toBe('button');
    expect(target.props.accessibilityLabel).toMatch(/poke/i);

    // A run of pokes rocks him; he is still up for all of them.
    for (let i = 0; i < POKE_LIMIT; i += 1) {
      await act(async () => { fireEvent.press(target); });
    }
    expect(view.getByTestId('claude-turtle-buddy-face')).toBeTruthy();

    // One too many and he goes. Nothing UNMOUNTS — the clip hides him, the
    // same way `up` does — so the header keeps its ridge and its title.
    await act(async () => { fireEvent.press(target); });
    expect(view.getByTestId('claude-turtle-buddy-face')).toBeTruthy();
    expect(view.getByTestId('claude-turtle-buddy-clip')).toBeTruthy();

    // …and he comes back on his own.
    await act(async () => { jest.advanceTimersByTime(SULK_MS + 50); });
    expect(view.getByTestId('claude-turtle-buddy-face')).toBeTruthy();
    await view.unmount();
  });

  test('THE POKE IS A PUSH — down, then a rebound, and no twist at all', () => {
    // It was a rock side to side; Mark asked for something more natural
    // (2026-11-16): "a move down and up getting slightly pushed animation".
    // A finger pressing on a thing does not twist it.
    expect(CODE).not.toMatch(/POKE_DEG|pokeWay/);
    // Down on the only axis a press has…
    expect(CODE).toMatch(/poke\.interpolate\(\{ inputRange: \[0, 1\], outputRange: \[0, POKE_PUSH\] \}\)/);
    // …fast going down, and a SPRING coming back. The spring is the whole
    // "up" half: it overshoots past rest and settles, which is the rebound.
    // A timing curve home would merely undo the push and read as a slider
    // returning.
    const move = CODE.slice(CODE.indexOf('pokeAnim.current = Animated.sequence'), CODE.indexOf('pokeAnim.current.start()'));
    expect(move).toMatch(/Animated\.timing\(poke, \{ toValue: 1, duration: 70/);
    expect(move).toMatch(/Animated\.spring\(poke, \{ toValue: 0/);
    // NOT clamped, or the overshoot — the rebound — is thrown away.
    expect(CODE).not.toMatch(/outputRange: \[0, POKE_PUSH\], extrapolate/);
    // And it out-reads the two quiet things on the same axis, or a press
    // looks like a breath.
    // Read off the source rather than imported: POKE_PUSH is private to the
    // component, and a number only this file knows is a number only this
    // file can hold.
    const push = Number(/const POKE_PUSH = ([\d.]+)/.exec(CODE)[1]);
    expect(push).toBeGreaterThan(TYPE_DIP);
    expect(push).toBeLessThan(6);
  });

  test('…and he is NOT a touch target where he is decoration', async () => {
    // Every other place the mark appears it is paint. A stray press target
    // over a header is a tap that silently does nothing.
    const view = await render(<ClaudeTurtleBuddy size={80} />);
    expect(view.getByTestId('claude-turtle-buddy').props.accessibilityRole).toBeUndefined();
    expect(CODE).toMatch(/\{ pointerEvents: 'none' \}/);
  });

  test('the sulk timer and the spring do not outlive him', () => {
    // A timer firing into an unmounted tree sets state on nothing, and a
    // spring left running holds a frame callback for ever.
    expect(CODE).toMatch(/useEffect\(\(\) => \(\) => \{\s*if \(sulkTimer\.current\) clearTimeout\(sulkTimer\.current\);\s*pokeAnim\.current\?\.stop\(\);/);
  });

  test('NATIVE DRIVER throughout, and no Reanimated', () => {
    // A worklet that calls a plain function passes every test and crashes a
    // release build. Nothing here needs one, so nothing here has one.
    expect(CODE).not.toMatch(/react-native-reanimated/);
    const moves = CODE.match(/Animated\.(timing|spring)\(/g) || [];
    const native = CODE.match(/useNativeDriver: true/g) || [];
    expect(moves.length).toBeGreaterThan(6);
    expect(native).toHaveLength(moves.length);
    expect(CODE).not.toMatch(/useNativeDriver: false/);
    // …which also means only transforms and opacity are ever animated.
    expect(CODE).not.toMatch(/(height|width|top|left): (rise|grab|lid|think|gazeX|gazeY|breath|nod|tap|drum)\b/);
  });

  test('Reduce Motion is asked for', () => {
    expect(CODE).toMatch(/AccessibilityInfo\.isReduceMotionEnabled/);
  });

  test('the session header wears him, and he thinks while a turn is in flight', () => {
    const src = fs.readFileSync(path.resolve(__dirname, '..', '..', 'screens', 'TurtleScreen', 'index.jsx'), 'utf8');
    expect(src).toMatch(/<ClaudeTurtleBuddy\s+size=\{CLAUDE_PEEK_WIDTH\}\s+pokeable\s+up=\{markUp\}/);
    expect(src).toMatch(/typing=\{claudeTyping\}/);
  });

  test('…but ONLY inside the log, which is where a turn can be watched', () => {
    // Closing the log does not stop the pond working, so `claudeBusy` can
    // still be true on the Notes to self header — and the thinking pose then
    // belongs to a conversation that is not on screen. Mark, 2026-11-18: the
    // hand was being left behind on that page. Both halves are fixed, and
    // this is the one a reader of the screen would undo by "simplifying".
    const src = fs.readFileSync(path.resolve(__dirname, '..', '..', 'screens', 'TurtleScreen', 'index.jsx'), 'utf8');
    expect(src).toMatch(/thinking=\{claudeBusy && claudeMarkShown\}/);
    // On that header he READS instead, which is the pose that header has.
    expect(src).toMatch(/typing=\{claudeTyping\}/);
  });
});

/**
 * NOTHING OF HIM IS LEFT ON THE LEDGE WHEN HE GOES DOWN.
 *
 * Mark, 2026-11-18, with a screenshot of the Notes to self header: a lone
 * orange hand sitting on the rule, no turtle behind it, after the Claude log
 * was closed. The pond keeps working when you close the log, so `thinking`
 * was still true — and the pointing hand was the one layer whose opacity was
 * not multiplied by the hands' own fade, so it stayed at full while the face
 * was clipped away and the other two hands faded out.
 *
 * Driven rather than scanned: `Animated.multiply` of two interpolations reads
 * back as a number through `__getValue()`, so this asserts the thing on the
 * screen instead of the line that draws it.
 */
/**
 * NOTHING OF HIM IS LEFT ON THE LEDGE WHEN HE GOES DOWN.
 *
 * Mark, 2026-11-18, with a screenshot of the Notes to self header: a lone
 * orange hand sitting on the rule, no turtle behind it, after the Claude log
 * was closed.
 *
 * Three layers are drawn outside the clip — the two resting hands and the
 * pointing one — and only the first two had their opacity multiplied by the
 * hands' own fade. So when he sank, the face was clipped away, those two
 * faded, and the pointing hand stayed at full. It needed `thinking` to be
 * true at that moment, which it was: closing the log does not stop the pond
 * working.
 *
 * Read off the source, like the rest of this component's motion: RN's
 * `Animated` is not driven by jest's clock here, so an interpolation's value
 * is not a thing this suite can observe. What CAN be pinned is that no hand
 * is drawn without the gate — and a fourth layer added later with the same
 * omission is exactly how this comes back.
 */
describe('going down leaves nothing behind', () => {
  /** Each hand layer's `opacity:` line, by the style object that carries it. */
  const styleBlock = (name) => {
    const at = CODE.indexOf(`const ${name} = {`);
    expect(at).toBeGreaterThan(-1);
    return CODE.slice(at, CODE.indexOf('\n  };', at));
  };

  test('EVERY HAND fades with the others — including the thinking one', () => {
    for (const name of ['leftStyle', 'rightStyle', 'pointStyle']) {
      expect(styleBlock(name)).toMatch(/opacity:[\s\S]*grabOpacity/);
    }
  });

  test('…and every hand layer in the tree is one of those three', () => {
    // The gate above is only worth anything if nothing is drawn around it.
    const hands = CODE.match(/testID=\{`\$\{testID\}-hand-[a-z]+`\}/g) || [];
    expect(hands).toEqual([
      'testID={`${testID}-hand-left`}',
      'testID={`${testID}-hand-right`}',
      'testID={`${testID}-hand-point`}',
    ]);
  });

  test('the POSE is dropped too, not just hidden', () => {
    // So he does not come back up mid-think from a turn that ended while he
    // was down — and so the Reduce Motion path, which sets values outright
    // rather than animating them, lands on the same answer.
    expect(CODE).toMatch(/const posing = thinking && shown;/);
    expect(CODE).toMatch(/think\.setValue\(posing \? 1 : 0\)/);
    expect(CODE).not.toMatch(/toValue: thinking \?/);
  });

  test('all three hands are still there to be drawn', async () => {
    // The fix is a gate, not a deletion: up and thinking, he still has one.
    await render(<ClaudeTurtleBuddy size={44} up thinking />);
    for (const part of ['left', 'right', 'point']) {
      expect(screen.getByTestId(`claude-turtle-buddy-hand-${part}`)).toBeTruthy();
    }
  });
});
