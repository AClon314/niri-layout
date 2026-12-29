/**
 * Unified, headless layer-manager data source and pure command planners.
 *
 * Shared by the global Layers HUD, pipe-scoped settings layers trees, DOM and
 * TUI hosts. All planners return validated core `LayoutCommand`s (or `null`)
 * so scope isolation, last-interactive-layer, closeable/ungroupable and stack
 * invariants stay enforced in one place.
 */
import {
  activeLayer,
  collectSubtreeIds,
  createPane,
  createPipe,
  createStack,
  firstPaneInSubtree,
  getLayer,
  getNode,
  getPipe,
  getStack,
  isHiddenId,
  isLayerInteractive,
  isLayerLive,
  isLayerWindowMinimized,
  layerOfNode,
  nextRootPipeLabel,
  resolveLayerPointerEvents,
  resolveLayerWindow,
  resolveLayerWorld,
  type Layer,
  type LayerId,
  type LayerPointerEvents,
  type LayerWorld,
  type LayoutDoc,
  type LayoutNode,
  type NodeId,
  type PaneId,
  type StackNode,
} from "./doc.ts";
import {
  applyCommand,
  validateCommand,
  type LayoutCommand,
  type StackItemPatch,
} from "./commands.ts";
import {
  iterateLayoutTree,
  takeTreePage,
  type LayoutTreeRow,
  type LayoutTreeScope,
} from "./tree.ts";

// --- shared layer helpers -------------------------------------------------

/** Default viewport used by pure planners when the host has no measurement yet. */
export const DEFAULT_LAYER_VIEWPORT = { width: 1280, height: 720 } as const;
export const NEW_LAYER_WORLD_GAP = 64;
export const DEFAULT_LAYER_MANAGER_PAGE_LIMIT = 60;
export const DEFAULT_LAYER_VIEWPORT_WIDTH = DEFAULT_LAYER_VIEWPORT.width;
export const DEFAULT_LAYER_VIEWPORT_HEIGHT = DEFAULT_LAYER_VIEWPORT.height;

function collectUsedIds(doc: Pick<LayoutDoc, "layers" | "nodes">): Set<string> {
  const used = new Set<string>([
    ...doc.layers.map((layer) => layer.id),
    ...Object.keys(doc.nodes),
  ]);
  for (const node of Object.values(doc.nodes)) {
    if (node.kind === "stack") {
      for (const item of node.items) used.add(item.id);
    }
  }
  return used;
}

function allocateUniqueId(prefix: string, used: Set<string>): string {
  let index = 1;
  while (used.has(`${prefix}-${index}`)) index += 1;
  const id = `${prefix}-${index}`;
  used.add(id);
  return id;
}

export function visualLayers(
  doc: Pick<LayoutDoc, "layers">,
  showHidden = true,
): Layer[] {
  const layers = showHidden ? doc.layers : doc.layers.filter((layer) => !isHiddenId(layer.id));
  return [...layers].reverse();
}

export function newLayerInsertionIndex(doc: Pick<LayoutDoc, "layers">): number {
  let index = doc.layers.length;
  while (index > 0 && isHiddenId(doc.layers[index - 1]!.id)) index -= 1;
  return index;
}

export function layerDisplayName(layer: Pick<Layer, "id" | "name">): string {
  const name = typeof layer.name === "string" ? layer.name.trim() : "";
  return name.length > 0 ? name : layer.id;
}

