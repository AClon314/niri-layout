/**
 * Minimal structural types for the Fresh editor 0.5.13 plugin runtime.
 *
 * Kept local (no dependency on external Fresh packages) so this package stays
 * QuickJS/IIFE-friendly and zero-runtime-dependency. Shapes mirror
 * `/home/n/.config/fresh/types/fresh.d.ts` (EditorAPI / OverlayOptions /
 * TextPropertyEntry / hook payloads).
 */
import type { TermEvent, TermFrame, TermKeyEvent, TermSurfaceApp } from "../../types.ts";

type TuiEvent = TermEvent;
type TuiFrame = TermFrame;
type TuiKeyEvent = TermKeyEvent;

/** RGB color tuple accepted by Fresh overlay styles. */
export type FreshRgb = readonly [number, number, number];

/** Fresh overlay color: RGB tuple, theme key string, or null. */
export type FreshOverlayColor = FreshRgb | string | null;

/** Subset of Fresh `Partial<OverlayOptions>` used for virtual text styling. */
export interface FreshOverlayOptions {
  fg?: FreshOverlayColor;
  bg?: FreshOverlayColor;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strikethrough?: boolean;
  reversed?: boolean;
  extendToLineEnd?: boolean;
  fgOnCollisionOnly?: boolean;
  url?: string | null;
}

/** Inline overlay within a Fresh text entry. */
export interface FreshInlineOverlay {
  start: number;
  end: number;
  style: FreshOverlayOptions;
  properties?: Record<string, unknown>;
  unit?: "byte" | "char";
}

/** One styled segment of a Fresh `TextPropertyEntry.segments` list. */
export interface FreshStyledSegment {
  text: string;
  style?: FreshOverlayOptions;
  overlays?: FreshInlineOverlay[];
}

/** One span of virtual-buffer content (entries are concatenated verbatim). */
export interface FreshTextPropertyEntry {
  text: string;
  properties?: Record<string, unknown>;
  style?: FreshOverlayOptions;
  inlineOverlays?: FreshInlineOverlay[];
  padToChars?: number;
  truncateToChars?: number;
  segments?: FreshStyledSegment[];
  trailing?: FreshStyledSegment[];
}

/** Options for `editor.createVirtualBuffer`. */
export interface FreshCreateVirtualBufferOptions {
  name: string;
  mode?: string;
  readOnly?: boolean;
  showLineNumbers?: boolean;
  showCursors?: boolean;
  editingDisabled?: boolean;
  hiddenFromTabs?: boolean;
  background?: boolean;
  highlightCurrentLine?: boolean;
  scrollable?: boolean;
  entries?: FreshTextPropertyEntry[];
  splitId?: number;
  initialCursorLine?: number;
  indentationGuide?: boolean;
}

/** Result of `editor.createVirtualBuffer`. */
export interface FreshVirtualBufferResult {
  bufferId: number;
  splitId?: number | null;
}

/** Fresh viewport info (`editor.getViewport()`). */
export interface FreshViewportInfo {
  width: number;
  height: number;
  topLine?: number | null;
  leftColumn?: number;
  topByte?: number;
}

/** Terminal size in cells (`editor.getScreenSize()`). */
export interface FreshScreenSize {
  width: number;
  height: number;
}

/** Payload of `editor.on("mouse_click", ...)`. */
export interface FreshMouseClickEvent {
  column?: number;
  col?: number;
  row?: number;
  button?: string;
  modifiers?: string;
  content_x?: number;
  content_y?: number;
  buffer_id?: number | null;
  bufferId?: number | null;
  buffer_row?: number | null;
  bufferRow?: number | null;
  buffer_col?: number | null;
  bufferCol?: number | null;
}

/** Payload of `editor.on("mouse_scroll", ...)`. */
export interface FreshMouseScrollEvent {
  buffer_id?: number | null;
  bufferId?: number | null;
  buffer_row?: number | null;
  bufferRow?: number | null;
  buffer_col?: number | null;
  bufferCol?: number | null;
  col?: number;
  row?: number;
  column?: number;
  delta?: number;
  direction?: string;
  modifiers?: string;
  ctrl?: boolean;
  alt?: boolean;
  shift?: boolean;
  meta?: boolean;
}

/** Payload of `editor.on("resize", ...)`. */
export interface FreshResizeEvent {
  width?: number;
  height?: number;
  cols?: number;
  rows?: number;
}

/** Payload of `editor.on("buffer_closed", ...)`. */
export interface FreshBufferClosedEvent {
  buffer_id?: number | null;
  bufferId?: number | null;
}

/** Structural subset of Fresh `getEditor()` / `EditorAPI`. */
export interface FreshEditorLike {
  createVirtualBuffer(
    opts: FreshCreateVirtualBufferOptions,
  ): Promise<FreshVirtualBufferResult>;
  setVirtualBufferContent(
    bufferId: number,
    entriesArr: FreshTextPropertyEntry[],
  ): boolean;
  defineMode(
    name: string,
    bindingsArr: string[][],
    readOnly?: boolean,
    allowTextInput?: boolean,
    inheritNormalBindings?: boolean,
    holdKeys?: boolean,
  ): boolean;
  on(eventName: string, handlerName: string): void;
  off?(eventName: string, handlerName: string): void;
  getViewport?(): FreshViewportInfo | null;
  getScreenSize?(): FreshScreenSize | null | undefined;
  getActiveBufferId?(): number | null | undefined;
  setStatus?(message: string): void;
  registerCommand?(...args: any[]): unknown;
  closeBuffer?(bufferId: number, force?: boolean | null): boolean;
}

/** Fresh `registerHandler(name, fn)` bridge. */
export type FreshRegisterHandler = (name: string, fn: (...args: any[]) => unknown) => void;

/**
 * Host-agnostic app surface satisfied by `TuiLayoutHandle` and host apps.
 */
export interface TuiAppLike {
  render(): TuiFrame;
  dispatchEvent(event: TuiEvent): boolean | Promise<boolean>;
  resize(cols: number, rows: number): void;
  destroy?(): void;
}

/** Either a `dispatchEvent` host app or a minimal `TermSurfaceApp`. */
export type FreshAppLike = TuiAppLike | TermSurfaceApp;

/** One Fresh mode key binding and the TUI key event it dispatches. */
export interface FreshModeBinding {
  freshKey: string;
  event: TuiKeyEvent;
  suffix: string;
}

/** Optional double-click state shared across Fresh mouse clicks. */
export interface FreshClickTracker {
  lastKey: string;
  lastAt: number;
  now?: () => number;
  doubleClickMs?: number;
}

/** Size passed to a `createApp` factory. */
export interface FreshViewportSize {
  cols: number;
  rows: number;
}

/** Options for `mountTuiInFresh`. */
export interface FreshMountOptions {
  editor: FreshEditorLike;
  registerHandler: FreshRegisterHandler;
  app?: FreshAppLike;
  createApp?: (size: FreshViewportSize) => FreshAppLike;
  bufferName?: string;
  modeName?: string;
  handlerPrefix?: string;
  bindings?: ReadonlyArray<FreshModeBinding>;
  minCols?: number;
  minRows?: number;
  inheritNormalBindings?: boolean;
  now?: () => number;
  onClose?: () => void;
}

/** Handle returned by `mountTuiInFresh`. */
export interface FreshSessionHandle {
  readonly bufferId: number;
  readonly splitId?: number;
  refresh(): boolean;
  resize(cols: number, rows: number): void;
  dispatchEvent(event: TuiEvent): boolean | Promise<boolean>;
  getLineTexts(): readonly string[];
  isClosed(): boolean;
  destroy(): void;
}
