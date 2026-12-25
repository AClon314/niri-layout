/**
 * Layout document model (v0.1.0): a z-stack of layers, each layer a tree of Pipes.
 *
 * Design in one paragraph: a **Pipe** is a tab group and a scroll tunnel at
 * once. It sits on one axis (`flowAxis`) where its children flow — scrolling
 * when they overflow, or showing only the active tab when `flow: "tabs"` — and
 * fills the perpendicular axis. All children of a pipe are that group's tabs:
 * panes are stacked (each pane has its own bottom title bar) and a pipe with
 * more than one child (or a label/colour) shows a **group strip** at its
 * bottom for navigation. Want several groups in one column? Nest pipes.
 *
 * Everything is plain serializable data: no DOM nodes, functions, promises or
 * AbortSignals.
 */

import corePackage from "../package.json";
import {
  pickDocGlobalFields,
  sanitizeLayerAttributes,
  sanitizePaneRecord,
  sanitizePipeRecord,
} from "./schema.ts";

export {
  LAYOUT_GAP_TOKEN,
  isDefaultLengthValue,
  isGapValue,
  isMaxLengthValue,
} from "./schema.ts";

/**
 * Schema version of {@link LayoutDoc}. It is the package version (SemVer):
 * incompatible fields bump the major version; the greenfield project stays on
 * 0.1.0 for now. A single source of truth avoids drifting package vs schema.
 */
export const LAYOUT_VERSION: string = corePackage.version;

export type NodeId = string;
export type PaneId = NodeId;
export type PipeId = NodeId;
export type LayerId = string;

/** Which axis is free to flow (and scroll) inside a pipe. */
export type Axis = "x" | "y";

/** Which edge of a pipe hosts its tab strip. */
export type StripPosition = "bottom" | "top" | "left" | "right";

/**
 * Cap on a child's extent along its parent pipe's flow axis. A CSS length
 * (`"100%"`, `"100cqmin"`, `"100cqmax"`, `"320px"`, …). `"100%"` is relative to the
 * parent pipe's visible flow-axis extent; container units use the parent box;
 * viewport units (vw/vh/vmin/vmax) remain accepted.
 *
 * Empty/no-limit state is `null` on the optional pipe field (never `"none"` or
 * `""`): omitted/undefined inherits from the parent, `null` means unlimited,
 * and a CSS length string is an explicit cap (including `"100%"` to reset a
 * nested pipe to the default cap).
 */
export type MaxLength = string;

export const DEFAULT_MAX_LENGTH = "100%";

/**
 * Gap between siblings inside a pipe: a non-negative pixel number or a CSS
 * length token (`"8px"`, `"2cqmin"`, `"50%"`, `"1vw"`, …). The special
 * `"var(--layout-gap)"` token resolves to the layout root gap option
 * (density-aware in the DOM). `null` resets to the root default gap.
 */
export type GapValue = number | MaxLength;

/**
 * Minimum extent (along a pipe's flow axis) that each child must claim.
 * CSS length token or `null` (no minLength constraint; still bounded by the
 * node's own explicit minimum such as `minWidth`/`minHeight`/`minSize`).
 */
export type MinLength = MaxLength;
export const DEFAULT_MIN_LENGTH: MinLength | null = null;

/**
 * Default extent (along a pipe's flow axis) for children that do not specify
 * `size`. CSS length token, `"fit"` (intrinsic), or `"fill"` (share leftover).
 * Root pipes default to `"50%"` (sway-style half split).
 */
export type DefaultLength = MaxLength | "fit" | "fill";
export const DEFAULT_DEFAULT_LENGTH = "50%";

/** Splitter resize behavior; global to the document (no inheritance chain). */
export type ResizeMode = "extend" | "resize";
export const DEFAULT_RESIZE_MODE: ResizeMode = "extend";

/** What double-clicking a pane/pipe title does; global to the document. */
export type TitleDoubleClickAction = "niri" | "web" | "screen";
export const DEFAULT_TITLE_DOUBLE_CLICK: TitleDoubleClickAction = "niri";

/**
 * Global drag-out behavior: when a pane/pipe/tab is dragged outside the
 * layout root, `"pip"` (default, omitted) asks the host to pop the dragged
 * branch out as a Document Picture-in-Picture window; `"window" | "tab"`
 * select other surfaces; `"none"` disables drag-out pop-out and keeps the
 * in-layout detach/wrap behavior. Global, not inherited.
 */
export type DragOutPopoutAction = "none" | "pip" | "window" | "tab";
export const DEFAULT_DRAG_OUT_POPOUT: DragOutPopoutAction = "pip";

/**
 * Global drag backend preference: `"auto"` (default, omitted) selects the
 * environment default in the host; `"pointer"` / `"native"` force one backend.
 * Global document property, never inherited.
 */
export type DocDragBackend = "auto" | "pointer" | "native";
export const DEFAULT_DRAG_BACKEND: DocDragBackend = "auto";

export function isDocDragBackend(value: unknown): value is DocDragBackend {
  return value === "auto" || value === "pointer" || value === "native";
}

/** UI theme preference (`"auto"` follows host/browser preference). */
export type UiTheme = "auto" | "day" | "night" | "warm";
/** UI density preference (`"auto"` follows host/pointer preference). */
export type UiDensity = "auto" | "compact" | "default" | "touch";
/** Drag preview style preference. */
export type UiDragPreview = "label" | "element";
/** Shell editor preference (`"auto"` upgrades to the rich editor when available). */
export type UiShellEditor = "auto" | "plain";

/**
 * Host-facing UI preferences stored on the document. Every field is optional:
 * omitted fields resolve through {@link resolveUiPreferences} to defaults, and
 * only explicitly stored fields are serialized. Global document property,
 * never inherited by pipes or attached to nodes.
 */
export interface UiPreferences {
  theme?: UiTheme;
  density?: UiDensity;
  dragPreview?: UiDragPreview;
  shellEditor?: UiShellEditor;
  flush?: boolean;
  fullPage?: boolean;
}

/** Fully populated UI preferences after defaults are applied. */
export interface ResolvedUiPreferences {
  theme: UiTheme;
  density: UiDensity;
  dragPreview: UiDragPreview;
  shellEditor: UiShellEditor;
  flush: boolean;
  fullPage: boolean;
}

export const DEFAULT_UI_PREFERENCES: ResolvedUiPreferences = {
  theme: "auto",
  density: "auto",
  dragPreview: "label",
  shellEditor: "auto",
  flush: false,
  fullPage: false,
};

/** Stable storage/validation order of {@link UiPreferences} fields. */
export const UI_PREFERENCE_KEYS = [
  "theme",
  "density",
  "dragPreview",
  "shellEditor",
  "flush",
  "fullPage",
] as const;

export type UiPreferenceKey = (typeof UI_PREFERENCE_KEYS)[number];

export function isUiPreferenceKey(value: string): value is UiPreferenceKey {
  return (UI_PREFERENCE_KEYS as readonly string[]).includes(value);
}

export function isUiTheme(value: unknown): value is UiTheme {
  return value === "auto" || value === "day" || value === "night" || value === "warm";
}

export function isUiDensity(value: unknown): value is UiDensity {
  return value === "auto" || value === "compact" || value === "default" || value === "touch";
}

export function isUiDragPreview(value: unknown): value is UiDragPreview {
  return value === "label" || value === "element";
}

export function isUiShellEditor(value: unknown): value is UiShellEditor {
  return value === "auto" || value === "plain";
}