export function normalizeLayerNameInput(raw: string): string | null {
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function opacityToPercent(opacity: number | null | undefined): number {
  const value = typeof opacity === "number" && Number.isFinite(opacity) ? opacity : 1;
  return Math.max(0, Math.min(100, Math.round(value * 100)));
}

export function parseOpacityPercent(raw: string): number | null {
  const trimmed = raw.trim();
  if (trimmed.length === 0) return null;
  const value = Number(trimmed);
  if (!Number.isFinite(value)) return null;
  return Math.max(0, Math.min(100, Math.round(value)));
}

export function opacityCommandValue(percent: number): number | null {
  const clamped = Math.max(0, Math.min(100, Math.round(percent)));
  return clamped >= 100 ? null : clamped / 100;
}

export function copyLayerId(
  doc: Pick<LayoutDoc, "layers" | "nodes">,
  sourceId: LayerId,
): LayerId {
  const used = new Set<string>([
    ...doc.layers.map((layer) => layer.id),
    ...Object.keys(doc.nodes),
  ]);
  const base = `${sourceId}-copy`;
  if (!used.has(base)) return base;
  let index = 2;
  while (used.has(`${base}-${index}`)) index += 1;
  return `${base}-${index}`;
}

// --- layer planners -------------------------------------------------------

export interface NewLayerPlan {
  layerId: LayerId;
  rootId: NodeId;
  world: LayerWorld;
  command: Extract<LayoutCommand, { type: "insertLayer" }>;
}

export interface DuplicateLayerPlan {
  layerId: LayerId;
  rootId: NodeId;
  activePaneId: string | null;
  command: Extract<LayoutCommand, { type: "insertLayer" }>;
}

export function planNewLayer(
  doc: Pick<LayoutDoc, "layers" | "nodes" | "activeLayerId">,
  options: {
    viewportWidth?: number;
    viewportHeight?: number;
    gap?: number;
    rootKind?: "pipe" | "stack" | "pane";
  } = {},
): NewLayerPlan {
  const viewportWidth =
    typeof options.viewportWidth === "number" &&
    Number.isFinite(options.viewportWidth) &&
    options.viewportWidth > 0
      ? options.viewportWidth
      : DEFAULT_LAYER_VIEWPORT.width;
  const gap =
    typeof options.gap === "number" && Number.isFinite(options.gap)
      ? options.gap
      : NEW_LAYER_WORLD_GAP;

  const live = doc.layers.filter(isLayerLive);
  let world: LayerWorld = { x: 0, y: 0 };
  if (live.length > 0) {
    let right = Number.NEGATIVE_INFINITY;
    let top = Number.POSITIVE_INFINITY;
    for (const layer of live) {
      const origin = resolveLayerWorld(layer);
      const width = layer.window?.width ?? viewportWidth;
      right = Math.max(right, origin.x + width);
      top = Math.min(top, origin.y);
    }
    if (Number.isFinite(right) && Number.isFinite(top)) {
      world = { x: Math.round(right + gap), y: Math.round(top) };
    }
  }

  const used = new Set<string>([
    ...doc.layers.map((layer) => layer.id),
    ...Object.keys(doc.nodes),
  ]);
  const layerId = allocateUniqueId("layer", used);
  const rootKind = options.rootKind === "stack" || options.rootKind === "pane"
    ? options.rootKind
    : "pipe";
  let rootId: NodeId;
  let root: LayoutNode;
  let activePaneId: PaneId | null = null;
  if (rootKind === "stack") {
    rootId = allocateUniqueId("stack", used);
    root = createStack(rootId, []);
  } else if (rootKind === "pane") {
    rootId = allocateUniqueId("pane", used);
    root = createPane({ id: rootId });
    activePaneId = rootId;
  } else {
    rootId = allocateUniqueId("pipe", used);
    root = createPipe({
      id: rootId,
      flowAxis: "x",
      label: nextRootPipeLabel(doc.nodes as Record<NodeId, LayoutNode>),
    });
  }
  const layer: Layer = { id: layerId, rootId, activePaneId };
  if (world.x !== 0 || world.y !== 0) layer.world = { ...world };
  const command: Extract<LayoutCommand, { type: "insertLayer" }> = {
    type: "insertLayer",
    layer,
    nodes: { [rootId]: root },
    index: newLayerInsertionIndex(doc),
  };
  return { layerId, rootId, world, command };
}

function remapLayerSubtree(
  doc: LayoutDoc,
  rootId: NodeId,
  reservedIds?: Iterable<NodeId>,
): {
  rootId: NodeId;
  nodes: Record<NodeId, LayoutNode>;
  idMap: Map<NodeId, NodeId>;
} {
  const used = new Set<string>([
    ...Object.keys(doc.nodes),
    ...doc.layers.map((layer) => layer.id),
  ]);
  if (reservedIds) for (const id of reservedIds) used.add(id);
  const counters = { pane: 0, pipe: 0, stack: 0 };
  const allocate = (kind: "pane" | "pipe" | "stack"): NodeId => {
    const prefix =
      kind === "pane" ? "copy-pane-" : kind === "pipe" ? "copy-pipe-" : "copy-stack-";
    let index = counters[kind];
    let candidate = "";
    do {
      index += 1;
      candidate = `${prefix}${index}`;
    } while (used.has(candidate));
    counters[kind] = index;
    used.add(candidate);
    return candidate;
  };
  const idMap = new Map<NodeId, NodeId>();
  const visit = (id: NodeId): void => {
    const node = doc.nodes[id];
    if (!node || idMap.has(id)) return;
    idMap.set(id, allocate(node.kind));
    if (node.kind === "pipe") {
      for (const childId of node.children) visit(childId);
    } else if (node.kind === "stack") {
      for (const item of node.items) visit(item.nodeId);
    } else if (node.kind === "pane" && node.stackId) {
      visit(node.stackId);
    }
  };
  visit(rootId);
  const nodes: Record<NodeId, LayoutNode> = {};
  for (const [oldId, newId] of idMap) {
    const node = doc.nodes[oldId];
    if (!node) continue;
    if (node.kind === "pipe") {
      const children = node.children
        .map((childId) => idMap.get(childId))
        .filter((childId): childId is NodeId => childId !== undefined);
      nodes[newId] = { ...node, id: newId, children };
    } else if (node.kind === "stack") {
      const items = node.items
        .map((item) => {
          const mappedNodeId = idMap.get(item.nodeId);
          return mappedNodeId ? { ...item, nodeId: mappedNodeId } : null;
        })
        .filter((item): item is NonNullable<typeof item> => item !== null);
      nodes[newId] = { ...node, id: newId, items };
    } else {
      const mappedStackId = node.stackId ? idMap.get(node.stackId) : undefined;
      nodes[newId] =
        mappedStackId !== undefined
          ? { ...node, id: newId, stackId: mappedStackId }
          : { ...node, id: newId };
    }
  }
  return { rootId, nodes, idMap };
}

export function planDuplicateLayer(
  doc: LayoutDoc,
  sourceLayerId: LayerId,
  options: { reservedIds?: Iterable<NodeId> } = {},
): DuplicateLayerPlan | null {
  const source = doc.layers.find((layer) => layer.id === sourceLayerId);
  if (!source) return null;
  const sourceRoot = doc.nodes[source.rootId];
  if (!sourceRoot || sourceRoot.kind !== "pipe") return null;
  const { nodes, idMap } = remapLayerSubtree(doc, source.rootId, options.reservedIds);
  const rootId = idMap.get(source.rootId);
  if (!rootId || !nodes[rootId]) return null;
  const mappedActive = source.activePaneId ? (idMap.get(source.activePaneId) ?? null) : null;
  const firstPane = [...idMap.entries()].find(([oldId]) => doc.nodes[oldId]?.kind === "pane");
  const activePaneId = mappedActive ?? firstPane?.[1] ?? null;
  const layerId = copyLayerId(doc, sourceLayerId);
  const nextLayer: Layer = { id: layerId, rootId, activePaneId };
  if (source.name && source.name.trim().length > 0) {
    nextLayer.name = `${source.name.trim()} copy`;
  }
  if (source.visible === false) nextLayer.visible = false;
  if (source.opacity !== undefined) nextLayer.opacity = source.opacity;
  if (source.pointerEvents === "none") nextLayer.pointerEvents = "none";
  if (source.follow === false) nextLayer.follow = false;
  if (source.world) nextLayer.world = { x: source.world.x, y: source.world.y };
  const sourceWindow = resolveLayerWindow(source);
  if (sourceWindow) nextLayer.window = { ...sourceWindow };
  const sourceIndex = doc.layers.findIndex((layer) => layer.id === sourceLayerId);
  const command: Extract<LayoutCommand, { type: "insertLayer" }> = {
    type: "insertLayer",
    layer: nextLayer,
    nodes,
    index: sourceIndex + 1,
  };
  if (validateCommand(doc, command) !== null) return null;
  return { layerId, rootId, activePaneId, command };
}

export function planGroupLayers(
  doc: LayoutDoc,
  layerIds: readonly LayerId[],
  name?: string,
): Extract<LayoutCommand, { type: "groupLayers" }> | null {
  if (!Array.isArray(layerIds) || layerIds.length === 0) return null;
  const used = collectUsedIds(doc);
  const groupLayerId = allocateUniqueId("group", used);
  const stackId = allocateUniqueId("stack", used);
  const trimmedName = typeof name === "string" ? name.trim() : "";
  const command: Extract<LayoutCommand, { type: "groupLayers" }> = {
    type: "groupLayers",
    layerIds: [...layerIds],
    groupLayerId,
    stackId,
    ...(trimmedName.length > 0 ? { name: trimmedName } : {}),
  };
  return validateCommand(doc, command) === null ? command : null;
}

export function planUngroupLayer(
  doc: LayoutDoc,
  layerId: LayerId,
): Extract<LayoutCommand, { type: "ungroupLayers" }> | null {
  const command: Extract<LayoutCommand, { type: "ungroupLayers" }> = {
    type: "ungroupLayers",
    layerId,
  };
  return validateCommand(doc, command) === null ? command : null;
}

export function planDeleteLayer(
  doc: LayoutDoc,
  layerId: LayerId,
): Extract<LayoutCommand, { type: "removeLayer" }> | null {
  const command: Extract<LayoutCommand, { type: "removeLayer" }> = {
    type: "removeLayer",
    layerId,
  };
  return validateCommand(doc, command) === null ? command : null;
}

/** Legacy alias kept for existing callers/tests. */
export const deleteLayerCommand = planDeleteLayer;

export function moveLayerCommandForVisualTarget(
  doc: LayoutDoc,
  layerId: LayerId,
  visualTargetIndex: number,
  showHidden = true,
): Extract<LayoutCommand, { type: "moveLayer" }> | null {
  const visual = visualLayers(doc, showHidden);
  const fromVisual = visual.findIndex((layer) => layer.id === layerId);
  if (fromVisual < 0 || visual.length === 0) return null;
  const target = Math.max(
    0,
    Math.min(
      visual.length - 1,
      Math.trunc(Number.isFinite(visualTargetIndex) ? visualTargetIndex : fromVisual),
    ),
  );
  if (target === fromVisual) return null;
  const remaining = visual.filter((layer) => layer.id !== layerId);
  const stripped = doc.layers.filter((layer) => layer.id !== layerId);
  if (remaining.length === 0 || stripped.length === 0) return null;
  let index: number;
  if (target >= remaining.length) {
    const anchor = remaining[remaining.length - 1]!;
    index = stripped.findIndex((layer) => layer.id === anchor.id);
  } else {
    const anchor = remaining[target]!;
    const anchorIndex = stripped.findIndex((layer) => layer.id === anchor.id);
    index = anchorIndex < 0 ? -1 : anchorIndex + 1;
  }
  if (index < 0) return null;
  const command: Extract<LayoutCommand, { type: "moveLayer" }> = {
    type: "moveLayer",
    layerId,
    index,
  };
  if (validateCommand(doc, command) !== null) return null;
  if (applyCommand(doc, command) === doc) return null;
  return command;
}

/** Move a layer to a visual (top→bottom) target index. */
export function planMoveLayer(
  doc: LayoutDoc,
  layerId: LayerId,
  visualTargetIndex: number,
  showHidden = true,
): Extract<LayoutCommand, { type: "moveLayer" }> | null {
  return moveLayerCommandForVisualTarget(doc, layerId, visualTargetIndex, showHidden);
}

export function moveLayerVisualStep(
  doc: LayoutDoc,
  layerId: LayerId,
  step: -1 | 1,
  showHidden = true,
): Extract<LayoutCommand, { type: "moveLayer" }> | null {
  const visual = visualLayers(doc, showHidden);
  const from = visual.findIndex((layer) => layer.id === layerId);
  if (from < 0) return null;
  return moveLayerCommandForVisualTarget(doc, layerId, from + step, showHidden);
}

function layerOpacityCommand(
  layerId: LayerId,
  percent: number,
): Extract<LayoutCommand, { type: "setLayerOpacity" }> {
  return {
    type: "setLayerOpacity",
    layerId,
    opacity: opacityCommandValue(percent),
  };
}

export function planLayerOpacity(
  layerId: LayerId,
  percent: number,
): Extract<LayoutCommand, { type: "setLayerOpacity" }>;
export function planLayerOpacity(
  doc: LayoutDoc,
  layerId: LayerId,
  percent: number,
): Extract<LayoutCommand, { type: "setLayerOpacity" }> | null;
export function planLayerOpacity(
  docOrLayerId: LayoutDoc | LayerId,
  layerIdOrPercent: LayerId | number,
  maybePercent?: number,
): Extract<LayoutCommand, { type: "setLayerOpacity" }> | null {
  if (typeof docOrLayerId === "string") {
    return layerOpacityCommand(docOrLayerId, layerIdOrPercent as number);
  }
  if (typeof layerIdOrPercent !== "string" || typeof maybePercent !== "number") return null;
  const command = layerOpacityCommand(layerIdOrPercent, maybePercent);
  return validateCommand(docOrLayerId, command) === null ? command : null;
}

export const opacityCommand = (layerId: LayerId, percent: number): Extract<LayoutCommand, { type: "setLayerOpacity" }> =>
  layerOpacityCommand(layerId, percent);

function layerRenameCommand(
  layerId: LayerId,
  raw: string,
): Extract<LayoutCommand, { type: "setLayerName" }> {
  return { type: "setLayerName", layerId, name: normalizeLayerNameInput(raw) };
}

export function planLayerRename(
  layerId: LayerId,
  raw: string,
): Extract<LayoutCommand, { type: "setLayerName" }>;
export function planLayerRename(
  doc: LayoutDoc,
  layerId: LayerId,
  raw: string,
): Extract<LayoutCommand, { type: "setLayerName" }> | null;
export function planLayerRename(
  docOrLayerId: LayoutDoc | LayerId,
  layerIdOrRaw: LayerId | string,
  maybeRaw?: string,
): Extract<LayoutCommand, { type: "setLayerName" }> | null {
  if (typeof docOrLayerId === "string") {
    return layerRenameCommand(docOrLayerId, layerIdOrRaw as string);
  }
  if (typeof layerIdOrRaw !== "string" || typeof maybeRaw !== "string") return null;
  const command = layerRenameCommand(layerIdOrRaw, maybeRaw);
  return validateCommand(docOrLayerId, command) === null ? command : null;
}

export const renameCommand = (layerId: LayerId, raw: string): Extract<LayoutCommand, { type: "setLayerName" }> =>
  layerRenameCommand(layerId, raw);

export function planActivateLayer(
  doc: LayoutDoc,
  layerId: LayerId,
): Extract<LayoutCommand, { type: "focusLayer" }> | null {
  const command: Extract<LayoutCommand, { type: "focusLayer" }> = {
    type: "focusLayer",
    layerId,
  };
  return validateCommand(doc, command) === null ? command : null;
}

// --- stack planners -------------------------------------------------------

export type LayerManagerLabelResolver =
  | string
  | ((key: string, vars?: Record<string, string | number>) => string);

function resolvePlannerLabel(
  resolver: LayerManagerLabelResolver | undefined,
  key: string,
  fallback: string,
): string {
  if (typeof resolver === "string") return resolver;
  if (typeof resolver === "function") {
    const value = resolver(key);
    return typeof value === "string" && value.length > 0 ? value : fallback;
  }
  return fallback;
}

function uniqueNodeId(doc: LayoutDoc, prefix: string): NodeId {
  let n = 1;
  while (doc.nodes[`${prefix}-${n}`]) n += 1;
  return `${prefix}-${n}`;
}

function uniqueItemId(doc: LayoutDoc, stack: StackNode, prefix: string): string {
  let n = 1;
  while (
    stack.items.some((entry) => entry.id === `${prefix}-${n}`) ||
    doc.nodes[`${prefix}-${n}`]
  ) {
    n += 1;
  }
  return `${prefix}-${n}`;
}

export function planAddScopedStack(
  doc: LayoutDoc,
  pipeId: NodeId,
  labelResolver?: LayerManagerLabelResolver,
): { command: LayoutCommand; stackId: NodeId } | null {
  const pipe = doc.nodes[pipeId];
  if (!pipe || pipe.kind !== "pipe") return null;
  const stackId = uniqueNodeId(doc, "stack");
  const label = resolvePlannerLabel(
    labelResolver,
    "dom.settings.layers.newStackLabel",
    "Stack",
  );
  const stack = createStack(stackId, [], { label });
  const command: LayoutCommand = { type: "insertStack", parentId: pipeId, stack };
  if (validateCommand(doc, command) !== null) return null;
  return { command, stackId };
}

export function planAttachOverlayStack(
  doc: LayoutDoc,
  paneId: NodeId,
  labelResolver?: LayerManagerLabelResolver,
): { command: LayoutCommand; stackId: NodeId } | null {
  const pane = doc.nodes[paneId];
  if (!pane || pane.kind !== "pane") return null;
  if (pane.stackId !== undefined) return null;
  const stackId = uniqueNodeId(doc, "overlay");
  const label = resolvePlannerLabel(
    labelResolver,
    "dom.settings.layers.overlayStackLabel",
    "Overlay",
  );
  const stack = createStack(stackId, [], { label });
  const command: LayoutCommand = { type: "insertStack", parentId: paneId, stack };
  if (validateCommand(doc, command) !== null) return null;
  return { command, stackId };
}

export function planAddStackItem(
  doc: LayoutDoc,
  stackId: NodeId,
  labelResolver?: LayerManagerLabelResolver,
): { command: LayoutCommand; paneId: NodeId; itemId: string } | null {
  const stack = doc.nodes[stackId];
  if (!stack || stack.kind !== "stack") return null;
  const paneId = uniqueNodeId(doc, "stack-pane");
  const itemId = uniqueItemId(doc, stack, "stack-item");
  const title = resolvePlannerLabel(
    labelResolver,
    "dom.settings.layers.newItemTitle",
    "Item",
  );
  const pane = createPane({ id: paneId, title });
  const command: LayoutCommand = {
    type: "insertStackItem",
    stackId,
    item: { id: itemId, nodeId: paneId },
    nodes: { [paneId]: pane },
  };
  if (validateCommand(doc, command) !== null) return null;
  return { command, paneId, itemId };
}

export function planMoveStackItem(
  doc: LayoutDoc,
  stackId: NodeId,
  itemId: string,
  direction: 1 | -1,
): LayoutCommand | null {
  const stack = getStack(doc, stackId);
  if (!stack) return null;
  const from = stack.items.findIndex((entry) => entry.id === itemId);
  if (from < 0) return null;
  const target = Math.max(0, Math.min(stack.items.length - 1, from + direction));
  if (target === from) return null;
  const command: LayoutCommand = {
    type: "moveStackItem",
    stackId,
    itemId,
    index: target,
  };
  if (validateCommand(doc, command) !== null) return null;
  if (applyCommand(doc, command) === doc) return null;
  return command;
}

export function planRemoveStack(
  doc: LayoutDoc,
  stackId: NodeId,
): Extract<LayoutCommand, { type: "removeStack" }> | null {
  const command: Extract<LayoutCommand, { type: "removeStack" }> = {
    type: "removeStack",
    stackId,
  };
  return validateCommand(doc, command) === null ? command : null;
}

export function planRemoveStackItem(
  doc: LayoutDoc,
  stackId: NodeId,
  itemId: LayerId,
): Extract<LayoutCommand, { type: "removeStackItem" }> | null {
  const command: Extract<LayoutCommand, { type: "removeStackItem" }> = {
    type: "removeStackItem",
    stackId,
    itemId,
  };
  return validateCommand(doc, command) === null ? command : null;
}

export function planSetStackItem(
  doc: LayoutDoc,
  stackId: NodeId,
  itemId: LayerId,
  patch: StackItemPatch,
): Extract<LayoutCommand, { type: "setStackItem" }> | null {
  const command: Extract<LayoutCommand, { type: "setStackItem" }> = {
    type: "setStackItem",
    stackId,
    itemId,
    patch,
  };
  if (validateCommand(doc, command) !== null) return null;
  if (applyCommand(doc, command) === doc) return null;
  return command;
}

// --- unified data source & action planner ---------------------------------

export type LayerManagerScope =
  | { kind: "global" }
  | { kind: "pipe"; pipeId: NodeId };

export interface LayerManagerState {
  selectedId?: string | null;
  expandedKeys?: ReadonlySet<string> | readonly string[];
  pageLimit?: number;
  query?: string;
  showHidden?: boolean;
}

export type LayerManagerActionType =
  | "newLayer"
  | "duplicateLayer"
  | "deleteLayer"
  | "groupLayers"
  | "ungroupLayers"
  | "reorderLayer"
  | "moveLayer"
  | "renameLayer"
  | "setLayerOpacity"
  | "layerOpacity"
  | "activateLayer"
  | "focusLayer"
  | "setLayerVisible"
  | "setLayerPointerEvents"
  | "setLayerFollow"
  | "focusNode"
  | "activateNode"
  | "focusPane"
  | "removeNode"
  | "closeNode"
  | "removePane"
  | "removePipe"
  | "addStack"
  | "addScopedStack"
  | "attachOverlayStack"
  | "addStackItem"
  | "moveStackItem"
  | "removeStack"
  | "removeStackItem"
  | "setStackItem"
  | (string & {});

export interface LayerManagerAction {
  type: LayerManagerActionType;
  layerId?: LayerId;
  sourceLayerId?: LayerId;
  layerIds?: readonly LayerId[];
  name?: string | null;
  index?: number;
  visualIndex?: number;
  showHidden?: boolean;
  percent?: number;
  opacity?: number | null;
  visible?: boolean;
  pointerEvents?: LayerPointerEvents;
  follow?: boolean;
  pipeId?: NodeId;
  parentId?: NodeId;
  paneId?: NodeId;
  nodeId?: NodeId;
  targetId?: NodeId;
  stackId?: NodeId;
  itemId?: string;
  title?: string;
  label?: string;
  direction?: 1 | -1;
  patch?: StackItemPatch;
  viewportWidth?: number;
  viewportHeight?: number;
  gap?: number;
  reservedIds?: Iterable<NodeId>;
}

export interface LayerManagerCapabilities {
  readonly scopeKind: LayerManagerScope["kind"];
  readonly layerActions: boolean;
  readonly globalLayerActions: boolean;
  readonly canManageLayers: boolean;
  readonly layers: boolean;
  readonly newLayer: boolean;
  readonly canNewLayer: boolean;
  readonly duplicateLayer: boolean;
  readonly canDuplicateLayer: boolean;
  readonly deleteLayer: boolean;
  readonly canDeleteLayer: boolean;
  readonly groupLayers: boolean;
  readonly canGroupLayers: boolean;
  readonly ungroupLayers: boolean;
  readonly canUngroupLayers: boolean;
  readonly reorderLayer: boolean;
  readonly canReorderLayer: boolean;
  readonly renameLayer: boolean;
  readonly canRenameLayer: boolean;
  readonly setLayerOpacity: boolean;
  readonly canSetLayerOpacity: boolean;
  readonly activateLayer: boolean;
  readonly canActivateLayer: boolean;
  readonly stackActions: boolean;
  readonly canManageStacks: boolean;
  readonly addScopedStack: boolean;
  readonly addStack: boolean;
  readonly canAddStack: boolean;
  readonly attachOverlayStack: boolean;
  readonly canAttachOverlayStack: boolean;
  readonly addStackItem: boolean;
  readonly canAddStackItem: boolean;
  readonly moveStackItem: boolean;
  readonly canMoveStackItem: boolean;
  readonly removeStack: boolean;
  readonly canRemoveStack: boolean;
  readonly removeStackItem: boolean;
  readonly canRemoveStackItem: boolean;
  readonly setStackItem: boolean;
  readonly canSetStackItem: boolean;
  readonly nodeActions: boolean;
  readonly focusNode: boolean;
  readonly canFocusNode: boolean;
  readonly removeNode: boolean;
  readonly canRemoveNode: boolean;
  readonly closeNode: boolean;
  readonly reorderNode: boolean;
  readonly float: boolean;
  readonly popout: boolean;
  readonly allowedActions: ReadonlySet<LayerManagerActionType>;
}

export interface LayerManagerRow extends LayoutTreeRow {
  selected: boolean;
}

export interface LayerManagerActionPlan {
  command: LayoutCommand | null;
  commands: LayoutCommand[];
  label?: string;
  layerId?: LayerId;
  sourceLayerId?: LayerId;
  layerIds?: LayerId[];
  layer?: Layer;
  rootId?: NodeId;
  world?: LayerWorld;
  activePaneId?: PaneId | null;
  nodeId?: NodeId;
  pipeId?: NodeId;
  paneId?: NodeId;
  stackId?: NodeId;
  itemId?: string;
  focusPaneId?: PaneId | null;
}

export interface LayerManagerDataSource {
  readonly scope: LayerManagerScope;
  readonly capabilities: LayerManagerCapabilities;
  getRows(state: LayerManagerState): {
    rows: LayerManagerRow[];
    hasMore: boolean;
    totalShown: number;
  };
  planAction(action: LayerManagerAction): LayerManagerActionPlan | null;
  getSummary(): { count: number; titlePipeLabel?: string };
}

const GLOBAL_LAYER_ACTION_TYPES = new Set<string>([
  "newLayer",
  "duplicateLayer",
  "deleteLayer",
  "groupLayers",
  "ungroupLayers",
  "reorderLayer",
  "moveLayer",
  "renameLayer",
  "setLayerOpacity",
  "layerOpacity",
  "activateLayer",
  "focusLayer",
  "setLayerVisible",
  "setLayerPointerEvents",
  "setLayerFollow",
]);

function buildCapabilities(scope: LayerManagerScope): LayerManagerCapabilities {
  const global = scope.kind === "global";
  const allowed = new Set<LayerManagerActionType>([
    "addStack",
    "addScopedStack",
    "attachOverlayStack",
    "addStackItem",
    "moveStackItem",
    "removeStack",
    "removeStackItem",
    "setStackItem",
    "focusNode",
    "activateNode",
    "focusPane",
    "removeNode",
    "closeNode",
    "removePane",
    "removePipe",
  ]);
  if (global) {
    for (const action of GLOBAL_LAYER_ACTION_TYPES) allowed.add(action);
  }
  return {
    scopeKind: scope.kind,
    layerActions: global,
    globalLayerActions: global,
    canManageLayers: global,
    layers: global,
    newLayer: global,
    canNewLayer: global,
    duplicateLayer: global,
    canDuplicateLayer: global,
    deleteLayer: global,
    canDeleteLayer: global,
    groupLayers: global,
    canGroupLayers: global,
    ungroupLayers: global,
    canUngroupLayers: global,
    reorderLayer: global,
    canReorderLayer: global,
    renameLayer: global,
    canRenameLayer: global,
    setLayerOpacity: global,
    canSetLayerOpacity: global,
    activateLayer: global,
    canActivateLayer: global,
    stackActions: true,
    canManageStacks: true,
    addScopedStack: true,
    addStack: true,
    canAddStack: true,
    attachOverlayStack: true,
    canAttachOverlayStack: true,
    addStackItem: true,
    canAddStackItem: true,
    moveStackItem: true,
    canMoveStackItem: true,
    removeStack: true,
    canRemoveStack: true,
    removeStackItem: true,
    canRemoveStackItem: true,
    setStackItem: true,
    canSetStackItem: true,
    nodeActions: true,
    focusNode: true,
    canFocusNode: true,
    removeNode: true,
    canRemoveNode: true,
    closeNode: true,
    reorderNode: false,
    float: true,
    popout: true,
    allowedActions: allowed,
  };
}

function normalizeExpandedKeys(
  value: LayerManagerState["expandedKeys"],
): ReadonlySet<string> {
  if (value instanceof Set) return value;
  if (Array.isArray(value)) return new Set(value);
  return new Set();
}

function resolvePageLimit(value: number | undefined): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    return DEFAULT_LAYER_MANAGER_PAGE_LIMIT;
  }
  return Math.floor(value);
}

