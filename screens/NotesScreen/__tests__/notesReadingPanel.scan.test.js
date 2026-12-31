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
    // As wide as the list on it, which is a layer of its own since the header
    // began to go up with the page: the paper lies under the list and rides.
    expect(panel).toMatch(/left: 10,\s*right: 10/);
    expect(block('pageList')).toMatch(/marginHorizontal: 10/);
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

  test('the checkbox: smaller, rounded, filled, with a placeholder tick', () => {
    // Four passes on this box (Mark, 2026-11-19 → 20), the last being
    // "a bit smaller and border radius the edges and give it an infill and
    // placeholder checkmark".
    const box = block('checkbox', 'const noteRowStyles');
    expect(box).not.toBeNull();
    expect(box).toMatch(/width: CHECK_BOX/);
    expect(box).toMatch(/borderRadius: 5/);
    expect(box).toMatch(/borderWidth: StyleSheet\.hairlineWidth/);
    expect(box).toMatch(/backgroundColor: checkboxFill\(theme, isDark\)/);

    // SMALLER WITHOUT MOVING THE COLUMN. ICON_COL is a layout agreement
    // between three places — both leading keys and the footer's inset — so
    // the box shrinks inside it rather than shrinking it.
    expect(box).toMatch(/marginHorizontal: \(ICON_COL - CHECK_BOX\) \/ 2/);
    expect(SRC).toMatch(/const CHECK_BOX = 20;/);
    expect(SRC).toMatch(/const ICON_COL = 22;/);
  });

  test('the tick is ALWAYS drawn — faint when open, inked when done', () => {
    // The placeholder: the box shows the shape of what a tap will do rather
    // than being an empty square you have to know about. A conditional
    // `{isDone && <Icon …>}` is the thing being guarded against here.
    expect(SRC).toMatch(/color=\{isDone \? inkOn\(theme\.colors\.accentSuccess\) : checkboxGhost\(theme, isDark\)\}/);
    expect(SRC).not.toMatch(/\{isDone && <Icon name="check"/);
  });

  test('the box’s three colours are derived once, from the surface it sits on', () => {
    // The stylesheet draws the box and the JSX colours its tick, so without
    // one source the edge maths exists twice and the ghost gets mixed
    // against a fill some other line decided.
    expect(SRC).toMatch(/export const checkboxEdge = \(theme, isDark\) =>/);
    expect(SRC).toMatch(/export const checkboxFill = \(theme, isDark\) =>/);
    expect(SRC).toMatch(/export const checkboxGhost = \(theme, isDark\) =>/);
    // The edge is still conditioned to 3:1 — that is what makes the box
    // visible at all on a pale or fluorescent highlight, and every later
    // pass has been a change of SHAPE on top of it.
    expect(SRC).toMatch(/neutralInk\(theme\.colors\.accent, PANEL_SURFACE\(theme, isDark\), 3\)/);
    // A placeholder that reads as ticked is worse than none.
    expect(SRC).toMatch(/const GHOST_TICK = 0\.35;/);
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
