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
  DragOutPopoutAction,
  InputPriority,
  Layer,
  LayerStyle,
  LayoutNode,
  NodeId,
  Pane,
  Pipe,
  ResizeMode,
  Size,
  StripPosition,
  TitleDoubleClickAction,
} from "./doc.ts";
import { DEFAULT_INPUT_PRIORITY, isInputPriority, sameInputPriority } from "./doc.ts";

export type SchemaFieldKind =
  | "string"
  | "paneType"
  | "nonNegative"
  | "size"
  | "crossSize"
  | "flowAxis"
  | "children"
  | "flow"
  | "label"
  | "color"
  | "gap"
  | "stripPosition"
  | "maxLength"
  | "defaultLength"
  | "minLength"
  | "newPaneType"
  | "activePaneId"
  | "style"
  | "detached"
  | "resizeMode"
  | "titleDoubleClick"
  | "dragOutPopout"
  | "singleTabsBar"
  | "duration"
  | "inputPriority";

export interface SchemaField {
  readonly key: string;
  readonly kind: SchemaFieldKind;
}

/** True for a valid `maxLength` CSS length token (never `"none"`/`""`). */
export function isMaxLengthValue(value: unknown): value is string {
  if (typeof value !== "string") return false;
  return /^(?:0|(?:\d+(?:\.\d+)?|\.\d+)(?:%|px|vw|vh|vmin|vmax|cqmin|cqmax|dvw|dvh|svw|svh|lvw|lvh))$/.test(
    value,
  );
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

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
  { key: "singleTabsBar", kind: "singleTabsBar" },
  { key: "doubleClickInterval", kind: "duration" },
  { key: "longPressDuration", kind: "duration" },
  { key: "inputPriority", kind: "inputPriority" },
];

/** Layer fields other than the structural id/rootId traversal keys. */
export const LAYER_FIELDS: readonly SchemaField[] = [
  { key: "activePaneId", kind: "activePaneId" },
  { key: "detached", kind: "detached" },
  { key: "style", kind: "style" },
];

/** Optional pane fields (kind + id are structural). */
export const PANE_FIELDS: readonly SchemaField[] = [
  { key: "title", kind: "string" },
  { key: "paneType", kind: "paneType" },
  { key: "minWidth", kind: "nonNegative" },
  { key: "minHeight", kind: "nonNegative" },
  { key: "size", kind: "size" },
  { key: "crossSize", kind: "crossSize" },
];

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
];

/** Fields that are valid only on a LayoutDoc (rejected on node objects). */
export const GLOBAL_FIELDS_FORBIDDEN_ON_NODES = [
  "resizeMode",
  "titleDoubleClick",
  "dragOutPopout",
  "singleTabsBar",
  "doubleClickInterval",
  "longPressDuration",
  "inputPriority",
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
    case "label":
      return typeof value === "string" && value.length > 0
        ? null
        : "expected a non-empty pipe name";
    case "gap":
      return value === undefined || value === null || isFiniteNonNegative(value)
        ? null
        : "expected a non-negative finite number or null";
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
    case "detached":
      return typeof value === "boolean" ? null : "expected boolean";
    case "style":
      return isRecord(value) ? null : "expected an object";
    case "resizeMode":
      return value === undefined || value === "extend" || value === "resize"
        ? null
        : 'expected "extend" | "resize"';
    case "titleDoubleClick":
      return value === undefined || value === "niri" || value === "web" || value === "screen"
        ? null
        : 'expected "niri" | "web" | "screen"';
    case "dragOutPopout":
      return value === undefined ||
        value === "none" ||
        value === "layer" ||
        value === "pip" ||
        value === "window" ||
        value === "tab"
        ? null
        : 'expected "none" | "layer" | "pip" | "window" | "tab"';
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
  }
}

/** Path-prefixed error for validate, matching the historical wording. */
export function fieldError(
  field: SchemaField,
  path: string,
  value: unknown,
  ctx?: { key: string; nodes?: Readonly<Record<NodeId, LayoutNode>> },
): string | null {
  if (field.kind === "style") {
    if (!isRecord(value)) return `${path}: expected an object`;
    for (const [prop, propValue] of Object.entries(value)) {
      if (typeof propValue !== "string") return `${path}.${prop}: expected string`;
    }
    return null;
  }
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
    case "label":
      return typeof value === "string" && value.length > 0 ? value : undefined;
    case "gap":
      return value === null || isFiniteNonNegative(value) ? value : undefined;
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
    case "detached":
      return value === true ? true : undefined;
    case "style": {
      if (!isRecord(value)) return undefined;
      const out: LayerStyle = {};
      for (const [prop, propValue] of Object.entries(value)) {
        out[prop] = typeof propValue === "string" ? propValue : String(propValue);
      }
      return Object.keys(out).length > 0 ? out : undefined;
    }
    case "resizeMode":
      return value === "resize" || value === "extend" ? value : undefined;
    case "titleDoubleClick":
      return value === "niri" || value === "web" || value === "screen" ? value : undefined;
    case "dragOutPopout":
      return value === "none" ||
        value === "layer" ||
        value === "pip" ||
        value === "window" ||
        value === "tab"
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
    if (value !== undefined) out[field.key] = value;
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
    if (value !== undefined) out[field.key] = value;
  }
  return out;
}

/** Serialize a layer with stable key order. */
export function serializeLayerRecord(layer: Layer): Record<string, unknown> {
  const out: Record<string, unknown> = {
    id: layer.id,
    rootId: layer.rootId,
    activePaneId: layer.activePaneId,
  };
  if (layer.detached) out.detached = true;
  if (layer.style) out.style = layer.style;
  return out;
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

/** Clone known fields of a layer (style object copied). */
export function cloneLayerRecord(layer: Layer): Layer {
  const out: Layer = { id: layer.id, rootId: layer.rootId, activePaneId: layer.activePaneId };
  if (layer.detached) out.detached = true;
  if (layer.style) out.style = { ...layer.style };
  return out;
}

/** Global fields for serialization/create/clone; defaults are omitted. */
export function pickDocGlobalFields(
  raw: {
    resizeMode?: ResizeMode | undefined;
    titleDoubleClick?: TitleDoubleClickAction | undefined;
    dragOutPopout?: DragOutPopoutAction | undefined;
    singleTabsBar?: boolean | undefined;
    doubleClickInterval?: number | undefined;
    longPressDuration?: number | undefined;
    inputPriority?: InputPriority | undefined;
  },
  mode: "storage" | "create",
): {
  resizeMode?: ResizeMode;
  titleDoubleClick?: TitleDoubleClickAction;
  dragOutPopout?: DragOutPopoutAction;
  singleTabsBar?: boolean;
  doubleClickInterval?: number;
  longPressDuration?: number;
  inputPriority?: InputPriority;
} {
  const out: {
    resizeMode?: ResizeMode;
    titleDoubleClick?: TitleDoubleClickAction;
    dragOutPopout?: DragOutPopoutAction;
    singleTabsBar?: boolean;
    doubleClickInterval?: number;
    longPressDuration?: number;
    inputPriority?: InputPriority;
  } = {};
  if (raw.resizeMode === "resize" || (mode === "storage" && raw.resizeMode === "extend")) {
    out.resizeMode = raw.resizeMode;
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
    raw.dragOutPopout === "layer" ||
    raw.dragOutPopout === "window" ||
    raw.dragOutPopout === "tab"
  ) {
    out.dragOutPopout = raw.dragOutPopout;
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
  return out;
}
