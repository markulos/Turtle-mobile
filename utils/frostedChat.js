// Shared "Telegram-style" frosted-glass chrome for the chat surfaces —
// the messaging composer bar (TurtleScreen) and the Claude session panel
// (ClaudeConsole). Keeping the blur params in ONE place is what lets both
// boxes carry the EXACT same look: a translucent, blurred bar that the
// chat content scrolls behind. Tweak here → both surfaces update together.
//
// expo-blur notes:
//   • `tint` follows the theme (dark frost on dark, light frost on light).
//   • `intensity` is the blur strength (0–100). ~45 reads as a soft frost
//     without fully hiding the content scrolling behind it.
//   • Android needs `experimentalBlurMethod="dimezisBlurView"` to actually
//     blur (otherwise BlurView just renders a flat translucent overlay).

// How far the frosted composer overlaps the content above it, so chat
// messages visibly slide UNDER the frost as they scroll (the Telegram
// seam). The message list adds the same value as bottom inset so the
// newest message still rests clear of the bar at rest. Keep the two in
// sync — exported here as the single source of truth.
export const FROST_OVERLAP = 18;

export const blurProps = (theme) => ({
  // Telegram-style frosted bar: a strong-but-not-maxed blur (~85) so the chat
  // behind reads as soft, recognisable shapes rather than a featureless smear.
  // Pairs with a clearly-present translucent tint below — together they make
  // the bar a distinct frosted SURFACE, not invisible glass.
  intensity: 85,
  tint: theme.mode === 'dark' ? 'dark' : 'light',
  // No-op on iOS; enables real blur on Android.
  experimentalBlurMethod: 'dimezisBlurView',
});

// A translucent tint laid over the blur, sitting at Telegram's level: present
// enough that the bar reads as a real frosted SURFACE (not invisible glass),
// but still see-through so the blurred chat shows softly behind it. Tuned to
// ~0.4/0.5 — the 0.12/0.18 before was so faint it read as no panel at all.
export const frostOverlayColor = (theme) =>
  theme.mode === 'dark' ? 'rgba(20,20,22,0.4)' : 'rgba(250,250,252,0.5)';

// Hairline top border colour for the frosted bar — the thin line that
// separates the frost from the chat scrolling above it.
export const frostBorderColor = (theme) =>
  theme.mode === 'dark' ? 'rgba(255,255,255,0.12)' : 'rgba(0,0,0,0.10)';

/**
 * ── A WHOLE PANE OF GLASS ────────────────────────────────────────────────
 *
 * The three above make a frosted BAR. These make a frosted PANE: the planner's
 * day sheet, and the music vault's now-playing card. They live here rather
 * than in either screen because Mark asked for the second one to look like the
 * first ("a different backdrop colour like the one found in calendar"), and
 * two copies of a colour is how that stops being true.
 *
 * Use all three together, in this order, as the first children of the panel:
 *   <BlurView {...blurProps(theme)} intensity={PANEL_BLUR} />
 *   <View style={{ backgroundColor: panelFrost(theme) }} />
 *   <LinearGradient {...panelSheen(theme)} start={{x:0,y:0}} end={{x:0,y:1}} />
 * …and paint nothing opaque over them, or the glass is only ever visible in
 * transit.
 */
// The surface is still the chat composer's frost: BlurView at composer
// strength under a translucent tint, so what's behind reads softly through.
// Nothing inside the panel paints a flat surface over it.
//
// Alpha is far higher than the composer's, for one reason: this pane carries
// paragraphs, not a one-line input, and it has a whole MONTH GRID behind it
// rather than a settled chat. At 0.74 the grid's own type — "September 2026",
// the day numbers, the little task chips — read straight through the panel and
// competed with the list for the same eye. 0.90 / 0.72 keeps the glass (you can
// still see the month move behind it) while making the panel's own text the
// only thing you can actually READ. The calendar behind also dims to 42 %
// (calendarStyle); the three together are what buy the glass.
export const panelFrost = (theme) =>
  theme.mode === 'dark' ? 'rgba(28, 28, 30, 0.72)' : 'rgba(255, 255, 255, 0.90)';

// The blur under that tint. The composer's 85 is tuned for a bar over chat;
// this is a full pane over a grid of small type, and type is exactly what a
// blur has to destroy for a frost to read as a surface rather than as a dirty
// window. 100 is the top of expo-blur's range.
export const PANEL_BLUR = 100;

/**
 * The SHEEN — a vertical wash over the tint, and the thing that makes the pane
 * read as a pane of glass rather than as a flat translucent rectangle. Real
 * glass catches the light along its top edge and falls off quickly; that is all
 * this is.
 *
 * Three stops, not two, with the mid stop pulled up to 0.35: a straight
 * two-stop ramp over a tall pane spreads the falloff across the whole height,
 * which reads as a grey cast rather than as light, and is where gradient
 * banding shows. Front-loading it keeps the transition inside the top third,
 * where there are enough pixels per step that the steps are invisible.
 *
 * Very low alphas on purpose — at these values you should not be able to point
 * at a gradient, only notice that the top of the panel is lit.
 */
export const panelSheen = (theme) => (theme.mode === 'dark'
  ? {
    // On dark glass the light is the only thing that shows, so it works from
    // white rather than from the surface colour.
    colors: ['rgba(255,255,255,0.10)', 'rgba(255,255,255,0.03)', 'rgba(255,255,255,0)'],
    locations: [0, 0.35, 1],
  }
  : {
    // On light glass a WHITE sheen is invisible against a near-white tint, so
    // the falloff is the other way round: pure white at the top, settling into
    // the faintest cool shade at the foot. The cool end is what stops a big
    // white pane looking like paper.
    colors: ['rgba(255,255,255,0.85)', 'rgba(255,255,255,0.25)', 'rgba(228,232,240,0.16)'],
    locations: [0, 0.35, 1],
  });

/**
 * ── THE SAME PANE, TINTED DOWN ───────────────────────────────────────────
 *
 * Mark, 2026-11-26, of the now-playing card: "make the backdrop darker and
 * semi transparent/blurry".
 *
 * `panelFrost` is a bright pane because the planner's is a READING surface —
 * paragraphs of task text over a month grid, where the glass has to win. The
 * now-playing card is the opposite: it is a picture, three controls and a
 * name, and the thing behind it is the library you just came from. It wants
 * to be a dark pane you can see through, the way every music player's
 * now-playing screen is.
 *
 * DARK IN BOTH MODES, deliberately. The album art is the brightest thing on
 * the card and it is somebody else's photograph; a light pane in the morning
 * and a dark one at night would give the same cover two different surrounds.
 * The alpha is low enough that the blurred library genuinely reads through
 * it, which is the "semi transparent" half of the ask.
 *
 * Anything drawn ON this pane needs light ink — see NowPlayingCard's INK.
 */
export const panelFrostDim = (theme) =>
  (theme?.mode === 'dark' ? 'rgba(8,8,10,0.58)' : 'rgba(24,24,27,0.52)');

/**
 * Dark glass takes a dark blur in both modes, or the light tint fights the
 * tinted pane above it.
 *
 * SIXTY, not a hundred. A full-screen blur is the most expensive thing on
 * this card by a distance, and its cost climbs with the radius — while what
 * you can SEE of the difference falls away above about half, because the
 * pane already carries a 0.52 tint and a wash over the top. The pane that
 * ships at 60 is indistinguishable from the one at 100 in a screenshot and
 * noticeably cheaper to composite on every frame the card moves.
 */
export const dimBlurProps = () => ({
  intensity: 60,
  tint: 'dark',
  experimentalBlurMethod: 'dimezisBlurView',
});
