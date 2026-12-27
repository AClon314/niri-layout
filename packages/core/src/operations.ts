/**
 * Headless layout operations shared by renderers and hosts.
 *
 * These are pure queries/plans above the document model: they never mutate
 * `LayoutDoc` and never depend on DOM, storage, i18n or host catalogs. Both the
 * Web demo/pop-outs and the terminal adapter use them so active-pipe, branch
 * insertion, singleton title and close-all semantics stay identical.
 */
import {
  activeLayer,
  collectSubtreePaneIds,
  firstPaneInSubtree,
  getLayer,
  getPipe,
  parentOf,
  parentPipeOf,
  findNodePosition,
  resolvePaneCloseable,
  resolvePipeUngroupable,
  type LayoutDoc,
  type NodeId,
  type PaneId,
  type Pipe,
} from "./doc.ts";
import type { LayoutCommand } from "./commands.ts";
import type { Pane } from "./doc.ts";

/** Display title for a pane or pipe (singleton pipes show their sole member). */
export function nodeDisplayTitle(
  doc: LayoutDoc,
  nodeId: NodeId,
  seen: Set<NodeId> = new Set(),
): string {
  const node = doc.nodes[nodeId];
  if (!node) return nodeId;
  if (node.kind === "pane") return node.title ?? node.id;
  if (node.kind === "stack") {
    if (node.label !== undefined) return node.label;
    const paneId = firstPaneInSubtree(doc, nodeId);
    if (paneId) {
      const pane = doc.nodes[paneId];
      return pane?.kind === "pane" ? (pane.title ?? paneId) : paneId;
    }
    return nodeId;
  }
  // A singleton pipe displays its only member's title; its stored pipeName is
  // kept in the doc and returns once another child joins.
  if (node.children.length === 1 && !seen.has(nodeId)) {
    seen.add(nodeId);
    const only = node.children[0];
    if (only) return nodeDisplayTitle(doc, only, seen);
  }
  if (node.label !== undefined) return node.label;
  const paneId = firstPaneInSubtree(doc, nodeId);
  if (paneId) {
    const pane = doc.nodes[paneId];
    return pane?.kind === "pane" ? (pane.title ?? paneId) : paneId;
  }
  return nodeId;
}

/** Root pipe of the active layer, or `null`. */
export function activeRootPipe(doc: LayoutDoc): Pipe | null {
  const layer = activeLayer(doc);
  return layer ? getPipe(doc, layer.rootId) : null;
}

/** Pipe that directly owns the active pane, falling back to the active root. */
export function activePipeOf(doc: LayoutDoc): Pipe | null {
  const active = activeLayer(doc)?.activePaneId ?? null;
  return (active ? parentPipeOf(doc, active) : null) ?? activeRootPipe(doc);
}

/** Nearest ancestor pipe that can be removed (never a layer root), or `null`. */
export function removablePipeOf(doc: LayoutDoc, nodeId?: NodeId): Pipe | null {
  const pipe = nodeId ? parentPipeOf(doc, nodeId) : activePipeOf(doc);
  if (!pipe) return null;
  return parentOf(doc, pipe.id) ? pipe : null;
}

/**
 * Index just after the root-level branch containing `activePaneId` (or the
 * active pane when omitted); falls back to appending at the end of root.
 */
export function rootBranchInsertIndex(
  doc: LayoutDoc,
  rootId: NodeId,
  activePaneId: PaneId | null = activeLayer(doc)?.activePaneId ?? null,
): number {
  const root = getPipe(doc, rootId);
  if (!root) return 0;
  let cursor: NodeId | null = activePaneId;
  const guard = new Set<NodeId>();
  while (cursor && !guard.has(cursor)) {
    guard.add(cursor);
    const parent = parentOf(doc, cursor);
    if (!parent) break;
    if (parent === rootId) return root.children.indexOf(cursor) + 1;
    cursor = parent;
  }
  return root.children.length;
}

export interface PaneInsertionPlan {
  /** Pipe whose inherited `newPaneType` trait selects the default pane kind. */
  traitPipeId: NodeId;
  /** Pipe receiving `insert-pane` (direct root insertion — no wrapper pipe). */
  parentId: NodeId;
  index: number;
}