/** Reason a single UI preference value is invalid, or null when accepted. */
export function uiPreferenceValidationError(
  key: UiPreferenceKey,
  value: unknown,
): string | null {
  switch (key) {
    case "theme":
      return isUiTheme(value) ? null : 'expected "auto" | "day" | "night" | "warm"';
    case "density":
      return isUiDensity(value) ? null : 'expected "auto" | "compact" | "default" | "touch"';
    case "dragPreview":
      return isUiDragPreview(value) ? null : 'expected "label" | "element"';
    case "shellEditor":
      return isUiShellEditor(value) ? null : 'expected "auto" | "plain"';
    case "flush":
    case "fullPage":
      return typeof value === "boolean" ? null : "expected boolean";
  }
}

/** True when `value` is a valid value for the given UI preference key. */
export function isUiPreferenceValue(key: UiPreferenceKey, value: unknown): boolean {
  return uiPreferenceValidationError(key, value) === null;
}

/** Resolve document UI preferences with defaults; always returns a fresh object. */
export function resolveUiPreferences(doc: LayoutDoc): ResolvedUiPreferences {
  const ui = doc.ui;
  const source =
    typeof ui === "object" && ui !== null && !Array.isArray(ui)
      ? (ui as UiPreferences)
      : undefined;
  return {
    theme: isUiTheme(source?.theme) ? source.theme : DEFAULT_UI_PREFERENCES.theme,
    density: isUiDensity(source?.density) ? source.density : DEFAULT_UI_PREFERENCES.density,
    dragPreview: isUiDragPreview(source?.dragPreview)
      ? source.dragPreview
      : DEFAULT_UI_PREFERENCES.dragPreview,
    shellEditor: isUiShellEditor(source?.shellEditor)
      ? source.shellEditor
      : DEFAULT_UI_PREFERENCES.shellEditor,
    flush: typeof source?.flush === "boolean" ? source.flush : DEFAULT_UI_PREFERENCES.flush,
    fullPage:
      typeof source?.fullPage === "boolean" ? source.fullPage : DEFAULT_UI_PREFERENCES.fullPage,
  };
}

/**
 * Overlay `source`'s stored `ui` preferences onto `target` (used by undo/redo
 * so layout history never rolls back current UI preferences). Returns `target`
 * when already consistent, removes `ui` when source has none, and reuses
 * `source.ui`'s reference when present.
 */
export function preserveUiPreferences(target: LayoutDoc, source: LayoutDoc): LayoutDoc {
  const ui = source.ui;
  if (ui === undefined) {
    if (target.ui === undefined) return target;
    const next = { ...target };
    delete next.ui;
    return next;
  }
  if (target.ui === ui) return target;
  return { ...target, ui };
}

/**
 * Who receives an interaction (keyboard shortcut or pointer/touch gesture)
 * when several layers can consume the same input. Global document property,
 * never inherited by pipes. Order is highest priority first.
 * - `"layout"`: niri-layout handlers (shortcuts / drag-resize gestures).
 * - `"host"`: the host system/browser (browser back/forward, refresh, native
 *   controls); layout leaves the event unprevented.
 * - `"pane"`: the active pane's inner application (iframe/game/editor raw
 *   input; equivalent to exclusive mode).
 */
export type InputPriorityScope = "layout" | "host" | "pane";
export const INPUT_PRIORITY_SCOPES: readonly InputPriorityScope[] = [
  "layout",
  "host",
  "pane",
];

export interface InputPriority {
  /** Ordered shortcut consumers, highest priority first. */
  shortcuts: InputPriorityScope[];
  /** Ordered pointer/touch gesture consumers, highest priority first. */
  gestures: InputPriorityScope[];
}

/** Default: niri-layout wins shortcuts and gestures, then pane, then host. */
export const DEFAULT_INPUT_PRIORITY: InputPriority = {
  shortcuts: ["layout", "pane", "host"],
  gestures: ["layout", "pane", "host"],
};

export function isInputPriorityScope(value: unknown): value is InputPriorityScope {
  return value === "layout" || value === "host" || value === "pane";
}

function isPriorityOrder(value: unknown): value is InputPriorityScope[] {
  if (!Array.isArray(value) || value.length !== INPUT_PRIORITY_SCOPES.length) return false;
  const seen = new Set<string>();
  for (const item of value) {
    if (!isInputPriorityScope(item) || seen.has(item)) return false;
    seen.add(item);
  }
  return INPUT_PRIORITY_SCOPES.every((scope) => seen.has(scope));
}

export function isInputPriority(value: unknown): value is InputPriority {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  return isPriorityOrder(record.shortcuts) && isPriorityOrder(record.gestures);
}

export function sameInputPriority(
  a: unknown,
  b: unknown = DEFAULT_INPUT_PRIORITY,
): boolean {
  if (!isInputPriority(a) || !isInputPriority(b)) return false;
  return (
    a.shortcuts.length === b.shortcuts.length &&
    a.gestures.length === b.gestures.length &&
    a.shortcuts.every((scope, index) => scope === b.shortcuts[index]) &&
    a.gestures.every((scope, index) => scope === b.gestures[index])
  );
}

/** Clone a valid input priority or return a fresh default copy. */
export function resolveInputPriority(doc: LayoutDoc): InputPriority {
  const value = doc.inputPriority;
  if (isInputPriority(value)) {
    return {
      shortcuts: [...value.shortcuts],
      gestures: [...value.gestures],
    };
  }
  return {
    shortcuts: [...DEFAULT_INPUT_PRIORITY.shortcuts],
    gestures: [...DEFAULT_INPUT_PRIORITY.gestures],
  };
}

/** Highest-priority consumer for a channel ("shortcuts" or "gestures"). */
export function resolveInputPriorityWinner(
  doc: LayoutDoc,
  channel: keyof InputPriority,
): InputPriorityScope {
  return resolveInputPriority(doc)[channel][0] ?? "layout";
}

/** True when `scope` ranks above every listed competitor for `channel`. */
export function inputPriorityPrefers(
  doc: LayoutDoc,
  channel: keyof InputPriority,
  scope: InputPriorityScope,
  competitor: InputPriorityScope,
): boolean {
  const order = resolveInputPriority(doc)[channel];
  const a = order.indexOf(scope);
  const b = order.indexOf(competitor);
  return a >= 0 && b >= 0 && a < b;
}

/**
 * Global visual layout mode for tab strips. `false` (default, omitted): every
 * multi-child pipe (and horizontal root) shows its own strip. `true`: only the
 * layer root renders a strip; nested group pipes hide their strips to avoid
 * stacked tab bars, and nested tabs are managed from the settings tabs tree.
 * Document-wide, not inherited.
 */
export type SingleTabsBarMode = boolean;
export const DEFAULT_SINGLE_TABS_BAR = false;

/** Max gap between two clicks to count as a double-click (ms). */
export const DEFAULT_DOUBLE_CLICK_INTERVAL = 200;
export type DurationMs = number;

/** Hold duration for long-press gestures (mouse / touch / pen), in ms. */
export const DEFAULT_LONG_PRESS_DURATION = 500;

/** Default host pane type inherited by pipes when `newPaneType` is unset/null. */
export const DEFAULT_NEW_PANE_TYPE = "shell";

/** Default inherited pipe behavior for auto-closing empty pop-out carriers. */
export const DEFAULT_AUTO_CLOSE_EMPTY = true;

/**
 * How a node claims space along its parent's `flowAxis`:
 * - `number` 固定像素
 * - `"fit"` 内容自适应（pane 由内容测量，pipe 由子节点累加）
 * - `"fill"` 平分父 pipe 的剩余空间
 */
export type Size = number | "fit" | "fill";

