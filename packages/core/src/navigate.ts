/**
 * Focus / move helpers. Pure functions that turn directional intent into pane
 * ids or commands, shared by the DOM, the terminal adapter and any host.
 *
 * Focus is geometry based (works across nested pipes); structural moves are
 * tree based (they only need parent/child relationships).
 */
import {
  findNodePosition,
  getNode,
  getPipe,
  layerNodeIds,
  parentOf,
  type Axis,
  type LayoutDoc,
  type NodeId,
  type PaneId,
} from "./doc.ts";
import { nodeExtent, type LayoutGeometry, type NodeBox } from "./geometry.ts";
import type { LayoutCommand } from "./commands.ts";

export type Direction = "left" | "right" | "up" | "down";

export const DIRECTIONS: readonly Direction[] = ["left", "right", "up", "down"];

export function directionAxis(direction: Direction): Axis {
  return direction === "left" || direction === "right" ? "x" : "y";
}

/**
 * Nearest pane in `direction` from `paneId`, using the geometry.
 * Returns `null` at the edges (no wrap-around).
 */
export function neighborPane(
  geometry: LayoutGeometry,
  paneId: PaneId,
  direction: Direction,
): PaneId | null {
  const from = geometry.byId.get(paneId);
  if (!from) return null;
  const layer = geometry.layerById.get(from.layerId);
  if (!layer) return null;
  const origin = centerOf(from);
  const axis = directionAxis(direction);
  let best: PaneId | null = null;
  let bestScore = Number.POSITIVE_INFINITY;

  for (const candidate of layer.panes) {
    if (candidate.id === paneId) continue;
    const center = centerOf(candidate);
    const dx = center.x - origin.x;
    const dy = center.y - origin.y;
    const primary = direction === "left" ? -dx : direction === "right" ? dx : direction === "up" ? -dy : dy;
    if (primary <= 0.5) continue;
    const secondary = axis === "x" ? Math.abs(dy) : Math.abs(dx);
    // Panes that share a band with the origin win over far-away diagonals.
    const overlap =
      axis === "x"
        ? overlapLength(from.y, from.height, candidate.y, candidate.height)
        : overlapLength(from.x, from.width, candidate.x, candidate.width);
    const span = axis === "x" ? Math.max(from.height, 1) : Math.max(from.width, 1);
    const overlapRatio = Math.min(1, overlap / span);
    const score = primary + secondary * 3 - overlapRatio * primary * 0.75;
    if (score < bestScore) {
      bestScore = score;
      best = candidate.id as PaneId;
    }
  }
  return best;
}

/** `focus-pane` command for a direction, or `null` when the move is clipped. */
export function focusCommandFor(
  geometry: LayoutGeometry,
  paneId: PaneId,
  direction: Direction,
): LayoutCommand | null {
  const next = neighborPane(geometry, paneId, direction);
  if (!next || next === paneId) return null;
  return { type: "focus-pane", paneId: next };
}

/**
 * `move-pane` for a direction (the niri "move window" gesture).
 *
 * - along the owning pipe's flow axis → swap with the neighbouring sibling
 * - perpendicular to it → join the neighbouring sibling pipe (the adjacent
 *   group) at the matching slot
 */
export function moveCommandFor(
  doc: LayoutDoc,
  paneId: PaneId,
  direction: Direction,
): LayoutCommand | null {
  const position = findNodePosition(doc, paneId);
  if (!position) return null;
  const pipe = getPipe(doc, position.parentId);
  if (!pipe) return null;
  const axis = directionAxis(direction);
  const offset = direction === "up" || direction === "left" ? -1 : 1;

  if (pipe.flowAxis === axis) {
    const index = position.index + offset;
    if (index < 0 || index >= pipe.children.length) return null;
    return { type: "move-pane", paneId, parentId: pipe.id, index };
  }

  // Perpendicular: hop into the neighbouring sibling pipe (adjacent group).
  const parent = parentOf(doc, pipe.id);
  const grandParent = getPipe(doc, parent);
  if (!grandParent || grandParent.flowAxis !== axis) return null;
  const siblingIndex = grandParent.children.indexOf(pipe.id) + offset;
  if (siblingIndex < 0 || siblingIndex >= grandParent.children.length) return null;
  const target = getNode(doc, grandParent.children[siblingIndex]!);
  if (!target || target.kind !== "pipe") return null;
  return {
    type: "move-pane",
    paneId,
    parentId: target.id,
    index: Math.min(position.index, target.children.length),
  };
}

/** Move the whole pipe one slot inside its parent. */
export function movePipeCommandFor(
  doc: LayoutDoc,
  pipeId: NodeId,
  direction: Direction,
): LayoutCommand | null {
  const position = findNodePosition(doc, pipeId);
  if (!position) return null;
  const parent = getPipe(doc, position.parentId);
  if (!parent) return null;
  if (parent.flowAxis !== directionAxis(direction)) return null;
  const index = position.index + (direction === "left" || direction === "up" ? -1 : 1);
  if (index < 0 || index >= parent.children.length) return null;
  return { type: "move-pipe", pipeId, parentId: parent.id, index };
}

/**
 * Resize the slot that owns `nodeId`: the node itself when its parent is a
 * pipe, otherwise the nearest ancestor that is.
 */
export function resizeCommandFor(
  doc: LayoutDoc,
  nodeId: NodeId,
  delta: number,
  geometry?: LayoutGeometry,
): LayoutCommand | null {
  if (!Number.isFinite(delta)) return null;
  let target: NodeId | null = nodeId;
  while (target) {
    if (getPipe(doc, parentOf(doc, target))) break;
    target = parentOf(doc, target);
  }
  if (!target) return null; // root pipe is sized by the layer viewport
  const node = getNode(doc, target);
  if (!node) return null;
  // `"fit"` / `"fill"` nodes have no pixel size in the doc: prefer the measured
  // extent so a ±1 step means "one unit", not "one unit plus the default width".
  const measured = geometry ? nodeExtent(geometry, target) : null;
  let base: number;
  if (typeof node.size === "number") base = node.size;
  else if (measured !== null) base = measured;
  else if (node.kind === "pipe") base = currentPipeExtent(doc, target);
  else return null; // a fit/fill pane without geometry: refuse instead of collapsing
  return { type: "resize-node", nodeId: target, size: Math.round(base + delta) };
}

/** Extent a pipe currently renders at (falls back to the default width). */
export function currentPipeExtent(doc: LayoutDoc, pipeId: NodeId): number {
  const node = getPipe(doc, pipeId);
  if (!node) return 0;
  if (typeof node.size === "number") return node.size;
  return 420;
}

/** Next pane in reading order, wrapping. Used by Tab-like navigation. */
export function nextPaneId(doc: LayoutDoc, paneId: PaneId, step = 1): PaneId | null {
  const order = readingOrder(doc);
  const index = order.indexOf(paneId);
  if (index === -1) return null;
  return order[(index + step + order.length) % order.length] ?? null;
}

/** Panes of the active layer in tree order. */
export function readingOrder(doc: LayoutDoc): PaneId[] {
  const layer = doc.layers.find((item) => item.id === doc.activeLayerId);
  if (!layer) return [];
  return layerNodeIds(doc, layer.id).filter((id) => doc.nodes[id]?.kind === "pane");
}

function centerOf(box: NodeBox): { x: number; y: number } {
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

function overlapLength(aStart: number, aSize: number, bStart: number, bSize: number): number {
  return Math.max(0, Math.min(aStart + aSize, bStart + bSize) - Math.max(aStart, bStart));
}
