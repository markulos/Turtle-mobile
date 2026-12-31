/**
 * Says where the caret is, in points from the top of the field being written in.
 *
 * React Native's own `onSelectionChange` answers in characters, which says
 * nothing about height once a line has wrapped. The keyboard library reads the
 * caret's rectangle from the field itself, on every platform, and this hands
 * it to JavaScript. Render it only inside a page that is open: it hears every
 * field in the app, and a page nobody is looking at has no use for that.
 *
 * A selected range is not a caret. Following one would move the page while its
 * handles are being dragged, so those are left out.
 */
import { runOnJS } from 'react-native-reanimated';
import { useFocusedInputHandler } from 'react-native-keyboard-controller';

/** @param onCaret (top, bottom) => void, the same function on every render */
export default function CaretWatch({ onCaret }) {
  useFocusedInputHandler({
    onSelectionChange: (e) => {
      'worklet';
      const { start, end } = e.selection;
      if (start.position !== end.position) return;
      runOnJS(onCaret)(start.y, end.y);
    },
  }, [onCaret]);
  return null;
}
