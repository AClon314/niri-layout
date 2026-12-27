/**
 * Single schema field table for the current LayoutDoc version.
 *
 * createPane / createPipe / validate / repair / clone / serialize and the
 * command sanitizers all walk these descriptors, so a new persisted field is
 * added once (plus its TypeScript type) instead of in five whitelists.
 */
import type {
  CrossSize,
  DefaultLength,
  DocDragBackend,
  DragOutPopoutAction,
  InputPriority,
  Layer,
  LayerId,
  LayoutNode,
  NodeId,
  Pane,
  Pipe,
  ResizeMode,
  Size,
  StackItem,
  StackNode,
  StripPosition,
  TitleDoubleClickAction,
  UiPreferences,
  UiPreferenceKey,
} from "./doc.ts";
import {
  DEFAULT_INPUT_PRIORITY,
  UI_PREFERENCE_KEYS,
  isInputPriority,
  isLayerFollow,
  isLayerName,
  isLayerOpacity,
  isLayerPointerEvents,
  isLayerWindow,
  isLayerWorld,
  sameInputPriority,
  uiPreferenceValidationError,
} from "./doc.ts";

export type SchemaFieldKind =
  | "string"
  | "paneType"
  | "stackId"
  | "closeable"
  | "ungroupable"
  | "nonNegative"
  | "size"
  | "crossSize"
  | "flowAxis"
  | "children"
  | "flow"
  | "autoCloseEmpty"
  | "label"
  | "color"
  | "gap"
  | "stripPosition"
  | "maxLength"
  | "defaultLength"
  | "minLength"
  | "newPaneType"
  | "activePaneId"
  | "visible"
  | "detached"
  | "layerName"
  | "layerOpacity"
  | "layerPointerEvents"
  | "layerWorld"
  | "layerWindow"
  | "layerFollow"
  | "resizeMode"
  | "titleDoubleClick"
  | "dragOutPopout"
  | "dragBackend"
  | "singleTabsBar"
  | "duration"
  | "inputPriority"
  | "uiPreferences";

export interface SchemaField {
  readonly key: string;
  readonly kind: SchemaFieldKind;
}

/** Special density-aware root gap token accepted by `gap` traits. */
export const LAYOUT_GAP_TOKEN = "var(--layout-gap)";

/** True for a valid `maxLength` CSS length token (never `"none"`/`""`). */
export function isMaxLengthValue(value: unknown): value is string {
  if (typeof value !== "string") return false;
  return /^(?:0|(?:\d+(?:\.\d+)?|\.\d+)(?:%|px|vw|vh|vmin|vmax|cqmin|cqmax|dvw|dvh|svw|svh|lvw|lvh))$/.test(
    value,
  );
}

/** True for a valid pipe gap: non-negative finite px or CSS length token. */
export function isGapValue(value: unknown): value is number | string {
  if (typeof value === "number") return Number.isFinite(value) && value >= 0;
  if (typeof value !== "string") return false;
  return value === LAYOUT_GAP_TOKEN || isMaxLengthValue(value);
}

const isFiniteNonNegative = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value) && value >= 0;

const isValidSize = (value: unknown): value is Size =>
  value === "fit" || value === "fill" || isFiniteNonNegative(value);

const isValidCrossSize = (value: unknown): value is CrossSize =>
  isValidSize(value) || isMaxLengthValue(value);

/** True for a valid `defaultLength` token (CSS length or intrinsic/fill). */
export function isDefaultLengthValue(value: unknown): value is DefaultLength {
  return value === "fit" || value === "fill" || isMaxLengthValue(value);
}

const isStripPosition = (value: unknown): value is StripPosition =>
  value === "bottom" || value === "top" || value === "left" || value === "right";

const isFlow = (value: unknown): value is "scroll" | "tabs" | null =>
  value === "scroll" || value === "tabs" || value === null;

const isNewPaneType = (value: unknown): value is string | null =>
  value === null || (typeof value === "string" && value.length > 0);

