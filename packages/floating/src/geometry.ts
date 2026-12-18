/**
 * Pure floating-window geometry helpers shared by the DOM controller and
 * headless hosts.
 *
 * Work areas are expressed in floating-root coordinates. Normal windows are
 * clamped fully inside their work area with a minimum usable size; maximized
 * windows fill the work area; minimized windows keep geometry but are marked
 * invisible. Nothing here reads the DOM.
 */
import {
  DEFAULT_FLOATING_MIN_HEIGHT,
  DEFAULT_FLOATING_MIN_WIDTH,
  DEFAULT_WORK_AREA,
  type FloatingDoc,
  type FloatingRect,
  type FloatingSize,
  type FloatingWindow,
  type FloatingWindowId,
  type FloatingWindowState,
  type FloatingWorkArea,
} from "./model.ts";

export type FloatingResizeDirection = "n" | "s" | "e" | "w" | "ne" | "nw" | "se" | "sw";

export interface FloatingGeometryOptions {
  /** Resolve a work area per window (highest precedence). */
  getWorkArea?: (window: FloatingWindow) => FloatingWorkArea;
  /** Named work areas selected by `window.workAreaId` (or the first one). */
  workAreas?: readonly FloatingWorkArea[];
  /** Fallback minimum width/height when a window has no explicit `minSize`. */
  minWidth?: number;
  minHeight?: number;
}

export interface FloatingBox {
  windowId: FloatingWindowId;
  state: FloatingWindowState;
  visible: boolean;
  focused: boolean;
  /** 1-based paint order (0 for a minimized window; DOM may still keep z). */
  z: number;
  /** Effective rendered rect (maximized = work area; normal = clamped bounds). */
  rect: FloatingRect;
  /** Window's stored normal rect (unclamped). */
  normalBounds: FloatingRect;
  workArea: FloatingWorkArea;
  minSize: FloatingSize;
}

export interface FloatingGeometry {
  boxes: FloatingBox[];
  byId: Record<FloatingWindowId, FloatingBox>;
  focusedId: FloatingWindowId | null;
}

function positive(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : fallback;
}

function sanitizeWorkArea(area: FloatingWorkArea | undefined): FloatingWorkArea {
  if (!area) {
    return { ...DEFAULT_WORK_AREA };
  }
  const id = typeof area.id === "string" && area.id.length > 0 ? area.id : undefined;
  const out: FloatingWorkArea = {
    x: Number.isFinite(area.x) ? area.x : 0,
    y: Number.isFinite(area.y) ? area.y : 0,
    width: positive(area.width, DEFAULT_WORK_AREA.width),
    height: positive(area.height, DEFAULT_WORK_AREA.height),
  };
  if (id !== undefined) out.id = id;
  return out;
}

export function resolveFloatingWorkArea(
  window: FloatingWindow,
  options: FloatingGeometryOptions = {},
): FloatingWorkArea {
  if (options.getWorkArea) {
    return sanitizeWorkArea(options.getWorkArea(window));
  }
  const areas = options.workAreas;
  if (areas && areas.length > 0) {
    const requested = window.workAreaId;
    if (typeof requested === "string") {
      const match = areas.find((area) => area.id === requested);
      if (match) return sanitizeWorkArea(match);
    }
    return sanitizeWorkArea(areas[0]);
  }
  return { ...DEFAULT_WORK_AREA };
}

export function floatingWindowMinSize(
  window: FloatingWindow,
  options: FloatingGeometryOptions = {},
): FloatingSize {
  return {
    width:
      window.minSize?.width ??
      positive(options.minWidth, DEFAULT_FLOATING_MIN_WIDTH),
    height:
      window.minSize?.height ??
      positive(options.minHeight, DEFAULT_FLOATING_MIN_HEIGHT),
  };
}

/** Fully contain `rect` inside `workArea` and clamp to a minimum size. */
export function clampFloatingRect(
  rect: FloatingRect,
  workArea: FloatingRect,
  minSize: FloatingSize = {
    width: DEFAULT_FLOATING_MIN_WIDTH,
    height: DEFAULT_FLOATING_MIN_HEIGHT,
  },
): FloatingRect {
  const maxWidth = Math.max(1, workArea.width);
  const maxHeight = Math.max(1, workArea.height);
  const minWidth = Math.min(positive(minSize.width, DEFAULT_FLOATING_MIN_WIDTH), maxWidth);
  const minHeight = Math.min(positive(minSize.height, DEFAULT_FLOATING_MIN_HEIGHT), maxHeight);
  const width = Math.min(maxWidth, Math.max(minWidth, Number.isFinite(rect.width) ? rect.width : minWidth));
  const height = Math.min(maxHeight, Math.max(minHeight, Number.isFinite(rect.height) ? rect.height : minHeight));
  const maxX = workArea.x + maxWidth - width;
  const maxY = workArea.y + maxHeight - height;
  const x = Math.min(maxX, Math.max(workArea.x, Number.isFinite(rect.x) ? rect.x : workArea.x));
  const y = Math.min(maxY, Math.max(workArea.y, Number.isFinite(rect.y) ? rect.y : workArea.y));
  return { x, y, width, height };
}

/**
 * Resize a normal window rect from a direction handle. Dragging inside the
 * work area adjusts edges; edges clamp to the work area and minimum size.
 */
