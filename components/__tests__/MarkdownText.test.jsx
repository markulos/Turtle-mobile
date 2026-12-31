import React from 'react';
import { Share } from 'react-native';
import { fireEvent, render, waitFor } from '@testing-library/react-native';
import MarkdownText from '../MarkdownText';

jest.mock('react-native-vector-icons/MaterialCommunityIcons', () => 'Icon');
jest.mock('../../utils/haptics', () => ({ tapHaptic: jest.fn() }));

// expo-clipboard is a NATIVE module — absent from the jest runtime exactly as
// it is absent from a binary compiled before the dependency landed. These
// suites therefore exercise the SHARE fallback by default, which is the path
// copyText exists to provide; the clipboard path is opted into per test.
const mockSetString = jest.fn();
jest.mock('expo-clipboard', () => ({ setStringAsync: (...a) => mockSetString(...a) }), { virtual: true });

const theme = {
  colors: {
    textPrimary: '#fff',
    textSecondary: '#aaa',
    accentInfo: '#60A5FA',
    accentSuccess: '#34D399',
  },
};

const renderMd = async (text) => render(<MarkdownText text={text} theme={theme} style={{ fontSize: 15 }} />);

describe('a long text in a list', () => {
  const held = (view) => view.getByTestId('md').props.removeClippedSubviews;

  test('its hidden blocks are held back only where a scroller will show them', async () => {
    // Outside a scroller nothing ever puts a held block on screen, so the
    // default has to be off: a note's own page would lose its lower half.
    const still = await render(<MarkdownText testID="md" text={'one\n\ntwo'} theme={theme} />);
    expect(held(still)).toBe(false);
    const listed = await render(<MarkdownText testID="md" text={'one\n\ntwo'} theme={theme} insideScroller />);
    expect(held(listed)).toBe(true);
    // The same for a one-line text: a row is reused, and the switch must not
    // move under it.
    const short = await render(<MarkdownText testID="md" text="one" theme={theme} insideScroller />);
    expect(held(short)).toBe(true);
  });

  test('the chat asks for it, and nobody outside a list does', () => {
    const fs = require('fs');
    const users = ['screens/TurtleScreen/index.jsx', 'screens/NotesScreen/index.jsx', 'screens/TurtleScreen/components/SharedBoardPage.jsx']
      .filter((f) => fs.readFileSync(f, 'utf8').includes('insideScroller'));
    expect(users).toEqual(['screens/TurtleScreen/index.jsx']);
  });
});

