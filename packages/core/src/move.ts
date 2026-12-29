/**
 * Generalized spatial move planner (zero DOM, pure functions).
 *
 * Explicitly separates two distinct actions:
 * - `"panCanvas"`: pans the runtime camera across the infinite canvas without
 *   emitting any document commands;
 * - `"moveElements"`: translates targeted layers (`Layer.world`) and/or
 *   delegates targeted nodes to an optional host adapter, emitting undoable
 *   `LayoutCommand`s plus preview positions.
 */
import {
  getLayer,
  isLayerVisible,
  isLayerWindowMaximized,
  isLayerWindowMinimized,
  resolveLayerFollow,
  resolveLayerWorld,
  type Layer,
  type LayerId,
  type LayerWorld,
  type LayoutDoc,
  type NodeId,
} from "./doc.ts";
import {
  panCanvasCamera,
  type CanvasBounds,
  type CanvasCamera,
} from "./canvas.ts";
import type { LayoutCommand } from "./commands.ts";


/** Layer ownership traversal that stays free of pipe-specific runtime code. */
function ownerLayerOfNode(doc: LayoutDoc, nodeId: NodeId): Layer | null {
  for (let index = doc.layers.length - 1; index >= 0; index -= 1) {
    const layer = doc.layers[index]!;
    if (layerContainsNode(doc, layer.rootId, nodeId)) return layer;
  }
  return null;
}

function layerContainsNode(doc: LayoutDoc, rootId: NodeId, targetId: NodeId): boolean {
  const stack: NodeId[] = [rootId];
  const seen = new Set<NodeId>();
  while (stack.length > 0) {
    const id = stack.pop()!;
    if (seen.has(id)) continue;
    seen.add(id);
    if (id === targetId) return true;
    const node = doc.nodes[id];
    if (!node) continue;
    if (node.kind === "stack") {
      for (const item of node.items) stack.push(item.nodeId);
    } else if (node.kind === "pane") {
      if (node.stackId) stack.push(node.stackId);
    } else {
      for (const childId of node.children) stack.push(childId);
    }
  }
  return false;
}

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

