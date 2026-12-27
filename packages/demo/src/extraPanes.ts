/**
 * Demo-only live operation history view rendered inside the root settings pipe.
 * Kept host-owned and runtime-only (never part of `LayoutDoc`); the JS eval
 * shell lives in `@niri-layout/shell` plus the isolated
 * `@niri-layout/dom/shell` and `@niri-layout/dom/codemirror` subpaths.
 */
import type { LayoutCommand } from "@niri-layout/core";

export const DEMO_HISTORY_EVENT = "niri-demo:history";

export interface DemoHistoryEntryView {
  label?: string;
  command?: LayoutCommand;
  commands?: readonly unknown[];
}

export interface DemoHistoryView {
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  readonly entries: readonly DemoHistoryEntryView[];
  readonly futureEntries: readonly DemoHistoryEntryView[];
}

export interface HistoryPaneEnv {
  history: DemoHistoryView;
  describe(command: LayoutCommand): string;
  undo(): void;
  redo(): void;
  /** Undo until `entries.length === target`. */
  undoTo(target: number): void;
  /** Optional translator; falls back to English literals. */
  t?: (key: string, params?: Record<string, string | number>) => string;
}

function div(className: string, text?: string): HTMLDivElement {
  const node = document.createElement("div");
  node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function button(className: string, label: string): HTMLButtonElement {
  const node = document.createElement("button");
  node.type = "button";
  node.className = className;
  node.textContent = label;
  return node;
}

function entryLabel(
  entry: DemoHistoryEntryView,
  describe: (command: LayoutCommand) => string,
): string {
  if (entry.label !== undefined) return entry.label;
  return entry.command ? describe(entry.command) : "edit";
}

export function renderHistoryPane(id: string, slot: HTMLElement, env: HistoryPaneEnv): (() => void) | void {
  const tr = (key: string, fallback: string, params?: Record<string, string | number>): string =>
    env.t ? env.t(key, params) : fallback;
  slot.replaceChildren();
  const root = div("demo demo-history");
  root.dataset.history = id;
  const head = div("demo-head");
  const tag = document.createElement("span");
  tag.className = "tag";
  tag.textContent = tr("demo.historyPane.tag", "History");
  const count = document.createElement("span");
  head.append(tag, count);

  const bar = div("history-toolbar");
  const undoBtn = button("btn history-btn", tr("demo.historyPane.undo", "↶ Undo"));
  const redoBtn = button("btn history-btn", tr("demo.historyPane.redo", "↷ Redo"));
  bar.append(undoBtn, redoBtn);

  const list = div("history-list");
  const foot = div("demo-foot");
  const footLeft = document.createElement("span");
  const footRight = document.createElement("span");
  footRight.className = "mono";
  footRight.textContent = id === "root-settings" ? "" : id;
  foot.append(footLeft, footRight);
  root.append(head, bar, list, foot);
  slot.appendChild(root);

  const render = (): void => {
    const history = env.history;
    const past = history.entries;
    const future = history.futureEntries;
    count.textContent = tr("demo.historyPane.count", `${past.length} undo · ${future.length} redo`, {
      past: past.length,
      future: future.length,
    });
    undoBtn.disabled = !history.canUndo;
    redoBtn.disabled = !history.canRedo;
    footLeft.textContent = history.canUndo
      ? tr("demo.historyPane.last", `last: ${entryLabel(past.at(-1)!, env.describe)}`, {
          label: entryLabel(past.at(-1)!, env.describe),
        })
      : tr("demo.historyPane.noEdits", "no layout edits yet");
    list.replaceChildren();
    if (past.length === 0 && future.length === 0) {
      list.appendChild(
        div(
          "history-empty",
          tr("demo.historyPane.empty", "Make a layout edit (add/move/resize) to populate the operation list."),
        ),
      );
      return;
    }
    for (const [index, entry] of past.entries()) {
      const row = document.createElement("button");
      row.type = "button";
      row.className = "history-row";
      row.dataset.historyIndex = String(index);
      row.title = tr("demo.historyPane.rowTitle", "Undo back to before this operation");
      const seq = document.createElement("span");
      seq.className = "history-seq";
      seq.textContent = String(index + 1);
      const label = document.createElement("span");
      label.className = "history-label";
      label.textContent = entryLabel(entry, env.describe);
      const countBadge = document.createElement("span");
      countBadge.className = "history-badge";
      countBadge.textContent = entry.commands ? `×${entry.commands.length}` : "";
      row.append(seq, label, countBadge);
      row.addEventListener("click", () => env.undoTo(index));
      list.appendChild(row);
    }
    for (const entry of future.slice().reverse()) {
      const row = div("history-row is-future");
      const seq = document.createElement("span");
      seq.className = "history-seq";
      seq.textContent = "↷";
      const label = document.createElement("span");
      label.className = "history-label";
      label.textContent = entryLabel(entry, env.describe);
      row.append(seq, label);
      list.appendChild(row);
    }
  };

  undoBtn.addEventListener("click", () => env.undo());
  redoBtn.addEventListener("click", () => env.redo());
  const listener = (): void => render();
  window.addEventListener(DEMO_HISTORY_EVENT, listener);
  render();
  return () => window.removeEventListener(DEMO_HISTORY_EVENT, listener);
}
