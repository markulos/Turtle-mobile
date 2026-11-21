/**
 * ONE DRAG, ONE OWNER — the page's back-swipe zone versus a pager inside it.
 *
 * STYLE-RULES §3. The bug these pin: Settings is pushed as an EdgeSwipePage
 * and its body is a horizontal paging ScrollView, so a rightward drag on the
 * left of the screen is both "close this page" and "page back a tab". iOS
 * answers both — the page slides out to close while the tabs slide underneath
 * it — and you come back to Settings on a tab you never chose.
 *
 * The decision is made on finger-DOWN, by WHERE the touch landed. There is no
 * test for "decide by direction" because there is no such code: by the time a
 * direction is known the native scroll has begun, and cancelling it then is the
 * tab visibly sliding and snapping back.
 */
jest.mock('../../context/ThemeContext', () => ({
  useTheme: () => ({ theme: { colors: { background: '#000' } } }),
}));

import React from 'react';
import { ScrollView, Text, View } from 'react-native';
import { act, fireEvent, render } from '@testing-library/react-native';

import {
  BACK_SWIPE_ZONE_PX,
  BackSwipePager,
  BackSwipeZoneProvider,
  useBackSwipePager,
  useBackSwipeZone,
} from '../backSwipeZone';
import { holdEdgeSwipe, __resetEdgeSwipeGuard } from '../edgeSwipeGuard';
import EdgeSwipePage from '../../screens/TurtleScreen/components/EdgeSwipePage';

// A component rather than renderHook — renderHook is unusable under this
// project's jest setup.
function Pager({ enabled = true }) {
  const guard = useBackSwipePager(enabled);
  return <ScrollView testID="pager" horizontal pagingEnabled {...guard} />;
}

/** The pager as the app has it: inside a page that closes on a left-edge drag. */
const inPage = (ui, zone = BACK_SWIPE_ZONE_PX) => (
  <BackSwipeZoneProvider value={zone}>{ui}</BackSwipeZoneProvider>
);

const scrolls = (api) => api.getByTestId('pager').props.scrollEnabled;

/** One finger down at `pageX`. `extra` adds the simultaneous touches, if any. */
const touchDown = async (api, pageX, touches = [{}]) => {
  await act(async () => {
    fireEvent(api.getByTestId('pager'), 'touchStart', { nativeEvent: { pageX, touches } });
  });
};
const lift = async (api, event = 'touchEnd') => {
  await act(async () => {
    fireEvent(api.getByTestId('pager'), event, { nativeEvent: { pageX: 0, touches: [] } });
  });
};

beforeEach(() => __resetEdgeSwipeGuard());

describe('a pager inside a swipe-closable page', () => {
  test('yields a drag that starts in the page\'s grab zone', async () => {
    const api = await render(inPage(<Pager />));
    expect(scrolls(api)).toBe(true);

    await touchDown(api, 12);
    expect(scrolls(api)).toBe(false);
  });

  test('keeps a drag that starts outside it', async () => {
    const api = await render(inPage(<Pager />));
    await touchDown(api, BACK_SWIPE_ZONE_PX + 20);
    expect(scrolls(api)).toBe(true);
  });

  test('takes the next drag back — the lock lasts one touch', async () => {
    const api = await render(inPage(<Pager />));
    await touchDown(api, 12);
    expect(scrolls(api)).toBe(false);

    await lift(api);
    expect(scrolls(api)).toBe(true);
  });

  test('releases on a CANCEL too', async () => {
    // A touch the system takes away never sends touchEnd. Staying locked on it
    // would make the tabs unswipeable for the life of the screen, with nothing
    // on screen to explain it.
    const api = await render(inPage(<Pager />));
    await touchDown(api, 12);
    await lift(api, 'touchCancel');
    expect(scrolls(api)).toBe(true);
  });

  test('a SECOND finger does not hand the drag back mid-swipe', async () => {
    const api = await render(inPage(<Pager />));
    await touchDown(api, 12);
    // Landing on the right of the screen, with the first finger still down.
    await touchDown(api, BACK_SWIPE_ZONE_PX + 50, [{}, {}]);
    expect(scrolls(api)).toBe(false);
  });

  test('keeps its OWN reasons to be locked', async () => {
    // Settings holds one page while searching; the guard carries that through
    // rather than replacing it.
    const api = await render(inPage(<Pager enabled={false} />));
    expect(scrolls(api)).toBe(false);
    await touchDown(api, BACK_SWIPE_ZONE_PX + 20);
    expect(scrolls(api)).toBe(false);
  });
});

