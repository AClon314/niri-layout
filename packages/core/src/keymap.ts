/**
 * Default keyboard bindings shared by the DOM adapter, the Web demo and the TUI.
 * Pure data + pure key-event resolution (no DOM/Node dependency).
 *
 * Niri's default `Mod` is Super; browser/terminal adapters use `Alt` as the
 * layout modifier. OS-standard text-editing keys are deliberately not taken
 * over; shortcuts are ignored while typing in inputs/editors.
 */
import type { Direction } from "./navigate.ts";

export type LayoutModifier = "Alt" | "Control" | "Meta";
export const NIRI_MODIFIER: LayoutModifier = "Alt";

/** Built-in layout keyboard bindings (handled by the layout adapters). */
export const LAYOUT_KEYBINDINGS = {
  "focusLeft": ["Alt+H", "Alt+ArrowLeft"],
  "focusRight": ["Alt+L", "Alt+ArrowRight"],
  "focusUp": ["Alt+K", "Alt+ArrowUp"],
  "focusDown": ["Alt+J", "Alt+ArrowDown"],
  "movePaneLeft": ["Alt+Shift+H", "Alt+Shift+ArrowLeft"],
  "movePaneRight": ["Alt+Shift+L", "Alt+Shift+ArrowRight"],
  "movePaneUp": ["Alt+Shift+K", "Alt+Shift+ArrowUp"],
  "movePaneDown": ["Alt+Shift+J", "Alt+Shift+ArrowDown"],
  "movePipeLeft": ["Alt+Control+H", "Alt+Control+ArrowLeft"],
  "movePipeRight": ["Alt+Control+L", "Alt+Control+ArrowRight"],
  "resizeShrink": ["Alt+Minus"],
  "resizeGrow": ["Alt+Equal", "Alt+Plus"],
} as const;

/** Layout-only defaults; host action ids live in the host/demo keymap. */
export const DEFAULT_KEYBINDINGS: Readonly<Record<string, readonly string[]>> = {
  ...LAYOUT_KEYBINDINGS,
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
  | { kind: "movePane"; direction: Direction }
  | { kind: "movePipe"; direction: Direction }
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
export function resolveLayoutKey(
  input: LayoutKeyInput,
  options: { modifier?: LayoutModifier } = {},
): LayoutKeyResolution {
  const modifier = options.modifier ?? NIRI_MODIFIER;
  const alt = input.altKey === true;
  const ctrl = input.ctrlKey === true;
  const meta = input.metaKey === true;
  const hasPrimary =
    modifier === "Alt" ? alt : modifier === "Control" ? ctrl : meta;
  if (!hasPrimary) return null;
  if (modifier === "Alt" && meta) return null;
  if (modifier === "Control" && meta) return null;
  // Pipe movement is the non-primary chord: Ctrl with Alt, Alt with Control,
  // or either Ctrl/Alt with Meta.
  const pipeModifier =
    modifier === "Alt"
      ? ctrl
      : modifier === "Control"
        ? alt
        : ctrl || alt;
  const direction = directionFromKeyboardKey(input.key);
  if (direction) {
    if (pipeModifier) {
      if (direction === "left" || direction === "right") {
        return { kind: "movePipe", direction };
      }
      return { kind: "inert", direction };
    }
    if (input.shiftKey) return { kind: "movePane", direction };
    return { kind: "focus", direction };
  }
  if (pipeModifier) return null;
  const key = input.key;
  if (key === "-" || key === "_" || key === "=" || key === "+") {
    return { kind: "resize", grow: key === "=" || key === "+", factor: input.shiftKey ? 3 : 1 };
  }
  return null;
}
