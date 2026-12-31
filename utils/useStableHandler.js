import { useCallback, useRef } from 'react';

/**
 * The same function for as long as the component lives, always calling the
 * newest `handler`. For handlers given to the rows of a long list: a handler
 * that is remade when data lands redraws every memoized row it was passed to.
 *
 * Undefined stays undefined, because a row draws a key only when it was given
 * something for the key to do. Never call the result while rendering.
 */
export function useStableHandler(handler) {
  const latest = useRef(handler);
  latest.current = handler;
  const stable = useCallback((...args) => latest.current?.(...args), []);
  return handler ? stable : undefined;
}
