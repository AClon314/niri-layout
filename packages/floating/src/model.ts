/**
 * Pure floating-window document model (v0.1.0).
 *
 * Floating windows are deliberately NOT part of `LayoutDoc`: they are a host
 * overlay surface with their own immutable, JSON-only document and reducer.
 * A host that wants a unified undo stack composes `LayoutDoc` and `FloatingDoc`
 * snapshots itself (`@niri-layout/floating` never owns history or DOM here).
 */
import floatingPackage from "../package.json";

export const FLOATING_VERSION: string = floatingPackage.version;

export type FloatingWindowId = string;
export type FloatingWindowState = "normal" | "minimized" | "maximized";

export interface FloatingRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface FloatingSize {
  width: number;
  height: number;
}

/** Named work area in floating-root coordinates. `id` is optional for a primary area. */
export interface FloatingWorkArea extends FloatingRect {
  id?: string;
}

/** Host-owned content reference; opaque to the floating package. */
export interface FloatingPaneRef {
  layerId?: string;
  paneId?: string;
}

/**
 * One floating window. `bounds` is always the normal (restored) rect:
 * maximized windows render at their work area while keeping `bounds` for
 * restore; minimized windows retain their DOM and bounds while hidden.
 * Omitted `state` means `"normal"`; omitted `resizable`/`draggable` mean true.
 */
export interface FloatingWindow {
  id: FloatingWindowId;
  title?: string;
  paneType?: string;
  paneRef?: FloatingPaneRef | null;
  bounds: FloatingRect;
  state?: FloatingWindowState;
  minSize?: FloatingSize;
  resizable?: boolean;
  draggable?: boolean;
  workAreaId?: string | null;
}

/**
 * Serializable floating document. `windows` is the z stack bottom → top;
 * `focusedId` is null or an existing non-minimized window id.
 */
export interface FloatingDoc {
  version: string;
  windows: FloatingWindow[];
  focusedId: FloatingWindowId | null;
}

export interface FloatingValidationResult {
  ok: boolean;
  errors: string[];
}

export const DEFAULT_WORK_AREA: FloatingWorkArea = {
  x: 0,
  y: 0,
  width: 1024,
  height: 768,
};

export const DEFAULT_FLOATING_MIN_WIDTH = 160;
export const DEFAULT_FLOATING_MIN_HEIGHT = 120;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isPositiveNumber(value: unknown): value is number {
  return isFiniteNumber(value) && value > 0;
}

export function isFloatingRect(value: unknown): value is FloatingRect {
  if (!isRecord(value)) return false;
  return (
    isFiniteNumber(value.x) &&
    isFiniteNumber(value.y) &&
    isPositiveNumber(value.width) &&
    isPositiveNumber(value.height)
  );
}

export function isFloatingSize(value: unknown): value is FloatingSize {
  if (!isRecord(value)) return false;
  return isPositiveNumber(value.width) && isPositiveNumber(value.height);
}

export function isFloatingWindowState(value: unknown): value is FloatingWindowState {
  return value === "normal" || value === "minimized" || value === "maximized";
}

const WINDOW_KEYS = new Set([
  "id",
  "title",
  "paneType",
  "paneRef",
  "bounds",
  "state",
  "minSize",
  "resizable",
  "draggable",
  "workAreaId",
]);

const DOC_KEYS = new Set(["version", "windows", "focusedId"]);

const PANE_REF_KEYS = new Set(["layerId", "paneId"]);

function cloneRect(rect: FloatingRect): FloatingRect {
  return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
}

function cloneSize(size: FloatingSize): FloatingSize {
  return { width: size.width, height: size.height };
}

function clonePaneRef(ref: FloatingPaneRef): FloatingPaneRef {
  const out: FloatingPaneRef = {};
  if (ref.layerId !== undefined) out.layerId = ref.layerId;
  if (ref.paneId !== undefined) out.paneId = ref.paneId;
  return out;
}

