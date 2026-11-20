const fs = require('fs');
const path = require('path');

/**
 * THE NOTES TIMELINE IS A READING SURFACE.
 *
 * Mark, 2026-11-19, with Apple Notes open beside it: "make the notes list
 * more easy to read with more bold easy to read headers and margins between
 * each and light colour but keep the grain effect."
 *
 * Four changes, and each has a way of quietly coming undone — a lighter
 * panel is the kind of thing a later refactor "simplifies" back to the page
 * colour, and a type size drifts a point at a time. So they are pinned as
 * numbers rather than described in a comment nobody re-reads.
 *
 * A scan, not a render: NotesScreen is four thousand lines over Reanimated,
 * FlashList and expo-image, and what matters is WHICH values reached the
 * stylesheet.
 */
const SRC = fs.readFileSync(path.join(__dirname, '..', 'index.jsx'), 'utf8');

/** The body of a named StyleSheet entry, as text. */
function block(name, after) {
  const start = after ? SRC.indexOf(after) : 0;
  const at = SRC.indexOf(`\n  ${name}: {`, start);
  if (at < 0) return null;
  const open = SRC.indexOf('{', at);
  let depth = 0;
  for (let i = open; i < SRC.length; i += 1) {
    if (SRC[i] === '{') depth += 1;
    else if (SRC[i] === '}') {
      depth -= 1;
      if (depth === 0) return SRC.slice(open, i + 1);
    }
  }
  return null;
}

describe('the notes list reads as paper', () => {
  test('the list sits on a panel that is LIGHTER than the page', () => {
    const panel = block('readingPanel');
    expect(panel).not.toBeNull();
    // Light mode has no token for this direction — every named surface in
    // LIGHT_THEME is DARKER than the background — so the one near-white is
    // written here, on one screen, with no shadow. Dark mode already has a
    // lit rung above the black page and uses it by name.
    // The literal itself is pinned by the "named once" case below; here it is
    // the DIRECTION that matters — a named light fill in light mode, and dark
    // mode reaching for a rung it already has.
    expect(panel).toMatch(/backgroundColor: PANEL_SURFACE\(theme, isDark\)/);
    expect(panel).toMatch(/marginHorizontal: 10/);
    // Square at the foot: the list runs under the floating dock, and a
    // rounded bottom would be a corner nobody sees cutting the last row.
    expect(panel).toMatch(/borderTopLeftRadius: PANEL_RADIUS/);
    expect(panel).toMatch(/borderTopRightRadius: PANEL_RADIUS/);
    expect(panel).not.toMatch(/borderBottom(Left|Right)Radius/);
  });

  test('…and keeps the grain on it, clipped to the same corner', () => {
    // "but keep the grain effect" — and it is load-bearing, not decoration:
    // a flat near-white rectangle on a warm page reads as plastic.
    expect(SRC).toMatch(/<Grain level=\{grain\} fine radius=\{PANEL_RADIUS\} \/>/);
    // ONE radius for both. The tooth is an absolutely-filled overlay, so a
    // value the two disagreed about shows as square flecks in the corners.
    expect(SRC).toMatch(/const PANEL_RADIUS = 18;/);
    // Read from the theme, which is where the person's own Appearance
    // setting lives — not a constant that ignores "grain: off".
    expect(SRC).toMatch(/const \{ theme, isDark, grain \} = useTheme\(\);/);
  });

  test('the row title is a HEADER, not the first line of body text', () => {
    const content = block('content', 'const noteRowStyles');
    expect(content).not.toBeNull();
    expect(content).toMatch(/fontSize: 16\.5/);
    expect(content).toMatch(/fontWeight: '700'/);
    expect(content).toMatch(/lineHeight: 22/);
  });

  test('there is room between one note and the next', () => {
    const row = block('row', 'const noteRowStyles');
    expect(row).toMatch(/paddingVertical: 18/);
  });

  test('the checkbox is a hairline square, and a visible one', () => {
    // Three passes, and the last word is the shape. Mark, 2026-11-19:
    // "a hairline thin box no border radius" — after "more elegant and
    // premium looking" (which a tinted fill and a pressed well answered)
    // and "a different color if the highlight color is too light".
    const box = block('checkbox', 'const noteRowStyles');
    expect(box).not.toBeNull();
    expect(box).toMatch(/borderRadius: 0/);
    expect(box).toMatch(/borderWidth: StyleSheet\.hairlineWidth/);

    // NOTHING INSIDE IT. The fill and the inner shadow are gone rather than
    // thinned: on a fluorescent accent the wash swallowed the hairline and
    // the box read as a filled tile, which is the opposite of the point.
    expect(box).not.toMatch(/backgroundColor/);
    expect(box).not.toMatch(/neuPressed/);

    // The edge colour is now doing ALL the work, so it is the one thing
    // here that must not drift. 3:1 against the surface the row sits on —
    // WCAG's floor for non-text, which sets no minimum stroke width, so a
    // hairline that clears it is a hairline you can see. Without it this
    // square is invisible on a fluorescent theme, which is where the whole
    // thread started.
    expect(box).toMatch(/neutralInk\(theme\.colors\.accent, PANEL_SURFACE\(theme, isDark\), 3\)/);
    expect(box).toMatch(/\? theme\.colors\.borderStrong/);
  });

  test('the panel fill is named once, so the two cannot measure differently', () => {
    expect(SRC).toMatch(/const PANEL_FILL_LIGHT = '#FCFBF9';/);
    // ONE function answers "what is this row sitting on", and both the
    // panel that draws it and the checkbox measured against it call it.
    expect(SRC).toMatch(/const PANEL_SURFACE = \(theme, isDark\) => \(isDark \? theme\.colors\.surface : PANEL_FILL_LIGHT\);/);
  });

  test('the written line starts where the header above it does', () => {
    // The panel is inset 10, so the list's own gutter is 14 — together the
    // 16 the header uses. Getting this wrong is invisible in isolation and
    // obvious the moment the two are on screen together.
    const list = block('list');
    expect(list).toMatch(/paddingHorizontal: 14/);
  });
});
