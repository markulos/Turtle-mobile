import { Animated } from 'react-native';

/**
 * Where a rail's mark sits for a list scrolled to `offset` of `max`, as a
 * native-driver node: `top` at the head of the list, `top + run` at its foot,
 * and held at both ends through a rubber-band.
 *
 * A node rather than a number because a native-driver transform moves a view
 * without a commit of the view tree, which is what following a scroll through
 * Reanimated costs on every frame. See TimelineScrubber.
 */
export function rideNode(offset, max, top, run) {
  return Animated.divide(offset, max)
    .interpolate({ inputRange: [0, 1], outputRange: [top, top + run], extrapolate: 'clamp' });
}
