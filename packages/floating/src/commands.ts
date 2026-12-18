/**
 * Pure floating-window commands and reducer.
 *
 * Every command is validated against the current doc first; invalid commands
 * and no-ops return the exact same doc reference. All windows stay in the
 * bottom → top `windows` array; focusing raises a window to the end. Focus
 * commands never leave `focusedId` pointing at a minimized window, and closing
 * or minimizing the focused window activates the topmost remaining window.
 */
import {
  cloneFloatingWindow,
  getFloatingWindow,
  isFloatingRect,
  isFloatingSize,
  isFloatingWindowState,
  type FloatingDoc,
  type FloatingPaneRef,
  type FloatingRect,
  type FloatingSize,
  type FloatingWindow,
  type FloatingWindowId,
  type FloatingWindowState,
} from "./model.ts";

export interface FloatingWindowPatch {
  title?: string | null;
  paneType?: string | null;
  paneRef?: FloatingPaneRef | null;
  minSize?: FloatingSize | null;
  resizable?: boolean;
  draggable?: boolean;
  workAreaId?: string | null;
}

export type FloatingCommand =
  | { type: "add-window"; window: FloatingWindow }
  | { type: "remove-window"; windowId: FloatingWindowId }
  | { type: "focus-window"; windowId: FloatingWindowId }
  | { type: "blur-window"; windowId?: FloatingWindowId }
  | { type: "move-window-in-stack"; windowId: FloatingWindowId; index: number }
  | { type: "set-window-bounds"; windowId: FloatingWindowId; bounds: FloatingRect }
  | { type: "set-window-state"; windowId: FloatingWindowId; state: FloatingWindowState }
  | { type: "update-window"; windowId: FloatingWindowId; patch: FloatingWindowPatch };

/** Focus-only commands: a host can exclude them from undo history. */
export function isFloatingFocusCommand(command: FloatingCommand): boolean {
  return command.type === "focus-window" || command.type === "blur-window";
}

const PATCH_KEYS = new Set([
  "title",
  "paneType",
  "paneRef",
  "minSize",
  "resizable",
  "draggable",
  "workAreaId",
]);

