/**
 * Built-in PS-style Layers panel overlay (`_layers`), mirroring the demo's
 * headless layer stack: topmost first, groups expanded recursively, per-row
 * visibility/lock/follow/link/opacity controls, inline rename and footer
 * actions. Pure document planning + cell-grid rendering.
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
  validateCommand,
  type LayoutCommand,
  type LayoutDoc,
  type LayoutNode,
  type Layer,
  type LayerId,
  type LayerWindow,
  type NodeId,
  type StackItem,
  type StackNode,
} from "@niri-layout/core";
import type { I18n } from "@niri-layout/i18n";
import type { CellGrid, TuiRect } from "../frame.ts";
import type { TuiHitMap } from "../types.ts";
import type { TuiTheme } from "../theme.ts";
import { stringDisplayWidth, truncateDisplay } from "../width.ts";

export interface LayersOverlayState {
  open: boolean;
  selectedLayerId: LayerId | null;
  selectedNodeId: NodeId | null;
  scrollTop: number;
  showHidden: boolean;
  expandedStacks: Set<NodeId>;
  renamingLayerId: LayerId | null;
  renameBuffer: string;
}

export interface LayersOverlayProviders {
  moveLinkedLayers?: ReadonlySet<LayerId> | readonly LayerId[];
  syncHidden?: boolean;
}

export function createLayersOverlayState(): LayersOverlayState {
  return {
    open: false,
    selectedLayerId: null,
    selectedNodeId: null,
    scrollTop: 0,
    showHidden: false,
    expandedStacks: new Set<NodeId>(),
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

export function buildLayerRows(
  doc: LayoutDoc,
  state: Pick<LayersOverlayState, "showHidden" | "expandedStacks">,
  providers: LayersOverlayProviders = {},
): LayerRowView[] {
  const rows: LayerRowView[] = [];
  const linked = linkedSetOf(providers.moveLinkedLayers);
  const showHidden = state.showHidden;
  const visual = [...doc.layers].reverse().filter(
    (layer) => showHidden || !isHiddenId(layer.id),
  );
  const visitStack = (
    stack: StackNode,
    parentLayer: Layer,
    depth: number,
  ): void => {
    const expanded = state.expandedStacks.has(stack.id);
    if (!expanded) return;
    for (const item of stack.items) {
      if (!showHidden && (isHiddenId(item.id) || isHiddenId(item.nodeId))) continue;
      const node = doc.nodes[item.nodeId];
      if (!node) continue;
      const window = resolveStackItemWindow(item);
      const name = stackItemName(doc, item);
      rows.push({
        rowId: item.id,
        kind: "child",
        layerId: parentLayer.id,
        nodeId: item.nodeId,
        stackId: stack.id,
        itemId: item.id,
        depth,
        name,
        displayName: name,
        active: isLayerWindowMaximized(item) ? false : stack.activeItemId === item.id,
        visible: isStackItemVisible(item),
        hidden: !isStackItemVisible(item),
        locked: resolveStackItemPointerEvents(item) === "none",
        follow: resolveStackItemFollow(item),
        linked: linked.has(item.id),
        detached: false,
        interactive: isLayerInteractive(parentLayer) && isStackItemVisible(item),
        minimized: window?.state === "minimized",
        maximized: window?.state === "maximized",
        window,
        group: node.kind === "stack",
        expanded: node.kind === "stack" ? state.expandedStacks.has(node.id) : false,
        childCount: node.kind === "stack" ? node.items.length : 0,
        opacity: resolveStackItemOpacity(item),
        opacityPercent: Math.round(resolveStackItemOpacity(item) * 100),
        hiddenId: isHiddenId(item.id) || isHiddenId(item.nodeId),
        item,
      });
      if (node.kind === "stack") {
        visitStack(node, parentLayer, depth + 1);
      }
    }
  };
  for (const layer of visual) {
    const rootStack = getStack(doc, layer.rootId);
    const visible = isLayerVisible(layer);
    const window = resolveLayerWindow(layer);
    const linkedRow = !layer.detached && linked.has(layer.id);
    const expanded = rootStack ? state.expandedStacks.has(rootStack.id) : false;
    const displayName = typeof layer.name === "string" && layer.name.trim()
      ? layer.name.trim()
      : layer.id;
    rows.push({
      rowId: layer.id,
      kind: "layer",
      layerId: layer.id,
      nodeId: layer.rootId,
      depth: 0,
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
      group: Boolean(rootStack),
      expanded,
      childCount: rootStack ? rootStack.items.length : 0,
      opacity: resolveLayerOpacity(layer),
      opacityPercent: Math.round(resolveLayerOpacity(layer) * 100),
      hiddenId: isHiddenId(layer.id),
      layer,
    });
    if (rootStack) visitStack(rootStack, layer, 1);
  }
  return rows;
}

export function layerRowLineText(row: LayerRowView): string {
  const indent = "  ".repeat(row.depth);
  const active = row.active ? "●" : " ";
  const eye = row.visible ? "◉" : "○";
  const lock = row.locked ? "⊘" : "·";
  const follow = row.follow ? "↔" : "⇱";
  const link = row.linked ? "L" : "·";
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
}

function panelBox(cols: number, rows: number): TuiRect {
  const width = Math.max(24, Math.min(Math.max(1, cols - 2), 84));
  const height = Math.max(8, Math.min(Math.max(8, rows - 2), 28));
  return {
    x: Math.max(0, Math.floor((cols - width) / 2)),
    y: Math.max(0, Math.floor((rows - height) / 2)),
    width,
    height,
  };
}

export function layersOverlayMetrics(
  cols: number,
  rows: number,
  doc: LayoutDoc,
  state: LayersOverlayState,
  providers: LayersOverlayProviders = {},
): LayersOverlayMetrics {
  const box = panelBox(cols, rows);
  const contentTop = box.y + 2;
  const listHeight = Math.max(1, box.height - 5);
  const list = buildLayerRows(doc, state, providers);
  return {
    box,
    contentTop,
    listHeight,
    rows: list,
    maxScroll: Math.max(0, list.length - listHeight),
  };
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
): LayersOverlayMetrics {
  const metrics = layersOverlayMetrics(cols, rows, doc, state, providers);
  const { box, contentTop, listHeight, rows: list } = metrics;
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
  grid.box(box, { fg: theme.overlayBorder, bg: theme.overlayBg }, "double");

  const title = truncateDisplay(
    ` ${tr("demo.layers.title", "Layers")} (${doc.layers.length}) `,
    Math.max(0, box.width - 6),
    "…",
  );
  grid.text(box.x + 2, box.y, title, {
    fg: theme.accent,
    bg: theme.overlayBg,
    bold: true,
  });
  const closeRect: TuiRect = { x: box.x + box.width - 4, y: box.y, width: 3, height: 1 };
  grid.text(closeRect.x, closeRect.y, "[×]", { fg: theme.danger, bg: theme.overlayBg, bold: true });
  hitMap.add({
    kind: "overlay",
    rect: closeRect,
    action: "layers-close",
    meta: { overlay: "layers" },
  });

  // Selected-layer properties summary.
  const selectedRow =
    list.find((row) => row.rowId === state.selectedLayerId) ??
    list.find((row) => row.kind === "layer" && row.active) ??
    list[0];
  const propsY = box.y + 1;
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
        const baseStyle = { fg: row.hidden ? theme.muted : theme.fg, bg };
        let x = contentLeft;

        // Indentation.
        const indentWidth = Math.min(row.depth * 2, Math.max(0, contentWidth - 16));
        grid.text(x, y, " ".repeat(indentWidth), baseStyle);
        x += indentWidth;

        // Group expand / collapse toggle. Child rows that are themselves
        // nested StackNodes toggle their own node id; top-level group layers
        // toggle their root stack id.
        if (row.group) {
          const nestedStackId =
            row.kind === "child" && doc.nodes[row.nodeId]?.kind === "stack"
              ? row.nodeId
              : null;
          const layer = row.kind === "layer"
            ? doc.layers.find((entry) => entry.id === row.layerId)
            : null;
          const stackId =
            nestedStackId ??
            (layer ? getStack(doc, layer.rootId)?.id ?? null : row.stackId ?? null);
          if (stackId) {
            const toggleX = x;
            grid.text(toggleX, y, row.expanded ? "▾" : "▸", {
              fg: theme.accent,
              bg,
              bold: true,
            }, 1);
            hitMap.add({
              kind: "overlay",
              rect: { x: toggleX, y, width: 1, height: 1 },
              action: "layers-toggle-group",
              meta: { ...rowMeta, stackId },
            });
          }
          x += 1;
        } else {
          x += 1;
        }

        const addControl = (
          text: string,
          action: string,
          width = 1,
        ): void => {
          if (x >= contentRight) return;
          grid.text(x, y, truncateDisplay(text, width, "…"), {
            fg: theme.accent,
            bg,
            bold: false,
          }, width);
          hitMap.add({
            kind: "overlay",
            rect: { x, y, width, height: 1 },
            action,
            meta: rowMeta,
          });
          x += width;
        };
        addControl(row.visible ? "◉" : "○", "layers-eye");
        addControl(row.locked ? "⊘" : "·", "layers-lock");
        addControl(row.follow ? "↔" : "⇱", "layers-follow");
        addControl(row.linked ? "L" : "·", "layers-draggable");
        grid.text(x, y, " ", baseStyle);
        x += 1;

        // Right-side opacity controls.
        const opacityWidth = 12;
        let rightX = Math.max(x, contentRight - opacityWidth);
        const minusX = rightX;
        const valueX = minusX + 3;
        const plusX = valueX + 5;
        if (rightX > x) {
          grid.text(minusX, y, "[-]", { fg: theme.accent, bg });
          grid.text(valueX, y, `${row.opacityPercent}%`.padStart(4, " "), {
            fg: theme.fg,
            bg,
          }, 5);
          grid.text(plusX, y, "[+]", { fg: theme.accent, bg });
          hitMap.add({
            kind: "overlay",
            rect: { x: minusX, y, width: 3, height: 1 },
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
            rect: { x: plusX, y, width: 3, height: 1 },
            action: "layers-opacity-plus",
            meta: rowMeta,
          });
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
        const shownBadge = badgeText
          ? truncateDisplay(badgeText, badgeWidth, "…")
          : "";
        const shownName = truncateDisplay(nameText, nameWidth, "…");
        const nameStyle = {
          fg: renaming ? theme.accent : row.active ? theme.accent : row.hidden ? theme.muted : theme.fg,
          bg,
          bold: row.active || renaming,
        };
        grid.text(x, y, shownName, nameStyle, nameWidth);
        if (badgeWidth > 0) {
          grid.text(x + nameWidth, y, shownBadge, {
            fg: theme.muted,
            bg,
          }, badgeWidth);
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

  // Footer: action buttons row + meta toggles row.
  const footerY = box.y + box.height - 3;
  const metaY = box.y + box.height - 2;
  const selected = selectedRow;
  const linked = linkedSetOf(providers.moveLinkedLayers);
  const groupCandidates =
    linked.size > 0
      ? [...linked].filter((id) => {
          const layer = doc.layers.find((entry) => entry.id === id);
          return Boolean(layer && layer.detached !== true);
        })
      : selected && selected.kind === "layer" && selected.layer && selected.layer.detached !== true
        ? [selected.layerId]
        : [];
  const canGroup = groupCandidates.length > 0 &&
    validateCommand(doc, {
      type: "group-layers",
      layerIds: groupCandidates,
      groupLayerId: `${groupCandidates[0]}-grp-preview`,
      stackId: `${groupCandidates[0]}-stack-preview`,
    }) === null;
  const canUngroup = Boolean(
    selected &&
      selected.kind === "layer" &&
      selected.layer &&
      getStack(doc, selected.layer.rootId) &&
      validateCommand(doc, { type: "ungroup-layers", layerId: selected.layerId }) === null,
  );
  const canDelete = Boolean(
    selected &&
      selected.kind === "layer" &&
      !selected.detached &&
      validateCommand(doc, { type: "remove-layer", layerId: selected.layerId }) === null,
  );
  const canDuplicate = Boolean(selected && selected.kind === "layer" && !selected.layer?.detached);
  const canMoveUp = Boolean(selected && selected.kind === "layer" && doc.layers.indexOf(selected.layer!) < doc.layers.length - 1);
  const canMoveDown = Boolean(selected && selected.kind === "layer" && doc.layers.indexOf(selected.layer!) > 0);

  const footerButtons: Array<{ label: string; action: string; enabled: boolean }> = [
    { label: tr("demo.layers.new", "New"), action: "layers-new", enabled: true },
    { label: tr("demo.layers.duplicate", "Duplicate"), action: "layers-duplicate", enabled: canDuplicate },
    { label: tr("demo.layers.delete", "Delete"), action: "layers-delete", enabled: canDelete },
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
