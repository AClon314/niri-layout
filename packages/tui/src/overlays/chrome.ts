/**
 * Built-in TUI chrome overlays: window dock, empty-layout hint and toast.
 * Pure cell-grid drawing + hit-target registration; zero host globals.
 */
import {
  isHiddenId,
  isLayerWindowMinimized,
  type Layer,
  type LayoutDoc,
} from "@niri-layout/core";
import type { I18n } from "@niri-layout/i18n";
import type { CellGrid, TuiRect } from "../frame.ts";
import type { TuiHitMap } from "../types.ts";
import type { TuiTheme } from "../theme.ts";
import { stringDisplayWidth, truncateDisplay, wrapDisplay } from "../width.ts";

export function renderWindowDock(
  grid: CellGrid,
  doc: LayoutDoc,
  rect: TuiRect,
  hitMap: TuiHitMap,
  theme: TuiTheme,
  i18n: I18n,
  showHidden = false,
): void {
  const minimized = doc.layers.filter(
    (layer) =>
      !isLayerWindowMinimized(layer) ||
      layer.visible === false ||
      layer.detached === true ||
      (!showHidden && isHiddenId(layer.id))
      ? false
      : true,
  );
  if (minimized.length === 0) return;
  if (rect.width <= 0 || rect.height <= 0) return;
  const row = rect.y + rect.height - 1;
  grid.fill({ x: rect.x, y: row, width: rect.width, height: 1 }, " ", {
    fg: theme.fg,
    bg: theme.surface,
  });
  let cursorX = rect.x;
  const rightEdge = rect.x + rect.width;
  for (const layer of minimized) {
    if (cursorX >= rightEdge) break;
    const name = typeof layer.name === "string" && layer.name.trim()
      ? layer.name.trim()
      : layer.id;
    const label = `[ ❐ ${name} ]`;
    const text = truncateDisplay(label, rightEdge - cursorX, "…");
    if (!text) break;
    const width = Math.max(1, stringDisplayWidth(text));
    const buttonRect: TuiRect = { x: cursorX, y: row, width, height: 1 };
    grid.fill(buttonRect, " ", {
      fg: theme.accent,
      bg: theme.stripBg,
      bold: true,
    });
    grid.text(cursorX, row, text, {
      fg: theme.accent,
      bg: theme.stripBg,
      bold: true,
    });
    hitMap.add({
      kind: "dock-restore",
      rect: buttonRect,
      layerId: layer.id,
      action: "restore-window",
      meta: { name, ariaLabel: i18n.t("demo.window.dock.restoreAria", { title: name }) },
    });
    cursorX += width + 1;
  }
}

export function renderEmptyHint(
  grid: CellGrid,
  stageRect: TuiRect,
  hitMap: TuiHitMap,
  theme: TuiTheme,
  i18n: I18n,
  shortcutLabel?: string,
): void {
  if (stageRect.width <= 2 || stageRect.height <= 1) return;
  const title = i18n.t("demo.app.emptyHint.title");
  const body = shortcutLabel
    ? i18n.t("demo.app.emptyHint.body", { shortcut: shortcutLabel })
    : i18n.t("demo.app.emptyHint.bodyNoShortcut");
  const maxBoxWidth = Math.min(Math.max(8, stageRect.width - 2), 56);
  const innerWidth = Math.max(1, maxBoxWidth - 2);
  const bodyLines = wrapDisplay(body, innerWidth);
  const contentHeight = 1 + bodyLines.length;
  const boxHeight = Math.min(Math.max(3, contentHeight + 2), Math.max(3, stageRect.height - 1));
  const boxWidth = maxBoxWidth;
  const boxRect: TuiRect = {
    x: stageRect.x + Math.max(0, Math.floor((stageRect.width - boxWidth) / 2)),
    y: stageRect.y + Math.max(0, Math.floor((stageRect.height - boxHeight) / 2)),
    width: boxWidth,
    height: boxHeight,
  };
  grid.fill(boxRect, " ", { fg: theme.fg, bg: theme.overlayBg });
  grid.box(boxRect, { fg: theme.overlayBorder, bg: theme.overlayBg }, "rounded");

  const center = (text: string, row: number, style: Parameters<CellGrid["text"]>[3]): void => {
    const trimmed = truncateDisplay(text, innerWidth, "…");
    const width = stringDisplayWidth(trimmed);
    const x = boxRect.x + 1 + Math.max(0, Math.floor((innerWidth - width) / 2));
    grid.text(x, row, trimmed, style);
  };
  const firstRow = boxRect.y + 1;
  if (firstRow < boxRect.y + boxRect.height - 1) {
    center(title, firstRow, { fg: theme.accent, bg: theme.overlayBg, bold: true });
  }
  for (let index = 0; index < bodyLines.length; index += 1) {
    const row = firstRow + 1 + index;
    if (row >= boxRect.y + boxRect.height - 1) break;
    center(bodyLines[index] ?? "", row, { fg: theme.muted, bg: theme.overlayBg });
  }
  hitMap.add({
    kind: "overlay",
    rect: boxRect,
    action: "empty-hint-add",
    meta: { emptyHint: true },
  });
}

export function renderToast(
  grid: CellGrid,
  cols: number,
  rows: number,
  message: string,
  theme: TuiTheme,
): void {
  if (!message || cols <= 0 || rows <= 0) return;
  const maxWidth = Math.max(1, Math.min(cols, cols - 1));
  const label = truncateDisplay(` ${message} `, maxWidth, "…");
  const width = Math.max(1, stringDisplayWidth(label));
  if (width > cols) return;
  const x = Math.max(0, cols - width - (cols > width + 1 ? 1 : 0));
  const y = rows - 1;
  grid.fill({ x, y, width, height: 1 }, " ", {
    fg: theme.fg,
    bg: theme.overlayBg,
    bold: true,
  });
  grid.text(x, y, label, {
    fg: theme.fg,
    bg: theme.overlayBg,
    bold: true,
  }, width);
}

export type { Layer };
