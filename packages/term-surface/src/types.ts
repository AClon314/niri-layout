/**
 * Generic terminal surface contracts. Pure types only: no runtime globals,
 * runtime imports, or framework-specific dependencies.
 */

/** RGB color tuple in 0..255 channel space. */
export type TermRgb = readonly [number, number, number];

/** Text/cell style applied to terminal runs. */
export interface TermStyle {
  fg?: TermRgb;
  bg?: TermRgb;
  bold?: boolean;
  dim?: boolean;
  italic?: boolean;
  underline?: boolean;
  reverse?: boolean;
  strikethrough?: boolean;
  url?: string;
}

export interface TermRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface TermStyledRun {
  text: string;
  fg?: TermRgb;
  bg?: TermRgb;
  bold?: boolean;
  dim?: boolean;
  italic?: boolean;
  underline?: boolean;
  reverse?: boolean;
  strikethrough?: boolean;
  url?: string;
}

export interface TermFrame {
  cols: number;
  rows: number;
  lines: readonly (readonly TermStyledRun[])[];
  cursor?: { col: number; row: number; visible: boolean };
  dirtyRows?: readonly number[];
}

export type TermMouseButton = "left" | "middle" | "right" | "none";

export interface TermKeyEvent {
  type: "key";
  key: string;
  ctrl?: boolean;
  alt?: boolean;
  shift?: boolean;
  meta?: boolean;
  text?: string;
  /** Kitty/modifyOtherKeys key event phase (omitted = press). */
  eventType?: "press" | "repeat" | "release";
  /** Kitty alternate shifted key, when reported. */
  shiftedKey?: string;
  /** Kitty base layout key, when reported. */
  baseKey?: string;
}

export interface TermPointerEvent {
  type: "pointer";
  kind: "down" | "move" | "up" | "click" | "double-click" | "wheel";
  col: number;
  row: number;
  button?: TermMouseButton;
  deltaX?: number;
  deltaY?: number;
  ctrl?: boolean;
  alt?: boolean;
  shift?: boolean;
  meta?: boolean;
}

export interface TermTextEvent {
  type: "text";
  text: string;
}

export interface TermResizeEvent {
  type: "resize";
  cols: number;
  rows: number;
}

export interface TermFocusEvent {
  type: "focus";
  focused: boolean;
}

export type TermEvent =
  | TermKeyEvent
  | TermPointerEvent
  | TermTextEvent
  | TermResizeEvent
  | TermFocusEvent;

export interface TermCapabilities {
  pointer: "none" | "click" | "full";
  wheelModifiers?: boolean;
  truecolor?: boolean;
  graphics?: "none" | "halfblock" | "sixel" | "kitty";
}

/** Minimal host-mountable app contract. */
export interface TermSurfaceApp {
  render(): TermFrame;
  handleEvent(event: TermEvent): boolean | void;
  resize?(cols: number, rows: number): void;
  destroy?(): void;
}

/* ------------------------------------------------------------------------- */
/* Smooth consumer adoption aliases (Tui* names from the layout renderer).   */
/* ------------------------------------------------------------------------- */

export type TuiRgb = TermRgb;
export type TuiStyle = TermStyle;
export type TuiRect = TermRect;
export type TuiStyledRun = TermStyledRun;
export type TuiFrame = TermFrame;
export type TuiMouseButton = TermMouseButton;
export type TuiKeyEvent = TermKeyEvent;
export type TuiPointerEvent = TermPointerEvent;
export type TuiTextEvent = TermTextEvent;
export type TuiResizeEvent = TermResizeEvent;
export type TuiFocusEvent = TermFocusEvent;
export type TuiEvent = TermEvent;
export type TuiCapabilities = TermCapabilities;
