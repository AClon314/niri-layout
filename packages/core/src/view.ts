/**
 * Renderer-neutral semantic view: a flat preorder list of nodes derived from
 * an immutable `LayoutDoc` (plus optional geometry and runtime `ViewState`).
 *
 * This is the shared projection intended for DOM/TUI adapters, host
 * introspection and agent tooling: it carries ids, parent/depth/index, display
 * titles, resolved pipe traits and runtime flags, never DOM elements or
 * renderer-private state.
 */
import {
  activeLayer,
  isLayerGroup,
  isLayerInteractive,
  isLayerName,
  isLayerVisible,
  layerNodeIds,
  layoutIndex,
  resolveLayerFollow,
  resolveLayerOpacity,
  resolveLayerPointerEvents,
  resolveLayerWindow,
  resolveLayerWorld,
  resolvePipeTraits,
  resolveSingleTabsBar,
  type Axis,
  type LayerId,
  type LayerWindow,
  type LayerWorld,
  type LayoutDoc,
  type LayoutNode,
  type NodeId,
  type PaneId,
  type StripPosition,
} from "./doc.ts";
import type { LayoutGeometry, NodeBox } from "./geometry.ts";
import { nodeDisplayTitle } from "./operations.ts";

export type FillMode = "niri" | "web";
export type CameraCenterMode = "off" | "continuous";

export interface ViewState {
  scrollOffsets: Record<NodeId, { left: number; top: number }>;
  fillNodeId: NodeId | null;
  fillMode: FillMode;
  fillScreen: boolean;
  expandedPipeId: NodeId | null;
  settingsPipeId: NodeId | null;
  settingsActiveTab: Readonly<Record<NodeId, string>>;
  singleTabsCollapsed: readonly NodeId[];
  cameraCenter: CameraCenterMode;
}

export function createViewState(initial: Partial<ViewState> = {}): ViewState {
  return {
    scrollOffsets: { ...(initial.scrollOffsets ?? {}) },
    fillNodeId: initial.fillNodeId ?? null,
    fillMode: initial.fillMode === "web" ? "web" : "niri",
    fillScreen: initial.fillScreen === true,
    expandedPipeId: initial.expandedPipeId ?? null,
    settingsPipeId: initial.settingsPipeId ?? null,
    settingsActiveTab: { ...(initial.settingsActiveTab ?? {}) },
    singleTabsCollapsed: [...(initial.singleTabsCollapsed ?? [])],
    cameraCenter: initial.cameraCenter === "continuous" ? "continuous" : "off",
  };
}

/** Immutable runtime patch helper for hosts that keep view state outside LayoutDoc. */
export function updateViewState(state: ViewState, patch: Partial<ViewState>): ViewState {
  return createViewState({ ...state, ...patch });
}

export interface ViewNode {
  id: NodeId;
  kind: LayoutNode["kind"];
  parentId: NodeId | null;
  layerId: LayerId;
  depth: number;
  index: number;
  title: string;
  label?: string;
  paneType?: string;
  color?: string;
  root: boolean;
  active: boolean;
  hidden: boolean;
  box?: NodeBox;
  flowAxis?: Axis;
  flow?: "scroll" | "tabs";
  stripPosition?: StripPosition;
  collapsed: boolean;
  settingsOpen: boolean;
  settingsTab?: string;
  fillTarget: boolean;
  expanded: boolean;
  scroll: { left: number; top: number };
  children: readonly NodeId[];
}

export interface ViewLayer {
  id: LayerId;
  rootId: NodeId;
  rootKind: "pipe" | "stack";
  isGroup: boolean;
  active: boolean;
  visible: boolean;
  detached: boolean;
  /** Trimmed display name; omitted when the layer uses its id. */
  name?: string;
  opacity: number;
  pointerEvents: "auto" | "none";
  /** Live and not pointer-through (can receive active input). */
  interactive: boolean;
  world: LayerWorld;
  /** Resolved window frame/state (`null` for a full-canvas layer). */
  window: LayerWindow | null;
  /** Whether the layer follows canvas camera panning (`false` = viewport-pinned HUD). */
  follow: boolean;
  activePaneId: PaneId | null;
  nodeIds: readonly NodeId[];
}

export interface LayoutView {
  doc: LayoutDoc;
  state: ViewState;
  geometry?: LayoutGeometry;
  /** Flat preorder list: layers in document order, each layer depth-first. */
  nodes: readonly ViewNode[];
  byId: ReadonlyMap<NodeId, ViewNode>;
  layers: readonly ViewLayer[];
  layerById: ReadonlyMap<LayerId, ViewLayer>;
  nodesByLayer: ReadonlyMap<LayerId, readonly ViewNode[]>;
  activeLayerId: LayerId;
  activePaneId: PaneId | null;
}

export interface CreateLayoutViewOptions {
  geometry?: LayoutGeometry;
  state?: Partial<ViewState>;
}

/**
 * Build a flat semantic view over an immutable document. `geometry` is
 * optional; when omitted `ViewNode.box` is absent and consumers can still use
 * stable ordering/identity/traits/runtime flags.
 */
