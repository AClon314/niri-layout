/**
 * Fresh event → term-surface event translation (pure, zero globals).
 */
import type { TermKeyEvent, TermMouseButton, TermPointerEvent } from "../../types.ts";

type TuiKeyEvent = TermKeyEvent;
type TuiMouseButton = TermMouseButton;
type TuiPointerEvent = TermPointerEvent;
import { utf8ByteOffsetToDisplayCol } from "./frame.ts";
import type {
  FreshClickTracker,
  FreshModeBinding,
  FreshMouseClickEvent,
  FreshMouseScrollEvent,
} from "./types.ts";

const DEFAULT_DOUBLE_CLICK_MS = 400;

function finiteNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

/** Parse Fresh modifier strings like `"ctrl+shift"` or `"ctrl, alt"`. */
export function parseFreshModifiers(modifiers?: string): {
  ctrl: boolean;
  alt: boolean;
  shift: boolean;
  meta: boolean;
} {
  const result = { ctrl: false, alt: false, shift: false, meta: false };
  if (typeof modifiers !== "string" || modifiers.length === 0) return result;
  for (const raw of modifiers.split(/[+,]/)) {
    const token = raw.trim().toLowerCase();
    if (token.length === 0) continue;
    if (token === "ctrl" || token === "control" || token === "c") result.ctrl = true;
    else if (token === "alt" || token === "option" || token === "opt" || token === "a") result.alt = true;
    else if (token === "shift" || token === "s") result.shift = true;
    else if (
      token === "meta" ||
      token === "super" ||
      token === "cmd" ||
      token === "command" ||
      token === "m"
    ) {
      result.meta = true;
    }
  }
  return result;
}

type ModifierCarrier = {
  ctrl?: boolean;
  alt?: boolean;
  shift?: boolean;
  meta?: boolean;
};

function applyModifiers<T extends ModifierCarrier>(
  target: T,
  mods: { ctrl: boolean; alt: boolean; shift: boolean; meta: boolean },
): T {
  if (mods.ctrl) target.ctrl = true;
  if (mods.alt) target.alt = true;
  if (mods.shift) target.shift = true;
  if (mods.meta) target.meta = true;
  return target;
}

function freshButton(raw: string | undefined): TuiMouseButton {
  switch ((raw ?? "left").toLowerCase()) {
    case "left":
      return "left";
    case "right":
      return "right";
    case "middle":
      return "middle";
    default:
      return "none";
  }
}

function defaultNow(): number {
  return typeof Date !== "undefined" && typeof Date.now === "function" ? Date.now() : 0;
}

function resolveClickRow(event: FreshMouseClickEvent): number | null {
  if (event.buffer_row !== undefined) {
    if (event.buffer_row === null) return null;
    const value = finiteNumber(event.buffer_row);
    return value === undefined ? null : Math.floor(value);
  }
  if (event.bufferRow !== undefined) {
    if (event.bufferRow === null) return null;
    const value = finiteNumber(event.bufferRow);
    return value === undefined ? null : Math.floor(value);
  }
  const value = finiteNumber(event.row);
  return value === undefined ? null : Math.floor(value);
}

function resolveClickCol(event: FreshMouseClickEvent, lineText: string): number {
  const byteCol = finiteNumber(event.buffer_col) ?? finiteNumber(event.bufferCol);
  if (byteCol !== undefined) return utf8ByteOffsetToDisplayCol(lineText, byteCol);
  const displayCol = finiteNumber(event.column) ?? finiteNumber(event.col);
  if (displayCol !== undefined) return Math.max(0, Math.floor(displayCol));
  return 0;
}

/**
 * Translate a Fresh `mouse_click` payload into a TUI pointer click /
 * double-click event. `buffer_col` is a UTF-8 byte offset; the resulting
 * display column accounts for wide/CJK glyphs (2 cells) and box drawing.
 */
export function freshMouseClickToTuiEvent(
  event: FreshMouseClickEvent,
  lineTexts: readonly string[],
  tracker?: FreshClickTracker,
): TuiPointerEvent | null {
  const row = resolveClickRow(event);
  if (row === null || row < 0 || row >= lineTexts.length) return null;
  const lineText = lineTexts[row] ?? "";
  const col = resolveClickCol(event, lineText);
  const button = freshButton(event.button);
  const mods = parseFreshModifiers(event.modifiers);

  let kind: "click" | "double-click" = "click";
  if (tracker && button === "left") {
    const now = tracker.now ?? defaultNow;
    const at = now();
    const threshold =
      finiteNumber(tracker.doubleClickMs) !== undefined
        ? Math.max(0, tracker.doubleClickMs as number)
        : DEFAULT_DOUBLE_CLICK_MS;
    const key = `${row}:${col}:${button}`;
    const elapsed = at - tracker.lastAt;
    if (tracker.lastKey === key && elapsed >= 0 && elapsed <= threshold) {
      kind = "double-click";
      tracker.lastKey = "";
      tracker.lastAt = at;
    } else {
      tracker.lastKey = key;
      tracker.lastAt = at;
    }
  } else if (tracker && button !== "left") {
    tracker.lastKey = "";
  }

  const result: TuiPointerEvent = { type: "pointer", kind, col, row, button };
  return applyModifiers(result, mods);
}