export function cloneFloatingWindow(window: FloatingWindow): FloatingWindow {
  const out: FloatingWindow = { id: window.id, bounds: cloneRect(window.bounds) };
  if (window.title !== undefined) out.title = window.title;
  if (window.paneType !== undefined) out.paneType = window.paneType;
  if (window.paneRef === null) out.paneRef = null;
  else if (window.paneRef !== undefined) out.paneRef = clonePaneRef(window.paneRef);
  if (window.state !== undefined && window.state !== "normal") out.state = window.state;
  if (window.minSize !== undefined) out.minSize = cloneSize(window.minSize);
  if (window.resizable !== undefined) out.resizable = window.resizable;
  if (window.draggable !== undefined) out.draggable = window.draggable;
  if (window.workAreaId !== undefined) out.workAreaId = window.workAreaId;
  return out;
}

export function cloneFloatingDoc(doc: FloatingDoc): FloatingDoc {
  return {
    version: doc.version,
    windows: doc.windows.map(cloneFloatingWindow),
    focusedId: doc.focusedId,
  };
}

export function emptyFloatingDoc(): FloatingDoc {
  return { version: FLOATING_VERSION, windows: [], focusedId: null };
}

/** Topmost non-minimized window id in a bottom → top stack. */
export function topmostFocusableWindow(windows: readonly FloatingWindow[]): FloatingWindowId | null {
  for (let index = windows.length - 1; index >= 0; index -= 1) {
    const window = windows[index]!;
    if (window.state !== "minimized") return window.id;
  }
  return null;
}

export function getFloatingWindow(
  doc: FloatingDoc,
  windowId: FloatingWindowId,
): FloatingWindow | null {
  return doc.windows.find((window) => window.id === windowId) ?? null;
}

/**
 * Create a normalized document from a bottom → top window list. Duplicate ids
 * are ignored; invalid windows are dropped; omitted focusedId picks the topmost
 * non-minimized window (explicit null keeps no focus).
 */
export function createFloatingDoc(
  windows: readonly FloatingWindow[] = [],
  options: { focusedId?: FloatingWindowId | null } = {},
): FloatingDoc {
  const seen = new Set<string>();
  const clean: FloatingWindow[] = [];
  for (const raw of windows) {
    if (!isRecord(raw)) continue;
    if (typeof raw.id !== "string" || raw.id.length === 0 || seen.has(raw.id)) continue;
    if (!isFloatingRect(raw.bounds)) continue;
    const window = sanitizeWindow(raw);
    if (!window) continue;
    seen.add(window.id);
    clean.push(window);
  }
  let focusedId: string | null;
  if (options.focusedId === null) {
    focusedId = null;
  } else if (typeof options.focusedId === "string") {
    const target = clean.find((window) => window.id === options.focusedId);
    if (target && target.state !== "minimized") focusedId = target.id;
    else focusedId = topmostFocusableWindow(clean);
  } else {
    focusedId = topmostFocusableWindow(clean);
  }
  return { version: FLOATING_VERSION, windows: clean, focusedId };
}

/** Deterministic next id such as `float-3` based on existing window ids. */
export function nextFloatingWindowId(doc: FloatingDoc, prefix = "float"): FloatingWindowId {
  let max = 0;
  const pattern = new RegExp(`^${prefix.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}-(\\d+)$`);
  for (const window of doc.windows) {
    const match = pattern.exec(window.id);
    if (!match) continue;
    const value = Number(match[1]);
    if (Number.isFinite(value) && value > max) max = value;
  }
  return `${prefix}-${max + 1}`;
}

