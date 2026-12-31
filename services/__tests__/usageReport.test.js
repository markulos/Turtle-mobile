import { createUsageReport } from '../usageReport';

const setup = () => {
  const clock = { at: 1_000_000 };
  const r = createUsageReport({ now: () => clock.at });
  const sent = [];
  r.connect(async (body) => { sent.push(body); });
  const wait = (s) => { clock.at += s * 1000; };
  const seen = (i = sent.length - 1) => Object.fromEntries(sent[i].screens.map((s) => [s.name, [s.opens, s.seconds]]));
  return { r, clock, sent, wait, seen };
};

test('time goes to the place in front, and a page over a tab is its own place', async () => {
  const { r, wait, seen, sent } = setup();
  r.here();
  r.tab('Tasks'); wait(30);
  r.tab('Profile'); wait(5);
  const close = r.page('Messages'); wait(60);
  close(); wait(10);
  await r.flush();
  expect(seen()).toEqual({ Tasks: [1, 30], Profile: [1, 15], Messages: [1, 60] });
  expect(sent[0]).toMatchObject({ platform: 'phone', last: 'Profile' });
});

test('a page left open under another tab does not keep counting', async () => {
  const { r, wait, seen } = setup();
  r.here();
  r.tab('Profile'); r.page('Messages'); wait(10);
  r.tab('Notes'); wait(20);
  r.tab('Profile'); wait(5);
  await r.flush();
  expect(seen()).toEqual({ Profile: [1, 0], Messages: [2, 15], Notes: [1, 20] });
});

test('a page may be there before its tab has come to the front', async () => {
  const { r, wait, seen } = setup();
  r.here(); r.tab('Tasks');
  r.page('music', 'Photos'); wait(4);
  r.tab('Photos'); wait(6);
  await r.flush();
  expect(seen()).toEqual({ Tasks: [1, 4], music: [1, 6] });
});

test('nothing is counted while the app is away, and leaving sends what there is', async () => {
  const { r, wait, sent, seen } = setup();
  r.here(); r.tab('Tasks'); wait(12);
  await r.away();
  expect(seen()).toEqual({ Tasks: [1, 12] });
  wait(9999);
  r.here(); wait(3);
  await r.flush();
  expect(seen()).toEqual({ Tasks: [0, 3] });
  expect(sent).toHaveLength(2);
});

test('a phone that slept with the app in front is not hours of use', async () => {
  const { r, wait, seen } = setup();
  r.here(); r.tab('Tasks'); wait(8 * 3600);
  await r.flush();
  expect(seen().Tasks[1]).toBeLessThanOrEqual(360);
});

test('offline keeps the numbers for next time; an old pond is not asked again', async () => {
  const { r, wait, sent, seen } = setup();
  r.here(); r.tab('Tasks'); wait(10);
  r.connect(async () => { throw new Error('offline'); });
  await r.flush();
  r.connect(async (body) => { sent.push(body); return false; });
  await r.flush();
  expect(seen()).toEqual({ Tasks: [1, 10] });
  wait(10);
  await r.flush();
  expect(sent).toHaveLength(1);
});
