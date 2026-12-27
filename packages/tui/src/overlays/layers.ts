/**
 * Built-in PS-style Layers panel overlay (`_layers`), mirroring the demo's
 * headless layer stack: topmost first, lazy tree down through Pipe → Pane →
 * StackNode → StackItem, per-row visibility/lock/follow/link/opacity controls,
 * inline rename and footer actions. Moving the pane-style title bar drags the
 * floating HUD only (never interacts with the layout beneath).
 */
import {
  activeLayer,
  createPipe,
  getStack,
  isHiddenId,
  isLayerInteractive,
  isLayerLive,
  isLayerVisible,
  isLayerWindowMaximized,
  isLayerWindowMinimized,
  isStackItemVisible,
  iterateLayoutTree,
  nextRootPipeLabel,
  resolveLayerFollow,
  resolveLayerOpacity,
  resolveLayerPointerEvents,
  resolveLayerWindow,
  resolveLayerWorld,
  resolveStackItemFollow,
  resolveStackItemOpacity,
  resolveStackItemPointerEvents,
  resolveStackItemWindow,
  takeTreePage,
  validateCommand,
  type LayoutCommand,
  type LayoutDoc,
  type LayoutNode,
  type LayoutTreeRow,
  type Layer,
  type LayerId,
  type LayerWindow,
  type NodeId,
  type StackItem,
  type StripPosition,
} from "@niri-layout/core";
import type { I18n } from "@niri-layout/i18n";
import type { CellGrid, TuiRect } from "../frame.ts";
import type { TuiHitMap } from "../types.ts";
import type { TuiTheme } from "../theme.ts";
import { stringDisplayWidth, truncateDisplay } from "../width.ts";

export const LAYERS_PANEL_PAGE_SIZE = 60;

export interface LayersOverlayState {
  open: boolean;
  selectedLayerId: LayerId | null;
  selectedNodeId: NodeId | null;
  scrollTop: number;
  showHidden: boolean;
  /** Legacy stack expansion set kept in sync with `expandedIds`. */
  expandedStacks: Set<NodeId>;
  /** Lazy tree expanded row ids/keys (`layer:*`, `node:*`, item ids). */
  expandedIds: Set<string>;
  pageLimit: number;
  query: string;
  searchEditing: boolean;
  /** Floating HUD offset from the centered base, clamped to viewport. */
  offsetX: number;
  offsetY: number;
  renamingLayerId: LayerId | null;
  renameBuffer: string;
}

export interface LayersOverlayProviders {
  moveLinkedLayers?: ReadonlySet<LayerId> | readonly LayerId[];
  syncHidden?: boolean;
}

export interface LayersOverlayRenderOptions {
  stripPosition?: StripPosition;
}

