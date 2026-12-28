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
  cloneLayerRecord,
  clonePaneRecord,
  clonePipeRecord,
  cloneStackRecord,
  pickDocUiFields,
  sanitizeLayerAttributes,
  sanitizePaneRecord,
  sanitizePipeRecord,
  sanitizeStackItemRecord,
  sanitizeStackRecord,
  isGapValue,
  isMaxLengthValue,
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

/** Pipe tab/scroll flow mode. */
export type PipeFlow = "scroll" | "tabs";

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
 * Soft lower bound for share of `fill` children along a pipe's flow axis.
 * CSS length token or `null` (no soft floor = always split down to hard
 * `minLength` / node minimum). Omitted inherits from the nearest same-axis
 * ancestor pipe and falls back to {@link DEFAULT_FILL_MIN_LENGTH}.
 */
export type FillMinLength = MinLength;
export const DEFAULT_FILL_MIN_LENGTH: FillMinLength | null = "33%";

/**
 * Default extent (along a pipe's flow axis) for children that do not specify
 * `size`. CSS length token, `"fit"` (intrinsic), or `"fill"` (share leftover).
 * Root pipes default to `"50%"` (sway-style half split).
 */
export type DefaultLength = MaxLength | "fit" | "fill";
export const DEFAULT_DEFAULT_LENGTH = "50%";
/** Axis default for vertical pipes: children share leftover height equally. */
export const DEFAULT_VERTICAL_DEFAULT_LENGTH: DefaultLength = "fill";

/** Schema default `defaultLength` for a pipe flowing along `axis`. */
export function defaultLengthForAxis(axis: Axis): DefaultLength {
  return axis === "y" ? DEFAULT_VERTICAL_DEFAULT_LENGTH : DEFAULT_DEFAULT_LENGTH;
}

/** Splitter resize behavior (inherited pipe trait). */
export type ResizeMode = "push" | "split";
export const DEFAULT_RESIZE_MODE: ResizeMode = "push";

/** What double-clicking a pane/pipe title does (inherited pipe trait). */
export type TitleDoubleClickAction = "niri" | "web" | "screen";
export type TitleDoubleClick = TitleDoubleClickAction;
export const DEFAULT_TITLE_DOUBLE_CLICK: TitleDoubleClickAction = "niri";

/**
 * Global drag-out behavior: when a pane/pipe/tab is dragged outside the
 * layout root, `"auto"` (default, omitted) picks the best surface for the
 * environment (desktop prefers Document Picture-in-Picture and falls back to
 * a separate window; mobile prefers a new tab); `"pip" | "window" | "tab"`
 * force a specific surface; `"none"` disables drag-out pop-out and keeps the
 * in-layout detach/wrap behavior. Global, not inherited.
 */
export type DragOutPopoutAction = "none" | "auto" | "pip" | "window" | "tab";
export type DragOutPopout = DragOutPopoutAction;
export const DEFAULT_DRAG_OUT_POPOUT: DragOutPopoutAction = "auto";

export function isDragOutPopoutAction(value: unknown): value is DragOutPopoutAction {
  return (
    value === "none" ||
    value === "auto" ||
    value === "pip" ||
    value === "window" ||
    value === "tab"
  );
}

/**
 * Global drag backend preference: `"auto"` (default, omitted) selects the
 * environment default in the host; `"pointer"` / `"native"` force one backend.
 * Global document property, never inherited.
 */
export type DocDragBackend = "auto" | "pointer" | "native";
export type DragBackend = DocDragBackend;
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

function cloneInputPriority(value: InputPriority): InputPriority {
  return {
    shortcuts: [...value.shortcuts],
    gestures: [...value.gestures],
  };
}

function resolvedTraitsForPipeOrActiveRoot(
  doc: LayoutDoc,
  pipeId?: NodeId,
): ResolvedPipeTraits | null {
  if (pipeId !== undefined) {
    return doc.nodes[pipeId]?.kind === "pipe" ? resolvePipeTraits(doc, pipeId) : null;
  }
  const rootId = activeRootPipeId(doc);
  return rootId ? resolvePipeTraits(doc, rootId) : null;
}

/** Resolve inherited input priority for a pipe (default active layer root). */
export function resolveInputPriority(doc: LayoutDoc, pipeId?: NodeId): InputPriority {
  const traits = resolvedTraitsForPipeOrActiveRoot(doc, pipeId);
  const value = traits?.inputPriority;
  if (isInputPriority(value)) return cloneInputPriority(value);
  return cloneInputPriority(DEFAULT_INPUT_PRIORITY);
}

/** Highest-priority consumer for a channel ("shortcuts" or "gestures"). */
export function resolveInputPriorityWinner(
  doc: LayoutDoc,
  channel: keyof InputPriority,
  pipeId?: NodeId,
): InputPriorityScope {
  return resolveInputPriority(doc, pipeId)[channel][0] ?? "layout";
}

/** True when `scope` ranks above every listed competitor for `channel`. */
export function inputPriorityPrefers(
  doc: LayoutDoc,
  channel: keyof InputPriority,
  scope: InputPriorityScope,
  competitor: InputPriorityScope,
  pipeId?: NodeId,
): boolean {
  const order = resolveInputPriority(doc, pipeId)[channel];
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

/** Default pipe ungroupability (omitted when `true`, explicit `false` locks the group). */
export const DEFAULT_PIPE_UNGROUPABLE = true;

/** Default pane closeability (omitted when `true`, explicit `false` blocks removal). */
export const DEFAULT_PANE_CLOSEABLE = true;

/** Default floatability protection (omitted when `true`, explicit `false` blocks floating). */
export const DEFAULT_PANE_FLOATABLE = true;
export const DEFAULT_PIPE_FLOATABLE = true;

/** Default popoutability protection (omitted when `true`, explicit `false` blocks pop-out). */
export const DEFAULT_PANE_POPOUTABLE = true;
export const DEFAULT_PIPE_POPOUTABLE = true;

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
  /** Optional internal overlay layer stack (`StackNode`) hosted inside this pane. */
  stackId?: NodeId;
  /** Whether the pane may be closed/removed. Omitted = `true`; `false` prevents closing. */
  closeable?: boolean;
  /** Whether the pane may be floated into a window layer. Omitted = `true`; `false` blocks floating. */
  floatable?: boolean;
  /** Whether the pane may be popped out to an external surface. Omitted = `true`; `false` blocks pop-out. */
  popoutable?: boolean;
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
  flow?: PipeFlow | null;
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
   * `size`. Same-axis inherited trait: omitted = inherit from the nearest
   * same-axis ancestor pipe, `null` = reset to the axis default (`"50%"` for
   * x, `"fill"` for y), explicit CSS length / `"fit"` / `"fill"` overrides.
   */
  defaultLength?: DefaultLength | null;
  /**
   * Soft lower bound for `fill` children along this pipe's flow axis. Same-axis
   * inherited trait: omitted = inherit same-axis ancestor (default `"33%"`),
   * `null` = no soft floor (always split down to hard minLength/node mins),
   * explicit CSS length overrides.
   */
  fillMinLength?: FillMinLength | null;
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
  /**
   * Inherited splitter resize behavior. Omitted = inherit; `null` = reset to
   * `"push"` (schema default); explicit value overrides descendants.
   */
  resizeMode?: ResizeMode | null;
  /** Inherited title double-click action (`null` resets to `"niri"`). */
  titleDoubleClick?: TitleDoubleClickAction | null;
  /** Inherited single-tabs-bar mode (`null` resets to `false`). */
  singleTabsBar?: boolean | null;
  /** Inherited double-click max interval in ms (`null` resets to 200). */
  doubleClickInterval?: DurationMs | null;
  /** Inherited long-press hold duration in ms (`null` resets to 500). */
  longPressDuration?: DurationMs | null;
  /** Inherited drag-out surface mode (`null` resets to `"auto"`). */
  dragOutPopout?: DragOutPopoutAction | null;
  /** Inherited drag backend preference (`null` resets to `"auto"`). */
  dragBackend?: DocDragBackend | null;
  /** Inherited input routing priority (`null` resets to schema default). */
  inputPriority?: InputPriority | null;
  /**
   * Non-inherited pipe protection flag. Omitted = `true`; `false` prevents the
   * pipe from being dissolved/ungrouped/removed and prevents moving children
   * out to another pipe (in-pipe reordering remains allowed).
   */
  ungroupable?: boolean;
  /** Whether the pipe may be floated into a window layer. Omitted = `true`; `false` blocks floating (and descendants). */
  floatable?: boolean;
  /** Whether the pipe may be popped out to an external surface. Omitted = `true`; `false` blocks pop-out (and descendants). */
  popoutable?: boolean;
}

