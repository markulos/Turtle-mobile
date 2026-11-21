/**
 * THE FOCUS PAGE'S SKIN — the one surface in the app that is neumorphic.
 *
 * `insetCardPalette` makes a DARK panel in both modes, because a task card is
 * a recess on a page it has to stand off (STYLE-RULES §1). Neumorphism is the
 * opposite claim: the panel IS the page, raised out of it by light alone, so
 * figure and ground must share a colour. That means this page needs a palette
 * of its own rather than an override of that one — and it is only this page.
 *
 * ── Light mode is cream, not charcoal ──────────────────────────────────────
 *
 * Mark, on the first build (2026-11-15): "in light mode I want the colour to
 * be a light cream colour matching the cream tint of the app". The first pass
 * took the card's charcoal for the ground, which made the focus page dark in
 * light mode — correct for the style and wrong for the app. So in light mode
 * the surface is the app's own cream and the INK FLIPS with it: dark type on
 * cream, the mirror of the dark mode's white on charcoal. A neumorphic
 * surface cannot keep its old ink, because the surface is what changed.
 *
 * ── Why these creams and not `background` ──────────────────────────────────
 *
 * `theme.colors.surface` (#EEECE9) is the app's cream and the obvious choice,
 * and it is what the ground uses. The TILE inside a panel goes a step deeper
 * rather than lighter: on a surface this pale the highlight is already at
 * white, so "deeper" is the only direction left that still reads as a
 * different plane.
 */

/** The GROUND — the app's cream, and the graphite the dark mode wears. */
const LIGHT_BASE = '#EEECE9';
/**
 * GRAPHITE, not clay. Mark, 2026-11-20: "fix the neoclay style to be more
 * like shiny matte graphite style … in dark mode."
 *
 * The ramp was warm — #241F1D / #2E2825 / #3A3330, red highest and blue
 * lowest — which on a neumorphic page reads as modelling clay: soft, matte,
 * slightly brown. Graphite is the same material argument with the cast
 * turned the other way: blue highest, red lowest.
 *
 * BLACK graphite, not blue. The first pass turned the cast over but kept
 * the old lightness and leaned hard — #1E2124 / #282C30 / #34393E, up to
 * ten points of blue over red — and Mark read it as exactly that: "can it
 * be closer to black graphite more than light blue graphite?" So every
 * rung dropped ten points and the lean is now a constant FOUR, which is
 * about the least a cast can be and still be one.
 *
 * Then the panel came down again — #1E2022 to #16181A, and the tile with
 * it (Mark, 2026-11-20, with a dashboard reference: "make the black theme
 * backdrop graphite be more like this and match the header black more
 * closely so it is consistent"). In that reference a card sits a WHISPER
 * above its page; ours sat a clear step above, which on a pure-black
 * ground reads as a panel floating ON the app rather than cut from it.
 *
 * It is still not NEUTRAL, and deliberately so — the dark palette's own note
 * is right that neutral charcoal on a pure-black OLED page reads as an
 * absence of colour rather than as a lit surface. A cool cast is a cast.
 *
 * The STEPS between the three rungs are unchanged, so the material
 * relationships — ground to panel to tile — survive the hue change intact.
 */
/**
 * THE GROUND IS THE PAGE. Mark, 2026-11-20: "make the backdrop true black
 * so it matches the header but match the fine grain."
 *
 * It was #141618 — graphite, a step off the app's pure-black page — and
 * against the header, which IS that page, it read as a panel laid over the
 * app rather than as the app. One surface with a seam across it.
 *
 * So the ground is the page's own black now and the step moved entirely to
 * the PANEL. That is not a retreat from the neumorphic claim: the claim is
 * that figure and ground share a material, and they still do — the same
 * graphite, the same tooth, the same light. The ground is simply its
 * darkest value, which is what a page is.
 *
 * The grain is what keeps it MATERIAL rather than a hole. Pure black with
 * nothing on it is where a neumorphic page falls apart, because there is
 * no surface left for the light to be on.
 */
