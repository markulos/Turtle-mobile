/**
 * A DRAG IS NEVER A TAP, for every control in the app at once.
 *
 * React Native fires `onPress` whenever the finger lifts inside the control,
 * however far it travelled on the way. A parent that scrolls takes the touch
 * and cancels the press; when nothing takes it (a sideways swipe on a row, a
 * pull on a list that is too short to scroll, a drag on a header) the lift
 * reads as a tap and opens whatever was under it.
 *
 * `utils/pressBehavior` has had the answer for a while, but as props to spread,
 * and most of the app's controls never did. Every one of them (Pressable, the
 * Touchables, pressable Text, and the ones inside libraries) is run by React
 * Native's `Pressability`, so the rule is put there, once:
 *
 *   1. A finger that has travelled more than TAP_SLOP from where it landed is
 *      dragging. The press is over for the rest of that touch, even if the
 *      finger comes back, and the highlight goes out with it.
 *   2. The pressed look and the press-in tick wait PRESS_IN_DELAY_MS, unless
 *      the control names its own delay. A scroll has the touch by then; a tap
 *      shorter than that still shows and ticks, on release. `delayPressIn={0}`
 *      or `unstable_pressDelay={0}` opts out.
 *
 * A long press that has already been answered is left alone: what follows it is
 * often a drag, and it has no tap left to give.
 */
import { PRESS_IN_DELAY_MS, TAP_SLOP, movedBeyond } from './pressBehavior';
import { markGesture } from './haptics';

const pointOf = (event) => {
  const native = event?.nativeEvent;
  const touch = native?.changedTouches?.[0] ?? native?.touches?.[0] ?? native;
  return touch && Number.isFinite(touch.pageX) ? { x: touch.pageX, y: touch.pageY } : null;
};

/** Put the rule on a Pressability class. Returns whether it is on. */
export function applyTapRule(Pressability) {
  const proto = Pressability?.prototype;
  if (!proto || typeof proto._createEventHandlers !== 'function') return false;
  if (proto.__turtleTapRule) return true;

  const create = proto._createEventHandlers;
  const configure = proto.configure;

  proto.configure = function configureWithDelay(config) {
    configure.call(this, config && config.delayPressIn == null
      ? { ...config, delayPressIn: PRESS_IN_DELAY_MS }
      : config);
  };

  proto._createEventHandlers = function createWithTapRule() {
    const handlers = create.call(this);
    const { onResponderGrant, onResponderMove, onResponderRelease } = handlers;

    // Has this touch become a drag? Once it has, it stays one.
    const dragging = (event) => {
      if (this.__dragged) return true;
      if (this._touchState === 'NOT_RESPONDER') return false;
      if (this._touchState === 'RESPONDER_ACTIVE_LONG_PRESS_IN' && this._config.onLongPress) return false;
      if (!movedBeyond(this.__landed, pointOf(event), TAP_SLOP)) return false;
      this.__dragged = true;
      this._cancelLongPressDelayTimeout();
      this._receiveSignal('LEAVE_PRESS_RECT', event);
      return true;
    };

    return {
      ...handlers,
      onResponderGrant: (event) => {
        this.__landed = pointOf(event);
        this.__dragged = false;
        return onResponderGrant(event);
      },
      onResponderMove: (event) => {
        if (dragging(event)) { markGesture(); return; }
        onResponderMove(event);
      },
      onResponderRelease: (event) => {
        dragging(event);
        onResponderRelease(event);
      },
    };
  };

  proto.__turtleTapRule = true;
  return true;
}

/**
 * MUST NOT throw: it runs at module load, and an exception there is a launch
 * crash that costs the phone its updates (see installGlobalFont). A failed
 * install leaves React Native's own behaviour in place.
 */
export function installTapRule() {
  try {
    // eslint-disable-next-line global-require
    const mod = require('react-native/Libraries/Pressability/Pressability');
    return applyTapRule(mod.default ?? mod);
  } catch (e) {
    console.warn('[taps] tap rule skipped:', e && e.message);
    return false;
  }
}
