import React from 'react';
import { Animated, ScrollView, Text } from 'react-native';
import { render } from '@testing-library/react-native';

import { CHAT_REST, chatChromeNode, chromeOffsetNode, pagedChromeNode } from '../scrollChrome';
import { createFrontHeader } from '../frontHeader';
import { bothRefs, linkScroller, useSlidingHeader } from '../slidingHeader';
import { ChromeRoomContext } from '../focusChromeShare';
import { SCREEN_HEADER_H } from '../headerType';

jest.mock('react-native-safe-area-context', () => ({
  SafeAreaInsetsContext: require('react').createContext(null),
  useSafeAreaInsets: () => ({ top: 91, bottom: 34, left: 0, right: 0 }),
}));

const T = 100;

describe('one header over several pages', () => {
  const rig = () => {
    const a = new Animated.Value(0);
    const c = new Animated.Value(0);
    const x = new Animated.Value(0);
    const node = pagedChromeNode([chromeOffsetNode(a, T), null, chromeOffsetNode(c, T)], x, 400);
    return { a, c, x, read: () => node.__getValue() };
  };

  test('goes up with the page in front', () => {
    const r = rig();
    r.a.setValue(40);
    expect(r.read()).toBeCloseTo(40);
  });

  test('comes back in full as a page it never leaves arrives', () => {
    const r = rig();
    r.a.setValue(500);
    expect(r.read()).toBeCloseTo(T);
    r.x.setValue(200);
    expect(r.read()).toBeCloseTo(T / 2);
    r.x.setValue(400);
    expect(r.read()).toBe(0);
  });

  test('a page behind has no say', () => {
    const r = rig();
    r.c.setValue(500);
    expect(r.read()).toBe(0);
    r.x.setValue(800);
    expect(r.read()).toBeCloseTo(T);
  });
});

describe('the header over a conversation', () => {
  const VIEW = 700;
  const rig = (content = 5000) => {
    const y = new Animated.Value(0);
    const c = new Animated.Value(0);
    const v = new Animated.Value(0);
    const node = chatChromeNode({ y, content: c, view: v }, T);
    const at = (offset, height = content) => {
      // One native event sets all three before anything is worked out.
      c.setValue(height); v.setValue(VIEW); y.setValue(offset);
      return node.__getValue();
    };
    return { at, end: content - VIEW };
  };

  test('is there at the newest message', () => {
    const r = rig();
    expect(r.at(r.end)).toBe(0);
  });

  test('stays while older messages come down, and goes up with them on the way back', () => {
    const r = rig();
    r.at(r.end);
    expect(r.at(r.end - 1000)).toBe(0);
    expect(r.at(r.end - 960)).toBeCloseTo(40);
    expect(r.at(r.end - 800)).toBeCloseTo(T);
    expect(r.at(r.end - 830)).toBeCloseTo(T - 30);
  });

  test('is back before the newest message is, and stays', () => {
    const r = rig();
    r.at(r.end);
    r.at(r.end - 1000);
    r.at(r.end - 600);
    expect(r.at(r.end - CHAT_REST - 60)).toBeCloseTo(60);
    expect(r.at(r.end - CHAT_REST)).toBe(0);
    expect(r.at(r.end)).toBe(0);
    expect(r.at(r.end + 40)).toBe(0);
  });

  test('a message sent does not make it dip', () => {
    const r = rig();
    r.at(r.end);
    // The page is 220 longer, and the list glides to its new end.
    for (let left = 220; left >= 0; left -= 20) {
      expect(r.at(r.end + 220 - left, 5220)).toBe(0);
    }
  });

  test('older messages landing above do not move it', () => {
    const r = rig();
    r.at(r.end);
    r.at(r.end - 1000);
    expect(r.at(r.end - 970)).toBeCloseTo(30);
    // 3000 points of history added above: the list says a new offset and a new height.
    expect(r.at(r.end - 970 + 3000, 8000)).toBeCloseTo(30);
  });
});

describe('which header is in front', () => {
  test('a tab, then the next one, whichever order they say it in', () => {
    const f = createFrontHeader();
    const leave = f.enter({}, 'notes');
    const leaveB = f.enter({}, 'planner');
    leave();
    expect(f.current.get()).toBe('planner');
    leaveB();
    expect(f.current.get()).toBe(null);
  });

  test('a page over a tab counts only while that tab is in front', () => {
    const f = createFrontHeader();
    const library = {};
    let leave = f.enter(library, 'library');
    const close = f.cover(null);
    expect(f.current.get()).toBe(null);
    leave();
    const leaveNotes = f.enter({}, 'notes');
    expect(f.current.get()).toBe('notes');
    leaveNotes();
    leave = f.enter(library, 'library');
    expect(f.current.get()).toBe(null);
    close();
    expect(f.current.get()).toBe('library');
    leave();
  });

  test('a header made again keeps what lies over it', () => {
    const f = createFrontHeader();
    const who = {};
    const leave = f.enter(who, 'short');
    f.cover(null);
    leave();
    f.enter(who, 'tall');
    expect(f.current.get()).toBe(null);
  });
});

describe('what a page gets', () => {
  const Probe = ({ out, options }) => { out.slide = useSlidingHeader(options); return <Text>x</Text>; };

  test('the list starts under the header and the clock keeps its strip', async () => {
    const out = {};
    await render(<Probe out={out} />);
    expect(out.slide.height).toBe(91 + SCREEN_HEADER_H);
    expect(out.slide.hood).toBe(91);
    expect(out.slide.travel).toBe(SCREEN_HEADER_H);
  });

  test('a music bar at the top goes up with it', async () => {
    const out = {};
    await render(
      <ChromeRoomContext.Provider value={{ rise: 44, below: 0 }}><Probe out={out} /></ChromeRoomContext.Provider>,
    );
    expect(out.slide.hood).toBe(47);
    expect(out.slide.travel).toBe(SCREEN_HEADER_H + 44);
  });

  test('a page that begins further down is measured from there', async () => {
    const out = {};
    const home = { 0: new Animated.Value(3000) };
    await render(<Probe out={out} options={{ home }} />);
    out.slide.values[0].setValue(2900);
    expect(out.slide.hidden.__getValue()).toBe(0);
    out.slide.values[0].setValue(3030);
    expect(out.slide.hidden.__getValue()).toBeCloseTo(30);
  });

  test('a list that goes away puts the header back', async () => {
    const y = new Animated.Value(0);
    const own = { current: null };
    const ref = bothRefs(linkScroller({ y }), own);
    const view = await render(<ScrollView ref={ref} />);
    expect(own.current).toBeTruthy();
    y.setValue(300);
    await view.unmount();
    await Promise.resolve();
    expect(y.__getValue()).toBe(0);
  });

  test('the same list handing its ref over again leaves the header where it is', async () => {
    const y = new Animated.Value(0);
    const link = linkScroller({ y });
    const list = { getScrollableNode: () => 7 };
    link(list);
    y.setValue(300);
    link(null);
    link(list);
    await Promise.resolve();
    expect(y.__getValue()).toBe(300);
    link(null);
    link({ getScrollableNode: () => 8 });
    expect(y.__getValue()).toBe(0);
  });
});
