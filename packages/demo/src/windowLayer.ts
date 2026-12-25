/**
 * Pure window-layer placement planning for the demo's float/undock flow.
 * Window layers live inside LayoutDoc (`Layer.window` + `Layer.world`).
 */
import type { LayoutCommand } from "@niri-layout/core";

export interface WindowLayerBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface WindowLayerCamera {
  x: number;
  y: number;
}

export interface WindowLayerPlacement {
  window: { width: number; height: number };
  world?: { x: number; y: number };
}

function finiteOr(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

/**
 * Convert viewport-space bounds into a window layer frame at the current
 * camera world origin. `world` is omitted when it resolves to (0,0).
 */
export function windowLayerPlacement(
  bounds: WindowLayerBounds,
  camera: WindowLayerCamera,
): WindowLayerPlacement {
  const width = Math.max(1, Math.round(finiteOr(bounds.width, 380)));
  const height = Math.max(1, Math.round(finiteOr(bounds.height, 260)));
  const x = finiteOr(camera.x, 0) + finiteOr(bounds.x, 0);
  const y = finiteOr(camera.y, 0) + finiteOr(bounds.y, 0);
  return {
    window: { width, height },
    ...(x !== 0 || y !== 0 ? { world: { x, y } } : {}),
  };
}

/** Map a branch-detach plan's `<insert-layer>` command to a window layer. */
export function withWindowLayerPlacement(
  commands: readonly LayoutCommand[],
  bounds: WindowLayerBounds,
  camera: WindowLayerCamera,
): LayoutCommand[] {
  const placement = windowLayerPlacement(bounds, camera);
  return commands.map((command): LayoutCommand => {
    if (command.type !== "insert-layer") return command;
    return {
      ...command,
      layer: {
        ...command.layer,
        window: { ...placement.window },
        ...(placement.world ? { world: { ...placement.world } } : {}),
      },
    };
  });
}