/**
 * Size on the axis perpendicular to the parent pipe's `flowAxis`.
 * - `number`: fixed pixels
 * - `"fit"`: intrinsic extent (pane measurement / pipe children)
 * - `"fill"`: fill the parent's visible cross extent
 * - CSS length (`"100cqmin"`, `"100%"`, `"240px"`, …): resolved against the
 *   parent pipe's visible box (`%` = parent cross extent).
 * Omitted panes default to `"100cqmin"` under horizontal pipes (full height in
 * normal landscape layouts, min-dimension in portrait) and `"fill"` under
 * vertical pipes; omitted pipes default to `"100cqmin"`.
 */
export type CrossSize = Size | MaxLength;
export const DEFAULT_CROSS_SIZE = "100cqmin";

/** A tile / tab. `size` applies along the owner pipe's flow axis. */
export interface Pane {
  kind: "pane";
  id: PaneId;
  title?: string;
  /**
   * Host-defined renderer/content kind (opaque to core). The demo uses it for
   * graph/code/iframe/shell/blank instead of inferring from the title text.
   */
  paneType?: string;
  minWidth?: number;
  minHeight?: number;
  size?: Size;
  /** Extent perpendicular to the parent pipe's flow axis (`undefined` = default `"100cqmin"`/`"fill"`). */
  crossSize?: CrossSize;
}

/**
 * A tab group AND a scroll tunnel.
 *
 * - `children` are the group's tabs (panes and/or nested pipes).
 * - `flowAxis` is the axis children flow along; the other axis is filled.
 * - `label` / `color` are the group's identity (shown on its strip).
 * - A strip is shown when the group has >1 child or a label/colour; the root
 *   pipe of a layer never shows one (the layer is the window).
 */
export interface Pipe {
  kind: "pipe";
  id: PipeId;
  flowAxis: Axis;
  children: NodeId[];
  /** Extent along the *parent* pipe's flow axis. */
  size?: Size;
  /** Extent perpendicular to the parent pipe's flow axis (default axis-derived). */
  crossSize?: CrossSize;
  /**
   * Inherited pipe trait. Omitted = inherit from the nearest ancestor pipe
   * (`"scroll"` at a layer root); `null` = reset to the schema default
   * `"scroll"`, stopping inheritance; explicit value overrides descendants.
   */
  flow?: "scroll" | "tabs" | null;
  minSize?: number;
  /**
   * Tab-group name (`pipeName`). Always present and non-empty on documents
   * produced by `createLayout` / commands / `repair`; layer roots default to
   * `"niri"` (or `"niri N"` when several layers share the default) and nested
   * groups default to `"Group N"`. Rendered as the clickable label button on
   * the group strip (settings tab).
   */
  label?: string;
  /** Tab-group colour token (raised as `--group-color` on the strip). */
  color?: string;
  /**
   * Gap between this pipe's children along its flow axis: pixel number or CSS
   * length token (including `"var(--layout-gap)"`). Inherited when omitted;
   * `null` resets to the root layout gap (`--layout-gap` / `LayoutOptions.gap`).
   * Pane/pipe spacing uses one unified model: every sibling pair inside a pipe
   * gets this gap.
   */
  gap?: GapValue | null;
  /**
   * Which edge hosts the group strip. Inherited when omitted; `null` resets to
   * `"bottom"`. Independent of `flowAxis`: a vertical pipe can host a
   * left/right strip, a horizontal pipe a top/bottom strip.
   */
  stripPosition?: StripPosition | null;
  /**
   * Maximum extent (along this pipe's `flowAxis`) that each child may claim,
   * expressed as a CSS length (`"100%"` relative to this pipe's visible inner
   * flow extent, container units like `"100cqmin"`, or viewport units like `"100vw"`).
   * Inherited pipe trait: omitted = inherit, `null` = no limit (unlimited),
   * explicit CSS length = override (use `"100%"` to reset to the default cap).
   */
  maxLength?: MaxLength | null;
  /**
   * Default child extent along this pipe's flow axis when a child omits
   * `size`. Inherited trait: omitted = inherit, `null` = reset to the schema
   * default `"50%"`, explicit CSS length / `"fit"` / `"fill"` overrides.
   */
  defaultLength?: DefaultLength | null;
  /**
   * Minimum child extent along this pipe's flow axis (hard lower bound for
   * explicit sizes/defaultLength too). Inherited: omitted = inherit, `null` =
   * no minLength limit, explicit CSS length overrides.
   */
  minLength?: MinLength | null;
  /**
   * Host-defined `paneType` used when a caller creates a new pane/tab without
   * specifying an explicit kind. Inherited pipe trait: omitted = inherit,
   * `null` = reset to the schema default (`"shell"`), explicit = override.
   * Empty string is not a valid "no value" — use `null`.
   */
  newPaneType?: string | null;
  /**
   * Auto-close standalone pop-out carrier layers once they no longer contain
   * any pane/pipe children. Inherited pipe trait: omitted = inherit, `null` =
   * reset to the schema default (`true`), explicit boolean overrides.
   */
  autoCloseEmpty?: boolean | null;
}

export type LayoutNode = Pipe | Pane;

/** World-space position of a layer on the infinite canvas (default 0,0). */
export interface LayerWorld {
  x: number;
  y: number;
}

/** Layer pointer routing; `"none"` locks the layer for pointer-through input. */
export type LayerPointerEvents = "auto" | "none";

/** Window display state: omitted = normal, `"maximized"` fills viewport, `"minimized"` hidden. */
export type LayerWindowState = "minimized" | "maximized";

/**
 * Window geometry of a first-class window layer. `width`/`height` are the
 * restored frame size in world pixels; position remains `Layer.world`.
 * Omitting `Layer.window` keeps the layer as a full-canvas/viewport layer.
 */
export interface LayerWindow {
  /** Normal (restored) window frame width in world px, positive finite. */
  width: number;
  /** Normal (restored) window frame height in world px, positive finite. */
  height: number;
  /** Omitted = normal. `"maximized"` fills the viewport; `"minimized"` is hidden. */
  state?: LayerWindowState;
}

export const DEFAULT_LAYER_OPACITY = 1;
export const DEFAULT_LAYER_POINTER_EVENTS: LayerPointerEvents = "auto";

/** One niri workspace instance in the z stack (array order = bottom → top). */
export interface Layer {
  id: LayerId;
  /** Root pipe of this layer; always a Pipe. */
  rootId: PipeId;
  /** Focus inside this layer (may differ from other layers). */
  activePaneId: PaneId | null;
  /**
   * Whether the layer participates in the main layout stack. Omitted = true.
   * Hidden layers stay mounted (preserving scroll/editor/iframe state) but are
   * inert, hidden from accessibility/hit-testing and skipped by focus/nav.
   * Orthogonal to `detached` (pop-out placement).
   */
  visible?: boolean;
  /**
   * True while the layer lives in a pop-out surface (window / tab / PiP).
   * The main renderer hides detached layers; the pop-out renders only its own.
   */
  detached?: boolean;
  /** Human-readable layer name (trimmed non-empty); omitted = display id. */
  name?: string;
  /** Layer opacity in 0..1 (omitted = 1). */
  opacity?: number;
  /**
   * Pointer routing mode (omitted = "auto"). `"none"` makes the layer
   * pointer-through / locked: it receives no input and is not interactive.
   */
  pointerEvents?: LayerPointerEvents;
  /** World-space frame origin on the infinite canvas (omitted = 0,0). */
  world?: LayerWorld;
  /**
   * Present when the layer is a window layer: normal frame size in world px
   * plus optional minimized/maximized state. Omitted = full viewport layer.
   */
  window?: LayerWindow;
}

/** True for a finite opacity in [0, 1]. */
export function isLayerOpacity(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 1;
}

export function isLayerPointerEvents(value: unknown): value is LayerPointerEvents {
  return value === "auto" || value === "none";
}

