/**
 * THE LOCK SCREEN COUNTDOWN, AND WHY IT IS SOMETIMES NOT THERE.
 *
 * Mark, 2026-11-20: "during a focus session or break have the countdown show
 * on the lockscreen widget in realtime."
 *
 * It is built: the native view draws `Text(timerInterval:)`, which iOS ticks
 * by itself with no app running and no per-second push. What was missing is
 * the one case where it silently does not appear — Live Activities switched
 * off for the app, which `startActivity` throws about and this module used
 * to answer into a bare `catch {}`.
 *
 * These pin the REPORTING, because that is the part a phone cannot tell you
 * about and jest can: the activity itself is native and unexercisable here.
 */
// NOT a react-native mock. Replacing the whole module with a stub Platform
// passes in isolation and fails in the full run — jest-expo's setup files
// import react-native internals, and a bare `{ Platform }` leaves them with
// nothing, so `require('expo-live-activity')` never happens and every
// assertion here looks at a mock that was never called. jest-expo already
// runs as ios (probed, not assumed), which is the platform this module
// gates on.

// `mock`-prefixed on purpose: babel-plugin-jest-hoist only lets a
// jest.mock() factory close over outer variables whose names start with
// it — the same convention the ServerContext mocks in this repo use.
const mockStartActivity = jest.fn();
const mockUpdateActivity = jest.fn();
const mockStopActivity = jest.fn();
jest.mock('expo-live-activity', () => ({
  startActivity: (...a) => mockStartActivity(...a),
  updateActivity: (...a) => mockUpdateActivity(...a),
  stopActivity: (...a) => mockStopActivity(...a),
  addActivityUpdatesListener: () => ({ remove: jest.fn() }),
}));

const load = () => {
  let mod;
  jest.isolateModules(() => { mod = require('../liveActivity'); });
  return mod;
};

beforeEach(() => {
  jest.clearAllMocks();
  mockStartActivity.mockReset();
  mockUpdateActivity.mockReset();
  mockStopActivity.mockReset();
});

describe('a running block asks for a Lock Screen card', () => {
  it('starts one with the END DATE, which is what makes it tick by itself', () => {
    mockStartActivity.mockReturnValue('act-1');
    const la = load();
    la.showRunning('focus', 1_700_000_000_000);

    const [state] = mockStartActivity.mock.calls[0];
    // A DATE, not a duration and not a formatted string: iOS renders the
    // countdown from it natively, so the card stays correct while the app is
    // backgrounded or killed. A per-second update would be the wrong shape
    // AND would not survive the app being closed.
    expect(state.progressBar).toEqual({ date: 1_700_000_000_000 });
    expect(state.title).toBe('Focus');
    expect(la.getStatus()).toBe(la.LA_RUNNING);
  });

  it('calls a break a break', () => {
    mockStartActivity.mockReturnValue('act-1');
    const la = load();
    la.showRunning('break', 123);
    expect(mockStartActivity.mock.calls[0][0].title).toBe('Break');
  });

  it('retargets the SAME card rather than stacking a second one', () => {
    mockStartActivity.mockReturnValue('act-1');
    const la = load();
    la.showRunning('focus', 1);
    la.showRunning('focus', 2);
    expect(mockStartActivity).toHaveBeenCalledTimes(1);
    expect(mockUpdateActivity).toHaveBeenCalledWith('act-1', expect.objectContaining({
      progressBar: { date: 2 },
    }));
  });
});

