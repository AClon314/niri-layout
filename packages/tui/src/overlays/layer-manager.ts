/**
 * Shared TUI layer-manager building blocks driven by core's
 * `createLayerManagerDataSource`. Both the pipe-scoped settings Layers tab and
 * the global Layers HUD reuse the same data source scope, lazy page query,
 * row-view conversion and scoped action planning.
 */
import {
  createLayerManagerDataSource,
  getStack,
  isHiddenId,
  isRootPipe,
  isLayerInteractive,
  isLayerVisible,
  isLayerWindowMaximized,
  isLayerWindowMinimized,
  isStackItemVisible,
  resolveLayerFollow,
  resolveLayerOpacity,
  resolveLayerPointerEvents,
  resolveLayerWindow,
  resolveStackItemFollow,
  resolveStackItemOpacity,
  resolveStackItemPointerEvents,
  resolveStackItemWindow,
  type LayoutDoc,
  type LayoutTreeRow,
  type Layer,
  type LayerId,
  type LayerManagerAction,
  type LayerManagerActionPlan,
  type LayerManagerScope,
  type LayerWindow,
  type NodeId,
  type StackItem,
} from "@niri-layout/core";

export interface TuiLayerManagerQuery {
  expandedKeys: Iterable<string>;
  pageLimit: number;
  query?: string;
  showHidden?: boolean;
  selectedId?: string | null;
}

export interface TuiLayerManagerPage {
  rows: LayoutTreeRow[];
  hasMore: boolean;
  totalShown: number;
}

/** Shared lazy paginated + searchable query over one layer-manager scope. */
export function queryTuiLayerPage(
  doc: LayoutDoc,
  scope: LayerManagerScope,
  state: TuiLayerManagerQuery,
): TuiLayerManagerPage {
  const source = createLayerManagerDataSource(() => doc, scope);
  return source.getRows({
    expandedKeys: [...state.expandedKeys],
    pageLimit: state.pageLimit,
    query: state.query ?? "",
    showHidden: state.showHidden === true,
    selectedId: state.selectedId ?? null,
  });
}

/** Shared scoped action planner (pipe scope cannot touch external layers). */
export function planTuiLayerAction(
  doc: LayoutDoc,
  scope: LayerManagerScope,
  action: LayerManagerAction,
): LayerManagerActionPlan | null {
  return createLayerManagerDataSource(() => doc, scope).planAction(action);
}

export type LayerRowKind = "layer" | "child";

export interface LayerRowView {
  rowId: string;
  kind: LayerRowKind;
  layerId: LayerId;
  nodeId: NodeId;
  paneId?: NodeId;
  stackId?: NodeId;
  itemId?: LayerId;
  depth: number;
  name: string;
  displayName: string;
  active: boolean;
  visible: boolean;
  hidden: boolean;
  locked: boolean;
  follow: boolean;
  linked: boolean;
  detached: boolean;
  interactive: boolean;
  minimized: boolean;
  maximized: boolean;
  window: LayerWindow | null;
  group: boolean;
  expanded: boolean;
  childCount: number;
  opacity: number;
  opacityPercent: number;
  hiddenId: boolean;
  item?: StackItem;
  layer?: Layer;
  /** Lazy tree metadata. */
  treeKey?: string;
  treeKind?: LayoutTreeRow["kind"];
  hasChildren?: boolean;
  closeable?: boolean;
  ungroupable?: boolean;
}

export function stackItemName(doc: LayoutDoc, item: StackItem): string {
  const explicit = typeof item.name === "string" ? item.name.trim() : "";
  if (explicit.length > 0) return explicit;
  const node = doc.nodes[item.nodeId];
  if (node?.kind === "pane") return node.title?.trim() || item.id;
  if (node?.kind === "pipe") return node.label?.trim() || item.id;
  if (node?.kind === "stack") return node.label?.trim() || item.id;
  return item.id;
}

