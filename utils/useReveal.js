import { useEffect, useRef, useState } from 'react';
import { Animated, Easing } from 'react-native';

/** The length of a bar's coming and going. One number for the page's half and the bar's. */
export const REVEAL_MS = 260;

/** A bar's coming and going: 0 to 1 on the native driver, and mounted until gone. */
export default function useReveal(on) {
  const [mounted, setMounted] = useState(on);
  const reveal = useRef(new Animated.Value(on ? 1 : 0)).current;
  useEffect(() => {
    if (on) setMounted(true);
    const anim = Animated.timing(reveal, {
      toValue: on ? 1 : 0,
      duration: REVEAL_MS,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    });
    anim.start(({ finished }) => { if (finished && !on) setMounted(false); });
    return () => anim.stop();
  }, [on, reveal]);
  return { mounted: mounted || on, reveal };
}