describe('a pager with no swipe-closable page above it', () => {
  test('keeps every drag — nothing up there answers one', async () => {
    // Settings again, hosted in TurtleScreen's pageSheet. Yielding the left
    // 40% there would be a dead zone bought for nothing.
    const api = await render(<Pager />);
    expect(scrolls(api)).toBe(true);
    await touchDown(api, 4);
    expect(scrolls(api)).toBe(true);
  });
});

describe('the BackSwipePager component', () => {
  test('yields the zone the same way, and keeps its own lock', async () => {
    const api = await render(
      inPage(<BackSwipePager testID="pager"><Text>page</Text></BackSwipePager>),
    );
    expect(scrolls(api)).toBe(true);
    await touchDown(api, 12);
    expect(scrolls(api)).toBe(false);
    await lift(api);
    expect(scrolls(api)).toBe(true);

    const locked = await render(
      inPage(<BackSwipePager testID="pager" scrollEnabled={false}><Text>page</Text></BackSwipePager>),
    );
    expect(scrolls(locked)).toBe(false);
  });

  test('does NOT re-render its content when a finger lands in the zone', async () => {
    // The whole reason the component exists. Deciding on finger-down is a
    // state change per touch, and in Settings the pager's children are a few
    // hundred elements — re-rendering them on every tap that lands in the left
    // 40% (most taps) would be a real cost for a toggle. Holding the state in
    // here leaves `children` referentially identical, which React skips.
    let renders = 0;
    function Page() { renders += 1; return <Text testID="page">page</Text>; }
    const Host = () => <BackSwipePager testID="pager"><Page /></BackSwipePager>;

    const api = await render(inPage(<Host />));
    expect(renders).toBe(1);

    await touchDown(api, 12);
    expect(scrolls(api)).toBe(false);   // the guard did engage …
    expect(renders).toBe(1);            // … and the content never re-rendered

    await lift(api);
    expect(renders).toBe(1);
  });

  test('passes the ScrollView ref through, so scrollTo still works', async () => {
    // Settings drives the pager imperatively (tapping a tab, leaving search).
    const ref = React.createRef();
    await render(inPage(<BackSwipePager ref={ref} testID="pager"><Text>page</Text></BackSwipePager>));
    expect(typeof ref.current.scrollTo).toBe('function');
  });
});

describe('EdgeSwipePage publishes what it is claiming', () => {
  function Probe() {
    return <Text testID="zone">{String(useBackSwipeZone())}</Text>;
  }
  const zone = (api) => api.getByTestId('zone').props.children;
  const page = (props) => (
    <EdgeSwipePage overlay visible onClose={() => {}} {...props}>
      <View><Probe /></View>
    </EdgeSwipePage>
  );

  test('its grab zone, while it is open and swipeable', async () => {
    const api = await render(page());
    expect(zone(api)).toBe(String(BACK_SWIPE_ZONE_PX));
  });

  test('a narrowed zone, when the host narrowed it', async () => {
    const api = await render(page({ edgeZone: 44 }));
    expect(zone(api)).toBe('44');
  });

  test('NOTHING when its own swipe is off', async () => {
    // The page cannot be closed by a drag, so there is nothing for the pager to
    // yield to — it should keep working normally.
    const api = await render(page({ swipeEnabled: false }));
    expect(zone(api)).toBe('0');
  });

  test('NOTHING while the edge-swipe guard is held', async () => {
    // The other half of the same collision (utils/edgeSwipeGuard): a control
    // inside the page owns this drag, the page has stood down, and so must the
    // yield — otherwise the pager is locked for a close that cannot happen.
    const api = await render(page());
    await act(async () => { holdEdgeSwipe(); });
    expect(zone(api)).toBe('0');
  });
});
