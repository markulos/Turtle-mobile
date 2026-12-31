import { hasUnsaved, titleAndBody } from '../noteDraft';

describe('text written straight into the body is a note', () => {
  test('a title is left alone', () => {
    expect(titleAndBody({ content: ' Milk ', description: ' two litres ' })).toEqual({ content: 'Milk', description: 'two litres' });
  });

  test('no title: the first line is the title and the rest stays the body', () => {
    expect(titleAndBody({ content: '', description: 'Pond plan\n\nClean the filter\nFeed' }))
      .toEqual({ content: 'Pond plan', description: 'Clean the filter\nFeed' });
    expect(titleAndBody({ content: '  ', description: 'One line' })).toEqual({ content: 'One line', description: '' });
  });

  test('a long first paragraph gives its opening words and is not cut', () => {
    const para = 'word '.repeat(60).trim();
    const out = titleAndBody({ content: '', description: para });
    expect(out.content.length).toBeLessThanOrEqual(81);
    expect(out.content.endsWith('…')).toBe(true);
    expect(out.description).toBe(para);
  });

  test('nothing written is nothing', () => {
    expect(titleAndBody({ content: '', description: '  \n ' })).toEqual({ content: '', description: '' });
  });
});

describe('leaving saves only what is new', () => {
  const before = { content: 'Milk', description: 'two', mode: 'note', tags: ['home'], involvedUsers: [], readOnly: false };

  test('a new note with nothing in it is nothing to save', () => {
    expect(hasUnsaved({ isNew: true, before: {}, now: { content: ' ', description: '', tags: ['home'] } })).toBe(false);
  });

  test('a new note with a word in it is', () => {
    expect(hasUnsaved({ isNew: true, before: {}, now: { content: '', description: 'x' } })).toBe(true);
    expect(hasUnsaved({ isNew: true, before: {}, now: { content: 'x', description: '' } })).toBe(true);
  });

  test('reading a note and leaving it writes nothing', () => {
    expect(hasUnsaved({ isNew: false, before, now: { ...before, tags: ['home'] } })).toBe(false);
  });

  test.each([
    ['title', { content: 'Milk!' }], ['body', { description: 'three' }], ['kind', { mode: 'todo' }],
    ['tags', { tags: ['home', 'shop'] }], ['people', { involvedUsers: ['a'] }], ['lock', { readOnly: true }],
  ])('a changed %s is saved', (_, change) => {
    expect(hasUnsaved({ isNew: false, before, now: { ...before, ...change } })).toBe(true);
  });

  test('a note emptied by hand is not saved as empty', () => {
    expect(hasUnsaved({ isNew: false, before, now: { ...before, content: '', description: '' } })).toBe(false);
  });
});