describe('when iOS refuses, it says so instead of swallowing it', () => {
  const refuse = () => {
    mockStartActivity.mockImplementation(() => {
      throw new Error('Live Activities are currently disabled - enable them in Settings');
    });
  };

  it('reports BLOCKED, which is the one failure somebody can act on', () => {
    refuse();
    const la = load();
    la.showRunning('focus', 1);
    expect(la.getStatus()).toBe(la.LA_BLOCKED);
    // The library's own message names both switches; keeping it is the
    // difference between "broken" and "turn it on here".
    expect(la.getReason()).toMatch(/disabled/i);
  });

  it('the block never takes the in-app timer down with it', () => {
    refuse();
    const la = load();
    expect(() => la.showRunning('focus', 1)).not.toThrow();
  });

  it('a BLOCKED verdict survives clearing — the switch is still off', () => {
    refuse();
    const la = load();
    la.showRunning('focus', 1);
    la.clear();
    expect(la.getStatus()).toBe(la.LA_BLOCKED);
  });

  it('wakes its watchers, so a screen can show the repair line', () => {
    refuse();
    const la = load();
    const seen = jest.fn();
    const off = la.subscribe(seen);
    la.showRunning('focus', 1);
    expect(seen).toHaveBeenCalled();
    off();
  });

  it('an ordinary native failure is NOT reported as a setting', () => {
    mockStartActivity.mockImplementation(() => { throw new Error('something else broke'); });
    const la = load();
    la.showRunning('focus', 1);
    // Telling somebody to change a setting that is already right is worse
    // than saying nothing.
    expect(la.getStatus()).not.toBe(la.LA_BLOCKED);
  });
});

describe('the card names its own colours', () => {
  // 2026-11-21: the card on Mark's Lock Screen was a BLANK WHITE RECTANGLE.
  // Every colour was unset, and unset is not neutral — the background falls
  // back to the system material (near-white over a bright wallpaper) and the
  // text to `.primary`, which a Lock Screen Live Activity resolves to WHITE.
  // White on near-white is a card that renders perfectly and cannot be read,
  // which in a photo is indistinguishable from one that never rendered.
  const { contrastRatio } = require('../../utils/accentColor');

  const configOf = (fn) => {
    mockStartActivity.mockReturnValue('act-1');
    const la = load();
    fn(la);
    return mockStartActivity.mock.calls[0][1];
  };

  it('ships a background and an ink, never the system default', () => {
    const config = configOf((la) => la.showRunning('focus', 1));
    expect(config.backgroundColor).toMatch(/^#[0-9a-f]{6}$/i);
    expect(config.titleColor).toMatch(/^#[0-9a-f]{6}$/i);
    expect(config.subtitleColor).toMatch(/^#[0-9a-f]{6}$/i);
  });

  it('the text is READABLE on that background — the actual bug', () => {
    const config = configOf((la) => la.showRunning('focus', 1));
    // WCAG AA for body text. The title is the countdown, read at arm's length
    // from a Lock Screen, so it gets the whole way to AAA on its own.
    expect(contrastRatio(config.titleColor, config.backgroundColor)).toBeGreaterThanOrEqual(7);
    expect(contrastRatio(config.subtitleColor, config.backgroundColor)).toBeGreaterThanOrEqual(4.5);
  });

  it('the DONE card is coloured too — it is the one that sits there for hours', () => {
    const config = configOf((la) => la.showCompleted('focus'));
    expect(contrastRatio(config.titleColor, config.backgroundColor)).toBeGreaterThanOrEqual(7);
  });

  it('takes the account accent for the bar', () => {
    const config = configOf((la) => la.showRunning('focus', 1, '#F97316'));
    expect(config.progressViewTint).toBe('#F97316');
  });

  it('refuses an accent it cannot parse rather than passing it on', () => {
    // The library's Color(hex:) answers WHITE for anything it cannot read —
    // the one colour this whole change exists to keep off the card.
    for (const bad of ['rgba(255,0,0,0.5)', 'tomato', '', null, undefined, '#12345']) {
      const config = configOf((la) => la.showRunning('focus', 1, bad));
      expect(config.progressViewTint).toBeUndefined();
      jest.clearAllMocks();
    }
  });

  it('a card already on the Lock Screen keeps the colours it was born with', () => {
    // updateActivity carries the ContentState and nothing else, so changing
    // the accent mid-block cannot repaint the card. A new block can.
    mockStartActivity.mockReturnValue('act-1');
    const la = load();
    la.showRunning('focus', 1, '#F97316');
    la.showRunning('focus', 2, '#3B82F6');
    expect(mockUpdateActivity.mock.calls[0]).toHaveLength(2);
    expect(mockStartActivity).toHaveBeenCalledTimes(1);
  });
});