function windowErrors(value: unknown, label: string): string[] {
  const errors: string[] = [];
  if (!isRecord(value)) return [`${label}: expected an object`];
  for (const key of Object.keys(value)) {
    if (!WINDOW_KEYS.has(key)) errors.push(`${label}.${key}: unknown field`);
  }
  if (typeof value.id !== "string" || value.id.length === 0) {
    errors.push(`${label}.id: expected non-empty string`);
  }
  if (!isFloatingRect(value.bounds)) {
    errors.push(`${label}.bounds: expected finite x/y and positive finite width/height`);
  }
  if (value.title !== undefined && typeof value.title !== "string") {
    errors.push(`${label}.title: expected string`);
  }
  if (
    value.paneType !== undefined &&
    (typeof value.paneType !== "string" || value.paneType.length === 0)
  ) {
    errors.push(`${label}.paneType: expected non-empty string`);
  }
  if (value.state !== undefined && !isFloatingWindowState(value.state)) {
    errors.push(`${label}.state: expected normal | minimized | maximized`);
  }
  if (value.minSize !== undefined && !isFloatingSize(value.minSize)) {
    errors.push(`${label}.minSize: expected positive finite width/height`);
  }
  if (value.resizable !== undefined && typeof value.resizable !== "boolean") {
    errors.push(`${label}.resizable: expected boolean`);
  }
  if (value.draggable !== undefined && typeof value.draggable !== "boolean") {
    errors.push(`${label}.draggable: expected boolean`);
  }
  if (
    value.workAreaId !== undefined &&
    value.workAreaId !== null &&
    typeof value.workAreaId !== "string"
  ) {
    errors.push(`${label}.workAreaId: expected string | null`);
  }
  if (value.paneRef !== undefined && value.paneRef !== null) {
    if (!isRecord(value.paneRef)) {
      errors.push(`${label}.paneRef: expected object | null`);
    } else {
      for (const key of Object.keys(value.paneRef)) {
        if (!PANE_REF_KEYS.has(key)) errors.push(`${label}.paneRef.${key}: unknown field`);
      }
      if (value.paneRef.layerId !== undefined && typeof value.paneRef.layerId !== "string") {
        errors.push(`${label}.paneRef.layerId: expected string`);
      }
      if (value.paneRef.paneId !== undefined && typeof value.paneRef.paneId !== "string") {
        errors.push(`${label}.paneRef.paneId: expected string`);
      }
    }
  }
  return errors;
}

/** Structural validation. Does not throw. */
export function validateFloatingDoc(doc: unknown): FloatingValidationResult {
  const errors: string[] = [];
  if (!isRecord(doc)) return { ok: false, errors: ["doc: expected an object"] };
  for (const key of Object.keys(doc)) {
    if (!DOC_KEYS.has(key)) errors.push(`${key}: unknown field`);
  }
  if (doc.version !== FLOATING_VERSION) {
    errors.push(`version: expected ${FLOATING_VERSION}, got ${String(doc.version)}`);
  }
  const windowIds = new Map<string, FloatingWindowState>();
  if (!Array.isArray(doc.windows)) {
    errors.push("windows: expected an array");
  } else {
    doc.windows.forEach((window, index) => {
      const label = `windows.${index}`;
      const windowErrorsList = windowErrors(window, label);
      errors.push(...windowErrorsList);
      if (!isRecord(window) || typeof window.id !== "string" || window.id.length === 0) return;
      if (windowIds.has(window.id)) {
        errors.push(`${label}.id: duplicate window id ${window.id}`);
      } else {
        windowIds.set(window.id, isFloatingWindowState(window.state) ? window.state : "normal");
      }
    });
  }
  if (doc.focusedId !== null && typeof doc.focusedId !== "string") {
    errors.push("focusedId: expected window id | null");
  } else if (typeof doc.focusedId === "string") {
    const state = windowIds.get(doc.focusedId);
    if (state === undefined) {
      errors.push(`focusedId: unknown window ${doc.focusedId}`);
    } else if (state === "minimized") {
      errors.push(`focusedId: ${doc.focusedId} is minimized`);
    }
  }
  return { ok: errors.length === 0, errors };
}

function sanitizeRect(value: unknown): FloatingRect {
  const record = isRecord(value) ? value : {};
  const width = isPositiveNumber(record.width) ? record.width : 360;
  const height = isPositiveNumber(record.height) ? record.height : 260;
  return {
    x: isFiniteNumber(record.x) ? record.x : 0,
    y: isFiniteNumber(record.y) ? record.y : 0,
    width,
    height,
  };
}

function sanitizeSize(value: unknown): FloatingSize | undefined {
  if (!isFloatingSize(value)) return undefined;
  return { width: value.width, height: value.height };
}

function sanitizePaneRef(value: unknown): FloatingPaneRef | null | undefined {
  if (value === null) return null;
  if (!isRecord(value)) return undefined;
  const out: FloatingPaneRef = {};
  if (typeof value.layerId === "string") out.layerId = value.layerId;
  if (typeof value.paneId === "string") out.paneId = value.paneId;
  return out;
}