function scopeTreeScope(scope: LayerManagerScope): LayoutTreeScope {
  return scope.kind === "global"
    ? { kind: "global-layers" }
    : { kind: "pipe-layers", pipeId: scope.pipeId };
}

function rowMatchesQuery(doc: LayoutDoc, row: LayoutTreeRow, query: string): boolean {
  const tokens = query.split(/\s+/).filter(Boolean);
  const paneId =
    row.kind === "pane" ? row.id : row.kind === "stack-item" ? row.paneId : undefined;
  const node = paneId ? doc.nodes[paneId] : undefined;
  const paneType = node?.kind === "pane" && node.paneType ? node.paneType : "";
  const haystack = `${row.label}\n${row.id}\n${paneType}`.toLowerCase();
  if (haystack.includes(query)) return true;
  return tokens.length > 0 && tokens.every((token) => haystack.includes(token));
}

function nodeInScope(doc: LayoutDoc, nodeId: NodeId, scope: LayerManagerScope): boolean {
  if (scope.kind === "global") return true;
  if (nodeId === scope.pipeId) return true;
  if (!doc.nodes[nodeId]) return false;
  return collectSubtreeIds(doc.nodes, scope.pipeId).includes(nodeId);
}

function planFromCommand(
  command: LayoutCommand | null,
  extras: Omit<LayerManagerActionPlan, "command" | "commands"> = {},
): LayerManagerActionPlan | null {
  if (!command) return null;
  return { ...extras, command, commands: [command] };
}

