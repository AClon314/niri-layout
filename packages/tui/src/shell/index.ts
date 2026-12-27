/**
 * `@niri-layout/tui/shell` — interactive launcher + JS REPL pane controller.
 * Reuses the headless `@niri-layout/shell` session/launcher/completions; zero
 * DOM/Node/timer globals (host-agnostic terminal rendering).
 */
import {
  createShellSession,
  entriesToText,
  getShellCompletions,
  searchLauncherItems,
  shouldSmartRunCode,
  type LauncherItem,
  type ShellCompletionResult,
  type ShellHost,
  type ShellSession,
} from "@niri-layout/shell";
import type { I18n } from "@niri-layout/i18n";
import type { CellGrid, TuiRect, TuiStyledRun } from "../frame.ts";
import type { TuiEvent, TuiHitMap, TuiKeyEvent, TuiPaneRenderContext, TuiPointerEvent, TuiTextEvent } from "../types.ts";
import type { TuiTheme } from "../theme.ts";
import { stringDisplayWidth, truncateDisplay } from "../width.ts";

export type TuiShellMode = "launcher" | "repl";

export interface TuiShellControllerOptions {
  i18n?: I18n;
  mode?: TuiShellMode;
  onClose?: () => void;
}

export interface TuiShellController {
  readonly mode: TuiShellMode;
  getMode(): TuiShellMode;
  setMode(mode: TuiShellMode): void;
  toggleMode(): TuiShellMode;
  setQuery(query: string): void;
  getQuery(): string;
  getInput(): string;
  setInput(input: string): void;
  getResults(): readonly LauncherItem[];
  getCompletions(): ShellCompletionResult | null;
  handleEvent(event: TuiEvent): Promise<boolean> | boolean;
  renderPaneLines(ctx: TuiPaneRenderContext): readonly (readonly TuiStyledRun[])[];
  renderOverlay(
    grid: CellGrid,
    cols: number,
    rows: number,
    hitMap: TuiHitMap,
    theme: TuiTheme,
  ): void;
  destroy(): void;
}

interface OverlayHit {
  rect: TuiRect;
  action: string;
  meta?: Record<string, unknown>;
}

interface InternalState {
  mode: TuiShellMode;
  query: string;
  selectedIndex: number;
  input: string;
  cursor: number;
  completions: ShellCompletionResult | null;
  completionIndex: number;
  outputScroll: number;
  status: string;
  overlayHits: OverlayHit[];
  overlayCols: number;
  overlayRows: number;
  historyDraft: string;
  destroyed: boolean;
}

function normalizeKey(raw: string): string {
  switch (raw) {
    case "left": return "ArrowLeft";
    case "right": return "ArrowRight";
    case "up": return "ArrowUp";
    case "down": return "ArrowDown";
    case "enter":
    case "return": return "Enter";
    case "escape":
    case "esc": return "Escape";
    case "tab": return "Tab";
    case "backspace": return "Backspace";
    case "delete": return "Delete";
    case "home": return "Home";
    case "end": return "End";
    case "pageup": return "PageUp";
    case "pagedown": return "PageDown";
    case "space": return " ";
    default: return raw;
  }
}

function rectContains(rect: TuiRect, col: number, row: number): boolean {
  return rect.width > 0 && rect.height > 0 &&
    col >= rect.x && row >= rect.y && col < rect.x + rect.width && row < rect.y + rect.height;
}

function fitText(text: string, width: number): string {
  return truncateDisplay(text, Math.max(0, Math.floor(width)), "…");
}

function spanWidth(theme: TuiTheme): number {
  void theme;
  return 0;
}