/** True for a trimmed non-empty layer name string. */
export function isLayerName(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

/**
 * Strict LayerWorld validation: plain object containing only finite `x`/`y`
 * numbers (no extra keys, no prototype-pollution keys, no inherited values).
 */
export function isLayerWorld(value: unknown): value is LayerWorld {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) return false;
  const record = value as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    if (key !== "x" && key !== "y") return false;
  }
  if (
    !Object.prototype.hasOwnProperty.call(record, "x") ||
    !Object.prototype.hasOwnProperty.call(record, "y")
  ) {
    return false;
  }
  return (
    typeof record.x === "number" &&
    Number.isFinite(record.x) &&
    typeof record.y === "number" &&
    Number.isFinite(record.y)
  );
}

/**
 * Strict LayerWindow validation: plain object with only `width`/`height`
 * (positive finite numbers) and optional `state` (`"minimized" | "maximized"`),
 * no extra keys, no prototype-pollution keys and no inherited values.
 */
export function isLayerWindow(value: unknown): value is LayerWindow {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) return false;
  const record = value as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    if (key !== "width" && key !== "height" && key !== "state") return false;
  }
  if (
    !Object.prototype.hasOwnProperty.call(record, "width") ||
    !Object.prototype.hasOwnProperty.call(record, "height")
  ) {
    return false;
  }
  if (
    typeof record.width !== "number" ||
    !Number.isFinite(record.width) ||
    record.width <= 0 ||
    typeof record.height !== "number" ||
    !Number.isFinite(record.height) ||
    record.height <= 0
  ) {
    return false;
  }
  if (Object.prototype.hasOwnProperty.call(record, "state")) {
    return record.state === "minimized" || record.state === "maximized";
  }
  return true;
}

/** Resolve layer window; returns a fresh copy or `null` for omitted/invalid. */
export function resolveLayerWindow(layer: Pick<Layer, "window">): LayerWindow | null {
  const value = layer?.window;
  if (!isLayerWindow(value)) return null;
  return value.state === undefined
    ? { width: value.width, height: value.height }
    : { width: value.width, height: value.height, state: value.state };
}

/** True when the layer has a valid window in the minimized state. */
export function isLayerWindowMinimized(layer: Pick<Layer, "window">): boolean {
  const value = layer?.window;
  return isLayerWindow(value) && value.state === "minimized";
}

/** True when the layer has a valid window in the maximized state. */
export function isLayerWindowMaximized(layer: Pick<Layer, "window">): boolean {
  const value = layer?.window;
  return isLayerWindow(value) && value.state === "maximized";
}

/** Resolve layer opacity with default 1 for omitted/invalid values. */
export function resolveLayerOpacity(layer: Pick<Layer, "opacity">): number {
  const value = layer?.opacity;
  return isLayerOpacity(value) ? value : DEFAULT_LAYER_OPACITY;
}

/** Resolve layer pointer mode with default `"auto"`. */
export function resolveLayerPointerEvents(
  layer: Pick<Layer, "pointerEvents">,
): LayerPointerEvents {
  return layer?.pointerEvents === "none" ? "none" : DEFAULT_LAYER_POINTER_EVENTS;
}

/** Resolve layer world origin; always returns a fresh object with finite x/y. */
export function resolveLayerWorld(layer: Pick<Layer, "world">): LayerWorld {
  const world = layer?.world;
  if (typeof world !== "object" || world === null) return { x: 0, y: 0 };
  const x =
    typeof world.x === "number" && Number.isFinite(world.x) ? world.x : 0;
  const y =
    typeof world.y === "number" && Number.isFinite(world.y) ? world.y : 0;
  return { x, y };
}

/** True unless a layer is explicitly hidden from the main layout stack. */
export function isLayerVisible(layer: Layer): boolean {
  return layer.visible !== false;
}

/**
 * A layer that is visible in the main stack, not detached and not a minimized
 * window. Minimized windows are excluded from canvas bounds, focus and active.
 */
export function isLayerLive(layer: Layer): boolean {
  return isLayerVisible(layer) && layer.detached !== true && !isLayerWindowMinimized(layer);
}

/** A live layer whose pointerEvents is not `"none"` (can receive input). */
export function isLayerInteractive(layer: Layer): boolean {
  return isLayerLive(layer) && resolveLayerPointerEvents(layer) !== "none";
}

/**
 * Resolve a valid interactive live active layer id: keep `preferred` when it
 * names an interactive live layer, otherwise pick the topmost interactive live
 * layer. Malformed input with no interactive layer falls back to the topmost
 * live layer, or `preferred`/last layer.
 */
export function interactiveActiveLayerId(
  layers: readonly Layer[],
  preferred: LayerId,
): LayerId {
  const current = layers.find((layer) => layer.id === preferred);
  if (current && isLayerInteractive(current)) return preferred;
  for (let index = layers.length - 1; index >= 0; index -= 1) {
    const layer = layers[index];
    if (layer && isLayerInteractive(layer)) return layer.id;
  }
  for (let index = layers.length - 1; index >= 0; index -= 1) {
    const layer = layers[index];
    if (layer && isLayerLive(layer)) return layer.id;
  }
  return preferred || layers.at(-1)?.id || "";
}

/**
 * Historical name kept for compatibility: active-layer resolution now always
 * targets an interactive live layer (pointerEvents none layers never win).
 */
export function liveActiveLayerId(
  layers: readonly Layer[],
  preferred: LayerId,
): LayerId {
  return interactiveActiveLayerId(layers, preferred);
}

/**
 * Make sure a document has at least one interactive live layer. When every
 * live layer is pointer-through, the topmost one loses `pointerEvents`. When
 * every layer is hidden/detached/minimized, the topmost layer loses
 * `visible`/`detached`/`pointerEvents` and a minimized window state becomes
 * normal (preserving valid `width`/`height`). Mutates copies produced by
 * construction/repair only.
 */
export function ensureInteractiveLiveLayer(layers: Layer[]): void {
  if (layers.some(isLayerInteractive)) return;
  for (let index = layers.length - 1; index >= 0; index -= 1) {
    const layer = layers[index];
    if (!layer || !isLayerLive(layer)) continue;
    const next: Layer = { ...layer };
    delete next.pointerEvents;
    layers[index] = next;
    if (isLayerInteractive(next)) return;
  }
  for (let index = layers.length - 1; index >= 0; index -= 1) {
    const layer = layers[index];
    if (!layer) continue;
    const next: Layer = { ...layer };
    delete next.visible;
    delete next.detached;
    delete next.pointerEvents;
    if (isLayerWindow(next.window) && next.window.state === "minimized") {
      next.window = { width: next.window.width, height: next.window.height };
    }
    layers[index] = next;
    if (isLayerInteractive(next)) return;
  }
}

/** Historical alias ensuring the upgraded interactive live-layer invariant. */
export function ensureLiveLayer(layers: Layer[]): void {
  ensureInteractiveLiveLayer(layers);
}

