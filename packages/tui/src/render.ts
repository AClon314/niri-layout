/**
 * Full-model layout renderer: projects `@niri-layout/core` geometry into a
 * terminal `CellGrid` + `TuiFrame` + hit map.
 *
 * Pure and host-agnostic: no timers, DOM, Node APIs or runtime globals; the only
 * imports are the headless core, i18n types/catalogs, and the TUI math modules.
 */
import {
  DEFAULT_LAYOUT_OPTIONS,
  computeGeometry,
  isAncestor,
  isHiddenId,
  isLayerWindowMaximized,
  isLayerWindowMinimized,
  isRootPipe,
  nodeDisplayTitle,
  resolveLayerFollow,
  resolveLayerOpacity,
  resolveLayerPointerEvents,
  resolveLayerWindow,
  resolvePaneCloseable,
  resolvePipeTraits,
  type Axis,
  type CanvasCamera,
  type Layer,
  type LayerId,
  type LayoutDoc,
  type LayoutGeometry,
  type LayoutOptions,
  type NodeBox,
  type NodeId,
  type Pane,
  type Pipe,
  type StackNode,
  type StripPosition,
} from "@niri-layout/core";
import { createI18n, type I18n } from "@niri-layout/i18n";
import {
  CellGrid,
  mergeStyles,
  type TuiFrame,
  type TuiRect,
  type TuiStyledRun,
} from "./frame.ts";
import { type TuiStyle, type TuiThemeName } from "./theme.ts";
import {
  resolvePipeAccentRgb,
  resolveTuiTheme,
  type TuiDensityName,
  type TuiTheme,
} from "./theme.ts";
import {
  TuiHitMap,
  type TuiDropIndicator,
  type TuiHitTarget,
  type TuiPaneRenderContext,
  type TuiRenderOptions,
} from "./types.ts";
import { stringDisplayWidth, truncateDisplay } from "./width.ts";

export interface TuiRenderResult {
  grid: CellGrid;
  frame: TuiFrame;
  hitMap: TuiHitMap;
  geometry: LayoutGeometry;
  viewportPx: { width: number; height: number };
  stageRect: TuiRect;
}

interface DensityMetrics {
  gap: number;
  padding: number;
  headerSize: number;
}

function densityMetrics(density: TuiDensityName): DensityMetrics {
  if (density === "compact") return { gap: 6, padding: 6, headerSize: 28 };
  if (density === "touch") return { gap: 12, padding: 12, headerSize: 46 };
  return { gap: 8, padding: 8, headerSize: 34 };
}

function resolveDensity(doc: LayoutDoc, option: TuiRenderOptions["density"]): TuiDensityName {
  const raw = option ?? doc.ui?.density ?? "auto";
  if (raw === "compact" || raw === "touch" || raw === "default") return raw;
  return "default";
}

function resolveThemeOption(
  doc: LayoutDoc,
  options: TuiRenderOptions,
): TuiTheme {
  const raw = options.theme ?? doc.ui?.theme ?? "auto";
  const name: TuiThemeName | "auto" =
    raw === "day" || raw === "night" || raw === "warm" ? raw : "auto";
  return resolveTuiTheme(name, options.systemDark === true);
}

function intersectRect(a: TuiRect, b: TuiRect): TuiRect {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  const right = Math.min(a.x + a.width, b.x + b.width);
  const bottom = Math.min(a.y + a.height, b.y + b.height);
  return { x, y, width: Math.max(0, right - x), height: Math.max(0, bottom - y) };
}

function isEmptyRect(rect: TuiRect): boolean {
  return rect.width <= 0 || rect.height <= 0;
}

function rectOverlaps(a: TuiRect, b: TuiRect): boolean {
  return (
    a.width > 0 &&
    a.height > 0 &&
    b.width > 0 &&
    b.height > 0 &&
    a.x < b.x + b.width &&
    a.x + a.width > b.x &&
    a.y < b.y + b.height &&
    a.y + a.height > b.y
  );
}

