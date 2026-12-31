/**
 * A drag is never a tap. Run against React Native's own Pressability, the class
 * behind every Pressable, Touchable and pressable Text, so an upgrade that
 * renames what the rule leans on fails here and not on somebody's phone.
 */
import fs from 'fs';
import path from 'path';
import Pressability from 'react-native/Libraries/Pressability/Pressability';
import { applyTapRule, installTapRule } from '../tapRule';
import { PRESS_IN_DELAY_MS, TAP_SLOP } from '../pressBehavior';

const at = (x, y) => ({
  persist() {},
  currentTarget: { measure: (cb) => cb(0, 0, 390, 86, 0, 300) },
  nativeEvent: { pageX: x, pageY: y, changedTouches: [{ pageX: x, pageY: y }], touches: [{ pageX: x, pageY: y }] },
});

const control = (config = {}) => {
  const calls = { press: 0, long: 0, in: 0, out: 0 };
  const p = new Pressability({
    onPress: () => { calls.press += 1; },
    onPressIn: () => { calls.in += 1; },
    onPressOut: () => { calls.out += 1; },
    ...config,
  });
  return { calls, p, on: p.getEventHandlers() };
};

beforeAll(() => { expect(installTapRule()).toBe(true); });
beforeEach(() => jest.useFakeTimers());
afterEach(() => { jest.runOnlyPendingTimers(); jest.useRealTimers(); });

test('a finger that lands and lifts is a tap, wobble included', () => {
  const { calls, on } = control();
  on.onResponderGrant(at(100, 340));
  on.onResponderMove(at(104, 345));
  on.onResponderRelease(at(104, 345));
  expect(calls.press).toBe(1);
  expect(calls.in).toBe(1);
});

test.each([['sideways', 140, 340], ['down', 100, 360]])('a drag %s inside the control is not', (_n, x, y) => {
  const { calls, on } = control();
  on.onResponderGrant(at(100, 340));
  on.onResponderMove(at(x, y));
  on.onResponderRelease(at(x, y));
  expect(calls.press).toBe(0);
});

test('coming back to where it started does not make it a tap again', () => {
  const { calls, on } = control();
  on.onResponderGrant(at(100, 340));
  on.onResponderMove(at(160, 340));
  on.onResponderMove(at(100, 340));
  on.onResponderRelease(at(100, 340));
  expect(calls.press).toBe(0);
});

test('a flick with no move reported is judged by where it lifted', () => {
  const { calls, on } = control();
  on.onResponderGrant(at(100, 340));
  on.onResponderRelease(at(100 + TAP_SLOP + 2, 340));
  expect(calls.press).toBe(0);
});

test('the next touch starts clean', () => {
  const { calls, on } = control();
  on.onResponderGrant(at(100, 340));
  on.onResponderMove(at(160, 340));
  on.onResponderRelease(at(160, 340));
  on.onResponderGrant(at(100, 340));
  on.onResponderRelease(at(100, 340));
  expect(calls.press).toBe(1);
});

test('nothing lights or ticks when a scroll takes the touch', () => {
  const { calls, on } = control();
  on.onResponderGrant(at(100, 340));
  jest.advanceTimersByTime(PRESS_IN_DELAY_MS - 10);
  on.onResponderTerminate(at(100, 352));
  jest.advanceTimersByTime(1000);
  expect(calls).toEqual({ press: 0, long: 0, in: 0, out: 0 });
});

test('a drag puts the highlight out at once', () => {
  const { calls, on } = control({ delayPressIn: 0 });
  on.onResponderGrant(at(100, 340));
  expect(calls.in).toBe(1);
  jest.advanceTimersByTime(300);
  on.onResponderMove(at(130, 340));
  jest.advanceTimersByTime(300);
  expect(calls.out).toBe(1);
});

test('holding still is a long press; dragging first is not; dragging after keeps it', () => {
  let long = 0;
  const { calls, on } = control({ onLongPress: () => { long += 1; } });
  on.onResponderGrant(at(100, 340));
  on.onResponderMove(at(130, 340));
  jest.advanceTimersByTime(900);
  on.onResponderRelease(at(130, 340));
  expect(long).toBe(0);

  on.onResponderGrant(at(100, 340));
  jest.advanceTimersByTime(900);
  on.onResponderMove(at(160, 340));
  on.onResponderRelease(at(160, 340));
  expect(long).toBe(1);
  expect(calls.press).toBe(0);
});

test('installing twice, or on something unknown, is safe', () => {
  const before = Pressability.prototype._createEventHandlers;
  expect(applyTapRule(Pressability)).toBe(true);
  expect(Pressability.prototype._createEventHandlers).toBe(before);
  expect(applyTapRule(undefined)).toBe(false);
  expect(applyTapRule(class {})).toBe(false);
});

// Taps made with the gesture library do not go through Pressability.
test('every Gesture.Tap in the app says how far it may travel', () => {
  const root = path.join(__dirname, '..', '..');
  const missing = [];
  const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).forEach((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) { if (!/^(__tests__|node_modules|\.)/.test(entry.name)) walk(full); return; }
    if (!/\.jsx?$/.test(entry.name)) return;
    const code = fs.readFileSync(full, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    code.split(/Gesture\.Tap\(\)/).slice(1).forEach((rest) => {
      if (!rest.split(/\.on(?:End|Start|Begin)\(/)[0].includes('.maxDistance(')) missing.push(path.relative(root, full));
    });
  });
  ['screens', 'components', 'utils'].forEach((d) => walk(path.join(root, d)));
  expect(missing).toEqual([]);
});