export function createLayersOverlayState(): LayersOverlayState {
  return {
    open: false,
    selectedLayerId: null,
    selectedNodeId: null,
    scrollTop: 0,
    showHidden: false,
    expandedStacks: new Set<NodeId>(),
    expandedIds: new Set<string>(),
    pageLimit: LAYERS_PANEL_PAGE_SIZE,
    query: "",
    searchEditing: false,
    offsetX: 0,
    offsetY: 0,
    renamingLayerId: null,
    renameBuffer: "",
  };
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

function finiteOr(value: number | undefined, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function roundPercent(value: number): number {
  return Math.round(value * 100) / 100;
}

/** Ensure fresh state expands every StackNode layer group recursively. */
export function collectStackIdsForExpansion(
  doc: LayoutDoc,
  showHidden = false,
): Set<NodeId> {
  const result = new Set<NodeId>();
  const visitNode = (nodeId: NodeId): void => {
    if (!showHidden && isHiddenId(nodeId)) return;
    const node = doc.nodes[nodeId];
    if (!node || node.kind !== "stack") return;
    result.add(node.id);
    for (const item of node.items) {
      if (!showHidden && (isHiddenId(item.id) || isHiddenId(item.nodeId))) continue;
      visitNode(item.nodeId);
    }
  };
  for (const layer of doc.layers) {
    if (!showHidden && isHiddenId(layer.id)) continue;
    visitNode(layer.rootId);
  }
  return result;
}

function linkedSetOf(linked: LayersOverlayProviders["moveLinkedLayers"]): Set<LayerId> {
  if (!linked) return new Set();
  return linked instanceof Set ? new Set(linked) : new Set(linked);
}

function stackItemName(doc: LayoutDoc, item: StackItem): string {
  const explicit = typeof item.name === "string" ? item.name.trim() : "";
  if (explicit.length > 0) return explicit;
  const node = doc.nodes[item.nodeId];
  if (node?.kind === "pane") return node.title?.trim() || item.id;
  if (node?.kind === "pipe") return node.label?.trim() || item.id;
  if (node?.kind === "stack") return node.label?.trim() || item.id;
  return item.id;
}

function effectiveExpandedIds(
  doc: LayoutDoc,
  state: Pick<LayersOverlayState, "expandedIds" | "expandedStacks"> & {
    expandedIds?: Set<string>;
    expandedStacks?: Set<NodeId>;
  },
): Set<string> {
  const expanded = new Set<string>(state.expandedIds ?? []);
  for (const stackId of state.expandedStacks ?? []) {
    expanded.add(stackId);
    expanded.add(`${"node"}:${stackId}`);
  }
  // Group layers (root StackNode) auto-expand when their stack is expanded so
  // the layer's stack items stay reachable (mirrors the legacy layer panel).
  for (const layer of doc.layers) {
    const root = doc.nodes[layer.rootId];
    if (root?.kind === "stack" && (expanded.has(root.id) || expanded.has(layer.id))) {
      expanded.add(layer.id);
    }
  }
  return expanded;
}

function collectLayerTreePage(
  doc: LayoutDoc,
  state: LayersOverlayState,
): { rows: LayoutTreeRow[]; hasMore: boolean } {
  const limit = Math.max(
    1,
    Math.floor(Number.isFinite(state.pageLimit) ? state.pageLimit : LAYERS_PANEL_PAGE_SIZE),
  );
  const scope = { kind: "global-layers" } as const;
  const showHidden = state.showHidden;
  const query = typeof state.query === "string" ? state.query.trim().toLowerCase() : "";
  if (query.length > 0) {
    const filtered = (function* (): Generator<LayoutTreeRow> {
      const iter = iterateLayoutTree(doc, {
        scope,
        expandAll: true,
        ...(showHidden ? { showHidden: true } : {}),
      });
      for (const row of iter) {
        const paneId =
          row.kind === "pane" ? row.id : row.kind === "stack-item" ? row.paneId : undefined;
        const pane = paneId ? doc.nodes[paneId] : undefined;
        const paneType = pane?.kind === "pane" ? pane.paneType ?? "" : "";
        const haystack = `${row.label}\n${row.id}\n${paneType}`.toLowerCase();
        if (haystack.includes(query)) yield row;
      }
    })();
    return takeTreePage(filtered, limit);
  }
  const iter = iterateLayoutTree(doc, {
    scope,
    expandedIds: effectiveExpandedIds(doc, state),
    ...(showHidden ? { showHidden: true } : {}),
  });
  return takeTreePage(iter, limit);
}

function rowFromTree(
  doc: LayoutDoc,
  row: LayoutTreeRow,
  linked: Set<LayerId>,
): LayerRowView | null {
  const layer = row.layerId
    ? doc.layers.find((entry) => entry.id === row.layerId)
    : undefined;
  if (!layer) return null;
  if (row.kind === "layer") {
    const rootStack = getStack(doc, layer.rootId);
    const visible = isLayerVisible(layer);
    const window = resolveLayerWindow(layer);
    const linkedRow = !layer.detached && linked.has(layer.id);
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
    const linkedRow = linked.has(item.id);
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

export function buildLayerRows(
  doc: LayoutDoc,
  state: Pick<LayersOverlayState, "showHidden" | "expandedStacks"> &
    Partial<Pick<LayersOverlayState, "expandedIds" | "pageLimit" | "query">>,
  providers: LayersOverlayProviders = {},
): LayerRowView[] {
  const pageState = {
    showHidden: state.showHidden,
    expandedStacks: state.expandedStacks,
    expandedIds: state.expandedIds ?? new Set<string>(),
    pageLimit: state.pageLimit ?? LAYERS_PANEL_PAGE_SIZE,
    query: state.query ?? "",
  } as LayersOverlayState;
  const linked = linkedSetOf(providers.moveLinkedLayers);
  const page = collectLayerTreePage(doc, pageState);
  const rows: LayerRowView[] = [];
  for (const treeRow of page.rows) {
    const mapped = rowFromTree(doc, treeRow, linked);
    if (mapped) rows.push(mapped);
  }
  return rows;
}

export function layerRowLineText(row: LayerRowView): string {
  const indent = "  ".repeat(row.depth);
  const active = row.active ? "●" : " ";
  const eye = row.visible ? "●" : "○";
  const lock = row.locked ? "🔒" : "·";
  const follow = row.follow ? "⚓" : "↕";
  const link = row.linked ? "[M]" : "[ ]";
  const toggle = row.group ? (row.expanded ? "▾" : "▸") : " ";
  const badges: string[] = [];
  if (row.active) badges.push("ACTIVE");
  if (row.group) badges.push(`GROUP(${row.childCount})`);
  if (row.window) badges.push("WIN");
  if (row.minimized) badges.push("MIN");
  if (row.maximized) badges.push("MAX");
  if (row.hidden) badges.push("HIDDEN");
  if (row.locked) badges.push("THROUGH");
  if (!row.follow) badges.push("PINNED");
  if (row.linked) badges.push("LINKED");
  return `${indent}${toggle}${active}${eye}${lock}${follow}${link} ${row.name}${badges.length ? ` [${badges.join(" ")}]` : ""}`;
}

export interface LayersOverlayMetrics {
  box: TuiRect;
  contentTop: number;
  listHeight: number;
  rows: LayerRowView[];
  maxScroll: number;
  hasMore: boolean;
  headerY: number;
  dividerY: number;
  closeRect: TuiRect;
  searchY: number;
  propsY: number;
  footerY: number;
  metaY: number;
  listTop: number;
}

function panelDimensions(cols: number, rows: number): { width: number; height: number; baseX: number; baseY: number } {
  const maxWidth = Math.max(1, cols);
  const maxHeight = Math.max(1, rows);
  const width = Math.max(1, Math.min(maxWidth, Math.max(24, Math.min(Math.max(1, cols - 2), 84))));
  const height = Math.max(1, Math.min(maxHeight, Math.max(8, Math.min(Math.max(1, rows - 2), 28))));
  return {
    width,
    height,
    baseX: Math.max(0, Math.floor((cols - width) / 2)),
    baseY: Math.max(0, Math.floor((rows - height) / 2)),
  };
}

/** Clamp the floating HUD offset so the panel stays within the viewport. */
export function clampLayersOffset(
  cols: number,
  rows: number,
  offsetX: number,
  offsetY: number,
): { offsetX: number; offsetY: number } {
  const { width, height, baseX, baseY } = panelDimensions(cols, rows);
  const minX = -baseX;
  const maxX = Math.max(minX, cols - width - baseX);
  const minY = -baseY;
  const maxY = Math.max(minY, rows - height - baseY);
  return {
    offsetX: Math.min(maxX, Math.max(minX, Math.round(finiteOr(offsetX, 0)))),
    offsetY: Math.min(maxY, Math.max(minY, Math.round(finiteOr(offsetY, 0)))),
  };
}

function panelBox(cols: number, rows: number, state: Pick<LayersOverlayState, "offsetX" | "offsetY">): TuiRect {
  const dims = panelDimensions(cols, rows);
  const offset = clampLayersOffset(cols, rows, state.offsetX, state.offsetY);
  return {
    x: dims.baseX + offset.offsetX,
    y: dims.baseY + offset.offsetY,
    width: dims.width,
    height: dims.height,
  };
}

function layersLayout(
  box: TuiRect,
  stripPosition: StripPosition | undefined,
  listLength: number,
): Omit<LayersOverlayMetrics, "rows" | "hasMore"> {
  const headerAtBottom = stripPosition === "bottom";
  const left = box.x + 2;
  const width = Math.max(1, box.width - 4);
  const closeRect: TuiRect = {
    x: box.x + box.width - 4,
    y: box.y + 1,
    width: 3,
    height: 1,
  };
  let headerY: number;
  let dividerY: number;
  let searchY: number;
  let propsY: number;
  let footerY: number;
  let metaY: number;
  let listTop: number;
  let listBottom: number;
  if (headerAtBottom) {
    headerY = box.y + box.height - 2;
    dividerY = Math.max(box.y + 1, headerY - 1);
    footerY = Math.max(box.y + 1, dividerY - 1);
    metaY = Math.max(box.y + 1, footerY - 1);
    searchY = box.y + 1;
    propsY = Math.min(metaY, box.y + 2);
    listTop = propsY + 1;
    listBottom = metaY;
  } else {
    headerY = box.y + 1;
    dividerY = Math.min(box.y + box.height - 2, headerY + 1);
    searchY = Math.min(box.y + box.height - 2, dividerY + 1);
    propsY = Math.min(box.y + box.height - 2, searchY + 1);
    footerY = box.y + box.height - 2;
    metaY = Math.max(box.y + 1, footerY - 1);
    listTop = Math.min(propsY + 1, metaY);
    listBottom = metaY;
  }
  closeRect.y = headerY;
  const listHeight = Math.max(1, listBottom - listTop);
  const maxScroll = Math.max(0, listLength - listHeight);
  void left;
  void width;
  return {
    box,
    contentTop: listTop,
    listHeight,
    maxScroll,
    headerY,
    dividerY,
    closeRect,
    searchY,
    propsY,
    footerY,
    metaY,
    listTop,
  };
}

export function layersOverlayMetrics(
  cols: number,
  rows: number,
  doc: LayoutDoc,
  state: LayersOverlayState,
  providers: LayersOverlayProviders = {},
  options: LayersOverlayRenderOptions = {},
): LayersOverlayMetrics {
  const box = panelBox(cols, rows, state);
  const linked = linkedSetOf(providers.moveLinkedLayers);
  const page = collectLayerTreePage(doc, state);
  const rowsList: LayerRowView[] = [];
  for (const treeRow of page.rows) {
    const mapped = rowFromTree(doc, treeRow, linked);
    if (mapped) rowsList.push(mapped);
  }
  const layout = layersLayout(box, options.stripPosition, rowsList.length);
  return { ...layout, rows: rowsList, hasMore: page.hasMore };
}

export function renderLayersOverlay(
  grid: CellGrid,
  cols: number,
  rows: number,
  doc: LayoutDoc,
  state: LayersOverlayState,
  hitMap: TuiHitMap,
  theme: TuiTheme,
  i18n: I18n,
  providers: LayersOverlayProviders = {},
  options: LayersOverlayRenderOptions = {},
): LayersOverlayMetrics {
  const metrics = layersOverlayMetrics(cols, rows, doc, state, providers, options);
  const {
    box,
    contentTop,
    listHeight,
    rows: list,
    headerY,
    dividerY,
    closeRect,
    searchY,
    propsY,
    footerY,
    metaY,
  } = metrics;
  const tr = (key: string, fallback: string): string => {
    const value = i18n.t(key);
    return value === key ? fallback : value;
  };
  hitMap.add({
    kind: "overlay",
    rect: { x: 0, y: 0, width: cols, height: rows },
    action: "layers-backdrop",
    meta: { overlay: "layers" },
  });
  grid.fill(box, " ", { fg: theme.fg, bg: theme.overlayBg });
  grid.box(box, { fg: theme.borderActive, bg: theme.overlayBg }, "single");

  // Unified pane-style title bar (same surface tokens as active pane headers),
  // aligned to the root strip position, with a subtle divider below/above it.
  grid.fill(
    { x: box.x + 1, y: headerY, width: Math.max(0, box.width - 2), height: 1 },
    " ",
    { fg: theme.fg, bg: theme.paneHeaderBgActive },
  );
  const title = truncateDisplay(
    ` ${tr("demo.layers.title", "Layers")} (${doc.layers.length}) `,
    Math.max(0, box.width - 8),
    "…",
  );
  grid.text(box.x + 2, headerY, title, {
    fg: theme.accent,
    bg: theme.paneHeaderBgActive,
    bold: true,
  }, Math.max(0, box.width - 8));
  hitMap.add({
    kind: "overlay",
    rect: {
      x: box.x + 1,
      y: headerY,
      width: Math.max(1, closeRect.x - (box.x + 1)),
      height: 1,
    },
    action: "layers-drag-title",
    meta: { overlay: "layers" },
  });
  const alignedClose: TuiRect = { ...closeRect, y: headerY };
  grid.text(alignedClose.x, alignedClose.y, "[×]", {
    fg: theme.danger,
    bg: theme.paneHeaderBgActive,
    bold: true,
  });
  hitMap.add({
    kind: "overlay",
    rect: alignedClose,
    action: "layers-close",
    meta: { overlay: "layers" },
  });
  if (box.width > 2) {
    grid.fill(
      { x: box.x + 1, y: dividerY, width: box.width - 2, height: 1 },
      "─",
      { fg: theme.border, bg: theme.overlayBg },
    );
  }

  // Inline search filter row.
  const searchLabel = state.searchEditing
    ? ` / [${state.query}▏]`
    : ` / ${state.query || tr("demo.layers.search.placeholder", "search…")}`;
  grid.text(
    box.x + 2,
    searchY,
    truncateDisplay(searchLabel, Math.max(0, box.width - 4), "…"),
    { fg: theme.fg, bg: theme.overlayBg, bold: state.searchEditing },
    Math.max(0, box.width - 4),
  );
  hitMap.add({
    kind: "overlay",
    rect: { x: box.x + 2, y: searchY, width: Math.max(1, box.width - 4), height: 1 },
    action: "layers-search-edit",
    meta: { overlay: "layers" },
  });

  // Selected-layer properties summary + opacity controls.
  const selectedRow =
    list.find((row) => row.rowId === state.selectedLayerId) ??
    list.find((row) => row.kind === "layer" && row.active) ??
    list[0];
  if (selectedRow) {
    const summary = `${selectedRow.name} · ${selectedRow.opacityPercent}%${selectedRow.window ? " · WIN" : ""}${selectedRow.minimized ? " · MIN" : ""}${selectedRow.maximized ? " · MAX" : ""}${selectedRow.group ? " · GROUP" : ""}`;
    grid.text(
      box.x + 2,
      propsY,
      truncateDisplay(summary, Math.max(0, box.width - 24), "…"),
      { fg: theme.fg, bg: theme.overlayBg, bold: true },
      Math.max(0, box.width - 24),
    );
    const minusRect: TuiRect = { x: box.x + box.width - 20, y: propsY, width: 3, height: 1 };
    const valueRect: TuiRect = { x: box.x + box.width - 16, y: propsY, width: 5, height: 1 };
    const plusRect: TuiRect = { x: box.x + box.width - 10, y: propsY, width: 3, height: 1 };
    grid.text(minusRect.x, propsY, "[-]", { fg: theme.accent, bg: theme.overlayBg });
    grid.text(valueRect.x, propsY, `${selectedRow.opacityPercent}%`.padStart(4, " "), {
      fg: theme.fg,
      bg: theme.overlayBg,
    });
    grid.text(plusRect.x, propsY, "[+]", { fg: theme.accent, bg: theme.overlayBg });
    hitMap.add({
      kind: "overlay",
      rect: minusRect,
      action: "layers-opacity-minus",
      meta: { rowId: selectedRow.rowId, layerId: selectedRow.layerId, nodeId: selectedRow.nodeId },
    });
    hitMap.add({
      kind: "overlay",
      rect: valueRect,
      action: "layers-opacity-reset",
      meta: { rowId: selectedRow.rowId, layerId: selectedRow.layerId, nodeId: selectedRow.nodeId },
    });
    hitMap.add({
      kind: "overlay",
      rect: plusRect,
      action: "layers-opacity-plus",
      meta: { rowId: selectedRow.rowId, layerId: selectedRow.layerId, nodeId: selectedRow.nodeId },
    });
  }

  const scroll = Math.max(0, Math.min(metrics.maxScroll, Math.floor(state.scrollTop)));
  const contentLeft = box.x + 2;
  const contentWidth = Math.max(1, box.width - 4);
  const contentRight = contentLeft + contentWidth;

  grid.withClip(
    { x: box.x + 1, y: contentTop, width: Math.max(0, box.width - 2), height: listHeight },
    () => {
      for (let line = 0; line < listHeight; line += 1) {
        const rowIndex = scroll + line;
        const row = list[rowIndex];
        if (!row) break;
        const y = contentTop + line;
        const selected = row.rowId === state.selectedLayerId;
        const rowMeta = {
          rowId: row.rowId,
          layerId: row.layerId,
          nodeId: row.nodeId,
          treeKey: row.treeKey,
          treeKind: row.treeKind,
          ...(row.paneId ? { paneId: row.paneId } : {}),
          ...(row.stackId ? { stackId: row.stackId } : {}),
          ...(row.itemId ? { itemId: row.itemId } : {}),
          rowIndex,
          overlay: "layers",
        };
        if (selected) {
          grid.fill({ x: contentLeft, y, width: contentWidth, height: 1 }, " ", {
            fg: theme.fg,
            bg: theme.tabActiveBg,
          });
        }
        const bg = selected ? theme.tabActiveBg : theme.overlayBg;
        let x = contentLeft;

        // Indented tree lines (depth guides + connector).
        const indentWidth = Math.min(Math.max(0, row.depth) * 2, Math.max(0, contentWidth - 18));
        if (indentWidth > 0) {
          const prefix = "│ ".repeat(Math.max(1, Math.floor(indentWidth / 2))).slice(0, indentWidth);
          grid.text(x, y, prefix, { fg: theme.border, bg }, indentWidth);
          x += indentWidth;
        }

        if (row.hasChildren) {
          const toggleAction =
            row.treeKind === "stack" && row.stackId
              ? "layers-toggle-group"
              : "layers-toggle-node";
          const toggleMeta = {
            ...rowMeta,
            ...(row.treeKind === "stack" && row.stackId ? { stackId: row.stackId } : {}),
          };
          grid.text(x, y, row.expanded ? "▾" : "▸", {
            fg: theme.accent,
            bg,
            bold: true,
          }, 1);
          hitMap.add({
            kind: "overlay",
            rect: { x, y, width: 1, height: 1 },
            action: toggleAction,
            meta: toggleMeta,
          });
          x += 1;
        } else {
          x += 1;
        }
        // One clean breathing cell after the disclosure column.
        x += 1;

        const addControl = (
          text: string,
          action: string,
          metaOverride: Record<string, unknown> = rowMeta,
          gap = 1,
        ): void => {
          if (x >= contentRight) return;
          const width = Math.max(1, stringDisplayWidth(text));
          grid.text(x, y, truncateDisplay(text, width, "…"), {
            fg: theme.accent,
            bg,
            bold: false,
          }, width);
          hitMap.add({
            kind: "overlay",
            rect: { x, y, width, height: 1 },
            action,
            meta: metaOverride,
          });
          x += width + gap;
        };

        const isLayerRow = row.kind === "layer";
        const isStackItemRow = row.treeKind === "stack-item" && Boolean(row.stackId && row.itemId);
        let rightX = contentRight;

        if (isLayerRow || isStackItemRow) {
          addControl(row.visible ? "●" : "○", "layers-eye");
          addControl(row.locked ? "🔒" : "·", "layers-lock");
          addControl(row.follow ? "⚓" : "↕", "layers-follow");
          if (isLayerRow) addControl(row.linked ? "[M]" : "[ ]", "layers-draggable");
          // Extra separation between control cluster and name.
          x += 1;

          // Right-side opacity controls for layer/stack-item rows.
          const opacityWidth = 9;
          rightX = Math.max(x, contentRight - opacityWidth);
          if (rightX > x) {
            const minusX = rightX;
            const valueX = minusX + 2;
            const plusX = valueX + 5;
            grid.text(minusX, y, "←", { fg: theme.accent, bg, bold: true });
            grid.text(valueX, y, `${row.opacityPercent}%`.padStart(4, " "), {
              fg: theme.fg,
              bg,
            }, 4);
            grid.text(plusX, y, "→", { fg: theme.accent, bg, bold: true });
            hitMap.add({
              kind: "overlay",
              rect: { x: minusX, y, width: 1, height: 1 },
              action: "layers-opacity-minus",
              meta: rowMeta,
            });
            hitMap.add({
              kind: "overlay",
              rect: { x: valueX, y, width: 4, height: 1 },
              action: "layers-opacity-reset",
              meta: rowMeta,
            });
            hitMap.add({
              kind: "overlay",
              rect: { x: plusX, y, width: 1, height: 1 },
              action: "layers-opacity-plus",
              meta: rowMeta,
            });
          } else {
            rightX = contentRight;
          }
        } else {
          // Child pipe/pane/stack rows: indent + disclosure + type icon + name
          // on the left, right-aligned action buttons with 1-cell gaps.
          const icon =
            row.treeKind === "pipe" ? "▤" : row.treeKind === "stack" ? "▣" : "▢";
          if (x < contentRight) {
            grid.text(x, y, icon, { fg: theme.muted, bg }, 1);
            x += 2;
          }
          const actions: Array<{
            text: string;
            action: string;
            meta: Record<string, unknown>;
          }> = [];
          if (row.treeKind === "pipe") {
            actions.push({
              text: "[⚙]",
              action: "layers-open-pipe-settings",
              meta: { ...rowMeta, pipeId: row.nodeId },
            });
          }
          actions.push({
            text: "[Open]",
            action: "layers-open-node",
            meta: {
              ...rowMeta,
              ...(row.paneId ? { paneId: row.paneId } : {}),
            },
          });
          const disabledClose = row.closeable === false;
          actions.push({
            text: "[×]",
            action: disabledClose ? "layers-close-node-disabled" : "layers-close-node",
            meta: { ...rowMeta, closeable: !disabledClose },
          });
          const actionWidths = actions.map((action) =>
            Math.max(1, stringDisplayWidth(action.text)),
          );
          const actionsTotal =
            actionWidths.reduce((sum, width) => sum + width, 0) +
            Math.max(0, actions.length - 1);
          const actionsX = contentRight - actionsTotal;
          if (actionsX > x) {
            let drawX = actionsX;
            for (let index = 0; index < actions.length; index += 1) {
              const action = actions[index]!;
              const width = actionWidths[index]!;
              grid.text(
                drawX,
                y,
                truncateDisplay(action.text, width, "…"),
                { fg: theme.accent, bg, bold: false },
                width,
              );
              hitMap.add({
                kind: "overlay",
                rect: { x: drawX, y, width, height: 1 },
                action: action.action,
                meta: action.meta,
              });
              drawX += width + 1;
            }
            rightX = actionsX - 1;
          }
        }

        const nameAreaEnd = Math.max(x, rightX - 1);
        const nameAreaWidth = Math.max(0, nameAreaEnd - x);
        const badges: string[] = [];
        if (row.active) badges.push("ACTIVE");
        if (row.group) badges.push(`GROUP(${row.childCount})`);
        if (row.window) badges.push("WIN");
        if (row.minimized) badges.push("MIN");
        if (row.maximized) badges.push("MAX");
        if (row.hidden) badges.push("HIDDEN");
        if (row.locked) badges.push("THROUGH");
        if (!row.follow) badges.push("PINNED");
        if (row.linked) badges.push("LINKED");
        const badgeText = badges.length > 0 ? ` [${badges.join(" ")}]` : "";
        const renaming = state.renamingLayerId === row.rowId;
        const nameText = renaming ? `[${state.renameBuffer}▏]` : row.name;
        const badgeWidth = Math.min(
          stringDisplayWidth(badgeText),
          Math.max(0, Math.floor(nameAreaWidth * 0.6)),
        );
        const nameWidth = Math.max(0, nameAreaWidth - badgeWidth);
        const shownBadge = badgeText ? truncateDisplay(badgeText, badgeWidth, "…") : "";
        const shownName = truncateDisplay(nameText, nameWidth, "…");
        const nameStyle = {
          fg: renaming ? theme.accent : row.active ? theme.accent : row.hidden ? theme.muted : theme.fg,
          bg,
          bold: row.active || renaming,
        };
        grid.text(x, y, shownName, nameStyle, nameWidth);
        if (badgeWidth > 0) {
          grid.text(x + nameWidth, y, shownBadge, { fg: theme.muted, bg }, badgeWidth);
        }
        hitMap.add({
          kind: "overlay",
          rect: {
            x,
            y,
            width: Math.max(1, nameAreaWidth),
            height: 1,
          },
          action: "layers-select",
          meta: rowMeta,
        });
      }
    },
  );

  const selected = selectedRow;
  const linked = linkedSetOf(providers.moveLinkedLayers);
  const selectedLayerRow =
    selected && selected.kind === "layer"
      ? doc.layers.find((entry) => entry.id === selected.layerId)
      : null;
  const groupCandidates =
    linked.size > 0
      ? [...linked].filter((id) => {
          const layer = doc.layers.find((entry) => entry.id === id);
          return Boolean(layer && layer.detached !== true);
        })
      : selectedLayerRow && selectedLayerRow.detached !== true
        ? [selectedLayerRow.id]
        : [];
  const canGroup = groupCandidates.length > 0 &&
    validateCommand(doc, {
      type: "group-layers",
      layerIds: groupCandidates,
      groupLayerId: `${groupCandidates[0]}-grp-preview`,
      stackId: `${groupCandidates[0]}-stack-preview`,
    }) === null;
  const canUngroup = Boolean(
    selectedLayerRow &&
      getStack(doc, selectedLayerRow.rootId) &&
      validateCommand(doc, { type: "ungroup-layers", layerId: selectedLayerRow.id }) === null,
  );
  const canDelete = Boolean(
    selectedLayerRow &&
      !selectedLayerRow.detached &&
      validateCommand(doc, { type: "remove-layer", layerId: selectedLayerRow.id }) === null,
  );
  const canDuplicate = Boolean(selectedLayerRow && !selectedLayerRow.detached);
  const layerIndex = selectedLayerRow ? doc.layers.indexOf(selectedLayerRow) : -1;
  const canMoveUp = Boolean(selectedLayerRow && layerIndex < doc.layers.length - 1);
  const canMoveDown = Boolean(selectedLayerRow && layerIndex > 0);

  const footerButtons: Array<{ label: string; action: string; enabled: boolean }> = [
    { label: tr("demo.layers.new", "New"), action: "layers-new", enabled: true },
    { label: tr("demo.layers.duplicate", "Dup"), action: "layers-duplicate", enabled: canDuplicate },
    { label: tr("demo.layers.delete", "Del"), action: "layers-delete", enabled: canDelete },
    { label: "Up", action: "layers-move-up", enabled: canMoveUp },
    { label: "Down", action: "layers-move-down", enabled: canMoveDown },
    { label: tr("demo.layers.group", "Group"), action: "layers-group", enabled: canGroup },
    { label: tr("demo.layers.ungroup", "Ungroup"), action: "layers-ungroup", enabled: canUngroup },
    { label: tr("demo.layers.fit", "Fit"), action: "layers-fit", enabled: doc.layers.some(isLayerLive) },
  ];
  let fx = contentLeft;
  for (const button of footerButtons) {
    const token = `[${button.label}]`;
    const width = Math.max(1, stringDisplayWidth(token));
    if (fx + width > contentRight) break;
    grid.text(fx, footerY, token, {
      fg: button.enabled ? theme.accent : theme.muted,
      bg: theme.overlayBg,
      bold: button.enabled,
    }, width);
    if (button.enabled) {
      hitMap.add({
        kind: "overlay",
        rect: { x: fx, y: footerY, width, height: 1 },
        action: button.action,
        meta: {
          overlay: "layers",
          ...(selected
            ? {
                rowId: selected.rowId,
                layerId: selected.layerId,
                nodeId: selected.nodeId,
                ...(selected.stackId ? { stackId: selected.stackId } : {}),
              }
            : {}),
        },
      });
    }
    fx += width + 1;
  }

  let mx = contentLeft;
  const showHiddenText = `${state.showHidden ? "[x]" : "[ ]"} ${tr("demo.layers.meta.showHidden", "Show hidden (_)")}`;
  const showWidth = Math.min(stringDisplayWidth(showHiddenText), Math.max(0, contentRight - mx));
  if (showWidth > 0) {
    grid.text(mx, metaY, truncateDisplay(showHiddenText, showWidth, "…"), {
      fg: theme.fg,
      bg: theme.overlayBg,
    }, showWidth);
    hitMap.add({
      kind: "overlay",
      rect: { x: mx, y: metaY, width: showWidth, height: 1 },
      action: "layers-toggle-show-hidden",
      meta: { overlay: "layers" },
    });
    mx += showWidth + 2;
  }
  const syncText = `${providers.syncHidden ? "[x]" : "[ ]"} ${tr("demo.layers.meta.syncHidden", "Sync _ state")}`;
  const syncWidth = Math.min(stringDisplayWidth(syncText), Math.max(0, contentRight - mx));
  if (syncWidth > 0) {
    grid.text(mx, metaY, truncateDisplay(syncText, syncWidth, "…"), {
      fg: theme.fg,
      bg: theme.overlayBg,
    }, syncWidth);
    hitMap.add({
      kind: "overlay",
      rect: { x: mx, y: metaY, width: syncWidth, height: 1 },
      action: "layers-toggle-sync-hidden",
      meta: { overlay: "layers" },
    });
    mx += syncWidth + 2;
  }
  if (metrics.hasMore && mx < contentRight) {
    const moreText = "[ Load more ]";
    const moreWidth = Math.min(stringDisplayWidth(moreText), contentRight - mx);
    grid.text(mx, metaY, truncateDisplay(moreText, moreWidth, "…"), {
      fg: theme.accent,
      bg: theme.overlayBg,
      bold: true,
    }, moreWidth);
    hitMap.add({
      kind: "overlay",
      rect: { x: mx, y: metaY, width: Math.max(1, moreWidth), height: 1 },
      action: "layers-load-more",
      meta: { overlay: "layers" },
    });
  }
  if (metrics.maxScroll > 0) {
    const thumbRow =
      contentTop + Math.round((scroll / metrics.maxScroll) * Math.max(0, listHeight - 1));
    grid.putChar(box.x + box.width - 1, thumbRow, "█", {
      fg: theme.accent,
      bg: theme.overlayBg,
    });
  }
  return metrics;
}

// --- pure document planners ------------------------------------------------

function uniqueId(doc: LayoutDoc, prefix: string, extra: Iterable<string> = []): string {
  const used = new Set<string>([
    ...doc.layers.map((layer) => layer.id),
    ...Object.keys(doc.nodes),
    ...extra,
  ]);
  for (const node of Object.values(doc.nodes)) {
    if (node.kind === "stack") {
      for (const item of node.items) used.add(item.id);
    }
  }
  let index = 1;
  while (used.has(`${prefix}-${index}`)) index += 1;
  return `${prefix}-${index}`;
}

export function nextLayerInsertionIndex(doc: Pick<LayoutDoc, "layers">): number {
  let index = doc.layers.length;
  while (index > 0 && isHiddenId(doc.layers[index - 1]!.id)) index -= 1;
  return index;
}

export function planNewLayerCommand(
  doc: LayoutDoc,
  viewport: { width: number; height: number } = { width: 1280, height: 720 },
): Extract<LayoutCommand, { type: "insert-layer" }> | null {
  const usedExtra: string[] = [];
  const layerId = uniqueId(doc, "layer", usedExtra);
  usedExtra.push(layerId);
  const rootId = uniqueId(doc, "pipe", usedExtra);
  let world = { x: 0, y: 0 };
  const live = doc.layers.filter(isLayerLive);
  if (live.length > 0) {
    let right = Number.NEGATIVE_INFINITY;
    let top = Number.POSITIVE_INFINITY;
    for (const layer of live) {
      const origin = resolveLayerWorld(layer);
      const width = layer.window?.width ?? viewport.width;
      right = Math.max(right, origin.x + width);
      top = Math.min(top, origin.y);
    }
    if (Number.isFinite(right) && Number.isFinite(top)) {
      world = { x: Math.round(right + 64), y: Math.round(top) };
    }
  }
  const root = createPipe({
    id: rootId,
    flowAxis: "x",
    label: nextRootPipeLabel(doc.nodes),
  });
  const layer: Layer = { id: layerId, rootId, activePaneId: null };
  if (world.x !== 0 || world.y !== 0) layer.world = world;
  const command: Extract<LayoutCommand, { type: "insert-layer" }> = {
    type: "insert-layer",
    layer,
    nodes: { [rootId]: root },
    index: nextLayerInsertionIndex(doc),
  };
  return validateCommand(doc, command) === null ? command : null;
}

export function planDuplicateLayerCommand(
  doc: LayoutDoc,
  sourceLayerId: LayerId,
): Extract<LayoutCommand, { type: "insert-layer" }> | null {
  const source = doc.layers.find((layer) => layer.id === sourceLayerId);
  if (!source) return null;
  const sourceRoot = doc.nodes[source.rootId];
  if (!sourceRoot || sourceRoot.kind !== "pipe") return null;
  const used = new Set<string>([
    ...doc.layers.map((layer) => layer.id),
    ...Object.keys(doc.nodes),
  ]);
  for (const node of Object.values(doc.nodes)) {
    if (node.kind === "stack") for (const item of node.items) used.add(item.id);
  }
  const counters = { pane: 0, pipe: 0, stack: 0 };
  const allocate = (kind: "pane" | "pipe" | "stack"): string => {
    const prefix = kind === "pane" ? "copy-pane" : kind === "pipe" ? "copy-pipe" : "copy-stack";
    let index = counters[kind];
    let candidate = "";
    do {
      index += 1;
      candidate = `${prefix}-${index}`;
    } while (used.has(candidate));
    counters[kind] = index;
    used.add(candidate);
    return candidate;
  };
  const idMap = new Map<string, string>();
  const visit = (id: string): void => {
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
  visit(source.rootId);
  const nodes: Record<string, LayoutNode> = {};
  for (const [oldId, newId] of idMap) {
    const node = doc.nodes[oldId];
    if (!node) continue;
    if (node.kind === "pipe") {
      const children = node.children
        .map((childId) => idMap.get(childId))
        .filter((childId): childId is string => childId !== undefined);
      nodes[newId] = { ...node, id: newId, children };
    } else if (node.kind === "stack") {
      const items = node.items
        .map((item) => {
          const mapped = idMap.get(item.nodeId);
          return mapped ? { ...item, nodeId: mapped } : null;
        })
        .filter((item): item is StackItem => item !== null);
      nodes[newId] = { ...node, id: newId, items };
    } else {
      const mappedStack = node.stackId ? idMap.get(node.stackId) : undefined;
      nodes[newId] = mappedStack
        ? { ...node, id: newId, stackId: mappedStack }
        : { ...node, id: newId };
    }
  }
  const rootId = idMap.get(source.rootId);
  if (!rootId || !nodes[rootId]) return null;
  const mappedActive = source.activePaneId ? idMap.get(source.activePaneId) ?? null : null;
  const firstMapped = [...idMap.entries()].find(
    ([oldId]) => doc.nodes[oldId]?.kind === "pane",
  );
  const activePaneId = mappedActive ?? firstMapped?.[1] ?? null;
  let layerId = `${sourceLayerId}-copy`;
  if (used.has(layerId) || doc.layers.some((layer) => layer.id === layerId)) {
    let index = 2;
    while (
      used.has(`${sourceLayerId}-copy-${index}`) ||
      doc.layers.some((layer) => layer.id === `${sourceLayerId}-copy-${index}`)
    ) {
      index += 1;
    }
    layerId = `${sourceLayerId}-copy-${index}`;
  }
  const nextLayer: Layer = { id: layerId, rootId, activePaneId };
  if (source.name && source.name.trim().length > 0) nextLayer.name = `${source.name.trim()} copy`;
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
  return validateCommand(doc, command) === null ? command : null;
}

export function groupCandidateLayers(
  doc: LayoutDoc,
  state: LayersOverlayState,
  providers: LayersOverlayProviders,
): LayerId[] {
  const linked = linkedSetOf(providers.moveLinkedLayers);
  if (linked.size > 0) {
    return [...linked].filter((id) => {
      const layer = doc.layers.find((entry) => entry.id === id);
      return Boolean(layer && layer.detached !== true);
    });
  }
  const selected = state.selectedLayerId;
  const layer = selected ? doc.layers.find((entry) => entry.id === selected) : null;
  return layer && layer.detached !== true ? [layer.id] : [];
}

export function planGroupCommand(
  doc: LayoutDoc,
  layerIds: readonly LayerId[],
): Extract<LayoutCommand, { type: "group-layers" }> | null {
  if (layerIds.length === 0) return null;
  const extra: string[] = [];
  const groupLayerId = uniqueId(doc, "group", extra);
  extra.push(groupLayerId);
  const stackId = uniqueId(doc, "stack", extra);
  const command: Extract<LayoutCommand, { type: "group-layers" }> = {
    type: "group-layers",
    layerIds: [...layerIds],
    groupLayerId,
    stackId,
  };
  return validateCommand(doc, command) === null ? command : null;
}

export function planUngroupCommand(
  doc: LayoutDoc,
  layerId: LayerId,
): Extract<LayoutCommand, { type: "ungroup-layers" }> | null {
  const command: Extract<LayoutCommand, { type: "ungroup-layers" }> = {
    type: "ungroup-layers",
    layerId,
  };
  return validateCommand(doc, command) === null ? command : null;
}

export function planDeleteLayerCommand(
  doc: LayoutDoc,
  layerId: LayerId,
): Extract<LayoutCommand, { type: "remove-layer" }> | null {
  const command: Extract<LayoutCommand, { type: "remove-layer" }> = {
    type: "remove-layer",
    layerId,
  };
  return validateCommand(doc, command) === null ? command : null;
}

export function moveLayerVisualStep(
  doc: LayoutDoc,
  layerId: LayerId,
  step: -1 | 1,
  showHidden: boolean,
): Extract<LayoutCommand, { type: "move-layer" }> | null {
  const visual = [...doc.layers]
    .reverse()
    .filter((layer) => showHidden || !isHiddenId(layer.id));
  const fromVisual = visual.findIndex((layer) => layer.id === layerId);
  if (fromVisual < 0) return null;
  const targetVisual = fromVisual + step;
  if (targetVisual < 0 || targetVisual >= visual.length) return null;
  const remaining = visual.filter((layer) => layer.id !== layerId);
  const stripped = doc.layers.filter((layer) => layer.id !== layerId);
  let index: number;
  if (targetVisual >= remaining.length) {
    const anchor = remaining[remaining.length - 1]!;
    index = stripped.findIndex((layer) => layer.id === anchor.id);
  } else {
    const anchor = remaining[targetVisual]!;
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
  return command;
}

export function resolveSelectedLayerRow(
  doc: LayoutDoc,
  state: LayersOverlayState,
): LayerRowView | null {
  const rows = buildLayerRows(doc, state, {});
  return (
    rows.find((row) => row.rowId === state.selectedLayerId) ??
    rows.find((row) => row.kind === "layer" && row.active) ??
    rows[0] ??
    null
  );
}

export function layerRowNodeId(doc: LayoutDoc, row: LayerRowView): NodeId | null {
  if (doc.nodes[row.nodeId]) return row.nodeId;
  return row.kind === "layer" ? row.layerId : row.stackId ?? null;
}

void activeLayer;
void resolveLayerWindow;
void roundPercent;
void finiteOr;
