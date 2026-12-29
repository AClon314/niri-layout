/**
 * Self-contained pure Layer / StackNode / Pane primitives for the stack-only
 * kernel. This module deliberately avoids runtime imports from the full Pipe
 * command/geometry/branch modules so bundling `@niri-layout/core/stack` stays
 * completely free of Pipe code.
 */
import corePackage from "../../package.json";
import type {
  CrossSize,
  Layer,
  LayerId,
  LayerPointerEvents,
  LayerWindow,
  LayerWindowState,
  LayerWorld,
  LayoutDoc,
  LayoutNode,
  NodeId,
  NodePosition,
  Pane,
  PaneId,
  ResolvedUiPreferences,
  Size,
  StackItem,
  StackNode,
  UiDensity,
  UiDragPreview,
  UiPreferences,
  UiPreferenceKey,
  UiShellEditor,
  UiTheme,
} from "../doc.ts";

export type {
  CrossSize,
  Layer,
  LayerId,
  LayerPointerEvents,
  LayerWindow,
  LayerWindowState,
  LayerWorld,
  LayoutDoc,
  LayoutNode,
  NodeId,
  NodePosition,
  Pane,
  PaneId,
  ResolvedUiPreferences,
  Size,
  StackItem,
  StackNode,
  UiDensity,
  UiDragPreview,
  UiPreferences,
  UiPreferenceKey,
  UiShellEditor,
  UiTheme,
};

/** Schema version of {@link LayoutDoc}; mirrors the package version. */
export const LAYOUT_VERSION: string = corePackage.version;

export const DEFAULT_LAYER_OPACITY = 1;
export const DEFAULT_LAYER_POINTER_EVENTS: LayerPointerEvents = "auto";
export const DEFAULT_LAYER_FOLLOW = true;

export const UI_PREFERENCE_KEYS = [
  "theme",
  "density",
  "dragPreview",
  "shellEditor",
  "flush",
  "fullPage",
] as const;

export const DEFAULT_UI_PREFERENCES: ResolvedUiPreferences = {
  theme: "auto",
  density: "auto",
  dragPreview: "label",
  shellEditor: "auto",
  flush: false,
  fullPage: false,
};

export const DANGEROUS_OBJECT_KEYS = new Set(["__proto__", "prototype", "constructor"]);

// --- generic record / id helpers -----------------------------------------

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (!isRecord(value)) return false;
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

export function isHiddenId(id: string | null | undefined): boolean {
  return typeof id === "string" && id.startsWith("_");
}

let idCounter = 0;

/** Monotonic id generator local to the stack kernel (deterministic in tests). */
export function nextStackId(prefix = "n"): string {
  idCounter += 1;
  return `${prefix}${idCounter.toString(36)}`;
}

/** Reset the local id counter (deterministic tests only). */
export function resetStackIdCounter(value = 0): void {
  idCounter = value;
}

// --- UI preferences -------------------------------------------------------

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

export function isUiPreferenceValue(key: UiPreferenceKey, value: unknown): boolean {
  return uiPreferenceValidationError(key, value) === null;
}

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

export function validateUiPreferencesField(
  value: unknown,
  errors: string[],
  pathPrefix = "ui",
): void {
  if (value === undefined) return;
  if (!isRecord(value)) {
    errors.push(`${pathPrefix}: expected an object`);
    return;
  }
  for (const key of UI_PREFERENCE_KEYS) {
    if (value[key] === undefined) continue;
    const reason = uiPreferenceValidationError(key, value[key]);
    if (reason) errors.push(`${pathPrefix}.${key}: ${reason}`);
  }
}

