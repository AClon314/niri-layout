/**
 * Default shortcut map shared by the Web demo and documented for TUI parity.
 * Layout/action defaults live in `@niri-layout/core` so the DOM adapter, TUI
 * (core-only import boundary) and Web demo consume one source of truth.
 */
export {
  DEFAULT_ACTION_KEYS,
  DEFAULT_KEYBINDINGS,
  LAYOUT_KEYBINDINGS,
  NIRI_MODIFIER,
} from "@niri-layout/core";
import { DEFAULT_KEYBINDINGS } from "@niri-layout/core";

/** CodeMirror editor command defaults (consumed via @niri-layout/shell-codemirror). */
export const EDITOR_KEYBINDINGS = {
  "cm-run": ["Mod+Enter"],
  "cm-delete-line": ["Shift+Backspace"],
  "cm-complete": ["Alt+Space"],
} as const;

/** TUI keys use the same Alt-modifier vocabulary (raw terminal parser maps ESC+key). */
export const TERM_KEYBINDINGS = DEFAULT_KEYBINDINGS;