/** Resolve whether a pipe can be dissolved/ungrouped and have children moved out (default `true`). */
export function resolvePipeUngroupable(
  pipe: Pick<Pipe, "ungroupable"> | null | undefined,
): boolean {
  return pipe?.ungroupable !== false;
}

/** Resolve whether a pane can be closed/removed (default `true`). */
export function resolvePaneCloseable(
  pane: Pick<Pane, "closeable"> | null | undefined,
): boolean {
  return pane?.closeable !== false;
}

/** Resolve whether a pane can be floated into a window layer (default `true`). */
export function resolvePaneFloatable(
  pane: Pick<Pane, "floatable"> | null | undefined,
): boolean {
  return pane?.floatable !== false;
}

/** Resolve whether a pane can be popped out to an external surface (default `true`). */
export function resolvePanePopoutable(
  pane: Pick<Pane, "popoutable"> | null | undefined,
): boolean {
  return pane?.popoutable !== false;
}

/** Resolve whether a pipe can be floated into a window layer (default `true`). */
export function resolvePipeFloatable(
  pipe: Pick<Pipe, "floatable"> | null | undefined,
): boolean {
  return pipe?.floatable !== false;
}

/** Resolve whether a pipe can be popped out to an external surface (default `true`). */
export function resolvePipePopoutable(
  pipe: Pick<Pipe, "popoutable"> | null | undefined,
): boolean {
  return pipe?.popoutable !== false;
}

type NodeProtectionKind = "floatable" | "popoutable";

function nodeExplicitProtectionDisallows(
  node: LayoutNode,
  kind: NodeProtectionKind,
): boolean {
  if (node.kind === "pane") {
    return kind === "floatable" ? node.floatable === false : node.popoutable === false;
  }
  if (node.kind === "pipe") {
    const own = kind === "floatable" ? node.floatable === false : node.popoutable === false;
    return own;
  }
  return false;
}

function nodeDisallowsProtection(
  node: LayoutNode,
  kind: NodeProtectionKind,
): boolean {
  if (nodeExplicitProtectionDisallows(node, kind)) return true;
  return node.kind === "pipe" && node.ungroupable === false;
}

function resolveNodeProtection(
  doc: LayoutDoc,
  nodeId: NodeId,
  kind: NodeProtectionKind,
): boolean {
  const node = doc.nodes[nodeId];
  if (!node) return true;
  if (nodeExplicitProtectionDisallows(node, kind)) return false;
  let cursor: NodeId | null = parentOf(doc, nodeId);
  const seen = new Set<NodeId>([nodeId]);
  while (cursor !== null && !seen.has(cursor)) {
    seen.add(cursor);
    const ancestor = doc.nodes[cursor];
    if (ancestor && ancestor.kind === "pipe" && nodeDisallowsProtection(ancestor, kind)) {
      return false;
    }
    cursor = parentOf(doc, cursor);
  }
  if (node.kind === "pipe") {
    const descendants = collectSubtreeIds(doc.nodes, nodeId);
    for (const id of descendants) {
      if (id === nodeId) continue;
      const descendant = doc.nodes[id];
      if (descendant && nodeDisallowsProtection(descendant, kind)) return false;
    }
  }
  return true;
}

/** Resolve whether a node may be floated, honoring node/ancestor/descendant protection. */
export function resolveNodeFloatable(doc: LayoutDoc, nodeId: NodeId): boolean {
  return resolveNodeProtection(doc, nodeId, "floatable");
}

/** Resolve whether a node may be popped out, honoring node/ancestor/descendant protection. */
export function resolveNodePopoutable(doc: LayoutDoc, nodeId: NodeId): boolean {
  return resolveNodeProtection(doc, nodeId, "popoutable");
}

/** True when a layer/stack-item/node id uses the `_` hidden-entity prefix convention. */
export function isHiddenId(id: string | null | undefined): boolean {
  return typeof id === "string" && id.startsWith("_");
}

/** One z-ordered entry inside a {@link StackNode} (bottom → top). */
export interface StackItem {
  id: LayerId;
  nodeId: NodeId;
  name?: string;
  visible?: boolean;
  opacity?: number;
  pointerEvents?: LayerPointerEvents;
  follow?: boolean;
  world?: LayerWorld;
  window?: LayerWindow;
}

/**
 * Decoupled layer-stack layout node: an ordered z-stack of {@link StackItem}s
 * (bottom → top), each owning a single node (`Pipe`, `Pane`, or nested
 * `StackNode`). Can serve as a PS-style Layer Group root (`Layer.rootId`), a
 * child inside any `Pipe`, or a pane's internal overlay stack (`Pane.stackId`).
 */
export interface StackNode {
  kind: "stack";
  id: NodeId;
  label?: string;
  size?: Size;
  crossSize?: CrossSize;
  minSize?: number;
  items: StackItem[];
  activeItemId?: LayerId | null;
}

export type LayoutNode = Pane | Pipe | StackNode;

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
export const DEFAULT_LAYER_FOLLOW = true;

/** One niri workspace instance in the z stack (array order = bottom → top). */
export interface Layer {
  id: LayerId;
  /** Root node of this layer: a Pipe (normal layer) or StackNode (PS-style Layer Group). */
  rootId: NodeId;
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
  /**
   * Whether the layer follows canvas camera panning (omitted = `true`).
   * `false` pins the layer to the viewport (camera-pinned HUD).
   */
  follow?: boolean;
}

/** True for a finite opacity in [0, 1]. */
export function isLayerOpacity(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 1;
}

export function isLayerPointerEvents(value: unknown): value is LayerPointerEvents {
  return value === "auto" || value === "none";
}