/** Convert one tree row from the shared data source into a TUI row view. */
export function buildTuiLayerRowView(
  doc: LayoutDoc,
  row: LayoutTreeRow,
  linked: ReadonlySet<LayerId> | readonly LayerId[],
): LayerRowView | null {
  const linkedSet = linked instanceof Set ? linked : new Set(linked);
  const layer = row.layerId
    ? doc.layers.find((entry) => entry.id === row.layerId)
    : undefined;
  if (!layer) return null;
  if (row.kind === "layer") {
    const rootStack = getStack(doc, layer.rootId);
    const visible = isLayerVisible(layer);
    const window = resolveLayerWindow(layer);
    const linkedRow = !layer.detached && linkedSet.has(layer.id);
    const displayName = row.label;
    return {
      rowId: layer.id,
      kind: "layer",
      layerId: layer.id,
      nodeId: layer.rootId,
      ...(rootStack ? { stackId: rootStack.id } : {}),
      depth: row.depth,
      name: displayName,
      displayName,
      active: doc.activeLayerId === layer.id,
      visible,
      hidden: !visible,
      locked: resolveLayerPointerEvents(layer) === "none",
      follow: resolveLayerFollow(layer),
      linked: linkedRow,
      detached: layer.detached === true,
      interactive: isLayerInteractive(layer),
      minimized: isLayerWindowMinimized(layer),
      maximized: isLayerWindowMaximized(layer),
      window,
      group: row.hasChildren,
      expanded: row.expanded,
      childCount: row.childCount,
      opacity: resolveLayerOpacity(layer),
      opacityPercent: Math.round(resolveLayerOpacity(layer) * 100),
      hiddenId: isHiddenId(layer.id),
      layer,
      treeKey: row.key,
      treeKind: row.kind,
      hasChildren: row.hasChildren,
      closeable: row.closeable,
      ungroupable: row.ungroupable,
    };
  }
  if (row.kind === "stack-item" && row.stackId) {
    const stack = getStack(doc, row.stackId);
    const item = stack?.items.find((entry) => entry.id === row.id);
    const node = item ? doc.nodes[item.nodeId] : undefined;
    if (!item) return null;
    const window = resolveStackItemWindow(item);
    const visible = isStackItemVisible(item);
    const linkedRow = linkedSet.has(item.id);
    const name = row.label || stackItemName(doc, item);
    return {
      rowId: row.key,
      kind: "child",
      layerId: layer.id,
      nodeId: item.nodeId,
      ...(node?.kind === "pane" ? { paneId: node.id } : {}),
      stackId: row.stackId,
      itemId: item.id,
      depth: row.depth,
      name,
      displayName: name,
      active: isLayerWindowMaximized(item)
        ? false
        : doc.activeLayerId === layer.id && row.active,
      visible,
      hidden: !visible,
      locked: resolveStackItemPointerEvents(item) === "none",
      follow: resolveStackItemFollow(item),
      linked: linkedRow,
      detached: false,
      interactive: isLayerInteractive(layer) && visible,
      minimized: window?.state === "minimized",
      maximized: window?.state === "maximized",
      window,
      group: row.hasChildren,
      expanded: row.expanded,
      childCount: row.childCount,
      opacity: resolveStackItemOpacity(item),
      opacityPercent: Math.round(resolveStackItemOpacity(item) * 100),
      hiddenId: isHiddenId(item.id) || isHiddenId(item.nodeId),
      item,
      layer,
      treeKey: row.key,
      treeKind: row.kind,
      hasChildren: row.hasChildren,
      closeable: row.closeable,
      ungroupable: row.ungroupable,
    };
  }
  const node = doc.nodes[row.id];
  if (!node) return null;
  const active = row.kind === "pane" ? row.active : row.activePath;
  const displayName = row.label;
  return {
    rowId: row.key,
    kind: "child",
    layerId: layer.id,
    nodeId: row.id,
    ...(row.kind === "pane" ? { paneId: row.id } : {}),
    ...(row.kind === "stack" ? { stackId: row.id } : row.stackId ? { stackId: row.stackId } : {}),
    depth: row.depth,
    name: displayName,
    displayName,
    active,
    visible: row.visible,
    hidden: !row.visible,
    locked: false,
    follow: true,
    linked: false,
    detached: false,
    interactive: isLayerInteractive(layer),
    minimized: false,
    maximized: false,
    window: null,
    group: row.hasChildren,
    expanded: row.expanded,
    childCount: row.childCount,
    opacity: 1,
    opacityPercent: 100,
    hiddenId: isHiddenId(row.id),
    layer,
    treeKey: row.key,
    treeKind: row.kind,
    hasChildren: row.hasChildren,
    closeable: row.closeable,
    ungroupable: row.ungroupable,
  };
}