function buildStackItemPatch(action: LayerManagerAction): StackItemPatch | null {
  const patch: StackItemPatch = {};
  let hasField = false;
  if (action.patch) {
    Object.assign(patch, action.patch);
    hasField = true;
  }
  if (action.name !== undefined) {
    patch.name = action.name;
    hasField = true;
  }
  if (action.visible !== undefined) {
    patch.visible = action.visible;
    hasField = true;
  }
  if (action.opacity !== undefined) {
    patch.opacity = action.opacity;
    hasField = true;
  }
  if (action.pointerEvents !== undefined) {
    patch.pointerEvents = action.pointerEvents;
    hasField = true;
  }
  if (action.follow !== undefined) {
    patch.follow = action.follow;
    hasField = true;
  }
  return hasField ? patch : null;
}

export function createLayerManagerDataSource(
  getDoc: () => LayoutDoc,
  scope: LayerManagerScope,
): LayerManagerDataSource {
  const capabilities = buildCapabilities(scope);

  function getRows(state: LayerManagerState): {
    rows: LayerManagerRow[];
    hasMore: boolean;
    totalShown: number;
  } {
    const doc = getDoc();
    const pageLimit = resolvePageLimit(state.pageLimit);
    const showHidden = state.showHidden === true;
    const selectedId = state.selectedId ?? null;
    const queryRaw = typeof state.query === "string" ? state.query.trim().toLowerCase() : "";
    const treeScope = scopeTreeScope(scope);
    let rawRows: LayoutTreeRow[];
    let hasMore = false;
    if (queryRaw.length > 0) {
      rawRows = [];
      for (const row of iterateLayoutTree(doc, {
        scope: treeScope,
        expandAll: true,
        showHidden,
      })) {
        if (!rowMatchesQuery(doc, row, queryRaw)) continue;
        rawRows.push(row);
        if (rawRows.length >= pageLimit) {
          hasMore = true;
          break;
        }
      }
    } else {
      const iter = iterateLayoutTree(doc, {
        scope: treeScope,
        expandedIds: normalizeExpandedKeys(state.expandedKeys),
        showHidden,
      });
      const page = takeTreePage(iter, pageLimit);
      rawRows = page.rows;
      hasMore = page.hasMore;
    }
    const rows: LayerManagerRow[] = rawRows.map((row) => ({
      ...row,
      selected: selectedId !== null && (row.id === selectedId || row.key === selectedId),
    }));
    return { rows, hasMore, totalShown: rows.length };
  }

  function planAction(action: LayerManagerAction): LayerManagerActionPlan | null {
    if (!action || typeof action.type !== "string") return null;
    const doc = getDoc();
    const type = action.type;

    if (scope.kind === "pipe" && GLOBAL_LAYER_ACTION_TYPES.has(type)) {
      return null;
    }

    switch (type) {
      case "newLayer": {
        if (scope.kind !== "global") return null;
        const plan = planNewLayer(doc, {
          ...(action.viewportWidth !== undefined ? { viewportWidth: action.viewportWidth } : {}),
          ...(action.viewportHeight !== undefined
            ? { viewportHeight: action.viewportHeight }
            : {}),
          ...(action.gap !== undefined ? { gap: action.gap } : {}),
        });
        return {
          command: plan.command,
          commands: [plan.command],
          layerId: plan.layerId,
          rootId: plan.rootId,
          world: plan.world,
          layer: plan.command.layer,
          label: `newLayer ${plan.layerId}`,
        };
      }
      case "duplicateLayer": {
        if (scope.kind !== "global") return null;
        const sourceId = action.layerId ?? action.sourceLayerId;
        if (!sourceId) return null;
        const plan = planDuplicateLayer(doc, sourceId, {
          ...(action.reservedIds !== undefined ? { reservedIds: action.reservedIds } : {}),
        });
        if (!plan) return null;
        return {
          command: plan.command,
          commands: [plan.command],
          layerId: plan.layerId,
          sourceLayerId: sourceId,
          rootId: plan.rootId,
          activePaneId: plan.activePaneId,
          layer: plan.command.layer,
          label: `duplicateLayer ${plan.layerId}`,
        };
      }
      case "deleteLayer": {
        if (scope.kind !== "global" || !action.layerId) return null;
        return planFromCommand(planDeleteLayer(doc, action.layerId), {
          layerId: action.layerId,
          label: `deleteLayer ${action.layerId}`,
        });
      }
      case "groupLayers": {
        if (scope.kind !== "global") return null;
        const layerIds =
          action.layerIds ?? (action.layerId !== undefined ? [action.layerId] : []);
        const command = planGroupLayers(
          doc,
          layerIds,
          action.name === null ? undefined : action.name,
        );
        return planFromCommand(command, {
          layerIds: [...layerIds],
          ...(command ? { layerId: command.groupLayerId, nodeId: command.stackId } : {}),
        });
      }
      case "ungroupLayers": {
        if (scope.kind !== "global" || !action.layerId) return null;
        return planFromCommand(planUngroupLayer(doc, action.layerId), {
          layerId: action.layerId,
        });
      }
      case "reorderLayer":
      case "moveLayer": {
        if (scope.kind !== "global" || !action.layerId) return null;
        const target = action.visualIndex ?? action.index ?? 0;
        return planFromCommand(
          planMoveLayer(doc, action.layerId, target, action.showHidden ?? true),
          { layerId: action.layerId },
        );
      }
      case "renameLayer": {
        if (scope.kind !== "global" || !action.layerId) return null;
        const raw =
          action.name === null
            ? ""
            : typeof action.name === "string"
              ? action.name
              : "";
        return planFromCommand(planLayerRename(doc, action.layerId, raw), {
          layerId: action.layerId,
        });
      }
      case "setLayerOpacity":
      case "layerOpacity": {
        if (scope.kind !== "global" || !action.layerId) return null;
        let percent = action.percent;
        if (percent === undefined) {
          if (action.opacity === null || action.opacity === undefined) percent = 100;
          else percent = Math.round(action.opacity * 100);
        }
        return planFromCommand(planLayerOpacity(doc, action.layerId, percent), {
          layerId: action.layerId,
        });
      }
      case "activateLayer":
      case "focusLayer": {
        if (scope.kind !== "global" || !action.layerId) return null;
        const layer = getLayer(doc, action.layerId);
        if (!layer) return null;
        if (isLayerLive(layer) && isLayerInteractive(layer)) {
          const command = planActivateLayer(doc, layer.id);
          return planFromCommand(command, { layerId: layer.id });
        }
        const canRestoreMinimized =
          isLayerWindowMinimized(layer) &&
          layer.visible !== false &&
          layer.detached !== true &&
          resolveLayerPointerEvents(layer) !== "none";
        if (!canRestoreMinimized) return null;
        const commands: LayoutCommand[] = [
          { type: "setLayerWindowState", layerId: layer.id, state: "normal" },
          { type: "focusLayer", layerId: layer.id },
        ];
        let current = doc;
        for (const command of commands) {
          if (validateCommand(current, command) !== null) return null;
          current = applyCommand(current, command);
        }
        return {
          command: commands[0]!,
          commands,
          layerId: layer.id,
          label: `activateLayer ${layer.id}`,
        };
      }
      case "setLayerVisible": {
        if (scope.kind !== "global" || !action.layerId || typeof action.visible !== "boolean") {
          return null;
        }
        const command: LayoutCommand = {
          type: "setLayerVisible",
          layerId: action.layerId,
          visible: action.visible,
        };
        if (validateCommand(doc, command) !== null) return null;
        return planFromCommand(applyCommand(doc, command) === doc ? null : command, {
          layerId: action.layerId,
        });
      }
      case "setLayerPointerEvents": {
        if (
          scope.kind !== "global" ||
          !action.layerId ||
          (action.pointerEvents !== "auto" && action.pointerEvents !== "none")
        ) {
          return null;
        }
        const command: LayoutCommand = {
          type: "setLayerPointerEvents",
          layerId: action.layerId,
          pointerEvents: action.pointerEvents,
        };
        if (validateCommand(doc, command) !== null) return null;
        return planFromCommand(applyCommand(doc, command) === doc ? null : command, {
          layerId: action.layerId,
        });
      }
      case "setLayerFollow": {
        if (scope.kind !== "global" || !action.layerId || typeof action.follow !== "boolean") {
          return null;
        }
        const command: LayoutCommand = {
          type: "setLayerFollow",
          layerId: action.layerId,
          follow: action.follow,
        };
        if (validateCommand(doc, command) !== null) return null;
        return planFromCommand(applyCommand(doc, command) === doc ? null : command, {
          layerId: action.layerId,
        });
      }
      case "addStack":
      case "addScopedStack": {
        const pipeId = action.pipeId ?? (scope.kind === "pipe" ? scope.pipeId : action.nodeId);
        if (!pipeId || !nodeInScope(doc, pipeId, scope)) return null;
        const plan = planAddScopedStack(doc, pipeId, action.label);
        return plan
          ? { command: plan.command, commands: [plan.command], pipeId, stackId: plan.stackId }
          : null;
      }
      case "attachOverlayStack": {
        const paneId = action.paneId ?? action.nodeId;
        if (!paneId || !nodeInScope(doc, paneId, scope)) return null;
        const plan = planAttachOverlayStack(doc, paneId, action.label);
        return plan
          ? { command: plan.command, commands: [plan.command], paneId, stackId: plan.stackId }
          : null;
      }
      case "addStackItem": {
        const stackId = action.stackId;
        if (!stackId || !nodeInScope(doc, stackId, scope)) return null;
        const plan = planAddStackItem(doc, stackId, action.title ?? action.label);
        return plan
          ? {
              command: plan.command,
              commands: [plan.command],
              stackId,
              paneId: plan.paneId,
              itemId: plan.itemId,
            }
          : null;
      }
      case "moveStackItem": {
        const stackId = action.stackId;
        const itemId = action.itemId;
        if (!stackId || !itemId || !nodeInScope(doc, stackId, scope)) return null;
        if (action.index !== undefined) {
          const command: LayoutCommand = {
            type: "moveStackItem",
            stackId,
            itemId,
            index: action.index,
          };
          if (validateCommand(doc, command) !== null) return null;
          return planFromCommand(applyCommand(doc, command) === doc ? null : command, {
            stackId,
            itemId,
          });
        }
        if (action.direction !== undefined) {
          return planFromCommand(
            planMoveStackItem(doc, stackId, itemId, action.direction),
            { stackId, itemId },
          );
        }
        return null;
      }
      case "removeStack": {
        const stackId = action.stackId;
        if (!stackId || !nodeInScope(doc, stackId, scope)) return null;
        return planFromCommand(planRemoveStack(doc, stackId), { stackId });
      }
      case "removeStackItem": {
        const stackId = action.stackId;
        const itemId = action.itemId;
        if (!stackId || !itemId || !nodeInScope(doc, stackId, scope)) return null;
        return planFromCommand(planRemoveStackItem(doc, stackId, itemId), { stackId, itemId });
      }
      case "setStackItem": {
        const stackId = action.stackId;
        const itemId = action.itemId;
        if (!stackId || !itemId || !nodeInScope(doc, stackId, scope)) return null;
        const patch = buildStackItemPatch(action);
        if (!patch) return null;
        return planFromCommand(planSetStackItem(doc, stackId, itemId, patch), {
          stackId,
          itemId,
        });
      }
      case "focusNode":
      case "activateNode":
      case "focusPane": {
        const nodeId =
          action.nodeId ??
          action.targetId ??
          action.paneId ??
          (action.layerId !== undefined ? undefined : action.pipeId);
        if (!nodeId || !nodeInScope(doc, nodeId, scope)) return null;
        const node = doc.nodes[nodeId];
        if (!node) return null;
        if (node.kind === "pane") {
          const command: LayoutCommand = { type: "focusPane", paneId: node.id };
          if (validateCommand(doc, command) !== null) return null;
          return { command, commands: [command], nodeId: node.id, paneId: node.id, focusPaneId: node.id };
        }
        const paneId = firstPaneInSubtree(doc, node.id);
        if (!paneId) return null;
        const command: LayoutCommand = { type: "focusPane", paneId };
        if (validateCommand(doc, command) !== null) return null;
        return { command, commands: [command], nodeId: node.id, paneId, focusPaneId: paneId };
      }
      case "removeNode":
      case "closeNode":
      case "removePane":
      case "removePipe": {
        const nodeId = action.nodeId ?? action.targetId ?? action.paneId ?? action.pipeId;
        if (!nodeId || !nodeInScope(doc, nodeId, scope)) return null;
        const node = doc.nodes[nodeId];
        if (!node) return null;
        let command: LayoutCommand;
        if (node.kind === "pane") {
          command = { type: "removePane", paneId: node.id };
        } else if (node.kind === "pipe") {
          command = { type: "removePipe", pipeId: node.id };
        } else {
          command = { type: "removeStack", stackId: node.id };
        }
        if (validateCommand(doc, command) !== null) return null;
        return { command, commands: [command], nodeId: node.id };
      }
      default:
        return null;
    }
  }

  function getSummary(): { count: number; titlePipeLabel?: string } {
    const doc = getDoc();
    if (scope.kind === "global") {
      return { count: doc.layers.length };
    }
    const pipe = getPipe(doc, scope.pipeId);
    if (!pipe) return { count: 0 };
    let count = 0;
    for (const _row of iterateLayoutTree(doc, {
      scope: { kind: "pipe-layers", pipeId: scope.pipeId },
      expandAll: true,
    })) {
      count += 1;
    }
    const label = pipe.label ?? layerLabelOfNode(doc, pipe.id);
    return {
      count,
      ...(label !== undefined ? { titlePipeLabel: label } : {}),
    };
  }

  return { scope, capabilities, getRows, planAction, getSummary };
}

function layerLabelOfNode(doc: LayoutDoc, nodeId: NodeId): string | undefined {
  const node = getNode(doc, nodeId);
  if (!node) return undefined;
  if (node.kind === "pipe") return node.label;
  const layer = layerOfNode(doc, nodeId);
  return layer?.name ?? activeLayer(doc)?.name;
}
