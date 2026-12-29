/**
 * Generalized spatial move planner (zero DOM, pure functions).
 *
 * Thin wrapper over `@addonrpc/layer-layout/move` that injects
 * {@link PIPE_NODE_SPECS} so ownership traversal understands native Pipe
 * nodes. Explicitly separates two distinct actions:
 * - `"panCanvas"`: pans the runtime camera across the infinite canvas without
 *   emitting any document commands;
 * - `"moveElements"`: translates targeted layers (`Layer.world`) and/or
 *   delegates targeted nodes to an optional host adapter, emitting undoable
 *   `LayoutCommand`s plus preview positions.
 */
import {
  planCanvasPan as layerPlanCanvasPan,
  planElementsMove as layerPlanElementsMove,
  planMove as layerPlanMove,
  selectMovableLayers as layerSelectMovableLayers,
  type MoveRequest as LayerMoveRequest,
  type SelectMovableLayersOptions as LayerSelectMovableLayersOptions,
} from "@addonrpc/layer-layout/move";
import type { LayoutDoc as LayerLayoutDoc } from "@addonrpc/layer-layout";
import type { CanvasBounds, CanvasCamera } from "./canvas.ts";
import type { Layer, LayerId, LayerWorld, LayoutDoc, NodeId } from "./doc.ts";
import type { LayoutCommand } from "./commands.ts";
import { PIPE_NODE_SPECS } from "./pipeNodeSpec.ts";

export type MoveActionKind = "panCanvas" | "moveElements";

export type MoveTarget =
  | { kind: "camera" }
  | { kind: "layer"; layerId: LayerId }
  | { kind: "node"; nodeId: NodeId; layerId?: LayerId };

export interface MoveDelta {
  dx: number;
  dy: number;
}

export type MoveNodeAdapter = (context: {
  doc: LayoutDoc;
  nodeId: NodeId;
  layerId: LayerId | null;
  delta: MoveDelta;
}) => readonly LayoutCommand[] | null | undefined;

export interface MoveElementsOptions {
  /** Round translated layer coordinates to integer pixels (default `true`). */
  round?: boolean;
  /**
   * Whether hidden/minimized layers are eligible when targeted. Defaults to
   * allowing existing non-detached, non-maximized layers; set `false` to skip
   * hidden and minimized layers.
   */
  includeHidden?: boolean;
  /** Optional adapter translating `{ kind: "node" }` targets into commands. */
  nodeAdapter?: MoveNodeAdapter;
}

export interface SelectMovableLayersOptions {
  /** Include camera-pinned (`follow: false`) layers (default `false`, or `true` when `layerIds` is supplied). */
  includePinned?: boolean;
  /** Include hidden (`visible: false`) and minimized window layers (default `false`). */
  includeHidden?: boolean;
  /** Include detached pop-out layers (default `false`). */
  includeDetached?: boolean;
  /** Explicit subset of layer ids to select (allows pinned layers unless `includePinned: false`). */
  layerIds?: readonly LayerId[];
}

export interface MovePlan {
  action: MoveActionKind;
  camera: CanvasCamera | null;
  commands: LayoutCommand[];
  layerPreviews: Record<LayerId, LayerWorld>;
  nodeTargets: NodeId[];
}

export type MoveRequest =
  | {
      action: "panCanvas";
      camera: CanvasCamera;
      bounds: CanvasBounds | null;
      viewport: { width: number; height: number };
      delta: MoveDelta;
    }
  | {
      action: "moveElements";
      targets: readonly MoveTarget[];
      delta: MoveDelta;
      options?: MoveElementsOptions;
    };

/**
 * Select layers eligible for a bulk move operation.
 *
 * Delegates to `@addonrpc/layer-layout/move`; semantics match the shared
 * layer kernel (`visible !== false`, not detached/minimized, follows camera).
 */
export function selectMovableLayers(
  doc: LayoutDoc,
  options: SelectMovableLayersOptions = {},
): Layer[] {
  return layerSelectMovableLayers(
    doc as unknown as LayerLayoutDoc,
    options as LayerSelectMovableLayersOptions,
  ) as unknown as Layer[];
}

/**
 * Plan a pure canvas camera pan.
 *
 * Delegates to `@addonrpc/layer-layout/move`; emits no document commands.
 */
export function planCanvasPan(
  camera: CanvasCamera,
  bounds: CanvasBounds | null,
  viewport: { width: number; height: number },
  delta: MoveDelta,
): MovePlan {
  return layerPlanCanvasPan(camera, bounds, viewport, delta) as unknown as MovePlan;
}

/**
 * Plan moving one or more targeted elements (layers and/or nodes) by `delta`.
 *
 * Delegates to `@addonrpc/layer-layout/move` with {@link PIPE_NODE_SPECS}
 * injected so node ownership traverses Pipe children without local
 * reimplementation.
 */
export function planElementsMove(
  doc: LayoutDoc,
  targets: readonly MoveTarget[],
  delta: MoveDelta,
  options: MoveElementsOptions = {},
): MovePlan {
  const layerOptions = {
    ...(options.round !== undefined ? { round: options.round } : {}),
    ...(options.includeHidden !== undefined ? { includeHidden: options.includeHidden } : {}),
    nodeSpecs: PIPE_NODE_SPECS,
    ...(options.nodeAdapter
      ? {
          nodeAdapter: (context: {
            doc: LayerLayoutDoc;
            nodeId: NodeId;
            layerId: LayerId | null;
            delta: MoveDelta;
          }) =>
            options.nodeAdapter!({
              doc: context.doc as unknown as LayoutDoc,
              nodeId: context.nodeId,
              layerId: context.layerId,
              delta: context.delta,
            }),
        }
      : {}),
  };
  return layerPlanElementsMove(
    doc as unknown as LayerLayoutDoc,
    targets as unknown as Parameters<typeof layerPlanElementsMove>[1],
    delta,
    layerOptions as unknown as Parameters<typeof layerPlanElementsMove>[3],
  ) as unknown as MovePlan;
}

/** Dispatch a generalized move request to either canvas pan or element move. */
export function planMove(doc: LayoutDoc, request: MoveRequest): MovePlan {
  return layerPlanMove(
    doc as unknown as LayerLayoutDoc,
    request as unknown as LayerMoveRequest,
    PIPE_NODE_SPECS,
  ) as unknown as MovePlan;
}