export function linkedLayerSet(
  linked: ReadonlySet<LayerId> | readonly LayerId[] | undefined,
): Set<LayerId> {
  if (!linked) return new Set();
  return linked instanceof Set ? new Set(linked) : new Set(linked);
}

export interface TuiLayerScopeButton {
  label: string;
  action: string;
  meta?: Record<string, unknown>;
  disabled?: boolean;
}

/**
 * Buttons for one pipe-scoped layers row. Shared by the TUI settings layers
 * tab (and available to other hosts) so both scopes offer add-item and
 * attach-overlay controls.
 */
export function buildScopedLayerButtons(
  doc: LayoutDoc,
  row: LayoutTreeRow,
): TuiLayerScopeButton[] {
  const buttons: TuiLayerScopeButton[] = [];
  const layerId = row.layerId ?? undefined;
  const rowMeta = {
    scope: "layers",
    rowKey: row.key,
    rowId: row.id,
    layerId,
    nodeId:
      row.kind === "stack-item" && row.stackId
        ? getStack(doc, row.stackId)?.items.find((entry) => entry.id === row.id)?.nodeId ?? row.id
        : row.id,
    stackId: row.kind === "stack" ? row.id : row.stackId,
    itemId: row.kind === "stack-item" ? row.id : undefined,
    treeKind: row.kind,
  };
  if (row.kind === "stack-item" && row.stackId) {
    const stack = getStack(doc, row.stackId);
    const item = stack?.items.find((entry) => entry.id === row.id);
    if (item) {
      const visible = item.visible !== false;
      const locked = item.pointerEvents === "none";
      const follow = item.follow !== false;
      buttons.push(
        {
          label: visible ? "●" : "○",
          action: "settings-layer-eye",
          meta: rowMeta,
        },
        {
          label: locked ? "🔒" : "·",
          action: "settings-layer-lock",
          meta: rowMeta,
        },
        {
          label: follow ? "⚓" : "↕",
          action: "settings-layer-follow",
          meta: rowMeta,
        },
        {
          label: "←",
          action: "settings-layer-opacity-dec",
          meta: rowMeta,
        },
        {
          label: "→",
          action: "settings-layer-opacity-inc",
          meta: rowMeta,
        },
        {
          label: "↑",
          action: "settings-layer-reorder-up",
          meta: rowMeta,
        },
        {
          label: "↓",
          action: "settings-layer-reorder-down",
          meta: rowMeta,
        },
        {
          label: "×",
          action: "settings-layer-remove",
          meta: rowMeta,
          disabled: !row.closeable,
        },
      );
    }
    return buttons;
  }
  if (row.kind === "stack") {
    buttons.push(
      {
        label: "+",
        action: "settings-layer-add-item",
        meta: { ...rowMeta, stackId: row.id },
      },
      {
        label: "×",
        action: "settings-layer-remove-stack",
        meta: { ...rowMeta, stackId: row.id },
      },
    );
    return buttons;
  }
  if (row.kind === "pane") {
    const pane = doc.nodes[row.id];
    if (pane?.kind === "pane" && !pane.stackId) {
      buttons.push({
        label: "⊞",
        action: "settings-layer-attach-overlay",
        meta: { ...rowMeta, paneId: row.id, nodeId: row.id },
      });
    }
    buttons.push({
      label: "Open",
      action: "settings-node-focus",
      meta: { nodeId: row.id, paneId: row.id },
    });
    if (row.closeable) {
      buttons.push({
        label: "×",
        action: "settings-layer-remove",
        meta: { ...rowMeta, treeKind: "pane" },
        disabled: !row.closeable,
      });
    }
    return buttons;
  }
  if (row.kind === "pipe") {
    if (!isRootPipe(doc, row.id)) {
      buttons.push({
        label: "⚙",
        action: "settings-node-open-pipe",
        meta: { pipeId: row.id },
      });
      buttons.push({
        label: "Open",
        action: "settings-node-focus",
        meta: { nodeId: row.id, pipeId: row.id },
      });
      if (!row.ungroupable) {
        buttons.push({
          label: "×",
          action: "settings-layer-remove",
          meta: { ...rowMeta, treeKind: "pipe", nodeId: row.id },
          disabled: true,
        });
      } else {
        buttons.push({
          label: "×",
          action: "settings-layer-remove",
          meta: { ...rowMeta, treeKind: "pipe", nodeId: row.id },
        });
      }
    }
  }
  return buttons;
}