const COMMAND_KEYS: Record<FloatingCommand["type"], readonly string[]> = {
  "add-window": ["type", "window"],
  "remove-window": ["type", "windowId"],
  "focus-window": ["type", "windowId"],
  "blur-window": ["type", "windowId"],
  "move-window-in-stack": ["type", "windowId", "index"],
  "set-window-bounds": ["type", "windowId", "bounds"],
  "set-window-state": ["type", "windowId", "state"],
  "update-window": ["type", "windowId", "patch"],
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isCommandType(value: unknown): value is FloatingCommand["type"] {
  return (
    typeof value === "string" &&
    Object.prototype.hasOwnProperty.call(COMMAND_KEYS, value)
  );
}

function sameRect(a: FloatingRect, b: FloatingRect): boolean {
  return a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
}

function sameSize(a: FloatingSize, b: FloatingSize): boolean {
  return a.width === b.width && a.height === b.height;
}

function samePaneRef(a: FloatingPaneRef | null | undefined, b: FloatingPaneRef | null | undefined): boolean {
  if (a == null || b == null) return a == null && b == null;
  return a.layerId === b.layerId && a.paneId === b.paneId;
}

function sameWindow(a: FloatingWindow, b: FloatingWindow): boolean {
  if (a.id !== b.id) return false;
  if (a.title !== b.title) return false;
  if (a.paneType !== b.paneType) return false;
  if (!samePaneRef(a.paneRef, b.paneRef)) return false;
  if (!sameRect(a.bounds, b.bounds)) return false;
  if ((a.state ?? "normal") !== (b.state ?? "normal")) return false;
  if (a.minSize === undefined || b.minSize === undefined) {
    if (a.minSize !== b.minSize) return false;
  } else if (!sameSize(a.minSize, b.minSize)) {
    return false;
  }
  if (a.resizable !== b.resizable) return false;
  if (a.draggable !== b.draggable) return false;
  if ((a.workAreaId ?? null) !== (b.workAreaId ?? null)) return false;
  return true;
}

function windowShapeErrors(window: unknown): string | null {
  if (!isRecord(window)) return "add-window: window must be an object";
  if (typeof window.id !== "string" || window.id.length === 0) {
    return "add-window: window.id is required";
  }
  if (!isFloatingRect(window.bounds)) {
    return "add-window: window.bounds must have finite x/y and positive width/height";
  }
  if (window.title !== undefined && typeof window.title !== "string") {
    return "add-window: window.title must be a string";
  }
  if (
    window.paneType !== undefined &&
    (typeof window.paneType !== "string" || window.paneType.length === 0)
  ) {
    return "add-window: window.paneType must be a non-empty string";
  }
  if (window.state !== undefined && !isFloatingWindowState(window.state)) {
    return 'add-window: window.state must be "normal" | "minimized" | "maximized"';
  }
  if (window.minSize !== undefined && !isFloatingSize(window.minSize)) {
    return "add-window: window.minSize must have positive width/height";
  }
  if (window.resizable !== undefined && typeof window.resizable !== "boolean") {
    return "add-window: window.resizable must be a boolean";
  }
  if (window.draggable !== undefined && typeof window.draggable !== "boolean") {
    return "add-window: window.draggable must be a boolean";
  }
  if (
    window.workAreaId !== undefined &&
    window.workAreaId !== null &&
    typeof window.workAreaId !== "string"
  ) {
    return "add-window: window.workAreaId must be a string | null";
  }
  if (window.paneRef !== undefined && window.paneRef !== null) {
    if (!isRecord(window.paneRef)) return "add-window: window.paneRef must be an object | null";
    if (window.paneRef.layerId !== undefined && typeof window.paneRef.layerId !== "string") {
      return "add-window: window.paneRef.layerId must be a string";
    }
    if (window.paneRef.paneId !== undefined && typeof window.paneRef.paneId !== "string") {
      return "add-window: window.paneRef.paneId must be a string";
    }
  }
  return null;
}

function patchErrors(patch: unknown): string | null {
  if (!isRecord(patch)) return "update-window: patch must be an object";
  for (const key of Object.keys(patch)) {
    if (!PATCH_KEYS.has(key)) return `update-window: unknown patch field ${key}`;
  }
  if (patch.title !== undefined && patch.title !== null && typeof patch.title !== "string") {
    return "update-window: title must be a string | null";
  }
  if (
    patch.paneType !== undefined &&
    patch.paneType !== null &&
    (typeof patch.paneType !== "string" || patch.paneType.length === 0)
  ) {
    return "update-window: paneType must be a non-empty string | null";
  }
  if (patch.minSize !== undefined && patch.minSize !== null && !isFloatingSize(patch.minSize)) {
    return "update-window: minSize must have positive width/height or null";
  }
  if (patch.resizable !== undefined && typeof patch.resizable !== "boolean") {
    return "update-window: resizable must be a boolean";
  }
  if (patch.draggable !== undefined && typeof patch.draggable !== "boolean") {
    return "update-window: draggable must be a boolean";
  }
  if (
    patch.workAreaId !== undefined &&
    patch.workAreaId !== null &&
    typeof patch.workAreaId !== "string"
  ) {
    return "update-window: workAreaId must be a string | null";
  }
  if (patch.paneRef !== undefined && patch.paneRef !== null) {
    if (!isRecord(patch.paneRef)) return "update-window: paneRef must be an object | null";
    if (patch.paneRef.layerId !== undefined && typeof patch.paneRef.layerId !== "string") {
      return "update-window: paneRef.layerId must be a string";
    }
    if (patch.paneRef.paneId !== undefined && typeof patch.paneRef.paneId !== "string") {
      return "update-window: paneRef.paneId must be a string";
    }
  }
  return null;
}

/** Check a command without applying it. `null` = valid, otherwise a reason. */
export function validateFloatingCommand(
  doc: FloatingDoc,
  command: FloatingCommand,
): string | null {
  if (!isRecord(command)) return "command: expected an object";
  if (!isCommandType(command.type)) return `command: unknown type ${String((command as { type?: unknown }).type)}`;
  const allowed = COMMAND_KEYS[command.type];
  for (const key of Object.keys(command)) {
    if (!allowed.includes(key)) return `${command.type}: unknown field ${key}`;
  }
  switch (command.type) {
    case "add-window": {
      const error = windowShapeErrors(command.window);
      if (error) return error;
      if (getFloatingWindow(doc, command.window.id)) {
        return `add-window: window ${command.window.id} already exists`;
      }
      return null;
    }
    case "remove-window":
    case "focus-window":
      if (typeof command.windowId !== "string" || command.windowId.length === 0) {
        return `${command.type}: windowId is required`;
      }
      if (!getFloatingWindow(doc, command.windowId)) {
        return `${command.type}: unknown window ${command.windowId}`;
      }
      return null;
    case "blur-window":
      if (
        command.windowId !== undefined &&
        (typeof command.windowId !== "string" || command.windowId.length === 0)
      ) {
        return "blur-window: windowId must be a non-empty string";
      }
      if (command.windowId !== undefined && !getFloatingWindow(doc, command.windowId)) {
        return `blur-window: unknown window ${command.windowId}`;
      }
      return null;
    case "move-window-in-stack": {
      if (typeof command.windowId !== "string" || !getFloatingWindow(doc, command.windowId)) {
        return `move-window-in-stack: unknown window ${String(command.windowId)}`;
      }
      if (
        !Number.isInteger(command.index) ||
        command.index < 0 ||
        command.index >= doc.windows.length
      ) {
        return "move-window-in-stack: index must be an integer in [0, windows.length)";
      }
      return null;
    }
    case "set-window-bounds":
      if (typeof command.windowId !== "string" || !getFloatingWindow(doc, command.windowId)) {
        return `set-window-bounds: unknown window ${String(command.windowId)}`;
      }
      if (!isFloatingRect(command.bounds)) {
        return "set-window-bounds: bounds must have finite x/y and positive width/height";
      }
      return null;
    case "set-window-state":
      if (typeof command.windowId !== "string" || !getFloatingWindow(doc, command.windowId)) {
        return `set-window-state: unknown window ${String(command.windowId)}`;
      }
      if (!isFloatingWindowState(command.state)) {
        return 'set-window-state: state must be "normal" | "minimized" | "maximized"';
      }
      return null;
    case "update-window":
      if (typeof command.windowId !== "string" || !getFloatingWindow(doc, command.windowId)) {
        return `update-window: unknown window ${String(command.windowId)}`;
      }
      return patchErrors(command.patch);
  }
}

function fallbackFocus(windows: readonly FloatingWindow[], excludeId?: string): string | null {
  for (let index = windows.length - 1; index >= 0; index -= 1) {
    const window = windows[index]!;
    if (window.id === excludeId) continue;
    if (window.state !== "minimized") return window.id;
  }
  return null;
}

function applyPatch(window: FloatingWindow, patch: FloatingWindowPatch): FloatingWindow {
  const next = cloneFloatingWindow(window);
  if (patch.title !== undefined) {
    if (patch.title === null) delete next.title;
    else next.title = patch.title;
  }
  if (patch.paneType !== undefined) {
    if (patch.paneType === null) delete next.paneType;
    else next.paneType = patch.paneType;
  }
  if (patch.paneRef !== undefined) {
    if (patch.paneRef === null) delete next.paneRef;
    else {
      const ref: FloatingPaneRef = {};
      if (patch.paneRef.layerId !== undefined) ref.layerId = patch.paneRef.layerId;
      if (patch.paneRef.paneId !== undefined) ref.paneId = patch.paneRef.paneId;
      next.paneRef = ref;
    }
  }
  if (patch.minSize !== undefined) {
    if (patch.minSize === null) delete next.minSize;
    else next.minSize = { width: patch.minSize.width, height: patch.minSize.height };
  }
  if (patch.resizable !== undefined) next.resizable = patch.resizable;
  if (patch.draggable !== undefined) next.draggable = patch.draggable;
  if (patch.workAreaId !== undefined) {
    if (patch.workAreaId === null) delete next.workAreaId;
    else next.workAreaId = patch.workAreaId;
  }
  return next;
}

/** Pure reducer: invalid/no-op commands return the input doc reference. */
export function applyFloatingCommand(
  doc: FloatingDoc,
  command: FloatingCommand,
): FloatingDoc {
  if (validateFloatingCommand(doc, command) !== null) return doc;
  switch (command.type) {
    case "add-window": {
      const window = cloneFloatingWindow(command.window);
      const windows = [...doc.windows, window];
      const focusedId =
        window.state === "minimized" ? doc.focusedId : window.id;
      return { version: doc.version, windows, focusedId };
    }
    case "remove-window": {
      const index = doc.windows.findIndex((window) => window.id === command.windowId);
      if (index < 0) return doc;
      const windows = doc.windows.filter((window) => window.id !== command.windowId);
      const focusedId =
        doc.focusedId === command.windowId
          ? fallbackFocus(windows)
          : doc.focusedId;
      return { version: doc.version, windows, focusedId };
    }
    case "focus-window": {
      const index = doc.windows.findIndex((window) => window.id === command.windowId);
      const target = doc.windows[index];
      if (!target) return doc;
      const restored =
        target.state === "minimized"
          ? (() => {
              const next = cloneFloatingWindow(target);
              delete next.state;
              return next;
            })()
          : target;
      const rest = doc.windows.filter((window) => window.id !== command.windowId);
      if (
        doc.focusedId === command.windowId &&
        index === doc.windows.length - 1 &&
        target.state !== "minimized"
      ) {
        return doc;
      }
      return {
        version: doc.version,
        windows: [...rest, restored],
        focusedId: command.windowId,
      };
    }
    case "blur-window": {
      if (doc.focusedId === null) return doc;
      if (command.windowId !== undefined && command.windowId !== doc.focusedId) return doc;
      return { version: doc.version, windows: doc.windows, focusedId: null };
    }
    case "move-window-in-stack": {
      if (command.index === doc.windows.findIndex((window) => window.id === command.windowId)) {
        return doc;
      }
      const windows = [...doc.windows];
      const [target] = windows.splice(
        windows.findIndex((window) => window.id === command.windowId),
        1,
      );
      if (!target) return doc;
      windows.splice(command.index, 0, target);
      return { version: doc.version, windows, focusedId: doc.focusedId };
    }
    case "set-window-bounds": {
      const index = doc.windows.findIndex((window) => window.id === command.windowId);
      const target = doc.windows[index];
      if (!target) return doc;
      if (sameRect(target.bounds, command.bounds)) return doc;
      const next = cloneFloatingWindow(target);
      next.bounds = {
        x: command.bounds.x,
        y: command.bounds.y,
        width: command.bounds.width,
        height: command.bounds.height,
      };
      const windows = [...doc.windows];
      windows[index] = next;
      return { version: doc.version, windows, focusedId: doc.focusedId };
    }
    case "set-window-state": {
      const index = doc.windows.findIndex((window) => window.id === command.windowId);
      const target = doc.windows[index];
      if (!target) return doc;
      const current = target.state ?? "normal";
      if (current === command.state) return doc;
      const next = cloneFloatingWindow(target);
      if (command.state === "normal") delete next.state;
      else next.state = command.state;
      const windows = [...doc.windows];
      windows[index] = next;
      const focusedId =
        command.state === "minimized" && doc.focusedId === command.windowId
          ? fallbackFocus(windows, command.windowId)
          : doc.focusedId;
      return { version: doc.version, windows, focusedId };
    }
    case "update-window": {
      const index = doc.windows.findIndex((window) => window.id === command.windowId);
      const target = doc.windows[index];
      if (!target) return doc;
      const next = applyPatch(target, command.patch);
      if (sameWindow(target, next)) return doc;
      const windows = [...doc.windows];
      windows[index] = next;
      return { version: doc.version, windows, focusedId: doc.focusedId };
    }
  }
}

export interface ApplyFloatingCommandsResult {
  doc: FloatingDoc;
  applied: FloatingCommand[];
  rejected: Array<{ command: FloatingCommand; reason: string }>;
}

/** Apply a batch sequentially, skipping invalid commands with reasons. */
export function applyFloatingCommands(
  doc: FloatingDoc,
  commands: Iterable<FloatingCommand>,
): ApplyFloatingCommandsResult {
  let current = doc;
  const applied: FloatingCommand[] = [];
  const rejected: Array<{ command: FloatingCommand; reason: string }> = [];
  for (const command of commands) {
    const reason = validateFloatingCommand(current, command);
    if (reason) {
      rejected.push({ command, reason });
      continue;
    }
    const next = applyFloatingCommand(current, command);
    if (next !== current) applied.push(command);
    current = next;
  }
  return { doc: current, applied, rejected };
}

/** Human-readable command label for demo/host activity lists. */
export function describeFloatingCommand(command: FloatingCommand): string {
  switch (command.type) {
    case "add-window":
      return `add-window ${command.window.id}`;
    case "remove-window":
      return `remove-window ${command.windowId}`;
    case "focus-window":
      return `focus-window ${command.windowId}`;
    case "blur-window":
      return command.windowId ? `blur-window ${command.windowId}` : "blur-window";
    case "move-window-in-stack":
      return `move-window-in-stack ${command.windowId} → ${command.index}`;
    case "set-window-bounds":
      return `set-window-bounds ${command.windowId}`;
    case "set-window-state":
      return `set-window-state ${command.windowId} → ${command.state}`;
    case "update-window":
      return `update-window ${command.windowId}`;
  }
}