/**
 * Translate a Fresh `mouse_scroll` payload into a TUI wheel pointer event.
 * Supports both the Fresh 0.5.13 `{ buffer_id, delta, col, row }` payload and
 * `{ buffer_row, buffer_col, direction, modifiers }` variants.
 */
export function freshMouseScrollToTuiEvent(
  event: FreshMouseScrollEvent,
  lineTexts: readonly string[],
): TuiPointerEvent | null {
  let row = 0;
  const bufferRow = finiteNumber(event.buffer_row) ?? finiteNumber(event.bufferRow);
  if (bufferRow !== undefined) row = Math.floor(bufferRow);
  else {
    const rawRow = finiteNumber(event.row);
    if (rawRow !== undefined) row = Math.floor(rawRow);
  }
  row = Math.max(0, row);

  let col = 0;
  const lineText = lineTexts[row] ?? "";
  const bufferCol = finiteNumber(event.buffer_col) ?? finiteNumber(event.bufferCol);
  if (bufferCol !== undefined) {
    col = utf8ByteOffsetToDisplayCol(lineText, bufferCol);
  } else {
    const rawCol = finiteNumber(event.col) ?? finiteNumber(event.column);
    if (rawCol !== undefined) col = Math.max(0, Math.floor(rawCol));
  }

  const direction = typeof event.direction === "string" ? event.direction.toLowerCase() : "";
  const deltaValue = finiteNumber(event.delta);
  const magnitude =
    deltaValue !== undefined && deltaValue !== 0 ? Math.abs(deltaValue) : direction.length > 0 ? 1 : 0;

  let deltaY: number | undefined;
  let deltaX: number | undefined;
  if (magnitude > 0) {
    if (direction === "left" || direction === "right") {
      deltaX = (direction === "right" ? 1 : -1) * magnitude;
    } else if (direction === "up" || direction === "down") {
      deltaY = (direction === "down" ? 1 : -1) * magnitude;
    } else if (deltaValue !== undefined) {
      deltaY = deltaValue;
    }
  }
  if (deltaY === undefined && deltaX === undefined) return null;

  const result: TuiPointerEvent = {
    type: "pointer",
    kind: "wheel",
    col,
    row,
    button: "none",
    ...(deltaY !== undefined ? { deltaY } : {}),
    ...(deltaX !== undefined ? { deltaX } : {}),
  };
  const mods = parseFreshModifiers(event.modifiers);
  if (event.ctrl === true) mods.ctrl = true;
  if (event.alt === true) mods.alt = true;
  if (event.shift === true) mods.shift = true;
  if (event.meta === true) mods.meta = true;
  return applyModifiers(result, mods);
}

function stripModifierPrefixes(spec: string): {
  rest: string;
  ctrl: boolean;
  alt: boolean;
  shift: boolean;
  meta: boolean;
} {
  let rest = spec;
  let ctrl = false;
  let alt = false;
  let shift = false;
  let meta = false;

  for (;;) {
    const match = /^(ctrl|control|c|alt|option|opt|a|shift|s|meta|super|cmd|command|m|d)(?:\+|-)(.+)$/i.exec(
      rest,
    );
    if (!match) break;
    const modifier = (match[1] ?? "").toLowerCase();
    const after = match[2] ?? "";
    if (modifier === "ctrl" || modifier === "control" || modifier === "c") ctrl = true;
    else if (modifier === "alt" || modifier === "option" || modifier === "opt" || modifier === "a") alt = true;
    else if (modifier === "shift" || modifier === "s") shift = true;
    else if (
      modifier === "meta" ||
      modifier === "super" ||
      modifier === "cmd" ||
      modifier === "command" ||
      modifier === "m" ||
      modifier === "d"
    ) {
      meta = true;
    } else {
      break;
    }
    rest = after;
  }
  return { rest, ctrl, alt, shift, meta };
}