/** Document-level global fields (stored on LayoutDoc, never inherited). */
export const DOC_GLOBAL_FIELDS: readonly SchemaField[] = [
  { key: "resizeMode", kind: "resizeMode" },
  { key: "titleDoubleClick", kind: "titleDoubleClick" },
  { key: "dragOutPopout", kind: "dragOutPopout" },
  { key: "dragBackend", kind: "dragBackend" },
  { key: "singleTabsBar", kind: "singleTabsBar" },
  { key: "doubleClickInterval", kind: "duration" },
  { key: "longPressDuration", kind: "duration" },
  { key: "inputPriority", kind: "inputPriority" },
  { key: "ui", kind: "uiPreferences" },
];

/** Layer fields other than the structural id/rootId traversal keys. */
export const LAYER_FIELDS: readonly SchemaField[] = [
  { key: "activePaneId", kind: "activePaneId" },
  { key: "visible", kind: "visible" },
  { key: "detached", kind: "detached" },
  { key: "name", kind: "layerName" },
  { key: "opacity", kind: "layerOpacity" },
  { key: "pointerEvents", kind: "layerPointerEvents" },
  { key: "world", kind: "layerWorld" },
  { key: "window", kind: "layerWindow" },
  { key: "follow", kind: "layerFollow" },
];

/** Optional pane fields (kind + id are structural). */
export const PANE_FIELDS: readonly SchemaField[] = [
  { key: "title", kind: "string" },
  { key: "paneType", kind: "paneType" },
  { key: "minWidth", kind: "nonNegative" },
  { key: "minHeight", kind: "nonNegative" },
  { key: "size", kind: "size" },
  { key: "crossSize", kind: "crossSize" },
  { key: "stackId", kind: "stackId" },
  { key: "closeable", kind: "closeable" },
];

/** Optional stack node fields (kind + id + items are structural). */
export const STACK_FIELDS: readonly SchemaField[] = [
  { key: "label", kind: "label" },
  { key: "size", kind: "size" },
  { key: "crossSize", kind: "crossSize" },
  { key: "minSize", kind: "nonNegative" },
  { key: "activeItemId", kind: "activePaneId" },
];

/** Optional fields of a StackItem (id + nodeId are structural). */
export const STACK_ITEM_FIELDS: readonly SchemaField[] = [
  { key: "name", kind: "layerName" },
  { key: "visible", kind: "visible" },
  { key: "opacity", kind: "layerOpacity" },
  { key: "pointerEvents", kind: "layerPointerEvents" },
  { key: "follow", kind: "layerFollow" },
  { key: "world", kind: "layerWorld" },
  { key: "window", kind: "layerWindow" },
];

export const DANGEROUS_OBJECT_KEYS = new Set(["__proto__", "prototype", "constructor"]);
export const STACK_ALLOWED_KEYS = new Set([
  "kind",
  "id",
  "items",
  ...STACK_FIELDS.map((field) => field.key),
]);
export const STACK_ITEM_ALLOWED_KEYS = new Set([
  "id",
  "nodeId",
  ...STACK_ITEM_FIELDS.map((field) => field.key),
]);

/** Structural pipe fields validated in addition to PIPE_FIELDS. */
export const PIPE_STRUCTURAL_FIELDS: readonly SchemaField[] = [
  { key: "flowAxis", kind: "flowAxis" },
  { key: "children", kind: "children" },
];

/** Optional pipe fields (kind + id + flowAxis + children are structural). */
export const PIPE_FIELDS: readonly SchemaField[] = [
  { key: "flow", kind: "flow" },
  { key: "size", kind: "size" },
  { key: "crossSize", kind: "crossSize" },
  { key: "minSize", kind: "nonNegative" },
  { key: "label", kind: "label" },
  { key: "color", kind: "color" },
  { key: "gap", kind: "gap" },
  { key: "stripPosition", kind: "stripPosition" },
  { key: "maxLength", kind: "maxLength" },
  { key: "defaultLength", kind: "defaultLength" },
  { key: "minLength", kind: "minLength" },
  { key: "newPaneType", kind: "newPaneType" },
  { key: "autoCloseEmpty", kind: "autoCloseEmpty" },
  { key: "ungroupable", kind: "ungroupable" },
];

/** Fields that are valid only on a LayoutDoc (rejected on node objects). */
export const GLOBAL_FIELDS_FORBIDDEN_ON_NODES = [
  "resizeMode",
  "titleDoubleClick",
  "dragOutPopout",
  "dragBackend",
  "singleTabsBar",
  "doubleClickInterval",
  "longPressDuration",
  "inputPriority",
  "ui",
] as const;

