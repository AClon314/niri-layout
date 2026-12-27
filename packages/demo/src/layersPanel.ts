/**
 * Demo Layers panel controller + pure planning helpers.
 *
 * The panel mirrors Photoshop's layer stack: topmost layer first, per-row
 * visibility and pointer-through lock controls, a geometry thumbnail, inline
 * rename, selected-layer opacity (previewed live, committed as one undo step)
 * and pointer-event reordering. All document mutations go through core
 * `LayoutCommand`s via the host's `commit` hook; runtime selection never enters
 * `LayoutDoc`/undo/persistence.
 */
import {
  activeLayer,
  createPipe,
  describeCommand,
  firstPaneInSubtree,
  getStack,
  isHiddenId,
  isLayerInteractive,
  isLayerLive,
  isLayerVisible,
  isLayerWindowMaximized,
  isLayerWindowMinimized,
  isStackItemVisible,
  nextRootPipeLabel,
  resolveLayerFollow,
  resolveLayerOpacity,
  resolvePipeTraits,
  resolveLayerPointerEvents,
  resolveLayerWindow,
  resolveLayerWorld,
  resolveStackItemFollow,
  resolveStackItemOpacity,
  resolveStackItemPointerEvents,
  resolveStackItemWindow,
  validateCommand,
  applyCommand,
  type Layer,
  type LayerId,
  type LayerWindow,
  type LayerWorld,
  type LayoutCommand,
  type LayoutDoc,
  type LayoutGeometry,
  type LayoutTreeRow,
  type NodeId,
  type LayoutNode,
  type StackItem,
  type StackItemPatch,
} from "@niri-layout/core";
import {
  DEFAULT_TREE_PAGE_SIZE,
  collectLazyTreePage,
  createAsyncTreeSearcher,
  createLazyTreeState,
  growLazyTreePage,
  type AsyncTreeSearchResult,
  type AsyncTreeSearcher,
  type LazyTreeState,
} from "@niri-layout/dom";

// --- pure helpers ---------------------------------------------------------

export interface LayerThumbBlock {
  id: string;
  kind: "pane" | "pipe";
  left: number;
  top: number;
  width: number;
  height: number;
  active: boolean;
}

export interface LayerRowState {
  layer: Layer;
  id: LayerId;
  visualIndex: number;
  docIndex: number;
  active: boolean;
  selected: boolean;
  visible: boolean;
  hidden: boolean;
  hiddenId: boolean;
  locked: boolean;
  follow: boolean;
  draggable: boolean;
  detached: boolean;
  interactive: boolean;
  canActivate: boolean;
  canToggleVisibility: boolean;
  canToggleLock: boolean;
  canRemove: boolean;
  canDuplicate: boolean;
  opacity: number;
  opacityPercent: number;
  world: LayerWorld;
  displayName: string;
  window: LayerWindow | null;
  minimized: boolean;
  maximized: boolean;
  isGroup: boolean;
  childCount: number;
}

export interface NewLayerPlan {
  layerId: LayerId;
  rootId: NodeId;
  world: LayerWorld;
  command: Extract<LayoutCommand, { type: "insert-layer" }>;
}

export interface DuplicateLayerPlan {
  layerId: LayerId;
  rootId: NodeId;
  activePaneId: string | null;
  command: Extract<LayoutCommand, { type: "insert-layer" }>;
}

/** Default viewport used by pure planners when the host has no measurement yet. */
export const DEFAULT_LAYER_VIEWPORT = { width: 1280, height: 720 } as const;
export const NEW_LAYER_WORLD_GAP = 64;

/** Runtime-only HUD panel frame persisted outside LayoutDoc/undo. */
export const LAYERS_PANEL_STORAGE_KEY = "niri-layout-demo/layers-panel";
export const LAYERS_PANEL_MIN_WIDTH = 260;
export const LAYERS_PANEL_MIN_HEIGHT = 220;
export const LAYERS_PANEL_MARGIN = 8;

export interface LayersPanelFrame {
  x: number;
  y: number;
  width: number;
  height: number;
}

function finiteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function roundFrame(frame: LayersPanelFrame): LayersPanelFrame {
  return {
    x: Math.round(frame.x),
    y: Math.round(frame.y),
    width: Math.round(frame.width),
    height: Math.round(frame.height),
  };
}

/** Strict runtime-frame parser; returns null for corrupt or non-finite JSON. */
export function parseLayersPanelFrame(raw: string | null | undefined): LayersPanelFrame | null {
  if (typeof raw !== "string" || raw.trim().length === 0) return null;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (
    !finiteNumber(record.x) ||
    !finiteNumber(record.y) ||
    !finiteNumber(record.width) ||
    !finiteNumber(record.height) ||
    record.width <= 0 ||
    record.height <= 0
  ) {
    return null;
  }
  return {
    x: record.x,
    y: record.y,
    width: record.width,
    height: record.height,
  };
}

export function serializeLayersPanelFrame(frame: LayersPanelFrame): string {
  const rounded = roundFrame(clampFrameNumbers(frame));
  return JSON.stringify({
    x: rounded.x,
    y: rounded.y,
    width: rounded.width,
    height: rounded.height,
  });
}

function clampFrameNumbers(frame: LayersPanelFrame): LayersPanelFrame {
  return {
    x: finiteNumber(frame.x) ? frame.x : 0,
    y: finiteNumber(frame.y) ? frame.y : 0,
    width: finiteNumber(frame.width) && frame.width > 0 ? frame.width : LAYERS_PANEL_MIN_WIDTH,
    height: finiteNumber(frame.height) && frame.height > 0 ? frame.height : LAYERS_PANEL_MIN_HEIGHT,
  };
}

/** Clamp a HUD panel frame inside the stage (keeping the margin and min size). */
export function clampLayersPanelFrame(
  frame: LayersPanelFrame,
  stage: { width: number; height: number },
  margin = LAYERS_PANEL_MARGIN,
): LayersPanelFrame {
  const safeMargin = finiteNumber(margin) && margin >= 0 ? margin : LAYERS_PANEL_MARGIN;
  const raw = clampFrameNumbers(frame);
  const stageWidth =
    finiteNumber(stage.width) && stage.width > 0
      ? stage.width
      : raw.width + safeMargin * 2;
  const stageHeight =
    finiteNumber(stage.height) && stage.height > 0
      ? stage.height
      : raw.height + safeMargin * 2;
  const availableWidth = Math.max(1, stageWidth - safeMargin * 2);
  const availableHeight = Math.max(1, stageHeight - safeMargin * 2);
  const minWidth = Math.min(LAYERS_PANEL_MIN_WIDTH, availableWidth);
  const minHeight = Math.min(LAYERS_PANEL_MIN_HEIGHT, availableHeight);
  const width = Math.min(availableWidth, Math.max(minWidth, raw.width));
  const height = Math.min(availableHeight, Math.max(minHeight, raw.height));
  const maxX = Math.max(safeMargin, stageWidth - safeMargin - width);
  const maxY = Math.max(safeMargin, stageHeight - safeMargin - height);
  const x = Math.min(maxX, Math.max(safeMargin, raw.x));
  const y = Math.min(maxY, Math.max(safeMargin, raw.y));
  return roundFrame({ x, y, width, height });
}

/** Resize from the bottom-left/right handle while clamping to the stage. */
export function resizeLayersPanelFrame(
  start: LayersPanelFrame,
  direction: "se" | "sw",
  dx: number,
  dy: number,
  stage: { width: number; height: number },
  margin = LAYERS_PANEL_MARGIN,
): LayersPanelFrame {
  const safeMargin = finiteNumber(margin) && margin >= 0 ? margin : LAYERS_PANEL_MARGIN;
  const base = clampLayersPanelFrame(start, stage, safeMargin);
  const stageWidth =
    finiteNumber(stage.width) && stage.width > 0
      ? stage.width
      : base.width + safeMargin * 2;
  const stageHeight =
    finiteNumber(stage.height) && stage.height > 0
      ? stage.height
      : base.height + safeMargin * 2;
  const deltaX = finiteNumber(dx) ? dx : 0;
  const deltaY = finiteNumber(dy) ? dy : 0;
  const availableWidth = Math.max(1, stageWidth - safeMargin * 2);
  const availableHeight = Math.max(1, stageHeight - safeMargin * 2);
  const minWidth = Math.min(LAYERS_PANEL_MIN_WIDTH, availableWidth);
  const minHeight = Math.min(LAYERS_PANEL_MIN_HEIGHT, availableHeight);
  const width = Math.min(
    availableWidth,
    Math.max(minWidth, direction === "sw" ? base.width - deltaX : base.width + deltaX),
  );
  const height = Math.min(availableHeight, Math.max(minHeight, base.height + deltaY));
  const rawX = direction === "sw" ? base.x + base.width - width : base.x;
  const maxX = Math.max(safeMargin, stageWidth - safeMargin - width);
  const maxY = Math.max(safeMargin, stageHeight - safeMargin - height);
  const x = Math.min(maxX, Math.max(safeMargin, rawX));
  const y = Math.min(maxY, Math.max(safeMargin, base.y));
  return roundFrame({ x, y, width, height });
}

type PanelFrameStorage = Pick<Storage, "getItem" | "setItem">;

function defaultPanelStorage(): PanelFrameStorage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

export function loadLayersPanelFrame(
  storage: PanelFrameStorage | null = defaultPanelStorage(),
): LayersPanelFrame | null {
  if (!storage) return null;
  try {
    return parseLayersPanelFrame(storage.getItem(LAYERS_PANEL_STORAGE_KEY));
  } catch {
    return null;
  }
}

export function saveLayersPanelFrame(
  frame: LayersPanelFrame,
  storage: PanelFrameStorage | null = defaultPanelStorage(),
): void {
  if (!storage) return;
  try {
    storage.setItem(LAYERS_PANEL_STORAGE_KEY, serializeLayersPanelFrame(frame));
  } catch {
    // Storage can be disabled or full; the panel still works in memory.
  }
}

/**
 * Layers in visual top→bottom order (`doc.layers` is bottom→top). By default
 * all layers are included; pass `showHidden = false` to omit `_`-prefixed
 * hidden system layers.
 */
export function visualLayers(
  doc: Pick<LayoutDoc, "layers">,
  showHidden = true,
): Layer[] {
  const layers = showHidden
    ? doc.layers
    : doc.layers.filter((layer) => !isHiddenId(layer.id));
  return [...layers].reverse();
}

/** Convert a visual (top→bottom) index to the matching `doc.layers` index. */
export function visualIndexToDocIndex(visualIndex: number, count: number): number {
  if (count <= 0) return 0;
  const clamped = Math.max(0, Math.min(count - 1, Math.trunc(visualIndex)));
  return count - 1 - clamped;
}

/** Convert a `doc.layers` (bottom→top) index to a visual (top→bottom) index. */
export function docIndexToVisualIndex(docIndex: number, count: number): number {
  if (count <= 0) return 0;
  const clamped = Math.max(0, Math.min(count - 1, Math.trunc(docIndex)));
  return count - 1 - clamped;
}

/**
 * Map a visual row index (among listed layers) to its actual `doc.layers`
 * index. When `showHidden` is false, `_`-prefixed layers are skipped instead
 * of shifting the resulting doc index.
 */
export function listedVisualIndexToDocIndex(
  doc: Pick<LayoutDoc, "layers">,
  visualIndex: number,
  showHidden = true,
): number {
  const visual = visualLayers(doc, showHidden);
  if (visual.length === 0) return 0;
  const clamped = Math.max(0, Math.min(visual.length - 1, Math.trunc(visualIndex)));
  const layer = visual[clamped]!;
  const docIndex = doc.layers.indexOf(layer);
  return docIndex >= 0 ? docIndex : 0;
}

/**
 * Map an actual `doc.layers` index to its visual row index among listed
 * layers, or `-1` when that layer is filtered out (`showHidden === false`).
 */
export function listedDocIndexToVisualIndex(
  doc: Pick<LayoutDoc, "layers">,
  docIndex: number,
  showHidden = true,
): number {
  const layer = doc.layers[Math.trunc(docIndex)];
  if (!layer) return -1;
  const visual = visualLayers(doc, showHidden);
  const visualIndex = visual.indexOf(layer);
  return visualIndex;
}

/**
 * Insertion index for a new normal layer: directly above all non-hidden
 * layers, before any trailing `_`-prefixed hidden system layers.
 */
export function newLayerInsertionIndex(doc: Pick<LayoutDoc, "layers">): number {
  let index = doc.layers.length;
  while (index > 0 && isHiddenId(doc.layers[index - 1]!.id)) index -= 1;
  return index;
}

/** Human-readable layer name: trimmed explicit name, otherwise the stable id. */
export function layerDisplayName(layer: Pick<Layer, "id" | "name">): string {
  const name = typeof layer.name === "string" ? layer.name.trim() : "";
  return name.length > 0 ? name : layer.id;
}

