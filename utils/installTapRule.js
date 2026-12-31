// Side-effect module: a drag is never a tap, on every control in the app.
// Imported by App.js right after installFont, before anything is pressed.
import { installTapRule } from './tapRule';

installTapRule();
