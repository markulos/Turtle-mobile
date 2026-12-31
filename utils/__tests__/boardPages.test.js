import {
  BOARDS_KEPT, boardPageKey, forgetBoardPages, keepBoardPage, readBoardPage,
} from '../boardPages';

const who = { origin: 'https://pond', identity: 'mark', kind: 'visual', signature: 'original|desc' };
const key = (board, more) => boardPageKey({ ...who, board, ...more });
const items = [{ id: 'a' }, { id: 'b' }];

beforeEach(forgetBoardPages);

test('a board opened before comes back as it was', () => {
  keepBoardPage(key('2022'), { items, total: 2920, hasMore: true });
  expect(readBoardPage(key('2022'))).toEqual({ items, total: 2920, hasMore: true });
  expect(readBoardPage(key('2023'))).toBeNull();
});

test('never under another account, pond or order, and never the whole library', () => {
  keepBoardPage(key('2022'), { items, total: 2 });
  expect(readBoardPage(key('2022', { identity: 'michelle' }))).toBeNull();
  expect(readBoardPage(key('2022', { origin: 'https://other' }))).toBeNull();
  expect(readBoardPage(key('2022', { signature: 'upload|desc' }))).toBeNull();
  expect(key('All')).toBeNull();
  expect(key('2022', { identity: null })).toBeNull();
});

test('a board that has been emptied is forgotten', () => {
  keepBoardPage(key('2022'), { items, total: 2 });
  keepBoardPage(key('2022'), { items: [], total: 0 });
  expect(readBoardPage(key('2022'))).toBeNull();
});

test('only the last few are held, by when they were last opened', () => {
  for (let i = 0; i < BOARDS_KEPT; i += 1) keepBoardPage(key(`b${i}`), { items, total: 2 });
  readBoardPage(key('b0'));
  keepBoardPage(key('one more'), { items, total: 2 });
  expect(readBoardPage(key('b0'))).not.toBeNull();
  expect(readBoardPage(key('b1'))).toBeNull();
});