/** Normalize an inline rename value; empty/whitespace clears the name field. */
export function normalizeLayerNameInput(raw: string): string | null {
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/** Convert resolved opacity (0..1) to integer percent (0..100). */
export function opacityToPercent(opacity: number | null | undefined): number {
  const value =
    typeof opacity === "number" && Number.isFinite(opacity) ? opacity : 1;
  return Math.max(0, Math.min(100, Math.round(value * 100)));
}

/** Parse/clamp user percent input. Empty or non-numeric returns null. */
export function parseOpacityPercent(raw: string): number | null {
  const trimmed = raw.trim();
  if (trimmed.length === 0) return null;
  const value = Number(trimmed);
  if (!Number.isFinite(value)) return null;
  return Math.max(0, Math.min(100, Math.round(value)));
}

/** Percent (0..100) → core opacity value; 100 maps to null (clear field). */
export function opacityCommandValue(percent: number): number | null {
  const clamped = Math.max(0, Math.min(100, Math.round(percent)));
  return clamped >= 100 ? null : clamped / 100;
}

export function formatOpacityPercent(opacity: number | null | undefined): string {
  return `${opacityToPercent(opacity)}%`;
}

/** Unique layer id for a duplicate, e.g. `workbench-copy`, `workbench-copy-2`. */
export function copyLayerId(doc: Pick<LayoutDoc, "layers" | "nodes">, sourceId: LayerId): LayerId {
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

function allocateUniqueId(prefix: string, used: Set<string>): string {
  let index = 1;
  while (used.has(`${prefix}-${index}`)) index += 1;
  const id = `${prefix}-${index}`;
  used.add(id);
  return id;
}

/**
 * Map selection when the previously selected layer disappears: keep current
 * selection if it still exists, otherwise prefer the active layer, then the
 * nearest visual index (clamped).
 */
export function resolveSelectedLayerId(
  doc: Pick<LayoutDoc, "layers" | "activeLayerId">,
  selectedId: LayerId | null,
  preferredVisualIndex: number | null = null,
  showHidden = true,
): LayerId | null {
  const listed = (layer: Layer): boolean => showHidden || !isHiddenId(layer.id);
  if (selectedId && doc.layers.some((layer) => layer.id === selectedId && listed(layer))) {
    return selectedId;
  }
  if (doc.layers.some((layer) => layer.id === doc.activeLayerId && listed(layer))) {
    return doc.activeLayerId;
  }
  const visual = visualLayers(doc, showHidden);
  if (visual.length === 0) return null;
  const index =
    preferredVisualIndex === null || !Number.isFinite(preferredVisualIndex)
      ? 0
      : Math.max(0, Math.min(visual.length - 1, Math.trunc(preferredVisualIndex)));
  return visual[index]?.id ?? null;
}

/** Derive all row UI state from the immutable doc + runtime selection. */
export function deriveLayerRowStates(
  doc: LayoutDoc,
  selectedLayerId: LayerId | null,
  linkedLayerIds: ReadonlySet<LayerId> | readonly LayerId[] = [],
  showHidden = true,
): LayerRowState[] {
  const visual = visualLayers(doc, showHidden);
  const linkedSet =
    linkedLayerIds instanceof Set ? linkedLayerIds : new Set<LayerId>(linkedLayerIds);
  return visual.map((layer, visualIndex) => {
    const id = layer.id;
    const visible = isLayerVisible(layer);
    const locked = resolveLayerPointerEvents(layer) === "none";
    const follow = resolveLayerFollow(layer);
    const detached = layer.detached === true;
    const interactive = isLayerInteractive(layer);
    const opacity = resolveLayerOpacity(layer);
    const window = resolveLayerWindow(layer);
    const minimized = isLayerWindowMinimized(layer);
    const maximized = isLayerWindowMaximized(layer);
    const rootStack = getStack(doc, layer.rootId);
    const isGroup = rootStack !== null;
    const childCount = rootStack
      ? rootStack.items.filter(
          (item) =>
            showHidden || (!isHiddenId(item.id) && !isHiddenId(item.nodeId)),
        ).length
      : 0;
    const draggable = !detached && !maximized && !minimized && linkedSet.has(id);
    const canRestoreMinimized = minimized && visible && !detached && !locked;
    const hideCommand: LayoutCommand = {
      type: "set-layer-visible",
      layerId: id,
      visible: !visible,
    };
    const lockCommand: LayoutCommand = {
      type: "set-layer-pointer-events",
      layerId: id,
      pointerEvents: locked ? "auto" : "none",
    };
    const removeCommand: LayoutCommand = { type: "remove-layer", layerId: id };
    return {
      layer,
      id,
      visualIndex,
      docIndex: doc.layers.indexOf(layer),
      active: doc.activeLayerId === id,
      selected: selectedLayerId === id,
      visible,
      hidden: !visible,
      hiddenId: isHiddenId(id),
      locked,
      follow,
      draggable,
      detached,
      interactive,
      canActivate: interactive || canRestoreMinimized,
      canToggleVisibility: validateCommand(doc, hideCommand) === null,
      canToggleLock: !detached && validateCommand(doc, lockCommand) === null,
      canRemove: validateCommand(doc, removeCommand) === null,
      canDuplicate: true,
      opacity,
      opacityPercent: opacityToPercent(opacity),
      world: resolveLayerWorld(layer),
      displayName: layerDisplayName(layer),
      window,
      minimized,
      maximized,
      isGroup,
      childCount,
    };
  });
}

/**
 * Plan a `group-layers` command with deterministic unique `group-N` / `stack-N`
 * ids, or `null` when the target layers cannot be grouped.
 */
export function planGroupLayers(
  doc: LayoutDoc,
  layerIds: readonly LayerId[],
  name?: string,
): Extract<LayoutCommand, { type: "group-layers" }> | null {
  if (!Array.isArray(layerIds) || layerIds.length === 0) return null;
  const used = new Set<string>([
    ...doc.layers.map((layer) => layer.id),
    ...Object.keys(doc.nodes),
  ]);
  for (const node of Object.values(doc.nodes)) {
    if (node.kind === "stack") {
      for (const item of node.items) used.add(item.id);
    }
  }
  const groupLayerId = allocateUniqueId("group", used);
  const stackId = allocateUniqueId("stack", used);
  const trimmedName = typeof name === "string" ? name.trim() : "";
  const command: Extract<LayoutCommand, { type: "group-layers" }> = {
    type: "group-layers",
    layerIds: [...layerIds],
    groupLayerId,
    stackId,
    ...(trimmedName.length > 0 ? { name: trimmedName } : {}),
  };
  return validateCommand(doc, command) === null ? command : null;
}

/** Plan an `ungroup-layers` command for a layer group, or `null` when invalid. */
export function planUngroupLayer(
  doc: LayoutDoc,
  layerId: LayerId,
): Extract<LayoutCommand, { type: "ungroup-layers" }> | null {
  const command: Extract<LayoutCommand, { type: "ungroup-layers" }> = {
    type: "ungroup-layers",
    layerId,
  };
  return validateCommand(doc, command) === null ? command : null;
}

/** Build a single insert-layer command for a fresh empty layer. */
export function planNewLayer(
  doc: Pick<LayoutDoc, "layers" | "nodes" | "activeLayerId">,
  options: {
    viewportWidth?: number;
    viewportHeight?: number;
    gap?: number;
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
      right = Math.max(right, origin.x + viewportWidth);
      top = Math.min(top, origin.y);
    }
    if (Number.isFinite(right) && Number.isFinite(top)) {
      world = { x: Math.round(right + gap), y: Math.round(top) };
    }
  }

  const used = new Set<string>([...doc.layers.map((layer) => layer.id), ...Object.keys(doc.nodes)]);
  const layerId = allocateUniqueId("layer", used);
  const rootId = allocateUniqueId("pipe", used);
  const root = createPipe({
    id: rootId,
    flowAxis: "x",
    label: nextRootPipeLabel(doc.nodes as Record<NodeId, LayoutNode>),
  });
  const layer: Layer = { id: layerId, rootId, activePaneId: null };
  if (world.x !== 0 || world.y !== 0) layer.world = { ...world };
  const command: Extract<LayoutCommand, { type: "insert-layer" }> = {
    type: "insert-layer",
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

/** Build a single insert-layer command cloning a layer tree with fresh ids. */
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
  const mappedActive = source.activePaneId ? idMap.get(source.activePaneId) ?? null : null;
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
  const command: Extract<LayoutCommand, { type: "insert-layer" }> = {
    type: "insert-layer",
    layer: nextLayer,
    nodes,
    index: sourceIndex + 1,
  };
  if (validateCommand(doc, command) !== null) return null;
  return { layerId, rootId, activePaneId, command };
}

/**
 * Build the move-layer command that puts `layerId` at a visual (top→bottom)
 * index among listed layers. Hidden `_`-prefixed layers are skipped when
 * `showHidden` is false while preserving their relative doc order.
 */
export function moveLayerCommandForVisualTarget(
  doc: LayoutDoc,
  layerId: LayerId,
  visualTargetIndex: number,
  showHidden = true,
): Extract<LayoutCommand, { type: "move-layer" }> | null {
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
  const command: Extract<LayoutCommand, { type: "move-layer" }> = {
    type: "move-layer",
    layerId,
    index,
  };
  if (validateCommand(doc, command) !== null) return null;
  if (applyCommand(doc, command) === doc) return null;
  return command;
}

/** Move by one visual step (-1 = up/towards top, +1 = down/towards bottom). */
export function moveLayerVisualStep(
  doc: LayoutDoc,
  layerId: LayerId,
  step: -1 | 1,
  showHidden = true,
): Extract<LayoutCommand, { type: "move-layer" }> | null {
  const visual = visualLayers(doc, showHidden);
  const from = visual.findIndex((layer) => layer.id === layerId);
  if (from < 0) return null;
  return moveLayerCommandForVisualTarget(doc, layerId, from + step, showHidden);
}

/** Build a remove-layer command when core validation allows it. */
export function deleteLayerCommand(
  doc: LayoutDoc,
  layerId: LayerId,
): Extract<LayoutCommand, { type: "remove-layer" }> | null {
  const command: Extract<LayoutCommand, { type: "remove-layer" }> = {
    type: "remove-layer",
    layerId,
  };
  return validateCommand(doc, command) === null ? command : null;
}

export function opacityCommand(
  layerId: LayerId,
  percent: number,
): Extract<LayoutCommand, { type: "set-layer-opacity" }> {
  return {
    type: "set-layer-opacity",
    layerId,
    opacity: opacityCommandValue(percent),
  };
}

export function renameCommand(
  layerId: LayerId,
  raw: string,
): Extract<LayoutCommand, { type: "set-layer-name" }> {
  return { type: "set-layer-name", layerId, name: normalizeLayerNameInput(raw) };
}

function roundPercent(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * Schematic geometry blocks for a layer thumbnail: up to `maxBlocks` percent-
 * positioned pane boxes relative to the layer viewport frame. Pure function of
 * the current LayoutGeometry; empty layers return [] for the fallback icon.
 */
export function layerThumbnailBlocks(
  geometry: LayoutGeometry | null | undefined,
  layerId: LayerId,
  maxBlocks = 12,
): LayerThumbBlock[] {
  if (!geometry) return [];
  const layerGeometry = geometry.layerById.get(layerId);
  if (!layerGeometry) return [];
  const frameWidth = layerGeometry.frame.width || geometry.options.viewportWidth || 1;
  const frameHeight = layerGeometry.frame.height || geometry.options.viewportHeight || 1;
  if (!(frameWidth > 0) || !(frameHeight > 0)) return [];
  const panes = layerGeometry.panes.filter(
    (box) =>
      !box.hidden &&
      Number.isFinite(box.x) &&
      Number.isFinite(box.y) &&
      Number.isFinite(box.width) &&
      Number.isFinite(box.height) &&
      box.width > 0 &&
      box.height > 0,
  );
  if (panes.length === 0) return [];
  const limit = Math.max(1, Math.floor(maxBlocks));
  const chosen: typeof panes = [];
  if (panes.length <= limit) {
    chosen.push(...panes);
  } else {
    for (let index = 0; index < limit; index += 1) {
      const sourceIndex = Math.floor((index * panes.length) / limit);
      const box = panes[sourceIndex];
      if (box) chosen.push(box);
    }
  }
  const clamp = (value: number, min: number, max: number): number =>
    Math.max(min, Math.min(max, value));
  return chosen.map((box) => {
    const left = clamp((box.x / frameWidth) * 100, 0, 100);
    const top = clamp((box.y / frameHeight) * 100, 0, 100);
    const width = clamp((box.width / frameWidth) * 100, 0, 100 - left);
    const height = clamp((box.height / frameHeight) * 100, 0, 100 - top);
    return {
      id: box.id,
      kind: box.kind === "pipe" ? "pipe" : "pane",
      left: roundPercent(left),
      top: roundPercent(top),
      width: roundPercent(width),
      height: roundPercent(height),
      active: false,
    };
  });
}

// --- unified lazy tree (global-layers scope) ------------------------------

export interface GlobalLayersTreePage {
  rows: LayoutTreeRow[];
  hasMore: boolean;
}

/**
 * Pull one lazy page of the global layers tree (`global-layers` scope) using
 * the shared core/dom tree engine. Callers own the `LazyTreeState`; set
 * `state.initialized = true` before first use to keep layers collapsed.
 */
export function collectGlobalLayersTreePage(
  doc: LayoutDoc,
  state: LazyTreeState,
  options: { showHidden?: boolean; activePaneId?: NodeId | null } = {},
): GlobalLayersTreePage {
  const page = collectLazyTreePage(
    doc,
    { kind: "global-layers" },
    state,
    {
      showHidden: options.showHidden === true,
      activeLayerId: doc.activeLayerId,
      activePaneId:
        options.activePaneId !== undefined
          ? options.activePaneId
          : activeLayer(doc)?.activePaneId ?? null,
    },
  );
  return { rows: page.rows, hasMore: page.hasMore };
}

// --- controller -----------------------------------------------------------

export interface LayersPanelHost {
  getDoc(): LayoutDoc;
  getGeometry(): LayoutGeometry | null;
  getViewport(): { width: number; height: number };
  getLayerElement(layerId: LayerId): HTMLElement | null;
  t(key: string, params?: Record<string, string | number>): string;
  commit(label: string, commands: readonly LayoutCommand[]): boolean;
  activateLayer(layerId: LayerId): boolean;
  revealLayer(layerId: LayerId): void;
  fitCamera(): void;
  focusActivePane(): void;
  openPipeSettings?(pipeId: NodeId): void;
  notify(message: string, kind: "info" | "warn"): void;
  surfaceInfo(layerId: LayerId): { open: boolean; kindLabel: string | null } | null;
  getMoveLinkedLayers?: () => readonly LayerId[];
  setMoveLinkedLayers?: (ids: readonly LayerId[]) => void;
  getSyncHidden?: () => boolean;
  setSyncHidden?: (enabled: boolean) => void;
  onOpenChange?(open: boolean): void;
}

export interface LayersPanelController {
  readonly element: HTMLElement;
  readonly list: HTMLElement;
  isOpen(): boolean;
  open(): void;
  close(options?: { restoreFocus?: boolean }): void;
  toggle(): void;
  sync(): void;
  refreshLabels(): void;
  containsFocus(): boolean;
  selectedLayerId(): LayerId | null;
}

const EYE_OPEN_SVG =
  '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M2.2 12S5.7 6 12 6s9.8 6 9.8 6-3.5 6-9.8 6-9.8-6-9.8-6Z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><circle cx="12" cy="12" r="2.6" fill="currentColor"/></svg>';
const EYE_OFF_SVG =
  '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M2.2 12S5.7 6 12 6s9.8 6 9.8 6-3.5 6-9.8 6-9.8-6-9.8-6Z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" opacity="0.55"/><path d="M4 4l16 16" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/></svg>';
const LOCK_SVG =
  '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><rect x="5" y="10.5" width="14" height="9.5" rx="2" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M8 10.5V8a4 4 0 0 1 8 0v2.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><circle cx="12" cy="15.3" r="1.4" fill="currentColor"/></svg>';
const UNLOCK_SVG =
  '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><rect x="5" y="10.5" width="14" height="9.5" rx="2" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M8 10.5V8a4 4 0 0 1 7.4-2.1" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" opacity="0.7"/><circle cx="12" cy="15.3" r="1.4" fill="currentColor"/></svg>';
const LAYERS_SVG =
  '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M12 3 3 8l9 5 9-5-9-5Z" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/><path d="m3 12 9 5 9-5M3 16l9 5 9-5" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" opacity="0.75"/></svg>';
const THUMB_EMPTY_SVG =
  '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><rect x="4" y="5" width="16" height="14" rx="2" fill="none" stroke="currentColor" stroke-width="1.5" stroke-dasharray="3 3" opacity="0.7"/><path d="M12 9v6M9 12h6" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" opacity="0.7"/></svg>';
const PLUS_SVG =
  '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M12 5v14M5 12h14" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/></svg>';
const COPY_SVG =
  '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><rect x="8" y="8" width="11" height="11" rx="2" fill="none" stroke="currentColor" stroke-width="1.7"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2" fill="none" stroke="currentColor" stroke-width="1.7"/></svg>';
const TRASH_SVG =
  '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M4 7h16M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2M6.5 7l.8 12a1.5 1.5 0 0 0 1.5 1.4h6.4a1.5 1.5 0 0 0 1.5-1.4l.8-12" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/><path d="M10 11v6M14 11v6" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>';
const FIT_SVG =
  '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M4 9V5a1 1 0 0 1 1-1h4M20 9V5a1 1 0 0 0-1-1h-4M4 15v4a1 1 0 0 0 1 1h4M20 15v4a1 1 0 0 1-1 1h-4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><rect x="8.5" y="8.5" width="7" height="7" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.5" opacity="0.7"/></svg>';
const PIN_SVG =
  '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M14.5 4.5 19.5 9.5 17 12l-2.2-.6-3.4 3.4.9 2.7-1.4 1.4-3.1-3.1-3.8 3.8 3.8-3.8-3.1-3.1 1.4-1.4 2.7.9 3.4-3.4-.6-2.2 2.9-2.1Z" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" stroke-linecap="round"/></svg>';
const PIN_FILLED_SVG =
  '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M14.5 4.5 19.5 9.5 17 12l-2.2-.6-3.4 3.4.9 2.7-1.4 1.4-3.1-3.1-3.8 3.8 3.8-3.8-3.1-3.1 1.4-1.4 2.7.9 3.4-3.4-.6-2.2 2.9-2.1Z" fill="currentColor" fill-opacity="0.22" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"/></svg>';
const MOVE_SVG =
  '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M12 3v18M3 12h18M9.5 5.5 12 3l2.5 2.5M9.5 18.5 12 21l2.5-2.5M5.5 9.5 3 12l2.5 2.5M18.5 9.5 21 12l-2.5 2.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const FOLDER_SVG =
  '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M3 7a2 2 0 0 1 2-2h4.2l2 2H19a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Z" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/></svg>';
const UNGROUP_SVG =
  '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M3 7a2 2 0 0 1 2-2h4.2l2 2H19a2 2 0 0 1 2 2v2" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/><path d="M3 7v10a2 2 0 0 0 2 2h6" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/><path d="M13 15h8M17 11l4 4-4 4" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const GEAR_PATH =
  "M9.95 6.04L10.59 3.11L13.41 3.11L14.05 6.04L14.76 6.34L17.29 4.72L19.28 6.71L17.66 9.24L17.96 9.95L20.89 10.59L20.89 13.41L17.96 14.05L17.66 14.76L19.28 17.29L17.29 19.28L14.76 17.66L14.05 17.96L13.41 20.89L10.59 20.89L9.95 17.96L9.24 17.66L6.71 19.28L4.72 17.29L6.34 14.76L6.04 14.05L3.11 13.41L3.11 10.59L6.04 9.95L6.34 9.24L4.72 6.71L6.71 4.72L9.24 6.34Z";

function createGearSvg(): SVGSVGElement {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("class", "nl-icon-gear");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.9");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  const path = document.createElementNS(ns, "path");
  path.setAttribute("d", GEAR_PATH);
  const hole = document.createElementNS(ns, "circle");
  hole.setAttribute("cx", "12");
  hole.setAttribute("cy", "12");
  hole.setAttribute("r", "3");
  svg.appendChild(path);
  svg.appendChild(hole);
  return svg;
}

function svgButton(
  className: string,
  action: string,
  attrs: Record<string, string> = {},
): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.className = className;
  button.dataset.layerAction = action;
  for (const [name, value] of Object.entries(attrs)) button.setAttribute(name, value);
  return button;
}

interface RowView {
  id: LayerId;
  row: HTMLDivElement;
  eye: HTMLButtonElement;
  lock: HTMLButtonElement;
  follow: HTMLButtonElement;
  dragLink: HTMLButtonElement;
  thumb: HTMLDivElement;
  thumbKey: string;
  nameCell: HTMLDivElement;
  groupToggle: HTMLButtonElement;
  groupIcon: HTMLSpanElement;
  activeDot: HTMLSpanElement;
  nameSlot: HTMLDivElement;
  select: HTMLButtonElement;
  meta: HTMLDivElement;
}

interface ChildRowView {
  key: string;
  stackId: NodeId;
  itemId: LayerId;
  row: HTMLDivElement;
  eye: HTMLButtonElement;
  lock: HTMLButtonElement;
  follow: HTMLButtonElement;
  groupToggle: HTMLButtonElement;
  groupIcon: HTMLSpanElement;
  nameSlot: HTMLDivElement;
  nameBtn: HTMLButtonElement;
  meta: HTMLDivElement;
}

interface TreeRowView {
  key: string;
  kind: "pipe" | "pane" | "stack";
  row: HTMLDivElement;
  toggle: HTMLButtonElement;
  badge: HTMLSpanElement;
  label: HTMLSpanElement;
  openBtn: HTMLButtonElement;
  gearBtn: HTMLButtonElement | null;
  closeBtn: HTMLButtonElement | null;
  eye: HTMLButtonElement | null;
  lock: HTMLButtonElement | null;
  follow: HTMLButtonElement | null;
  opacity: HTMLSpanElement | null;
  meta: HTMLDivElement;
}

interface OpacityPreview {
  active: boolean;
  layerId: LayerId | null;
  element: HTMLElement | null;
  percent: number;
  previousOpacity: string;
  previousTransition: string;
}

interface DragGesture {
  pointerId: number;
  layerId: LayerId;
  row: HTMLElement;
  startX: number;
  startY: number;
  started: boolean;
  moved: boolean;
  fromVisual: number;
  slot: number | null;
}

interface PanelFrameGesture {
  pointerId: number;
  mode: "move" | "resize";
  direction: "se" | "sw";
  startX: number;
  startY: number;
  startFrame: LayersPanelFrame;
}

interface FocusDescriptor {
  kind:
    | "row"
    | "child-row"
    | "tree-row"
    | "panel"
    | "panel-action"
    | "opacity"
    | "close";
  rowId?: LayerId;
  childKey?: string;
  treeKey?: string;
  action?: string;
}

/** Create and wire the Layers panel controller. No side effects until called. */
export function createLayersPanel(input: {
  container: HTMLElement;
  list: HTMLElement;
  host: LayersPanelHost;
}): LayersPanelController {
  const { container, list, host } = input;
  container.classList.add("layers-panel");
  container.dataset.layersPanel = "true";
  container.dataset.noDrag = "true";
  container.setAttribute("draggable", "false");
  container.setAttribute("role", "region");
  list.id = "layer-list";
  list.className = "layer-list";
  list.setAttribute("role", "list");

  // Build static structure inside the existing #layers container. Reuse a
  // server/HTML-rendered pane-style header when present so index.html owns the
  // visible title-bar semantics.
  const existingHeader = container.querySelector<HTMLElement>(":scope > .layer-panel-head");
  const header = existingHeader ?? document.createElement("header");
  header.className = "layer-panel-head nl-pane-header";
  header.dataset.layerPanelHandle = "true";
  header.dataset.noDrag = "true";
  header.setAttribute("draggable", "false");
  const titleWrap =
    header.querySelector<HTMLElement>(":scope > .nl-pane-title") ??
    document.createElement("div");
  titleWrap.className = "nl-pane-title layer-title-wrap";
  let titleIcon = titleWrap.querySelector<HTMLElement>(".layer-title-icon");
  if (!titleIcon) {
    titleIcon = document.createElement("span");
    titleIcon.className = "layer-title-icon";
    titleIcon.setAttribute("aria-hidden", "true");
    titleIcon.innerHTML = LAYERS_SVG;
  }
  const titleEl =
    titleWrap.querySelector<HTMLElement>(".layer-title") ??
    (() => {
      const el = document.createElement("h2");
      el.className = "nl-pane-title-text layer-title";
      return el;
    })();
  const countEl =
    titleWrap.querySelector<HTMLElement>(".layer-count") ??
    document.createElement("span");
  countEl.className = "layer-count";
  if (titleWrap.firstElementChild !== titleIcon) {
    titleWrap.replaceChildren(titleIcon, titleEl, countEl);
  }
  let headerActions = header.querySelector<HTMLElement>(":scope > .nl-pane-header-actions");
  if (!headerActions) {
    headerActions = document.createElement("div");
    headerActions.className = "nl-pane-header-actions layer-head-actions";
  }
  const closeBtn =
    headerActions.querySelector<HTMLButtonElement>('[data-panel-action="close"]') ??
    (() => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "pane-close-btn layer-close";
      button.dataset.panelAction = "close";
      button.dataset.layerAction = "close";
      button.textContent = "×";
      return button;
    })();
  closeBtn.className = "pane-close-btn layer-close";
  if (headerActions.firstElementChild !== closeBtn) {
    headerActions.replaceChildren(closeBtn);
  }
  if (header.firstElementChild !== titleWrap || header.lastElementChild !== headerActions) {
    header.replaceChildren(titleWrap, headerActions);
  }

  const props = document.createElement("section");
  props.className = "layer-props";
  const propsHead = document.createElement("div");
  propsHead.className = "layer-props-head";
  const propsName = document.createElement("span");
  propsName.className = "layer-props-name";
  const propsMeta = document.createElement("span");
  propsMeta.className = "layer-props-meta";
  propsHead.append(propsName, propsMeta);
  const opacityRow = document.createElement("div");
  opacityRow.className = "layer-opacity-row";
  const opacityLabel = document.createElement("label");
  opacityLabel.className = "layer-opacity-label";
  opacityLabel.htmlFor = "layer-opacity-range";
  const slider = document.createElement("input");
  slider.id = "layer-opacity-range";
  slider.className = "layer-opacity-range";
  slider.type = "range";
  slider.min = "0";
  slider.max = "100";
  slider.step = "1";
  const numberWrap = document.createElement("div");
  numberWrap.className = "layer-opacity-field";
  const numberInput = document.createElement("input");
  numberInput.id = "layer-opacity-number";
  numberInput.className = "layer-opacity-number";
  numberInput.type = "number";
  numberInput.min = "0";
  numberInput.max = "100";
  numberInput.step = "1";
  numberInput.inputMode = "numeric";
  const unitEl = document.createElement("span");
  unitEl.className = "layer-opacity-unit";
  unitEl.textContent = "%";
  const resetBtn = svgButton("layer-mini-btn", "opacity-reset");
  resetBtn.dataset.panelAction = "opacity-reset";
  resetBtn.textContent = "100%";
  numberWrap.append(numberInput, unitEl);
  opacityRow.append(opacityLabel, slider, numberWrap, resetBtn);
  const metaOptions = document.createElement("div");
  metaOptions.className = "layer-meta-options";
  const showHiddenLabel = document.createElement("label");
  showHiddenLabel.className = "layer-meta-toggle";
  const showHiddenCheck = document.createElement("input");
  showHiddenCheck.type = "checkbox";
  showHiddenCheck.id = "layers-show-hidden";
  showHiddenCheck.dataset.layersShowHidden = "true";
  const showHiddenText = document.createElement("span");
  showHiddenLabel.append(showHiddenCheck, showHiddenText);
  const syncHiddenLabel = document.createElement("label");
  syncHiddenLabel.className = "layer-meta-toggle";
  const syncHiddenCheck = document.createElement("input");
  syncHiddenCheck.type = "checkbox";
  syncHiddenCheck.id = "layers-sync-hidden";
  syncHiddenCheck.dataset.layersSyncHidden = "true";
  const syncHiddenText = document.createElement("span");
  syncHiddenLabel.append(syncHiddenCheck, syncHiddenText);
  metaOptions.append(showHiddenLabel, syncHiddenLabel);
  props.append(propsHead, opacityRow, metaOptions);

  const searchRow = document.createElement("div");
  searchRow.className = "layer-search-row";
  const searchInput = document.createElement("input");
  searchInput.type = "search";
  searchInput.className = "layer-search-input";
  searchInput.spellcheck = false;
  searchInput.autocomplete = "off";
  searchInput.dataset.layersSearch = "true";
  const searchStatus = document.createElement("span");
  searchStatus.className = "layer-search-status";
  searchStatus.dataset.layersSearchStatus = "true";
  searchStatus.setAttribute("role", "status");
  searchStatus.setAttribute("aria-live", "polite");
  searchRow.append(searchInput, searchStatus);

  const emptyEl = document.createElement("div");
  emptyEl.className = "layer-empty";
  emptyEl.hidden = true;
  const loadMoreBtn = document.createElement("button");
  loadMoreBtn.type = "button";
  loadMoreBtn.className = "layer-tree-more";
  loadMoreBtn.dataset.layersTreeMore = "true";
  loadMoreBtn.hidden = true;
  list.replaceChildren(emptyEl, loadMoreBtn);

  const foot = document.createElement("footer");
  foot.className = "layer-foot";
  const linkedBar = document.createElement("div");
  linkedBar.className = "layer-linked-bar";
  linkedBar.hidden = true;
  const linkedText = document.createElement("span");
  linkedText.className = "layer-linked-text";
  const clearLinkedBtn = document.createElement("button");
  clearLinkedBtn.type = "button";
  clearLinkedBtn.className = "layer-mini-btn layer-linked-clear";
  clearLinkedBtn.dataset.panelAction = "clear-draggable";
  linkedBar.append(linkedText, clearLinkedBtn);
  const actions = document.createElement("div");
  actions.className = "layer-foot-actions";
  const makeFooterButton = (
    action: string,
    icon: string,
    panelAction?: string,
  ): { button: HTMLButtonElement; label: HTMLSpanElement } => {
    const button = svgButton("layer-foot-btn", action);
    if (panelAction) button.dataset.panelAction = panelAction;
    const iconSpan = document.createElement("span");
    iconSpan.className = "layer-foot-icon";
    iconSpan.innerHTML = icon;
    const label = document.createElement("span");
    label.className = "layer-foot-label";
    button.append(iconSpan, label);
    actions.append(button);
    return { button, label };
  };
  const newBtn = makeFooterButton("new", PLUS_SVG);
  const duplicateBtn = makeFooterButton("duplicate", COPY_SVG);
  const deleteBtn = makeFooterButton("delete", TRASH_SVG);
  const groupBtn = makeFooterButton("group", FOLDER_SVG, "group");
  const ungroupBtn = makeFooterButton("ungroup", UNGROUP_SVG, "ungroup");
  const fitBtn = makeFooterButton("fit", FIT_SVG);
  const hintEl = document.createElement("p");
  hintEl.className = "layer-hint";
  const hintKeysEl = document.createElement("span");
  hintKeysEl.className = "layer-hint-keys";
  const hintCloseEl = document.createElement("span");
  hintCloseEl.className = "layer-hint-close";
  hintEl.append(hintKeysEl, hintCloseEl);
  foot.append(linkedBar, actions, hintEl);

  const liveEl = document.createElement("div");
  liveEl.className = "layer-live";
  liveEl.setAttribute("role", "status");
  liveEl.setAttribute("aria-live", "polite");
  liveEl.setAttribute("aria-atomic", "true");

  const resizeSe = document.createElement("div");
  resizeSe.className = "layer-panel-resize";
  resizeSe.dataset.layerResize = "se";
  resizeSe.setAttribute("aria-hidden", "true");
  const resizeSw = document.createElement("div");
  resizeSw.className = "layer-panel-resize";
  resizeSw.dataset.layerResize = "sw";
  resizeSw.setAttribute("aria-hidden", "true");

  const main = document.createElement("div");
  main.className = "layer-panel-main";
  main.append(props, searchRow, list, foot);
  container.replaceChildren(header, main, liveEl, resizeSe, resizeSw);

  const rows = new Map<LayerId, RowView>();
  const childRows = new Map<string, ChildRowView>();
  const treeRows = new Map<string, TreeRowView>();
  const currentTreeRows = new Map<string, LayoutTreeRow>();
  const treeState = createLazyTreeState(DEFAULT_TREE_PAGE_SIZE);
  // Layers start collapsed; expanded keys are added lazily by the user (and
  // group layers auto-expand so PS-style stack children stay visible).
  treeState.initialized = true;
  const collapsedLayerIds = new Set<LayerId>();
  let searchSnapshot: {
    query: string;
    pending: boolean;
    result: AsyncTreeSearchResult | null;
  } = { query: "", pending: false, result: null };
  let open = !container.hidden;
  let showHidden = false;
  let syncHidden = host.getSyncHidden?.() ?? false;
  let selectedLayerId: LayerId | null = null;
  let userSelected = false;
  let lastSelectedVisualIndex = 0;
  let savedScrollTop = 0;
  let returnFocus: HTMLElement | null = null;
  let syncing = false;
  let syncAgain = false;
  let opacityDragging = false;
  let numberDirty = false;
  let renamingId: LayerId | null = null;
  let renameInput: HTMLInputElement | null = null;
  let renamingChild: { stackId: NodeId; itemId: LayerId; key: string } | null = null;
  let renameChildInput: HTMLInputElement | null = null;
  let drag: DragGesture | null = null;
  let panelGesture: PanelFrameGesture | null = null;
  let panelFrame: LayersPanelFrame | null = loadLayersPanelFrame();
  let suppressNextClick = false;
  let suppressClickTimer: number | null = null;
  const opacityPreview: OpacityPreview = {
    active: false,
    layerId: null,
    element: null,
    percent: 100,
    previousOpacity: "",
    previousTransition: "",
  };

  function docNow(): LayoutDoc {
    return host.getDoc();
  }

  const searcher: AsyncTreeSearcher = createAsyncTreeSearcher({
    getDoc: docNow,
    scope: { kind: "global-layers" },
    limit: 100,
    onResult: (result) => {
      if (searcher.query.trim().length === 0) return;
      searchSnapshot = { query: searcher.query, pending: false, result };
      sync();
    },
  });

  function announce(message: string): void {
    liveEl.textContent = message;
  }

  function visualState(doc: LayoutDoc, selected = selectedLayerId): LayerRowState[] {
    return deriveLayerRowStates(
      doc,
      selected,
      host.getMoveLinkedLayers?.() ?? [],
      showHidden,
    );
  }

  function selectedState(doc = docNow()): LayerRowState | null {
    const id = selectedLayerId;
    if (!id) return null;
    const layer = doc.layers.find((item) => item.id === id);
    if (!layer) return null;
    return visualState(doc, id).find((state) => state.id === id) ?? null;
  }

  function layerElement(layerId: LayerId): HTMLElement | null {
    return host.getLayerElement(layerId);
  }

  function stageSize(): { width: number; height: number } {
    const parent = container.parentElement;
    const rect = parent?.getBoundingClientRect();
    if (rect && rect.width > 0 && rect.height > 0) {
      return { width: rect.width, height: rect.height };
    }
    const viewport = host.getViewport();
    return { width: viewport.width, height: viewport.height };
  }

  function applyPanelFrame(frame: LayersPanelFrame | null): void {
    if (!frame) {
      panelFrame = null;
      container.classList.remove("has-frame");
      for (const property of ["left", "top", "width", "height", "right", "bottom", "max-height"]) {
        container.style.removeProperty(property);
      }
      return;
    }
    const clamped = clampLayersPanelFrame(frame, stageSize());
    panelFrame = clamped;
    container.classList.add("has-frame");
    container.style.left = `${clamped.x}px`;
    container.style.top = `${clamped.y}px`;
    container.style.width = `${clamped.width}px`;
    container.style.height = `${clamped.height}px`;
    container.style.right = "auto";
    container.style.bottom = "auto";
    container.style.maxHeight = "none";
  }

  function currentPanelFrame(): LayersPanelFrame {
    if (panelFrame) return panelFrame;
    const stageRect = container.parentElement?.getBoundingClientRect();
    const rect = container.getBoundingClientRect();
    const x = stageRect ? rect.left - stageRect.left : LAYERS_PANEL_MARGIN;
    const y = stageRect ? rect.top - stageRect.top : LAYERS_PANEL_MARGIN;
    return clampLayersPanelFrame(
      {
        x,
        y,
        width: rect.width > 0 ? rect.width : LAYERS_PANEL_MIN_WIDTH,
        height: rect.height > 0 ? rect.height : LAYERS_PANEL_MIN_HEIGHT,
      },
      stageSize(),
    );
  }

  function removePanelGestureListeners(): void {
    window.removeEventListener("pointermove", onPanelGestureMove, true);
    window.removeEventListener("pointerup", onPanelGestureUp, true);
    window.removeEventListener("pointercancel", onPanelGestureCancel, true);
  }

  function finishPanelGesture(commit: boolean): void {
    const gesture = panelGesture;
    if (!gesture) return;
    panelGesture = null;
    removePanelGestureListeners();
    container.classList.remove("is-panel-moving", "is-panel-resizing");
    if (!commit) {
      applyPanelFrame(gesture.startFrame);
      return;
    }
    if (panelFrame) saveLayersPanelFrame(panelFrame);
  }

  function onPanelGestureMove(event: PointerEvent): void {
    const gesture = panelGesture;
    if (!gesture || event.pointerId !== gesture.pointerId) return;
    event.preventDefault();
    event.stopPropagation();
    const dx = event.clientX - gesture.startX;
    const dy = event.clientY - gesture.startY;
    if (gesture.mode === "move") {
      applyPanelFrame({
        x: gesture.startFrame.x + dx,
        y: gesture.startFrame.y + dy,
        width: gesture.startFrame.width,
        height: gesture.startFrame.height,
      });
    } else {
      applyPanelFrame(
        resizeLayersPanelFrame(
          gesture.startFrame,
          gesture.direction,
          dx,
          dy,
          stageSize(),
        ),
      );
    }
  }

  function onPanelGestureUp(event: PointerEvent): void {
    if (!panelGesture || event.pointerId !== panelGesture.pointerId) return;
    finishPanelGesture(true);
  }

  function onPanelGestureCancel(event: PointerEvent): void {
    if (!panelGesture || event.pointerId !== panelGesture.pointerId) return;
    finishPanelGesture(false);
  }

  function startPanelGesture(
    event: PointerEvent,
    mode: "move" | "resize",
    direction: "se" | "sw",
  ): void {
    if (event.button !== 0 || !event.isPrimary || panelGesture) return;
    const target = event.target instanceof Element ? event.target : null;
    if (
      mode === "move" &&
      target?.closest("button, input, select, textarea, a, [data-panel-action], [data-layer-action]")
    ) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    const startFrame = currentPanelFrame();
    applyPanelFrame(startFrame);
    panelGesture = {
      pointerId: event.pointerId,
      mode,
      direction,
      startX: event.clientX,
      startY: event.clientY,
      startFrame: startFrame,
    };
    container.classList.toggle("is-panel-moving", mode === "move");
    container.classList.toggle("is-panel-resizing", mode === "resize");
    window.addEventListener("pointermove", onPanelGestureMove, true);
    window.addEventListener("pointerup", onPanelGestureUp, true);
    window.addEventListener("pointercancel", onPanelGestureCancel, true);
  }

  header.addEventListener("pointerdown", (event) => startPanelGesture(event, "move", "se"));
  resizeSe.addEventListener("pointerdown", (event) => startPanelGesture(event, "resize", "se"));
  resizeSw.addEventListener("pointerdown", (event) => startPanelGesture(event, "resize", "sw"));

  const onStageResize = (): void => {
    if (panelFrame) applyPanelFrame(panelFrame);
  };
  window.addEventListener("resize", onStageResize);
  if (typeof ResizeObserver !== "undefined" && container.parentElement) {
    const observer = new ResizeObserver(onStageResize);
    observer.observe(container.parentElement);
  }

  function cleanupOpacityPreview(restore: boolean): void {
    const preview = opacityPreview;
    if (!preview.active) return;
    const target = preview.element;
    if (target) {
      target.style.removeProperty("transition");
      if (restore) {
        const layer = docNow().layers.find((item) => item.id === preview.layerId);
        target.style.opacity = layer
          ? String(resolveLayerOpacity(layer))
          : preview.previousOpacity;
      }
    }
    preview.active = false;
    preview.layerId = null;
    preview.element = null;
    preview.percent = 100;
    preview.previousOpacity = "";
    preview.previousTransition = "";
  }

  function previewOpacity(layerId: LayerId, percent: number): void {
    const target = layerElement(layerId);
    if (!opacityPreview.active || opacityPreview.layerId !== layerId) {
      cleanupOpacityPreview(true);
      opacityPreview.active = true;
      opacityPreview.layerId = layerId;
      opacityPreview.element = target;
      opacityPreview.previousOpacity = target?.style.opacity ?? "";
      opacityPreview.previousTransition = target?.style.transition ?? "";
    } else {
      opacityPreview.element = target;
    }
    opacityPreview.percent = percent;
    if (target) {
      target.style.transition = "none";
      target.style.opacity = String(opacityCommandValue(percent) ?? 1);
    }
    updateLiveOpacityDisplays(layerId, percent);
  }

  function updateLiveOpacityDisplays(layerId: LayerId, percent: number): void {
    const view = rows.get(layerId);
    if (view) {
      const badge = view.meta.querySelector<HTMLElement>(".layer-badge-opacity");
      if (badge) {
        badge.textContent = `${percent}%`;
        badge.classList.toggle("is-set", percent < 100);
      }
    }
    if (selectedLayerId === layerId) {
      propsMeta.textContent = propsMeta.textContent.replace(/\d+%$/, `${percent}%`);
    }
  }

  function updateOpacityReadout(percent: number): void {
    numberInput.value = String(percent);
    slider.value = String(percent);
    slider.setAttribute("aria-valuenow", String(percent));
    slider.setAttribute("aria-valuetext", `${percent}%`);
    resetBtn.disabled = percent >= 100;
  }

  function applyStaticLabels(): void {
    const t = host.t;
    container.setAttribute("aria-label", t("demo.layers.ariaLabel"));
    titleEl.textContent = t("demo.layers.title");
    header.title = t("demo.layers.dragHint");
    resizeSe.title = t("demo.layers.resizeHint");
    resizeSw.title = t("demo.layers.resizeHint");
    closeBtn.setAttribute("aria-label", t("demo.layers.close"));
    closeBtn.title = t("demo.layers.close");
    list.setAttribute("aria-label", t("demo.layers.listAria"));
    props.setAttribute("aria-label", t("demo.layers.propertiesAria"));
    searchInput.placeholder = t("demo.layers.searchPlaceholder");
    searchInput.setAttribute("aria-label", t("demo.layers.searchAria"));
    opacityLabel.textContent = t("demo.layers.opacity");
    slider.setAttribute("aria-label", t("demo.layers.opacityRangeAria"));
    numberInput.setAttribute("aria-label", t("demo.layers.opacityRangeAria"));
    resetBtn.title = t("demo.layers.opacityReset");
    resetBtn.setAttribute("aria-label", t("demo.layers.opacityReset"));
    actions.setAttribute("aria-label", t("demo.layers.footerAria"));
    newBtn.label.textContent = t("demo.layers.new");
    duplicateBtn.label.textContent = t("demo.layers.duplicate");
    deleteBtn.label.textContent = t("demo.layers.delete");
    groupBtn.label.textContent = t("demo.layers.group");
    ungroupBtn.label.textContent = t("demo.layers.ungroup");
    fitBtn.label.textContent = t("demo.layers.fit");
    newBtn.button.title = t("demo.layers.new");
    duplicateBtn.button.title = t("demo.layers.duplicate");
    groupBtn.button.title = t("demo.layers.groupTitle");
    ungroupBtn.button.title = t("demo.layers.ungroupTitle");
    fitBtn.button.title = t("demo.layers.fitTitle");
    hintKeysEl.textContent = t("demo.layers.hints");
    hintCloseEl.textContent = t("demo.layers.hintClose");
    emptyEl.textContent = t("demo.layers.empty");
    showHiddenText.textContent = t("demo.layers.meta.showHidden");
    showHiddenLabel.title = t("demo.layers.meta.showHiddenTitle");
    showHiddenCheck.setAttribute("aria-label", t("demo.layers.meta.showHidden"));
    syncHiddenText.textContent = t("demo.layers.meta.syncHidden");
    syncHiddenLabel.title = t("demo.layers.meta.syncHiddenTitle");
    syncHiddenCheck.setAttribute("aria-label", t("demo.layers.meta.syncHidden"));
  }

  function createRowView(id: LayerId): RowView {
    const row = document.createElement("div");
    row.className = "layer-row";
    row.setAttribute("role", "listitem");
    row.dataset.layerId = id;

    const eye = svgButton("layer-icon-btn layer-eye", "visibility");
    const lock = svgButton("layer-icon-btn layer-lock", "lock");
    const thumb = document.createElement("div");
    thumb.className = "layer-thumb";
    thumb.dataset.layerThumb = "true";
    thumb.setAttribute("aria-hidden", "true");

    const nameCell = document.createElement("div");
    nameCell.className = "layer-name-cell";
    const nameLine = document.createElement("div");
    nameLine.className = "layer-name-line";
    const groupToggle = svgButton("layer-icon-btn layer-group-toggle", "toggle-group-expand");
    groupToggle.classList.add("layer-tree-toggle");
    groupToggle.textContent = "▸";
    groupToggle.setAttribute("aria-expanded", "false");
    groupToggle.hidden = false;
    const groupIcon = document.createElement("span");
    groupIcon.className = "layer-group-icon";
    groupIcon.setAttribute("aria-hidden", "true");
    groupIcon.innerHTML = FOLDER_SVG;
    groupIcon.hidden = true;
    const activeDot = document.createElement("span");
    activeDot.className = "layer-active-dot";
    activeDot.setAttribute("aria-hidden", "true");
    const nameSlot = document.createElement("div");
    nameSlot.className = "layer-name-slot";
    const select = document.createElement("button");
    select.type = "button";
    select.className = "layer-select";
    select.dataset.layerAction = "select";
    select.setAttribute("aria-pressed", "false");
    nameSlot.append(select);
    nameLine.append(groupToggle, groupIcon, activeDot, nameSlot);
    const meta = document.createElement("div");
    meta.className = "layer-meta";
    nameCell.append(nameLine, meta);

    const rowTools = document.createElement("div");
    rowTools.className = "layer-row-tools";
    const follow = svgButton("layer-icon-btn layer-follow", "toggle-follow");
    const dragLink = svgButton("layer-icon-btn layer-drag-link", "toggle-draggable");
    rowTools.append(follow, dragLink);

    row.append(eye, lock, thumb, nameCell, rowTools);
    const view: RowView = {
      id,
      row,
      eye,
      lock,
      follow,
      dragLink,
      thumb,
      thumbKey: "",
      nameCell,
      groupToggle,
      groupIcon,
      activeDot,
      nameSlot,
      select,
      meta,
    };
    rows.set(id, view);
    return view;
  }

  function createChildRowView(stackId: NodeId, itemId: LayerId): ChildRowView {
    const key = `${stackId}:${itemId}`;
    const row = document.createElement("div");
    row.className = "layer-row is-stack-child";
    row.setAttribute("role", "listitem");
    row.dataset.stackId = stackId;
    row.dataset.stackItemId = itemId;

    const makeChildBtn = (className: string, action: string): HTMLButtonElement => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = className;
      button.dataset.stackItemAction = action;
      return button;
    };
    const eye = makeChildBtn("layer-icon-btn layer-eye", "toggle-visible");
    const lock = makeChildBtn("layer-icon-btn layer-lock", "toggle-lock");

    const nameCell = document.createElement("div");
    nameCell.className = "layer-name-cell";
    const nameLine = document.createElement("div");
    nameLine.className = "layer-name-line";
    const groupToggle = makeChildBtn("layer-icon-btn layer-group-toggle", "toggle-group-expand");
    groupToggle.classList.add("layer-tree-toggle");
    groupToggle.textContent = "▸";
    groupToggle.setAttribute("aria-expanded", "false");
    groupToggle.hidden = true;
    const groupIcon = document.createElement("span");
    groupIcon.className = "layer-group-icon";
    groupIcon.setAttribute("aria-hidden", "true");
    groupIcon.innerHTML = FOLDER_SVG;
    groupIcon.hidden = true;
    const nameSlot = document.createElement("div");
    nameSlot.className = "layer-name-slot";
    const nameBtn = document.createElement("button");
    nameBtn.type = "button";
    nameBtn.className = "layer-select layer-child-name";
    nameSlot.append(nameBtn);
    nameLine.append(groupToggle, groupIcon, nameSlot);
    const meta = document.createElement("div");
    meta.className = "layer-meta";
    nameCell.append(nameLine, meta);

    const tools = document.createElement("div");
    tools.className = "layer-row-tools";
    const follow = makeChildBtn("layer-icon-btn layer-follow", "toggle-follow");
    tools.append(follow);

    row.append(eye, lock, nameCell, tools);
    const view: ChildRowView = {
      key,
      stackId,
      itemId,
      row,
      eye,
      lock,
      follow,
      groupToggle,
      groupIcon,
      nameSlot,
      nameBtn,
      meta,
    };
    childRows.set(key, view);
    return view;
  }

  function stackItemDisplayName(item: StackItem): string {
    const trimmed = typeof item.name === "string" ? item.name.trim() : "";
    return trimmed.length > 0 ? trimmed : item.id;
  }

  function updateChildRow(
    view: ChildRowView,
    doc: LayoutDoc,
    parentLayerId: LayerId,
    item: StackItem,
    docIndex: number,
    depth: number,
    treeRow?: LayoutTreeRow,
  ): void {
    const t = host.t;
    const name = stackItemDisplayName(item);
    const visible = isStackItemVisible(item);
    const hidden = !visible;
    const locked = resolveStackItemPointerEvents(item) === "none";
    const follow = resolveStackItemFollow(item);
    const pinned = !follow;
    const opacityPercent = opacityToPercent(resolveStackItemOpacity(item));
    const win = resolveStackItemWindow(item);
    const minimized = win?.state === "minimized";
    const maximized = win?.state === "maximized";
    const nestedStack = getStack(doc, item.nodeId);
    const isNestedGroup = nestedStack !== null;
    const treeKey = treeRow?.key ?? `stack-item:${view.stackId}:${view.itemId}`;
    const hasChildren = treeRow ? treeRow.hasChildren : isNestedGroup;
    const nestedExpanded = hasChildren && treeState.expandedIds.has(treeKey);

    view.row.dataset.parentLayerId = parentLayerId;
    view.row.dataset.stackDepth = String(depth);
    view.row.dataset.treeKey = treeKey;
    view.row.dataset.layerTreeRow = "true";
    view.row.classList.add("layer-tree-row");
    view.row.style.setProperty("--layer-depth", String(depth));
    const hiddenId = isHiddenId(item.id) || isHiddenId(item.nodeId);
    view.row.classList.toggle("is-hidden-id", hiddenId);
    if (hiddenId) view.row.dataset.layerHiddenId = "true";
    else delete view.row.dataset.layerHiddenId;
    view.row.classList.toggle("is-hidden", hidden);
    view.row.classList.toggle("is-locked", locked);
    view.row.classList.toggle("is-pinned", pinned);
    view.row.classList.toggle("is-group", isNestedGroup);
    view.row.classList.toggle("is-group-collapsed", isNestedGroup && !nestedExpanded);
    view.row.classList.toggle("is-tree-collapsed", hasChildren && !nestedExpanded);
    view.row.classList.toggle("is-renaming", renamingChild?.key === view.key);
    view.row.dataset.hidden = hidden ? "true" : "false";
    view.row.dataset.locked = locked ? "true" : "false";
    view.row.dataset.stackFollow = follow ? "true" : "false";
    if (hasChildren) {
      view.row.dataset.treeHasChildren = "true";
      view.groupToggle.hidden = false;
      view.groupToggle.dataset.layerTreeToggle = treeKey;
      view.groupToggle.textContent = nestedExpanded ? "▾" : "▸";
      view.groupToggle.setAttribute("aria-expanded", String(nestedExpanded));
      const toggleLabel = nestedExpanded
        ? t("demo.layers.actions.collapseGroup", { name })
        : t("demo.layers.actions.expandGroup", { name });
      view.groupToggle.setAttribute("aria-label", toggleLabel);
      view.groupToggle.title = toggleLabel;
    } else {
      delete view.row.dataset.treeHasChildren;
      view.groupToggle.hidden = true;
    }
    if (isNestedGroup) {
      view.row.dataset.layerGroup = "true";
      view.row.dataset.groupExpanded = nestedExpanded ? "true" : "false";
      view.groupIcon.hidden = false;
    } else {
      delete view.row.dataset.layerGroup;
      delete view.row.dataset.groupExpanded;
      view.groupIcon.hidden = true;
    }

    view.eye.innerHTML = visible ? EYE_OPEN_SVG : EYE_OFF_SVG;
    view.eye.setAttribute("aria-pressed", String(visible));
    view.eye.setAttribute("aria-label", t("demo.layers.actions.childVisibility", { name }));
    view.eye.title = visible ? t("demo.layers.actions.hide") : t("demo.layers.actions.show");

    view.lock.innerHTML = locked ? LOCK_SVG : UNLOCK_SVG;
    view.lock.setAttribute("aria-pressed", String(locked));
    view.lock.setAttribute(
      "aria-label",
      locked
        ? t("demo.layers.actions.childUnlock", { name })
        : t("demo.layers.actions.childLock", { name }),
    );
    view.lock.title = locked
      ? t("demo.layers.actions.childUnlock", { name })
      : t("demo.layers.actions.childLock", { name });

    view.follow.innerHTML = pinned ? PIN_FILLED_SVG : PIN_SVG;
    view.follow.setAttribute("aria-pressed", String(pinned));
    view.follow.dataset.stackFollow = follow ? "true" : "false";
    view.follow.classList.toggle("is-pinned", pinned);
    const followLabel = pinned
      ? t("demo.layers.actions.childUnpin", { name })
      : t("demo.layers.actions.childPin", { name });
    view.follow.setAttribute("aria-label", followLabel);
    view.follow.title = followLabel;

    if (renamingChild?.key === view.key && renameChildInput) {
      if (view.nameSlot.firstElementChild !== renameChildInput) {
        view.nameSlot.replaceChildren(renameChildInput);
      }
    } else if (view.nameSlot.firstElementChild !== view.nameBtn) {
      view.nameSlot.replaceChildren(view.nameBtn);
    }
    view.nameBtn.textContent = name;
    view.nameBtn.title = t("demo.layers.actions.childRename", { name });

    const badges: HTMLElement[] = [];
    const addBadge = (className: string, text: string): void => {
      const span = document.createElement("span");
      span.className = `layer-badge ${className}`;
      span.textContent = text;
      badges.push(span);
    };
    addBadge("layer-badge-z", `z${docIndex + 1}`);
    if (isNestedGroup) {
      addBadge("layer-badge-group", t("demo.layers.state.group"));
      addBadge(
        "layer-badge-group-count",
        t("demo.layers.state.groupCount", { count: nestedStack.items.length }),
      );
    }
    if (win) addBadge("layer-badge-window", t("demo.layers.state.window"));
    if (minimized) addBadge("layer-badge-minimized", t("demo.layers.state.minimized"));
    if (maximized) addBadge("layer-badge-maximized", t("demo.layers.state.maximized"));
    if (hidden) addBadge("layer-badge-hidden", t("demo.layers.state.hidden"));
    if (locked) addBadge("layer-badge-locked", t("demo.layers.state.through"));
    if (pinned) addBadge("layer-badge-pinned", t("demo.layers.state.pinned"));
    addBadge(
      opacityPercent < 100 ? "layer-badge-opacity is-set" : "layer-badge-opacity",
      `${opacityPercent}%`,
    );
    view.meta.replaceChildren(...badges);
  }

  function createTreeRowView(kind: "pipe" | "pane" | "stack", key: string): TreeRowView {
    const row = document.createElement("div");
    row.className = `layer-tree-row is-${kind}`;
    row.setAttribute("role", "listitem");
    row.dataset.treeKey = key;
    row.dataset.treeKind = kind;

    const toggle = document.createElement("button");
    toggle.type = "button";
    toggle.className = "layer-icon-btn layer-tree-toggle";
    toggle.dataset.layerTreeToggle = key;
    toggle.textContent = "▸";
    toggle.setAttribute("aria-expanded", "false");

    const badge = document.createElement("span");
    badge.className = "layer-badge layer-tree-badge";
    const label = document.createElement("span");
    label.className = "layer-tree-label";
    const meta = document.createElement("div");
    meta.className = "layer-meta";

    const actions = document.createElement("div");
    actions.className = "layer-tree-actions";
    const openBtn = document.createElement("button");
    openBtn.type = "button";
    openBtn.className = "layer-tree-open";
    openBtn.dataset.layerTreeAction = "focus";
    openBtn.dataset.layerTreeKey = key;
    actions.appendChild(openBtn);

    let gearBtn: HTMLButtonElement | null = null;
    if (kind === "pipe") {
      gearBtn = document.createElement("button");
      gearBtn.type = "button";
      gearBtn.className = "nl-pipe-settings-open-pipe layer-tree-gear";
      gearBtn.dataset.layerTreeAction = "open-pipe-settings";
      gearBtn.dataset.layerTreeKey = key;
      gearBtn.appendChild(createGearSvg());
      actions.appendChild(gearBtn);
    }

    let closeBtn: HTMLButtonElement | null = null;
    if (kind !== "stack") {
      closeBtn = document.createElement("button");
      closeBtn.type = "button";
      closeBtn.className = "layer-tree-close";
      closeBtn.dataset.layerTreeAction = "close-node";
      closeBtn.dataset.layerTreeKey = key;
      closeBtn.textContent = "×";
      actions.appendChild(closeBtn);
    }

    let eye: HTMLButtonElement | null = null;
    let lock: HTMLButtonElement | null = null;
    let follow: HTMLButtonElement | null = null;
    let opacity: HTMLSpanElement | null = null;
    if (kind === "stack") {
      const stackBtn = (action: string, className: string): HTMLButtonElement => {
        const button = document.createElement("button");
        button.type = "button";
        button.className = className;
        button.dataset.layerTreeAction = action;
        button.dataset.layerTreeKey = key;
        actions.appendChild(button);
        return button;
      };
      eye = stackBtn("stack-toggle-visible", "layer-icon-btn layer-eye");
      lock = stackBtn("stack-toggle-lock", "layer-icon-btn layer-lock");
      follow = stackBtn("stack-toggle-follow", "layer-icon-btn layer-follow");
      opacity = document.createElement("span");
      opacity.className = "layer-badge layer-tree-opacity";
      actions.appendChild(opacity);
    }

    row.append(toggle, badge, label, meta, actions);
    const view: TreeRowView = {
      key,
      kind,
      row,
      toggle,
      badge,
      label,
      openBtn,
      gearBtn,
      closeBtn,
      eye,
      lock,
      follow,
      opacity,
      meta,
    };
    treeRows.set(key, view);
    return view;
  }

  function stackRowActiveItem(
    doc: LayoutDoc,
    stackId: NodeId,
  ): { stack: ReturnType<typeof getStack> & object; item: StackItem } | null {
    const stack = getStack(doc, stackId);
    if (!stack) return null;
    const item =
      stack.items.find((entry) => entry.id === stack.activeItemId) ??
      stack.items[stack.items.length - 1];
    return item ? { stack, item } : null;
  }

  function updateTreeRow(view: TreeRowView, row: LayoutTreeRow, doc: LayoutDoc): void {
    const t = host.t;
    const expanded = row.expanded;
    view.row.dataset.treeKey = row.key;
    view.row.dataset.treeKind = row.kind;
    view.row.dataset.nodeId = row.id;
    view.row.dataset.parentLayerId = row.layerId ?? "";
    if (row.stackId !== undefined) view.row.dataset.stackId = row.stackId;
    else delete view.row.dataset.stackId;
    if (row.paneId !== undefined) view.row.dataset.paneId = row.paneId;
    else delete view.row.dataset.paneId;
    if (row.hiddenPrefix) view.row.dataset.hiddenPrefix = "true";
    else delete view.row.dataset.hiddenPrefix;
    view.row.style.setProperty("--layer-depth", String(row.depth));
    view.row.classList.toggle("is-active", row.active);
    view.row.classList.toggle("is-active-path", row.activePath);
    view.row.classList.toggle("is-hidden-prefix", row.hiddenPrefix);
    view.row.classList.toggle("is-protected", !row.closeable || !row.ungroupable);
    view.row.classList.toggle("is-tree-collapsed", row.hasChildren && !expanded);
    view.row.dataset.expanded = row.hasChildren ? String(expanded) : "false";
    view.row.dataset.childCount = String(row.childCount);

    view.toggle.hidden = !row.hasChildren;
    view.toggle.dataset.layerTreeToggle = row.key;
    view.toggle.textContent = expanded ? "▾" : "▸";
    view.toggle.setAttribute("aria-expanded", String(expanded));
    const toggleLabel = expanded
      ? t("dom.settings.rows.collapseGroupAria", { title: row.label })
      : t("dom.settings.rows.expandGroupAria", { title: row.label });
    view.toggle.setAttribute("aria-label", toggleLabel);
    view.toggle.title = toggleLabel;

    const badgeKey =
      row.kind === "pane"
        ? "dom.settings.rows.badgePane"
        : row.kind === "pipe"
          ? "dom.settings.rows.badgeGroup"
          : "dom.settings.rows.badgeStack";
    view.badge.textContent = t(badgeKey);
    view.label.textContent = row.label;
    view.label.title = row.label;
    view.openBtn.textContent = t("dom.settings.rows.open");
    view.openBtn.dataset.layerTreeKey = row.key;
    view.openBtn.setAttribute(
      "aria-label",
      t("dom.settings.rows.openAria", { title: row.label }),
    );
    view.openBtn.title = t("dom.settings.rows.openAria", { title: row.label });
    if (view.gearBtn) {
      view.gearBtn.dataset.layerTreeKey = row.key;
      view.gearBtn.dataset.pipeId = row.id;
      view.gearBtn.setAttribute(
        "aria-label",
        t("dom.settings.rows.openPipeSettingsAria", { title: row.label }),
      );
      view.gearBtn.title = t("dom.settings.rows.openPipeSettingsTitle", { title: row.label });
    }
    if (view.closeBtn) {
      view.closeBtn.dataset.layerTreeKey = row.key;
      view.closeBtn.disabled = !row.closeable;
      view.closeBtn.setAttribute(
        "aria-label",
        t("dom.settings.rows.closeAria", { title: row.label }),
      );
      view.closeBtn.title = t("dom.settings.rows.closeTitle", { title: row.label });
    }

    const badges: HTMLElement[] = [];
    const addBadge = (className: string, text: string): void => {
      const span = document.createElement("span");
      span.className = `layer-badge ${className}`;
      span.textContent = text;
      badges.push(span);
    };
    if (row.activePath) addBadge("layer-badge-active", t("demo.layers.state.active"));
    if (row.hiddenPrefix) addBadge("layer-badge-hidden", t("dom.settings.rows.badgeHidden"));
    if (!row.closeable || !row.ungroupable) {
      addBadge("layer-badge-locked", t("dom.settings.rows.badgeProtected"));
    }
    if (row.hasChildren) {
      addBadge(
        "layer-badge-group-count",
        t("demo.layers.state.groupCount", { count: row.childCount }),
      );
    }

    if (row.kind === "stack" && view.eye && view.lock && view.follow && view.opacity) {
      const entry = stackRowActiveItem(doc, row.id);
      if (!entry) {
        view.eye.disabled = true;
        view.lock.disabled = true;
        view.follow.disabled = true;
        view.opacity.textContent = "—";
      } else {
        const { stack, item } = entry;
        const name = stackItemDisplayName(item);
        const visible = isStackItemVisible(item);
        const locked = resolveStackItemPointerEvents(item) === "none";
        const follow = resolveStackItemFollow(item);
        const pinned = !follow;
        const opacityPercent = opacityToPercent(resolveStackItemOpacity(item));
        view.eye.innerHTML = visible ? EYE_OPEN_SVG : EYE_OFF_SVG;
        view.eye.disabled = false;
        view.eye.dataset.stackId = stack.id;
        view.eye.dataset.stackItemId = item.id;
        view.eye.setAttribute("aria-pressed", String(visible));
        view.eye.setAttribute("aria-label", t("demo.layers.actions.childVisibility", { name }));
        view.eye.title = visible ? t("demo.layers.actions.hide") : t("demo.layers.actions.show");
        view.lock.innerHTML = locked ? LOCK_SVG : UNLOCK_SVG;
        view.lock.disabled = false;
        view.lock.dataset.stackId = stack.id;
        view.lock.dataset.stackItemId = item.id;
        view.lock.setAttribute("aria-pressed", String(locked));
        const lockLabel = locked
          ? t("demo.layers.actions.childUnlock", { name })
          : t("demo.layers.actions.childLock", { name });
        view.lock.setAttribute("aria-label", lockLabel);
        view.lock.title = lockLabel;
        view.follow.innerHTML = pinned ? PIN_FILLED_SVG : PIN_SVG;
        view.follow.disabled = false;
        view.follow.dataset.stackId = stack.id;
        view.follow.dataset.stackItemId = item.id;
        view.follow.setAttribute("aria-pressed", String(pinned));
        view.follow.classList.toggle("is-pinned", pinned);
        const followLabel = pinned
          ? t("demo.layers.actions.childUnpin", { name })
          : t("demo.layers.actions.childPin", { name });
        view.follow.setAttribute("aria-label", followLabel);
        view.follow.title = followLabel;
        view.opacity.textContent = `${opacityPercent}%`;
        view.opacity.title = t("dom.settings.layers.actions.opacity", { title: name });
      }
    }
    view.meta.replaceChildren(...badges);
  }

  function toggleTreeKey(key: string): void {
    if (treeState.expandedIds.has(key)) treeState.expandedIds.delete(key);
    else treeState.expandedIds.add(key);
    sync();
  }

  function focusTreeNode(row: LayoutTreeRow): void {
    const doc = docNow();
    let paneId: NodeId | null = null;
    if (row.kind === "pane") {
      paneId = row.id;
    } else if (row.kind === "stack-item") {
      if (!row.stackId) return;
      const stack = getStack(doc, row.stackId);
      const item = stack?.items.find((entry) => entry.id === row.id);
      if (item) paneId = firstPaneInSubtree(doc, item.nodeId);
    } else if (row.kind === "pipe" || row.kind === "stack") {
      paneId = firstPaneInSubtree(doc, row.id);
    }
    if (!paneId) return;
    const command: LayoutCommand = { type: "focus-pane", paneId };
    if (validateCommand(doc, command) !== null) return;
    const changed = host.commit(describeCommand(command), [command]);
    if (changed && row.layerId) host.revealLayer(row.layerId);
    sync();
  }

  function closeTreeNode(row: LayoutTreeRow): void {
    if (!row.closeable) return;
    if (row.kind !== "pipe" && row.kind !== "pane") return;
    const doc = docNow();
    const command: LayoutCommand =
      row.kind === "pane"
        ? { type: "remove-pane", paneId: row.id }
        : { type: "remove-pipe", pipeId: row.id };
    if (validateCommand(doc, command) !== null) return;
    host.commit(describeCommand(command), [command]);
    sync();
  }

  function stackRowItemTarget(
    target: HTMLElement,
  ): { stackId: NodeId; itemId: LayerId } | null {
    const stackId = target.dataset.stackId as NodeId | undefined;
    const itemId = target.dataset.stackItemId as LayerId | undefined;
    return stackId && itemId ? { stackId, itemId } : null;
  }

  function setThumbnail(view: RowView, doc: LayoutDoc, geometry: LayoutGeometry | null, layerId: LayerId): void {
    const blocks = layerThumbnailBlocks(geometry, layerId, 12);
    const activePaneId = doc.layers.find((layer) => layer.id === layerId)?.activePaneId ?? null;
    const key =
      (blocks.length === 0
        ? "empty"
        : blocks
            .map(
              (block) =>
                `${block.id}:${block.left.toFixed(1)},${block.top.toFixed(1)},${block.width.toFixed(1)},${block.height.toFixed(1)}`,
            )
            .join("|")) + `@${activePaneId ?? ""}`;
    if (view.thumbKey === key) return;
    view.thumbKey = key;
    if (blocks.length === 0) {
      const empty = document.createElement("span");
      empty.className = "layer-thumb-empty";
      empty.innerHTML = THUMB_EMPTY_SVG;
      view.thumb.replaceChildren(empty);
      return;
    }
    const fragment = document.createDocumentFragment();
    for (const block of blocks) {
      const node = document.createElement("span");
      node.className = "layer-thumb-block";
      node.dataset.thumbKind = block.kind;
      if (block.id === activePaneId) node.classList.add("is-active");
      node.style.left = `${block.left}%`;
      node.style.top = `${block.top}%`;
      node.style.width = `${block.width}%`;
      node.style.height = `${block.height}%`;
      fragment.append(node);
    }
    view.thumb.replaceChildren(fragment);
  }

  function metaBadges(state: LayerRowState, info: { open: boolean; kindLabel: string | null } | null): HTMLElement[] {
    const t = host.t;
    const badges: HTMLElement[] = [];
    const add = (className: string, text: string): void => {
      const span = document.createElement("span");
      span.className = `layer-badge ${className}`;
      span.textContent = text;
      badges.push(span);
    };
    add("layer-badge-z", `z${state.docIndex + 1}`);
    if (state.isGroup) {
      add("layer-badge-group", t("demo.layers.state.group"));
      add("layer-badge-group-count", t("demo.layers.state.groupCount", { count: state.childCount }));
    }
    if (state.window) add("layer-badge-window", t("demo.layers.state.window"));
    if (state.minimized) add("layer-badge-minimized", t("demo.layers.state.minimized"));
    if (state.maximized) add("layer-badge-maximized", t("demo.layers.state.maximized"));
    if (state.active) add("layer-badge-active", t("demo.layers.state.active"));
    if (state.hidden) add("layer-badge-hidden", t("demo.layers.state.hidden"));
    if (state.locked) add("layer-badge-locked", t("demo.layers.state.through"));
    if (!state.follow) add("layer-badge-pinned", t("demo.layers.state.pinned"));
    if (state.detached) {
      const kindText = info?.kindLabel ?? t("demo.layers.state.popoutFallback");
      add("layer-badge-detached", t("demo.layers.state.detached", { kind: kindText }));
    }
    add(
      state.opacityPercent < 100 ? "layer-badge-opacity is-set" : "layer-badge-opacity",
      `${state.opacityPercent}%`,
    );
    return badges;
  }

  function updateRow(
    view: RowView,
    state: LayerRowState,
    doc: LayoutDoc,
    geometry: LayoutGeometry | null,
  ): void {
    const t = host.t;
    const { id } = state;
    const info = host.surfaceInfo(id);
    const name = state.displayName;

    view.row.classList.toggle("is-selected", state.selected);
    view.row.classList.toggle("is-active", state.active);
    view.row.classList.toggle("is-hidden-id", state.hiddenId);
    if (state.hiddenId) view.row.dataset.layerHiddenId = "true";
    else delete view.row.dataset.layerHiddenId;
    view.row.classList.toggle("is-hidden", state.hidden);
    view.row.classList.toggle("is-locked", state.locked);
    view.row.classList.toggle("is-pinned", !state.follow);
    view.row.classList.toggle("is-move-linked", state.draggable);
    view.row.classList.toggle("is-detached", state.detached);
    view.row.classList.toggle("is-window", Boolean(state.window));
    view.row.classList.toggle("is-minimized", state.minimized);
    view.row.classList.toggle("is-maximized", state.maximized);
    view.row.classList.toggle("is-group", state.isGroup);
    const layerTreeKey = `layer:${id}`;
    const groupExpanded = treeState.expandedIds.has(layerTreeKey);
    view.row.classList.toggle("is-group-collapsed", state.isGroup && !groupExpanded);
    view.row.classList.toggle("is-tree-collapsed", !groupExpanded);
    view.row.classList.toggle("is-renaming", renamingId === id);
    view.row.dataset.selected = state.selected ? "true" : "false";
    view.row.dataset.active = state.active ? "true" : "false";
    view.row.dataset.locked = state.locked ? "true" : "false";
    view.row.dataset.layerFollow = state.follow ? "true" : "false";
    view.row.dataset.draggable = state.draggable ? "true" : "false";
    view.row.dataset.hidden = state.hidden ? "true" : "false";
    view.row.dataset.detached = state.detached ? "true" : "false";
    view.row.dataset.treeHasChildren = "true";
    view.row.classList.toggle("is-tree-collapsed", !groupExpanded);
    view.groupToggle.hidden = false;
    view.groupToggle.dataset.layerTreeToggle = layerTreeKey;
    view.groupToggle.textContent = groupExpanded ? "▾" : "▸";
    view.groupToggle.setAttribute("aria-expanded", String(groupExpanded));
    const toggleLabel = groupExpanded
      ? t("demo.layers.actions.collapseGroup", { name })
      : t("demo.layers.actions.expandGroup", { name });
    view.groupToggle.setAttribute("aria-label", toggleLabel);
    view.groupToggle.title = toggleLabel;
    if (state.isGroup) {
      view.row.dataset.layerGroup = "true";
      view.row.dataset.groupExpanded = groupExpanded ? "true" : "false";
      view.groupIcon.hidden = false;
    } else {
      delete view.row.dataset.layerGroup;
      delete view.row.dataset.groupExpanded;
      view.groupIcon.hidden = true;
    }
    if (state.window) {
      view.row.dataset.window = "true";
      view.row.dataset.windowState = state.minimized
        ? "minimized"
        : state.maximized
          ? "maximized"
          : "normal";
    } else {
      delete view.row.dataset.window;
      delete view.row.dataset.windowState;
    }

    view.eye.innerHTML = state.visible ? EYE_OPEN_SVG : EYE_OFF_SVG;
    view.eye.setAttribute("aria-pressed", String(state.visible));
    view.eye.setAttribute("aria-label", t("demo.layers.actions.visibility", { name }));
    view.eye.disabled = !state.canToggleVisibility;
    view.eye.title = !state.canToggleVisibility
      ? t("demo.layers.errors.cannotHideLast")
      : state.visible
        ? t("demo.layers.actions.hide")
        : t("demo.layers.actions.show");

    view.lock.innerHTML = state.locked ? LOCK_SVG : UNLOCK_SVG;
    view.lock.setAttribute("aria-pressed", String(state.locked));
    view.lock.setAttribute("aria-label", state.locked
      ? t("demo.layers.actions.unlock", { name })
      : t("demo.layers.actions.lock", { name }));
    view.lock.disabled = !state.canToggleLock;
    view.lock.title = !state.canToggleLock
      ? state.detached
        ? t("demo.layers.errors.lockDetached")
        : t("demo.layers.errors.cannotLockLast")
      : state.locked
        ? t("demo.layers.actions.unlock", { name })
        : t("demo.layers.actions.lock", { name });

    const pinned = !state.follow;
    view.follow.innerHTML = pinned ? PIN_FILLED_SVG : PIN_SVG;
    view.follow.setAttribute("aria-pressed", String(pinned));
    view.follow.dataset.layerFollow = state.follow ? "true" : "false";
    view.follow.classList.toggle("is-pinned", pinned);
    view.follow.disabled = state.detached;
    const followLabel = state.detached
      ? t("demo.layers.actions.pinDisabled")
      : pinned
        ? t("demo.layers.actions.unpin", { name })
        : t("demo.layers.actions.pin", { name });
    view.follow.setAttribute("aria-label", followLabel);
    view.follow.title = followLabel;

    const canLink = !state.detached && !state.maximized && !state.minimized;
    view.dragLink.innerHTML = MOVE_SVG;
    view.dragLink.setAttribute("aria-pressed", String(state.draggable));
    view.dragLink.classList.toggle("is-active", state.draggable);
    view.dragLink.disabled = !canLink;
    const dragLinkLabel = !canLink
      ? t("demo.layers.actions.linkMoveDisabled")
      : state.draggable
        ? t("demo.layers.actions.unlinkMove", { name })
        : t("demo.layers.actions.linkMove", { name });
    view.dragLink.setAttribute("aria-label", dragLinkLabel);
    view.dragLink.title = dragLinkLabel;

    view.thumb.title = t("demo.layers.actions.drag", { name });
    setThumbnail(view, doc, geometry, id);

    // Name slot: keep the inline rename input untouched while editing.
    if (renamingId === id && renameInput) {
      if (view.nameSlot.firstElementChild !== renameInput) {
        view.nameSlot.replaceChildren(renameInput);
      }
    } else if (view.nameSlot.firstElementChild !== view.select) {
      view.nameSlot.replaceChildren(view.select);
    }
    view.select.textContent = name;
    view.select.title = name;
    view.select.setAttribute("aria-label", t("demo.layers.actions.select", { name }));
    view.select.setAttribute("aria-pressed", String(state.selected));
    view.select.tabIndex = state.selected ? 0 : -1;

    view.meta.replaceChildren(...metaBadges(state, info));
  }

  function applyProperties(states: LayerRowState[]): void {
    const t = host.t;
    const state = states.find((item) => item.id === selectedLayerId) ?? null;
    if (!state) {
      propsName.textContent = t("demo.layers.selectedNone");
      propsMeta.textContent = "";
      slider.disabled = true;
      numberInput.disabled = true;
      resetBtn.disabled = true;
      slider.removeAttribute("aria-valuetext");
      return;
    }
    const info = host.surfaceInfo(state.id);
    const detachedHint = state.detached ? t("demo.layers.detachedOpacityHint") : "";
    propsName.textContent = state.displayName;
    propsMeta.textContent = [
      ...(state.window ? [t("demo.layers.state.window")] : []),
      ...(state.minimized ? [t("demo.layers.state.minimized")] : []),
      ...(state.maximized ? [t("demo.layers.state.maximized")] : []),
      ...(state.active ? [t("demo.layers.state.active")] : []),
      ...(state.hidden ? [t("demo.layers.state.hidden")] : []),
      ...(state.locked ? [t("demo.layers.state.through")] : []),
      ...(!state.follow ? [t("demo.layers.state.pinned")] : []),
      ...(state.detached
        ? [
            t("demo.layers.state.detached", {
              kind: info?.kindLabel ?? t("demo.layers.state.popoutFallback"),
            }),
          ]
        : []),
      `${state.opacityPercent}%`,
    ].join(" · ");
    props.dataset.selectedLayerId = state.id;
    props.dataset.detached = state.detached ? "true" : "false";
    slider.disabled = false;
    numberInput.disabled = false;
    slider.setAttribute("aria-label", t("demo.layers.opacityAria", { name: state.displayName }));
    numberInput.setAttribute("aria-label", t("demo.layers.opacityAria", { name: state.displayName }));
    slider.title = detachedHint;
    numberInput.title = detachedHint;
    opacityLabel.title = detachedHint;
    if (!opacityDragging) {
      updateOpacityReadout(state.opacityPercent);
      if (document.activeElement !== numberInput || !numberDirty) {
        numberInput.value = String(state.opacityPercent);
        numberInput.removeAttribute("aria-invalid");
        numberDirty = false;
      }
    } else {
      slider.setAttribute("aria-valuetext", `${parseOpacityPercent(slider.value) ?? state.opacityPercent}%`);
    }
    resetBtn.disabled = state.opacityPercent >= 100;
  }

  function groupTargetLayerIds(doc: LayoutDoc): { layerIds: LayerId[]; fromLinked: boolean } {
    const linked = (host.getMoveLinkedLayers?.() ?? []).filter((id) => {
      const layer = doc.layers.find((item) => item.id === id);
      return Boolean(layer && !layer.detached);
    });
    if (linked.length > 0) return { layerIds: linked, fromLinked: true };
    if (selectedLayerId) {
      const selected = doc.layers.find((item) => item.id === selectedLayerId);
      if (selected && !selected.detached) return { layerIds: [selected.id], fromLinked: false };
    }
    return { layerIds: [], fromLinked: false };
  }

  function applyFooter(states: LayerRowState[]): void {
    const t = host.t;
    const doc = docNow();
    const selected = states.find((item) => item.id === selectedLayerId) ?? null;
    const info = selected ? host.surfaceInfo(selected.id) : null;
    const detachedOpen = Boolean(selected?.detached && info?.open);
    const deleteAllowed = Boolean(selected && selected.canRemove && !detachedOpen);
    const groupTarget = groupTargetLayerIds(doc);
    const canGroup =
      groupTarget.layerIds.length > 0 &&
      planGroupLayers(doc, groupTarget.layerIds) !== null;
    const canUngroup = Boolean(
      selected && selected.isGroup && planUngroupLayer(doc, selected.id) !== null,
    );
    duplicateBtn.button.disabled = !selected || selected.isGroup;
    deleteBtn.button.disabled = !deleteAllowed;
    groupBtn.button.disabled = !canGroup;
    ungroupBtn.button.disabled = !canUngroup;
    newBtn.button.disabled = false;
    const anyLive = doc.layers.some(isLayerLive);
    fitBtn.button.disabled = !anyLive;
    duplicateBtn.button.title = selected
      ? t("demo.layers.duplicate")
      : t("demo.layers.selectedNone");
    deleteBtn.button.title = !selected
      ? t("demo.layers.selectedNone")
      : detachedOpen
        ? t("demo.layers.errors.deleteDetachedBlocked")
        : !selected.canRemove
          ? t("demo.layers.errors.cannotDeleteLast")
          : t("demo.layers.delete");
    groupBtn.button.title = t("demo.layers.groupTitle");
    ungroupBtn.button.title = t("demo.layers.ungroupTitle");
    fitBtn.button.title = t("demo.layers.fitTitle");
    newBtn.button.title = t("demo.layers.new");
    const linkedCount = states.filter((item) => item.draggable).length;
    linkedBar.hidden = linkedCount === 0;
    if (linkedCount > 0) {
      linkedText.textContent = t("demo.layers.linkedBar.count", { count: linkedCount });
      clearLinkedBtn.textContent = t("demo.layers.linkedBar.clear");
      clearLinkedBtn.setAttribute("aria-label", t("demo.layers.linkedBar.clearAria"));
      clearLinkedBtn.title = t("demo.layers.linkedBar.clearAria");
    }
  }

  function captureFocus(): FocusDescriptor | null {
    if (!open) return null;
    const active = document.activeElement;
    if (!(active instanceof HTMLElement) || !container.contains(active)) return null;
    if (active.classList.contains("layer-rename-input")) return null;
    if (active === closeBtn) return { kind: "close" };
    if (active === slider) return { kind: "opacity", action: "slider" };
    if (active === numberInput) return { kind: "opacity", action: "number" };
    if (active === resetBtn) return { kind: "opacity", action: "reset" };
    const rowEl = active.closest<HTMLElement>(".layer-row");
    if (rowEl?.classList.contains("is-stack-child") && rowEl.dataset.stackId && rowEl.dataset.stackItemId) {
      const childKey = `${rowEl.dataset.stackId}:${rowEl.dataset.stackItemId}`;
      const action = active.dataset.stackItemAction ?? "name";
      return { kind: "child-row", childKey, action };
    }
    if (rowEl?.dataset.layerId) {
      const action = active.dataset.layerAction ?? "select";
      return { kind: "row", rowId: rowEl.dataset.layerId, action };
    }
    const treeEl = active.closest<HTMLElement>(".layer-tree-row:not(.is-stack-child)");
    if (treeEl?.dataset.treeKey) {
      const action = active.dataset.layerTreeAction ?? "focus";
      return { kind: "tree-row", treeKey: treeEl.dataset.treeKey, action };
    }
    const panelAction = active.dataset.panelAction;
    if (panelAction) return { kind: "panel-action", action: panelAction };
    const action = active.dataset.layerAction;
    if (action) return { kind: "panel", action };
    return null;
  }

  function restoreFocus(descriptor: FocusDescriptor | null): void {
    if (!descriptor || !open) return;
    const activeNow = document.activeElement;
    if (
      activeNow instanceof HTMLElement &&
      container.contains(activeNow) &&
      activeNow !== document.body
    ) {
      return;
    }
    if (descriptor.kind === "close") {
      closeBtn.focus({ preventScroll: true });
      return;
    }
    if (descriptor.kind === "opacity") {
      if (descriptor.action === "slider") slider.focus({ preventScroll: true });
      else if (descriptor.action === "number") numberInput.focus({ preventScroll: true });
      else resetBtn.focus({ preventScroll: true });
      return;
    }
    if (descriptor.kind === "child-row" && descriptor.childKey) {
      const childView = childRows.get(descriptor.childKey);
      if (childView) {
        const target =
          descriptor.action === "toggle-visible"
            ? childView.eye
            : descriptor.action === "toggle-lock"
              ? childView.lock
              : descriptor.action === "toggle-follow"
                ? childView.follow
                : childView.nameBtn;
        target.focus({ preventScroll: true });
        return;
      }
    }
    if (descriptor.kind === "row" && descriptor.rowId) {
      const view = rows.get(descriptor.rowId);
      if (view) {
        const target =
          descriptor.action === "visibility"
            ? view.eye
            : descriptor.action === "lock"
              ? view.lock
              : descriptor.action === "toggle-follow"
                ? view.follow
                : descriptor.action === "toggle-draggable"
                  ? view.dragLink
                  : descriptor.action === "toggle-group-expand"
                    ? view.groupToggle
                    : view.select;
        if (!target.hidden) {
          target.focus({ preventScroll: true });
          return;
        }
      }
    }
    if (descriptor.kind === "tree-row" && descriptor.treeKey) {
      const view = treeRows.get(descriptor.treeKey);
      if (view) {
        const target =
          descriptor.action === "close-node"
            ? view.closeBtn
            : descriptor.action === "open-pipe-settings"
              ? view.gearBtn
              : descriptor.action === "stack-toggle-visible"
                ? view.eye
                : descriptor.action === "stack-toggle-lock"
                  ? view.lock
                  : descriptor.action === "stack-toggle-follow"
                    ? view.follow
                    : view.openBtn;
        if (target && !target.hidden && !target.disabled) {
          target.focus({ preventScroll: true });
          return;
        }
      }
    }
    if (descriptor.kind === "panel-action" && descriptor.action) {
      const target = container.querySelector<HTMLElement>(
        `[data-panel-action="${descriptor.action}"]`,
      );
      if (target && !(target instanceof HTMLButtonElement && target.disabled)) {
        target.focus({ preventScroll: true });
        return;
      }
    }
    if (descriptor.kind === "panel" && descriptor.action) {
      const target = container.querySelector<HTMLElement>(
        `[data-layer-action="${descriptor.action}"]`,
      );
      if (target && !(target instanceof HTMLButtonElement && target.disabled)) {
        target.focus({ preventScroll: true });
        return;
      }
    }
    focusSelectedRow();
  }

  function syncOnce(): void {
    const doc = docNow();
    const geometry = host.getGeometry();
    const activeRootLayer = activeLayer(doc);
    const rootNode = activeRootLayer ? doc.nodes[activeRootLayer.rootId] : undefined;
    container.dataset.stripPosition =
      rootNode && rootNode.kind === "pipe"
        ? resolvePipeTraits(doc, rootNode.id).stripPosition
        : "bottom";
    const hostSyncHidden = host.getSyncHidden?.();
    if (hostSyncHidden !== undefined) syncHidden = hostSyncHidden;
    showHiddenCheck.checked = showHidden;
    syncHiddenCheck.checked = syncHidden;
    applyStaticLabels();

    // Resolve/runtime-follow selection.
    const visual = visualLayers(doc, showHidden);
    const listed = (id: LayerId): boolean => visual.some((layer) => layer.id === id);
    if (selectedLayerId) {
      const idx = visual.findIndex((layer) => layer.id === selectedLayerId);
      if (idx >= 0) lastSelectedVisualIndex = idx;
    }
    if (!userSelected) {
      const activeLayer = doc.layers.find((layer) => layer.id === doc.activeLayerId);
      selectedLayerId =
        activeLayer && listed(activeLayer.id)
          ? activeLayer.id
          : resolveSelectedLayerId(doc, null, lastSelectedVisualIndex, showHidden);
    } else if (!selectedLayerId || !listed(selectedLayerId)) {
      selectedLayerId = resolveSelectedLayerId(doc, null, lastSelectedVisualIndex, showHidden);
      userSelected = false;
    }
    if (selectedLayerId) {
      const idx = visual.findIndex((layer) => layer.id === selectedLayerId);
      if (idx >= 0) lastSelectedVisualIndex = idx;
    }
    if (renamingId && !doc.layers.some((layer) => layer.id === renamingId)) {
      renamingId = null;
      renameInput = null;
    }
    if (renamingChild) {
      const stack = getStack(doc, renamingChild.stackId);
      const item = stack?.items.find((entry) => entry.id === renamingChild!.itemId);
      if (
        !item ||
        (!showHidden && (isHiddenId(item.id) || isHiddenId(item.nodeId)))
      ) {
        renamingChild = null;
        renameChildInput = null;
      }
    }
    // Prune stale expanded tree keys and auto-expand group layers once.
    for (const key of [...treeState.expandedIds]) {
      if (key.startsWith("layer:")) {
        const id = key.slice("layer:".length);
        if (!doc.layers.some((layer) => layer.id === id)) treeState.expandedIds.delete(key);
      } else if (key.startsWith("node:")) {
        const id = key.slice("node:".length);
        if (!doc.nodes[id]) treeState.expandedIds.delete(key);
      } else if (key.startsWith("stack-item:")) {
        const [, stackId, itemId] = key.split(":");
        const stack = stackId ? getStack(doc, stackId) : null;
        if (!stack?.items.some((item) => item.id === itemId)) treeState.expandedIds.delete(key);
      }
    }
    for (const layer of doc.layers) {
      if (collapsedLayerIds.has(layer.id)) continue;
      const root = doc.nodes[layer.rootId];
      if (root?.kind !== "stack") continue;
      const layerKey = `layer:${layer.id}`;
      if (!treeState.expandedIds.has(layerKey)) {
        treeState.expandedIds.add(layerKey);
        treeState.expandedIds.add(`node:${root.id}`);
      }
    }
    if (opacityPreview.active && opacityPreview.layerId !== selectedLayerId) {
      cleanupOpacityPreview(true);
    }

    const focus = captureFocus();
    const savedScroll = list.scrollTop;
    const states = visualState(doc, selectedLayerId);
    const stateById = new Map(states.map((state) => [state.id, state]));

    const query = treeState.query.trim();
    const searching =
      query.length > 0 &&
      (searchSnapshot.pending || searchSnapshot.query !== treeState.query);
    const matchedRows =
      query.length > 0 && searchSnapshot.query === treeState.query
        ? searchSnapshot.result?.matches ?? []
        : [];
    const page =
      query.length > 0
        ? { rows: matchedRows, hasMore: false }
        : collectGlobalLayersTreePage(doc, treeState, {
            showHidden,
            activePaneId:
              doc.layers.find((layer) => layer.id === doc.activeLayerId)?.activePaneId ?? null,
          });
    if (searchInput.value !== treeState.query && document.activeElement !== searchInput) {
      searchInput.value = treeState.query;
    }
    searchStatus.hidden = query.length === 0;
    searchStatus.textContent =
      query.length > 0
        ? searching
          ? host.t("dom.settings.tree.searching")
          : searchSnapshot.result?.truncated
            ? host.t("dom.settings.tree.searchTruncated", { count: page.rows.length })
            : host.t("dom.settings.tree.resultCount", { count: page.rows.length })
        : "";

    // Remove rows whose layers disappeared.
    for (const [id, view] of rows) {
      if (stateById.has(id)) continue;
      view.row.remove();
      rows.delete(id);
    }

    // Render the unified lazy tree in visual top→bottom order.
    const orderedRowEls: HTMLElement[] = [];
    const activeChildKeys = new Set<string>();
    const activeTreeKeys = new Set<string>();
    currentTreeRows.clear();
    for (const row of page.rows) currentTreeRows.set(row.key, row);
    for (const row of page.rows) {
      if (row.kind === "layer") {
        const state = stateById.get(row.id as LayerId);
        if (!state) continue;
        const view = rows.get(state.id) ?? createRowView(state.id);
        updateRow(view, state, doc, geometry);
        orderedRowEls.push(view.row);
        continue;
      }
      if (row.kind === "stack-item") {
        if (!row.stackId) continue;
        const stack = getStack(doc, row.stackId);
        const item = stack?.items.find((entry) => entry.id === row.id);
        if (!stack || !item) continue;
        const key = `${row.stackId}:${row.id}`;
        activeChildKeys.add(key);
        const childView = childRows.get(key) ?? createChildRowView(row.stackId, row.id as LayerId);
        const docIndex = stack.items.findIndex((entry) => entry.id === item.id);
        updateChildRow(
          childView,
          doc,
          (row.layerId ?? "") as LayerId,
          item,
          docIndex >= 0 ? docIndex : 0,
          row.depth,
          row,
        );
        orderedRowEls.push(childView.row);
        continue;
      }
      activeTreeKeys.add(row.key);
      const treeView =
        treeRows.get(row.key) ?? createTreeRowView(row.kind, row.key);
      updateTreeRow(treeView, row, doc);
      orderedRowEls.push(treeView.row);
    }

    for (const [key, childView] of childRows) {
      if (activeChildKeys.has(key)) continue;
      childView.row.remove();
      childRows.delete(key);
    }
    for (const [key, treeView] of treeRows) {
      if (activeTreeKeys.has(key)) continue;
      treeView.row.remove();
      treeRows.delete(key);
    }

    // Reorder row DOM only when it differs; avoids unnecessary blur.
    const rowSelector = ":scope > .layer-row, :scope > .layer-tree-row";
    const currentRows = Array.from(list.querySelectorAll<HTMLElement>(rowSelector));
    if (
      currentRows.length !== orderedRowEls.length ||
      currentRows.some((el, index) => el !== orderedRowEls[index])
    ) {
      for (let index = 0; index < orderedRowEls.length; index += 1) {
        const desired = orderedRowEls[index]!;
        const reference =
          Array.from(list.querySelectorAll<HTMLElement>(rowSelector))[index] ?? emptyEl;
        if (desired !== reference) list.insertBefore(desired, reference);
      }
    }
    emptyEl.hidden = page.rows.length > 0;
    emptyEl.textContent =
      query.length > 0
        ? host.t("dom.settings.tree.noMatches")
        : host.t("demo.layers.empty");
    const showMore = query.length === 0 && page.hasMore;
    loadMoreBtn.hidden = !showMore;
    loadMoreBtn.textContent = host.t("dom.settings.tree.loadMore");
    loadMoreBtn.setAttribute("aria-label", host.t("dom.settings.tree.loadMore"));
    if (showMore) {
      if (loadMoreBtn.parentElement !== list) list.appendChild(loadMoreBtn);
    } else {
      loadMoreBtn.remove();
    }
    const count = states.length;
    countEl.textContent = host.t("demo.layers.count", { count });
    countEl.setAttribute("aria-label", host.t("demo.layers.countAria", { count }));

    applyProperties(states);
    applyFooter(states);
    if (list.scrollTop !== savedScroll) list.scrollTop = savedScroll;
    restoreFocus(focus);
  }

  function sync(): void {
    if (syncing) {
      syncAgain = true;
      return;
    }
    syncing = true;
    try {
      do {
        syncAgain = false;
        syncOnce();
      } while (syncAgain);
    } finally {
      syncing = false;
    }
  }

  function focusSelectButton(
    layerId: LayerId | null = selectedLayerId,
    options: { preventScroll?: boolean } = {},
  ): void {
    if (!layerId) return;
    const view = rows.get(layerId);
    if (!view) return;
    view.select.focus({ preventScroll: options.preventScroll === true });
  }

  function focusSelectedRow(options: { preventScroll?: boolean } = {}): void {
    focusSelectButton(selectedLayerId, options);
  }

  function selectLayer(
    layerId: LayerId,
    options: { activate: boolean; focusRow: boolean },
  ): void {
    const doc = docNow();
    const state = visualState(doc, layerId).find((item) => item.id === layerId);
    if (!state) return;
    selectedLayerId = layerId;
    userSelected = true;
    let activated = false;
    if (options.activate && state.canActivate) {
      activated = host.activateLayer(layerId);
    }
    sync();
    if (options.focusRow) focusSelectButton(layerId);
    if (options.activate) {
      if (activated) announce(host.t("demo.layers.live.activated", { name: state.displayName }));
      else if (state.canActivate) {
        announce(host.t("demo.layers.live.selected", { name: state.displayName }));
      } else {
        announce(
          host.t("demo.layers.live.selectedInactive", { name: state.displayName }),
        );
      }
    } else {
      announce(host.t("demo.layers.live.selected", { name: state.displayName }));
    }
  }

  function selectVisualOffset(delta: number): void {
    const doc = docNow();
    const visual = visualLayers(doc, showHidden);
    if (visual.length === 0) return;
    const currentIndex = selectedLayerId
      ? visual.findIndex((layer) => layer.id === selectedLayerId)
      : 0;
    const nextIndex = Math.max(0, Math.min(visual.length - 1, (currentIndex < 0 ? 0 : currentIndex) + delta));
    const target = visual[nextIndex];
    if (!target) return;
    if (target.id === selectedLayerId) {
      focusSelectButton(target.id);
      return;
    }
    selectLayer(target.id, { activate: false, focusRow: true });
  }

  function selectVisualIndex(index: number): void {
    const doc = docNow();
    const visual = visualLayers(doc, showHidden);
    if (visual.length === 0) return;
    const target = visual[Math.max(0, Math.min(visual.length - 1, Math.trunc(index)))];
    if (!target) return;
    if (target.id === selectedLayerId) {
      focusSelectButton(target.id);
      return;
    }
    selectLayer(target.id, { activate: false, focusRow: true });
  }

  function toggleVisibility(layerId: LayerId): void {
    const doc = docNow();
    const state = visualState(doc, layerId).find((item) => item.id === layerId);
    if (!state) return;
    if (!state.canToggleVisibility) {
      const message = host.t("demo.layers.errors.cannotHideLast");
      announce(message);
      host.notify(message, "warn");
      return;
    }
    const nextVisible = !state.visible;
    const command: LayoutCommand = {
      type: "set-layer-visible",
      layerId,
      visible: nextVisible,
    };
    const changed = host.commit(describeCommand(command), [command]);
    if (changed) {
      announce(
        nextVisible
          ? host.t("demo.layers.live.shown", { name: state.displayName })
          : host.t("demo.layers.live.hidden", { name: state.displayName }),
      );
    }
    sync();
  }

  function toggleLock(layerId: LayerId): void {
    const doc = docNow();
    const state = visualState(doc, layerId).find((item) => item.id === layerId);
    if (!state) return;
    if (!state.canToggleLock) {
      const message = state.detached
        ? host.t("demo.layers.errors.lockDetached")
        : host.t("demo.layers.errors.cannotLockLast");
      announce(message);
      host.notify(message, "warn");
      return;
    }
    const nextPointerEvents = state.locked ? "auto" : "none";
    const command: LayoutCommand = {
      type: "set-layer-pointer-events",
      layerId,
      pointerEvents: nextPointerEvents,
    };
    const changed = host.commit(describeCommand(command), [command]);
    if (changed) {
      announce(
        nextPointerEvents === "none"
          ? host.t("demo.layers.live.locked", { name: state.displayName })
          : host.t("demo.layers.live.unlocked", { name: state.displayName }),
      );
    }
    sync();
  }

  function toggleFollow(layerId: LayerId): void {
    const doc = docNow();
    const state = visualState(doc, layerId).find((item) => item.id === layerId);
    if (!state || state.detached) return;
    const nextFollow = !state.follow;
    const command: LayoutCommand = {
      type: "set-layer-follow",
      layerId,
      follow: nextFollow,
    };
    const changed = host.commit(describeCommand(command), [command]);
    if (changed) {
      announce(
        nextFollow
          ? host.t("demo.layers.live.unpinned", { name: state.displayName })
          : host.t("demo.layers.live.pinned", { name: state.displayName }),
      );
    }
    sync();
  }

  function toggleDraggable(layerId: LayerId): void {
    const doc = docNow();
    const state = visualState(doc, layerId).find((item) => item.id === layerId);
    if (!state || state.detached || state.maximized || state.minimized) return;
    const current = new Set(host.getMoveLinkedLayers?.() ?? []);
    const nextLinked = !current.has(layerId);
    if (nextLinked) current.add(layerId);
    else current.delete(layerId);
    host.setMoveLinkedLayers?.([...current]);
    announce(
      nextLinked
        ? host.t("demo.layers.live.linkedMove", { name: state.displayName })
        : host.t("demo.layers.live.unlinkedMove", { name: state.displayName }),
    );
    sync();
  }

  function clearDraggable(): void {
    host.setMoveLinkedLayers?.([]);
    announce(host.t("demo.layers.live.clearedLinkedMove"));
    sync();
  }

  function toggleGroupExpand(layerId: LayerId): void {
    const doc = docNow();
    const layer = doc.layers.find((item) => item.id === layerId);
    if (!layer) return;
    const key = `layer:${layerId}`;
    const willExpand = !treeState.expandedIds.has(key);
    if (willExpand) {
      treeState.expandedIds.add(key);
      collapsedLayerIds.delete(layerId);
    } else {
      treeState.expandedIds.delete(key);
      collapsedLayerIds.add(layerId);
    }
    const name = layerDisplayName(layer);
    sync();
    announce(
      willExpand
        ? host.t("demo.layers.live.groupExpanded", { name })
        : host.t("demo.layers.live.groupCollapsed", { name }),
    );
  }

  function groupLayersAction(): void {
    const doc = docNow();
    const { layerIds, fromLinked } = groupTargetLayerIds(doc);
    const command = planGroupLayers(doc, layerIds);
    if (!command) return;
    const changed = host.commit(describeCommand(command), [command]);
    if (!changed) return;
    if (fromLinked) host.setMoveLinkedLayers?.([]);
    const createdGroup = docNow().layers.find((item) => item.id === command.groupLayerId);
    collapsedLayerIds.delete(command.groupLayerId);
    treeState.expandedIds.add(`layer:${command.groupLayerId}`);
    if (createdGroup) treeState.expandedIds.add(`node:${createdGroup.rootId}`);
    treeState.expandedIds.add(`node:${command.stackId}`);
    selectedLayerId = command.groupLayerId;
    userSelected = true;
    sync();
    const created = docNow().layers.find((item) => item.id === command.groupLayerId);
    announce(
      host.t("demo.layers.live.grouped", {
        name: created ? layerDisplayName(created) : command.groupLayerId,
      }),
    );
    focusSelectButton(command.groupLayerId);
  }

  function ungroupLayerAction(): void {
    const layerId = selectedLayerId;
    if (!layerId) return;
    const doc = docNow();
    const layer = doc.layers.find((item) => item.id === layerId);
    const command = planUngroupLayer(doc, layerId);
    if (!layer || !command) return;
    const name = layerDisplayName(layer);
    const changed = host.commit(describeCommand(command), [command]);
    if (!changed) return;
    treeState.expandedIds.delete(`layer:${layerId}`);
    treeState.expandedIds.delete(`node:${layer.rootId}`);
    selectedLayerId = null;
    userSelected = false;
    sync();
    announce(host.t("demo.layers.live.ungrouped", { name }));
    focusSelectedRow();
  }

  function commitStackItemPatch(
    stackId: NodeId,
    itemId: LayerId,
    patch: StackItemPatch,
  ): boolean {
    const command: LayoutCommand = {
      type: "set-stack-item",
      stackId,
      itemId,
      patch,
    };
    return host.commit(describeCommand(command), [command]);
  }

  function toggleStackItemVisible(stackId: NodeId, itemId: LayerId): void {
    const stack = getStack(docNow(), stackId);
    const item = stack?.items.find((entry) => entry.id === itemId);
    if (!item) return;
    const nextVisible = !isStackItemVisible(item);
    const name = stackItemDisplayName(item);
    if (commitStackItemPatch(stackId, itemId, { visible: nextVisible })) {
      announce(
        nextVisible
          ? host.t("demo.layers.live.shown", { name })
          : host.t("demo.layers.live.hidden", { name }),
      );
    }
    sync();
  }

  function toggleStackItemLock(stackId: NodeId, itemId: LayerId): void {
    const stack = getStack(docNow(), stackId);
    const item = stack?.items.find((entry) => entry.id === itemId);
    if (!item) return;
    const nextPointerEvents =
      resolveStackItemPointerEvents(item) === "none" ? "auto" : "none";
    const name = stackItemDisplayName(item);
    if (commitStackItemPatch(stackId, itemId, { pointerEvents: nextPointerEvents })) {
      announce(
        nextPointerEvents === "none"
          ? host.t("demo.layers.live.locked", { name })
          : host.t("demo.layers.live.unlocked", { name }),
      );
    }
    sync();
  }

  function toggleStackItemFollow(stackId: NodeId, itemId: LayerId): void {
    const stack = getStack(docNow(), stackId);
    const item = stack?.items.find((entry) => entry.id === itemId);
    if (!item) return;
    const nextFollow = !resolveStackItemFollow(item);
    const name = stackItemDisplayName(item);
    if (commitStackItemPatch(stackId, itemId, { follow: nextFollow })) {
      announce(
        nextFollow
          ? host.t("demo.layers.live.unpinned", { name })
          : host.t("demo.layers.live.pinned", { name }),
      );
    }
    sync();
  }

  function restoreChildNameSlot(key: string): void {
    const view = childRows.get(key);
    if (!view) return;
    view.row.classList.remove("is-renaming");
    if (view.nameSlot.firstElementChild !== view.nameBtn) {
      view.nameSlot.replaceChildren(view.nameBtn);
    }
  }

  function startChildRename(stackId: NodeId, itemId: LayerId): void {
    const stack = getStack(docNow(), stackId);
    const item = stack?.items.find((entry) => entry.id === itemId);
    const key = `${stackId}:${itemId}`;
    const view = childRows.get(key);
    if (!item || !view) return;
    if (renamingId) cancelRename(renamingId, false);
    if (renamingChild && renamingChild.key !== key) {
      commitChildRename(renamingChild.stackId, renamingChild.itemId, renameChildInput?.value ?? "", false);
    }
    const input = document.createElement("input");
    input.type = "text";
    input.className = "layer-rename-input";
    input.spellcheck = false;
    const display = stackItemDisplayName(item);
    input.value = display;
    input.placeholder = item.id;
    input.setAttribute("aria-label", host.t("demo.layers.renameInputAria", { name: display }));
    input.title = host.t("demo.layers.rename");
    input.addEventListener("keydown", (event) => {
      event.stopPropagation();
      if (event.key === "Enter") {
        event.preventDefault();
        commitChildRename(stackId, itemId, input.value, true);
      } else if (event.key === "Escape") {
        event.preventDefault();
        cancelChildRename(key, true);
      }
    });
    input.addEventListener("blur", () => {
      if (renamingChild?.key === key && renameChildInput === input) {
        commitChildRename(stackId, itemId, input.value, false);
      }
    });
    renamingChild = { stackId, itemId, key };
    renameChildInput = input;
    view.nameSlot.replaceChildren(input);
    view.row.classList.add("is-renaming");
    input.focus();
    input.select();
  }

  function commitChildRename(
    stackId: NodeId,
    itemId: LayerId,
    raw: string,
    restoreFocusToName: boolean,
  ): void {
    const key = `${stackId}:${itemId}`;
    if (renamingChild?.key !== key) return;
    const stack = getStack(docNow(), stackId);
    const item = stack?.items.find((entry) => entry.id === itemId);
    const input = renameChildInput;
    let nextName = normalizeLayerNameInput(raw);
    if (item && item.name === undefined && nextName === item.id) nextName = null;
    const oldName = item?.name ?? null;
    renamingChild = null;
    renameChildInput = null;
    if (input) input.onblur = null;
    restoreChildNameSlot(key);
    if (!item) {
      sync();
      return;
    }
    const changed =
      nextName !== oldName ? commitStackItemPatch(stackId, itemId, { name: nextName }) : false;
    sync();
    if (changed || nextName !== oldName) {
      if (nextName === null) announce(host.t("demo.layers.live.renameCleared"));
      else announce(host.t("demo.layers.live.renamed", { name: nextName }));
    }
    if (restoreFocusToName) {
      childRows.get(key)?.nameBtn.focus();
    }
  }

  function cancelChildRename(key: string, restoreFocusToName: boolean): void {
    if (renamingChild?.key !== key) return;
    const input = renameChildInput;
    renamingChild = null;
    renameChildInput = null;
    if (input) input.onblur = null;
    restoreChildNameSlot(key);
    sync();
    if (restoreFocusToName) childRows.get(key)?.nameBtn.focus();
  }

  function commitOpacity(percent: number): void {
    const layerId = selectedLayerId;
    cleanupOpacityPreview(true);
    opacityDragging = false;
    if (!layerId) return;
    const doc = docNow();
    const layer = doc.layers.find((item) => item.id === layerId);
    if (!layer) return;
    const command = opacityCommand(layerId, percent);
    const name = layerDisplayName(layer);
    const changed = host.commit(describeCommand(command), [command]);
    if (changed) {
      announce(
        host.t("demo.layers.live.opacity", {
          name,
          percent,
        }),
      );
    }
    numberDirty = false;
    numberInput.removeAttribute("aria-invalid");
    sync();
  }

  function startRename(layerId: LayerId): void {
    const doc = docNow();
    const layer = doc.layers.find((item) => item.id === layerId);
    const view = rows.get(layerId);
    if (!layer || !view) return;
    if (renamingId && renamingId !== layerId) {
      commitRename(renamingId, renameInput?.value ?? "", false);
    }
    const input = document.createElement("input");
    input.type = "text";
    input.className = "layer-rename-input";
    input.spellcheck = false;
    const display = layerDisplayName(layer);
    input.value = display;
    input.placeholder = layer.id;
    input.setAttribute("aria-label", host.t("demo.layers.renameInputAria", { name: display }));
    input.title = host.t("demo.layers.rename");
    input.addEventListener("keydown", (event) => {
      event.stopPropagation();
      if (event.key === "Enter") {
        event.preventDefault();
        commitRename(layerId, input.value, true);
      } else if (event.key === "Escape") {
        event.preventDefault();
        cancelRename(layerId, true);
      }
    });
    input.addEventListener("blur", () => {
      if (renamingId === layerId && renameInput === input) {
        commitRename(layerId, input.value, false);
      }
    });
    renamingId = layerId;
    renameInput = input;
    view.nameSlot.replaceChildren(input);
    view.row.classList.add("is-renaming");
    input.focus();
    input.select();
  }

  function restoreNameSlotFor(layerId: LayerId): void {
    const view = rows.get(layerId);
    if (!view) return;
    view.row.classList.remove("is-renaming");
    if (view.nameSlot.firstElementChild !== view.select) {
      view.nameSlot.replaceChildren(view.select);
    }
  }

  function commitRename(layerId: LayerId, raw: string, restoreFocusToName: boolean): void {
    if (renamingId !== layerId) return;
    const doc = docNow();
    const layer = doc.layers.find((item) => item.id === layerId);
    const view = rows.get(layerId);
    const input = renameInput;
    // An unnamed layer displaying its id should not gain name === id on an
    // untouched Enter/blur; treat that as clearing back to default.
    let nextName = normalizeLayerNameInput(raw);
    if (layer && layer.name === undefined && nextName === layer.id) nextName = null;
    const oldName = layer?.name ?? null;
    renamingId = null;
    renameInput = null;
    if (input) input.onblur = null;
    restoreNameSlotFor(layerId);
    if (!layer) {
      sync();
      return;
    }
    const command: LayoutCommand = { type: "set-layer-name", layerId, name: nextName };
    const changed = nextName !== oldName ? host.commit(describeCommand(command), [command]) : false;
    sync();
    if (changed || nextName !== oldName) {
      if (nextName === null) announce(host.t("demo.layers.live.renameCleared"));
      else announce(host.t("demo.layers.live.renamed", { name: nextName }));
    }
    if (restoreFocusToName && view) {
      const current = rows.get(layerId);
      current?.select.focus();
    }
  }

  function cancelRename(layerId: LayerId, restoreFocusToName: boolean): void {
    if (renamingId !== layerId) return;
    const input = renameInput;
    renamingId = null;
    renameInput = null;
    if (input) {
      input.onblur = null;
    }
    restoreNameSlotFor(layerId);
    sync();
    if (restoreFocusToName) focusSelectButton(layerId);
  }

  function deleteSelected(): void {
    const layerId = selectedLayerId;
    if (!layerId) return;
    const doc = docNow();
    const state = visualState(doc, layerId).find((item) => item.id === layerId);
    if (!state) return;
    const info = host.surfaceInfo(layerId);
    if (state.detached && info?.open) {
      const message = host.t("demo.layers.errors.deleteDetachedBlocked");
      announce(message);
      host.notify(message, "warn");
      return;
    }
    const command = deleteLayerCommand(doc, layerId);
    if (!command) {
      const message = host.t("demo.layers.errors.cannotDeleteLast");
      announce(message);
      host.notify(message, "warn");
      return;
    }
    lastSelectedVisualIndex = state.visualIndex;
    const changed = host.commit(describeCommand(command), [command]);
    if (changed) {
      selectedLayerId = null;
      userSelected = false;
      sync();
      announce(host.t("demo.layers.live.deleted", { name: state.displayName }));
      focusSelectedRow();
    }
  }

  function createNewLayer(): void {
    const doc = docNow();
    const viewport = host.getViewport();
    const plan = planNewLayer(doc, {
      viewportWidth: viewport.width,
      viewportHeight: viewport.height,
      gap: NEW_LAYER_WORLD_GAP,
    });
    if (validateCommand(doc, plan.command) !== null) return;
    selectedLayerId = plan.layerId;
    userSelected = true;
    const changed = host.commit(describeCommand(plan.command), [plan.command]);
    if (!changed) {
      selectedLayerId = null;
      userSelected = false;
      return;
    }
    sync();
    host.revealLayer(plan.layerId);
    announce(host.t("demo.layers.live.created", { name: plan.layerId }));
    focusSelectButton(plan.layerId);
  }

  function duplicateSelected(): void {
    const doc = docNow();
    const sourceId = selectedLayerId;
    if (!sourceId) return;
    const plan = planDuplicateLayer(doc, sourceId);
    if (!plan) return;
    selectedLayerId = plan.layerId;
    userSelected = true;
    const changed = host.commit(describeCommand(plan.command), [plan.command]);
    if (!changed) {
      selectedLayerId = sourceId;
      return;
    }
    sync();
    const newLayer = getLayerById(plan.layerId);
    if (newLayer && isLayerLive(newLayer)) host.revealLayer(plan.layerId);
    announce(
      host.t("demo.layers.live.duplicated", {
        name: layerDisplayName(newLayer ?? { id: plan.layerId }),
      }),
    );
    focusSelectButton(plan.layerId);
  }

  function getLayerById(layerId: LayerId): Layer | null {
    return docNow().layers.find((layer) => layer.id === layerId) ?? null;
  }

  function moveSelectedByStep(step: -1 | 1): void {
    const layerId = selectedLayerId;
    if (!layerId) return;
    const doc = docNow();
    const command = moveLayerVisualStep(doc, layerId, step, showHidden);
    if (!command) return;
    const state = visualState(doc, layerId).find((item) => item.id === layerId);
    const changed = host.commit(describeCommand(command), [command]);
    if (changed) {
      sync();
      announce(
        host.t("demo.layers.live.moved", {
          name: state?.displayName ?? layerId,
        }),
      );
      focusSelectButton(layerId);
    }
  }

  // --- pointer drag reorder ----------------------------------------------

  function clearDropIndicator(): void {
    for (const view of rows.values()) {
      view.row.classList.remove("is-drop-before", "is-drop-after");
    }
  }

  function computeDropSlot(clientY: number, draggedId: LayerId): number {
    const remaining = Array.from(
      list.querySelectorAll<HTMLElement>(":scope > .layer-row:not(.is-stack-child)"),
    ).filter((el) => el.dataset.layerId !== draggedId);
    for (let index = 0; index < remaining.length; index += 1) {
      const rect = remaining[index]!.getBoundingClientRect();
      if (clientY < rect.top + rect.height / 2) return index;
    }
    return remaining.length;
  }

  function showDropSlot(slot: number, draggedId: LayerId): void {
    clearDropIndicator();
    const remaining = Array.from(
      list.querySelectorAll<HTMLElement>(":scope > .layer-row:not(.is-stack-child)"),
    ).filter((el) => el.dataset.layerId !== draggedId);
    if (remaining.length === 0) return;
    if (slot < remaining.length) remaining[slot]!.classList.add("is-drop-before");
    else remaining[remaining.length - 1]!.classList.add("is-drop-after");
  }

  function autoScrollDuringDrag(clientY: number): void {
    const rect = list.getBoundingClientRect();
    const edge = 28;
    if (clientY < rect.top + edge) list.scrollTop -= 14;
    else if (clientY > rect.bottom - edge) list.scrollTop += 14;
  }

  function onDragMove(event: PointerEvent): void {
    const gesture = drag;
    if (!gesture || event.pointerId !== gesture.pointerId) return;
    const dx = event.clientX - gesture.startX;
    const dy = event.clientY - gesture.startY;
    if (!gesture.started) {
      if (Math.hypot(dx, dy) < 4) return;
      gesture.started = true;
      gesture.row.classList.add("is-dragging");
      container.classList.add("is-layer-dragging");
      try {
        gesture.row.setPointerCapture(event.pointerId);
      } catch {
        // best effort
      }
      selectedLayerId = gesture.layerId;
      userSelected = true;
      suppressNextClick = true;
    }
    event.preventDefault();
    gesture.moved = true;
    autoScrollDuringDrag(event.clientY);
    const slot = computeDropSlot(event.clientY, gesture.layerId);
    gesture.slot = slot;
    showDropSlot(slot, gesture.layerId);
  }

  function removeDragListeners(gesture: DragGesture): void {
    window.removeEventListener("pointermove", onDragMove, true);
    window.removeEventListener("pointerup", onDragUp, true);
    window.removeEventListener("pointercancel", onDragCancel, true);
    window.removeEventListener("keydown", onDragKeyDown, true);
    try {
      if (gesture.row.hasPointerCapture?.(gesture.pointerId)) {
        gesture.row.releasePointerCapture(gesture.pointerId);
      }
    } catch {
      // already released
    }
  }

  function finishDrag(commit: boolean): void {
    const gesture = drag;
    if (!gesture) return;
    drag = null;
    removeDragListeners(gesture);
    gesture.row.classList.remove("is-dragging");
    container.classList.remove("is-layer-dragging");
    clearDropIndicator();
    if (suppressClickTimer !== null) window.clearTimeout(suppressClickTimer);
    suppressClickTimer = window.setTimeout(() => {
      suppressClickTimer = null;
      suppressNextClick = false;
    }, 0);
    if (commit && gesture.moved && gesture.slot !== null) {
      const doc = docNow();
      const command = moveLayerCommandForVisualTarget(
        doc,
        gesture.layerId,
        gesture.slot,
        showHidden,
      );
      if (command) {
        const state = visualState(doc, gesture.layerId).find((item) => item.id === gesture.layerId);
        const changed = host.commit(describeCommand(command), [command]);
        if (changed) {
          sync();
          announce(
            host.t("demo.layers.live.moved", {
              name: state?.displayName ?? gesture.layerId,
            }),
          );
          focusSelectButton(gesture.layerId);
        }
      } else {
        sync();
        focusSelectButton(gesture.layerId);
      }
    } else if (gesture.started) {
      sync();
      focusSelectButton(gesture.layerId);
    }
  }

  function onDragUp(event: PointerEvent): void {
    if (!drag || event.pointerId !== drag.pointerId) return;
    finishDrag(true);
  }

  function onDragCancel(event: PointerEvent): void {
    if (!drag || event.pointerId !== drag.pointerId) return;
    finishDrag(false);
  }

  function onDragKeyDown(event: KeyboardEvent): void {
    if (!drag || event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    finishDrag(false);
  }

  function onListPointerDown(event: PointerEvent): void {
    if (event.button !== 0 || !event.isPrimary) return;
    if (drag) return;
    const target = event.target instanceof Element ? event.target : null;
    if (!target) return;
    if (target.closest("button, input, select, textarea, a, .layer-rename-input")) return;
    const row = target.closest<HTMLElement>(".layer-row");
    if (!row?.dataset.layerId || row.classList.contains("is-stack-child")) return;
    const doc = docNow();
    const visual = visualLayers(doc, showHidden);
    const fromVisual = visual.findIndex((layer) => layer.id === row.dataset.layerId);
    if (fromVisual < 0) return;
    const gesture: DragGesture = {
      pointerId: event.pointerId,
      layerId: row.dataset.layerId,
      row,
      startX: event.clientX,
      startY: event.clientY,
      started: false,
      moved: false,
      fromVisual,
      slot: null,
    };
    drag = gesture;
    window.addEventListener("pointermove", onDragMove, true);
    window.addEventListener("pointerup", onDragUp, true);
    window.addEventListener("pointercancel", onDragCancel, true);
    window.addEventListener("keydown", onDragKeyDown, true);
  }

  // --- panel/keyboard events ---------------------------------------------

  function onListClick(event: MouseEvent): void {
    if (suppressNextClick) {
      suppressNextClick = false;
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    const target = event.target instanceof Element ? event.target : null;
    if (!target) return;
    if (target.closest(".layer-rename-input")) return;
    const moreButton = target.closest<HTMLElement>("[data-layers-tree-more]");
    if (moreButton) {
      growLazyTreePage(treeState, DEFAULT_TREE_PAGE_SIZE);
      sync();
      return;
    }
    const treeActionEl = target.closest<HTMLElement>("[data-layer-tree-action]");
    if (treeActionEl?.dataset.layerTreeAction) {
      const action = treeActionEl.dataset.layerTreeAction;
      const key = treeActionEl.dataset.layerTreeKey;
      if (action === "stack-toggle-visible") {
        const targetItem = stackRowItemTarget(treeActionEl);
        if (targetItem) toggleStackItemVisible(targetItem.stackId, targetItem.itemId);
        return;
      }
      if (action === "stack-toggle-lock") {
        const targetItem = stackRowItemTarget(treeActionEl);
        if (targetItem) toggleStackItemLock(targetItem.stackId, targetItem.itemId);
        return;
      }
      if (action === "stack-toggle-follow") {
        const targetItem = stackRowItemTarget(treeActionEl);
        if (targetItem) toggleStackItemFollow(targetItem.stackId, targetItem.itemId);
        return;
      }
      const row = key ? currentTreeRows.get(key) : undefined;
      if (action === "open-pipe-settings") {
        const pipeId = treeActionEl.dataset.pipeId as NodeId | undefined;
        if (pipeId) host.openPipeSettings?.(pipeId);
        return;
      }
      if (!row) return;
      if (action === "focus") focusTreeNode(row);
      else if (action === "close-node") closeTreeNode(row);
      return;
    }
    const childActionEl = target.closest<HTMLElement>("[data-stack-item-action]");
    if (childActionEl) {
      const childRow = childActionEl.closest<HTMLElement>(".layer-row.is-stack-child");
      const stackId = childRow?.dataset.stackId as NodeId | undefined;
      const itemId = childRow?.dataset.stackItemId as LayerId | undefined;
      const action = childActionEl.dataset.stackItemAction;
      if (stackId && itemId) {
        if (action === "toggle-visible") toggleStackItemVisible(stackId, itemId);
        else if (action === "toggle-lock") toggleStackItemLock(stackId, itemId);
        else if (action === "toggle-follow") toggleStackItemFollow(stackId, itemId);
        else if (action === "toggle-group-expand") {
          const key = childRow?.dataset.treeKey ?? `stack-item:${stackId}:${itemId}`;
          toggleTreeKey(key);
        }
      }
      return;
    }
    const actionEl = target.closest<HTMLElement>("[data-layer-action]");
    if (actionEl) {
      const row = actionEl.closest<HTMLElement>(".layer-row");
      const layerId = row?.dataset.layerId as LayerId | undefined;
      const action = actionEl.dataset.layerAction;
      if (action === "select" && layerId) {
        selectLayer(layerId, { activate: true, focusRow: false });
      } else if (action === "visibility" && layerId) {
        toggleVisibility(layerId);
      } else if (action === "lock" && layerId) {
        toggleLock(layerId);
      } else if (action === "toggle-follow" && layerId) {
        toggleFollow(layerId);
      } else if (action === "toggle-draggable" && layerId) {
        toggleDraggable(layerId);
      } else if (action === "toggle-group-expand" && layerId) {
        toggleGroupExpand(layerId);
      }
      return;
    }
    const treeToggle = target.closest<HTMLElement>("[data-layer-tree-toggle]");
    if (treeToggle?.dataset.layerTreeToggle) {
      toggleTreeKey(treeToggle.dataset.layerTreeToggle);
      return;
    }
    const treeRowEl = target.closest<HTMLElement>(".layer-tree-row");
    if (treeRowEl?.dataset.treeKey && !treeRowEl.classList.contains("is-stack-child")) {
      if (target.closest("button, input, select, a")) return;
      const row = currentTreeRows.get(treeRowEl.dataset.treeKey);
      if (row) {
        if (row.kind === "pipe" || row.kind === "pane" || row.kind === "stack") {
          focusTreeNode(row);
          return;
        }
      }
    }
    const childRow = target.closest<HTMLElement>(".layer-row.is-stack-child");
    if (childRow?.dataset.parentLayerId) {
      selectLayer(childRow.dataset.parentLayerId, { activate: false, focusRow: false });
      return;
    }
    const row = target.closest<HTMLElement>(".layer-row");
    if (!row?.dataset.layerId) return;
    if (target.closest("button, input, select, a")) return;
    selectLayer(row.dataset.layerId, { activate: true, focusRow: true });
  }

  function onListDoubleClick(event: MouseEvent): void {
    const target = event.target instanceof Element ? event.target : null;
    const childName = target?.closest<HTMLElement>(".layer-row.is-stack-child .layer-child-name");
    if (childName) {
      const childRow = childName.closest<HTMLElement>(".layer-row.is-stack-child");
      if (childRow?.dataset.stackId && childRow.dataset.stackItemId) {
        event.preventDefault();
        startChildRename(childRow.dataset.stackId, childRow.dataset.stackItemId);
      }
      return;
    }
    const select = target?.closest<HTMLElement>(".layer-row .layer-select");
    const row = select?.closest<HTMLElement>(".layer-row");
    if (!row?.dataset.layerId) return;
    event.preventDefault();
    startRename(row.dataset.layerId);
  }

  function onPanelClick(event: MouseEvent): void {
    const target = event.target instanceof Element ? event.target : null;
    if (!target) return;
    const panelAction = target.closest<HTMLElement>("[data-panel-action]")?.dataset.panelAction;
    if (panelAction === "close") {
      closePanel({ restoreFocus: true });
      return;
    }
    if (panelAction === "opacity-reset") {
      commitOpacity(100);
      return;
    }
    if (panelAction === "clear-draggable") {
      clearDraggable();
      return;
    }
    if (panelAction === "group") {
      groupLayersAction();
      return;
    }
    if (panelAction === "ungroup") {
      ungroupLayerAction();
      return;
    }
    const actionEl = target.closest<HTMLElement>("[data-layer-action]");
    if (!actionEl) return;
    const action = actionEl.dataset.layerAction;
    if (action === "new") createNewLayer();
    else if (action === "duplicate") duplicateSelected();
    else if (action === "delete") deleteSelected();
    else if (action === "fit") host.fitCamera();
  }

  function isFormControl(target: Element | null): boolean {
    if (!target) return false;
    return Boolean(
      target.closest(
        "input, select, textarea, [contenteditable]:not([contenteditable='false'])",
      ),
    );
  }

  function onPanelKeyDown(event: KeyboardEvent): void {
    const target = event.target instanceof Element ? event.target : null;
    if (target?.classList.contains("layer-rename-input")) {
      event.stopPropagation();
      return;
    }
    // Keep every panel key inside the panel: demo shortcuts are skipped in the
    // window capture listener and the layout root keymap never sees this event.
    event.stopPropagation();
    if (event.key === "Escape") {
      if (drag) {
        finishDrag(false);
        event.preventDefault();
        return;
      }
      closePanel({ restoreFocus: true });
      event.preventDefault();
      return;
    }
    if (isFormControl(target)) return;
    const inList = Boolean(target?.closest("#layer-list, .layer-row"));
    const selected = selectedLayerId;
    const doc = docNow();
    const mod = event.ctrlKey || event.metaKey;
    if (event.altKey && (event.key === "ArrowUp" || event.key === "ArrowDown")) {
      event.preventDefault();
      moveSelectedByStep(event.key === "ArrowUp" ? -1 : 1);
      return;
    }
    if (!event.altKey && !mod && inList && (event.key === "ArrowUp" || event.key === "ArrowDown")) {
      event.preventDefault();
      selectVisualOffset(event.key === "ArrowUp" ? -1 : 1);
      return;
    }
    if (!event.altKey && !mod && inList && (event.key === "Home" || event.key === "End")) {
      event.preventDefault();
      const visual = visualLayers(doc, showHidden);
      selectVisualIndex(event.key === "Home" ? 0 : visual.length - 1);
      return;
    }
    if (event.key === "F2") {
      event.preventDefault();
      if (selected) startRename(selected);
      return;
    }
    if ((event.key === "Delete" || event.key === "Backspace") && !event.altKey && !mod) {
      if (selected && (inList || target === container || target === list)) {
        event.preventDefault();
        deleteSelected();
      }
      return;
    }
    if (mod && event.shiftKey && (event.key === "N" || event.key === "n")) {
      event.preventDefault();
      createNewLayer();
      return;
    }
    if (mod && !event.shiftKey && (event.key === "D" || event.key === "d")) {
      event.preventDefault();
      duplicateSelected();
      return;
    }
    if ((event.key === "Enter" || event.key === " ") && inList && !target?.closest("button")) {
      if (selected) {
        event.preventDefault();
        selectLayer(selected, { activate: true, focusRow: true });
      }
    }
  }

  // --- property controls --------------------------------------------------

  slider.addEventListener("input", () => {
    const layerId = selectedLayerId;
    if (!layerId) return;
    const percent = parseOpacityPercent(slider.value);
    if (percent === null) return;
    numberInput.value = String(percent);
    numberInput.removeAttribute("aria-invalid");
    slider.setAttribute("aria-valuetext", `${percent}%`);
    slider.setAttribute("aria-valuenow", String(percent));
    resetBtn.disabled = percent >= 100;
    previewOpacity(layerId, percent);
  });
  slider.addEventListener("pointerdown", () => {
    opacityDragging = true;
  });
  slider.addEventListener("pointerup", () => {
    opacityDragging = false;
  });
  slider.addEventListener("change", () => {
    const percent = parseOpacityPercent(slider.value);
    if (percent === null) {
      cleanupOpacityPreview(true);
      opacityDragging = false;
      sync();
      return;
    }
    numberInput.value = String(percent);
    commitOpacity(percent);
  });
  slider.addEventListener("pointercancel", () => {
    opacityDragging = false;
    cleanupOpacityPreview(true);
    sync();
  });

  numberInput.addEventListener("input", () => {
    const layerId = selectedLayerId;
    if (!layerId) return;
    numberDirty = true;
    const percent = parseOpacityPercent(numberInput.value);
    if (percent === null) {
      numberInput.setAttribute("aria-invalid", "true");
      return;
    }
    numberInput.removeAttribute("aria-invalid");
    slider.value = String(percent);
    slider.setAttribute("aria-valuetext", `${percent}%`);
    previewOpacity(layerId, percent);
  });
  numberInput.addEventListener("change", () => {
    commitNumberInput();
  });
  numberInput.addEventListener("blur", () => {
    if (numberDirty) commitNumberInput();
  });
  numberInput.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      event.stopPropagation();
      numberDirty = true;
      commitNumberInput();
      numberInput.blur();
    } else if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      numberDirty = false;
      numberInput.removeAttribute("aria-invalid");
      cleanupOpacityPreview(true);
      sync();
      numberInput.blur();
    }
  });
  function commitNumberInput(): void {
    const layerId = selectedLayerId;
    if (!layerId) return;
    const raw = numberInput.value;
    const percent = parseOpacityPercent(raw);
    if (percent === null) {
      numberDirty = false;
      numberInput.setAttribute("aria-invalid", "true");
      cleanupOpacityPreview(true);
      const current = selectedState();
      if (current) numberInput.value = String(current.opacityPercent);
      setTimeout(() => numberInput.removeAttribute("aria-invalid"), 600);
      return;
    }
    numberDirty = false;
    numberInput.value = String(percent);
    numberInput.removeAttribute("aria-invalid");
    commitOpacity(percent);
  }

  showHiddenCheck.addEventListener("change", () => {
    showHidden = showHiddenCheck.checked;
    searcher.setShowHidden(showHidden);
    if (treeState.query.trim().length > 0) {
      searchSnapshot = { query: treeState.query, pending: true, result: null };
      searcher.search(treeState.query);
    }
    sync();
  });
  searchInput.addEventListener("input", () => {
    treeState.query = searchInput.value;
    if (treeState.query.trim().length === 0) {
      searcher.cancel();
      searchSnapshot = { query: treeState.query, pending: false, result: null };
      sync();
      return;
    }
    searcher.setShowHidden(showHidden);
    searchSnapshot = { query: treeState.query, pending: true, result: null };
    searcher.search(treeState.query);
    sync();
  });
  searchInput.addEventListener("keydown", (event) => {
    event.stopPropagation();
    if (event.key === "Escape") {
      event.preventDefault();
      searcher.cancel();
      treeState.query = "";
      searchInput.value = "";
      searchSnapshot = { query: "", pending: false, result: null };
      sync();
    }
  });
  syncHiddenCheck.addEventListener("change", () => {
    syncHidden = syncHiddenCheck.checked;
    host.setSyncHidden?.(syncHidden);
    sync();
  });

  closeBtn.addEventListener("click", () => closePanel({ restoreFocus: true }));
  const preventNativeDrag = (event: Event): void => {
    event.preventDefault();
    event.stopPropagation();
  };
  container.addEventListener("dragstart", preventNativeDrag);
  header.addEventListener("dragstart", preventNativeDrag);

  list.addEventListener("click", onListClick);
  list.addEventListener("dblclick", onListDoubleClick);
  list.addEventListener("pointerdown", onListPointerDown);
  container.addEventListener("click", onPanelClick);
  container.addEventListener("keydown", onPanelKeyDown);
  list.addEventListener("scroll", () => {
    if (open) savedScrollTop = list.scrollTop;
  });

  function openPanel(): void {
    if (open) {
      sync();
      focusSelectedRow();
      return;
    }
    returnFocus =
      document.activeElement instanceof HTMLElement && document.activeElement !== document.body
        ? document.activeElement
        : null;
    open = true;
    container.hidden = false;
    host.onOpenChange?.(true);
    if (panelFrame) applyPanelFrame(panelFrame);
    sync();
    list.scrollTop = savedScrollTop;
    if (selectedLayerId && rows.has(selectedLayerId)) {
      focusSelectedRow({ preventScroll: true });
    } else {
      closeBtn.focus({ preventScroll: true });
    }
  }

  function closePanel(options: { restoreFocus?: boolean } = {}): void {
    if (!open) return;
    if (drag) finishDrag(false);
    if (renamingId) cancelRename(renamingId, false);
    if (renamingChild) cancelChildRename(renamingChild.key, false);
    cleanupOpacityPreview(true);
    opacityDragging = false;
    searcher.cancel();
    searchSnapshot = { query: "", pending: false, result: null };
    treeState.query = "";
    searchInput.value = "";
    savedScrollTop = list.scrollTop;
    open = false;
    container.hidden = true;
    host.onOpenChange?.(false);
    const target = returnFocus;
    returnFocus = null;
    if (options.restoreFocus !== false) {
      if (
        target &&
        target.isConnected &&
        target !== document.body &&
        !container.contains(target)
      ) {
        target.focus({ preventScroll: true });
      } else {
        host.focusActivePane();
      }
    }
  }

  function containsFocus(): boolean {
    const active = document.activeElement;
    return active instanceof Node && container.contains(active);
  }

  // Initial render/labels. The HTML starts hidden; respect it.
  container.hidden = !open;
  applyStaticLabels();
  sync();
  if (panelFrame) applyPanelFrame(panelFrame);

  return {
    element: container,
    list,
    isOpen: () => open,
    open: openPanel,
    close: closePanel,
    toggle: () => {
      if (open) closePanel({ restoreFocus: true });
      else openPanel();
    },
    sync,
    refreshLabels: () => {
      applyStaticLabels();
      sync();
    },
    containsFocus,
    selectedLayerId: () => selectedLayerId,
  };
}