/** Error message suffix for a field value, or null when accepted. */
export function fieldValidationError(
  field: SchemaField,
  value: unknown,
  ctx?: { key: string; nodes?: Readonly<Record<NodeId, LayoutNode>> },
): string | null {
  switch (field.kind) {
    case "string":
    case "paneType":
    case "color":
      return typeof value === "string" ? null : "expected string";
    case "stackId": {
      if (typeof value !== "string" || value.length === 0) {
        return "expected a non-empty stack node id";
      }
      if (ctx?.nodes) {
        const target = ctx.nodes[value];
        if (!target) return `unknown stack node ${value}`;
        if (target.kind !== "stack") return `node ${value} must be a stack`;
      }
      return null;
    }
    case "nonNegative":
      return isFiniteNonNegative(value) ? null : "expected a non-negative finite number";
    case "size":
      return isValidSize(value) ? null : 'expected a number | "fit" | "fill"';
    case "crossSize":
      return isValidCrossSize(value)
        ? null
        : 'expected a number | "fit" | "fill" | CSS length';
    case "flowAxis":
      return value === "x" || value === "y" ? null : 'expected "x" | "y"';
    case "children": {
      if (!Array.isArray(value)) return "expected an array";
      const seen = new Set<NodeId>();
      for (const childId of value) {
        if (typeof childId !== "string") return "expected string ids";
        if (seen.has(childId)) return `duplicate child ${childId}`;
        seen.add(childId);
        if (ctx?.nodes && !ctx.nodes[childId]) return `unknown node ${childId}`;
      }
      return null;
    }
    case "flow":
      return isFlow(value) ? null : 'expected "scroll" | "tabs" | null';
    case "autoCloseEmpty":
      return value === undefined || value === null || typeof value === "boolean"
        ? null
        : "expected boolean or null";
    case "label":
      return typeof value === "string" && value.length > 0
        ? null
        : "expected a non-empty pipe name";
    case "gap":
      return value === undefined || value === null || isGapValue(value)
        ? null
        : "expected a non-negative finite number, CSS length, or null";
    case "stripPosition":
      return value === undefined || value === null || isStripPosition(value)
        ? null
        : 'expected "bottom" | "top" | "left" | "right" | null';
    case "maxLength":
      return value === undefined || value === null || isMaxLengthValue(value)
        ? null
        : 'expected a CSS length (e.g. "100%" | "100cqmin") | null (unlimited)';
    case "defaultLength":
      return value === undefined || value === null || isDefaultLengthValue(value)
        ? null
        : 'expected a CSS length | "fit" | "fill" | null';
    case "minLength":
      return value === undefined || value === null || isMaxLengthValue(value)
        ? null
        : 'expected a CSS length or null';
    case "newPaneType":
      return value === undefined || isNewPaneType(value)
        ? null
        : "expected a non-empty string or null";
    case "activePaneId":
      return value === null || typeof value === "string" ? null : "expected string or null";
    case "visible":
    case "detached":
    case "closeable":
    case "ungroupable":
      return typeof value === "boolean" ? null : "expected boolean";
    case "layerName":
      return isLayerName(value) ? null : "expected a non-empty trimmed string";
    case "layerOpacity":
      return isLayerOpacity(value) ? null : "expected a finite number between 0 and 1";
    case "layerPointerEvents":
      return isLayerPointerEvents(value) ? null : 'expected "auto" | "none"';
    case "layerWorld":
      return isLayerWorld(value)
        ? null
        : "expected a plain object { x, y } with finite numbers and no extra keys";
    case "layerWindow":
      return isLayerWindow(value)
        ? null
        : 'expected { width, height, state?: "minimized" | "maximized" }';
    case "layerFollow":
      return isLayerFollow(value) ? null : "expected boolean";
    case "resizeMode":
      return value === undefined || value === "push" || value === "split"
        ? null
        : 'expected "push" | "split"';
    case "titleDoubleClick":
      return value === undefined || value === "niri" || value === "web" || value === "screen"
        ? null
        : 'expected "niri" | "web" | "screen"';
    case "dragOutPopout":
      return value === undefined ||
        value === "none" ||
        value === "auto" ||
        value === "pip" ||
        value === "window" ||
        value === "tab"
        ? null
        : 'expected "none" | "auto" | "pip" | "window" | "tab"';
    case "dragBackend":
      return value === undefined ||
        value === "auto" ||
        value === "pointer" ||
        value === "native"
        ? null
        : 'expected "auto" | "pointer" | "native"';
    case "singleTabsBar":
      return value === undefined || typeof value === "boolean" ? null : "expected boolean";
    case "duration":
      return value === undefined ||
        (typeof value === "number" && Number.isFinite(value) && value > 0)
        ? null
        : "expected a positive finite number";
    case "inputPriority":
      return value === undefined || isInputPriority(value)
        ? null
        : 'expected { shortcuts, gestures } orders of "layout" | "host" | "pane"';
    case "uiPreferences":
      return value === undefined || isRecord(value) ? null : "expected an object";
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (!isRecord(value)) return false;
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

const FORBIDDEN_GLOBAL_FIELD_SET = new Set<string>(GLOBAL_FIELDS_FORBIDDEN_ON_NODES);

/** Validate a single StackItem record; appends path-prefixed errors. */
export function validateStackItemRecord(
  raw: unknown,
  path: string,
  errors: string[],
  options: {
    nodes?: Readonly<Record<string, unknown>>;
    strictJson?: boolean;
  } = {},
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
  } else {
    if (options.nodes && !Object.prototype.hasOwnProperty.call(options.nodes, raw.nodeId)) {
      errors.push(`${path}.nodeId: unknown node ${raw.nodeId}`);
    } else {
      validNodeId = raw.nodeId;
    }
  }
  for (const field of STACK_ITEM_FIELDS) {
    if (!Object.prototype.hasOwnProperty.call(raw, field.key)) continue;
    const value = raw[field.key];
    if (value === undefined) {
      if (options.strictJson) errors.push(`${path}.${field.key}: expected a JSON value`);
      continue;
    }
    const err = fieldError(field, `${path}.${field.key}`, value);
    if (err) errors.push(err);
  }
  return {
    ...(validId !== undefined ? { id: validId } : {}),
    ...(validNodeId !== undefined ? { nodeId: validNodeId } : {}),
  };
}

/** Validate a StackNode record (fields, items, activeItemId, forbidden/unknown keys). */
export function validateStackNodeRecord(
  raw: Record<string, unknown>,
  path: string,
  errors: string[],
  options: {
    nodes?: Readonly<Record<string, unknown>>;
    strictJson?: boolean;
  } = {},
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
    if (FORBIDDEN_GLOBAL_FIELD_SET.has(key)) {
      errors.push(`${path}.${key}: ${key} is a global document property`);
      continue;
    }
    if (key === "window") {
      errors.push(`${path}.window: window is a layer property`);
      continue;
    }
    if (!STACK_ALLOWED_KEYS.has(key)) {
      errors.push(`${path}.${key}: unknown field`);
    }
  }
  for (const field of STACK_FIELDS) {
    if (field.key === "activeItemId") continue;
    if (!Object.prototype.hasOwnProperty.call(raw, field.key)) continue;
    const value = raw[field.key];
    if (value === undefined) {
      if (options.strictJson) errors.push(`${path}.${field.key}: expected a JSON value`);
      continue;
    }
    const err = fieldError(field, `${path}.${field.key}`, value);
    if (err) errors.push(err);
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
        if (seenItemIds.has(id)) {
          errors.push(`${itemPath}.id: duplicate item id ${id}`);
        } else {
          seenItemIds.add(id);
        }
      }
      if (nodeId !== undefined) {
        if (seenNodeIds.has(nodeId)) {
          errors.push(`${itemPath}.nodeId: duplicate item nodeId ${nodeId}`);
        } else {
          seenNodeIds.add(nodeId);
        }
      }
    }
  }
  if (Object.prototype.hasOwnProperty.call(raw, "activeItemId")) {
    const active = raw.activeItemId;
    if (active === undefined) {
      if (options.strictJson) errors.push(`${path}.activeItemId: expected a JSON value`);
    } else if (active !== null && typeof active !== "string") {
      errors.push(`${path}.activeItemId: expected string or null`);
    } else if (typeof active === "string" && Array.isArray(raw.items) && !seenItemIds.has(active)) {
      errors.push(`${path}.activeItemId: unknown item ${active}`);
    }
  }
}

