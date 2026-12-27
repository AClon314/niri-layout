/**
 * Built-in Help overlay: modal quick guide + shortcut list, scrollable by
 * keyboard (Arrow/PageUp/PageDown) or wheel. Pure rendering + hit targets.
 */
import type { I18n } from "@niri-layout/i18n";
import type { CellGrid, TuiRect, TuiStyledRun } from "../frame.ts";
import type { TuiHitMap } from "../types.ts";
import type { TuiTheme } from "../theme.ts";
import { stringDisplayWidth, truncateDisplay, wrapDisplay } from "../width.ts";

export interface HelpOverlayState {
  open: boolean;
  scrollTop: number;
}

export interface HelpShortcutEntry {
  id: string;
  label: string;
  keys: readonly string[];
  group?: string;
}

export interface HelpRenderMetrics {
  box: TuiRect;
  bodyRows: number;
  totalLines: number;
  maxScroll: number;
}

function tr(i18n: I18n, key: string, fallback: string): string {
  const value = i18n.t(key);
  return value === key ? fallback : value;
}

const SECTIONS: ReadonlyArray<{ titleKey: string; titleFallback: string; rows: ReadonlyArray<[string, string]> }> = [
  {
    titleKey: "demo.help.sections.keyboard.title",
    titleFallback: "Keyboard",
    rows: [
      ["demo.help.sections.keyboard.focus", "Alt+Arrow moves focus to the nearest pane."],
      ["demo.help.sections.keyboard.move", "Alt+Shift+Arrow moves the active pane."],
      ["demo.help.sections.keyboard.movePipe", "Alt+Ctrl+Left/Right moves the entire group."],
      ["demo.help.sections.keyboard.resize", "Alt+- shrinks a pane; Alt+= widens it."],
      ["demo.help.sections.keyboard.escape", "Esc cancels a drag or resize, or closes panels."],
      ["demo.help.sections.keyboard.toggles", "Alt+/ opens the shortcuts list."],
      ["demo.help.sections.keyboard.addClose", "Alt+T adds a pane; Alt+Q closes the active one."],
      ["demo.help.sections.keyboard.panes", "Ctrl+Shift+Enter toggles exclusive input for the active pane."],
      ["demo.help.sections.keyboard.undo", "Alt+Z undoes; Alt+Shift+Z redoes."],
      ["demo.help.sections.keyboard.editor", "In a JS shell, press Ctrl+Enter to run code."],
    ],
  },
  {
    titleKey: "demo.help.sections.pointer.title",
    titleFallback: "Mouse & touch",
    rows: [
      ["demo.help.sections.pointer.dragPane", "Drag a pane title to reorder or group; drop on edges to wrap."],
      ["demo.help.sections.pointer.clickChip", "Click a tab on the strip to focus it; middle-click to close."],
      ["demo.help.sections.pointer.settingsTab", "Click a group name to open its settings."],
      ["demo.help.sections.pointer.wheel", "Scroll over a group to move through its content."],
      ["demo.help.sections.pointer.empty", "Click anywhere on an empty canvas to create your first pane."],
      ["demo.help.sections.pointer.add", "Click + on a tabs bar to add a pane to that group."],
      ["demo.help.sections.pointer.edges", "Drag an edge to resize; drag a cross handle to change the other axis."],
      ["demo.help.sections.pointer.clickEdge", "Double-click a divider to switch between full size and fit."],
      ["demo.help.sections.pointer.longPress", "Hold a divider and release to toggle push/split resizing."],
      ["demo.help.sections.pointer.doubleClick", "Double-click a pane title to fill the workspace."],
    ],
  },
  {
    titleKey: "demo.help.sections.model.title",
    titleFallback: "Groups & tabs",
    rows: [["demo.help.sections.model.body", "Alt+W switches a group between scrolling panes and tabs; Alt+Shift+T moves the tabs bar."]],
  },
  {
    titleKey: "demo.help.sections.theme.title",
    titleFallback: "Appearance",
    rows: [["demo.help.sections.theme.body", "Open Preferences in root settings to switch themes or density."]],
  },
  {
    titleKey: "demo.help.sections.popouts.title",
    titleFallback: "Window layers & pop-outs",
    rows: [["demo.help.sections.popouts.body", "Alt+V floats the active pane as a window layer; Alt+Shift+L opens Layers."]],
  },
  {
    titleKey: "demo.help.sections.demo.title",
    titleFallback: "Save & restore",
    rows: [["demo.help.sections.demo.body", "Changes save automatically; use Import/Export in settings to back up."]],
  },
];

export interface HelpContentLine {
  text: string;
  kind: "title" | "body";
}