/** The complete serializable layout state. */
export interface LayoutDoc {
  version: typeof LAYOUT_VERSION;
  /**
   * Global splitter resize behavior for the whole layout:
   * `"extend"` (default, omitted): only the previous sibling changes;
   * `"resize"`: both adjacent siblings change keeping their sum constant.
   * Global document property — not per pipe, not inherited.
   */
  resizeMode?: ResizeMode;
  /**
   * Global title double-click action: `"niri"` (default Full niri; root pipe
   * falls back to native fullscreen), `"web"` (Web fill), or `"screen"`
   * (native Fullscreen API + Full niri for non-root nodes). Not inherited.
   */
  titleDoubleClick?: TitleDoubleClickAction;
  /** Global single tabs bar toggle (default false / omitted). */
  singleTabsBar?: boolean;
  /** Global double-click max interval in ms (default 500 / omitted). */
  doubleClickInterval?: number;
  /** Global long-press duration in ms for mouse/touch/pen (default 500 / omitted). */
  longPressDuration?: number;
  /** Global drag-out surface choice (default `"pip"` / omitted = PiP). */
  dragOutPopout?: DragOutPopoutAction;
  /** Global drag backend preference (default `"auto"` / omitted). */
  dragBackend?: DocDragBackend;
  /** Global input routing priority for shortcuts and gestures (not inherited). */
  inputPriority?: InputPriority;
  /** Global UI preferences (only explicitly set fields are stored). */
  ui?: UiPreferences;
  /** Bottom to top (last one is on top). */
  layers: Layer[];
  /** Every node in every layer, keyed by id (panes included). */
  nodes: Record<NodeId, LayoutNode>;
  /** Which layer receives input. */
  activeLayerId: LayerId;
}

// --- construction input ---------------------------------------------------

export interface PaneInput {
  kind?: "pane";
  id: PaneId;
  title?: string;
  paneType?: string;
  minWidth?: number;
  minHeight?: number;
  size?: Size;
  crossSize?: CrossSize;
}

export interface PipeInput {
  kind: "pipe";
  id?: PipeId;
  flowAxis: Axis;
  flow?: "scroll" | "tabs" | null;
  size?: Size;
  crossSize?: CrossSize;
  minSize?: number;
  label?: string;
  color?: string;
  gap?: GapValue | null;
  stripPosition?: StripPosition | null;
  maxLength?: MaxLength | null;
  defaultLength?: DefaultLength | null;
  minLength?: MinLength | null;
  newPaneType?: string | null;
  autoCloseEmpty?: boolean | null;
  children?: NodeInput[];
}

export type NodeInput = PaneInput | PipeInput;

export interface LayerInput {
  id?: LayerId;
  root: PipeInput;
  activePaneId?: PaneId | null;
  /** Omitted = true; false hides the layer in the main stack. */
  visible?: boolean | undefined;
  detached?: boolean | undefined;
  /** Omitted/empty = display id. */
  name?: string | undefined;
  /** Omitted/1 = default opacity. */
  opacity?: number | undefined;
  /** Omitted/"auto" = default pointer routing. */
  pointerEvents?: LayerPointerEvents | undefined;
  /** Omitted/(0,0) = default world origin. */
  world?: LayerWorld | undefined;
  /** Omitted = full viewport layer; otherwise window frame size/state. */
  window?: LayerWindow | undefined;
}

export interface CreateLayoutInput {
  /** Global splitter resize mode (default `"extend"`). */
  resizeMode?: ResizeMode;
  /** Global title double-click action (default `"niri"`). */
  titleDoubleClick?: TitleDoubleClickAction;
  /** Global single tabs bar (default false). */
  singleTabsBar?: boolean;
  /** Global double-click interval in ms (default 500). */
  doubleClickInterval?: number;
  /** Global long-press duration in ms (default 500). */
  longPressDuration?: number;
  /** Global drag-out surface choice (default `"pip"`). */
  dragOutPopout?: DragOutPopoutAction;
  /** Global drag backend preference (default `"auto"`). */
  dragBackend?: DocDragBackend;
  /** Global input routing priority for shortcuts and gestures. */
  inputPriority?: InputPriority;
  /** Global UI preferences (only valid explicitly provided fields are stored). */
  ui?: UiPreferences;
  layers?: LayerInput[];
  /** Panes referenced by id that you do not want to declare inline. */
  panes?: Record<PaneId, PaneInput>;
  activeLayerId?: LayerId;
}

// --- factories ------------------------------------------------------------

let idCounter = 0;

/** Monotonic id generator. Stable within a session; collisions are the host's problem. */
export function nextId(prefix = "n"): string {
  idCounter += 1;
  return `${prefix}${idCounter.toString(36)}`;
}

/** Reset the internal counter. Intended for deterministic tests only. */
export function resetIdCounter(value = 0): void {
  idCounter = value;
}

export function createPane(input: PaneInput): Pane {
  return sanitizePaneRecord(input as unknown as Record<string, unknown>, input.id);
}

export function createPipe(input: {
  id?: PipeId;
  flowAxis: Axis;
  flow?: "scroll" | "tabs" | null;
  size?: Size;
  crossSize?: CrossSize;
  minSize?: number;
  label?: string;
  color?: string;
  gap?: GapValue | null;
  stripPosition?: StripPosition | null;
  maxLength?: MaxLength | null;
  defaultLength?: DefaultLength | null;
  minLength?: MinLength | null;
  newPaneType?: string | null;
  autoCloseEmpty?: boolean | null;
  children?: NodeId[];
}): Pipe {
  const pipe = sanitizePipeRecord(
    {
      ...input,
      id: input.id ?? nextId("pipe"),
      children: input.children ?? [],
    } as unknown as Record<string, unknown>,
    input.id ?? "pipe",
  );
  // createPipe historically carries an explicitly supplied string label,
  // including "" (validation/repair normalize empty names separately).
  if (typeof input.label === "string") pipe.label = input.label;
  return pipe;
}

/**
 * Allocate the next unused default tab-group name (`Group 1`, `Group 2`, …).
 * Scans the given nodes for already-used names, so it is deterministic.
 */
export function nextPipeLabel(nodes: Record<NodeId, LayoutNode>): string {
  const used = new Set<string>();
  let max = 0;
  for (const node of Object.values(nodes)) {
    if (node.kind !== "pipe" || !node.label) continue;
    used.add(node.label);
    const match = /^Group (\d+)$/.exec(node.label);
    if (match) max = Math.max(max, Number(match[1]));
  }
  let n = max + 1;
  let label = `Group ${n}`;
  while (used.has(label)) {
    n += 1;
    label = `Group ${n}`;
  }
  return label;
}

/**
 * Default `pipeName` for a layer root: `"niri"` (first root), then `"niri 2"`,
 * `"niri 3"`, … when several layers need an automatic root name at once.
 */
export function nextRootPipeLabel(
  nodes: Record<NodeId, LayoutNode>,
  excludeId?: NodeId,
): string {
  const used = new Set<string>();
  for (const [id, node] of Object.entries(nodes)) {
    if (id === excludeId) continue;
    if (node.kind !== "pipe" || !node.label) continue;
    used.add(node.label);
  }
  if (!used.has("niri")) return "niri";
  let n = 2;
  while (used.has(`niri ${n}`)) n += 1;
  return `niri ${n}`;
}

export function emptyLayout(): LayoutDoc {
  const rootId = nextId("pipe");
  return {
    version: LAYOUT_VERSION,
    layers: [{ id: "layer1", rootId, activePaneId: null }],
    nodes: { [rootId]: createPipe({ id: rootId, flowAxis: "x", label: "niri" }) },
    activeLayerId: "layer1",
  };
}

/**
 * Build a document from the ergonomic nested input, flattening everything into
 * `nodes`. Never throws: unknown references are dropped, duplicate placements
 * removed, and `activePaneId` repaired.
 */