/** Validate the optional `ui` preference object and report `ui.<key>` paths. */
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
    const reason = uiPreferenceValidationError(key as UiPreferenceKey, value[key]);
    if (reason) errors.push(`${pathPrefix}.${key}: ${reason}`);
  }
}

/** Sanitize `ui` preferences: keep valid known fields in stable key order. */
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

/** Path-prefixed error for validate, matching the historical wording. */
export function fieldError(
  field: SchemaField,
  path: string,
  value: unknown,
  ctx?: { key: string; nodes?: Readonly<Record<NodeId, LayoutNode>> },
): string | null {
  const reason = fieldValidationError(field, value, ctx);
  if (reason === null) return null;
  return `${path}: ${reason}`;
}

/** Multi-error child-list validation (kept exact with historical messages). */
export function validateChildrenField(
  path: string,
  value: unknown,
  nodes: Readonly<Record<string, unknown>>,
): string[] {
  const errors: string[] = [];
  if (!Array.isArray(value)) return [`${path}: expected an array`];
  const seen = new Set<NodeId>();
  for (const childId of value) {
    if (typeof childId !== "string") {
      errors.push(`${path}: expected string ids`);
      continue;
    }
    if (seen.has(childId)) errors.push(`${path}: duplicate child ${childId}`);
    seen.add(childId);
    if (!nodes[childId]) errors.push(`${path}: unknown node ${childId}`);
  }
  return errors;
}

