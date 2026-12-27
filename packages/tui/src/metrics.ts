/**
 * Shared terminal layout metrics (pure math, no host/runtime globals).
 *
 * Keeps the interactive controller, overlays and the renderer on the exact
 * same virtual-pixel viewport and command-bound numbers.
 */
import {
  DEFAULT_LAYOUT_OPTIONS,
  boundsFromOptions,
  resolvePipeTraits,
  type CommandBounds,
  type LayoutDoc,
  type LayoutOptions,
  type NodeId,
  type StripPosition,
} from "@niri-layout/core";
import type { TuiRect } from "./frame.ts";
import type { TuiDensityName, TuiTheme, TuiThemeName } from "./theme.ts";
import { resolveTuiTheme } from "./theme.ts";
import type { TuiRenderOptions } from "./types.ts";

export interface TuiStageMetrics {
  cols: number;
  rows: number;
  topInset: number;
  bottomInset: number;
  stageRect: TuiRect;
  cellWidthPx: number;
  cellHeightPx: number;
  viewportPx: { width: number; height: number };
  layoutOptions: LayoutOptions;
  commandBounds: CommandBounds;
}

function clampNumber(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function finiteOr(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

export function tuiDensityMetrics(density: TuiDensityName): {
  gap: number;
  padding: number;
  headerSize: number;
} {
  if (density === "compact") return { gap: 6, padding: 6, headerSize: 28 };
  if (density === "touch") return { gap: 12, padding: 12, headerSize: 46 };
  return { gap: 8, padding: 8, headerSize: 34 };
}

export function resolveTuiDensityOption(
  doc: LayoutDoc,
  option: TuiDensityName | "auto" | undefined,
): TuiDensityName {
  const raw = option ?? doc.ui?.density ?? "auto";
  if (raw === "compact" || raw === "touch" || raw === "default") return raw;
  return "default";
}

export function resolveTuiThemeOption(doc: LayoutDoc, option: TuiThemeName | "auto" | undefined): TuiThemeName | "auto" {
  const raw = option ?? doc.ui?.theme ?? "auto";
  return raw === "day" || raw === "night" || raw === "warm" || raw === "auto" ? raw : "auto";
}

export function resolveTuiStage(
  doc: LayoutDoc,
  options: TuiRenderOptions & { theme?: TuiThemeName | "auto" },
): TuiStageMetrics {
  const cols = Math.max(1, Math.floor(finiteOr(options.cols, 1)));
  const rows = Math.max(1, Math.floor(finiteOr(options.rows, 1)));
  const topInset = clampNumber(
    Math.floor(finiteOr(options.topInsetRows, 0)),
    0,
    rows - 1,
  );
  const bottomInset = clampNumber(
    Math.floor(finiteOr(options.bottomInsetRows, 0)),
    0,
    Math.max(0, rows - topInset - 1),
  );
  const stageRect: TuiRect = {
    x: 0,
    y: topInset,
    width: cols,
    height: Math.max(1, rows - topInset - bottomInset),
  };
  const cellWidthPx = Math.max(1, finiteOr(options.cellWidthPx, 10));
  const cellHeightPx = Math.max(1, finiteOr(options.cellHeightPx, 20));
  const viewportPx = {
    width: stageRect.width * cellWidthPx,
    height: stageRect.height * cellHeightPx,
  };
  const densityOption = resolveTuiDensityOption(doc, options.density);
  const metrics = tuiDensityMetrics(densityOption);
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
  };
  const commandBounds = boundsFromOptions(layoutOptions);
  return {
    cols,
    rows,
    topInset,
    bottomInset,
    stageRect,
    cellWidthPx,
    cellHeightPx,
    viewportPx,
    layoutOptions,
    commandBounds,
  };
}

export function resolveTuiRenderTheme(
  doc: LayoutDoc,
  option: TuiThemeName | "auto" | undefined,
  systemDark: boolean | undefined,
): TuiTheme {
  return resolveTuiTheme(resolveTuiThemeOption(doc, option), systemDark === true);
}

export function rootStripPositionOf(doc: LayoutDoc): StripPosition {
  const active =
    doc.layers.find((layer) => layer.id === doc.activeLayerId) ??
    doc.layers[doc.layers.length - 1];
  if (!active) return "bottom";
  const root = doc.nodes[active.rootId];
  if (root?.kind === "pipe") return resolvePipeTraits(doc, root.id).stripPosition;
  return "bottom";
}

/** Project a node box to terminal cells matching render.ts projection. */
export function projectNodeBoxToStage(
  box: { x: number; y: number; width: number; height: number },
  stage: TuiStageMetrics,
  originX = 0,
  originY = 0,
): TuiRect {
  const left = originX + box.x;
  const top = originY + box.y;
  const x = Math.round(left / stage.cellWidthPx) + stage.stageRect.x;
  const y = Math.round(top / stage.cellHeightPx) + stage.stageRect.y;
  const rightCell = Math.round((left + box.width) / stage.cellWidthPx) + stage.stageRect.x;
  const bottomCell = Math.round((top + box.height) / stage.cellHeightPx) + stage.stageRect.y;
  return {
    x,
    y,
    width: Math.max(0, rightCell - x),
    height: Math.max(0, bottomCell - y),
  };
}

export function intersectTuiRect(a: TuiRect, b: TuiRect): TuiRect {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  const right = Math.min(a.x + a.width, b.x + b.width);
  const bottom = Math.min(a.y + a.height, b.y + b.height);
  return { x, y, width: Math.max(0, right - x), height: Math.max(0, bottom - y) };
}

export function nodeIdInDoc(doc: LayoutDoc, id: NodeId | undefined): boolean {
  return Boolean(id && doc.nodes[id]);
}