export function resizeFloatingRect(
  start: FloatingRect,
  direction: FloatingResizeDirection,
  dx: number,
  dy: number,
  workArea: FloatingRect,
  minSize: FloatingSize = {
    width: DEFAULT_FLOATING_MIN_WIDTH,
    height: DEFAULT_FLOATING_MIN_HEIGHT,
  },
): FloatingRect {
  const base = clampFloatingRect(start, workArea, minSize);
  const maxWidth = Math.max(1, workArea.width);
  const maxHeight = Math.max(1, workArea.height);
  const minWidth = Math.min(positive(minSize.width, DEFAULT_FLOATING_MIN_WIDTH), maxWidth);
  const minHeight = Math.min(positive(minSize.height, DEFAULT_FLOATING_MIN_HEIGHT), maxHeight);
  let left = base.x;
  let top = base.y;
  let right = base.x + base.width;
  let bottom = base.y + base.height;
  const moveX = Number.isFinite(dx) ? dx : 0;
  const moveY = Number.isFinite(dy) ? dy : 0;
  const maxRight = workArea.x + maxWidth;
  const maxBottom = workArea.y + maxHeight;
  if (direction.includes("w")) {
    left = Math.min(right - minWidth, Math.max(workArea.x, left + moveX));
  }
  if (direction.includes("e")) {
    right = Math.max(left + minWidth, Math.min(maxRight, right + moveX));
  }
  if (direction.includes("n")) {
    top = Math.min(bottom - minHeight, Math.max(workArea.y, top + moveY));
  }
  if (direction.includes("s")) {
    bottom = Math.max(top + minHeight, Math.min(maxBottom, bottom + moveY));
  }
  return { x: left, y: top, width: right - left, height: bottom - top };
}

/** Move a rect by a delta, clamped inside the work area. */
export function moveFloatingRect(
  start: FloatingRect,
  dx: number,
  dy: number,
  workArea: FloatingRect,
  minSize: FloatingSize = {
    width: DEFAULT_FLOATING_MIN_WIDTH,
    height: DEFAULT_FLOATING_MIN_HEIGHT,
  },
): FloatingRect {
  const base = clampFloatingRect(start, workArea, minSize);
  return clampFloatingRect(
    {
      x: base.x + (Number.isFinite(dx) ? dx : 0),
      y: base.y + (Number.isFinite(dy) ? dy : 0),
      width: base.width,
      height: base.height,
    },
    workArea,
    minSize,
  );
}

export interface FloatingSnapTarget {
  zone: "left" | "right" | "top";
  /** Target rect when snapping: half-screen for left/right, work area for top. */
  rect: FloatingRect;
  state: "normal" | "maximized";
}

/**
 * Resolve edge-snap intent from a pointer position in floating-root
 * coordinates. Left/right edges snap to half-screen normal windows; the top
 * edge maximizes. Corners prefer maximize.
 */
export function resolveFloatingSnapTarget(
  pointer: { x: number; y: number },
  workArea: FloatingRect,
  threshold = 14,
): FloatingSnapTarget | null {
  const t = positive(threshold, 14);
  if (!Number.isFinite(pointer.x) || !Number.isFinite(pointer.y)) return null;
  const right = workArea.x + workArea.width;
  const bottom = workArea.y + workArea.height;
  const inX = pointer.x >= workArea.x && pointer.x <= right;
  const inY = pointer.y >= workArea.y && pointer.y <= bottom;
  if (!inX || !inY) return null;
  if (pointer.y <= workArea.y + t) {
    return {
      zone: "top",
      rect: {
        x: workArea.x,
        y: workArea.y,
        width: workArea.width,
        height: workArea.height,
      },
      state: "maximized",
    };
  }
  if (pointer.x <= workArea.x + t) {
    return {
      zone: "left",
      rect: {
        x: workArea.x,
        y: workArea.y,
        width: workArea.width / 2,
        height: workArea.height,
      },
      state: "normal",
    };
  }
  if (pointer.x >= right - t) {
    return {
      zone: "right",
      rect: {
        x: workArea.x + workArea.width / 2,
        y: workArea.y,
        width: workArea.width / 2,
        height: workArea.height,
      },
      state: "normal",
    };
  }
  return null;
}

export function resolveFloatingBox(
  window: FloatingWindow,
  options: FloatingGeometryOptions = {},
  focused = false,
  z = 1,
): FloatingBox {
  const workArea = resolveFloatingWorkArea(window, options);
  const minSize = floatingWindowMinSize(window, options);
  const state: FloatingWindowState = window.state ?? "normal";
  const normalBounds = { ...window.bounds };
  const clampedNormal = clampFloatingRect(window.bounds, workArea, minSize);
  const rect =
    state === "maximized"
      ? { x: workArea.x, y: workArea.y, width: workArea.width, height: workArea.height }
      : clampedNormal;
  return {
    windowId: window.id,
    state,
    visible: state !== "minimized",
    focused,
    z,
    rect,
    normalBounds,
    workArea,
    minSize,
  };
}

/** Resolve effective boxes for every window in z order (bottom → top). */
export function resolveFloatingGeometry(
  doc: FloatingDoc,
  options: FloatingGeometryOptions = {},
): FloatingGeometry {
  const boxes: FloatingBox[] = [];
  const byId: Record<FloatingWindowId, FloatingBox> = {};
  doc.windows.forEach((window, index) => {
    const box = resolveFloatingBox(window, options, doc.focusedId === window.id, index + 1);
    boxes.push(box);
    byId[window.id] = box;
  });
  return { boxes, byId, focusedId: doc.focusedId };
}