/** Validate the document-level global fields. */
export function validateDocGlobalFields(doc: Record<string, unknown>, errors: string[]): void {
  for (const field of DOC_GLOBAL_FIELDS) {
    if (field.kind === "uiPreferences") {
      validateUiPreferencesField(doc[field.key], errors);
      continue;
    }
    const error = fieldError(field, field.key, doc[field.key]);
    if (error) errors.push(error);
  }
}

/** Sanitize one optional field for create/repair/commands. undefined = omit. */
export function sanitizeFieldValue(field: SchemaField, value: unknown): unknown {
  if (value === undefined) return undefined;
  switch (field.kind) {
    case "string":
    case "paneType":
    case "color":
      return typeof value === "string" ? value : undefined;
    case "stackId":
      return typeof value === "string" && value.length > 0 ? value : undefined;
    case "nonNegative":
      return isFiniteNonNegative(value) ? value : undefined;
    case "size":
      return isValidSize(value) ? value : undefined;
    case "crossSize":
      return isValidCrossSize(value) ? value : undefined;
    case "flowAxis":
      return value === "y" ? "y" : "x";
    case "children":
      return Array.isArray(value)
        ? value.filter((child): child is string => typeof child === "string")
        : [];
    case "flow":
      return isFlow(value) ? value : undefined;
    case "autoCloseEmpty":
      return value === null || typeof value === "boolean" ? value : undefined;
    case "label":
      return typeof value === "string" && value.length > 0 ? value : undefined;
    case "gap":
      return value === null || isGapValue(value) ? value : undefined;
    case "stripPosition":
      return value === null || isStripPosition(value) ? value : undefined;
    case "maxLength":
      return value === null || isMaxLengthValue(value) ? value : undefined;
    case "defaultLength":
      return value === null || isDefaultLengthValue(value) ? value : undefined;
    case "minLength":
      return value === null || isMaxLengthValue(value) ? value : undefined;
    case "newPaneType":
      return isNewPaneType(value) ? value : undefined;
    case "activePaneId":
      return typeof value === "string" ? value : null;
    case "visible":
    case "closeable":
    case "ungroupable":
      return value === false ? false : undefined;
    case "detached":
      return value === true ? true : undefined;
    case "layerName": {
      if (typeof value !== "string") return undefined;
      const trimmed = value.trim();
      return trimmed.length > 0 ? trimmed : undefined;
    }
    case "layerOpacity":
      return isLayerOpacity(value) && value !== 1 ? value : undefined;
    case "layerPointerEvents":
      return value === "none" ? "none" : undefined;
    case "layerWorld":
      if (!isLayerWorld(value)) return undefined;
      return value.x === 0 && value.y === 0
        ? undefined
        : { x: value.x, y: value.y };
    case "layerWindow": {
      if (!isLayerWindow(value)) return undefined;
      return value.state === undefined
        ? { width: value.width, height: value.height }
        : { width: value.width, height: value.height, state: value.state };
    }
    case "layerFollow":
      return value === false ? false : undefined;
    case "resizeMode":
      return value === "split" || value === "push" ? value : undefined;
    case "titleDoubleClick":
      return value === "niri" || value === "web" || value === "screen" ? value : undefined;
    case "dragOutPopout":
      return value === "none" ||
        value === "auto" ||
        value === "pip" ||
        value === "window" ||
        value === "tab"
        ? value
        : undefined;
    case "dragBackend":
      return value === "auto" || value === "pointer" || value === "native"
        ? value
        : undefined;
    case "singleTabsBar":
      return typeof value === "boolean" ? value : undefined;
    case "duration":
      return typeof value === "number" && Number.isFinite(value) && value > 0
        ? value
        : undefined;
    case "inputPriority":
      return isInputPriority(value)
        ? {
            shortcuts: [...value.shortcuts],
            gestures: [...value.gestures],
          }
        : undefined;
    case "uiPreferences":
      return sanitizeUiPreferences(value);
  }
}

