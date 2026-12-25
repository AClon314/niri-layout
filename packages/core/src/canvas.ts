/**
 * Infinite-canvas pure geometry helpers (zero DOM, side-effect free).
 *
 * Layers sit on a world-space plane; each live layer's frame is a viewport-
 * sized rectangle at its resolved `world` origin. The camera is the world
 * point of the viewport's top-left corner. Content bounds are padded by one
 * full viewport in every direction as the allowed world domain, so the camera
 * can pan until the content just leaves the viewport on either side but not
 * stop with content unreachable.
 */
import {
  resolveLayerWindow,
  resolveLayerWorld,
  type Layer,
  type LayerWindow,
  type LayerWorld,
} from "./doc.ts";

export interface CanvasRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface CanvasBounds {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface CanvasCamera {
  x: number;
  y: number;
}

export interface CanvasCameraBounds {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

function finiteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

/** Positive finite viewport extent; non-positive/non-finite collapses to 0. */
function sanitizeExtent(value: unknown): number {
  return finiteNumber(value) && value > 0 ? value : 0;
}

function sanitizeBounds(content: CanvasBounds | null | undefined): CanvasBounds | null {
  if (typeof content !== "object" || content === null) return null;
  const { left, top, right, bottom } = content;
  if (!finiteNumber(left) || !finiteNumber(top) || !finiteNumber(right) || !finiteNumber(bottom)) {
    return null;
  }
  if (right < left || bottom < top) return null;
  return { left, top, right, bottom };
}

/**
 * Axis-aligned world bounds of layer frames. Empty/non-finite frames and
 * zero/negative-size frames are ignored; returns `null` when nothing remains.
 */
export function computeCanvasBounds(frames: readonly CanvasRect[]): CanvasBounds | null {
  if (!Array.isArray(frames) || frames.length === 0) return null;
  let left = Number.POSITIVE_INFINITY;
  let top = Number.POSITIVE_INFINITY;
  let right = Number.NEGATIVE_INFINITY;
  let bottom = Number.NEGATIVE_INFINITY;
  let found = false;
  for (const frame of frames) {
    if (typeof frame !== "object" || frame === null) continue;
    const { x, y, width, height } = frame;
    if (!finiteNumber(x) || !finiteNumber(y) || !finiteNumber(width) || !finiteNumber(height)) {
      continue;
    }
    if (width <= 0 || height <= 0) continue;
    const frameRight = x + width;
    const frameBottom = y + height;
    if (!finiteNumber(frameRight) || !finiteNumber(frameBottom)) continue;
    left = Math.min(left, x);
    top = Math.min(top, y);
    right = Math.max(right, frameRight);
    bottom = Math.max(bottom, frameBottom);
    found = true;
  }
  if (!found) return null;
  return { left, top, right, bottom };
}

/**
 * Allowed camera top-left range: the content bbox expanded by 100% of the
 * viewport on every side. Empty content falls back to the viewport rectangle
 * `{ left: 0, top: 0, right: vw, bottom: vh }` (same ±viewport clamp).
 * Non-positive/non-finite viewport extents collapse safely to 0.
 */
export function resolveCameraBounds(
  content: CanvasBounds | null,
  viewport: { width: number; height: number },
): CanvasCameraBounds {
  const vw = sanitizeExtent(viewport?.width);
  const vh = sanitizeExtent(viewport?.height);
  const bounds = sanitizeBounds(content) ?? { left: 0, top: 0, right: vw, bottom: vh };
  const minXRaw = bounds.left - vw;
  const minYRaw = bounds.top - vh;
  const minX = finiteNumber(minXRaw) ? minXRaw : -Number.MAX_VALUE;
  const maxX = finiteNumber(bounds.right) ? bounds.right : Number.MAX_VALUE;
  const minY = finiteNumber(minYRaw) ? minYRaw : -Number.MAX_VALUE;
  const maxY = finiteNumber(bounds.bottom) ? bounds.bottom : Number.MAX_VALUE;
  return { minX, maxX, minY, maxY };
}

/** Clamp a camera into the content/viewport allowed domain; never returns NaN. */
export function clampCanvasCamera(
  camera: CanvasCamera,
  content: CanvasBounds | null,
  viewport: { width: number; height: number },
): CanvasCamera {
  const { minX, maxX, minY, maxY } = resolveCameraBounds(content, viewport);
  const rawX = typeof camera?.x === "number" ? camera.x : Number.NaN;
  const rawY = typeof camera?.y === "number" ? camera.y : Number.NaN;
  const x = Number.isNaN(rawX) ? 0 : rawX;
  const y = Number.isNaN(rawY) ? 0 : rawY;
  return {
    x: Math.min(maxX, Math.max(minX, x)),
    y: Math.min(maxY, Math.max(minY, y)),
  };
}

/** Pan from `start` by a delta (non-finite deltas treated as 0), then clamp. */
export function panCanvasCamera(
  start: CanvasCamera,
  deltaX: number,
  deltaY: number,
  content: CanvasBounds | null,
  viewport: { width: number; height: number },
): CanvasCamera {
  const startX = finiteNumber(start?.x) ? start.x : 0;
  const startY = finiteNumber(start?.y) ? start.y : 0;
  const dx = finiteNumber(deltaX) ? deltaX : 0;
  const dy = finiteNumber(deltaY) ? deltaY : 0;
  return clampCanvasCamera({ x: startX + dx, y: startY + dy }, content, viewport);
}

/**
 * World-space frame of a layer:
 * - normal full-canvas layer: `world` origin with viewport size;
 * - window layer: `world` origin with `window.width`/`window.height`;
 * - maximized window: `{ x: 0, y: 0, width: viewportWidth, height: viewportHeight }`.
 * Non-finite/negative extents collapse to 0; non-finite world components fall
 * back to 0.
 */
export function canvasFrameForLayer(
  layer: {
    world?: LayerWorld | undefined;
    window?: LayerWindow | undefined;
  },
  viewportWidth: number,
  viewportHeight: number,
): CanvasRect {
  const world = resolveLayerWorld(layer as Pick<Layer, "world">);
  const window = resolveLayerWindow(layer as Pick<Layer, "window">);
  if (window) {
    if (window.state === "maximized") {
      return {
        x: 0,
        y: 0,
        width: sanitizeExtent(viewportWidth),
        height: sanitizeExtent(viewportHeight),
      };
    }
    return {
      x: world.x,
      y: world.y,
      width: sanitizeExtent(window.width),
      height: sanitizeExtent(window.height),
    };
  }
  return {
    x: world.x,
    y: world.y,
    width: sanitizeExtent(viewportWidth),
    height: sanitizeExtent(viewportHeight),
  };
}

/**
 * Camera that centers `rect` in the viewport, clamped against `content`
 * (defaults to the rect's own bounds when omitted; pass `null` for the empty-
 * content fallback).
 */
export function canvasCameraForRect(
  rect: CanvasRect,
  viewport: { width: number; height: number },
  content?: CanvasBounds | null,
): CanvasCamera {
  const x = finiteNumber(rect?.x) ? rect.x : 0;
  const y = finiteNumber(rect?.y) ? rect.y : 0;
  const width = finiteNumber(rect?.width) ? Math.max(0, rect.width) : 0;
  const height = finiteNumber(rect?.height) ? Math.max(0, rect.height) : 0;
  const vw = sanitizeExtent(viewport?.width);
  const vh = sanitizeExtent(viewport?.height);
  const camera: CanvasCamera = {
    x: x + width / 2 - vw / 2,
    y: y + height / 2 - vh / 2,
  };
  if (content === undefined) {
    const right = x + width;
    const bottom = y + height;
    const ownBounds: CanvasBounds | null =
      finiteNumber(right) && finiteNumber(bottom)
        ? { left: x, top: y, right, bottom }
        : null;
    return clampCanvasCamera(camera, ownBounds, viewport);
  }
  return clampCanvasCamera(camera, content, viewport);
}