export function createLayout(input: CreateLayoutInput = {}): LayoutDoc {
  const nodes: Record<NodeId, LayoutNode> = {};
  const placed = new Set<NodeId>();
  const unlabelledPipes: NodeId[] = [];
  const layerRoots = new Set<NodeId>();

  for (const [id, paneInput] of Object.entries(input.panes ?? {})) {
    const pane = createPane({ ...paneInput, id: paneInput.id || id });
    nodes[pane.id] = pane;
  }

  const buildNode = (input: NodeInput): NodeId | null => {
    if (input.kind === "pane" || input.kind === undefined) {
      const paneInput = input as PaneInput;
      const id = paneInput.id || nextId("p");
      const pane = createPane({ ...paneInput, id });
      nodes[pane.id] = pane;
      return pane.id;
    }
    const node = input as PipeInput;
    const pipe = sanitizePipeRecord(
      node as unknown as Record<string, unknown>,
      node.id ?? nextId("pipe"),
    );
    nodes[pipe.id] = pipe;
    if (pipe.label === undefined) unlabelledPipes.push(pipe.id);
    for (const child of node.children ?? []) {
      const childId = buildNode(child);
      if (!childId) continue;
      if (placed.has(childId) && nodes[childId]?.kind === "pane") continue;
      placed.add(childId);
      pipe.children.push(childId);
    }
    return pipe.id;
  };

  const layers: Layer[] = [];
  const layerInputs =
    input.layers && input.layers.length > 0
      ? input.layers
      : [{ root: { kind: "pipe", flowAxis: "x", children: [] } as PipeInput }];
  for (const layerInput of layerInputs) {
    const rootId = buildNode(layerInput.root) ?? nextId("pipe");
    layerRoots.add(rootId);
    const layerId = layerInput.id || nextId("layer");
    const requested = layerInput.activePaneId ?? null;
    const active =
      requested && nodes[requested]?.kind === "pane"
        ? requested
        : firstPaneInSubtree({ version: LAYOUT_VERSION, layers: [], nodes, activeLayerId: "" }, rootId);
    const layer = sanitizeLayerAttributes(
      { id: layerId, rootId, activePaneId: active },
      layerInput as unknown as Record<string, unknown>,
    );
    layers.push(layer);
  }

  // Every pipe gets a tab-group name; explicit labels win. Layer roots default
  // to "niri" ("niri 2" on extra layers); nested groups to "Group N".
  for (const pipeId of unlabelledPipes) {
    if (!layerRoots.has(pipeId)) continue;
    const pipe = nodes[pipeId];
    if (pipe && pipe.kind === "pipe") pipe.label = nextRootPipeLabel(nodes);
  }
  for (const pipeId of unlabelledPipes) {
    if (layerRoots.has(pipeId)) continue;
    const pipe = nodes[pipeId];
    if (pipe && pipe.kind === "pipe") pipe.label = nextPipeLabel(nodes);
  }

  ensureInteractiveLiveLayer(layers);
  const preferred = input.activeLayerId;
  const requestedActive =
    preferred && layers.some((layer) => layer.id === preferred)
      ? preferred
      : (layers.at(-1)?.id ?? "layer1");
  const activeLayerId = interactiveActiveLayerId(layers, requestedActive);

  return {
    version: LAYOUT_VERSION,
    ...pickDocGlobalFields(input, "create"),
    layers,
    nodes,
    activeLayerId,
  };
}

// --- queries --------------------------------------------------------------

export function getNode(doc: LayoutDoc, id: NodeId | null | undefined): LayoutNode | null {
  if (!id) return null;
  return doc.nodes[id] ?? null;
}

export function getPane(doc: LayoutDoc, id: NodeId | null | undefined): Pane | null {
  const node = getNode(doc, id);
  return node?.kind === "pane" ? node : null;
}

export function getPipe(doc: LayoutDoc, id: NodeId | null | undefined): Pipe | null {
  const node = getNode(doc, id);
  return node?.kind === "pipe" ? node : null;
}

export function getLayer(doc: LayoutDoc, id: LayerId | null | undefined): Layer | null {
  if (!id) return null;
  return doc.layers.find((layer) => layer.id === id) ?? null;
}

export function activeLayer(doc: LayoutDoc): Layer | null {
  return getLayer(doc, doc.activeLayerId) ?? doc.layers.at(-1) ?? null;
}

/** Active pane of the active layer (what a host usually shows in a URL). */
export function activePaneId(doc: LayoutDoc): PaneId | null {
  return activeLayer(doc)?.activePaneId ?? null;
}

/** Whether a node id is a layer's root pipe. */
export function isRootPipe(doc: LayoutDoc, nodeId: NodeId): boolean {
  return doc.layers.some((layer) => layer.rootId === nodeId);
}

/** Layer owning a root pipe, or `null`. */
export function layerOfRootPipe(doc: LayoutDoc, pipeId: NodeId): Layer | null {
  return doc.layers.find((layer) => layer.rootId === pipeId) ?? null;
}

/** Resolved, inherited attributes of a pipe. Never stored on the node. */
export interface PipeTraits {
  flow: "scroll" | "tabs";
  /** Effective gap token, or `null` to use the layout root default gap. */
  gap: GapValue | null;
  /** Effective tab-strip edge. */
  stripPosition: StripPosition;
  /** Effective child max-length CSS token; `null` means unlimited. */
  maxLength: MaxLength | null;
  /** Effective default child length when a child omits `size`. */
  defaultLength: DefaultLength;
  /** Effective hard child minimum CSS token; `null` = no minLength floor. */
  minLength: MinLength | null;
  /** Host paneType used for new panes/tabs created without explicit kind. */
  newPaneType: string;
  /** Whether empty standalone pop-out carrier layers auto-close. */
  autoCloseEmpty: boolean;
}

export interface LayoutIndex {
  parents: Map<NodeId, NodeId>;
  positions: Map<NodeId, { parentId: NodeId; index: number }>;
  layerOf: Map<NodeId, Layer>;
  layerNodes: Map<LayerId, NodeId[]>;
  layerPanes: Map<LayerId, PaneId[]>;
  firstPane: Map<NodeId, PaneId | null>;
  tin: Map<NodeId, number>;
  tout: Map<NodeId, number>;
}

interface TraitCache {
  resolved: Map<NodeId, PipeTraits>;
}

const treeIndexes = new WeakMap<LayoutDoc, LayoutIndex>();
const traitCaches = new WeakMap<LayoutDoc, TraitCache>();
const DEFAULT_PIPE_TRAITS: PipeTraits = {
  flow: "scroll",
  gap: null,
  stripPosition: "bottom",
  maxLength: DEFAULT_MAX_LENGTH,
  defaultLength: DEFAULT_DEFAULT_LENGTH,
  minLength: DEFAULT_MIN_LENGTH,
  newPaneType: DEFAULT_NEW_PANE_TYPE,
  autoCloseEmpty: DEFAULT_AUTO_CLOSE_EMPTY,
};

/** Schema/root default pipe traits (useful for root parent previews). */
export function defaultPipeTraits(): PipeTraits {
  return { ...DEFAULT_PIPE_TRAITS };
}

/**
 * Resolved traits of a pipe's nearest parent (what an omitted non-root field
 * would inherit), or `null` for a root pipe.
 */
export function resolveParentPipeTraits(doc: LayoutDoc, pipeId: NodeId): PipeTraits | null {
  const parent = parentOf(doc, pipeId);
  return parent ? resolvePipeTraits(doc, parent) : null;
}

/** Global splitter resize mode of a document (default `"extend"`). */
export function resolveResizeMode(doc: LayoutDoc): ResizeMode {
  return doc.resizeMode === "resize" ? "resize" : DEFAULT_RESIZE_MODE;
}

/** Global title double-click action of a document (default `"niri"`). */
export function resolveTitleDoubleClick(doc: LayoutDoc): TitleDoubleClickAction {
  return doc.titleDoubleClick === "web" || doc.titleDoubleClick === "screen"
    ? doc.titleDoubleClick
    : DEFAULT_TITLE_DOUBLE_CLICK;
}