/** Sanitize a pane record; unknown/invalid optional fields are dropped. */
export function sanitizePaneRecord(raw: Record<string, unknown>, fallbackId: string): Pane {
  const id = typeof raw.id === "string" && raw.id ? raw.id : fallbackId;
  const pane: Pane = { kind: "pane", id };
  for (const field of PANE_FIELDS) {
    const value = sanitizeFieldValue(field, raw[field.key]);
    if (value !== undefined) (pane as unknown as Record<string, unknown>)[field.key] = value;
  }
  return pane;
}

/** Sanitize a pipe record; structure (flowAxis/children/label fallback) handled too. */
export function sanitizePipeRecord(
  raw: Record<string, unknown>,
  fallbackId: string,
  options: { fallbackLabel?: string; ensureLabel?: boolean } = {},
): Pipe {
  const id = typeof raw.id === "string" && raw.id ? raw.id : fallbackId;
  const pipe: Pipe = {
    kind: "pipe",
    id,
    flowAxis: raw.flowAxis === "y" ? "y" : "x",
    children: Array.isArray(raw.children)
      ? raw.children.filter((child): child is string => typeof child === "string")
      : [],
  };
  for (const field of PIPE_FIELDS) {
    if (field.kind === "label") {
      const value = sanitizeFieldValue(field, raw.label);
      if (value !== undefined) pipe.label = value as string;
      else if (options.fallbackLabel !== undefined) pipe.label = options.fallbackLabel;
      else if (options.ensureLabel) pipe.label = "Group 1";
      continue;
    }
    const value = sanitizeFieldValue(field, raw[field.key]);
    if (value !== undefined) (pipe as unknown as Record<string, unknown>)[field.key] = value;
  }
  return pipe;
}

/** Serialize a pane node with stable key order. */
export function serializePaneRecord(pane: Pane): Record<string, unknown> {
  const out: Record<string, unknown> = { kind: "pane", id: pane.id };
  for (const field of PANE_FIELDS) {
    const value = (pane as unknown as Record<string, unknown>)[field.key];
    if (value === undefined) continue;
    if (field.kind === "closeable") {
      if (value === false) out[field.key] = false;
      continue;
    }
    out[field.key] = value;
  }
  return out;
}

/** Serialize a pipe node with stable key order. */
export function serializePipeRecord(pipe: Pipe): Record<string, unknown> {
  const out: Record<string, unknown> = {
    kind: "pipe",
    id: pipe.id,
    flowAxis: pipe.flowAxis,
    children: pipe.children,
  };
  for (const field of PIPE_FIELDS) {
    const value = (pipe as unknown as Record<string, unknown>)[field.key];
    if (value === undefined) continue;
    if (field.kind === "ungroupable") {
      if (value === false) out[field.key] = false;
      continue;
    }
    out[field.key] = value;
  }
  return out;
}