describe('MarkdownText copy affordance', () => {
  beforeEach(() => {
    mockSetString.mockReset().mockResolvedValue(undefined);
  });

  test('puts a copy key on a fenced block and copies its text', async () => {
    const view = await renderMd('Here you go:\n\n```\nWrite me a haiku about turtles\n```');

    const key = view.getByTestId('markdown-copy-code');
    expect(key.props.accessibilityRole).toBe('button');
    // The fence's OWN text, not the surrounding prose — the whole point of
    // hanging the control off the block rather than the message.
    await fireEvent.press(key);
    await waitFor(() => expect(mockSetString).toHaveBeenCalledWith('Write me a haiku about turtles'));
  });

  test('labels the key with the fence language when one was declared', async () => {
    const view = await renderMd('```bash\nnpm test\n```');
    expect(view.getByLabelText('Copy this bash block')).toBeTruthy();
    expect(view.getByText('bash')).toBeTruthy();
  });

  test('a fence with no language still gets a key, and a generic label', async () => {
    const view = await renderMd('```\nplain\n```');
    expect(view.getByLabelText('Copy this block')).toBeTruthy();
  });

  test('confirms back to the user after a successful copy', async () => {
    const view = await renderMd('```\ntake me\n```');
    expect(view.getByText('Copy')).toBeTruthy();

    await fireEvent.press(view.getByTestId('markdown-copy-code'));
    await waitFor(() => expect(view.getByText('Copied')).toBeTruthy());
  });

  test('says Shared, not Copied, when it fell back to the share sheet', async () => {
    // The older-binary case: the module is there but refuses.
    mockSetString.mockRejectedValue(new Error('no native module'));
    const share = jest.spyOn(Share, 'share').mockResolvedValue({ action: 'sharedAction' });
    const view = await renderMd('```\ntake me\n```');

    await fireEvent.press(view.getByTestId('markdown-copy-code'));
    await waitFor(() => expect(view.getByText('Shared')).toBeTruthy());
    share.mockRestore();
  });

  test('claims nothing when the clipboard failed AND the share sheet was dismissed', async () => {
    // Saying "Copied" here would be a lie — the text went nowhere.
    mockSetString.mockRejectedValue(new Error('no native module'));
    const share = jest.spyOn(Share, 'share').mockResolvedValue({ action: Share.dismissedAction });
    const view = await renderMd('```\ntake me\n```');

    await fireEvent.press(view.getByTestId('markdown-copy-code'));
    await waitFor(() => expect(Share.share).toHaveBeenCalled());
    expect(view.getByText('Copy')).toBeTruthy();
    expect(view.queryByText('Copied')).toBeNull();
    share.mockRestore();
  });

  // The control is tied to the reply's OWN formatting: a fence means "this is
  // an artefact, take it". Prose is to read. Keys on both would mean neither.
  test('leaves prose, headings, lists and quotes without a key', async () => {
    const view = await renderMd([
      '# A heading',
      'A paragraph with `inline code` in it.',
      '- a list item',
      '> a quote',
    ].join('\n\n'));

    expect(view.queryByTestId('markdown-copy-code')).toBeNull();
  });

  // Regression, 2026-09-16: a copied prompt came back cut off "like there's a
  // character limit". There wasn't one anywhere — the real reply was 5,231
  // chars with a 4,426-char fence, stored whole and parsed whole; the cut came
  // from hand-dragging an iOS text selection through a block that tall, which
  // is the thing the key replaces. This pins the no-limit end of it: a fence
  // the size of a real prompt copies byte-for-byte, first line to last.
  test('copies a prompt-sized fence whole — no cap between parse and clipboard', async () => {
    const body = Array.from({ length: 89 }, (_, i) => (
      i === 0 ? 'Add UI for the visitor-upload size cap to the iOS app.'
        : i === 88 ? '- Show me the diff before promoting an OTA build.'
          : `line ${i} — "share_upload_effective_mb": 512 <- derived, READ ONLY`
    )).join('\n');
    expect(body.length).toBeGreaterThan(4000);

    const view = await renderMd(`Here's the prompt.\n\n---\n\n\`\`\`\n${body}\n\`\`\`\n\nTell me if you want it narrower.`);

    await fireEvent.press(view.getByTestId('markdown-copy-code'));
    await waitFor(() => expect(mockSetString).toHaveBeenCalled());
    const copied = mockSetString.mock.calls[0][0];
    expect(copied).toBe(body);
    expect(copied).toHaveLength(body.length);
    // The two ends specifically — a truncation anywhere shows up here first.
    expect(copied.startsWith('Add UI for the visitor-upload size cap')).toBe(true);
    expect(copied.endsWith('- Show me the diff before promoting an OTA build.')).toBe(true);
    // And the surrounding prose is NOT swept in: the key is the fence's, not
    // the message's.
    expect(copied).not.toContain("Here's the prompt");
    expect(copied).not.toContain('Tell me if you want it narrower');
  });

  test('gives every fence in one reply its own key', async () => {
    const view = await renderMd('```\nfirst\n```\n\nthen\n\n```\nsecond\n```');
    expect(view.getAllByTestId('markdown-copy-code')).toHaveLength(2);

    await fireEvent.press(view.getAllByTestId('markdown-copy-code')[1]);
    await waitFor(() => expect(mockSetString).toHaveBeenCalledWith('second'));
  });
});

/**
 * A copy key only exists where the reply's own formatting says "artefact".
 * Everything ELSE in a reply — the sentence that answers the question, an
 * address, one line of a list — is just as often the part you want, and the
 * only way to lift a PART of anything is the platform's own selection. So
 * every block is selectable, not just the fence that always was.
 */
