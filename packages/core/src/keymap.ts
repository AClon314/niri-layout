/**
 * Default keyboard bindings shared by the DOM adapter, the Web demo and the TUI.
 * Pure data + pure key-event resolution (no DOM/Node dependency).
 *
 * Niri's default `Mod` is Super; browser/terminal adapters use `Alt` as the
 * layout modifier. OS-standard text-editing keys are deliberately not taken
 * over; shortcuts are ignored while typing in inputs/editors.
 */
import type { Direction } from "./navigate.ts";

export const NIRI_MODIFIER = "Alt" as const;

/** Built-in layout keyboard bindings (handled by the layout adapters). */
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

/** Demo/action defaults (stable action ids are also used by i18n/shell). */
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
  "shell-editor": [],
  shortcuts: ["Alt+/"],
  help: ["Alt+?", "?"],
};

/** Combined default keymap for terminal/host adapters (layout + actions). */
export const DEFAULT_KEYBINDINGS: Readonly<Record<string, readonly string[]>> = {
  ...LAYOUT_KEYBINDINGS,
  ...DEFAULT_ACTION_KEYS,
};

/** Map an event.key value to a layout direction (HJKL + arrows). */
export function directionFromKeyboardKey(key: string): Direction | null {
  switch (key) {
    case "ArrowLeft":
    case "h":
    case "H":
      return "left";
    case "ArrowRight":
    case "l":
    case "L":
      return "right";
    case "ArrowUp":
    case "k":
    case "K":
      return "up";
    case "ArrowDown":
    case "j":
    case "J":
      return "down";
    default:
      return null;
  }
}

export interface LayoutKeyInput {
  key: string;
  altKey?: boolean;
  ctrlKey?: boolean;
  shiftKey?: boolean;
  metaKey?: boolean;
}

export type LayoutKeyResolution =
  | { kind: "focus"; direction: Direction }
  | { kind: "move-pane"; direction: Direction }
  | { kind: "move-pipe"; direction: Direction }
  | { kind: "inert"; direction: Direction }
  | { kind: "resize"; grow: boolean; factor: number }
  | null;

/**
 * Resolve a physical keyboard event into a layout intent. Mirrors the default
 * binding table: Alt+direction focuses, Alt+Shift moves the pane,
 * Alt+Control (horizontal) moves the pipe, Alt+-/= resizes (Shift = 3×).
 * The "inert" result still claims Alt+Arrow/direction combos so browsers do
 * not navigate back/forward; callers should preventDefault for it.
 */
export function resolveLayoutKey(input: LayoutKeyInput): LayoutKeyResolution {
  if (!input.altKey || input.metaKey) return null;
  const direction = directionFromKeyboardKey(input.key);
  if (direction) {
    if (input.ctrlKey) {
      if (direction === "left" || direction === "right") {
        return { kind: "move-pipe", direction };
      }
      return { kind: "inert", direction };
    }
    if (input.shiftKey) return { kind: "move-pane", direction };
    return { kind: "focus", direction };
  }
  if (input.ctrlKey) return null;
  const key = input.key;
  if (key === "-" || key === "_" || key === "=" || key === "+") {
    return { kind: "resize", grow: key === "=" || key === "+", factor: input.shiftKey ? 3 : 1 };
  }
  return null;
}
