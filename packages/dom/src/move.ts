/**
 * DOM move controller bridging core's pure spatial move planner
 * (`planMove` / `planCanvasPan` / `planElementsMove`) to a DOM host.
 *
 * Explicitly keeps canvas camera panning (`pan-canvas`, runtime-only) separate
 * from element translation (`move-elements`, previewed live and committed as
 * one atomic command batch).
 */
import {
  planCanvasPan,
  planElementsMove,
  planMove,
  type CanvasBounds,
  type CanvasCamera,
  type LayerId,
  type LayerWorld,
  type LayoutCommand,
  type LayoutDoc,
  type MoveDelta,
  type MoveElementsOptions,
  type MovePlan,
  type MoveTarget,
} from "@niri-layout/core";

export interface MoveControllerHost {
  getDoc(): LayoutDoc;
  getCamera(): CanvasCamera;
  setCamera(camera: CanvasCamera): void;
  getCanvasBounds(): CanvasBounds | null;
  getViewport(): { width: number; height: number };
  emitBatch(commands: readonly LayoutCommand[]): void;
  previewLayerWorlds(previews: Readonly<Record<LayerId, LayerWorld>> | null): void;
}

export interface MoveController {
  panCanvas(delta: MoveDelta): MovePlan;
  moveElements(
    targets: readonly MoveTarget[],
    delta: MoveDelta,
    options?: MoveElementsOptions,
  ): MovePlan;
  previewElementsMove(
    targets: readonly MoveTarget[],
    delta: MoveDelta,
    options?: MoveElementsOptions,
  ): MovePlan;
  clearPreview(): void;
}

export function createMoveController(host: MoveControllerHost): MoveController {
  return {
    panCanvas(delta) {
      const plan = planCanvasPan(
        host.getCamera(),
        host.getCanvasBounds(),
        host.getViewport(),
        delta,
      );
      if (plan.camera) host.setCamera(plan.camera);
      return plan;
    },

    moveElements(targets, delta, options) {
      const plan = planMove(host.getDoc(), {
        action: "move-elements",
        targets,
        delta,
        ...(options !== undefined ? { options } : {}),
      });
      host.previewLayerWorlds(null);
      if (plan.commands.length > 0) host.emitBatch(plan.commands);
      return plan;
    },

    previewElementsMove(targets, delta, options) {
      const plan = planElementsMove(host.getDoc(), targets, delta, options);
      host.previewLayerWorlds(
        Object.keys(plan.layerPreviews).length > 0 ? plan.layerPreviews : null,
      );
      return plan;
    },

    clearPreview() {
      host.previewLayerWorlds(null);
    },
  };
}