export function sanitizeUiPreferences(value: unknown): UiPreferences | undefined {
  if (!isRecord(value)) return undefined;
  const out: UiPreferences = {};
  for (const key of UI_PREFERENCE_KEYS) {
    const item = value[key];
    if (item === undefined) continue;
    if (uiPreferenceValidationError(key, item) !== null) continue;
    (out as Record<string, unknown>)[key] = item;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

export function pickDocUiFields(raw: {
  ui?: UiPreferences | undefined;
}): { ui?: UiPreferences } {
  const ui = sanitizeUiPreferences(raw.ui);
  return ui !== undefined ? { ui } : {};
}

// --- Layer / StackItem / Pane type guards & resolvers ---------------------

export function isLayerOpacity(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 1;
}

export function isLayerPointerEvents(value: unknown): value is LayerPointerEvents {
  return value === "auto" || value === "none";
}

export function isLayerFollow(value: unknown): value is boolean {
  return typeof value === "boolean";
}

export function isLayerName(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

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

export function resolveLayerWindow(layer: Pick<Layer, "window">): LayerWindow | null {
  const value = layer?.window;
  if (!isLayerWindow(value)) return null;
  return value.state === undefined
    ? { width: value.width, height: value.height }
    : { width: value.width, height: value.height, state: value.state };
}

export function isLayerWindowMinimized(layer: Pick<Layer, "window">): boolean {
  const value = layer?.window;
  return isLayerWindow(value) && value.state === "minimized";
}

export function isLayerWindowMaximized(layer: Pick<Layer, "window">): boolean {
  const value = layer?.window;
  return isLayerWindow(value) && value.state === "maximized";
}

export function resolveLayerOpacity(layer: Pick<Layer, "opacity">): number {
  const value = layer?.opacity;
  return isLayerOpacity(value) ? value : DEFAULT_LAYER_OPACITY;
}

export function resolveLayerPointerEvents(
  layer: Pick<Layer, "pointerEvents">,
): LayerPointerEvents {
  return layer?.pointerEvents === "none" ? "none" : DEFAULT_LAYER_POINTER_EVENTS;
}

export function resolveLayerFollow(
  layer: Pick<Layer, "follow"> | null | undefined,
): boolean {
  return layer?.follow === undefined ? DEFAULT_LAYER_FOLLOW : Boolean(layer.follow);
}

export function resolveLayerWorld(layer: Pick<Layer, "world">): LayerWorld {
  const world = layer?.world;
  if (typeof world !== "object" || world === null) return { x: 0, y: 0 };
  const x = typeof world.x === "number" && Number.isFinite(world.x) ? world.x : 0;
  const y = typeof world.y === "number" && Number.isFinite(world.y) ? world.y : 0;
  return { x, y };
}

export function isLayerVisible(layer: Layer): boolean {
  return layer.visible !== false;
}

export function isLayerLive(layer: Layer): boolean {
  return isLayerVisible(layer) && layer.detached !== true && !isLayerWindowMinimized(layer);
}

export function isLayerInteractive(layer: Layer): boolean {
  return isLayerLive(layer) && resolveLayerPointerEvents(layer) !== "none";
}

export function isStackItemVisible(item: Pick<StackItem, "visible">): boolean {
  return item.visible !== false;
}

export function resolveStackItemOpacity(item: Pick<StackItem, "opacity">): number {
  const value = item?.opacity;
  return isLayerOpacity(value) ? value : DEFAULT_LAYER_OPACITY;
}

export function resolveStackItemPointerEvents(
  item: Pick<StackItem, "pointerEvents">,
): LayerPointerEvents {
  return item?.pointerEvents === "none" ? "none" : DEFAULT_LAYER_POINTER_EVENTS;
}

export function resolveStackItemFollow(
  item: Pick<StackItem, "follow"> | null | undefined,
): boolean {
  return item?.follow === undefined ? DEFAULT_LAYER_FOLLOW : Boolean(item.follow);
}

export function resolveStackItemWorld(item: Pick<StackItem, "world">): LayerWorld {
  return resolveLayerWorld(item);
}

export function resolveStackItemWindow(item: Pick<StackItem, "window">): LayerWindow | null {
  return resolveLayerWindow(item);
}

export function isStackItemInteractive(
  item: Pick<StackItem, "visible" | "pointerEvents" | "window">,
): boolean {
  return (
    isStackItemVisible(item) &&
    !isLayerWindowMinimized(item) &&
    resolveStackItemPointerEvents(item) !== "none"
  );
}

export function isStack(node: LayoutNode | null | undefined): node is StackNode {
  return node?.kind === "stack";
}

export function isLayerGroup(doc: LayoutDoc, layer: Layer): boolean {
  return doc.nodes[layer.rootId]?.kind === "stack";
}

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

/** Interactive active layer id with the same fallbacks as the full core. */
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

export function liveActiveLayerId(
  layers: readonly Layer[],
  preferred: LayerId,
): LayerId {
  return interactiveActiveLayerId(layers, preferred);
}

/** Ensure at least one interactive live layer; mutates the given array copies. */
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

export function ensureLiveLayer(layers: Layer[]): void {
  ensureInteractiveLiveLayer(layers);
}

// --- schema helpers -------------------------------------------------------

export function isMaxLengthValue(value: unknown): value is string {
  if (typeof value !== "string") return false;
  return /^(?:0|(?:\d+(?:\.\d+)?|\.\d+)(?:%|px|vw|vh|vmin|vmax|cqmin|cqmax|dvw|dvh|svw|svh|lvw|lvh))$/.test(
    value,
  );
}

function isFiniteNonNegative(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

function isValidSize(value: unknown): value is Size {
  return value === "fit" || value === "fill" || isFiniteNonNegative(value);
}

function isValidCrossSize(value: unknown): value is CrossSize {
  return isValidSize(value) || isMaxLengthValue(value);
}

const STACK_ALLOWED_KEYS = new Set([
  "kind",
  "id",
  "label",
  "size",
  "crossSize",
  "minSize",
  "items",
  "activeItemId",
]);

const STACK_ITEM_ALLOWED_KEYS = new Set([
  "id",
  "nodeId",
  "name",
  "visible",
  "opacity",
  "pointerEvents",
  "follow",
  "world",
  "window",
]);

export function validateStackItemRecord(
  raw: unknown,
  path: string,
  errors: string[],
  options: { nodes?: Readonly<Record<string, unknown>> } = {},
): { id?: LayerId; nodeId?: NodeId } {
  if (!isPlainObject(raw)) {
    errors.push(`${path}: expected an object`);
    return {};
  }
  for (const key of Object.keys(raw)) {
    if (DANGEROUS_OBJECT_KEYS.has(key)) {
      errors.push(`${path}.${key}: forbidden key`);
      continue;
    }
    if (!STACK_ITEM_ALLOWED_KEYS.has(key)) {
      errors.push(`${path}.${key}: unknown field`);
    }
  }
  let validId: LayerId | undefined;
  if (typeof raw.id !== "string" || raw.id.length === 0) {
    errors.push(`${path}.id: expected a non-empty string`);
  } else if (DANGEROUS_OBJECT_KEYS.has(raw.id)) {
    errors.push(`${path}.id: forbidden key`);
  } else {
    validId = raw.id;
  }
  let validNodeId: NodeId | undefined;
  if (typeof raw.nodeId !== "string" || raw.nodeId.length === 0) {
    errors.push(`${path}.nodeId: expected a non-empty string`);
  } else if (DANGEROUS_OBJECT_KEYS.has(raw.nodeId)) {
    errors.push(`${path}.nodeId: forbidden key`);
  } else if (
    options.nodes &&
    !Object.prototype.hasOwnProperty.call(options.nodes, raw.nodeId)
  ) {
    errors.push(`${path}.nodeId: unknown node ${raw.nodeId}`);
  } else {
    validNodeId = raw.nodeId;
  }
  if (raw.name !== undefined && !isLayerName(raw.name)) {
    errors.push(`${path}.name: expected a non-empty trimmed string`);
  }
  if (raw.visible !== undefined && typeof raw.visible !== "boolean") {
    errors.push(`${path}.visible: expected boolean`);
  }
  if (raw.opacity !== undefined && !isLayerOpacity(raw.opacity)) {
    errors.push(`${path}.opacity: expected a finite number between 0 and 1`);
  }
  if (raw.pointerEvents !== undefined && !isLayerPointerEvents(raw.pointerEvents)) {
    errors.push(`${path}.pointerEvents: expected "auto" | "none"`);
  }
  if (raw.follow !== undefined && !isLayerFollow(raw.follow)) {
    errors.push(`${path}.follow: expected boolean`);
  }
  if (raw.world !== undefined && !isLayerWorld(raw.world)) {
    errors.push(`${path}.world: expected a plain object { x, y } with finite numbers`);
  }
  if (raw.window !== undefined && !isLayerWindow(raw.window)) {
    errors.push(`${path}.window: expected { width, height, state?: "minimized" | "maximized" }`);
  }
  return {
    ...(validId !== undefined ? { id: validId } : {}),
    ...(validNodeId !== undefined ? { nodeId: validNodeId } : {}),
  };
}

export function validateStackNodeRecord(
  raw: Record<string, unknown>,
  path: string,
  errors: string[],
  options: { nodes?: Readonly<Record<string, unknown>> } = {},
): void {
  if (!isPlainObject(raw)) {
    errors.push(`${path}: expected a plain object`);
    return;
  }
  for (const key of Object.keys(raw)) {
    if (DANGEROUS_OBJECT_KEYS.has(key)) {
      errors.push(`${path}.${key}: forbidden key`);
      continue;
    }
    if (!STACK_ALLOWED_KEYS.has(key)) {
      errors.push(`${path}.${key}: unknown field`);
    }
  }
  if (typeof raw.id !== "string" || raw.id.length === 0) {
    errors.push(`${path}.id: expected a non-empty string`);
  } else if (DANGEROUS_OBJECT_KEYS.has(raw.id)) {
    errors.push(`${path}.id: forbidden key`);
  }
  if (raw.label !== undefined && (typeof raw.label !== "string" || raw.label.length === 0)) {
    errors.push(`${path}.label: expected a non-empty label`);
  }
  if (raw.size !== undefined && !isValidSize(raw.size)) {
    errors.push(`${path}.size: expected a number | "fit" | "fill"`);
  }
  if (raw.crossSize !== undefined && !isValidCrossSize(raw.crossSize)) {
    errors.push(`${path}.crossSize: expected a number | "fit" | "fill" | CSS length`);
  }
  if (raw.minSize !== undefined && !isFiniteNonNegative(raw.minSize)) {
    errors.push(`${path}.minSize: expected a non-negative finite number`);
  }
  const seenItemIds = new Set<LayerId>();
  const seenNodeIds = new Set<NodeId>();
  if (!Array.isArray(raw.items)) {
    errors.push(`${path}.items: expected an array`);
  } else {
    for (let index = 0; index < raw.items.length; index += 1) {
      const itemPath = `${path}.items[${index}]`;
      const { id, nodeId } = validateStackItemRecord(raw.items[index], itemPath, errors, options);
      if (id !== undefined) {
        if (seenItemIds.has(id)) errors.push(`${itemPath}.id: duplicate item id ${id}`);
        else seenItemIds.add(id);
      }
      if (nodeId !== undefined) {
        if (seenNodeIds.has(nodeId)) errors.push(`${itemPath}.nodeId: duplicate item nodeId ${nodeId}`);
        else seenNodeIds.add(nodeId);
      }
    }
  }
  if (Object.prototype.hasOwnProperty.call(raw, "activeItemId")) {
    const active = raw.activeItemId;
    if (active !== null && typeof active !== "string") {
      errors.push(`${path}.activeItemId: expected string or null`);
    } else if (typeof active === "string" && Array.isArray(raw.items) && !seenItemIds.has(active)) {
      errors.push(`${path}.activeItemId: unknown item ${active}`);
    }
  }
}

export function sanitizePaneRecord(
  raw: Record<string, unknown>,
  fallbackId: string,
): Pane {
  const id = typeof raw.id === "string" && raw.id ? raw.id : fallbackId;
  const pane: Pane = { kind: "pane", id };
  if (typeof raw.title === "string") pane.title = raw.title;
  if (typeof raw.paneType === "string") pane.paneType = raw.paneType;
  if (isFiniteNonNegative(raw.minWidth)) pane.minWidth = raw.minWidth;
  if (isFiniteNonNegative(raw.minHeight)) pane.minHeight = raw.minHeight;
  if (isValidSize(raw.size)) pane.size = raw.size;
  if (isValidCrossSize(raw.crossSize)) pane.crossSize = raw.crossSize;
  if (typeof raw.stackId === "string" && raw.stackId.length > 0) pane.stackId = raw.stackId;
  if (raw.closeable === false) pane.closeable = false;
  if (raw.floatable === false) pane.floatable = false;
  if (raw.popoutable === false) pane.popoutable = false;
  return pane;
}

export function sanitizeStackItemRecord(raw: Record<string, unknown>): StackItem | null {
  const id = typeof raw.id === "string" && raw.id.length > 0 ? raw.id : null;
  const nodeId = typeof raw.nodeId === "string" && raw.nodeId.length > 0 ? raw.nodeId : null;
  if (!id || !nodeId) return null;
  const item: StackItem = { id, nodeId };
  if (typeof raw.name === "string") {
    const trimmed = raw.name.trim();
    if (trimmed.length > 0) item.name = trimmed;
  }
  if (raw.visible === false) item.visible = false;
  if (isLayerOpacity(raw.opacity) && raw.opacity !== 1) item.opacity = raw.opacity;
  if (raw.pointerEvents === "none") item.pointerEvents = "none";
  if (raw.follow === false) item.follow = false;
  if (isLayerWorld(raw.world) && (raw.world.x !== 0 || raw.world.y !== 0)) {
    item.world = { x: raw.world.x, y: raw.world.y };
  }
  if (isLayerWindow(raw.window)) {
    item.window =
      raw.window.state === undefined
        ? { width: raw.window.width, height: raw.window.height }
        : { width: raw.window.width, height: raw.window.height, state: raw.window.state };
  }
  return item;
}

export function sanitizeStackRecord(
  raw: Record<string, unknown>,
  fallbackId: string,
): StackNode {
  const id = typeof raw.id === "string" && raw.id.length > 0 ? raw.id : fallbackId;
  const items: StackItem[] = [];
  const seenIds = new Set<LayerId>();
  const seenNodes = new Set<NodeId>();
  if (Array.isArray(raw.items)) {
    for (const entry of raw.items) {
      if (!isRecord(entry)) continue;
      const sanitized = sanitizeStackItemRecord(entry);
      if (!sanitized) continue;
      if (seenIds.has(sanitized.id) || seenNodes.has(sanitized.nodeId)) continue;
      seenIds.add(sanitized.id);
      seenNodes.add(sanitized.nodeId);
      items.push(sanitized);
    }
  }
  const stack: StackNode = { kind: "stack", id, items };
  if (typeof raw.label === "string" && raw.label.length > 0) {
    stack.label = raw.label;
  }
  if (isValidSize(raw.size)) stack.size = raw.size;
  if (isValidCrossSize(raw.crossSize)) stack.crossSize = raw.crossSize;
  if (isFiniteNonNegative(raw.minSize)) stack.minSize = raw.minSize;
  if (raw.activeItemId === null) stack.activeItemId = null;
  else if (typeof raw.activeItemId === "string" && seenIds.has(raw.activeItemId)) {
    stack.activeItemId = raw.activeItemId;
  }
  return stack;
}

export function sanitizeLayerAttributes(
  layer: Pick<Layer, "id" | "rootId" | "activePaneId">,
  raw: Record<string, unknown>,
): Layer {
  const out: Layer = { id: layer.id, rootId: layer.rootId, activePaneId: layer.activePaneId };
  if (raw.visible === false) out.visible = false;
  if (raw.detached === true) out.detached = true;
  if (typeof raw.name === "string") {
    const trimmed = raw.name.trim();
    if (trimmed.length > 0) out.name = trimmed;
  }
  if (isLayerOpacity(raw.opacity) && raw.opacity !== 1) out.opacity = raw.opacity;
  if (raw.pointerEvents === "none") out.pointerEvents = "none";
  if (isLayerWorld(raw.world) && (raw.world.x !== 0 || raw.world.y !== 0)) {
    out.world = { x: raw.world.x, y: raw.world.y };
  }
  if (isLayerWindow(raw.window)) {
    out.window =
      raw.window.state === undefined
        ? { width: raw.window.width, height: raw.window.height }
        : { width: raw.window.width, height: raw.window.height, state: raw.window.state };
  }
  if (raw.follow === false) out.follow = false;
  return out;
}

export function clonePaneRecord(pane: Pane): Pane {
  return sanitizePaneRecord(pane as unknown as Record<string, unknown>, pane.id);
}

export function cloneStackItemRecord(item: StackItem): StackItem {
  return sanitizeStackItemRecord(item as unknown as Record<string, unknown>) ?? {
    id: item.id,
    nodeId: item.nodeId,
  };
}

export function cloneStackRecord(stack: StackNode): StackNode {
  return sanitizeStackRecord(stack as unknown as Record<string, unknown>, stack.id);
}

export function cloneLayerRecord(layer: Layer): Layer {
  return sanitizeLayerAttributes(layer, layer as unknown as Record<string, unknown>);
}

export function cloneNodeRecord(node: LayoutNode): LayoutNode {
  if (node.kind === "pane") return clonePaneRecord(node);
  if (node.kind === "stack") return cloneStackRecord(node);
  return node;
}

export function sanitizeNodeRecord(
  raw: Record<string, unknown>,
  fallbackId: string,
): LayoutNode {
  if (raw.kind === "stack") return sanitizeStackRecord(raw, fallbackId);
  return sanitizePaneRecord({ ...raw, kind: "pane" }, fallbackId);
}

// --- pure factories -------------------------------------------------------

export interface StackPaneInput {
  kind?: "pane";
  id?: PaneId;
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

export function createPane(input: StackPaneInput & { id: PaneId }): Pane {
  return sanitizePaneRecord(input as unknown as Record<string, unknown>, input.id);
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
    { kind: "stack", id, items, ...options } as unknown as Record<string, unknown>,
    id || nextStackId("stack"),
  );
}

export function createStackItem(input: StackItem): StackItem | null {
  return sanitizeStackItemRecord(input as unknown as Record<string, unknown>);
}

// --- document queries & traversal ----------------------------------------

export function getNode(doc: LayoutDoc, id: NodeId | null | undefined): LayoutNode | null {
  if (!id) return null;
  return doc.nodes[id] ?? null;
}

export function getPane(doc: LayoutDoc, id: NodeId | null | undefined): Pane | null {
  const node = getNode(doc, id);
  return node?.kind === "pane" ? node : null;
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

export function activePaneId(doc: LayoutDoc): PaneId | null {
  return activeLayer(doc)?.activePaneId ?? null;
}

export interface ParentPosition {
  parentId: NodeId;
  index: number;
}

export function findNodePositionInNodes(
  nodes: Readonly<Record<NodeId, LayoutNode>>,
  nodeId: NodeId,
): ParentPosition | null {
  for (const node of Object.values(nodes)) {
    if (node.kind === "stack") {
      const index = node.items.findIndex((item) => item.nodeId === nodeId);
      if (index !== -1) return { parentId: node.id, index };
    } else if (node.kind === "pane" && node.stackId === nodeId) {
      return { parentId: node.id, index: 0 };
    }
  }
  return null;
}

export function parentOfNodes(
  nodes: Readonly<Record<NodeId, LayoutNode>>,
  nodeId: NodeId,
): NodeId | null {
  return findNodePositionInNodes(nodes, nodeId)?.parentId ?? null;
}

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
    if (node.kind === "stack") {
      for (const item of node.items) visit(item.nodeId);
    } else if (node.kind === "pane" && node.stackId) {
      visit(node.stackId);
    }
  };
  visit(rootId);
  return out;
}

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
    if (node.kind === "stack") {
      for (const item of node.items) visit(item.nodeId);
    }
  };
  visit(rootId);
  return out;
}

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
    if (node.kind === "stack") {
      for (const candidateNodeId of orderedStackItemNodeIdsForFocus(node)) {
        const found = visit(candidateNodeId);
        if (found !== null) return found;
      }
    }
    return null;
  };
  return visit(rootId);
}

