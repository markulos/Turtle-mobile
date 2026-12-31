/**
 * SentRise: the wrapper that brings a message just sent up into its place.
 * What it wraps never changes height, so the list around it holds still.
 */
import React from 'react';
import { Animated } from 'react-native';
import { useRise } from '../utils/sentMotion';

export default function SentRise({ id, fresh = false, dim = 1, children, style }) {
  const rise = useRise(id, fresh, dim);
  return <Animated.View style={[style, rise]}>{children}</Animated.View>;
}