/** Global single tabs bar mode of a document (default `false`). */
export function resolveSingleTabsBar(doc: LayoutDoc): boolean {
  return doc.singleTabsBar === true;
}

/** Global max double-click interval (ms), default 500. */
export function resolveDoubleClickInterval(doc: LayoutDoc): number {
  const value = doc.doubleClickInterval;
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? value
    : DEFAULT_DOUBLE_CLICK_INTERVAL;
}

/** Global drag-out surface choice (default `"pip"`). `"none"` disables pop-out. */
export function resolveDragOutPopout(doc: LayoutDoc): DragOutPopoutAction {
  const value = doc.dragOutPopout;
  return value === "none" || value === "pip" || value === "window" || value === "tab"
    ? value
    : DEFAULT_DRAG_OUT_POPOUT;
}

/** Global drag backend preference (default `"auto"`). */
export function resolveDragBackend(doc: LayoutDoc): DocDragBackend {
  const value = doc.dragBackend;
  return value === "pointer" || value === "native" || value === "auto"
    ? value
    : DEFAULT_DRAG_BACKEND;
}

/** Global long-press hold duration (ms), default 500. */
export function resolveLongPressDuration(doc: LayoutDoc): number {
  const value = doc.longPressDuration;
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? value
    : DEFAULT_LONG_PRESS_DURATION;
}

/** Resolved new-pane paneType for a target pipe (default `"shell"`). */
export function resolveNewPaneType(doc: LayoutDoc, pipeId: NodeId): string {
  return resolvePipeTraits(doc, pipeId).newPaneType;
}

/**
 * WeakMap-cached tree index for an immutable document. Parent/position maps
 * cover every node reachable from any pipe (including detached panes), while
 * layer ownership, DFS preorder intervals and first-pane lookups are built
 * from each layer root. A new doc reference gets a fresh index; reducers never
 * mutate an indexed document.
 */
function treeIndexFor(doc: LayoutDoc): LayoutIndex {
  const cached = treeIndexes.get(doc);
  if (cached) return cached;
  const parents = new Map<NodeId, NodeId>();
  const positions = new Map<NodeId, { parentId: NodeId; index: number }>();
  for (const node of Object.values(doc.nodes)) {
    if (node.kind !== "pipe") continue;
    for (let index = 0; index < node.children.length; index += 1) {
      const childId = node.children[index]!;
      if (!parents.has(childId)) {
        parents.set(childId, node.id);
        positions.set(childId, { parentId: node.id, index });
      }
    }
  }
  const layerOf = new Map<NodeId, Layer>();
  const layerNodes = new Map<LayerId, NodeId[]>();
  const layerPanes = new Map<LayerId, PaneId[]>();
  const firstPane = new Map<NodeId, PaneId | null>();
  const tin = new Map<NodeId, number>();
  const tout = new Map<NodeId, number>();
  let clock = 0;
  for (const layer of doc.layers) {
    const ids: NodeId[] = [];
    const panes: PaneId[] = [];
    const seen = new Set<NodeId>();
    const visit = (id: NodeId): PaneId | null => {
      if (seen.has(id)) return null;
      seen.add(id);
      const node = doc.nodes[id];
      if (!node) return null;
      ids.push(id);
      layerOf.set(id, layer);
      tin.set(id, clock++);
      let found: PaneId | null = null;
      if (node.kind === "pane") {
        panes.push(node.id);
        found = node.id;
      } else {
        for (const child of node.children) {
          const childFirst = visit(child);
          if (found === null && childFirst !== null) found = childFirst;
        }
      }
      firstPane.set(id, found);
      tout.set(id, clock++);
      return found;
    };
    visit(layer.rootId);
    layerNodes.set(layer.id, ids);
    layerPanes.set(layer.id, panes);
  }
  const index: LayoutIndex = {
    parents,
    positions,
    layerOf,
    layerNodes,
    layerPanes,
    firstPane,
    tin,
    tout,
  };
  treeIndexes.set(doc, index);
  return index;
}

/**
 * Cached read-only tree index for an immutable LayoutDoc. Contains parent /
 * position maps, layer ownership, per-layer preorder node arrays, first-pane
 * lookups and DFS tin/tout intervals. A new document reference gets a fresh
 * index; treat the returned maps/arrays as read-only.
 */
export function layoutIndex(doc: LayoutDoc): LayoutIndex {
  return treeIndexFor(doc);
}

function traitCacheFor(doc: LayoutDoc): TraitCache {
  let cache = traitCaches.get(doc);
  if (cache) return cache;
  cache = { resolved: new Map() };
  traitCaches.set(doc, cache);
  return cache;
}

/**
 * Resolve a pipe's inherited traits (`flow`, `gap`, `stripPosition`,
 * `maxLength`, `defaultLength`, `minLength`, `newPaneType`) by walking up
 * through ancestors. Omitted fields inherit; `null` resets to the
 * schema/root default for flow/gap/stripPosition/defaultLength and means
 * unlimited/no-min for maxLength/minLength; explicit values override. Results are memoized per
 * document in a WeakMap — documents are immutable, so no reactive signal graph
 * is needed: a new document gets a fresh cache and re-renders once.
 */
export function resolvePipeTraits(doc: LayoutDoc, pipeId: NodeId): PipeTraits {
  const cache = traitCacheFor(doc);
  const cached = cache.resolved.get(pipeId);
  if (cached) return cached;
  const node = doc.nodes[pipeId];
  if (!node || node.kind !== "pipe") return DEFAULT_PIPE_TRAITS;
  const parents = treeIndexFor(doc).parents;

  const stack: Pipe[] = [];
  const seen = new Set<NodeId>();
  let cursor: NodeId | null = pipeId;
  while (cursor !== null) {
    if (seen.has(cursor)) break;
    seen.add(cursor);
    const current: LayoutNode | undefined = doc.nodes[cursor];
    if (!current || current.kind !== "pipe") break;
    const known = cache.resolved.get(current.id);
    if (known) break;
    stack.push(current);
    const parentId: NodeId | undefined = parents.get(current.id);
    cursor = parentId ?? null;
  }

  let traits: PipeTraits = cursor ? (cache.resolved.get(cursor) ?? DEFAULT_PIPE_TRAITS) : DEFAULT_PIPE_TRAITS;
  for (let index = stack.length - 1; index >= 0; index -= 1) {
    const current = stack[index]!;
    const flow =
      current.flow === undefined ? traits.flow : current.flow === null ? "scroll" : current.flow;
    const gap =
      current.gap === undefined ? traits.gap : current.gap === null ? null : current.gap;
    const stripPosition =
      current.stripPosition === undefined
        ? traits.stripPosition
        : current.stripPosition === null
          ? "bottom"
          : current.stripPosition;
    const maxLength = current.maxLength === undefined ? traits.maxLength : current.maxLength;
    let explicitDefault: DefaultLength | null | undefined = current.defaultLength;
    if (explicitDefault === undefined) {
      let ancestorId: NodeId | undefined = parents.get(current.id);
      while (ancestorId) {
        const ancestor = doc.nodes[ancestorId];
        if (!ancestor || ancestor.kind !== "pipe") break;
        if (ancestor.defaultLength !== undefined) {
          explicitDefault = ancestor.defaultLength;
          break;
        }
        ancestorId = parents.get(ancestorId);
      }
    }
    const defaultLength =
      explicitDefault === undefined || explicitDefault === null
        ? current.flowAxis === "x"
          ? DEFAULT_DEFAULT_LENGTH
          : "fit"
        : explicitDefault;
    const minLength = current.minLength === undefined ? traits.minLength : current.minLength;
    const newPaneType =
      current.newPaneType === undefined
        ? traits.newPaneType
        : current.newPaneType === null
          ? DEFAULT_NEW_PANE_TYPE
          : current.newPaneType;
    const autoCloseEmpty =
      current.autoCloseEmpty === undefined
        ? traits.autoCloseEmpty
        : current.autoCloseEmpty === null
          ? DEFAULT_AUTO_CLOSE_EMPTY
          : current.autoCloseEmpty;
    traits = {
      flow,
      gap,
      stripPosition,
      maxLength,
      defaultLength,
      minLength,
      newPaneType,
      autoCloseEmpty,
    };
    cache.resolved.set(current.id, traits);
  }
  cache.resolved.set(pipeId, traits);
  return traits;
}