export interface StackTreeIndex {
  parents: Map<NodeId, NodeId>;
  positions: Map<NodeId, { parentId: NodeId; index: number }>;
  layerOf: Map<NodeId, Layer>;
  layerNodes: Map<LayerId, NodeId[]>;
  layerPanes: Map<LayerId, PaneId[]>;
  firstPane: Map<NodeId, PaneId | null>;
  tin: Map<NodeId, number>;
  tout: Map<NodeId, number>;
}

const treeIndexes = new WeakMap<LayoutDoc, StackTreeIndex>();

function stackTreeIndexFor(doc: LayoutDoc): StackTreeIndex {
  const cached = treeIndexes.get(doc);
  if (cached) return cached;
  const parents = new Map<NodeId, NodeId>();
  const positions = new Map<NodeId, { parentId: NodeId; index: number }>();
  for (const node of Object.values(doc.nodes)) {
    if (node.kind === "stack") {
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
        if (node.stackId) visit(node.stackId);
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
  const index: StackTreeIndex = {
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

export function layoutIndex(doc: LayoutDoc): StackTreeIndex {
  return stackTreeIndexFor(doc);
}

export function findNodePosition(doc: LayoutDoc, nodeId: NodeId): NodePosition | null {
  const position = stackTreeIndexFor(doc).positions.get(nodeId);
  return position ? { parentId: position.parentId, index: position.index } : null;
}

export function parentOf(doc: LayoutDoc, nodeId: NodeId): NodeId | null {
  return stackTreeIndexFor(doc).parents.get(nodeId) ?? null;
}

export function pathOf(doc: LayoutDoc, nodeId: NodeId): NodeId[] {
  const path: NodeId[] = [nodeId];
  const seen = new Set<NodeId>([nodeId]);
  let current: NodeId | null = nodeId;
  const parents = stackTreeIndexFor(doc).parents;
  while (current) {
    const parent: NodeId | null = parents.get(current) ?? null;
    if (!parent || seen.has(parent)) break;
    path.unshift(parent);
    seen.add(parent);
    current = parent;
  }
  return path;
}

export function isAncestor(doc: LayoutDoc, maybeAncestorId: NodeId, nodeId: NodeId): boolean {
  const index = stackTreeIndexFor(doc);
  const ancestorIn = index.tin.get(maybeAncestorId);
  const nodeIn = index.tin.get(nodeId);
  if (ancestorIn !== undefined && nodeIn !== undefined) {
    return ancestorIn <= nodeIn && index.tout.get(nodeId)! <= index.tout.get(maybeAncestorId)!;
  }
  return maybeAncestorId === nodeId || pathOf(doc, nodeId).includes(maybeAncestorId);
}

export function layerNodeIds(doc: LayoutDoc, layerId: LayerId): NodeId[] {
  return stackTreeIndexFor(doc).layerNodes.get(layerId)?.slice() ?? [];
}

export function layerPaneIds(doc: LayoutDoc, layerId: LayerId): PaneId[] {
  return stackTreeIndexFor(doc).layerPanes.get(layerId)?.slice() ?? [];
}

export function layerOfNode(doc: LayoutDoc, nodeId: NodeId): Layer | null {
  return stackTreeIndexFor(doc).layerOf.get(nodeId) ?? null;
}

export function detachedPaneIds(doc: LayoutDoc): PaneId[] {
  const placed = new Set<PaneId>();
  for (const layer of doc.layers) {
    for (const id of layerPaneIds(doc, layer.id)) placed.add(id);
  }
  return Object.keys(doc.nodes).filter((id) => doc.nodes[id]?.kind === "pane" && !placed.has(id));
}

export function allPaneIds(doc: LayoutDoc): PaneId[] {
  return Object.keys(doc.nodes).filter((id) => doc.nodes[id]?.kind === "pane");
}

export function paneCount(doc: LayoutDoc): number {
  return allPaneIds(doc).length;
}

export function firstPaneInSubtree(doc: LayoutDoc, nodeId: NodeId): PaneId | null {
  const index = stackTreeIndexFor(doc);
  if (index.firstPane.has(nodeId)) return index.firstPane.get(nodeId) ?? null;
  return firstPaneInNodes(doc.nodes, nodeId);
}

export function focusTargetInSubtree(
  doc: LayoutDoc,
  layer: Layer,
  childId: NodeId,
): PaneId | null {
  const active = layer.activePaneId;
  if (active && isAncestor(doc, childId, active)) return active;
  return firstPaneInSubtree(doc, childId);
}

// --- document validation --------------------------------------------------

export function validateStackLayoutDoc(doc: unknown): {
  ok: boolean;
  errors: string[];
} {
  const errors: string[] = [];
  if (!isRecord(doc)) return { ok: false, errors: ["doc: expected an object"] };
  if (doc.version !== LAYOUT_VERSION) {
    errors.push(`version: expected ${LAYOUT_VERSION}, got ${String(doc.version)}`);
  }
  for (const key of Object.keys(doc)) {
    if (key !== "version" && key !== "ui" && key !== "layers" && key !== "nodes" && key !== "activeLayerId") {
      errors.push(`${key}: unknown field`);
    }
  }
  validateUiPreferencesField(doc.ui, errors);
  if (!Array.isArray(doc.layers)) errors.push("layers: expected an array");
  else if (doc.layers.length === 0) errors.push("layers: expected at least one layer");
  if (!isRecord(doc.nodes)) {
    errors.push("nodes: expected an object");
    return { ok: false, errors };
  }
  const nodes = doc.nodes;
  for (const [key, value] of Object.entries(nodes)) {
    if (!isRecord(value)) {
      errors.push(`nodes.${key}: expected an object`);
      continue;
    }
    const id = typeof value.id === "string" && value.id ? value.id : key;
    if (value.id !== key) errors.push(`nodes.${key}: id mismatch (${String(value.id)})`);
    if (value.kind === "pane") {
      const pane = sanitizePaneRecord(value, id);
      if (pane.id !== key) errors.push(`nodes.${key}: id mismatch (${String(value.id)})`);
    } else if (value.kind === "stack") {
      validateStackNodeRecord(value, `nodes.${key}`, errors, { nodes });
    } else {
      errors.push(`nodes.${key}.kind: expected pane | stack`);
    }
  }
  const placed = new Map<NodeId, string>();
  const placedContainers = new Map<NodeId, string>();
  if (Array.isArray(doc.layers)) {
    const layerIds = new Set<string>();
    for (const [index, value] of doc.layers.entries()) {
      if (!isRecord(value)) {
        errors.push(`layers[${index}]: expected an object`);
        continue;
      }
      const layer = value as unknown as Layer;
      if (typeof layer.id !== "string" || layer.id.length === 0) {
        errors.push(`layers[${index}].id: expected a non-empty string`);
      } else if (layerIds.has(layer.id)) {
        errors.push(`layers[${index}].id: duplicate layer id ${layer.id}`);
      } else {
        layerIds.add(layer.id);
      }
      const root = typeof layer.rootId === "string" ? nodes[layer.rootId] : undefined;
      if (!isRecord(root)) errors.push(`layers[${index}].rootId: unknown node ${String(layer.rootId)}`);
      else if (root.kind !== "pane" && root.kind !== "stack") {
        errors.push(`layers[${index}].rootId: must be a pane or stack`);
      }
      if (value.visible !== undefined && typeof value.visible !== "boolean") {
        errors.push(`layers[${index}].visible: expected boolean`);
      }
      if (value.detached !== undefined && typeof value.detached !== "boolean") {
        errors.push(`layers[${index}].detached: expected boolean`);
      }
      if (value.name !== undefined && !isLayerName(value.name)) {
        errors.push(`layers[${index}].name: expected a non-empty trimmed string`);
      }
      if (value.opacity !== undefined && !isLayerOpacity(value.opacity)) {
        errors.push(`layers[${index}].opacity: expected a finite number between 0 and 1`);
      }
      if (value.pointerEvents !== undefined && !isLayerPointerEvents(value.pointerEvents)) {
        errors.push(`layers[${index}].pointerEvents: expected "auto" | "none"`);
      }
      if (value.world !== undefined && !isLayerWorld(value.world)) {
        errors.push(`layers[${index}].world: expected a plain object { x, y } with finite numbers`);
      }
      if (value.window !== undefined && !isLayerWindow(value.window)) {
        errors.push(`layers[${index}].window: expected { width, height, state?: "minimized" | "maximized" }`);
      }
      if (value.follow !== undefined && !isLayerFollow(value.follow)) {
        errors.push(`layers[${index}].follow: expected boolean`);
      }
      const visiting = new Set<NodeId>();
      const visit = (id: NodeId): void => {
        const node = nodes[id];
        if (!isRecord(node)) return;
        if (visiting.has(id)) {
          errors.push(`layers[${index}]: cycle at ${id}`);
          return;
        }
        visiting.add(id);
        if (node.kind === "pane") {
          const first = placed.get(id);
          if (first !== undefined) {
            errors.push(`layers[${index}]: pane ${id} is placed twice (${first} and ${layer.id})`);
          } else {
            placed.set(id, layer.id);
          }
          if (typeof node.stackId === "string") visit(node.stackId);
        } else if (node.kind === "stack") {
          const first = placedContainers.get(id);
          if (first !== undefined) {
            errors.push(`layers[${index}]: stack ${id} is placed twice (${first} and ${layer.id})`);
          } else {
            placedContainers.set(id, layer.id);
          }
          const items = Array.isArray(node.items) ? node.items : [];
          for (const item of items) {
            if (isRecord(item) && typeof item.nodeId === "string") visit(item.nodeId);
          }
        }
        visiting.delete(id);
      };
      if (typeof layer.rootId === "string") visit(layer.rootId);
    }
    const interactiveLayers = new Set<string>();
    for (const value of doc.layers) {
      if (!isRecord(value) || typeof value.id !== "string") continue;
      if (
        value.visible !== false &&
        value.detached !== true &&
        value.pointerEvents !== "none" &&
        !isLayerWindowMinimized(value as unknown as Layer)
      ) {
        interactiveLayers.add(value.id);
      }
    }
    if (doc.layers.length > 0 && interactiveLayers.size === 0) {
      errors.push("layers: expected at least one interactive live layer");
    }
    if (
      doc.activeLayerId !== undefined &&
      typeof doc.activeLayerId === "string" &&
      !layerIds.has(doc.activeLayerId)
    ) {
      errors.push(`activeLayerId: ${doc.activeLayerId} is not a layer`);
    } else if (
      typeof doc.activeLayerId === "string" &&
      layerIds.has(doc.activeLayerId) &&
      !interactiveLayers.has(doc.activeLayerId)
    ) {
      errors.push(`activeLayerId: ${doc.activeLayerId} must refer to an interactive live layer`);
    }
  }
  for (const [id, node] of Object.entries(nodes)) {
    if (isRecord(node) && node.kind === "pane" && !placed.has(id)) {
      errors.push(`nodes.${id}: pane is not placed in any layer`);
    }
  }
  return { ok: errors.length === 0, errors };
}

// --- hidden (`_`-prefixed) entity preservation ----------------------------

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

export function stripHiddenFromDoc(doc: LayoutDoc): LayoutDoc {
  if (!hasHiddenEntities(doc)) return doc;

  const remainingLayers = doc.layers
    .filter((layer) => !isHiddenId(layer.id))
    .map(cloneLayerRecord);
  if (remainingLayers.length === 0) return doc;

  const nodes: Record<NodeId, LayoutNode> = {};
  for (const [id, node] of Object.entries(doc.nodes)) {
    nodes[id] = cloneNodeRecord(node);
  }

  for (const node of Object.values(nodes)) {
    if (node.kind === "stack") {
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

    if (destNode.kind === "stack" && sourceNode.kind === "stack") {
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

// --- createStackLayout ----------------------------------------------------

export interface StackLayoutPaneInput {
  kind?: "pane";
  id?: PaneId;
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

export interface StackLayoutItemInput {
  id?: LayerId;
  node: StackLayoutNodeInput;
  name?: string;
  visible?: boolean;
  opacity?: number;
  pointerEvents?: LayerPointerEvents;
  follow?: boolean;
  world?: LayerWorld;
  window?: LayerWindow;
}

export interface StackLayoutStackInput {
  kind: "stack";
  id?: NodeId;
  label?: string;
  size?: Size;
  crossSize?: CrossSize;
  minSize?: number;
  items?: StackLayoutItemInput[];
  activeItemId?: LayerId | null;
}

export type StackLayoutNodeInput = StackLayoutPaneInput | StackLayoutStackInput;

export interface StackLayoutLayerInput {
  id?: LayerId;
  root: StackLayoutNodeInput;
  activePaneId?: PaneId | null;
  visible?: boolean;
  detached?: boolean;
  name?: string;
  opacity?: number;
  pointerEvents?: LayerPointerEvents;
  world?: LayerWorld;
  window?: LayerWindow;
  follow?: boolean;
}

export interface CreateStackLayoutInput {
  layers?: StackLayoutLayerInput[];
  panes?: Record<PaneId, StackLayoutPaneInput>;
  ui?: UiPreferences;
  activeLayerId?: LayerId;
}

/**
 * Build a pure Stack/Pane `LayoutDoc` (no Pipe nodes). The result is fully
 * compatible with the shared `LayoutDoc` schema and can be handed to the full
 * `@niri-layout/core` package.
 */
export function createStackLayout(input: CreateStackLayoutInput = {}): LayoutDoc {
  const nodes: Record<NodeId, LayoutNode> = {};
  const placed = new Set<NodeId>();

  for (const [id, paneInput] of Object.entries(input.panes ?? {})) {
    const pane = sanitizePaneRecord(
      { ...(paneInput as unknown as Record<string, unknown>), id: paneInput.id || id },
      paneInput.id || id,
    );
    nodes[pane.id] = pane;
  }

  const buildNode = (nodeInput: StackLayoutNodeInput): NodeId | null => {
    if (nodeInput.kind === "stack") {
      const id = nodeInput.id ?? nextStackId("stack");
      const builtItems: StackItem[] = [];
      for (const itemInput of nodeInput.items ?? []) {
        const childId = buildNode(itemInput.node);
        if (!childId) continue;
        if (placed.has(childId) && nodes[childId]?.kind === "pane") continue;
        placed.add(childId);
        const item = sanitizeStackItemRecord({
          ...(itemInput as unknown as Record<string, unknown>),
          id: itemInput.id || nextStackId("item"),
          nodeId: childId,
        });
        if (item) builtItems.push(item);
      }
      const stack = sanitizeStackRecord(
        {
          ...(nodeInput as unknown as Record<string, unknown>),
          id,
          items: builtItems,
        },
        id,
      );
      nodes[stack.id] = stack;
      return stack.id;
    }
    const paneInput = nodeInput as StackLayoutPaneInput;
    const id = paneInput.id || nextStackId("p");
    const pane = sanitizePaneRecord(
      { ...(paneInput as unknown as Record<string, unknown>), id },
      id,
    );
    nodes[pane.id] = pane;
    return pane.id;
  };

  const layers: Layer[] = [];
  const layerInputs: StackLayoutLayerInput[] =
    input.layers && input.layers.length > 0
      ? input.layers
      : [{ root: { kind: "stack", items: [] } }];
  for (const layerInput of layerInputs) {
    const rootId = buildNode(layerInput.root) ?? nextStackId("stack");
    const layerId = layerInput.id || nextStackId("layer");
    const requested = layerInput.activePaneId ?? null;
    const layerPanes = collectSubtreePaneIds(nodes, rootId);
    const active =
      requested && layerPanes.includes(requested)
        ? requested
        : firstPaneInNodes(nodes, rootId);
    const layer = sanitizeLayerAttributes(
      { id: layerId, rootId, activePaneId: active },
      layerInput as unknown as Record<string, unknown>,
    );
    layers.push(layer);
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
    ...pickDocUiFields(input),
    layers,
    nodes,
    activeLayerId,
  };
}
