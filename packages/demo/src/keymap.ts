/**
 * Default shortcut map shared by the Web demo and documented for TUI parity.
 *
 * Niri's default `Mod` is Super; browser/terminal adapters use `Alt` as the
 * layout modifier. OS-standard text editing keys are deliberately not taken
 * over; shortcuts are ignored while typing in inputs/editors.
 */
export const NIRI_MODIFIER = "Alt" as const;

/** Built-in layout keyboard bindings (handled inside the DOM adapter). */
export const LAYOUT_KEYBINDINGS = {
  "focus-left": ["Alt+H", "Alt+ArrowLeft"],
  "focus-right": ["Alt+L", "Alt+ArrowRight"],
  "focus-up": ["Alt+K", "Alt+ArrowUp"],
  "focus-down": ["Alt+J", "Alt+ArrowDown"],
  "move-pane-left": ["Alt+Shift+H", "Alt+Shift+ArrowLeft"],
  "move-pane-right": ["Alt+Shift+L", "Alt+Shift+ArrowRight"],
  "move-pane-up": ["Alt+Shift+K", "Alt+Shift+ArrowUp"],
  "move-pane-down": ["Alt+Shift+J", "Alt+Shift+ArrowDown"],
  "move-pipe-left": ["Alt+Control+H", "Alt+Control+ArrowLeft"],
  "move-pipe-right": ["Alt+Control+L", "Alt+Control+ArrowRight"],
  "resize-shrink": ["Alt+Minus"],
  "resize-grow": ["Alt+Equal", "Alt+Plus"],
} as const;

/** Demo action defaults (stable action ids are also used by i18n/shell). */
export const DEFAULT_ACTION_KEYS: Readonly<Record<string, readonly string[]>> = {
  "add-pane": ["Alt+T"],
  "add-pipe": ["Alt+Shift+T"],
  "close-pane": ["Alt+Q"],
  "close-pipe": ["Alt+Shift+Q"],
  undo: ["Alt+Z"],
  redo: ["Alt+Shift+Z"],
  "history-pane": ["Alt+E"],
  "shell-pane": ["Alt+Shift+E"],
  reset: [],
  "pipe-flow": ["Alt+Shift+W"],
  "group-meta": ["Alt+R"],
  "strip-cycle": ["Alt+S"],
  "layer-prev": ["Alt+I"],
  "layer-next": ["Alt+U"],
  stress: [],
  "iframe-stress": [],
  copy: [],
  import: [],
  overlay: ["Alt+O"],
  layers: ["Alt+Shift+O"],
  "popout-layer": [],
  "popout-pip": [],
  "popout-window": [],
  "popout-tab": [],
  theme: ["Alt+Y"],
  density: ["Alt+D"],
  "drag-preview": ["Alt+G"],
  shortcuts: ["Alt+/"],
  help: ["Alt+?", "?"],
};

/** CodeMirror editor command defaults (consumed via @niri-layout/shell-codemirror). */
export const EDITOR_KEYBINDINGS = {
  "cm-run": ["Mod+Enter"],
  "cm-delete-line": ["Shift+Backspace"],
  "cm-complete": ["Alt+Space"],
} as const;

/** TUI keys use the same Alt-modifier vocabulary (raw terminal parser maps ESC+key). */
export const TERM_KEYBINDINGS = {
  ...LAYOUT_KEYBINDINGS,
  ...DEFAULT_ACTION_KEYS,
} as const;