export interface NodePosition {
  /** Owning pipe. */
  parentId: NodeId;
  index: number;
}

// --- shared tree primitives for immutable docs and mutable reducers --------

/** Parent/index lookup over a plain nodes map (reducer-friendly, no layers). */
export function findNodePositionInNodes(
  nodes: Readonly<Record<NodeId, LayoutNode>>,
  nodeId: NodeId,
): NodePosition | null {
  for (const pipe of Object.values(nodes)) {
    if (pipe.kind !== "pipe") continue;
    const index = pipe.children.indexOf(nodeId);
    if (index !== -1) return { parentId: pipe.id, index };
  }
  return null;
}

/** Parent id lookup over a plain nodes map. */
export function parentOfNodes(
  nodes: Readonly<Record<NodeId, LayoutNode>>,
  nodeId: NodeId,
): NodeId | null {
  for (const pipe of Object.values(nodes)) {
    if (pipe.kind === "pipe" && pipe.children.includes(nodeId)) return pipe.id;
  }
  return null;
}

/** Cycle-safe DFS of a subtree over a plain nodes map, root included. */
export function collectSubtreeIds(
  nodes: Readonly<Record<NodeId, LayoutNode>>,
  rootId: NodeId,
): NodeId[] {
  const out: NodeId[] = [];
  const seen = new Set<NodeId>();
  const visit = (id: NodeId): void => {
    if (seen.has(id)) return;
    seen.add(id);
    const node = nodes[id];
    if (!node) return;
    out.push(id);
    if (node.kind === "pipe") for (const child of node.children) visit(child);
  };
  visit(rootId);
  return out;
}

/** Cycle-safe pane ids of a subtree in reading order. */
export function collectSubtreePaneIds(
  nodes: Readonly<Record<NodeId, LayoutNode>>,
  rootId: NodeId,
): PaneId[] {
  const out: PaneId[] = [];
  const seen = new Set<NodeId>();
  const visit = (id: NodeId): void => {
    if (seen.has(id)) return;
    seen.add(id);
    const node = nodes[id];
    if (!node) return;
    if (node.kind === "pane") {
      out.push(node.id);
      return;
    }
    for (const child of node.children) visit(child);
  };
  visit(rootId);
  return out;
}

/** First pane of a subtree in reading order, without materializing the list. */
export function firstPaneInNodes(
  nodes: Readonly<Record<NodeId, LayoutNode>>,
  rootId: NodeId,
): PaneId | null {
  const seen = new Set<NodeId>();
  const visit = (id: NodeId): PaneId | null => {
    if (seen.has(id)) return null;
    seen.add(id);
    const node = nodes[id];
    if (!node) return null;
    if (node.kind === "pane") return node.id;
    for (const child of node.children) {
      const found = visit(child);
      if (found !== null) return found;
    }
    return null;
  };
  return visit(rootId);
}

/** Direct owning pipe of a node, or `null`. */
export function parentPipeOf(doc: LayoutDoc, nodeId: NodeId): Pipe | null {
  const position = findNodePosition(doc, nodeId);
  return position ? getPipe(doc, position.parentId) : null;
}

/** Where a node sits in the tree. `null` for layer roots or unknown ids. */
export function findNodePosition(doc: LayoutDoc, nodeId: NodeId): NodePosition | null {
  const position = treeIndexFor(doc).positions.get(nodeId);
  return position ? { parentId: position.parentId, index: position.index } : null;
}

/** Parent id of a node, or `null` for layer roots / unknown ids. */
export function parentOf(doc: LayoutDoc, nodeId: NodeId): NodeId | null {
  return treeIndexFor(doc).parents.get(nodeId) ?? null;
}

/** Root → node id chain. Empty when the node is not in a tree. */
export function pathOf(doc: LayoutDoc, nodeId: NodeId): NodeId[] {
  const path: NodeId[] = [nodeId];
  const seen = new Set<NodeId>([nodeId]);
  let current: NodeId | null = nodeId;
  const parents = treeIndexFor(doc).parents;
  while (current) {
    const parent: NodeId | null = parents.get(current) ?? null;
    if (!parent || seen.has(parent)) break;
    path.unshift(parent);
    seen.add(parent);
    current = parent;
  }
  return path;
}

/** True when `maybeAncestorId` is `nodeId` or one of its ancestors. */
export function isAncestor(doc: LayoutDoc, maybeAncestorId: NodeId, nodeId: NodeId): boolean {
  const index = treeIndexFor(doc);
  const ancestorIn = index.tin.get(maybeAncestorId);
  const nodeIn = index.tin.get(nodeId);
  if (ancestorIn !== undefined && nodeIn !== undefined) {
    return ancestorIn <= nodeIn && index.tout.get(nodeId)! <= index.tout.get(maybeAncestorId)!;
  }
  return maybeAncestorId === nodeId || pathOf(doc, nodeId).includes(maybeAncestorId);
}

/** All node ids inside a layer's tree, depth first. */
export function layerNodeIds(doc: LayoutDoc, layerId: LayerId): NodeId[] {
  return treeIndexFor(doc).layerNodes.get(layerId)?.slice() ?? [];
}

/** Panes of a layer in visual order. */
export function layerPaneIds(doc: LayoutDoc, layerId: LayerId): PaneId[] {
  return treeIndexFor(doc).layerPanes.get(layerId)?.slice() ?? [];
}

export function layerOfNode(doc: LayoutDoc, nodeId: NodeId): Layer | null {
  return treeIndexFor(doc).layerOf.get(nodeId) ?? null;
}

/** Panes not reachable from any layer root. */
export function detachedPaneIds(doc: LayoutDoc): PaneId[] {
  const placed = new Set<PaneId>();
  for (const layer of doc.layers) for (const id of layerPaneIds(doc, layer.id)) placed.add(id);
  return Object.keys(doc.nodes).filter((id) => doc.nodes[id]?.kind === "pane" && !placed.has(id));
}

export function allPaneIds(doc: LayoutDoc): PaneId[] {
  return Object.keys(doc.nodes).filter((id) => doc.nodes[id]?.kind === "pane");
}

export function paneCount(doc: LayoutDoc): number {
  return allPaneIds(doc).length;
}

/** First pane of a subtree in reading order; `nodeId` itself when it is a pane. */
export function firstPaneInSubtree(doc: LayoutDoc, nodeId: NodeId): PaneId | null {
  const index = treeIndexFor(doc);
  if (index.firstPane.has(nodeId)) return index.firstPane.get(nodeId) ?? null;
  return firstPaneInNodes(doc.nodes, nodeId);
}

/**
 * Pane a "tab" click on `childId` should focus: the layer's active pane when it
 * is inside that subtree, otherwise the subtree's first pane.
 */
export function focusTargetInSubtree(
  doc: LayoutDoc,
  layer: Layer,
  childId: NodeId,
): PaneId | null {
  const active = layer.activePaneId;
  if (active && isAncestor(doc, childId, active)) return active;
  return firstPaneInSubtree(doc, childId);
}