const DARK_BASE = '#000000';
/**
 * THE PANEL, one step LIGHTER than the ground.
 *
 * Strict neumorphism says a panel is exactly its page and only the light
 * separates them, and that is how this shipped. On a page covered in grain
 * it did not work: the tiles went missing in the texture, because the
 * shading alone is too quiet to find an edge through speckle. Mark, twice —
 * first "make the top of each panel tile be lighter than the backdrop", then
 * "you didn't have to make a gradient for them, just for them to be a
 * lighter colour and finer grain".
 *
 * So: a flat step, not a sheen. In light mode the panel is the app's own
 * PAGE colour over the app's SURFACE colour — a real pair out of the
 * palette rather than an invented tint, which is why the step reads as
 * material rather than as a highlight. Dark mode takes the same size of
 * step in the other palette.
 */
const LIGHT_PANEL = '#F5F3F0';
const DARK_PANEL = '#16181A';
/** The ink on cream: the same warm near-black the cards are made of. */
const LIGHT_INK = '#211C1B';

export function focusSkin(theme) {
  const dark = theme?.mode === 'dark';
  return dark
    ? {
      card: DARK_BASE,
      /**
       * THE PAGE ROOT PAINTS NOTHING. Mark, 2026-11-20: "make the
       * backdrop for inbox and focus match the gradient backdrop found
       * in calendar."
       *
       * The Planner already draws one wash across the whole screen,
       * hood included (utils/pageWash, rendered by TasksScreen). The
       * Calendar shows it because `CalendarView.container` is
       * transparent and says so; Focus, Inbox and Overview were filling
       * themselves with their own ground and painting over it. On black
       * that is two different blacks with a seam between the tabs —
       * which is the bug pageWash's own note describes, twice over.
       *
       * Transparent is the answer it gives: "a band in normal flow wants
       * NO fill. Transparent, it takes the wash with everything else and
       * matches the page by construction." `pageColor()` would be the
       * answer for a surface that CANNOT be transparent, and would match
       * only at the top — it is a colour, and the wash is a gradient.
       *
       * DARK ONLY. In light mode this page is deliberately the app's
       * cream rather than the Planner's page, which is a decision from
       * the first build and not one that was asked to change.
       */
      ground: 'transparent',
      panel: DARK_PANEL,
      text: '#F2F2F4',
      sub: 'rgba(255,255,255,0.68)',
      muted: 'rgba(255,255,255,0.48)',
      track: 'rgba(255,255,255,0.14)',
      field: 'rgba(255,255,255,0.07)',
      control: 'rgba(255,255,255,0.22)',
      edge: 'rgba(255,255,255,0.04)',
      // A step DOWN from the panel, not from the ground — the panel moved up
      // and at one step it had almost nothing left to say against it.
      tile: '#1F2123',
      // The ink on the white key. It used to be DARK_BASE and followed it
      // down to pure black when the ground did — which is a different
      // black from everything else on this page. Pinned to the panel's
      // graphite instead, so the key reads as cut from the same material.
      onText: DARK_PANEL,
    }
    : {
      card: LIGHT_BASE,
      // See the dark side's note: light mode keeps its own cream ground.
      ground: LIGHT_BASE,
      panel: LIGHT_PANEL,
      // The mirror of the dark mode's ink, at the same weights — so a reading
      // that is quiet in one mode is quiet in the other.
      text: LIGHT_INK,
      sub: 'rgba(33,28,27,0.70)',
      muted: 'rgba(33,28,27,0.50)',
      track: 'rgba(33,28,27,0.13)',
      field: 'rgba(33,28,27,0.06)',
      control: 'rgba(33,28,27,0.22)',
      edge: 'rgba(33,28,27,0.06)',
      // DEEPER, not lighter: at this lightness the highlight is already white,
      // so down is the only direction that still reads as another plane. A
      // step below the PANEL it sits in, which is now the lighter of the two.
      tile: '#E5E1DA',
      onText: LIGHT_BASE,
    };
}

export default focusSkin;
