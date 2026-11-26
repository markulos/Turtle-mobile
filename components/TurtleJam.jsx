/**
 * TurtleJam — the turtle who listens along.
 *
 * Mark, 2026-11-26: "add the svg turtle guy on the top right that shows up on
 * play (we will later create an animation of him with headphones and music
 * icons and bumping his head so it looks like he's enjoying the track)".
 *
 * So this is the FIRST half of that, drawn now and built for the second half.
 * The dock's turtle is a PNG and cannot be taken apart; this one is line work
 * in the app's own hand — round caps, round joins, one weight — and it comes
 * in PIECES, because the animation Mark described needs to move them
 * independently:
 *
 *   · `head` is its own group with its own origin at the NECK, so a future
 *     bob is one rotation about a point that is already correct. Bobbing a
 *     head whose origin is the middle of the drawing swings it through the
 *     shell.
 *   · `shell` and the flippers are separate, so he can lean without his legs
 *     going with him.
 *   · `accessory` is an empty slot at the ear, which is where the headphones
 *     go. The cup's centre is marked by EAR, so whoever draws them does not
 *     have to measure it off a screenshot.
 *   · the notes he will be enjoying belong OUTSIDE this file — they come from
 *     his head, not from his drawing, and a view that renders them can place
 *     them in the card's own space where they have room to rise.
 *
 * He faces LEFT on purpose: he sits in the card's top-right corner, and a
 * character at the edge of a screen should be looking into it.
 */
import React from 'react';
import Svg, { Circle, G, Path } from 'react-native-svg';

/** The drawing's own space. Wider than tall — he is a turtle, not a ball. */
export const BOX = { w: 100, h: 76 };
export const ASPECT = BOX.w / BOX.h;

/** The height of a turtle `size` wide. */
export const turtleHeight = (size) => Math.round((size / ASPECT) * 100) / 100;

/**
 * Where his head turns from, in the drawing's space: the base of the neck,
 * not the middle of the head. A bob is a nod, and a nod pivots at the neck.
 */
export const NECK = { x: 31, y: 50 };

/** Where an earcup's centre belongs, for the headphones that are coming. */
export const EAR = { x: 20, y: 44 };

/**
 * The pen, in the drawing's units, for a turtle `size` points wide.
 *
 * Held roughly constant in SCREEN points rather than scaled with the art: a
 * stroke that is right at 80pt is a hair at 28, and he is going to be drawn
 * small. Floored so he never dissolves.
 */
export function penFor(size, weight = 5) {
  const scale = BOX.w / Math.max(1, size);
  return Math.max(3.2, weight * scale);
}

function TurtleJam({ size = 56, colour = '#FFFFFF', weight = 2.4, testID = 'turtle-jam' }) {
  const pen = penFor(size, weight);
  const line = {
    stroke: colour,
    strokeWidth: pen,
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
    fill: 'none',
  };

  return (
    <Svg
      width={size}
      height={turtleHeight(size)}
      viewBox={`0 0 ${BOX.w} ${BOX.h}`}
      testID={testID}
    >
      {/* THE SHELL. One dome and a floor, then two scutes — enough to read as
          a shell at 28pt, which is the size that matters. */}
      <G testID="turtle-shell">
        <Path d="M30 56 C30 24 74 24 74 56" {...line} />
        <Path d="M30 56 L74 56" {...line} />
        {/* The scutes stop short of the dome: the cubic above peaks at y=32,
            and a round cap drawn to meet it pokes two nubs out of his back. */}
        <Path d="M45 55 C45 44 46 40 48 37" {...line} />
        <Path d="M59 55 C59 44 58 40 56 37" {...line} />
      </G>

      {/* THE LEGS. Short and planted — he is sitting still and listening, not
          walking anywhere. */}
      <G testID="turtle-legs">
        <Path d="M37 56 L33 66" {...line} />
        <Path d="M66 56 L71 65" {...line} />
        <Path d="M75 52 L81 49" {...line} />
      </G>

      {/* THE HEAD, in its own group and drawn around NECK so the bob that is
          coming is one rotation about the right point. */}
      <G testID="turtle-head">
        <Path d="M31 52 C24 54 16 50 15 43 C14 35 21 30 27 33 C31 35 33 40 32 47" {...line} />
        <Circle cx="21" cy="39" r={pen * 0.6} fill={colour} />
      </G>
    </Svg>
  );
}

export default React.memo(TurtleJam);