export function isLayerFollow(value: unknown): value is boolean {
  return typeof value === "boolean";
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

/**
 * Resolve whether a layer follows canvas camera panning (omitted = `true`).
 * Uses a truthy check so future string follow modes remain forward-compatible.
 */
export function resolveLayerFollow(
  layer: Pick<Layer, "follow"> | null | undefined,
): boolean {
  return layer?.follow === undefined ? DEFAULT_LAYER_FOLLOW : Boolean(layer.follow);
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

/** True unless a stack item is explicitly hidden (`visible === false`). */
export function isStackItemVisible(item: Pick<StackItem, "visible">): boolean {
  return item.visible !== false;
}

/** Resolve stack item opacity with default 1 for omitted/invalid values. */
export function resolveStackItemOpacity(item: Pick<StackItem, "opacity">): number {
  const value = item?.opacity;
  return isLayerOpacity(value) ? value : DEFAULT_LAYER_OPACITY;
}

/** Resolve stack item pointer mode with default `"auto"`. */
export function resolveStackItemPointerEvents(
  item: Pick<StackItem, "pointerEvents">,
): LayerPointerEvents {
  return item?.pointerEvents === "none" ? "none" : DEFAULT_LAYER_POINTER_EVENTS;
}

/** Resolve whether a stack item follows camera panning (omitted = `true`). */
export function resolveStackItemFollow(
  item: Pick<StackItem, "follow"> | null | undefined,
): boolean {
  return item?.follow === undefined ? DEFAULT_LAYER_FOLLOW : Boolean(item.follow);
}

/** Resolve stack item world origin; always returns a fresh finite `{ x, y }`. */
export function resolveStackItemWorld(item: Pick<StackItem, "world">): LayerWorld {
  return resolveLayerWorld(item);
}

/** Resolve stack item window; returns a fresh copy or `null` for omitted/invalid. */
export function resolveStackItemWindow(item: Pick<StackItem, "window">): LayerWindow | null {
  return resolveLayerWindow(item);
}

/** A stack item that is visible, not minimized, and not pointer-through. */
export function isStackItemInteractive(
  item: Pick<StackItem, "visible" | "pointerEvents" | "window">,
): boolean {
  return (
    isStackItemVisible(item) &&
    !isLayerWindowMinimized(item) &&
    resolveStackItemPointerEvents(item) !== "none"
  );
}

/** Type guard for {@link StackNode}. */
export function isStack(node: LayoutNode | null | undefined): node is StackNode {
  return node?.kind === "stack";
}

/** True when a layer's root node is a {@link StackNode} (PS-style Layer Group). */
export function isLayerGroup(doc: LayoutDoc, layer: Layer): boolean {
  return doc.nodes[layer.rootId]?.kind === "stack";
}

/**
 * Order a stack's item nodeIds for focus/first-pane traversal:
 * 1. `activeItemId` if interactive, then if visible;
 * 2. topmost interactive items (top → bottom);
 * 3. topmost visible items (top → bottom);
 * 4. remaining items (top → bottom).
 */
export function orderedStackItemNodeIdsForFocus(stack: StackNode): NodeId[] {
  const out: NodeId[] = [];
  const seen = new Set<NodeId>();
  const push = (item: StackItem | undefined): void => {
    if (!item || seen.has(item.nodeId)) return;
    seen.add(item.nodeId);
    out.push(item.nodeId);
  };
  const active =
    typeof stack.activeItemId === "string"
      ? stack.items.find((item) => item.id === stack.activeItemId)
      : undefined;
  if (active && isStackItemInteractive(active)) push(active);
  if (active && isStackItemVisible(active)) push(active);
  for (let index = stack.items.length - 1; index >= 0; index -= 1) {
    const item = stack.items[index];
    if (item && isStackItemInteractive(item)) push(item);
  }
  for (let index = stack.items.length - 1; index >= 0; index -= 1) {
    const item = stack.items[index];
    if (item && isStackItemVisible(item)) push(item);
  }
  for (let index = stack.items.length - 1; index >= 0; index -= 1) {
    push(stack.items[index]);
  }
  return out;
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
  /** Document-level UI preferences (only explicitly set fields are stored). */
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
  stackId?: NodeId;
  closeable?: boolean;
  floatable?: boolean;
  popoutable?: boolean;
}

export interface StackItemInput {
  id?: LayerId;
  node: NodeInput;
  name?: string;
  visible?: boolean;
  opacity?: number;
  pointerEvents?: LayerPointerEvents;
  follow?: boolean;
  world?: LayerWorld;
  window?: LayerWindow;
}

export interface StackInput {
  kind: "stack";
  id?: NodeId;
  label?: string;
  size?: Size;
  crossSize?: CrossSize;
  minSize?: number;
  items?: StackItemInput[];
  activeItemId?: LayerId | null;
}

export interface PipeInput {
  kind: "pipe";
  id?: PipeId;
  flowAxis: Axis;
  flow?: PipeFlow | null;
  size?: Size;
  crossSize?: CrossSize;
  minSize?: number;
  label?: string;
  color?: string;
  gap?: GapValue | null;
  stripPosition?: StripPosition | null;
  maxLength?: MaxLength | null;
  defaultLength?: DefaultLength | null;
  fillMinLength?: FillMinLength | null;
  minLength?: MinLength | null;
  newPaneType?: string | null;
  autoCloseEmpty?: boolean | null;
  resizeMode?: ResizeMode | null;
  titleDoubleClick?: TitleDoubleClickAction | null;
  singleTabsBar?: boolean | null;
  doubleClickInterval?: DurationMs | null;
  longPressDuration?: DurationMs | null;
  dragOutPopout?: DragOutPopoutAction | null;
  dragBackend?: DocDragBackend | null;
  inputPriority?: InputPriority | null;
  ungroupable?: boolean;
  floatable?: boolean;
  popoutable?: boolean;
  children?: NodeInput[];
}

export type NodeInput = PaneInput | PipeInput | StackInput;

export interface LayerInput {
  id?: LayerId;
  root: PipeInput | StackInput;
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
  /** Omitted/true = follows canvas camera; false pins to viewport (HUD). */
  follow?: boolean | undefined;
}

export interface CreateLayoutInput {
  /** Convenience default applied onto initial layer root pipe(s) (`resizeMode` trait). */
  resizeMode?: ResizeMode;
  /** Convenience default applied onto initial layer root pipe(s) (`titleDoubleClick` trait). */
  titleDoubleClick?: TitleDoubleClickAction;
  /** Convenience default applied onto initial layer root pipe(s) (`singleTabsBar` trait). */
  singleTabsBar?: boolean;
  /** Convenience default applied onto initial layer root pipe(s) (`doubleClickInterval` trait). */
  doubleClickInterval?: number;
  /** Convenience default applied onto initial layer root pipe(s) (`longPressDuration` trait). */
  longPressDuration?: number;
  /** Convenience default applied onto initial layer root pipe(s) (`dragOutPopout` trait). */
  dragOutPopout?: DragOutPopoutAction;
  /** Convenience default applied onto initial layer root pipe(s) (`dragBackend` trait). */
  dragBackend?: DocDragBackend;
  /** Convenience default applied onto initial layer root pipe(s) (`inputPriority` trait). */
  inputPriority?: InputPriority;
  /** UI preferences (only valid explicitly provided fields are stored). */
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
  flow?: PipeFlow | null;
  size?: Size;
  crossSize?: CrossSize;
  minSize?: number;
  label?: string;
  color?: string;
  gap?: GapValue | null;
  stripPosition?: StripPosition | null;
  maxLength?: MaxLength | null;
  defaultLength?: DefaultLength | null;
  fillMinLength?: FillMinLength | null;
  minLength?: MinLength | null;
  newPaneType?: string | null;
  autoCloseEmpty?: boolean | null;
  resizeMode?: ResizeMode | null;
  titleDoubleClick?: TitleDoubleClickAction | null;
  singleTabsBar?: boolean | null;
  doubleClickInterval?: DurationMs | null;
  longPressDuration?: DurationMs | null;
  dragOutPopout?: DragOutPopoutAction | null;
  dragBackend?: DocDragBackend | null;
  inputPriority?: InputPriority | null;
  ungroupable?: boolean;
  floatable?: boolean;
  popoutable?: boolean;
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

export function createStack(
  id: NodeId,
  items: StackItem[],
  options: {
    label?: string;
    size?: Size;
    crossSize?: CrossSize;
    minSize?: number;
    activeItemId?: LayerId | null;
  } = {},
): StackNode {
  return sanitizeStackRecord(
    {
      kind: "stack",
      id,
      items,
      ...options,
    } as unknown as Record<string, unknown>,
    id || nextId("stack"),
  );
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
    if (input.kind === "stack") {
      const stackInput = input as StackInput;
      const id = stackInput.id ?? nextId("stack");
      const builtItems: StackItem[] = [];
      for (const itemInput of stackInput.items ?? []) {
        const childId = buildNode(itemInput.node);
        if (!childId) continue;
        if (placed.has(childId) && nodes[childId]?.kind === "pane") continue;
        placed.add(childId);
        const item = sanitizeStackItemRecord({
          ...(itemInput as unknown as Record<string, unknown>),
          id: itemInput.id || nextId("item"),
          nodeId: childId,
        });
        if (item) builtItems.push(item);
      }
      const stack = sanitizeStackRecord(
        {
          ...(stackInput as unknown as Record<string, unknown>),
          id,
          items: builtItems,
        },
        id,
      );
      nodes[stack.id] = stack;
      return stack.id;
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

  // Top-level convenience fields migrate onto each initial layer's root pipe
  // (and only when the root did not specify the trait explicitly). They are
  // never stored on LayoutDoc: every one of the 16 settings is a Pipe trait.
  const applyConvenienceTrait = (
    trait:
      | "resizeMode"
      | "titleDoubleClick"
      | "singleTabsBar"
      | "doubleClickInterval"
      | "longPressDuration"
      | "dragOutPopout"
      | "dragBackend"
      | "inputPriority",
    value: unknown,
  ): void => {
    if (value === undefined) return;
    const applyToRoot = (rootId: NodeId, seen: Set<NodeId>): void => {
      if (seen.has(rootId)) return;
      seen.add(rootId);
      const node = nodes[rootId];
      if (!node) return;
      if (node.kind === "pipe") {
        if (node[trait] !== undefined) return;
        if (trait === "resizeMode" && (value === "split" || value === "push")) {
          if (value !== DEFAULT_RESIZE_MODE) node.resizeMode = value;
        } else if (
          trait === "titleDoubleClick" &&
          (value === "niri" || value === "web" || value === "screen")
        ) {
          if (value !== DEFAULT_TITLE_DOUBLE_CLICK) node.titleDoubleClick = value;
        } else if (trait === "singleTabsBar" && typeof value === "boolean") {
          if (value !== DEFAULT_SINGLE_TABS_BAR) node.singleTabsBar = value;
        } else if (
          (trait === "doubleClickInterval" || trait === "longPressDuration") &&
          typeof value === "number" &&
          Number.isFinite(value) &&
          value > 0
        ) {
          const fallback =
            trait === "doubleClickInterval"
              ? DEFAULT_DOUBLE_CLICK_INTERVAL
              : DEFAULT_LONG_PRESS_DURATION;
          if (value !== fallback) node[trait] = value;
        } else if (trait === "dragOutPopout" && isDragOutPopoutAction(value)) {
          if (value !== DEFAULT_DRAG_OUT_POPOUT) node.dragOutPopout = value;
        } else if (trait === "dragBackend" && isDocDragBackend(value)) {
          if (value !== DEFAULT_DRAG_BACKEND) node.dragBackend = value;
        } else if (trait === "inputPriority" && isInputPriority(value)) {
          if (!sameInputPriority(value, DEFAULT_INPUT_PRIORITY)) {
            node.inputPriority = cloneInputPriority(value);
          }
        }
        return;
      }
      if (node.kind === "stack") {
        for (const item of node.items) applyToRoot(item.nodeId, seen);
      }
    };
    for (const layer of layers) applyToRoot(layer.rootId, new Set());
  };
  applyConvenienceTrait("resizeMode", input.resizeMode);
  applyConvenienceTrait("titleDoubleClick", input.titleDoubleClick);
  applyConvenienceTrait("singleTabsBar", input.singleTabsBar);
  applyConvenienceTrait("doubleClickInterval", input.doubleClickInterval);
  applyConvenienceTrait("longPressDuration", input.longPressDuration);
  applyConvenienceTrait("dragOutPopout", input.dragOutPopout);
  applyConvenienceTrait("dragBackend", input.dragBackend);
  applyConvenienceTrait("inputPriority", input.inputPriority);

  ensureInteractiveLiveLayer(layers);
  const preferred = input.activeLayerId;
  const requestedActive =
    preferred && layers.some((layer) => layer.id === preferred)
      ? preferred
      : (layers.at(-1)?.id ?? "layer1");
  const activeLayerId = interactiveActiveLayerId(layers, requestedActive);

  return {
    version: LAYOUT_VERSION,
    ...pickDocUiFields(input),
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

export function getStack(doc: LayoutDoc, id: NodeId | null | undefined): StackNode | null {
  const node = getNode(doc, id);
  return node?.kind === "stack" ? node : null;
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
  return (
    doc.nodes[nodeId]?.kind === "pipe" &&
    doc.layers.some((layer) => layer.rootId === nodeId)
  );
}

/** Layer owning a root pipe, or `null`. */
export function layerOfRootPipe(doc: LayoutDoc, pipeId: NodeId): Layer | null {
  return doc.layers.find((layer) => layer.rootId === pipeId) ?? null;
}

/** Resolved, inherited attributes of a pipe. Never stored on the node. */
export interface ResolvedPipeTraits {
  flow: PipeFlow;
  /** Effective gap token, or `null` to use the layout root default gap. */
  gap: GapValue | null;
  /** Effective tab-strip edge. */
  stripPosition: StripPosition;
  /** Effective child max-length CSS token; `null` means unlimited. */
  maxLength: MaxLength | null;
  /** Effective default child length when a child omits `size`. */
  defaultLength: DefaultLength;
  /** Effective soft minimum share for fill children; `null` = always split. */
  fillMinLength: FillMinLength | null;
  /** Effective hard child minimum CSS token; `null` = no minLength floor. */
  minLength: MinLength | null;
  /** Host paneType used for new panes/tabs created without explicit kind. */
  newPaneType: string;
  /** Whether empty standalone pop-out carrier layers auto-close. */
  autoCloseEmpty: boolean;
  /** Effective splitter resize mode for this pipe. */
  resizeMode: ResizeMode;
  /** Effective pane/pipe title double-click action. */
  titleDoubleClick: TitleDoubleClickAction;
  /** Effective single-tabs-bar mode. */
  singleTabsBar: boolean;
  /** Effective double-click max interval in ms. */
  doubleClickInterval: number;
  /** Effective long-press hold duration in ms. */
  longPressDuration: number;
  /** Effective drag-out surface choice. */
  dragOutPopout: DragOutPopoutAction;
  /** Effective drag backend preference. */
  dragBackend: DocDragBackend;
  /** Effective input routing priority (fresh object per resolution helper). */
  inputPriority: InputPriority;
}

/** Historical name kept as the resolved pipe traits interface. */
export type PipeTraits = ResolvedPipeTraits;

/** Stable list of all 17 inheritable pipe trait names. */
export const PIPE_TRAIT_KEYS = [
  "flow",
  "gap",
  "stripPosition",
  "maxLength",
  "defaultLength",
  "fillMinLength",
  "minLength",
  "newPaneType",
  "autoCloseEmpty",
  "resizeMode",
  "titleDoubleClick",
  "singleTabsBar",
  "doubleClickInterval",
  "longPressDuration",
  "dragOutPopout",
  "dragBackend",
  "inputPriority",
] as const;

export type PipeTraitKey = (typeof PIPE_TRAIT_KEYS)[number];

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
  resolved: Map<NodeId, ResolvedPipeTraits>;
}

const treeIndexes = new WeakMap<LayoutDoc, LayoutIndex>();
const traitCaches = new WeakMap<LayoutDoc, TraitCache>();
const DEFAULT_PIPE_TRAITS: ResolvedPipeTraits = {
  flow: "scroll",
  gap: null,
  stripPosition: "bottom",
  maxLength: DEFAULT_MAX_LENGTH,
  defaultLength: DEFAULT_DEFAULT_LENGTH,
  fillMinLength: DEFAULT_FILL_MIN_LENGTH,
  minLength: DEFAULT_MIN_LENGTH,
  newPaneType: DEFAULT_NEW_PANE_TYPE,
  autoCloseEmpty: DEFAULT_AUTO_CLOSE_EMPTY,
  resizeMode: DEFAULT_RESIZE_MODE,
  titleDoubleClick: DEFAULT_TITLE_DOUBLE_CLICK,
  singleTabsBar: DEFAULT_SINGLE_TABS_BAR,
  doubleClickInterval: DEFAULT_DOUBLE_CLICK_INTERVAL,
  longPressDuration: DEFAULT_LONG_PRESS_DURATION,
  dragOutPopout: DEFAULT_DRAG_OUT_POPOUT,
  dragBackend: DEFAULT_DRAG_BACKEND,
  inputPriority: DEFAULT_INPUT_PRIORITY,
};

/** Schema/root default pipe traits for `axis` (fresh object; safe to mutate). */
export function defaultPipeTraits(axis: Axis = "x"): ResolvedPipeTraits {
  return {
    ...DEFAULT_PIPE_TRAITS,
    defaultLength: defaultLengthForAxis(axis),
    inputPriority: cloneInputPriority(DEFAULT_INPUT_PRIORITY),
  };
}

/**
 * First pipe found beneath a layer root following active/focus stack item
 * order (walks `StackNode`s when a layer root is a PS-style layer group).
 */
export function activeRootPipeId(doc: LayoutDoc): NodeId | null {
  const layer =
    doc.layers.find((entry) => entry.id === doc.activeLayerId) ??
    doc.layers.at(-1) ??
    null;
  if (!layer) return null;
  const seen = new Set<NodeId>();
  const visit = (id: NodeId): NodeId | null => {
    if (seen.has(id)) return null;
    seen.add(id);
    const node = doc.nodes[id];
    if (!node) return null;
    if (node.kind === "pipe") return node.id;
    if (node.kind === "pane") {
      return node.stackId ? visit(node.stackId) : null;
    }
    for (const candidate of orderedStackItemNodeIdsForFocus(node)) {
      const found = visit(candidate);
      if (found !== null) return found;
    }
    for (const item of node.items) {
      const found = visit(item.nodeId);
      if (found !== null) return found;
    }
    return null;
  };
  return visit(layer.rootId);
}

/**
 * Resolved traits of a pipe's nearest ancestor pipe (what an omitted non-root
 * field would inherit), or `null` for a root pipe / stack-rooted layer pipe.
 */
export function resolveParentPipeTraits(
  doc: LayoutDoc,
  pipeId: NodeId,
): ResolvedPipeTraits | null {
  const parentId = nearestAncestorPipeId(doc, pipeId);
  return parentId && doc.nodes[parentId]?.kind === "pipe"
    ? resolvePipeTraits(doc, parentId)
    : null;
}

function nearestAncestorPipeId(doc: LayoutDoc, pipeId: NodeId): NodeId | null {
  const parents = treeIndexFor(doc).parents;
  const seen = new Set<NodeId>([pipeId]);
  let cursor = parents.get(pipeId) ?? null;
  while (cursor !== null && !seen.has(cursor)) {
    seen.add(cursor);
    if (doc.nodes[cursor]?.kind === "pipe") return cursor;
    cursor = parents.get(cursor) ?? null;
  }
  return null;
}

/**
 * Resolve the `defaultLength` a pipe would inherit if it omitted the field.
 * Only ancestor pipes with the same `flowAxis` participate; otherwise the
 * pipe's axis default applies (`"50%"` for x, `"fill"` for y).
 */
export function resolveInheritedDefaultLength(doc: LayoutDoc, pipeId: NodeId): DefaultLength {
  const node = doc.nodes[pipeId];
  if (!node || node.kind !== "pipe") return DEFAULT_DEFAULT_LENGTH;
  const axis = node.flowAxis;
  const axisDefault = defaultLengthForAxis(axis);
  let cursor = nearestAncestorPipeId(doc, pipeId);
  const seen = new Set<NodeId>([pipeId]);
  while (cursor !== null && !seen.has(cursor)) {
    seen.add(cursor);
    const ancestor = doc.nodes[cursor];
    if (ancestor?.kind === "pipe" && ancestor.flowAxis === axis) {
      const value = ancestor.defaultLength;
      if (value !== undefined) {
        if (value === null) return axisDefault;
        if (value === "fit" || value === "fill" || isMaxLengthValue(value)) return value;
        return axisDefault;
      }
    }
    cursor = nearestAncestorPipeId(doc, cursor);
  }
  return axisDefault;
}

/**
 * Resolve the `fillMinLength` a pipe would inherit if it omitted the field.
 * Only ancestor pipes with the same `flowAxis` participate; falls back to
 * `DEFAULT_FILL_MIN_LENGTH` (`"33%"`).
 */
export function resolveInheritedFillMinLength(
  doc: LayoutDoc,
  pipeId: NodeId,
): FillMinLength | null {
  const node = doc.nodes[pipeId];
  if (!node || node.kind !== "pipe") return DEFAULT_FILL_MIN_LENGTH;
  const axis = node.flowAxis;
  let cursor = nearestAncestorPipeId(doc, pipeId);
  const seen = new Set<NodeId>([pipeId]);
  while (cursor !== null && !seen.has(cursor)) {
    seen.add(cursor);
    const ancestor = doc.nodes[cursor];
    if (ancestor?.kind === "pipe" && ancestor.flowAxis === axis) {
      const value = ancestor.fillMinLength;
      if (value !== undefined) {
        if (value === null || isMaxLengthValue(value)) return value;
        return DEFAULT_FILL_MIN_LENGTH;
      }
    }
    cursor = nearestAncestorPipeId(doc, cursor);
  }
  return DEFAULT_FILL_MIN_LENGTH;
}

/** Effective splitter resize mode (pipe trait; default active root pipe). */
export function resolveResizeMode(doc: LayoutDoc, pipeId?: NodeId): ResizeMode {
  return resolvedTraitsForPipeOrActiveRoot(doc, pipeId)?.resizeMode ?? DEFAULT_RESIZE_MODE;
}

/** Effective title double-click action (pipe trait; default active root pipe). */
export function resolveTitleDoubleClick(
  doc: LayoutDoc,
  pipeId?: NodeId,
): TitleDoubleClickAction {
  return (
    resolvedTraitsForPipeOrActiveRoot(doc, pipeId)?.titleDoubleClick ??
    DEFAULT_TITLE_DOUBLE_CLICK
  );
}

/** Effective single tabs bar mode (pipe trait; default active root pipe). */
export function resolveSingleTabsBar(doc: LayoutDoc, pipeId?: NodeId): boolean {
  return resolvedTraitsForPipeOrActiveRoot(doc, pipeId)?.singleTabsBar ?? DEFAULT_SINGLE_TABS_BAR;
}

/** Effective max double-click interval in ms (pipe trait). */
export function resolveDoubleClickInterval(doc: LayoutDoc, pipeId?: NodeId): number {
  return (
    resolvedTraitsForPipeOrActiveRoot(doc, pipeId)?.doubleClickInterval ??
    DEFAULT_DOUBLE_CLICK_INTERVAL
  );
}

/** Effective drag-out surface choice (pipe trait). */
export function resolveDragOutPopout(
  doc: LayoutDoc,
  pipeId?: NodeId,
): DragOutPopoutAction {
  return (
    resolvedTraitsForPipeOrActiveRoot(doc, pipeId)?.dragOutPopout ?? DEFAULT_DRAG_OUT_POPOUT
  );
}

/** Effective drag backend preference (pipe trait). */
export function resolveDragBackend(doc: LayoutDoc, pipeId?: NodeId): DocDragBackend {
  return resolvedTraitsForPipeOrActiveRoot(doc, pipeId)?.dragBackend ?? DEFAULT_DRAG_BACKEND;
}

/** Effective long-press hold duration in ms (pipe trait). */
export function resolveLongPressDuration(doc: LayoutDoc, pipeId?: NodeId): number {
  return (
    resolvedTraitsForPipeOrActiveRoot(doc, pipeId)?.longPressDuration ??
    DEFAULT_LONG_PRESS_DURATION
  );
}

/** Resolved newPane paneType for a target pipe (default `"shell"`). */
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
    if (node.kind === "pipe") {
      for (let index = 0; index < node.children.length; index += 1) {
        const childId = node.children[index]!;
        if (!parents.has(childId)) {
          parents.set(childId, node.id);
          positions.set(childId, { parentId: node.id, index });
        }
      }
    } else if (node.kind === "stack") {
      for (let index = 0; index < node.items.length; index += 1) {
        const childId = node.items[index]!.nodeId;
        if (!parents.has(childId)) {
          parents.set(childId, node.id);
          positions.set(childId, { parentId: node.id, index });
        }
      }
    } else if (node.kind === "pane" && node.stackId) {
      if (!parents.has(node.stackId)) {
        parents.set(node.stackId, node.id);
        positions.set(node.stackId, { parentId: node.id, index: 0 });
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
        if (node.stackId) {
          visit(node.stackId);
        }
      } else if (node.kind === "pipe") {
        for (const child of node.children) {
          const childFirst = visit(child);
          if (found === null && childFirst !== null) found = childFirst;
        }
      } else if (node.kind === "stack") {
        const itemFirst = new Map<NodeId, PaneId | null>();
        for (const item of node.items) {
          const childFirst = visit(item.nodeId);
          itemFirst.set(item.nodeId, childFirst);
        }
        for (const candidateNodeId of orderedStackItemNodeIdsForFocus(node)) {
          const candidatePane = itemFirst.get(candidateNodeId);
          if (candidatePane) {
            found = candidatePane;
            break;
          }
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
export function resolvePipeTraits(doc: LayoutDoc, pipeId: NodeId): ResolvedPipeTraits {
  const cache = traitCacheFor(doc);
  const cached = cache.resolved.get(pipeId);
  if (cached) return cached;
  const node = doc.nodes[pipeId];
  if (!node || node.kind !== "pipe") return DEFAULT_PIPE_TRAITS;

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
    cursor = nearestAncestorPipeId(doc, current.id);
  }

  let traits: ResolvedPipeTraits = cursor
    ? (cache.resolved.get(cursor) ?? DEFAULT_PIPE_TRAITS)
    : DEFAULT_PIPE_TRAITS;
  for (let index = stack.length - 1; index >= 0; index -= 1) {
    const current = stack[index]!;
    const flow =
      current.flow === undefined ? traits.flow : current.flow === null ? "scroll" : current.flow;
    const gap =
      current.gap === undefined
        ? traits.gap
        : current.gap === null
          ? null
          : isGapValue(current.gap)
            ? current.gap
            : traits.gap;
    const stripPosition =
      current.stripPosition === undefined
        ? traits.stripPosition
        : current.stripPosition === null
          ? "bottom"
          : current.stripPosition === "bottom" ||
              current.stripPosition === "top" ||
              current.stripPosition === "left" ||
              current.stripPosition === "right"
            ? current.stripPosition
            : traits.stripPosition;
    const maxLength =
      current.maxLength === undefined
        ? traits.maxLength
        : current.maxLength === null || isMaxLengthValue(current.maxLength)
          ? current.maxLength
          : traits.maxLength;
    const axisDefault = defaultLengthForAxis(current.flowAxis);
    const ownDefaultLength = current.defaultLength;
    const defaultLength: DefaultLength =
      ownDefaultLength === undefined
        ? resolveInheritedDefaultLength(doc, current.id)
        : ownDefaultLength === null
          ? axisDefault
          : ownDefaultLength === "fit" ||
              ownDefaultLength === "fill" ||
              isMaxLengthValue(ownDefaultLength)
            ? ownDefaultLength
            : axisDefault;
    const ownFillMinLength = current.fillMinLength;
    const fillMinLength: FillMinLength | null =
      ownFillMinLength === undefined
        ? resolveInheritedFillMinLength(doc, current.id)
        : ownFillMinLength === null || isMaxLengthValue(ownFillMinLength)
          ? ownFillMinLength
          : resolveInheritedFillMinLength(doc, current.id);
    const minLength =
      current.minLength === undefined
        ? traits.minLength
        : current.minLength === null || isMaxLengthValue(current.minLength)
          ? current.minLength
          : traits.minLength;
    const newPaneType =
      current.newPaneType === undefined
        ? traits.newPaneType
        : current.newPaneType === null
          ? DEFAULT_NEW_PANE_TYPE
          : current.newPaneType.length > 0
            ? current.newPaneType
            : traits.newPaneType;
    const autoCloseEmpty =
      current.autoCloseEmpty === undefined
        ? traits.autoCloseEmpty
        : current.autoCloseEmpty === null
          ? DEFAULT_AUTO_CLOSE_EMPTY
          : current.autoCloseEmpty;
    const resizeMode =
      current.resizeMode === undefined
        ? traits.resizeMode
        : current.resizeMode === null
          ? DEFAULT_RESIZE_MODE
          : current.resizeMode === "push" || current.resizeMode === "split"
            ? current.resizeMode
            : traits.resizeMode;
    const titleDoubleClick =
      current.titleDoubleClick === undefined
        ? traits.titleDoubleClick
        : current.titleDoubleClick === null
          ? DEFAULT_TITLE_DOUBLE_CLICK
          : current.titleDoubleClick === "niri" ||
              current.titleDoubleClick === "web" ||
              current.titleDoubleClick === "screen"
            ? current.titleDoubleClick
            : traits.titleDoubleClick;
    const singleTabsBar =
      current.singleTabsBar === undefined
        ? traits.singleTabsBar
        : current.singleTabsBar === null
          ? DEFAULT_SINGLE_TABS_BAR
          : typeof current.singleTabsBar === "boolean"
            ? current.singleTabsBar
            : traits.singleTabsBar;
    const readDuration = (
      value: DurationMs | null | undefined,
      inherited: number,
      fallback: number,
    ): number => {
      if (value === undefined) return inherited;
      if (value === null) return fallback;
      return typeof value === "number" && Number.isFinite(value) && value > 0
        ? value
        : inherited;
    };
    const doubleClickInterval = readDuration(
      current.doubleClickInterval,
      traits.doubleClickInterval,
      DEFAULT_DOUBLE_CLICK_INTERVAL,
    );
    const longPressDuration = readDuration(
      current.longPressDuration,
      traits.longPressDuration,
      DEFAULT_LONG_PRESS_DURATION,
    );
    const dragOutPopout =
      current.dragOutPopout === undefined
        ? traits.dragOutPopout
        : current.dragOutPopout === null
          ? DEFAULT_DRAG_OUT_POPOUT
          : isDragOutPopoutAction(current.dragOutPopout)
            ? current.dragOutPopout
            : traits.dragOutPopout;
    const dragBackend =
      current.dragBackend === undefined
        ? traits.dragBackend
        : current.dragBackend === null
          ? DEFAULT_DRAG_BACKEND
          : isDocDragBackend(current.dragBackend)
            ? current.dragBackend
            : traits.dragBackend;
    const inputPriority =
      current.inputPriority === undefined
        ? cloneInputPriority(traits.inputPriority)
        : current.inputPriority === null
          ? cloneInputPriority(DEFAULT_INPUT_PRIORITY)
          : isInputPriority(current.inputPriority)
            ? cloneInputPriority(current.inputPriority)
            : cloneInputPriority(traits.inputPriority);
    traits = {
      flow,
      gap,
      stripPosition,
      maxLength,
      defaultLength,
      fillMinLength,
      minLength,
      newPaneType,
      autoCloseEmpty,
      resizeMode,
      titleDoubleClick,
      singleTabsBar,
      doubleClickInterval,
      longPressDuration,
      dragOutPopout,
      dragBackend,
      inputPriority,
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
  for (const node of Object.values(nodes)) {
    if (node.kind === "pipe") {
      const index = node.children.indexOf(nodeId);
      if (index !== -1) return { parentId: node.id, index };
    } else if (node.kind === "stack") {
      const index = node.items.findIndex((item) => item.nodeId === nodeId);
      if (index !== -1) return { parentId: node.id, index };
    } else if (node.kind === "pane" && node.stackId === nodeId) {
      return { parentId: node.id, index: 0 };
    }
  }
  return null;
}

/** Parent id lookup over a plain nodes map. */
export function parentOfNodes(
  nodes: Readonly<Record<NodeId, LayoutNode>>,
  nodeId: NodeId,
): NodeId | null {
  return findNodePositionInNodes(nodes, nodeId)?.parentId ?? null;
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
    if (node.kind === "pipe") {
      for (const child of node.children) visit(child);
    } else if (node.kind === "stack") {
      for (const item of node.items) visit(item.nodeId);
    } else if (node.kind === "pane" && node.stackId) {
      visit(node.stackId);
    }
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
      if (node.stackId) visit(node.stackId);
      return;
    }
    if (node.kind === "pipe") {
      for (const child of node.children) visit(child);
      return;
    }
    for (const item of node.items) visit(item.nodeId);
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
    if (node.kind === "pipe") {
      for (const child of node.children) {
        const found = visit(child);
        if (found !== null) return found;
      }
      return null;
    }
    for (const candidateNodeId of orderedStackItemNodeIdsForFocus(node)) {
      const found = visit(candidateNodeId);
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

// --- hidden (`_`-prefixed) entity helpers ---------------------------------

function cloneNodeRecord(node: LayoutNode): LayoutNode {
  return node.kind === "pipe"
    ? clonePipeRecord(node)
    : node.kind === "stack"
      ? cloneStackRecord(node)
      : clonePaneRecord(node);
}

function hasHiddenEntities(doc: LayoutDoc): boolean {
  for (const layer of doc.layers) {
    if (isHiddenId(layer.id)) return true;
  }
  for (const [id, node] of Object.entries(doc.nodes)) {
    if (isHiddenId(id)) return true;
    if (node.kind === "pane" && isHiddenId(node.stackId)) return true;
    if (node.kind === "stack") {
      for (const item of node.items) {
        if (isHiddenId(item.id) || isHiddenId(item.nodeId)) return true;
      }
    }
  }
  return false;
}

function fallbackActiveStackItemId(items: readonly StackItem[]): LayerId | undefined {
  for (let index = items.length - 1; index >= 0; index -= 1) {
    if (isStackItemInteractive(items[index]!)) return items[index]!.id;
  }
  for (let index = items.length - 1; index >= 0; index -= 1) {
    if (isStackItemVisible(items[index]!)) return items[index]!.id;
  }
  return items.at(-1)?.id;
}

function insertAtRelativePosition<T>(
  dest: T[],
  sourceList: readonly T[],
  sourceIndex: number,
  item: T,
  getKey: (entry: T) => string,
): void {
  for (let i = sourceIndex - 1; i >= 0; i -= 1) {
    const prevKey = getKey(sourceList[i]!);
    const destIdx = dest.findIndex((entry) => getKey(entry) === prevKey);
    if (destIdx !== -1) {
      dest.splice(destIdx + 1, 0, item);
      return;
    }
  }
  for (let i = sourceIndex + 1; i < sourceList.length; i += 1) {
    const nextKey = getKey(sourceList[i]!);
    const destIdx = dest.findIndex((entry) => getKey(entry) === nextKey);
    if (destIdx !== -1) {
      dest.splice(destIdx, 0, item);
      return;
    }
  }
  dest.push(item);
}

function copySubtreeIfFree(
  destNodes: Record<NodeId, LayoutNode>,
  sourceNodes: Readonly<Record<NodeId, LayoutNode>>,
  rootId: NodeId,
): boolean {
  if (!sourceNodes[rootId]) return false;
  const ids = collectSubtreeIds(sourceNodes, rootId);
  for (const id of ids) {
    if (destNodes[id] !== undefined) return false;
  }
  for (const id of ids) {
    const node = sourceNodes[id];
    if (node) destNodes[id] = cloneNodeRecord(node);
  }
  return true;
}

/**
 * Pure helper returning a valid `LayoutDoc` with all `_`-prefixed top-level
 * layers, `_`-prefixed stack items, `_`-prefixed `Pane.stackId` overlays, and
 * `_`-prefixed child nodes (plus their exclusive subtrees) removed.
 *
 * - Returns the exact same `doc` reference when no `_`-prefixed entities exist.
 * - Safety guard: if stripping `_`-prefixed layers would leave 0 layers,
 *   returns `doc` unchanged (never produces an invalid 0-layer doc).
 */
export function stripHiddenFromDoc(doc: LayoutDoc): LayoutDoc {
  if (!hasHiddenEntities(doc)) return doc;

  const remainingLayers = doc.layers
    .filter((layer) => !isHiddenId(layer.id))
    .map(cloneLayerRecord);
  if (remainingLayers.length === 0) return doc;

  const rootIds = new Set<NodeId>(remainingLayers.map((layer) => layer.rootId));
  const nodes: Record<NodeId, LayoutNode> = {};
  for (const [id, node] of Object.entries(doc.nodes)) {
    nodes[id] = cloneNodeRecord(node);
  }

  const emptiedNonRootPipes: NodeId[] = [];
  for (const node of Object.values(nodes)) {
    if (node.kind === "pipe") {
      const origLen = node.children.length;
      const nextChildren = node.children.filter(
        (childId) => !isHiddenId(childId) && Boolean(nodes[childId]),
      );
      if (nextChildren.length !== origLen) {
        node.children = nextChildren;
        if (origLen > 0 && nextChildren.length === 0 && !rootIds.has(node.id)) {
          emptiedNonRootPipes.push(node.id);
        }
      }
    } else if (node.kind === "stack") {
      const nextItems = node.items.filter(
        (item) =>
          !isHiddenId(item.id) &&
          !isHiddenId(item.nodeId) &&
          Boolean(nodes[item.nodeId]),
      );
      if (nextItems.length !== node.items.length) {
        node.items = nextItems;
        if (
          typeof node.activeItemId === "string" &&
          !nextItems.some((item) => item.id === node.activeItemId)
        ) {
          const fallback = fallbackActiveStackItemId(nextItems);
          if (fallback !== undefined) node.activeItemId = fallback;
          else delete node.activeItemId;
        }
      }
    } else if (node.kind === "pane") {
      if (node.stackId !== undefined && isHiddenId(node.stackId)) {
        delete node.stackId;
      }
    }
  }

  const queue = [...emptiedNonRootPipes];
  let guard = 0;
  while (queue.length > 0 && guard < 10_000) {
    guard += 1;
    const pipeId = queue.shift()!;
    const pipe = nodes[pipeId];
    if (!pipe || pipe.kind !== "pipe" || pipe.children.length > 0 || rootIds.has(pipeId)) {
      continue;
    }
    const parentId = parentOfNodes(nodes, pipeId);
    if (!parentId) continue;
    const parent = nodes[parentId];
    if (!parent || parent.kind !== "pipe") continue;
    const origLen = parent.children.length;
    const nextChildren = parent.children.filter((id) => id !== pipeId);
    if (nextChildren.length !== origLen) {
      parent.children = nextChildren;
      delete nodes[pipeId];
      if (origLen > 0 && nextChildren.length === 0 && !rootIds.has(parent.id)) {
        queue.push(parent.id);
      }
    }
  }

  const reachable = new Set<NodeId>();
  for (const layer of remainingLayers) {
    for (const id of collectSubtreeIds(nodes, layer.rootId)) reachable.add(id);
  }
  for (const id of Object.keys(nodes)) {
    if (!reachable.has(id)) delete nodes[id];
  }

  for (const layer of remainingLayers) {
    const panes = collectSubtreePaneIds(nodes, layer.rootId);
    if (layer.activePaneId && !panes.includes(layer.activePaneId)) {
      layer.activePaneId = null;
    }
    if (!layer.activePaneId) {
      layer.activePaneId = firstPaneInNodes(nodes, layer.rootId);
    }
  }
  ensureInteractiveLiveLayer(remainingLayers);
  const activeLayerId = interactiveActiveLayerId(remainingLayers, doc.activeLayerId);

  return {
    ...doc,
    layers: remainingLayers,
    nodes,
    activeLayerId,
  };
}

/**
 * Overlay `source`'s `_`-prefixed top-level layers (at their relative z-position,
 * with their owned nodes) and `_`-prefixed stack items / child nodes / overlay
 * stacks inside surviving containers onto `target` (used by undo/redo when
 * `syncHidden === false`). Returns `target` unchanged when neither document
 * contains `_`-prefixed entities.
 */
export function preserveHiddenEntities(target: LayoutDoc, source: LayoutDoc): LayoutDoc {
  if (!hasHiddenEntities(target) && !hasHiddenEntities(source)) return target;

  const targetOnlyHiddenLayers = target.layers.every((layer) => isHiddenId(layer.id));
  const sourceHiddenLayers = source.layers.filter((layer) => isHiddenId(layer.id));
  if (targetOnlyHiddenLayers && sourceHiddenLayers.length === 0) {
    return target;
  }

  const base = targetOnlyHiddenLayers ? null : stripHiddenFromDoc(target);
  const nodes: Record<NodeId, LayoutNode> = {};
  if (base) {
    for (const [id, node] of Object.entries(base.nodes)) {
      nodes[id] = cloneNodeRecord(node);
    }
  }
  const layers: Layer[] = base ? base.layers.map(cloneLayerRecord) : [];

  for (let sIdx = 0; sIdx < source.layers.length; sIdx += 1) {
    const layer = source.layers[sIdx]!;
    if (!isHiddenId(layer.id)) continue;
    if (layers.some((existing) => existing.id === layer.id)) continue;
    if (!copySubtreeIfFree(nodes, source.nodes, layer.rootId)) continue;
    insertAtRelativePosition(
      layers,
      source.layers,
      sIdx,
      cloneLayerRecord(layer),
      (entry) => entry.id,
    );
  }

  if (layers.length === 0) return target;

  const survivingNodeIds = base ? Object.keys(base.nodes) : [];
  for (const nodeId of survivingNodeIds) {
    const destNode = nodes[nodeId];
    const sourceNode = source.nodes[nodeId];
    if (!destNode || !sourceNode || destNode.kind !== sourceNode.kind) continue;

    if (destNode.kind === "pipe" && sourceNode.kind === "pipe") {
      for (let sIdx = 0; sIdx < sourceNode.children.length; sIdx += 1) {
        const childId = sourceNode.children[sIdx]!;
        if (!isHiddenId(childId)) continue;
        if (destNode.children.includes(childId)) continue;
        if (!copySubtreeIfFree(nodes, source.nodes, childId)) continue;
        insertAtRelativePosition(
          destNode.children,
          sourceNode.children,
          sIdx,
          childId,
          (id) => id,
        );
      }
    } else if (destNode.kind === "stack" && sourceNode.kind === "stack") {
      for (let sIdx = 0; sIdx < sourceNode.items.length; sIdx += 1) {
        const item = sourceNode.items[sIdx]!;
        if (!isHiddenId(item.id) && !isHiddenId(item.nodeId)) continue;
        if (destNode.items.some((existing) => existing.id === item.id)) continue;
        if (!copySubtreeIfFree(nodes, source.nodes, item.nodeId)) continue;
        const clonedItem = sanitizeStackItemRecord(item as unknown as Record<string, unknown>);
        if (!clonedItem) continue;
        insertAtRelativePosition(
          destNode.items,
          sourceNode.items,
          sIdx,
          clonedItem,
          (entry) => entry.id,
        );
      }
    } else if (destNode.kind === "pane" && sourceNode.kind === "pane") {
      if (
        destNode.stackId === undefined &&
        sourceNode.stackId !== undefined &&
        isHiddenId(sourceNode.stackId)
      ) {
        if (copySubtreeIfFree(nodes, source.nodes, sourceNode.stackId)) {
          destNode.stackId = sourceNode.stackId;
        }
      }
    }
  }

  for (const layer of layers) {
    const panes = collectSubtreePaneIds(nodes, layer.rootId);
    if (layer.activePaneId && !panes.includes(layer.activePaneId)) {
      layer.activePaneId = null;
    }
    if (!layer.activePaneId) {
      layer.activePaneId = firstPaneInNodes(nodes, layer.rootId);
    }
  }
  ensureInteractiveLiveLayer(layers);
  const preferredActive = layers.some((layer) => layer.id === target.activeLayerId)
    ? target.activeLayerId
    : source.activeLayerId;
  const activeLayerId = interactiveActiveLayerId(layers, preferredActive);

  return {
    ...(base ?? target),
    layers,
    nodes,
    activeLayerId,
  };
}