export function buildHelpLines(
  cols: number,
  rows: number,
  i18n: I18n,
  shortcuts?: readonly HelpShortcutEntry[],
): HelpContentLine[] {
  void rows;
  const boxWidth = modalWidth(cols);
  const innerWidth = Math.max(1, boxWidth - 4);
  const lines: HelpContentLine[] = [];
  const pushWrapped = (text: string, kind: HelpContentLine["kind"]): void => {
    for (const line of wrapDisplay(text, innerWidth)) lines.push({ text: line, kind });
  };
  for (const section of SECTIONS) {
    pushWrapped(tr(i18n, section.titleKey, section.titleFallback), "title");
    for (const [key, fallback] of section.rows) {
      const body = tr(i18n, key, fallback);
      const label = key.includes("keyboard") ? "• " : "· ";
      pushWrapped(`${label}${body}`, "body");
    }
    lines.push({ text: "", kind: "body" });
  }
  if (shortcuts && shortcuts.length > 0) {
    pushWrapped(tr(i18n, "demo.shortcuts.title", "Keyboard shortcuts"), "title");
    for (const entry of shortcuts) {
      const keys = entry.keys.length > 0 ? entry.keys.join(" / ") : "—";
      pushWrapped(`  ${keys.padEnd(18)} ${entry.label}`, "body");
    }
    lines.push({ text: "", kind: "body" });
  }
  return lines;
}

function modalWidth(cols: number): number {
  return Math.max(12, Math.min(Math.max(1, cols - 4), 76));
}

export function helpOverlayMetrics(
  cols: number,
  rows: number,
  i18n: I18n,
  shortcuts?: readonly HelpShortcutEntry[],
): HelpRenderMetrics {
  const boxWidth = modalWidth(cols);
  const maxHeight = Math.max(4, Math.min(Math.max(4, rows - 2), 24));
  const boxHeight = Math.min(maxHeight, Math.max(6, rows >= 12 ? 20 : rows));
  const lines = buildHelpLines(cols, rows, i18n, shortcuts);
  const bodyRows = Math.max(1, boxHeight - 3);
  return {
    box: {
      x: Math.max(0, Math.floor((cols - boxWidth) / 2)),
      y: Math.max(0, Math.floor((rows - boxHeight) / 2)),
      width: boxWidth,
      height: boxHeight,
    },
    bodyRows,
    totalLines: lines.length,
    maxScroll: Math.max(0, lines.length - bodyRows),
  };
}

function styledLineToRuns(line: HelpContentLine, theme: TuiTheme): TuiStyledRun[] {
  return [
    {
      text: line.text,
      fg: line.kind === "title" ? theme.accent : theme.fg,
      bold: line.kind === "title",
    },
  ];
}

export function renderHelpOverlay(
  grid: CellGrid,
  cols: number,
  rows: number,
  state: HelpOverlayState,
  hitMap: TuiHitMap,
  theme: TuiTheme,
  i18n: I18n,
  shortcuts?: readonly HelpShortcutEntry[],
): HelpRenderMetrics {
  const metrics = helpOverlayMetrics(cols, rows, i18n, shortcuts);
  const { box, bodyRows } = metrics;
  hitMap.add({
    kind: "overlay",
    rect: { x: 0, y: 0, width: cols, height: rows },
    action: "help-backdrop",
    meta: { overlay: "help" },
  });
  grid.fill(box, " ", { fg: theme.fg, bg: theme.overlayBg });
  grid.box(box, { fg: theme.overlayBorder, bg: theme.overlayBg }, "double");
  const title = truncateDisplay(` ${tr(i18n, "demo.help.title", "Quick guide")} `, Math.max(0, box.width - 6), "…");
  grid.text(box.x + 2, box.y, title, {
    fg: theme.accent,
    bg: theme.overlayBg,
    bold: true,
  });
  const closeRect: TuiRect = {
    x: box.x + box.width - 4,
    y: box.y,
    width: 3,
    height: 1,
  };
  grid.text(closeRect.x, closeRect.y, "[×]", {
    fg: theme.danger,
    bg: theme.overlayBg,
    bold: true,
  });
  hitMap.add({
    kind: "overlay",
    rect: closeRect,
    action: "help-close",
    meta: { overlay: "help" },
  });
  const scroll = Math.max(0, Math.min(metrics.maxScroll, Math.floor(state.scrollTop)));
  const lines = buildHelpLines(cols, rows, i18n, shortcuts);
  const contentRect: TuiRect = {
    x: box.x + 2,
    y: box.y + 1,
    width: Math.max(0, box.width - 4),
    height: bodyRows,
  };
  grid.withClip(contentRect, () => {
    for (let index = 0; index < bodyRows; index += 1) {
      const line = lines[scroll + index];
      if (!line) break;
      const runs = styledLineToRuns(line, theme).map((run) => ({
        ...run,
        bg: theme.overlayBg,
      }));
      grid.runs(contentRect.x, contentRect.y + index, runs, contentRect.width);
    }
  });
  const footer = truncateDisplay(
    ` ${tr(i18n, "demo.help.title", "Quick guide")} · ${scroll + 1}/${Math.max(1, lines.length)} · Esc close `,
    box.width,
    "…",
  );
  if (box.height >= 3) {
    grid.text(box.x + 2, box.y + box.height - 1, footer, {
      fg: theme.muted,
      bg: theme.overlayBg,
    }, Math.max(0, box.width - 4));
  }
  // Scrollbar hint on the right border.
  if (metrics.maxScroll > 0 && box.height > 4) {
    const trackHeight = box.height - 3;
    const thumbRow =
      box.y + 2 + Math.round((scroll / metrics.maxScroll) * Math.max(0, trackHeight - 1));
    grid.putChar(box.x + box.width - 1, thumbRow, "█", {
      fg: theme.accent,
      bg: theme.overlayBg,
    });
  }
  void stringDisplayWidth;
  return metrics;
}
