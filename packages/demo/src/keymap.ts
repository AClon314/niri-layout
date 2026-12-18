/**
 * Default shortcut map shared by the Web demo and documented for TUI parity.
 * Layout/action defaults live in `@niri-layout/core` so the DOM adapter, TUI
 * (core-only import boundary) and Web demo consume one source of truth.
 */
export {
  DEFAULT_KEYBINDINGS,
  LAYOUT_KEYBINDINGS,
  NIRI_MODIFIER,
} from "@niri-layout/core";
import { LAYOUT_KEYBINDINGS } from "@niri-layout/core";

/** Demo/action defaults (stable action ids are used by i18n/shell/TUI parity). */
export const DEFAULT_ACTION_KEYS: Readonly<Record<string, readonly string[]>> = {
  "add-pane": ["Alt+T"],
  "add-pipe": [],
  "close-pane": ["Alt+Q"],
  "close-pipe": ["Alt+Shift+Q"],
  undo: ["Alt+Z"],
  redo: ["Alt+Shift+Z"],
  "history-pane": ["Alt+H"],
  "shell-pane": ["Alt+R"],
  reset: [],
  "pipe-flow": ["Alt+W"],
  "group-meta": ["Alt+Shift+R"],
  "strip-cycle": ["Alt+Shift+T"],
  "layer-prev": ["Alt+PageDown"],
  "layer-next": ["Alt+PageUp"],
  copy: [],
  import: [],
  overlay: ["Alt+L"],
  layers: ["Alt+Shift+L"],
  "popout-layer": ["Alt+P"],
  "popout-pip": [],
  "popout-window": [],
  "popout-tab": [],
  theme: [],
  density: [],
  "drag-preview": [],
  "shell-editor": [],
  shortcuts: ["Alt+/"],
  help: ["F1"],
};

export const DEMO_KEYBINDINGS: Readonly<Record<string, readonly string[]>> = {
  ...LAYOUT_KEYBINDINGS,
  ...DEFAULT_ACTION_KEYS,
};

/** CodeMirror editor command defaults (consumed via @niri-layout/shell-codemirror). */
export const EDITOR_KEYBINDINGS = {
  "cm-run": ["Mod+Enter"],
  "cm-delete-line": ["Shift+Backspace"],
  "cm-complete": ["Alt+Space"],
} as const;

/** TUI keys use the same Alt-modifier vocabulary (raw terminal parser maps ESC+key). */
export const TERM_KEYBINDINGS = DEMO_KEYBINDINGS;