function normalizeKeyBase(rawBase: string): { key: string; extraShift: boolean } {
  const lower = rawBase.toLowerCase();
  let extraShift = false;
  let key: string;
  switch (lower) {
    case "return":
    case "enter":
      key = "Enter";
      break;
    case "esc":
    case "escape":
      key = "Escape";
      break;
    case "tab":
      key = "Tab";
      break;
    case "backtab":
      key = "Tab";
      extraShift = true;
      break;
    case "backspace":
    case "bs":
      key = "Backspace";
      break;
    case "delete":
    case "del":
      key = "Delete";
      break;
    case "up":
    case "arrowup":
      key = "ArrowUp";
      break;
    case "down":
    case "arrowdown":
      key = "ArrowDown";
      break;
    case "left":
    case "arrowleft":
      key = "ArrowLeft";
      break;
    case "right":
    case "arrowright":
      key = "ArrowRight";
      break;
    case "pageup":
    case "pgup":
    case "prior":
      key = "PageUp";
      break;
    case "pagedown":
    case "pgdn":
    case "next":
      key = "PageDown";
      break;
    case "home":
      key = "Home";
      break;
    case "end":
      key = "End";
      break;
    case "space":
    case " ":
      key = " ";
      break;
    case "insert":
    case "ins":
      key = "Insert";
      break;
    case "minus":
      key = "-";
      break;
    case "plus":
      key = "+";
      break;
    case "equal":
    case "equals":
      key = "=";
      break;
    default:
      if (/^f([1-9]|1[0-2])$/.test(lower)) key = `F${lower.slice(1)}`;
      else key = rawBase;
      break;
  }
  return { key, extraShift };
}

const FRESH_KEY_TOKENS: Readonly<Record<string, string>> = {
  ArrowUp: "Up",
  ArrowDown: "Down",
  ArrowLeft: "Left",
  ArrowRight: "Right",
  Escape: "Esc",
  Enter: "Enter",
  Tab: "Tab",
  Backspace: "Backspace",
  Delete: "Delete",
  PageUp: "PageUp",
  PageDown: "PageDown",
  Home: "Home",
  End: "End",
  Insert: "Insert",
  " ": "Space",
  "-": "Minus",
  "+": "Plus",
  "=": "Equal",
};

/**
 * Convert a logical key spec (e.g. `"Alt+Shift+h"`, `"Ctrl+Shift+Enter"`,
 * `"Alt+Minus"`, or an already-compact Fresh spec like `"C-S-Left"`) into
 * the compact chord syntax Fresh 0.5.13 mode bindings accept (`A-`, `C-`,
 * `S-`, `M-` prefixes and named key tokens like `Minus`/`Plus`/`Equal`).
 *
 * Fresh rejects verbose `Alt+…`/`Ctrl+…`/`Shift+…` specs, so `defineMode`
 * receives the converted specs; `freshKeyToTuiEvent` maps either notation.
 */
export function freshKeySpec(keySpec: string): string {
  const spec = typeof keySpec === "string" ? keySpec : "";
  if (spec.length === 0) return spec;
  const lowerSpec = spec.toLowerCase();
  if (lowerSpec === "backtab") return "BackTab";
  const parsed = stripModifierPrefixes(spec);
  const normalized = normalizeKeyBase(parsed.rest);
  const shift = parsed.shift || normalized.extraShift;
  const hasModifiers = parsed.ctrl || parsed.alt || parsed.meta || shift;
  if (!hasModifiers) {
    const token = FRESH_KEY_TOKENS[normalized.key];
    if (token) return token;
    if (Array.from(spec).length === 1) return spec;
    if (/^f([1-9]|1[0-2])$/i.test(spec)) return `F${spec.slice(1)}`;
    return normalized.key;
  }
  let base: string;
  const token = FRESH_KEY_TOKENS[normalized.key];
  if (token) {
    base = token;
  } else if (normalized.key.length === 1) {
    base = /^[A-Z]$/.test(normalized.key) ? normalized.key.toLowerCase() : normalized.key;
  } else {
    base = normalized.key;
  }
  const modifiers: string[] = [];
  if (parsed.ctrl) modifiers.push("C");
  if (parsed.alt) modifiers.push("A");
  if (parsed.meta) modifiers.push("M");
  if (shift) modifiers.push("S");
  return `${modifiers.join("-")}-${base}`;
}

/**
 * Parse a Fresh mode key spec (e.g. `"Alt+Shift+h"`, `"C-S-Left"`, `"A-s"`,
 * `"F1"`, `"?"`, `"BackTab"`) into a TUI key event. Modifier prefixes accept
 * both `Ctrl+`/`Alt+`/`Shift+`/`Meta+` and compact `C-`/`A-`/`S-`/`M-` forms.
 */
export function freshKeyToTuiEvent(keySpec: string): TuiKeyEvent {
  const spec = typeof keySpec === "string" ? keySpec : "";
  const parsed = stripModifierPrefixes(spec);
  const normalized = normalizeKeyBase(parsed.rest);
  const shift = parsed.shift || normalized.extraShift;

  const event: TuiKeyEvent = { type: "key", key: normalized.key };
  if (parsed.ctrl) event.ctrl = true;
  if (parsed.alt) event.alt = true;
  if (shift) event.shift = true;
  if (parsed.meta) event.meta = true;
  return event;
}