/** Rebuild a layer with only valid canonical optional fields (unknown dropped). */
export function sanitizeLayerAttributes(
  layer: Pick<Layer, "id" | "rootId" | "activePaneId">,
  raw: Record<string, unknown>,
): Layer {
  const out: Layer = { id: layer.id, rootId: layer.rootId, activePaneId: layer.activePaneId };
  for (const field of LAYER_FIELDS) {
    if (field.kind === "activePaneId") continue;
    const value = sanitizeFieldValue(field, raw[field.key]);
    if (value !== undefined) (out as unknown as Record<string, unknown>)[field.key] = value;
  }
  return out;
}

/** Serialize a layer with stable key order (defaults omitted). */
export function serializeLayerRecord(layer: Layer): Record<string, unknown> {
  const sanitized = sanitizeLayerAttributes(
    layer,
    layer as unknown as Record<string, unknown>,
  );
  const out: Record<string, unknown> = {
    id: sanitized.id,
    rootId: sanitized.rootId,
    activePaneId: sanitized.activePaneId,
  };
  for (const field of LAYER_FIELDS) {
    if (field.kind === "activePaneId") continue;
    const value = (sanitized as unknown as Record<string, unknown>)[field.key];
    if (value !== undefined) out[field.key] = value;
  }
  return out;
}

/** Sanitize a single StackItem record (unknown/default fields omitted). */
export function sanitizeStackItemRecord(raw: Record<string, unknown>): StackItem | null {
  const id = typeof raw.id === "string" && raw.id.length > 0 ? raw.id : null;
  const nodeId = typeof raw.nodeId === "string" && raw.nodeId.length > 0 ? raw.nodeId : null;
  if (!id || !nodeId) return null;
  const item: StackItem = { id, nodeId };
  for (const field of STACK_ITEM_FIELDS) {
    const value = sanitizeFieldValue(field, raw[field.key]);
    if (value !== undefined) (item as unknown as Record<string, unknown>)[field.key] = value;
  }
  return item;
}

/** Sanitize a StackNode record; invalid/duplicate items and invalid activeItemId are cleaned. */
export function sanitizeStackRecord(raw: Record<string, unknown>, fallbackId: string): StackNode {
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
  for (const field of STACK_FIELDS) {
    if (field.key === "activeItemId") {
      if (raw.activeItemId === null) {
        stack.activeItemId = null;
      } else if (typeof raw.activeItemId === "string" && seenIds.has(raw.activeItemId)) {
        stack.activeItemId = raw.activeItemId;
      }
      continue;
    }
    const value = sanitizeFieldValue(field, raw[field.key]);
    if (value !== undefined) (stack as unknown as Record<string, unknown>)[field.key] = value;
  }
  return stack;
}

/** Serialize a StackItem with stable key order (defaults omitted). */
export function serializeStackItemRecord(item: StackItem): Record<string, unknown> {
  const sanitized = sanitizeStackItemRecord(item as unknown as Record<string, unknown>);
  const source = sanitized ?? { id: item.id, nodeId: item.nodeId };
  const out: Record<string, unknown> = {
    id: source.id,
    nodeId: source.nodeId,
  };
  for (const field of STACK_ITEM_FIELDS) {
    const value = (source as unknown as Record<string, unknown>)[field.key];
    if (value !== undefined) out[field.key] = value;
  }
  return out;
}

/** Serialize a StackNode with stable key order (defaults omitted). */
export function serializeStackRecord(stack: StackNode): Record<string, unknown> {
  const out: Record<string, unknown> = {
    kind: "stack",
    id: stack.id,
  };
  for (const field of STACK_FIELDS) {
    if (field.key === "activeItemId") continue;
    const value = (stack as unknown as Record<string, unknown>)[field.key];
    if (value !== undefined) out[field.key] = value;
  }
  out.items = stack.items.map(serializeStackItemRecord);
  if (stack.activeItemId !== undefined) out.activeItemId = stack.activeItemId;
  return out;
}

/** Clone a StackItem (breaks shared world/window objects, omits defaults). */
export function cloneStackItemRecord(item: StackItem): StackItem {
  return serializeStackItemRecord(item) as unknown as StackItem;
}

