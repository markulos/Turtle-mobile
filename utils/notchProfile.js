/**
 * notchProfile — the app's swerve, solved once.
 *
 * A straight edge that leaves the line, reaches a rounded tip, and eases back
 * onto it. The agenda's timeline gutter cuts one INTO its thread to mark where
 * you are scrubbing; the music index bar pushes one OUT of its side to carry
 * the letter you are on. Mark, 2026-12-17: "match the animation and sleek
 * style found in agenda tab for the music index" — so they are the same
 * curve, not two curves that resemble each other.
 *
 * ── Why three arcs ────────────────────────────────────────────────────────
 *
 * One circle cannot do it. A circle's sharpness and its shoulders are the same
 * number: small enough for a defined tip and the arc meets the straight edge
 * at a visible corner; big enough for smooth shoulders and the tip goes blunt.
 * So the profile is cut the way a machinist would:
 *
 *   · a small TIP circle, radius `tipR`, at the deepest point. Small against
 *     the depth is what keeps it from going round.
 *   · two big FILLET circles, radius `filletR`, each tangent to the straight
 *     edge AND to the tip circle. They round the two corners the tip would
 *     otherwise leave.
 *
 * Tangency at both joins is what makes it read as ONE line that changed its
 * mind rather than three arcs stuck together, and it is solved exactly here
 * rather than eyeballed.
 *
 * ── The one thing to know before animating it ─────────────────────────────
 *
 * Scale it HORIZONTALLY ABOUT THE EDGE. An affine map takes tangent curves to
 * tangent curves, so a scaled profile is exactly as smooth as the solved one
 * and can breathe as deep as you like without ever breaking its join. Sliding
 * it sideways instead moves the shoulders off the line, and the tangency this
 * file exists to compute is traded away a little on every frame.
 *
 * Dependency-free on purpose: it is pure geometry, imported by a Tasks
 * component and a Photos one.
 */

const r3 = (v) => Math.round(v * 1000) / 1000;

/**
 * Solve one profile.
 *
 * `depth`   how far the swerve leaves the edge
 * `tipR`    the nose — small against the depth
 * `filletR` the shoulders — big, and they set how tall the whole thing is
 * `span`    the window the profile is drawn in; must clear 2 × shoulderY
 * `pad`     slack beyond the tip for a stroke's own width
 *
 * Everything is measured in a box `svgW` wide, with the straight edge at
 * `edgeX` and the swerve reaching LEFT of it toward x = pad. A caller that
 * wants it reaching right flips the box, not the maths.
 */
export function notchGeometry({ depth, tipR, filletR, span, pad = 2 }) {
  // Where a fillet touches the straight edge, measured from the tip's centre
  // line. Its centre sits at x = edge − filletR (that is what "tangent to the
  // edge" means) and must also sit tipR + filletR from the tip's centre
  // (tangent to the tip) — two constraints, one unknown:
  //   y² = (Rt+Rf)² − (Rt+Rf−depth)² = depth·(2(Rt+Rf) − depth)
  const shoulderY = Math.sqrt(depth * (2 * (tipR + filletR) - depth));
  const svgW = depth + pad * 2;
  const edgeX = pad + depth;
  const cy = span / 2;
  const tipCx = edgeX - depth + tipR;
  const filletCx = edgeX - filletR;

  // Where the tip circle and one fillet touch: on the line joining their
  // centres, tipR out from the tip's. `side` is +1 below, −1 above.
  const joinPoint = (side) => {
    const dx = filletCx - tipCx;
    const dy = side * shoulderY;
    const d = Math.hypot(dx, dy); // === tipR + filletR, by construction
    return { x: tipCx + (tipR * dx) / d, y: cy + (tipR * dy) / d };
  };

  /**
   * The swerve alone, top shoulder → tip → bottom shoulder.
   *
   * Sweep flags read 1/0/1: the fillets turn one way and the tip turns back
   * the other, which is what makes a POINT between two smooth shoulders
   * rather than a bump. (They are 0/1/0 traced bottom-to-top — reversing a
   * path flips every sweep.)
   */
  const profileD = () => {
    const t = joinPoint(-1);
    const b = joinPoint(1);
    return [
      `M ${r3(edgeX)} ${r3(cy - shoulderY)}`,
      `A ${filletR} ${filletR} 0 0 1 ${r3(t.x)} ${r3(t.y)}`,
      `A ${tipR} ${tipR} 0 0 0 ${r3(b.x)} ${r3(b.y)}`,
      `A ${filletR} ${filletR} 0 0 1 ${r3(edgeX)} ${r3(cy + shoulderY)}`,
    ].join(' ');
  };

  /**
   * The area the swerve encloses: the curve on one side, and on the other a
   * straight edge carried out to `rightX`. The profile begins and ends ON the
   * line, so those two `L`s are the only thing that crosses it — the curve
   * itself never can, however deep the swerve is pushed.
   *
   * Filled with what is BEHIND the edge it reads as material removed; filled
   * with the edge's own colour it reads as material added. One path, and
   * which one it is depends entirely on the fill.
   */
  const bayD = (rightX) => [
    profileD(),
    `L ${r3(rightX)} ${r3(cy + shoulderY)}`,
    `L ${r3(rightX)} ${r3(cy - shoulderY)}`,
    'Z',
  ].join(' ');

  /** The whole line through this window: straight, the swerve, straight on. */
  const lineD = () => [
    `M ${r3(edgeX)} 0`,
    `L ${r3(edgeX)} ${r3(cy - shoulderY)}`,
    profileD().replace(/^M [\d.]+ [\d.]+ /, ''),
    `L ${r3(edgeX)} ${r3(span)}`,
  ].join(' ');

  return { depth, tipR, filletR, span, pad, shoulderY, svgW, edgeX, cy, profileD, bayD, lineD };
}

/**
 * The anchor for breathing it, as the translateX that holds `edgeX` still
 * under `scaleX(s)` on a box `svgW` wide.
 *
 * For a transform applied as `translateX then scaleX`, holding x = a fixed
 * needs t = (a − W/2)(1 − s). Written here because getting it wrong does not
 * look like a bug — the swerve simply drifts along the edge as it opens, and
 * every call site that re-derives it gets to make the same mistake.
 */
export const notchAnchor = (edgeX, svgW, s) => {
  // A WORKLET, because the only caller is an animated style and a plain
  // function called from one is a release-build crash on the first touch —
  // `workletSafety.scan` caught exactly that here. Marking it costs the JS
  // thread nothing: a worklet is still an ordinary function from JS.
  'worklet';

  return (edgeX - svgW / 2) * (1 - s);
};

export default notchGeometry;