describe('every block can be selected by hand', () => {
  /** How many rendered nodes carry `selectable`, walked off the JSON tree. */
  const selectables = (view) => {
    let n = 0;
    const walk = (node) => {
      if (!node || typeof node !== 'object') return;
      if (Array.isArray(node)) { node.forEach(walk); return; }
      if (node.props?.selectable) n += 1;
      (node.children || []).forEach(walk);
    };
    walk(view.toJSON());
    return { length: n };
  };

  test.each([
    ['a paragraph', 'Meet me at 14 Larkin Street at six.'],
    ['a heading', '# The plan'],
    ['a quote', '> their words, not mine'],
    ['a list', '- first\n- second'],
    ['a fence', '```\nnpm ci\n```'],
  ])('%s', async (_name, text) => {
    const view = await render(<MarkdownText text={text} theme={theme} />);
    expect(selectables(view).length).toBeGreaterThan(0);
  });

  // The thing this is really for: taking ONE line out of a list, which no
  // key can offer because there is no key per line.
  test('each line of a list selects on its own', async () => {
    const view = await render(<MarkdownText text={'- first\n- second\n- third'} theme={theme} />);
    // Three markers and three bodies, every one of them selectable.
    expect(selectables(view).length).toBeGreaterThanOrEqual(6);
  });
});

/**
 * THE WEIGHT HAS TO REACH THE SPAN.
 *
 * Mark, 2026-11-19: "can you make it actual bold titles", after the notes
 * timeline's titles had been set to 700 and came out looking exactly as they
 * had. They were regular, and every caller that passed a weight into this
 * component had been getting regular all along.
 *
 * The app's face is Figtree, installed by wrapping Text globally: the
 * wrapper reads a Text's OWN fontWeight and appends the matching FAMILY,
 * because iOS picks a face by name and will not synthesise a bold for a
 * custom font. It appends `fontWeight: 'normal'` with it. A span here is a
 * Text nested inside the paragraph's Text, and a nested Text with no style
 * of its own was therefore handed Figtree_400Regular — which does not
 * inherit the parent's bold, it overrides it.
 *
 * Pinned on the SPANS rather than on the paragraph, because the paragraph
 * was always right and that is exactly why this was invisible.
 */
describe('MarkdownText carries its weight down to the spans', () => {
  /** Every leaf Text node's flattened style in the tree. */
  const leafStyles = (tree) => {
    const out = [];
    const walk = (node) => {
      if (!node || typeof node !== 'object') return;
      const kids = node.children || [];
      const isLeaf = kids.length > 0 && kids.every((k) => typeof k === 'string');
      if (node.type === 'Text' && isLeaf) out.push([].concat(node.props?.style || []).flat(9).filter(Boolean));
      kids.forEach(walk);
    };
    walk(tree);
    return out;
  };
  const weightsOf = (tree) => leafStyles(tree)
    .map((styles) => styles.reduce((w, s) => (s && s.fontWeight ? s.fontWeight : w), null));

  it('a plain span inherits the weight the caller asked for', async () => {
    const { toJSON } = await render(
      <MarkdownText text="get three AAA batteries" theme={theme} style={{ fontSize: 16.5, fontWeight: '700' }} />,
    );
    // Not null: a span left weightless is a span the global font wrapper
    // hands Figtree_400Regular, and the title silently stops being a title.
    expect(weightsOf(toJSON())).toEqual(['700']);
  });

  it('**bold** still wins inside text that is already weighted', async () => {
    const { toJSON } = await render(
      <MarkdownText text="plain **louder**" theme={theme} style={{ fontSize: 15, fontWeight: '500' }} />,
    );
    expect(weightsOf(toJSON())).toEqual(['500', '700']);
  });

  it('a caller that asks for no weight is left alone', async () => {
    // The chat bubble and the console pass colour and size only; forcing a
    // weight on them here would be this bug in the other direction.
    const { toJSON } = await render(
      <MarkdownText text="just words" theme={theme} style={{ fontSize: 15 }} />,
    );
    expect(weightsOf(toJSON())).toEqual([null]);
  });

  it('a list item carries it too, not only a paragraph', async () => {
    const { toJSON } = await render(
      <MarkdownText text={'- one\n- two'} theme={theme} style={{ fontSize: 15, fontWeight: '700' }} />,
    );
    // Four leaves, not two: each row is a bullet MARKER and its words, and
    // both are Texts. The marker taking the weight too is right — a regular
    // bullet beside bold words is the mismatch this whole fix is about.
    const weights = weightsOf(toJSON());
    expect(weights.length).toBe(4);
    expect(weights.every((w) => w === '700')).toBe(true);
  });
});