/** Clone a StackNode (items array and item objects copied). */
export function cloneStackRecord(stack: StackNode): StackNode {
  return serializeStackRecord(stack) as unknown as StackNode;
}

/** Clone known fields of a pane. */
export function clonePaneRecord(pane: Pane): Pane {
  return serializePaneRecord(pane) as unknown as Pane;
}

/** Clone known fields of a pipe (children array copied). */
export function clonePipeRecord(pipe: Pipe): Pipe {
  return {
    ...(serializePipeRecord(pipe) as unknown as Pipe),
    children: [...pipe.children],
  };
}

/** Clone known fields of a layer (world object copied, defaults canonicalized). */
export function cloneLayerRecord(layer: Layer): Layer {
  return sanitizeLayerAttributes(layer, layer as unknown as Record<string, unknown>);
}

/** Global fields for serialization/create/clone; defaults are omitted. */
export function pickDocGlobalFields(
  raw: {
    resizeMode?: ResizeMode | undefined;
    titleDoubleClick?: TitleDoubleClickAction | undefined;
    dragOutPopout?: DragOutPopoutAction | undefined;
    dragBackend?: DocDragBackend | undefined;
    singleTabsBar?: boolean | undefined;
    doubleClickInterval?: number | undefined;
    longPressDuration?: number | undefined;
    inputPriority?: InputPriority | undefined;
    ui?: UiPreferences | undefined;
  },
  mode: "storage" | "create",
): {
  resizeMode?: ResizeMode;
  titleDoubleClick?: TitleDoubleClickAction;
  dragOutPopout?: DragOutPopoutAction;
  dragBackend?: DocDragBackend;
  singleTabsBar?: boolean;
  doubleClickInterval?: number;
  longPressDuration?: number;
  inputPriority?: InputPriority;
  ui?: UiPreferences;
} {
  const out: {
    resizeMode?: ResizeMode;
    titleDoubleClick?: TitleDoubleClickAction;
    dragOutPopout?: DragOutPopoutAction;
    dragBackend?: DocDragBackend;
    singleTabsBar?: boolean;
    doubleClickInterval?: number;
    longPressDuration?: number;
    inputPriority?: InputPriority;
    ui?: UiPreferences;
  } = {};
  if (raw.resizeMode === "split") {
    out.resizeMode = "split";
  }
  if (
    raw.titleDoubleClick === "web" ||
    raw.titleDoubleClick === "screen" ||
    (mode === "storage" && raw.titleDoubleClick === "niri")
  ) {
    out.titleDoubleClick = raw.titleDoubleClick;
  }
  if (
    raw.dragOutPopout === "none" ||
    raw.dragOutPopout === "pip" ||
    raw.dragOutPopout === "window" ||
    raw.dragOutPopout === "tab"
  ) {
    out.dragOutPopout = raw.dragOutPopout;
  }
  if (raw.dragBackend === "pointer" || raw.dragBackend === "native") {
    out.dragBackend = raw.dragBackend;
  }
  if (raw.singleTabsBar === true || (mode === "storage" && raw.singleTabsBar === false)) {
    out.singleTabsBar = raw.singleTabsBar;
  }
  if (
    typeof raw.doubleClickInterval === "number" &&
    Number.isFinite(raw.doubleClickInterval) &&
    raw.doubleClickInterval > 0
  ) {
    out.doubleClickInterval = raw.doubleClickInterval;
  }
  if (
    typeof raw.longPressDuration === "number" &&
    Number.isFinite(raw.longPressDuration) &&
    raw.longPressDuration > 0
  ) {
    out.longPressDuration = raw.longPressDuration;
  }
  if (isInputPriority(raw.inputPriority)) {
    if (!sameInputPriority(raw.inputPriority, DEFAULT_INPUT_PRIORITY)) {
      out.inputPriority = {
        shortcuts: [...raw.inputPriority.shortcuts],
        gestures: [...raw.inputPriority.gestures],
      };
    }
  } else if (
    mode === "storage" &&
    raw.inputPriority !== undefined &&
    !isInputPriority(raw.inputPriority)
  ) {
    // Invalid input fields were already dropped by repair/validate.
  }
  const ui = sanitizeUiPreferences(raw.ui);
  if (ui !== undefined) out.ui = ui;
  return out;
}