function finiteOrZero(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function normalizeCoord(value: number, round: boolean): number {
  const next = round ? Math.round(value) : value;
  return Object.is(next, -0) ? 0 : next;
}

/**
 * Select layers eligible for a bulk move operation.
 *
 * Defaults to live layers (`visible !== false`, not detached, not minimized)
 * where `resolveLayerFollow(layer)` is `true`. When `layerIds` is supplied,
 * selects matching existing layers and allows even camera-pinned
 * (`follow: false`) layers unless `includePinned: false` is passed.
 */
export function selectMovableLayers(
  doc: LayoutDoc,
  options: SelectMovableLayersOptions = {},
): Layer[] {
  const hasExplicitIds = options.layerIds !== undefined;
  const idSet = hasExplicitIds ? new Set(options.layerIds) : null;
  const includePinned = options.includePinned ?? hasExplicitIds;
  const includeHidden = options.includeHidden === true;
  const includeDetached = options.includeDetached === true;

  const selected: Layer[] = [];
  for (const layer of doc.layers) {
    if (idSet && !idSet.has(layer.id)) continue;
    if (!includeDetached && layer.detached === true) continue;
    if (!includeHidden && (!isLayerVisible(layer) || isLayerWindowMinimized(layer))) {
      continue;
    }
    if (!includePinned && !resolveLayerFollow(layer)) continue;
    selected.push(layer);
  }
  return selected;
}

/**
 * Plan a pure canvas camera pan.
 *
 * Applies `delta` directly as a camera-space offset (`camera.x + delta.dx`,
 * `camera.y + delta.dy`) via {@link panCanvasCamera} and clamps to `bounds`.
 * Emits no document commands.
 */
export function planCanvasPan(
  camera: CanvasCamera,
  bounds: CanvasBounds | null,
  viewport: { width: number; height: number },
  delta: MoveDelta,
): MovePlan {
  const nextCamera = panCanvasCamera(
    camera,
    finiteOrZero(delta?.dx),
    finiteOrZero(delta?.dy),
    bounds,
    viewport,
  );
  return {
    action: "panCanvas",
    camera: nextCamera,
    commands: [],
    layerPreviews: {},
    nodeTargets: [],
  };
}

/**
 * Plan moving one or more targeted elements (layers and/or nodes) by `delta`.
 *
 * - Layer targets translate each existing, non-detached, non-maximized layer
 *   (including explicitly targeted `follow: false` pinned layers), populating
 *   `layerPreviews[layerId]` and emitting `setLayerWorld` when changed.
 * - Node targets are deduplicated and automatically skipped when their owning
 *   layer is already being moved in the same plan (avoiding double-move), then
 *   recorded in `nodeTargets` and optionally translated via `options.nodeAdapter`.
 */
export function planElementsMove(
  doc: LayoutDoc,
  targets: readonly MoveTarget[],
  delta: MoveDelta,
  options: MoveElementsOptions = {},
): MovePlan {
  const safeDelta: MoveDelta = {
    dx: finiteOrZero(delta?.dx),
    dy: finiteOrZero(delta?.dy),
  };
  const round = options.round !== false;
  const commands: LayoutCommand[] = [];
  const layerPreviews: Record<LayerId, LayerWorld> = {};
  const nodeTargets: NodeId[] = [];
  const targetedLayers = new Set<LayerId>();

  // Pass 1: collect and plan unique layer moves.
  for (const target of targets) {
    if (target.kind !== "layer") continue;
    if (targetedLayers.has(target.layerId)) continue;
    const layer = getLayer(doc, target.layerId);
    if (!layer) continue;
    if (layer.detached === true) continue;
    if (isLayerWindowMaximized(layer)) continue;
    if (
      options.includeHidden === false &&
      (!isLayerVisible(layer) || isLayerWindowMinimized(layer))
    ) {
      continue;
    }
    targetedLayers.add(layer.id);
    const current = resolveLayerWorld(layer);
    const nextWorld: LayerWorld = {
      x: normalizeCoord(current.x + safeDelta.dx, round),
      y: normalizeCoord(current.y + safeDelta.dy, round),
    };
    layerPreviews[layer.id] = nextWorld;
    if (nextWorld.x !== current.x || nextWorld.y !== current.y) {
      commands.push({
        type: "setLayerWorld",
        layerId: layer.id,
        world: nextWorld,
      });
    }
  }

  // Pass 2: collect unique node targets whose owning layer is not also moving.
  const seenNodes = new Set<NodeId>();
  for (const target of targets) {
    if (target.kind !== "node") continue;
    if (!target.nodeId || seenNodes.has(target.nodeId)) continue;
    if (!doc.nodes[target.nodeId]) continue;
    const ownerLayerId = ownerLayerOfNode(doc, target.nodeId)?.id ?? target.layerId ?? null;
    if (ownerLayerId !== null && targetedLayers.has(ownerLayerId)) continue;
    seenNodes.add(target.nodeId);
    nodeTargets.push(target.nodeId);
    if (options.nodeAdapter) {
      const adapted = options.nodeAdapter({
        doc,
        nodeId: target.nodeId,
        layerId: ownerLayerId,
        delta: safeDelta,
      });
      if (adapted) {
        for (const command of adapted) commands.push(command);
      }
    }
  }

  return {
    action: "moveElements",
    camera: null,
    commands,
    layerPreviews,
    nodeTargets,
  };
}

/** Dispatch a generalized move request to either canvas pan or element move. */
export function planMove(doc: LayoutDoc, request: MoveRequest): MovePlan {
  if (request.action === "panCanvas") {
    return planCanvasPan(
      request.camera,
      request.bounds,
      request.viewport,
      request.delta,
    );
  }
  return planElementsMove(doc, request.targets, request.delta, request.options);
}
