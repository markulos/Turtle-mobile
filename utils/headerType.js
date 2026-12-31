/**
 * The size of a screen's own title, in one place.
 *
 * Every tab had picked its own: Notes at 28, the Planner at 20, the Library
 * at 17. Each looked considered on its own page and the set looked like three
 * apps — a title is the first thing you read on a screen, so its size is what
 * tells you whether you are still in the same product.
 *
 * NOT the whole style, only what has to MATCH. Weight is left out because a
 * title has two halves: the page's name is bold and what it is narrowed to is
 * light. On a page with tabs both are drawn by `components/ScreenHeader`.
 *
 * LINE HEIGHT IS EXPLICIT because the rows that hold these have fixed heights.
 * Left to the platform, a 28pt line box varies by OS version, and a title that
 * grows a point on someone's phone is a title clipped by the header it sits in.
 */
export const SCREEN_TITLE = {
  // 28 → 20. At 28 it was display type at the top of pages that are otherwise
  // all content: the title stopped introducing the screen and started being
  // the loudest thing on it. The line box comes down with it — the ratio is
  // what keeps the descenders clear, not the number.
  fontSize: 20,
  lineHeight: 25,
  letterSpacing: 0.2,
};

/**
 * The room a header row needs to hold one without clipping: the line box, plus
 * enough either side that the descenders are not sitting on the rule.
 */
// Not simply the title's box scaled down with it: a header row also holds
// KEYS, and those have a 44pt floor whatever the type does (STYLE-RULES §3).
// The type shrank; the target may not.
export const SCREEN_TITLE_ROW_H = 44;

/**
 * THE HEADER OF A PAGE WITH TABS, top to bottom, under the safe area.
 *
 * Planner, Notes and Library each had these written out for themselves, and
 * they came out 18, 8 and 0 points down from the clock with the tabs at three
 * heights, so changing page made the whole top jump. `components/ScreenHeader`
 * is the one place that draws them and these are its numbers. Anything that has
 * to start below the header adds SCREEN_HEADER_H to the safe area; it never
 * measures the header, because a measured height is wrong for the first frame.
 */
export const HEADER_PAD_X = 16;
/** Name on the left, keys on the right. 36pt keys with 8 above and below. */
export const HEADER_TITLE_H = 52;
/** The tabs, and the air between the bar under them and the line. One touch
    target 50 tall, though the words and their bar sit in the top 40. */
export const HEADER_TABS_GAP = 10;
export const HEADER_TABS_H = 40 + HEADER_TABS_GAP;
/** The line that ends it: a shadow and a highlight, a point each. */
export const HEADER_RULE_H = 2;
export const SCREEN_HEADER_H = HEADER_TITLE_H + HEADER_TABS_H + HEADER_RULE_H;
