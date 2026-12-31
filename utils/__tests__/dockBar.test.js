/**
 * The bar over the dock gets small going into a page and comes out going back.
 * What it must not take for a person scrolling is most of this file.
 */
import { andBarScroll, barTucked, createBarScroll, SHOW_AFTER, TUCK_AFTER } from '../dockBar';
import { createLiveValue } from '../liveValue';

const VIEW = 800;
let tucked;
let scroll;
const at = (y, content = 5000) => scroll({
  nativeEvent: { contentOffset: { y }, contentSize: { height: content }, layoutMeasurement: { height: VIEW } },
});
/** A finger's worth of frames from here to there. */
const drag = (from, to, content) => {
  const step = to > from ? 6 : -6;
  for (let y = from; step > 0 ? y <= to : y >= to; y += step) at(y, content);
};

beforeEach(() => { tucked = createLiveValue(false); scroll = createBarScroll(tucked); at(0); });

test('into the page it gets small, back it comes out', () => {
  drag(0, 120);
  expect(tucked.get()).toBe(true);
  drag(120, 96);
  expect(tucked.get()).toBe(false);
});

test('a finger that trembles changes nothing', () => {
  drag(0, TUCK_AFTER - 4);
  expect(tucked.get()).toBe(false);
  drag(0, 300);
  at(300 - SHOW_AFTER + 2);
  expect(tucked.get()).toBe(true);
});

test('said once per turn, not once per frame', () => {
  const heard = jest.fn();
  tucked.subscribe(heard);
  drag(0, 900);
  drag(900, 0);
  expect(heard).toHaveBeenCalledTimes(2);
});

test('at the end of a page it is out: nothing more is coming, and its room is there', () => {
  drag(0, 4100);
  expect(tucked.get()).toBe(true);
  at(4200);
  expect(tucked.get()).toBe(false);
});

test('the rubber band past either end is not a change of mind', () => {
  drag(0, 4194);
  at(4200); at(4260); at(4200);
  expect(tucked.get()).toBe(false);
  drag(4200, 0);
  at(-80); at(-30); at(0);
  expect(tucked.get()).toBe(false);
});

test('rows being measured move the offset, and that is nobody scrolling', () => {
  drag(0, 300);
  drag(300, 280);
  expect(tucked.get()).toBe(false);
  at(420, 5140);          // the content grew by what the offset jumped
  expect(tucked.get()).toBe(false);
});

test('another list speaking for the first time does not count either', () => {
  at(3000, 9000);
  expect(tucked.get()).toBe(false);
  at(3004, 9000);
  expect(tucked.get()).toBe(false);
});

test('a page too short to scroll never hides it', () => {
  at(0, 700); at(20, 700); at(40, 700);
  expect(tucked.get()).toBe(false);
});

test('an event with nothing in it is ignored, and a list keeps its own handler', () => {
  expect(() => scroll(undefined)).not.toThrow();
  const own = jest.fn();
  const e = { nativeEvent: { contentOffset: { y: 0 } } };
  andBarScroll(own)(e);
  expect(own).toHaveBeenCalledWith(e);
  andBarScroll(undefined)(e);
  expect(barTucked.get()).toBe(false);
});