const CORE_KEY_SPECS: readonly string[] = [
  "Up",
  "Down",
  "Left",
  "Right",
  "PageUp",
  "PageDown",
  "Home",
  "End",
  "Tab",
  "BackTab",
  "Return",
  "Esc",
  "Backspace",
  "Delete",
  "Space",
  "F1",
  "F2",
];

const ALT_KEY_SPECS: readonly string[] = [
  // Layout focus (HJKL + arrows)
  "Alt+h",
  "Alt+j",
  "Alt+k",
  "Alt+l",
  "Alt+Left",
  "Alt+Down",
  "Alt+Up",
  "Alt+Right",
  // Layout movePane
  "Alt+Shift+h",
  "Alt+Shift+j",
  "Alt+Shift+k",
  "Alt+Shift+l",
  "Alt+Shift+Left",
  "Alt+Shift+Down",
  "Alt+Shift+Up",
  "Alt+Shift+Right",
  // Layout movePipe
  "Alt+Ctrl+h",
  "Alt+Ctrl+l",
  "Alt+Ctrl+Left",
  "Alt+Ctrl+Right",
  // Layout resize
  "Alt+-",
  "Alt+=",
  "Alt++",
  "Alt+Minus",
  "Alt+Equal",
  "Alt+Plus",
  "Alt+Shift+-",
  "Alt+Shift+=",
  "Alt+Shift+Minus",
  "Alt+Shift+Equal",
  "Alt+Shift+Plus",
  // Demo/layout actions
  "Alt+t",
  "Alt+q",
  "Alt+Shift+q",
  "Alt+w",
  "Alt+Shift+t",
  "Alt+g",
  "Alt+u",
  "Alt+z",
  "Alt+Shift+z",
  "Alt+v",
  "Alt+r",
  "Alt+s",
  "Alt+,",
  "Alt+Shift+l",
  "Alt+f",
  "Alt+Shift+f",
  "Alt+PageUp",
  "Alt+PageDown",
  "Alt+/",
  // Layer focus digits
  "Alt+1",
  "Alt+2",
  "Alt+3",
  "Alt+4",
  "Alt+5",
  "Alt+6",
  "Alt+7",
  "Alt+8",
  "Alt+9",
  // Shell / overlay / inputExclusive chords
  "Ctrl+Shift+Enter",
  "Ctrl+Enter",
  "Ctrl+Space",
  "Ctrl+k",
  "Ctrl+p",
  "Ctrl+d",
  "Ctrl+D",
  "Ctrl+Shift+n",
  "Ctrl+Shift+N",
  "Meta+d",
];

function slugForFreshKey(freshKey: string): string {
  const slug = freshKey
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  if (slug.length > 0) return slug;
  const code = freshKey.codePointAt(0);
  return code === undefined ? "key" : `key_${code.toString(16)}`;
}

function buildDefaultBindings(): FreshModeBinding[] {
  const specs: string[] = [...CORE_KEY_SPECS, ...ALT_KEY_SPECS];
  // Printable ASCII characters (excluding space, bound as "Space") so the
  // interactive shell / launcher / inline editors can receive typing.
  for (let code = 0x21; code <= 0x7e; code += 1) {
    specs.push(String.fromCharCode(code));
  }

  const used = new Set<string>();
  const usedSuffixes = new Set<string>();
  const bindings: FreshModeBinding[] = [];
  for (const freshKey of specs) {
    if (used.has(freshKey)) continue;
    used.add(freshKey);
    const base = slugForFreshKey(freshKey);
    let suffix = base;
    let counter = 2;
    while (usedSuffixes.has(suffix)) {
      suffix = `${base}_${counter}`;
      counter += 1;
    }
    usedSuffixes.add(suffix);
    bindings.push({
      freshKey,
      event: freshKeyToTuiEvent(freshKey),
      suffix,
    });
  }
  return bindings;
}

/** Build a fresh copy of the default Fresh mode bindings. */
export function buildDefaultFreshBindings(): FreshModeBinding[] {
  return buildDefaultBindings();
}

/** Alias for `freshMouseClickToTuiEvent`. */
export const translateFreshMouseClick = freshMouseClickToTuiEvent;

/** Alias for `freshMouseScrollToTuiEvent`. */
export const translateFreshMouseScroll = freshMouseScrollToTuiEvent;

/**
 * Default Fresh mode bindings covering navigation, arrows, all printable ASCII
 * keys (shell/launcher/inline editing), Alt+ layout/demo shortcuts, function
 * keys and overlay controls.
 */
export const DEFAULT_FRESH_MODE_BINDINGS: readonly FreshModeBinding[] = buildDefaultBindings();