/**
 * Pure insertion planning shared by Web main, pop-out windows and TUI:
 * - explicit target pipe → append directly into that pipe;
 * - active pane inside a nested pipe → insert after it;
 * - active pane directly in root / no pane → insert a direct pane into root
 *   (after the active root slot when present). New panes no longer need a
 *   wrapper pipe; cross-axis size lets every root child resize its own height.
 */
export function planPaneInsertion(
  doc: LayoutDoc,
  options: { targetPipeId?: NodeId; activePaneId?: PaneId | null } = {},
): PaneInsertionPlan | null {
  const root = activeRootPipe(doc);
  if (!root) return null;
  if (options.targetPipeId !== undefined) {
    const target = getPipe(doc, options.targetPipeId);
    if (!target) return null;
    return {
      traitPipeId: target.id,
      parentId: target.id,
      index: target.children.length,
    };
  }
  const active =
    options.activePaneId !== undefined
      ? options.activePaneId
      : (activeLayer(doc)?.activePaneId ?? null);
  const position = active ? findNodePosition(doc, active) : null;
  const owner = active ? parentPipeOf(doc, active) : null;
  if (!owner || owner.id === root.id) {
    const index =
      active && position && position.parentId === root.id
        ? position.index + 1
        : root.children.length;
    return {
      traitPipeId: root.id,
      parentId: root.id,
      index,
    };
  }
  return {
    traitPipeId: owner.id,
    parentId: owner.id,
    index: position ? position.index + 1 : owner.children.length,
  };
}

/** Command batch for creating a pane from a `planPaneInsertion` plan. */
export function insertionCommands(
  plan: PaneInsertionPlan,
  pane: Pane,
  wrapPipe?: Pipe,
): LayoutCommand[] {
  if (wrapPipe) {
    return [
      {
        type: "insert-pipe",
        pipe: wrapPipe,
        parentId: plan.parentId,
        index: plan.index,
        panes: [pane],
      },
      { type: "focus-pane", paneId: pane.id },
    ];
  }
  return [
    { type: "insert-pane", pane, parentId: plan.parentId, index: plan.index },
    { type: "focus-pane", paneId: pane.id },
  ];
}

/** Remove every closeable/removable child of a pipe (defaults to the active layer root) as one batch. */
export function closePipeChildrenCommands(doc: LayoutDoc, pipeId?: NodeId): LayoutCommand[] {
  const rootId = pipeId ?? activeLayer(doc)?.rootId;
  if (!rootId) return [];
  const pipe = getPipe(doc, rootId);
  if (!pipe) return [];
  const commands: LayoutCommand[] = [];
  for (const childId of pipe.children) {
    const node = doc.nodes[childId];
    if (!node) continue;
    if (node.kind === "pane") {
      if (!resolvePaneCloseable(node)) continue;
      const hasProtectedOverlayPane = collectSubtreePaneIds(doc.nodes, childId).some((id) => {
        const desc = doc.nodes[id];
        return desc?.kind === "pane" && !resolvePaneCloseable(desc);
      });
      if (hasProtectedOverlayPane) continue;
      commands.push({ type: "remove-pane", paneId: childId });
    } else if (node.kind === "pipe") {
      if (!resolvePipeUngroupable(node)) continue;
      const hasProtectedPane = collectSubtreePaneIds(doc.nodes, childId).some((id) => {
        const desc = doc.nodes[id];
        return desc?.kind === "pane" && !resolvePaneCloseable(desc);
      });
      if (hasProtectedPane) continue;
      commands.push({ type: "remove-pipe", pipeId: childId });
    } else if (node.kind === "stack") {
      commands.push({ type: "remove-stack", stackId: childId });
    }
  }
  return commands;
}

/** Layer id helper used by hosts that need a detached-safe fallback. */
export function activeLayerId(doc: LayoutDoc): string | null {
  return getLayer(doc, doc.activeLayerId)?.id ?? doc.layers.at(-1)?.id ?? null;
}

/** Detached layer lookup for taskbar/host chrome. */
export function isDetachedLayer(doc: LayoutDoc, layerId: string): boolean {
  return doc.layers.some((layer) => layer.id === layerId && layer.detached === true);
}