function clampNumber(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

interface PaintContext {
  doc: LayoutDoc;
  theme: TuiTheme;
  density: TuiDensityName;
  options: LayoutOptions;
  camera: CanvasCamera;
  grid: CellGrid;
  hitMap: TuiHitMap;
  stageRect: TuiRect;
  rootStripPos: StripPosition;
  activeLayerId: LayerId;
  activePaneId: NodeId | null;
  layer: Layer;
  layerActive: boolean;
  layerFollow: boolean;
  layerMaximized: boolean;
  suppressHit: boolean;
  showHidden: boolean;
  inputExclusive: boolean;
  i18n: I18n;
  hooks: TuiRenderOptions["hooks"];
  scrollOffsets: ReadonlyMap<NodeId, number>;
  paneScrollOffsets: ReadonlyMap<NodeId, number>;
  settingsPipeId: NodeId | null;
  settingsSubDoc: boolean;
  resizeCrosshair: readonly NodeId[];
  cellWidthPx: number;
  cellHeightPx: number;
  originX: number;
  originY: number;
  nodeRects: Map<NodeId, TuiRect>;
  geometry: LayoutGeometry;
}

function projectRect(
  ctx: PaintContext,
  rect: { x: number; y: number; width: number; height: number },
  shiftX = 0,
  shiftY = 0,
): TuiRect {
  const left = ctx.originX + rect.x + shiftX;
  const top = ctx.originY + rect.y + shiftY;
  const right = left + rect.width;
  const bottom = top + rect.height;
  const x = Math.round(left / ctx.cellWidthPx) + ctx.stageRect.x;
  const y = Math.round(top / ctx.cellHeightPx) + ctx.stageRect.y;
  const rightCell = Math.round(right / ctx.cellWidthPx) + ctx.stageRect.x;
  const bottomCell = Math.round(bottom / ctx.cellHeightPx) + ctx.stageRect.y;
  return {
    x,
    y,
    width: Math.max(0, rightCell - x),
    height: Math.max(0, bottomCell - y),
  };
}

function addHit(ctx: PaintContext, target: TuiHitTarget, clip?: TuiRect): void {
  if (ctx.suppressHit) return;
  if (isEmptyRect(target.rect)) return;
  let rect = intersectRect(target.rect, ctx.stageRect);
  if (clip) rect = intersectRect(rect, clip);
  if (isEmptyRect(rect)) return;
  ctx.hitMap.add({ ...target, rect });
}

function baseStyle(fg?: TuiTheme["fg"], bg?: TuiTheme["bg"]): TuiStyle {
  const style: TuiStyle = {};
  if (fg) style.fg = fg;
  if (bg) style.bg = bg;
  return style;
}

function rootStripPosition(doc: LayoutDoc): StripPosition {
  const active =
    doc.layers.find((layer) => layer.id === doc.activeLayerId) ??
    doc.layers[doc.layers.length - 1];
  if (!active) return "bottom";
  const root = doc.nodes[active.rootId];
  if (root?.kind === "pipe") return resolvePipeTraits(doc, root.id).stripPosition;
  return "bottom";
}

function renderHitTargets(ctx: PaintContext, box: NodeBox, clip: TuiRect): void {
  const node = ctx.doc.nodes[box.id];
  if (!node) return;
  if (node.kind === "pane") renderPane(ctx, node, box, clip);
  else if (node.kind === "pipe") renderPipe(ctx, node, box, clip);
  else renderStack(ctx, node, box, clip);
}

function renderNode(
  ctx: PaintContext,
  box: NodeBox,
  shiftX: number,
  shiftY: number,
  clip: TuiRect,
): void {
  if (box.hidden) return;
  if (!ctx.showHidden && !ctx.settingsSubDoc && isHiddenId(box.id)) return;
  const node = ctx.doc.nodes[box.id];
  if (!node) return;
  if (!ctx.showHidden && !ctx.settingsSubDoc && isHiddenId(node.id)) return;
  const rect = projectRect(ctx, box, shiftX, shiftY);
  if (isEmptyRect(rect) || !rectOverlaps(rect, clip)) return;
  const visibleClip = intersectRect(rect, clip);
  if (isEmptyRect(visibleClip)) return;
  const clipped = intersectRect(rect, ctx.stageRect);
  if (!isEmptyRect(clipped)) ctx.nodeRects.set(box.id, clipped);
  ctx.grid.withClip(visibleClip, () => {
    shiftStack.push({ shiftX, shiftY });
    try {
      renderHitTargets(ctx, box, visibleClip);
    } finally {
      shiftStack.pop();
    }
  });
}

// --- panes ---------------------------------------------------------------

function defaultPaneLines(pane: Pane, box: NodeBox): readonly (readonly TuiStyledRun[])[] {
  return [
    [{ text: `type: ${pane.paneType ?? "pane"}` }],
    [{ text: `id: ${pane.id}` }],
    [
      {
        text: `${Math.round(box.width)}×${Math.round(box.height)} px`,
      },
    ],
  ];
}

function titleSegments(
  value: string | readonly TuiStyledRun[],
): readonly TuiStyledRun[] {
  if (typeof value === "string") return [{ text: value }];
  return value;
}

function drawVerticalRuns(
  grid: CellGrid,
  x: number,
  y: number,
  maxCols: number,
  maxRows: number,
  runs: readonly TuiStyledRun[],
  base: TuiStyle,
): void {
  let row = 0;
  for (const run of runs) {
    const style = mergeStyles(base, run);
    for (const ch of run.text) {
      if (row >= maxRows) return;
      const cp = ch.codePointAt(0);
      if (cp === undefined) continue;
      const width = stringDisplayWidth(ch);
      if (width === 0) {
        grid.putChar(x, y + row, ch, style);
        continue;
      }
      if (width <= maxCols) grid.putChar(x, y + row, ch, style);
      row += 1;
    }
  }
}

function countPanesInSubtree(doc: LayoutDoc, rootId: NodeId): number {
  const seen = new Set<NodeId>();
  const panes = new Set<NodeId>();
  const visit = (id: NodeId): void => {
    if (seen.has(id)) return;
    seen.add(id);
    const node = doc.nodes[id];
    if (!node) return;
    if (node.kind === "pane") {
      panes.add(node.id);
      return;
    }
    if (node.kind === "pipe") {
      for (const child of node.children) visit(child);
      return;
    }
    if (node.kind === "stack") {
      for (const item of node.items) visit(item.nodeId);
    }
  };
  visit(rootId);
  return panes.size;
}

function renderPane(
  ctx: PaintContext,
  pane: Pane,
  box: NodeBox,
  clip: TuiRect,
): void {
  const shifted = shiftedBoxRect(ctx, box);
  if (isEmptyRect(shifted)) return;
  const active = ctx.layerActive && ctx.activePaneId === pane.id;
  const exclusive = ctx.inputExclusive && active;
  const paneBg = active ? ctx.theme.paneBgActive : ctx.theme.paneBg;
  ctx.grid.fill(shifted, " ", baseStyle(ctx.theme.fg, paneBg));

  const borderColor = active
    ? exclusive
      ? ctx.theme.exclusive
      : ctx.theme.accent
    : ctx.theme.border;
  ctx.grid.box(
    shifted,
    baseStyle(borderColor, paneBg),
    active ? "double" : "single",
  );

  const interior: TuiRect = {
    x: shifted.x + 1,
    y: shifted.y + 1,
    width: Math.max(0, shifted.width - 2),
    height: Math.max(0, shifted.height - 2),
  };
  if (isEmptyRect(interior)) {
    // Degenerate 1-cell pane: still usable for body/close hit testing.
    addHit(
      ctx,
      {
        kind: "pane-body",
        rect: shifted,
        layerId: ctx.layer.id,
        nodeId: pane.id,
        paneId: pane.id,
      },
      clip,
    );
    return;
  }

  const headerRows = Math.min(
    interior.height,
    Math.max(1, Math.round(ctx.options.headerSize / ctx.cellHeightPx)),
  );
  const headerCols = Math.min(
    interior.width,
    Math.max(2, Math.round(ctx.options.headerSize / ctx.cellWidthPx)),
  );
  let titleRect: TuiRect;
  let bodyRect: TuiRect;
  if (ctx.rootStripPos === "top") {
    titleRect = {
      x: interior.x,
      y: interior.y,
      width: interior.width,
      height: headerRows,
    };
    bodyRect = {
      x: interior.x,
      y: interior.y + headerRows,
      width: interior.width,
      height: Math.max(0, interior.height - headerRows),
    };
  } else if (ctx.rootStripPos === "left") {
    titleRect = {
      x: interior.x,
      y: interior.y,
      width: headerCols,
      height: interior.height,
    };
    bodyRect = {
      x: interior.x + headerCols,
      y: interior.y,
      width: Math.max(0, interior.width - headerCols),
      height: interior.height,
    };
  } else if (ctx.rootStripPos === "right") {
    titleRect = {
      x: interior.x + Math.max(0, interior.width - headerCols),
      y: interior.y,
      width: headerCols,
      height: interior.height,
    };
    bodyRect = {
      x: interior.x,
      y: interior.y,
      width: Math.max(0, interior.width - headerCols),
      height: interior.height,
    };
  } else {
    titleRect = {
      x: interior.x,
      y: interior.y + Math.max(0, interior.height - headerRows),
      width: interior.width,
      height: headerRows,
    };
    bodyRect = {
      x: interior.x,
      y: interior.y,
      width: interior.width,
      height: Math.max(0, interior.height - headerRows),
    };
  }

  const titleBg = active ? ctx.theme.paneHeaderBgActive : ctx.theme.paneHeaderBg;
  const titleFg = active
    ? exclusive
      ? ctx.theme.exclusive
      : ctx.theme.accent
    : ctx.theme.muted;
  const titleBase: TuiStyle = {
    fg: titleFg,
    bg: titleBg,
    ...(active ? { bold: true } : {}),
  };
  ctx.grid.fill(titleRect, " ", titleBase);

  const layerWindow = resolveLayerWindow(ctx.layer);
  const verticalTitle = ctx.rootStripPos === "left" || ctx.rootStripPos === "right";

  interface HeaderItem {
    kind: "pane-close" | "pane-window-action" | "separator";
    action?: string;
    glyph: string;
    nodeId?: NodeId;
    paneId?: NodeId;
  }
  const items: HeaderItem[] = [];
  if (layerWindow) {
    items.push({
      kind: "pane-window-action",
      action: "minimize",
      glyph: "_",
    });
    items.push({
      kind: "pane-window-action",
      action: "maximize",
      glyph: layerWindow.state === "maximized" ? "❐" : "□",
    });
    items.push({
      kind: "pane-window-action",
      action: "dock",
      glyph: "↙",
    });
    items.push({
      kind: "pane-window-action",
      action: "close",
      glyph: "×",
    });
  }
  const paneCloseable = resolvePaneCloseable(pane);
  if (layerWindow) {
    const solePane = countPanesInSubtree(ctx.doc, ctx.layer.rootId) <= 1;
    // The window close button already handles the single-pane case; keep a
    // separate pane close only when the window holds multiple panes.
    if (paneCloseable && !solePane) {
      items.push({ kind: "separator", glyph: "│" });
      items.push({
        kind: "pane-close",
        action: "close",
        glyph: "×",
        nodeId: pane.id,
        paneId: pane.id,
      });
    }
  } else if (paneCloseable) {
    items.push({
      kind: "pane-close",
      action: "close",
      glyph: "×",
      nodeId: pane.id,
      paneId: pane.id,
    });
  }

  const titleArea: TuiRect = { ...titleRect };
  const placed: Array<{ item: HeaderItem; rect: TuiRect }> = [];
  const itemExtent = (item: HeaderItem): number =>
    item.kind === "separator" ? 1 : Math.max(1, stringDisplayWidth(item.glyph));
  if (!verticalTitle) {
    let visible = items.slice();
    const totalWidth = (list: HeaderItem[]): number =>
      list.reduce((sum, item) => sum + itemExtent(item), 0) +
      Math.max(0, list.length - 1);
    while (visible.length > 1 && totalWidth(visible) > Math.max(0, titleRect.width - 2)) {
      visible.shift();
    }
    while (visible.length > 0 && visible[0]!.kind === "separator") visible.shift();
    if (visible.length > 0 && totalWidth(visible) > titleRect.width) visible = [];
    if (visible.length > 0) {
      const blockWidth = totalWidth(visible);
      const startX = titleRect.x + titleRect.width - blockWidth;
      let bx = startX;
      for (const item of visible) {
        const width = itemExtent(item);
        placed.push({
          item,
          rect: { x: bx, y: titleRect.y, width, height: titleRect.height },
        });
        bx += width + 1;
      }
      // Reserve at least one blank cell between the title and first button.
      titleArea.width = Math.max(0, startX - titleRect.x - 1);
    }
  } else {
    let visible = items.slice();
    const totalHeight = (list: HeaderItem[]): number =>
      list.reduce((sum, item) => sum + itemExtent(item), 0) +
      Math.max(0, list.length - 1);
    while (
      visible.length > 1 &&
      totalHeight(visible) > Math.max(0, titleRect.height - 2)
    ) {
      visible.shift();
    }
    while (visible.length > 0 && visible[0]!.kind === "separator") visible.shift();
    if (visible.length > 0 && totalHeight(visible) > titleRect.height) visible = [];
    if (visible.length > 0) {
      const blockHeight = totalHeight(visible);
      const startY = titleRect.y + titleRect.height - blockHeight;
      let by = startY;
      for (const item of visible) {
        placed.push({
          item,
          rect: { x: titleRect.x, y: by, width: titleRect.width, height: 1 },
        });
        by += 2;
      }
      titleArea.height = Math.max(0, startY - titleRect.y - 1);
    }
  }

  const paneCtx: TuiPaneRenderContext = {
    pane,
    layer: ctx.layer,
    width: Math.max(0, bodyRect.width),
    height: Math.max(0, bodyRect.height),
    active,
    exclusive,
    scrollTop: ctx.paneScrollOffsets.get(pane.id) ?? 0,
    theme: ctx.theme,
    density: ctx.density,
    i18n: ctx.i18n,
  };

  addHit(
    ctx,
    {
      kind: "pane-body",
      rect: bodyRect,
      layerId: ctx.layer.id,
      nodeId: pane.id,
      paneId: pane.id,
    },
    clip,
  );
  if (!isEmptyRect(titleArea)) {
    addHit(
      ctx,
      {
        kind: "pane-title",
        rect: titleArea,
        layerId: ctx.layer.id,
        nodeId: pane.id,
        paneId: pane.id,
      },
      clip,
    );
  }

  for (const { item, rect } of placed) {
    if (item.kind === "separator") {
      if (verticalTitle) {
        ctx.grid.text(
          rect.x,
          rect.y,
          "─".repeat(rect.width),
          { fg: ctx.theme.border, bg: titleBg },
          rect.width,
        );
      } else {
        const row = rect.y + Math.floor((rect.height - 1) / 2);
        ctx.grid.putChar(rect.x, row, "│", { fg: ctx.theme.border, bg: titleBg });
      }
      continue;
    }
    const target: TuiHitTarget = {
      kind: item.kind,
      rect,
      layerId: ctx.layer.id,
      nodeId: item.nodeId ?? pane.id,
      paneId: item.paneId ?? pane.id,
      ...(item.action !== undefined ? { action: item.action } : {}),
    };
    addHit(ctx, target, clip);
    const glyphStyle: TuiStyle = {
      ...titleBase,
      fg:
        item.kind === "pane-close"
          ? active
            ? ctx.theme.danger
            : ctx.theme.muted
          : titleFg,
    };
    if (verticalTitle) {
      ctx.grid.text(rect.x, rect.y, item.glyph, glyphStyle, rect.width);
    } else {
      const row = rect.y + Math.floor((rect.height - 1) / 2);
      ctx.grid.text(rect.x, row, item.glyph, glyphStyle, 1);
    }
  }

  // Title content (hook override or default `pane.title ?? pane.id`).
  let customTitle: string | readonly TuiStyledRun[] | undefined;
  try {
    customTitle = ctx.hooks?.renderPaneTitle?.(paneCtx);
  } catch {
    customTitle = undefined;
  }
  const titleValue = customTitle ?? (pane.title ?? pane.id);
  const titleRuns = titleSegments(titleValue);
  if (!isEmptyRect(titleArea)) {
    if (!verticalTitle) {
      const row = titleArea.y + Math.floor((titleArea.height - 1) / 2);
      let col = 0;
      for (const run of titleRuns) {
        if (col >= titleArea.width) break;
        const merged = mergeStyles(titleBase, run);
        ctx.grid.text(
          titleArea.x + col,
          row,
          run.text,
          merged,
          titleArea.width - col,
        );
        col += Math.min(
          titleArea.width - col,
          stringDisplayWidth(run.text),
        );
      }
    } else {
      drawVerticalRuns(
        ctx.grid,
        titleArea.x,
        titleArea.y,
        titleArea.width,
        titleArea.height,
        titleRuns,
        titleBase,
      );
    }
  }

  // Body content.
  const bodyBg = active ? ctx.theme.paneBgActive : ctx.theme.paneBg;
  const bodyBase: TuiStyle = { fg: ctx.theme.fg, bg: bodyBg };
  if (!isEmptyRect(bodyRect)) {
    let lines: readonly (readonly TuiStyledRun[])[] | undefined;
    try {
      lines = ctx.hooks?.renderPaneLines?.(paneCtx);
    } catch {
      lines = undefined;
    }
    const contentLines = lines ?? defaultPaneLines(pane, box);
    const maxScrollRows = Math.max(0, contentLines.length - bodyRect.height);
    const scrollRows = clampNumber(
      Math.round((ctx.paneScrollOffsets.get(pane.id) ?? 0) / ctx.cellHeightPx),
      0,
      maxScrollRows,
    );
    ctx.grid.withClip(bodyRect, () => {
      for (let index = 0; index < contentLines.length; index += 1) {
        const targetRow = bodyRect.y + index - scrollRows;
        if (targetRow < bodyRect.y) continue;
        if (targetRow >= bodyRect.y + bodyRect.height) break;
        const line = contentLines[index] ?? [];
        const runs: TuiStyledRun[] = line.map((run) => {
          const merged = mergeStyles(bodyBase, run);
          return { text: run.text, ...merged };
        });
        ctx.grid.runs(bodyRect.x, targetRow, runs, bodyRect.width);
      }
    });
  }

  // Optional pane overlay stack (Pane.stackId) drawn over the body.
  if (box.overlayStackId) {
    const overlayBox = ctx.geometry.byId.get(box.overlayStackId);
    if (
      overlayBox &&
      overlayBox.kind === "stack" &&
      !overlayBox.hidden &&
      (ctx.showHidden || !isHiddenId(overlayBox.id))
    ) {
      addHit(
        ctx,
        {
          kind: "overlay",
          rect: bodyRect,
          layerId: ctx.layer.id,
          nodeId: overlayBox.id,
          paneId: pane.id,
        },
        clip,
      );
      const overlayNode = ctx.doc.nodes[overlayBox.id];
      if (!isEmptyRect(bodyRect) && overlayNode?.kind === "stack") {
        ctx.grid.withClip(bodyRect, () => {
          renderStack(ctx, overlayNode, overlayBox, bodyRect);
        });
      }
    }
  }
}

// The renderer keeps the per-node shift in a module-scoped stack during the
// synchronous paint so helper functions can project boxes consistently.
const shiftStack: Array<{ shiftX: number; shiftY: number }> = [];

function currentShift(): { shiftX: number; shiftY: number } {
  return shiftStack[shiftStack.length - 1] ?? { shiftX: 0, shiftY: 0 };
}

function shiftedBoxRect(
  ctx: PaintContext,
  box: Pick<NodeBox, "x" | "y" | "width" | "height">,
): TuiRect {
  const shift = currentShift();
  return projectRect(ctx, box, shift.shiftX, shift.shiftY);
}

// --- pipes ---------------------------------------------------------------

interface StripItem {
  kind:
    | "strip-settings"
    | "strip-tab"
    | "strip-add";
  text: string;
  pipeId: NodeId;
  nodeId?: NodeId;
  paneId?: NodeId;
  action?: string;
  closeable?: boolean;
  active?: boolean;
  closeNodeId?: NodeId;
  meta?: Record<string, unknown>;
}

function renderPipe(
  ctx: PaintContext,
  pipe: Pipe,
  box: NodeBox,
  clip: TuiRect,
): void {
  const shift = currentShift();
  const boxRect = projectRect(ctx, box, shift.shiftX, shift.shiftY);
  if (isEmptyRect(boxRect)) return;

  const axis: Axis = box.flowAxis ?? pipe.flowAxis ?? "x";
  const maxScroll = Math.max(
    0,
    axis === "x"
      ? box.contentWidth - box.inner.width
      : box.contentHeight - box.inner.height,
  );
  const scrollOffset = clampNumber(ctx.scrollOffsets.get(pipe.id) ?? 0, 0, maxScroll);
  const childShiftX = shift.shiftX - (axis === "x" ? scrollOffset : 0);
  const childShiftY = shift.shiftY - (axis === "y" ? scrollOffset : 0);

  const innerRect = projectRect(ctx, box.inner, shift.shiftX, shift.shiftY);
  const innerClip = intersectRect(clip, innerRect);
  if (!isEmptyRect(innerClip)) {
    ctx.grid.withClip(innerClip, () => {
      for (const childId of box.childIds) {
        if (!ctx.showHidden && !ctx.settingsSubDoc && isHiddenId(childId)) continue;
        const childBox = ctx.geometry.byId.get(childId);
        if (!childBox || childBox.hidden) continue;
        if (!ctx.showHidden && !ctx.settingsSubDoc && childBox.id.startsWith("_")) continue;
        renderNode(ctx, childBox, childShiftX, childShiftY, innerClip);
      }
    });
  }

  renderPipeSplitters(ctx, pipe, box, axis, childShiftX, childShiftY, innerClip, boxRect);

  if (box.stripRect && box.stripPosition) {
    renderStrip(ctx, pipe, box, box.stripPosition, shift.shiftX, shift.shiftY, clip, boxRect);
  }
}

function renderPipeSplitters(
  ctx: PaintContext,
  pipe: Pipe,
  box: NodeBox,
  axis: Axis,
  shiftX: number,
  shiftY: number,
  innerClip: TuiRect,
  _boxRect: TuiRect,
): void {
  if (isEmptyRect(innerClip)) return;
  const visibleChildren = box.childIds
    .map((childId) => ctx.geometry.byId.get(childId))
    .filter((child): child is NodeBox => {
      if (!child || child.hidden) return false;
      if (!ctx.showHidden && !ctx.settingsSubDoc && isHiddenId(child.id)) return false;
      return true;
    });
  if (visibleChildren.length === 0 || visibleChildren.length > 12) return;
  const gap = box.gap ?? ctx.options.gap;
  const inner = box.inner;

  const cellFromPxX = (px: number): number =>
    Math.round((ctx.originX + px + shiftX) / ctx.cellWidthPx) + ctx.stageRect.x;
  const cellFromPxY = (px: number): number =>
    Math.round((ctx.originY + px + shiftY) / ctx.cellHeightPx) + ctx.stageRect.y;

  // Flow-axis splitters: preceding sibling edges + trailing last-child edge.
  for (let index = 0; index < visibleChildren.length; index += 1) {
    const child = visibleChildren[index]!;
    const next = visibleChildren[index + 1];
    const trailing = !next;
    const boundaryPx = trailing
      ? axis === "x"
        ? child.x + child.width
        : child.y + child.height
      : axis === "x"
        ? next.x - gap / 2
        : next.y - gap / 2;
    if (axis === "x") {
      let col = cellFromPxX(boundaryPx);
      col = clampNumber(col, innerClip.x, innerClip.x + innerClip.width - 1);
      addHit(
        ctx,
        {
          kind: "splitter-flow",
          rect: { x: col, y: innerClip.y, width: 1, height: innerClip.height },
          layerId: ctx.layer.id,
          nodeId: child.id,
          pipeId: pipe.id,
          axis: "x",
          meta: { trailing, field: "size" },
        },
        innerClip,
      );
    } else {
      let row = cellFromPxY(boundaryPx);
      row = clampNumber(row, innerClip.y, innerClip.y + innerClip.height - 1);
      addHit(
        ctx,
        {
          kind: "splitter-flow",
          rect: { x: innerClip.x, y: row, width: innerClip.width, height: 1 },
          layerId: ctx.layer.id,
          nodeId: child.id,
          pipeId: pipe.id,
          axis: "y",
          meta: { trailing, field: "size" },
        },
        innerClip,
      );
    }
  }

  // Cross-axis trailing edges: every root direct child, shrunk nested children.
  const crossAxis: Axis = axis === "x" ? "y" : "x";
  const parentCross = axis === "x" ? inner.height : inner.width;
  const rootPipe = isRootPipe(ctx.doc, pipe.id);
  for (const child of visibleChildren) {
    const childCross = axis === "x" ? child.height : child.width;
    if (!rootPipe && childCross >= parentCross - 0.5) continue;
    const boundaryPx =
      axis === "x" ? child.y + child.height : child.x + child.width;
    if (crossAxis === "y") {
      const childRect = projectRect(ctx, child, shiftX, shiftY);
      let row = cellFromPxY(boundaryPx);
      row = clampNumber(row, innerClip.y, innerClip.y + innerClip.height - 1);
      addHit(
        ctx,
        {
          kind: "splitter-cross",
          rect: {
            x: clampNumber(childRect.x, innerClip.x, innerClip.x + innerClip.width - 1),
            y: row,
            width: Math.max(
              1,
              Math.min(childRect.width, innerClip.x + innerClip.width - childRect.x),
            ),
            height: 1,
          },
          layerId: ctx.layer.id,
          nodeId: child.id,
          pipeId: pipe.id,
          axis: "y",
          meta: { field: "crossSize" },
        },
        innerClip,
      );
    } else {
      const childRect = projectRect(ctx, child, shiftX, shiftY);
      let col = cellFromPxX(boundaryPx);
      col = clampNumber(col, innerClip.x, innerClip.x + innerClip.width - 1);
      addHit(
        ctx,
        {
          kind: "splitter-cross",
          rect: {
            x: col,
            y: clampNumber(childRect.y, innerClip.y, innerClip.y + innerClip.height - 1),
            width: 1,
            height: Math.max(
              1,
              Math.min(childRect.height, innerClip.y + innerClip.height - childRect.y),
            ),
          },
          layerId: ctx.layer.id,
          nodeId: child.id,
          pipeId: pipe.id,
          axis: "x",
          meta: { field: "crossSize" },
        },
        innerClip,
      );
    }
  }
}

function renderStrip(
  ctx: PaintContext,
  pipe: Pipe,
  box: NodeBox,
  stripPosition: StripPosition,
  shiftX: number,
  shiftY: number,
  clip: TuiRect,
  boxRect: TuiRect,
): void {
  if (!box.stripRect) return;
  const stripRect = projectRect(ctx, box.stripRect, shiftX, shiftY);
  const visible = intersectRect(
    intersectRect(intersectRect(stripRect, clip), boxRect),
    ctx.stageRect,
  );
  if (isEmptyRect(visible)) return;

  const accent = resolvePipeAccentRgb(box.color ?? pipe.color, ctx.theme);
  const stripStyle: TuiStyle = {
    fg: ctx.theme.muted,
    bg: ctx.theme.stripBg,
  };
  ctx.grid.withClip(visible, () => {
    ctx.grid.fill(stripRect, " ", stripStyle);
    if (!ctx.settingsSubDoc) {
      // Whole strip is a drag surface; individual controls register later.
      addHit(
        ctx,
        {
          kind: "strip-drag",
          rect: stripRect,
          layerId: ctx.layer.id,
          nodeId: pipe.id,
          pipeId: pipe.id,
          action: "drag-strip",
        },
        visible,
      );
    }

    const horizontal = stripPosition === "top" || stripPosition === "bottom";
    // Colored accent bar: horizontal strips get a crisp bottom edge + badge;
    // vertical strips get a vertical accent line along the content-facing edge
    // (right edge for left strips, left edge for right strips) instead of a
    // stray top-row block.
    const accentStyle: TuiStyle = { fg: accent, bg: ctx.theme.stripBg, bold: true };
    let verticalRailX = stripRect.x;
    let verticalRailWidth = stripRect.width;
    if (horizontal) {
      if (stripRect.height >= 2) {
        const edgeRow = stripRect.y + stripRect.height - 1;
        for (let x = stripRect.x; x < stripRect.x + stripRect.width; x += 1) {
          ctx.grid.putChar(x, edgeRow, "─", accentStyle);
        }
      }
      if (stripRect.width >= 1 && stripRect.height >= 1) {
        ctx.grid.putChar(stripRect.x, stripRect.y, "▍", accentStyle);
      }
    } else {
      const accentCol =
        stripPosition === "left"
          ? stripRect.x + stripRect.width - 1
          : stripRect.x;
      for (let y = stripRect.y; y < stripRect.y + stripRect.height; y += 1) {
        ctx.grid.putChar(accentCol, y, "│", accentStyle);
      }
      if (stripPosition === "left") {
        verticalRailX = stripRect.x;
      } else {
        verticalRailX = stripRect.x + 1;
      }
      verticalRailWidth = Math.max(1, stripRect.width - 1);
    }

    const label =
      pipe.label ?? box.label ?? nodeDisplayTitle(ctx.doc, pipe.id) ?? pipe.id;
    const flowMode = box.flowMode ?? resolvePipeTraits(ctx.doc, pipe.id).flow;
    let activeChildId: NodeId | null = null;
    if (ctx.activePaneId) {
      for (const childId of pipe.children) {
        if (isAncestor(ctx.doc, childId, ctx.activePaneId) || childId === ctx.activePaneId) {
          activeChildId = childId;
          break;
        }
      }
    }
    if (activeChildId === null && flowMode === "tabs") {
      activeChildId =
        pipe.children.find((id) => Boolean(ctx.doc.nodes[id])) ?? null;
    }

    const settingsActive = ctx.settingsPipeId === pipe.id;
    const items: StripItem[] = [];
    if (!ctx.settingsSubDoc) {
      items.push({
        kind: "strip-settings",
        text: `⚙ ${label}`,
        pipeId: pipe.id,
        nodeId: pipe.id,
        action: "open-settings",
        active: settingsActive,
      });
    }
    for (const childId of pipe.children) {
      if (!ctx.showHidden && !ctx.settingsSubDoc && isHiddenId(childId)) continue;
      const childNode = ctx.doc.nodes[childId];
      if (!childNode) continue;
      const title = nodeDisplayTitle(ctx.doc, childId) ?? childId;
      const closeable =
        childNode.kind === "pane" ? resolvePaneCloseable(childNode) : false;
      const tabId = ctx.settingsSubDoc && childId.startsWith("_settings:")
        ? childId.slice("_settings:".length)
        : null;
      items.push({
        kind: "strip-tab",
        text: ctx.settingsSubDoc ? `[${title}]` : title,
        pipeId: pipe.id,
        nodeId: childId,
        ...(childNode.kind === "pane" ? { paneId: childId } : {}),
        active: childId === activeChildId,
        closeable,
        ...(closeable ? { closeNodeId: childId } : {}),
        ...(tabId !== null
          ? { action: "settings-tab", meta: { tab: tabId, overlay: "settings" } }
          : {}),
      });
    }
    if (!ctx.settingsSubDoc) {
      items.push({
        kind: "strip-add",
        text: "[+]",
        pipeId: pipe.id,
        nodeId: pipe.id,
        action: "new-pane",
      });
    }

    if (horizontal) {
      const row = stripRect.y;
      const leftEdge = stripRect.x + 1;
      const rightEdge =
        stripRect.x + stripRect.width - (stripRect.width >= 6 ? 1 : 0);
      // Crisp right boundary separation for adjacent sibling strips.
      if (stripRect.width >= 6) {
        const sepX = stripRect.x + stripRect.width - 1;
        for (let y = stripRect.y; y < stripRect.y + stripRect.height; y += 1) {
          const isBottomEdge = stripRect.height >= 2 && y === stripRect.y + stripRect.height - 1;
          ctx.grid.putChar(
            sepX,
            y,
            isBottomEdge ? "┴" : "│",
            isBottomEdge ? accentStyle : { fg: ctx.theme.border, bg: ctx.theme.stripBg },
          );
        }
      }
      let cursorX = leftEdge;
      let first = true;
      const separator = (): void => {
        if (cursorX >= rightEdge) return;
        if (ctx.settingsSubDoc) {
          ctx.grid.putChar(cursorX, row, " ", stripStyle);
          cursorX += 1;
          return;
        }
        if (cursorX + 1 < rightEdge) {
          ctx.grid.putChar(cursorX, row, " ", stripStyle);
          cursorX += 1;
          ctx.grid.putChar(cursorX, row, "│", { fg: ctx.theme.border, bg: ctx.theme.stripBg });
          cursorX += 1;
        } else {
          ctx.grid.putChar(cursorX, row, "│", { fg: ctx.theme.border, bg: ctx.theme.stripBg });
          cursorX += 1;
        }
      };
      for (const item of items) {
        if (cursorX >= rightEdge) break;
        if (!first) separator();
        if (cursorX >= rightEdge) break;
        first = false;
        const remaining = rightEdge - cursorX;
        if (item.kind === "strip-tab") {
          const closeCols = item.closeable ? 1 : 0;
          const textBudget = Math.max(0, remaining - closeCols);
          if (textBudget <= 0) break;
          let shown: string;
          if (ctx.settingsSubDoc) {
            shown = truncateDisplay(item.text, textBudget, "…");
          } else if (item.closeable) {
            // Always preserve at least one space before the close affordance.
            const titleBudget = Math.max(1, textBudget - 1);
            shown = truncateDisplay(` ${item.text}`, titleBudget, "…") + " ";
          } else {
            shown = truncateDisplay(` ${item.text} `, textBudget, "…");
          }
          const shownWidth = stringDisplayWidth(shown);
          if (shownWidth <= 0) break;
          const used = shownWidth + closeCols;
          if (used > remaining) break;
          const chipBg = item.active ? ctx.theme.tabActiveBg : ctx.theme.tabBg;
          const chipFg = item.active ? ctx.theme.tabActiveFg : ctx.theme.muted;
          const itemRect: TuiRect = {
            x: cursorX,
            y: stripRect.y,
            width: used,
            height: Math.max(1, stripRect.height - 1),
          };
          ctx.grid.fill(itemRect, " ", { fg: chipFg, bg: chipBg });
          ctx.grid.text(
            cursorX,
            row,
            shown,
            {
              fg: chipFg,
              bg: chipBg,
              ...(item.active ? { bold: true } : {}),
            },
            textBudget,
          );
          addHit(
            ctx,
            {
              kind: ctx.settingsSubDoc ? "overlay" : "strip-tab",
              rect: {
                x: cursorX,
                y: stripRect.y,
                width: shownWidth,
                height: stripRect.height,
              },
              layerId: ctx.layer.id,
              nodeId: item.nodeId ?? item.pipeId,
              ...(item.paneId ? { paneId: item.paneId } : {}),
              pipeId: item.pipeId,
              ...(item.action ? { action: item.action } : {}),
              ...(item.meta ? { meta: item.meta } : {}),
            },
            visible,
          );
          if (item.closeable) {
            const closeX = cursorX + shownWidth;
            const closeRect: TuiRect = {
              x: closeX,
              y: stripRect.y,
              width: 1,
              height: stripRect.height,
            };
            ctx.grid.text(
              closeX,
              row,
              "×",
              {
                fg: item.active ? ctx.theme.danger : ctx.theme.muted,
                bg: chipBg,
                ...(item.active ? { bold: true } : {}),
              },
              1,
            );
            addHit(
              ctx,
              {
                kind: "strip-tab-close",
                rect: closeRect,
                layerId: ctx.layer.id,
                nodeId: item.closeNodeId ?? item.nodeId ?? item.pipeId,
                ...(item.paneId ? { paneId: item.paneId } : {}),
                pipeId: item.pipeId,
                action: "close-pane",
              },
              visible,
            );
          }
          cursorX += used;
        } else {
          const isSettings = item.kind === "strip-settings";
          const active = item.active === true;
          const raw = isSettings
            ? ` ${item.text} `
            : item.kind === "strip-add"
              ? ` ${item.text} `
              : ` ${item.text} `;
          const shown = truncateDisplay(raw, remaining, "…");
          const shownWidth = Math.max(1, stringDisplayWidth(shown));
          const used = Math.min(remaining, shownWidth);
          const bg = active ? accent : ctx.theme.stripBg;
          const fg = active
            ? ctx.theme.bg
            : isSettings
              ? accent
              : ctx.theme.accent;
          if (active) {
            ctx.grid.fill(
              { x: cursorX, y: stripRect.y, width: used, height: Math.max(1, stripRect.height - 1) },
              " ",
              { fg, bg, bold: true },
            );
          }
          ctx.grid.text(
            cursorX,
            row,
            truncateDisplay(raw, used, "…"),
            {
              fg,
              bg,
              ...(isSettings || active ? { bold: true } : {}),
            },
            used,
          );
          addHit(
            ctx,
            {
              kind: item.kind,
              rect: {
                x: cursorX,
                y: stripRect.y,
                width: used,
                height: stripRect.height,
              },
              layerId: ctx.layer.id,
              nodeId: item.nodeId ?? item.pipeId,
              pipeId: item.pipeId,
              ...(item.action ? { action: item.action } : {}),
              ...(active ? { meta: { settingsOpen: true } } : {}),
            },
            visible,
          );
          cursorX += used;
        }
      }
    } else {
      // Vertical rail: stack padded text rows with separators; keep the ×
      // affordance separated by a blank row from the title. The content-facing
      // edge column is reserved for the vertical accent line.
      const railWidth = verticalRailWidth;
      const railX = verticalRailX;
      const topEdge = stripRect.y + 1;
      const bottomEdge = stripRect.y + stripRect.height;
      let cursorY = topEdge;
      let first = true;
      for (const item of items) {
        if (cursorY >= bottomEdge) break;
        if (!first && cursorY < bottomEdge) {
          ctx.grid.text(railX, cursorY, "│", { fg: ctx.theme.border, bg: ctx.theme.stripBg }, railWidth);
          cursorY += 1;
        }
        if (cursorY >= bottomEdge) break;
        first = false;
        const isTab = item.kind === "strip-tab";
        const isSettings = item.kind === "strip-settings";
        const active = item.active === true;
        const textRows = Array.from(
          ctx.settingsSubDoc ? item.text : ` ${item.text} `,
        );
        const closeRows = item.closeable ? 2 : 0;
        const rowsNeeded = textRows.length + closeRows;
        const availableRows = bottomEdge - cursorY;
        const shownRows = Math.min(rowsNeeded, availableRows);
        if (shownRows <= 0) break;
        const chipBg = isTab
          ? item.active
            ? ctx.theme.tabActiveBg
            : ctx.theme.tabBg
          : active
            ? accent
            : ctx.theme.stripBg;
        const chipFg = isTab
          ? item.active
            ? ctx.theme.tabActiveFg
            : ctx.theme.muted
          : active
            ? ctx.theme.bg
            : isSettings
              ? accent
              : ctx.theme.accent;
        const itemRect: TuiRect = {
          x: railX,
          y: cursorY,
          width: railWidth,
          height: shownRows,
        };
        ctx.grid.fill(itemRect, " ", { fg: chipFg, bg: chipBg });
        const bodyRows = item.closeable ? Math.max(0, shownRows - closeRows) : shownRows;
        let rowOffset = 0;
        for (let ci = 0; ci < textRows.length && rowOffset < bodyRows; ci += 1) {
          ctx.grid.text(
            railX,
            cursorY + rowOffset,
            textRows[ci]!,
            {
              fg: chipFg,
              bg: chipBg,
              ...(isTab && item.active ? { bold: true } : {}),
              ...(isSettings && active ? { bold: true } : {}),
            },
            railWidth,
          );
          rowOffset += 1;
        }
        if (isTab) {
          const titleRows = Math.max(1, bodyRows);
          addHit(
            ctx,
            {
              kind: ctx.settingsSubDoc ? "overlay" : "strip-tab",
              rect: {
                x: railX,
                y: cursorY,
                width: railWidth,
                height: titleRows,
              },
              layerId: ctx.layer.id,
              nodeId: item.nodeId ?? item.pipeId,
              ...(item.paneId ? { paneId: item.paneId } : {}),
              pipeId: item.pipeId,
              ...(item.action ? { action: item.action } : {}),
              ...(item.meta ? { meta: item.meta } : {}),
            },
            visible,
          );
          if (item.closeable && shownRows >= rowsNeeded) {
            const closeY = cursorY + bodyRows + 1;
            ctx.grid.text(
              railX,
              closeY,
              "×",
              {
                fg: item.active ? ctx.theme.danger : ctx.theme.muted,
                bg: chipBg,
                ...(item.active ? { bold: true } : {}),
              },
              railWidth,
            );
            addHit(
              ctx,
              {
                kind: "strip-tab-close",
                rect: {
                  x: railX,
                  y: closeY,
                  width: railWidth,
                  height: 1,
                },
                layerId: ctx.layer.id,
                nodeId: item.closeNodeId ?? item.nodeId ?? item.pipeId,
                ...(item.paneId ? { paneId: item.paneId } : {}),
                pipeId: item.pipeId,
                action: "close-pane",
              },
              visible,
            );
          }
        } else {
          addHit(
            ctx,
            {
              kind: item.kind,
              rect: itemRect,
              layerId: ctx.layer.id,
              nodeId: item.nodeId ?? item.pipeId,
              pipeId: item.pipeId,
              ...(item.action ? { action: item.action } : {}),
              ...(active ? { meta: { settingsOpen: true } } : {}),
            },
            visible,
          );
        }
        cursorY += shownRows;
      }
    }
  });
}

// --- stacks --------------------------------------------------------------

function renderStack(
  ctx: PaintContext,
  stack: StackNode,
  box: NodeBox,
  clip: TuiRect,
): void {
  const shift = currentShift();
  const items = box.stackItems ?? [];
  for (const item of items) {
    if (!item.visible) continue;
    if (item.window?.state === "minimized") continue;
    if (!ctx.showHidden && !ctx.settingsSubDoc && (isHiddenId(item.nodeId) || isHiddenId(item.id))) continue;
    const childBox = ctx.geometry.byId.get(item.nodeId);
    if (!childBox || childBox.hidden) continue;
    if (!ctx.showHidden && !ctx.settingsSubDoc && isHiddenId(childBox.id)) continue;

    let itemShiftX = shift.shiftX;
    let itemShiftY = shift.shiftY;
    if (!item.follow && ctx.layerFollow && !ctx.layerMaximized) {
      itemShiftX += ctx.camera.x;
      itemShiftY += ctx.camera.y;
    }
    const itemRect = projectRect(ctx, item.frame, itemShiftX, itemShiftY);
    if (isEmptyRect(itemRect)) continue;
    const itemClip = intersectRect(clip, intersectRect(itemRect, ctx.stageRect));
    if (isEmptyRect(itemClip)) continue;

    const itemCtx: PaintContext =
      item.pointerEvents === "none" && !ctx.suppressHit
        ? { ...ctx, suppressHit: true }
        : ctx;
    ctx.grid.withClip(itemClip, () => {
      if (item.window && item.window.state !== "minimized" && item.window.state !== "maximized") {
        ctx.grid.box(itemRect, baseStyle(ctx.theme.border, ctx.theme.surface), "single");
      }
      renderNode(itemCtx, childBox, itemShiftX, itemShiftY, itemClip);
      if (item.opacity < 1) {
        ctx.grid.applyOpacity(itemRect, item.opacity, ctx.theme.bg);
      }
    });
  }
  void stack;
}

// --- layers --------------------------------------------------------------

function renderLayer(
  ctxBase: Omit<PaintContext, "originX" | "originY" | "layer" | "layerActive" | "layerFollow" | "layerMaximized" | "suppressHit" | "activePaneId">,
  layer: Layer,
  layerGeometry: { frame: { x: number; y: number; width: number; height: number }; root: NodeBox },
): void {
  const layerWindow = resolveLayerWindow(layer);
  const maximized = isLayerWindowMaximized(layer);
  const follow = resolveLayerFollow(layer);
  const camera = ctxBase.camera;
  const originX = maximized ? 0 : follow ? layerGeometry.frame.x - camera.x : layerGeometry.frame.x;
  const originY = maximized ? 0 : follow ? layerGeometry.frame.y - camera.y : layerGeometry.frame.y;
  const active = layer.id === ctxBase.doc.activeLayerId;
  const pointerNone = resolveLayerPointerEvents(layer) === "none";
  const ctx: PaintContext = {
    ...ctxBase,
    activePaneId: layer.activePaneId,
    layer,
    layerActive: active,
    layerFollow: follow,
    layerMaximized: maximized,
    suppressHit: pointerNone,
    originX,
    originY,
  };
  const layerRect = projectRect(ctx, {
    x: 0,
    y: 0,
    width: layerGeometry.frame.width,
    height: layerGeometry.frame.height,
  });
  if (isEmptyRect(layerRect)) return;
  const layerClip = intersectRect(ctx.stageRect, layerRect);
  if (isEmptyRect(layerClip)) return;

  const opacity = resolveLayerOpacity(layer);
  ctx.grid.withClip(layerClip, () => {
    if (layerWindow) {
      ctx.grid.fill(layerRect, " ", baseStyle(ctx.theme.fg, ctx.theme.surface));
      ctx.grid.box(
        layerRect,
        baseStyle(active ? ctx.theme.borderActive : ctx.theme.border, ctx.theme.surface),
        "single",
      );
    }
    renderNode(ctx, layerGeometry.root, 0, 0, layerClip);
    if (layerWindow && !maximized && !pointerNone) {
      const right = layerRect.x + layerRect.width - 1;
      const bottom = layerRect.y + layerRect.height - 1;
      const eRect: TuiRect = {
        x: right,
        y: Math.min(layerRect.y + 1, bottom),
        width: 1,
        height: Math.max(1, layerRect.height - 2),
      };
      const sRect: TuiRect = {
        x: Math.min(layerRect.x + 1, right),
        y: bottom,
        width: Math.max(1, layerRect.width - 2),
        height: 1,
      };
      const seRect: TuiRect = { x: right, y: bottom, width: 1, height: 1 };
      addHit(
        ctx,
        {
          kind: "window-resize",
          rect: eRect,
          layerId: layer.id,
          action: "e",
          meta: { resize: "e" },
        },
        layerClip,
      );
      addHit(
        ctx,
        {
          kind: "window-resize",
          rect: sRect,
          layerId: layer.id,
          action: "s",
          meta: { resize: "s" },
        },
        layerClip,
      );
      addHit(
        ctx,
        {
          kind: "window-resize",
          rect: seRect,
          layerId: layer.id,
          action: "se",
          meta: { resize: "se" },
        },
        layerClip,
      );
    }
    if (opacity < 1) ctx.grid.applyOpacity(layerRect, opacity, ctx.theme.bg);
  });
}

// --- optional overlays (mod target, drop indicator, picked, drag preview) ---

function drawModTarget(grid: CellGrid, rect: TuiRect, theme: TuiTheme): void {
  grid.box(rect, { fg: theme.accent, bold: true }, "heavy");
  grid.putChar(rect.x, rect.y, "◆", { fg: theme.accent, bold: true });
}

function drawPickedBadge(
  grid: CellGrid,
  stageRect: TuiRect,
  nodeId: NodeId,
  theme: TuiTheme,
): void {
  const text = truncateDisplay(`◆ picked: ${nodeId}`, stageRect.width);
  if (!text) return;
  grid.fill(
    { x: stageRect.x, y: stageRect.y, width: Math.min(stageRect.width, stringDisplayWidth(text)), height: 1 },
    " ",
    { fg: theme.bg, bg: theme.accent, bold: true },
  );
  grid.text(stageRect.x, stageRect.y, text, { fg: theme.bg, bg: theme.accent, bold: true });
}

function drawDropIndicator(
  grid: CellGrid,
  indicator: TuiDropIndicator,
  nodeRects: Map<NodeId, TuiRect>,
  stageRect: TuiRect,
  theme: TuiTheme,
): void {
  let rect: TuiRect | null = indicator.rect ?? null;
  if (!rect && indicator.targetId) {
    const found = nodeRects.get(indicator.targetId);
    if (found) rect = { ...found };
  }
  if (!rect) return;
  if (indicator.kind === "insert") {
    const style: TuiStyle = { fg: theme.accent, bg: theme.accent, bold: true };
    const horizontal =
      indicator.axis === "y" || (indicator.axis === undefined && rect.height <= 1);
    if (horizontal) {
      const row = clampNumber(rect.y, stageRect.y, stageRect.y + stageRect.height - 1);
      const x = Math.max(stageRect.x, rect.x);
      const width = Math.min(rect.width || stageRect.width, stageRect.x + stageRect.width - x);
      grid.fill({ x, y: row, width, height: 1 }, "━", style);
    } else {
      const col = clampNumber(rect.x, stageRect.x, stageRect.x + stageRect.width - 1);
      const y = Math.max(stageRect.y, rect.y);
      const height = Math.min(
        rect.height || stageRect.height,
        stageRect.y + stageRect.height - y,
      );
      grid.fill({ x: col, y, width: 1, height }, "┃", style);
    }
    return;
  }
  grid.box(rect, { fg: theme.accent, bold: true }, "heavy");
  if (indicator.label) {
    const text = truncateDisplay(indicator.label, Math.max(0, rect.width - 2));
    if (text) grid.text(rect.x + 1, rect.y, text, { fg: theme.accent, bg: theme.bg, bold: true });
  }
}

function drawDragPreview(
  grid: CellGrid,
  preview: { col: number; row: number; label: string },
  theme: TuiTheme,
): void {
  const col = clampNumber(Math.floor(preview.col), 0, grid.cols - 1);
  const row = clampNumber(Math.floor(preview.row), 0, grid.rows - 1);
  const maxWidth = grid.cols - col;
  const label = truncateDisplay(preview.label, maxWidth, "…");
  if (!label) return;
  const width = Math.max(1, Math.min(maxWidth, stringDisplayWidth(label)));
  grid.fill({ x: col, y: row, width, height: 1 }, " ", {
    fg: theme.bg,
    bg: theme.accent,
    bold: true,
  });
  grid.text(col, row, label, { fg: theme.bg, bg: theme.accent, bold: true }, width);
}

function renderDock(
  ctxBase: { grid: CellGrid; stageRect: TuiRect; theme: TuiTheme },
  minimized: readonly Layer[],
): Array<{ layer: Layer; rect: TuiRect }> {
  const hits: Array<{ layer: Layer; rect: TuiRect }> = [];
  if (minimized.length === 0) return hits;
  const stage = ctxBase.stageRect;
  if (stage.height <= 0 || stage.width <= 0) return hits;
  const row = stage.y + stage.height - 1;
  const theme = ctxBase.theme;
  ctxBase.grid.fill(
    { x: stage.x, y: row, width: stage.width, height: 1 },
    " ",
    { fg: theme.fg, bg: theme.surface },
  );
  let cursorX = stage.x;
  const rightEdge = stage.x + stage.width;
  for (const layer of minimized) {
    if (cursorX >= rightEdge) break;
    const label = layer.name?.trim() || layer.id;
    const text = truncateDisplay(`[ ❐ ${label} ]`, rightEdge - cursorX, "…");
    if (!text) break;
    const width = Math.max(1, stringDisplayWidth(text));
    const rect: TuiRect = { x: cursorX, y: row, width, height: 1 };
    ctxBase.grid.fill(rect, " ", { fg: theme.accent, bg: theme.stripBg, bold: true });
    ctxBase.grid.text(cursorX, row, text, {
      fg: theme.accent,
      bg: theme.stripBg,
      bold: true,
    });
    hits.push({ layer, rect });
    cursorX += width + 1;
  }
  return hits;
}

function drawResizeCrosshair(
  grid: CellGrid,
  nodeRects: Map<NodeId, TuiRect>,
  geometry: LayoutGeometry,
  nodeId: NodeId,
  theme: TuiTheme,
): void {
  const rect = nodeRects.get(nodeId);
  if (!rect || rect.width < 4 || rect.height < 4) return;
  const inner: TuiRect = {
    x: rect.x + 1,
    y: rect.y + 1,
    width: rect.width - 2,
    height: rect.height - 2,
  };
  if (inner.width < 3 || inner.height < 3) return;
  const midX = inner.x + Math.floor((inner.width - 1) / 2);
  const midY = inner.y + Math.floor((inner.height - 1) / 2);
  const lineStyle: TuiStyle = { fg: theme.accent, bold: true };
  const tickStyle: TuiStyle = { fg: theme.accent, bold: true };
  // Horizontal dashed line + left/right end ticks.
  for (let x = inner.x; x < inner.x + inner.width; x += 1) {
    if (x === midX) continue;
    grid.putChar(x, midY, "┄", lineStyle);
  }
  grid.putChar(inner.x, midY, "├", tickStyle);
  grid.putChar(inner.x + inner.width - 1, midY, "┤", tickStyle);
  // Vertical dashed line + top/bottom end ticks.
  for (let y = inner.y; y < inner.y + inner.height; y += 1) {
    if (y === midY) continue;
    grid.putChar(midX, y, "┆", lineStyle);
  }
  grid.putChar(midX, inner.y, "┬", tickStyle);
  grid.putChar(midX, inner.y + inner.height - 1, "┴", tickStyle);
  grid.putChar(midX, midY, "┼", { fg: theme.accent, bold: true });

  const box = geometry.byId.get(nodeId);
  const widthPx = Math.round(box?.width ?? inner.width * 10);
  const heightPx = Math.round(box?.height ?? inner.height * 20);
  const pillRaw = ` ${widthPx} × ${heightPx} `;
  const maxPillWidth = Math.max(1, inner.width);
  const pillText = truncateDisplay(pillRaw, maxPillWidth, "…");
  const pillWidth = Math.max(1, Math.min(maxPillWidth, stringDisplayWidth(pillText)));
  if (pillWidth <= 0) return;
  // Offset the dimension pill slightly from center so it never hides ┼.
  const pillX = clampNumber(
    midX + 2,
    inner.x,
    Math.max(inner.x, inner.x + inner.width - pillWidth),
  );
  const pillY = midY > inner.y ? midY - 1 : Math.min(midY + 1, inner.y + inner.height - 1);
  grid.fill(
    { x: pillX, y: pillY, width: pillWidth, height: 1 },
    " ",
    { fg: theme.bg, bg: theme.accent, bold: true },
  );
  grid.text(
    pillX,
    pillY,
    pillText,
    { fg: theme.bg, bg: theme.accent, bold: true },
    pillWidth,
  );
}

// --- entry points --------------------------------------------------------

interface PaintedLayout {
  grid: CellGrid;
  hitMap: TuiHitMap;
  geometry: LayoutGeometry;
  viewportPx: { width: number; height: number };
  stageRect: TuiRect;
  minimisedHits: Array<{ layer: Layer; rect: TuiRect }>;
}

function paintLayout(doc: LayoutDoc, options: TuiRenderOptions): PaintedLayout {
  const cols = Math.max(1, Math.floor(Number.isFinite(options.cols) ? options.cols : 1));
  const rows = Math.max(1, Math.floor(Number.isFinite(options.rows) ? options.rows : 1));
  const topInset = clampNumber(
    Math.floor(Number.isFinite(options.topInsetRows) ? options.topInsetRows! : 0),
    0,
    rows - 1,
  );
  const bottomInset = clampNumber(
    Math.floor(Number.isFinite(options.bottomInsetRows) ? options.bottomInsetRows! : 0),
    0,
    Math.max(0, rows - topInset - 1),
  );
  const stageRect: TuiRect = {
    x: 0,
    y: topInset,
    width: cols,
    height: Math.max(1, rows - topInset - bottomInset),
  };
  const cellWidthPx = Math.max(
    1,
    Number.isFinite(options.cellWidthPx) ? options.cellWidthPx! : 10,
  );
  const cellHeightPx = Math.max(
    1,
    Number.isFinite(options.cellHeightPx) ? options.cellHeightPx! : 20,
  );
  const viewportPx = {
    width: stageRect.width * cellWidthPx,
    height: stageRect.height * cellHeightPx,
  };
  const theme = options.themeOverride ?? resolveThemeOption(doc, options);
  const density = resolveDensity(doc, options.density);
  const metrics = densityMetrics(density);
  const camera: CanvasCamera = {
    x: Number.isFinite(options.camera?.x) ? options.camera!.x : 0,
    y: Number.isFinite(options.camera?.y) ? options.camera!.y : 0,
  };
  const layoutOptions: LayoutOptions = {
    ...DEFAULT_LAYOUT_OPTIONS,
    gap: metrics.gap,
    padding: metrics.padding,
    scrollPadding: 4,
    headerSize: metrics.headerSize,
    viewportWidth: viewportPx.width,
    viewportHeight: viewportPx.height,
    minPaneWidth: 120,
    minPaneHeight: 96,
    defaultPaneExtent: 160,
    minPipeSize: 160,
    maxPipeSize: 2400,
    defaultPipeSize: 420,
    ...(options.layoutOptions ?? {}),
  };
  const geometry = computeGeometry(doc, layoutOptions);
  const grid = new CellGrid(cols, rows);
  grid.clear(baseStyle(theme.fg, theme.bg));
  const i18n = options.i18n ?? createI18n();
  const baseContext = {
    doc,
    theme,
    density,
    options: geometry.options,
    camera,
    grid,
    hitMap: new TuiHitMap(),
    stageRect,
    rootStripPos: rootStripPosition(doc),
    activeLayerId: doc.activeLayerId,
    showHidden: options.showHidden === true,
    inputExclusive: options.inputExclusive === true,
    i18n,
    scrollOffsets: options.scrollOffsets ?? new Map<NodeId, number>(),
    paneScrollOffsets: options.paneScrollOffsets ?? new Map<NodeId, number>(),
    settingsPipeId: options.settingsPipeId ?? null,
    settingsSubDoc: options.settingsSubDoc === true,
    resizeCrosshair: options.resizeCrosshair ?? [],
    cellWidthPx,
    cellHeightPx,
    nodeRects: new Map<NodeId, TuiRect>(),
    geometry,
    hooks: options.hooks,
  };

  if (options.hooks?.renderBackground) {
    try {
      options.hooks.renderBackground(grid, {
        cols,
        rows,
        camera,
        theme,
      });
    } catch {
      // Host background hooks must not break layout rendering.
    }
  }

  // Background empty-canvas target (lowest priority; nodes/strips paint over it).
  baseContext.hitMap.add({
    kind: "empty-canvas",
    rect: stageRect,
    action: "new-pane",
  });

  const minimized: Layer[] = [];
  for (const layer of doc.layers) {
    if (layer.visible === false) continue;
    if (layer.detached === true) continue;
    if (!options.showHidden && !options.settingsSubDoc && isHiddenId(layer.id)) continue;
    if (isLayerWindowMinimized(layer)) {
      minimized.push(layer);
      continue;
    }
    if (!options.showHidden && !options.settingsSubDoc && isHiddenId(layer.rootId)) continue;
    const layerGeometry = geometry.layerById.get(layer.id);
    if (!layerGeometry) continue;
    renderLayer(baseContext, layer, layerGeometry);
  }

  const minimisedHits = renderDock(baseContext, minimized);
  for (const { layer, rect } of minimisedHits) {
    baseContext.hitMap.add({
      kind: "dock-restore",
      rect,
      layerId: layer.id,
      action: "restore-window",
    });
  }

  // In-pane resize crosshair overlay (drawn above panes, below mod/drag chrome).
  if (baseContext.resizeCrosshair.length > 0) {
    for (const nodeId of baseContext.resizeCrosshair) {
      drawResizeCrosshair(grid, baseContext.nodeRects, geometry, nodeId, theme);
    }
  }

  // Mod+ target highlight.
  if (options.modTargetId) {
    const rect = baseContext.nodeRects.get(options.modTargetId);
    if (rect) drawModTarget(grid, rect, theme);
  }

  // Drop indicator.
  if (options.dropIndicator) {
    drawDropIndicator(grid, options.dropIndicator, baseContext.nodeRects, stageRect, theme);
  }

  // Click-only movement picked-node banner.
  if (options.pickedNodeId) {
    drawPickedBadge(grid, stageRect, options.pickedNodeId, theme);
  }

  // Drag preview ghost (top-most visual). Resize drags paint the in-pane
  // crosshair + dimension pill instead of a redundant floating badge.
  if (options.dragPreview && (options.resizeCrosshair?.length ?? 0) === 0) {
    drawDragPreview(grid, options.dragPreview, theme);
  }

  return { grid, hitMap: baseContext.hitMap, geometry, viewportPx, stageRect, minimisedHits };
}

/** Render a layout to a fresh grid + frame. */
export function renderLayoutToGrid(
  doc: LayoutDoc,
  options: TuiRenderOptions,
): TuiRenderResult {
  const painted = paintLayout(doc, options);
  const frame = painted.grid.toFrame();
  return {
    grid: painted.grid,
    frame,
    hitMap: painted.hitMap,
    geometry: painted.geometry,
    viewportPx: painted.viewportPx,
    stageRect: painted.stageRect,
  };
}

/** Render a layout and diff dirty rows against an optional previous grid. */
export function renderLayoutFrame(
  doc: LayoutDoc,
  options: TuiRenderOptions,
  prev?: CellGrid | null,
): TuiRenderResult {
  const painted = paintLayout(doc, options);
  const frame = painted.grid.toFrame(prev ?? undefined);
  return {
    grid: painted.grid,
    frame,
    hitMap: painted.hitMap,
    geometry: painted.geometry,
    viewportPx: painted.viewportPx,
    stageRect: painted.stageRect,
  };
}

/**
 * Blit a sub-grid into a target grid at `(offsetX, offsetY)` preserving cell
 * styles, and translate a sub hit map into the target map (optionally tagging
 * targets with `scopePrefix` / `subDoc` metadata and clipping them to `clip`).
 */
export function blitGrid(
  targetGrid: CellGrid,
  targetHitMap: TuiHitMap,
  subGrid: CellGrid,
  subHitMap: TuiHitMap,
  offsetX: number,
  offsetY: number,
  clip?: TuiRect,
  scopePrefix?: string,
): void {
  const frame = subGrid.toFrame();
  const clipRect: TuiRect = clip ?? {
    x: offsetX,
    y: offsetY,
    width: subGrid.cols,
    height: subGrid.rows,
  };
  targetGrid.withClip(clipRect, () => {
    for (let row = 0; row < frame.lines.length; row += 1) {
      const runs = frame.lines[row] ?? [];
      targetGrid.runs(offsetX, offsetY + row, runs, subGrid.cols);
    }
  });
  for (const target of subHitMap.all()) {
    const translated: TuiRect = {
      x: target.rect.x + offsetX,
      y: target.rect.y + offsetY,
      width: target.rect.width,
      height: target.rect.height,
    };
    const clipped = intersectRect(translated, clipRect);
    if (isEmptyRect(clipped)) continue;
    targetHitMap.add({
      ...target,
      rect: clipped,
      ...(scopePrefix
        ? {
            meta: {
              ...(target.meta ?? {}),
              scope: scopePrefix,
              subDoc: true,
            },
          }
        : {}),
    });
  }
}

/**
 * Render an arbitrary `LayoutDoc` into a cell rectangle of an existing grid,
 * translating hit targets into the parent hit map. Used by the protected
 * embedded settings pipe (a real `buildSettingsLayoutDoc` LayoutDoc) and by
 * hosts embedding a second layout surface in a terminal panel.
 */
export function renderLayoutIntoRect(
  grid: CellGrid,
  hitMap: TuiHitMap,
  doc: LayoutDoc,
  rect: TuiRect,
  options: Omit<TuiRenderOptions, "cols" | "rows">,
  scopePrefix?: string,
): TuiRenderResult {
  const width = Math.max(1, Math.floor(rect.width));
  const height = Math.max(1, Math.floor(rect.height));
  const sub = renderLayoutToGrid(doc, {
    ...options,
    cols: width,
    rows: height,
    topInsetRows: 0,
    bottomInsetRows: 0,
    settingsSubDoc: options.settingsSubDoc ?? true,
  });
  blitGrid(
    grid,
    hitMap,
    sub.grid,
    sub.hitMap,
    Math.floor(rect.x),
    Math.floor(rect.y),
    { x: Math.floor(rect.x), y: Math.floor(rect.y), width, height },
    scopePrefix,
  );
  return sub;
}

// Re-export helper types that callers often need alongside rendering.
export type { TuiDropIndicator, TuiHitTarget, TuiRenderOptions } from "./types.ts";
export { stringDisplayWidth };