export function createTuiShellController(
  host: ShellHost,
  options: TuiShellControllerOptions = {},
): TuiShellController {
  const i18n = options.i18n;
  const session: ShellSession = createShellSession(host, i18n ? { i18n } : {});
  const state: InternalState = {
    mode: options.mode === "repl" ? "repl" : "launcher",
    query: "",
    selectedIndex: 0,
    input: "",
    cursor: 0,
    completions: null,
    completionIndex: 0,
    outputScroll: 0,
    status: "",
    overlayHits: [],
    overlayCols: 80,
    overlayRows: 24,
    historyDraft: "",
    destroyed: false,
  };

  const launcherItems = (): LauncherItem[] => {
    const all = session.search("");
    return searchLauncherItems(all, state.query);
  };

  const clampSelected = (items: readonly LauncherItem[]): void => {
    if (items.length === 0) {
      state.selectedIndex = 0;
      return;
    }
    state.selectedIndex = Math.max(0, Math.min(items.length - 1, state.selectedIndex));
  };

  const runLauncherItem = (item: LauncherItem | undefined): boolean => {
    if (!item) return false;
    try {
      session.executeLauncherItem(item);
      state.status = `Ran ${item.label}`;
    } catch (error) {
      state.status = error instanceof Error ? error.message : String(error);
    }
    return true;
  };

  const acceptCompletion = (option?: ShellCompletionResult["options"][number]): void => {
    const result = state.completions;
    if (!result) return;
    const chosen = option ?? result.options[state.completionIndex] ?? result.options[0];
    if (!chosen) {
      state.completions = null;
      return;
    }
    const before = state.input.slice(0, state.cursor);
    const after = state.input.slice(state.cursor);
    const replaced = before.slice(0, result.from) + chosen.label;
    state.input = replaced + after;
    state.cursor = replaced.length;
    state.completions = null;
    state.completionIndex = 0;
  };

  const runRepl = async (): Promise<boolean> => {
    const code = state.input;
    if (!code.trim()) return true;
    state.completions = null;
    const result = await session.execute(code);
    state.input = "";
    state.cursor = 0;
    state.outputScroll = 0;
    state.status = result.error
      ? result.error
      : `${code.split("\n")[0]!.slice(0, 24)} ✓`;
    return true;
  };

  const requestCompletion = (): boolean => {
    if (!state.completions) {
      if (state.input.length === 0 && state.cursor === 0) return true;
      const result = getShellCompletions(state.input, state.cursor, host, i18n);
      if (!result || result.options.length === 0) {
        state.completions = null;
        return true;
      }
      if (result.options.length === 1) {
        state.completions = result;
        acceptCompletion(result.options[0]);
        return true;
      }
      state.completions = result;
      state.completionIndex = 0;
      return true;
    }
    const count = state.completions.options.length;
    state.completionIndex = (state.completionIndex + 1) % Math.max(1, count);
    return true;
  };

  const insertAtCursor = (text: string): void => {
    const before = state.input.slice(0, state.cursor);
    const after = state.input.slice(state.cursor);
    state.input = before + text + after;
    state.cursor += text.length;
    state.completions = null;
  };

  const handleLauncherKey = (event: TuiKeyEvent): boolean | Promise<boolean> => {
    const key = normalizeKey(event.key);
    if (event.ctrl && (key === " " || key === "Space")) {
      toggleMode();
      return true;
    }
    if (key === "Escape") {
      options.onClose?.();
      return true;
    }
    const items = launcherItems();
    clampSelected(items);
    if (key === "ArrowDown") {
      state.selectedIndex = items.length === 0 ? 0 : (state.selectedIndex + 1) % items.length;
      return true;
    }
    if (key === "ArrowUp") {
      state.selectedIndex = items.length === 0 ? 0 : (state.selectedIndex - 1 + items.length) % items.length;
      return true;
    }
    if (key === "Enter") {
      return runLauncherItem(items[state.selectedIndex]);
    }
    if (key === "Backspace") {
      state.query = Array.from(state.query).slice(0, -1).join("");
      state.selectedIndex = 0;
      return true;
    }
    if (key === "Tab") {
      toggleMode();
      return true;
    }
    if (!event.ctrl && !event.meta && !event.alt && !event.shift && (Array.from(key).length === 1 || key === " ")) {
      state.query += event.text ?? key;
      state.selectedIndex = 0;
      return true;
    }
    return true;
  };

  const handleReplKey = (event: TuiKeyEvent): boolean | Promise<boolean> => {
    const key = normalizeKey(event.key);
    if (event.ctrl && (key === " " || key === "Space")) {
      toggleMode();
      return true;
    }
    if (state.completions) {
      if (key === "Escape") {
        state.completions = null;
        return true;
      }
      if (key === "ArrowDown") {
        const count = state.completions.options.length;
        state.completionIndex = (state.completionIndex + 1) % Math.max(1, count);
        return true;
      }
      if (key === "ArrowUp") {
        const count = state.completions.options.length;
        state.completionIndex = (state.completionIndex - 1 + count) % Math.max(1, count);
        return true;
      }
      if (key === "Enter") {
        acceptCompletion();
        return true;
      }
      if (key === "Tab") {
        requestCompletion();
        return true;
      }
    }
    if (event.ctrl && key === "Enter") {
      return runRepl();
    }
    if (event.ctrl && (key === "k" || key === "K")) {
      session.clear();
      state.outputScroll = 0;
      state.status = "Cleared";
      state.completions = null;
      return true;
    }
    if (key === "Escape") {
      if (state.completions) {
        state.completions = null;
        return true;
      }
      options.onClose?.();
      return true;
    }
    if (key === "Tab") {
      return requestCompletion();
    }
    if (key === "Enter" && !event.ctrl && !event.alt && !event.shift) {
      if (shouldSmartRunCode(state.input)) return runRepl();
      insertAtCursor("\n");
      return true;
    }
    if (key === "PageUp") {
      state.outputScroll += 10;
      return true;
    }
    if (key === "PageDown") {
      state.outputScroll = Math.max(0, state.outputScroll - 10);
      return true;
    }
    if (key === "ArrowLeft") {
      state.cursor = Math.max(0, state.cursor - 1);
      return true;
    }
    if (key === "ArrowRight") {
      state.cursor = Math.min(state.input.length, state.cursor + 1);
      return true;
    }
    if (key === "Home") {
      state.cursor = 0;
      return true;
    }
    if (key === "End") {
      state.cursor = state.input.length;
      return true;
    }
    if (key === "ArrowUp" || key === "ArrowDown") {
      if (!state.input.includes("\n")) {
        if (key === "ArrowUp") {
          const prev = session.historyPrev();
          if (prev !== null) {
            state.input = prev;
            state.cursor = prev.length;
          }
        } else {
          const next = session.historyNext();
          if (next !== null) {
            state.input = next;
          }
          state.cursor = state.input.length;
        }
        return true;
      }
      return true;
    }
    if (key === "Backspace") {
      if (state.cursor > 0) {
        state.input = state.input.slice(0, state.cursor - 1) + state.input.slice(state.cursor);
        state.cursor -= 1;
        state.completions = null;
      }
      return true;
    }
    if (key === "Delete") {
      if (state.cursor < state.input.length) {
        state.input = state.input.slice(0, state.cursor) + state.input.slice(state.cursor + 1);
        state.completions = null;
      }
      return true;
    }
    if (!event.ctrl && !event.meta && !event.alt && (Array.from(key).length === 1 || key === " ")) {
      insertAtCursor(event.text ?? key);
      return true;
    }
    return true;
  };

  const toggleMode = (): TuiShellMode => {
    state.mode = state.mode === "launcher" ? "repl" : "launcher";
    state.completions = null;
    state.overlayHits = [];
    return state.mode;
  };

  const handlePointer = (event: TuiPointerEvent): boolean | Promise<boolean> => {
    if (event.kind === "wheel") {
      const delta = (event.deltaY ?? 0) || (event.deltaX ?? 0);
      if (state.mode === "repl") {
        state.outputScroll = Math.max(0, state.outputScroll - Math.sign(delta) * 3);
      } else {
        const items = launcherItems();
        clampSelected(items);
        if (items.length > 0) {
          state.selectedIndex = Math.max(0, Math.min(items.length - 1, state.selectedIndex + Math.sign(delta)));
        }
      }
      return true;
    }
    if (event.kind !== "click" && event.kind !== "up") return false;
    let hit = [...state.overlayHits].reverse().find((entry) => rectContains(entry.rect, event.col, event.row));
    // Pane-local fallback for hosts that mount only renderPaneLines (toolbar
    // lives on the first pane row): col ranges match the rendered tokens.
    if (!hit && event.row === 0) {
      if (event.col >= 0 && event.col < 10) hit = { rect: { x: 0, y: 0, width: 10, height: 1 }, action: "mode:launcher" };
      else if (event.col >= 11 && event.col < 17) hit = { rect: { x: 11, y: 0, width: 6, height: 1 }, action: "mode:repl" };
      else if (event.col >= 18 && event.col < 23) hit = { rect: { x: 18, y: 0, width: 5, height: 1 }, action: "run" };
      else if (event.col >= 24 && event.col < 31) hit = { rect: { x: 24, y: 0, width: 7, height: 1 }, action: "clear" };
    }
    if (!hit) return false;
    if (hit.action === "mode:launcher") {
      state.mode = "launcher";
      return true;
    }
    if (hit.action === "mode:repl") {
      state.mode = "repl";
      return true;
    }
    if (hit.action === "run") {
      if (state.mode === "repl") return runRepl();
      const items = launcherItems();
      clampSelected(items);
      return runLauncherItem(items[state.selectedIndex]);
    }
    if (hit.action === "clear") {
      if (state.mode === "repl") {
        session.clear();
        state.outputScroll = 0;
        state.status = "Cleared";
      } else {
        state.query = "";
        state.selectedIndex = 0;
      }
      return true;
    }
    if (hit.action === "launcher-item") {
      const items = launcherItems();
      const index = typeof hit.meta?.index === "number" ? hit.meta.index : state.selectedIndex;
      const item = items[index];
      if (item) {
        state.selectedIndex = index;
        return runLauncherItem(item);
      }
      return true;
    }
    if (hit.action === "completion") {
      const index = typeof hit.meta?.index === "number" ? hit.meta.index : state.completionIndex;
      const option = state.completions?.options[index];
      if (option) {
        state.completionIndex = index;
        acceptCompletion(option);
        return true;
      }
      return true;
    }
    if (hit.action === "close") {
      options.onClose?.();
      return true;
    }
    return true;
  };

  const handleText = (event: TuiTextEvent): boolean => {
    if (state.mode === "launcher") {
      state.query += event.text;
      state.selectedIndex = 0;
      return true;
    }
    insertAtCursor(event.text);
    return true;
  };

  const handleKey = (event: TuiKeyEvent): boolean | Promise<boolean> => {
    if (state.mode === "launcher") return handleLauncherKey(event);
    return handleReplKey(event);
  };

  const handleEvent = (event: TuiEvent): Promise<boolean> | boolean => {
    if (state.destroyed) return false;
    if (event.type === "pointer") return handlePointer(event);
    if (event.type === "text") return handleText(event);
    if (event.type === "key") return handleKey(event);
    return false;
  };

  const toolbarRuns = (theme: TuiTheme, active: TuiShellMode): TuiStyledRun[] => [
    { text: `[Launcher]`, fg: active === "launcher" ? theme.bg : theme.accent, bg: active === "launcher" ? theme.accent : theme.overlayBg, bold: true },
    { text: " " },
    { text: `[REPL]`, fg: active === "repl" ? theme.bg : theme.accent, bg: active === "repl" ? theme.accent : theme.overlayBg, bold: true },
    { text: " " },
    { text: `[Run]`, fg: theme.accent, bg: theme.overlayBg, bold: true },
    { text: " " },
    { text: `[Clear]`, fg: theme.accent, bg: theme.overlayBg, bold: true },
  ];

  const replTranscriptLines = (width: number): string[] => {
    const output = session.getOutput();
    const raw = output.length > 0 ? output.split("\n") : [];
    const lines: string[] = [];
    for (const line of raw) {
      if (line.length === 0) {
        lines.push("");
        continue;
      }
      const max = Math.max(4, width);
      for (let index = 0; index < line.length; index += max) {
        lines.push(line.slice(index, index + max));
      }
    }
    if (lines.length === 0) {
      const emptyKey = i18n?.t("shell.output.empty") ?? "(no output)";
      lines.push(emptyKey);
    }
    return lines;
  };

  const renderPaneLines = (ctx: TuiPaneRenderContext): readonly (readonly TuiStyledRun[])[] => {
    const theme = ctx.theme;
    const width = Math.max(4, ctx.width);
    const height = Math.max(1, ctx.height);
    const lines: Array<readonly TuiStyledRun[]> = [];
    if (state.mode === "launcher") {
      lines.push(toolbarRuns(theme, "launcher"));
      const queryLine = state.query.length > 0 ? state.query : (i18n?.t("shell.editor.placeholder") ?? "Type to search…");
      lines.push([{ text: `> ${queryLine}▏`, fg: theme.fg, bold: true }]);
      const items = launcherItems();
      clampSelected(items);
      const visibleRows = Math.max(1, height - 3);
      for (let i = 0; i < visibleRows; i += 1) {
        const item = items[i];
        if (!item) break;
        const selected = i === state.selectedIndex;
        const detail = item.detail ? ` · ${item.detail}` : "";
        const text = fitText(`${selected ? "▸ " : "  "}${item.label}${detail}`, width);
        lines.push([
          {
            text,
            fg: selected ? theme.bg : theme.fg,
            ...(selected ? { bg: theme.accent } : {}),
            bold: selected,
          },
        ]);
      }
      if (items.length === 0) {
        lines.push([{ text: i18n?.t("demo.shortcuts.empty") ?? "No matches", fg: theme.muted }]);
      }
      if (height > 2) {
        lines.push([{ text: fitText(state.status || "Enter run · Up/Down select · Esc close", width), fg: theme.muted }]);
      }
      return lines;
    }

    lines.push(toolbarRuns(theme, "repl"));
    const transcript = replTranscriptLines(width);
    const inputLines = state.input.split("\n");
    const promptLines: TuiStyledRun[][] = inputLines.map((line, index) => {
      const prefix = index === 0 ? "> " : "  ";
      const beforeCursor = line.slice(0, Math.max(0, state.cursor - (index === 0 ? 0 : inputLines.slice(0, index).join("\n").length + index)));
      const atCursor = line.slice(beforeCursor.length);
      const content = index === 0 ? `${prefix}${beforeCursor}▏${atCursor}` : `${prefix}${beforeCursor}▏${atCursor}`;
      return [{ text: fitText(content, width), fg: theme.fg, bold: index === 0 }];
    });
    const available = Math.max(1, height - 1 - promptLines.length);
    const scroll = Math.max(0, Math.min(Math.max(0, transcript.length - available), state.outputScroll));
    const end = transcript.length - scroll;
    const start = Math.max(0, end - available);
    for (const line of transcript.slice(start, end)) {
      lines.push([{ text: fitText(line, width), fg: theme.fg }]);
    }
    lines.push(...promptLines);
    if (lines.length < height && state.status) {
      lines.push([{ text: fitText(state.status, width), fg: theme.muted }]);
    }
    return lines.slice(0, height);
  };

  const renderOverlay = (
    grid: CellGrid,
    cols: number,
    rows: number,
    hitMap: TuiHitMap,
    theme: TuiTheme,
  ): void => {
    state.overlayCols = cols;
    state.overlayRows = rows;
    state.overlayHits = [];
    const addHit = (rect: TuiRect, action: string, meta?: Record<string, unknown>): void => {
      state.overlayHits.push({ rect, action, ...(meta ? { meta } : {}) });
      hitMap.add({
        kind: "overlay",
        rect,
        action,
        ...(meta ? { meta } : {}),
      });
    };
    if (state.mode === "launcher") {
      const boxWidth = Math.max(24, Math.min(Math.max(1, cols - 4), 72));
      const boxHeight = Math.max(6, Math.min(Math.max(6, rows - 2), 20));
      const box: TuiRect = {
        x: Math.max(0, Math.floor((cols - boxWidth) / 2)),
        y: Math.max(0, Math.floor((rows - boxHeight) / 2)),
        width: boxWidth,
        height: boxHeight,
      };
      grid.fill(box, " ", { fg: theme.fg, bg: theme.overlayBg });
      grid.box(box, { fg: theme.overlayBorder, bg: theme.overlayBg }, "double");
      const title = " Launcher ";
      grid.text(box.x + 2, box.y, title, { fg: theme.accent, bg: theme.overlayBg, bold: true });
      const closeRect: TuiRect = { x: box.x + box.width - 4, y: box.y, width: 3, height: 1 };
      grid.text(closeRect.x, closeRect.y, "[×]", { fg: theme.danger, bg: theme.overlayBg, bold: true });
      addHit(closeRect, "close");

      // Mode tabs row.
      const tabsY = box.y + 1;
      let tx = box.x + 2;
      for (const [mode, label] of [["launcher", "[Launcher]"], ["repl", "[REPL]"]] as const) {
        const w = stringDisplayWidth(label);
        grid.text(tx, tabsY, label, {
          fg: mode === "launcher" ? theme.bg : theme.accent,
          bg: mode === "launcher" ? theme.accent : theme.overlayBg,
          bold: mode === "launcher",
        });
        addHit({ x: tx, y: tabsY, width: w, height: 1 }, mode === "launcher" ? "mode:launcher" : "mode:repl");
        tx += w + 1;
      }
      if (boxWidth > 20) {
        grid.text(box.x + box.width - 12, tabsY, "[Clear]", { fg: theme.accent, bg: theme.overlayBg });
        addHit({ x: box.x + box.width - 12, y: tabsY, width: 7, height: 1 }, "clear");
      }

      // Query input.
      const queryY = box.y + 2;
      const queryText = fitText(`> ${state.query}▏`, Math.max(1, box.width - 4));
      grid.text(box.x + 2, queryY, queryText, { fg: theme.fg, bg: theme.overlayBg, bold: true });

      // Divider and result list.
      const listTop = box.y + 3;
      const listHeight = Math.max(1, box.height - 5);
      const items = launcherItems();
      clampSelected(items);
      grid.text(box.x + 2, listTop, "─".repeat(Math.max(0, box.width - 4)), {
        fg: theme.border,
        bg: theme.overlayBg,
      });
      const start = Math.max(0, Math.min(Math.max(0, items.length - listHeight), state.selectedIndex - Math.floor(listHeight / 2)));
      for (let i = 0; i < listHeight; i += 1) {
        const item = items[start + i];
        if (!item) break;
        const selected = start + i === state.selectedIndex;
        const y = listTop + 1 + i;
        if (selected) {
          grid.fill(
            { x: box.x + 1, y, width: Math.max(0, box.width - 2), height: 1 },
            " ",
            { fg: theme.fg, bg: theme.tabActiveBg },
          );
        }
        const detail = item.detail ? ` · ${item.detail}` : "";
        const line = fitText(`${selected ? "▸ " : "  "}${item.label}${detail}`, Math.max(1, box.width - 4));
        grid.text(box.x + 2, y, line, {
          fg: selected ? theme.fg : item.kind === "action" ? theme.accent : theme.fg,
          bg: selected ? theme.tabActiveBg : theme.overlayBg,
          bold: selected,
        });
        addHit(
          { x: box.x + 1, y, width: Math.max(1, box.width - 2), height: 1 },
          "launcher-item",
          { index: start + i, id: item.id },
        );
      }
      if (items.length === 0) {
        grid.text(box.x + 2, listTop + 1, "No matching launcher items", {
          fg: theme.muted,
          bg: theme.overlayBg,
        });
      }
      return;
    }

    // REPL: completion popup + compact toolbar hit targets.
    const popup = state.completions;
    if (popup && popup.options.length > 0) {
      const width = Math.max(16, Math.min(Math.max(1, cols - 4), 54));
      const maxRows = Math.max(1, Math.min(popup.options.length, Math.max(1, rows - 6)));
      const height = maxRows + 2;
      const box: TuiRect = {
        x: Math.max(0, Math.floor((cols - width) / 2)),
        y: Math.max(0, Math.floor((rows - height) / 2)),
        width,
        height,
      };
      grid.fill(box, " ", { fg: theme.fg, bg: theme.overlayBg });
      grid.box(box, { fg: theme.overlayBorder, bg: theme.overlayBg }, "single");
      grid.text(box.x + 2, box.y, " Completions ", {
        fg: theme.accent,
        bg: theme.overlayBg,
        bold: true,
      });
      const start = Math.max(0, Math.min(popup.options.length - maxRows, state.completionIndex - Math.floor(maxRows / 2)));
      for (let rowIndex = 0; rowIndex < maxRows; rowIndex += 1) {
        const option = popup.options[start + rowIndex];
        if (!option) break;
        const selected = start + rowIndex === state.completionIndex;
        const y = box.y + 1 + rowIndex;
        if (selected) {
          grid.fill(
            { x: box.x + 1, y, width: Math.max(0, box.width - 2), height: 1 },
            " ",
            { fg: theme.fg, bg: theme.tabActiveBg },
          );
        }
        const text = fitText(
          `${selected ? "▸ " : "  "}${option.label} · ${option.type}${option.detail ? ` — ${option.detail}` : ""}`,
          Math.max(1, box.width - 4),
        );
        grid.text(box.x + 2, y, text, {
          fg: selected ? theme.fg : theme.fg,
          bg: selected ? theme.tabActiveBg : theme.overlayBg,
          bold: selected,
        });
        addHit(
          { x: box.x + 1, y, width: Math.max(1, box.width - 2), height: 1 },
          "completion",
          { index: start + rowIndex },
        );
      }
    }

    // Compact toolbar overlay for pointer hits (also mirrored in pane lines).
    const barTokens: Array<{ label: string; action: string }> = [
      { label: "[Launcher]", action: "mode:launcher" },
      { label: "[REPL]", action: "mode:repl" },
      { label: "[Run]", action: "run" },
      { label: "[Clear]", action: "clear" },
    ];
    const totalWidth = barTokens.reduce((sum, token) => sum + stringDisplayWidth(token.label) + 1, -1);
    if (totalWidth <= cols && rows > 0) {
      const y = rows - 1;
      let x = Math.max(0, Math.floor((cols - totalWidth) / 2));
      grid.fill({ x, y, width: totalWidth, height: 1 }, " ", { fg: theme.fg, bg: theme.overlayBg });
      for (const token of barTokens) {
        const w = stringDisplayWidth(token.label);
        const active = token.action === "mode:repl";
        grid.text(x, y, token.label, {
          fg: active && token.action.startsWith("mode:") ? theme.bg : theme.accent,
          bg: active && token.action.startsWith("mode:") ? theme.accent : theme.overlayBg,
          bold: true,
        });
        addHit({ x, y, width: w, height: 1 }, token.action);
        x += w + 1;
      }
    }
    void spanWidth;
    void entriesToText;
  };

  return {
    get mode() {
      return state.mode;
    },
    getMode: () => state.mode,
    setMode: (mode) => {
      state.mode = mode === "repl" ? "repl" : "launcher";
      state.completions = null;
      state.overlayHits = [];
    },
    toggleMode,
    setQuery: (query) => {
      state.query = query;
      state.selectedIndex = 0;
    },
    getQuery: () => state.query,
    getInput: () => state.input,
    setInput: (input) => {
      state.input = input;
      state.cursor = input.length;
      state.completions = null;
    },
    getResults: () => {
      const items = launcherItems();
      clampSelected(items);
      return items;
    },
    getCompletions: () => state.completions,
    handleEvent,
    renderPaneLines,
    renderOverlay,
    destroy: () => {
      state.destroyed = true;
      state.completions = null;
      state.overlayHits = [];
    },
  };
}