export function createLayoutView(
  doc: LayoutDoc,
  options: CreateLayoutViewOptions = {},
): LayoutView {
  const state = createViewState(options.state);
  const index = layoutIndex(doc);
  const active = activeLayer(doc);
  const activeLayerId = active?.id ?? doc.layers.at(-1)?.id ?? "";
  const fallbackActiveLayer =
    !activeLayerId || active?.id === activeLayerId
      ? active?.id ?? doc.layers.at(-1)?.id ?? ""
      : doc.layers.at(-1)?.id ?? "";
  const effectiveActiveLayerId =
    doc.layers.some((layer) => layer.id === doc.activeLayerId)
      ? doc.activeLayerId
      : fallbackActiveLayer;
  const activePaneId = active?.activePaneId ?? null;
  const collapsed = new Set(state.singleTabsCollapsed);
  const nodes: ViewNode[] = [];
  const byId = new Map<NodeId, ViewNode>();
  const nodesByLayer = new Map<LayerId, ViewNode[]>();
  const layers: ViewLayer[] = [];
  const layerById = new Map<LayerId, ViewLayer>();

  const depthOf = (id: NodeId): number => {
    let depth = 0;
    let cursor = index.parents.get(id) ?? null;
    const seen = new Set<NodeId>();
    while (cursor && !seen.has(cursor)) {
      seen.add(cursor);
      depth += 1;
      cursor = index.parents.get(cursor) ?? null;
    }
    return depth;
  };

  for (const layer of doc.layers) {
    const nodeIds = layerNodeIds(doc, layer.id);
    const layerNodes: ViewNode[] = [];
    for (const id of nodeIds) {
      const node = doc.nodes[id];
      if (!node) continue;
      const pos = index.positions.get(id);
      const traits = node.kind === "pipe" ? resolvePipeTraits(doc, id) : null;
      const box = options.geometry?.byId.get(id);
      const activeNode =
        layer.activePaneId !== null &&
        (id === layer.activePaneId ||
          (index.tin.get(id) ?? Infinity) <= (index.tin.get(layer.activePaneId) ?? -Infinity) &&
            (index.tout.get(layer.activePaneId) ?? -Infinity) <= (index.tout.get(id) ?? Infinity));
      const children =
        node.kind === "pipe"
          ? [...node.children]
          : node.kind === "stack"
            ? node.items.map((item) => item.nodeId)
            : [];
      const entry: ViewNode = {
        id,
        kind: node.kind,
        parentId: pos?.parentId ?? null,
        layerId: layer.id,
        depth: depthOf(id),
        index: pos?.index ?? 0,
        title: nodeDisplayTitle(doc, id),
        root: id === layer.rootId,
        active: layer.id === effectiveActiveLayerId && activeNode,
        hidden: box?.hidden === true,
        collapsed: node.kind === "pipe" && collapsed.has(id),
        settingsOpen: state.settingsPipeId === id,
        ...(state.settingsPipeId === id && state.settingsActiveTab[id] !== undefined
          ? { settingsTab: state.settingsActiveTab[id] }
          : {}),
        fillTarget: state.fillNodeId === id,
        expanded: state.expandedPipeId === id,
        scroll: { ...(state.scrollOffsets[id] ?? { left: 0, top: 0 }) },
        children,
        ...(node.kind === "pipe"
          ? {
              flowAxis: node.flowAxis,
              ...(traits?.flow !== undefined ? { flow: traits.flow } : {}),
              ...(traits?.stripPosition !== undefined ? { stripPosition: traits.stripPosition } : {}),
              ...(node.label !== undefined ? { label: node.label } : {}),
              ...(node.color !== undefined ? { color: node.color } : {}),
            }
          : node.kind === "stack"
            ? {
                ...(node.label !== undefined ? { label: node.label } : {}),
              }
            : node.paneType !== undefined
              ? { paneType: node.paneType }
              : {}),
        ...(box ? { box } : {}),
      };
      nodes.push(entry);
      layerNodes.push(entry);
      byId.set(id, entry);
    }
    const layerActive = layer.id === effectiveActiveLayerId;
    const isGroup = isLayerGroup(doc, layer);
    const viewLayer: ViewLayer = {
      id: layer.id,
      rootId: layer.rootId,
      rootKind: isGroup ? "stack" : "pipe",
      isGroup,
      active: layerActive,
      visible: isLayerVisible(layer),
      detached: layer.detached === true,
      ...(isLayerName(layer.name) ? { name: layer.name.trim() } : {}),
      opacity: resolveLayerOpacity(layer),
      pointerEvents: resolveLayerPointerEvents(layer),
      interactive: isLayerInteractive(layer),
      world: resolveLayerWorld(layer),
      window: resolveLayerWindow(layer),
      follow: resolveLayerFollow(layer),
      activePaneId: layer.activePaneId,
      nodeIds,
    };
    layers.push(viewLayer);
    layerById.set(layer.id, viewLayer);
    nodesByLayer.set(layer.id, layerNodes);
  }

  return {
    doc,
    state,
    ...(options.geometry ? { geometry: options.geometry } : {}),
    nodes,
    byId,
    layers,
    layerById,
    nodesByLayer,
    activeLayerId: effectiveActiveLayerId,
    activePaneId,
  };
}

/** Default tab strip mode resolved for a view (single global tabs bar). */
export function viewSingleTabsBar(view: LayoutView): boolean {
  return resolveSingleTabsBar(view.doc);
}