function sanitizeWindow(value: unknown): FloatingWindow | null {
  if (!isRecord(value)) return null;
  if (typeof value.id !== "string" || value.id.length === 0) return null;
  const out: FloatingWindow = {
    id: value.id,
    bounds: sanitizeRect(value.bounds),
  };
  if (typeof value.title === "string") out.title = value.title;
  if (typeof value.paneType === "string" && value.paneType.length > 0) {
    out.paneType = value.paneType;
  }
  const paneRef = sanitizePaneRef(value.paneRef);
  if (paneRef !== undefined) out.paneRef = paneRef;
  if (value.state === "minimized" || value.state === "maximized") out.state = value.state;
  const minSize = sanitizeSize(value.minSize);
  if (minSize) out.minSize = minSize;
  if (typeof value.resizable === "boolean") out.resizable = value.resizable;
  if (typeof value.draggable === "boolean") out.draggable = value.draggable;
  if (value.workAreaId === null || typeof value.workAreaId === "string") {
    out.workAreaId = value.workAreaId;
  }
  return out;
}

/**
 * Defensively rebuild a current-schema floating doc: unknown fields dropped,
 * malformed windows skipped, duplicate ids deduped, focus repaired to a
 * non-minimized window (or null when explicitly null / none available).
 */
export function repairFloatingDoc(input: unknown): FloatingDoc {
  let raw: unknown = input;
  if (typeof raw === "string") {
    try {
      raw = JSON.parse(raw) as unknown;
    } catch {
      return emptyFloatingDoc();
    }
  }
  if (!isRecord(raw)) return emptyFloatingDoc();
  const seen = new Set<string>();
  const windows: FloatingWindow[] = [];
  if (Array.isArray(raw.windows)) {
    for (const entry of raw.windows) {
      const window = sanitizeWindow(entry);
      if (!window || seen.has(window.id)) continue;
      seen.add(window.id);
      windows.push(window);
    }
  }
  let focusedId: string | null;
  if (raw.focusedId === null) {
    focusedId = null;
  } else if (typeof raw.focusedId === "string") {
    const target = windows.find((window) => window.id === raw.focusedId);
    if (target && target.state !== "minimized") focusedId = target.id;
    else focusedId = topmostFocusableWindow(windows);
  } else {
    focusedId = topmostFocusableWindow(windows);
  }
  return { version: FLOATING_VERSION, windows, focusedId };
}

function serializeWindow(window: FloatingWindow): Record<string, unknown> {
  const out: Record<string, unknown> = { id: window.id };
  if (window.title !== undefined) out.title = window.title;
  if (window.paneType !== undefined) out.paneType = window.paneType;
  if (window.paneRef !== undefined) {
    out.paneRef = window.paneRef === null ? null : clonePaneRef(window.paneRef);
  }
  out.bounds = cloneRect(window.bounds);
  if (window.state !== undefined && window.state !== "normal") out.state = window.state;
  if (window.minSize !== undefined) out.minSize = cloneSize(window.minSize);
  if (window.resizable !== undefined) out.resizable = window.resizable;
  if (window.draggable !== undefined) out.draggable = window.draggable;
  if (window.workAreaId !== undefined) out.workAreaId = window.workAreaId;
  return out;
}

/** Deterministic serialization (stable key order; z order preserved). */
export function serializeFloatingDoc(doc: FloatingDoc): string {
  return JSON.stringify({
    version: doc.version,
    windows: doc.windows.map(serializeWindow),
    focusedId: doc.focusedId,
  });
}

/** Parse + repair + report validation errors of the parsed input. */
export function deserializeFloatingDoc(input: string): {
  doc: FloatingDoc;
  errors: string[];
} {
  let parsed: unknown;
  try {
    parsed = JSON.parse(input) as unknown;
  } catch (error) {
    return { doc: emptyFloatingDoc(), errors: [`parse: ${(error as Error).message}`] };
  }
  const errors = validateFloatingDoc(parsed).errors;
  return { doc: repairFloatingDoc(parsed), errors };
}
