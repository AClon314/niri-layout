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
  "addPane": ["Alt+T"],
  "closePane": ["Alt+Q"],
  "closePipe": ["Alt+Shift+Q"],
  undo: ["Alt+Z"],
  redo: ["Alt+Shift+Z"],
  "historyPane": ["Alt+H"],
  "shellPane": ["Alt+R"],
  "pipeFlow": ["Alt+W"],
  "groupMeta": ["Alt+Shift+R"],
  "stripCycle": ["Alt+Shift+T"],
  "toggleFloating": ["Alt+V"],
  "inputExclusive": ["Control+Shift+Enter"],
  "layerPrev": ["Alt+PageDown"],
  "layerNext": ["Alt+PageUp"],
  overlay: ["Alt+L"],
  layers: ["Alt+Shift+L"],
  "popout": ["Alt+Shift+V"],
  shortcuts: ["Alt+/"],
  help: ["F1"],
};

export const DEMO_KEYBINDINGS: Readonly<Record<string, readonly string[]>> = {
  ...LAYOUT_KEYBINDINGS,
  ...DEFAULT_ACTION_KEYS,
};

/** CodeMirror editor command defaults (consumed via @niri-layout/dom/codemirror). */
export const EDITOR_KEYBINDINGS = {
  "cmRun": ["Mod+Enter"],
  "cmDeleteLine": ["Shift+Backspace"],
  "cmComplete": ["Alt+Space"],
} as const;

/** TUI keys use the same Alt-modifier vocabulary (raw terminal parser maps ESC+key). */
export const TERM_KEYBINDINGS = DEMO_KEYBINDINGS;
