import {
  firstPaneInSubtree,
  isHiddenId,
  layerOfNode,
  type LayoutDoc,
  type Pane,
  type Pipe,
  type Layer,
} from "@niri-layout/core";
import { createI18n } from "@niri-layout/i18n";
import { getShellCompletions, type ShellCompletionResult } from "./completions.ts";
import { entriesToText } from "./inspector.ts";
import { runShellCodeEntries } from "./runner.ts";
import type {
  ShellConsoleEntry,
  ShellHost,
  ShellI18n,
  ShellRuntimeId,
} from "./types.ts";

export type LauncherItemKind = "action" | "pane-type" | "pane" | "pipe" | "layer" | "command";

export interface LauncherItem {
  id: string;
  kind: LauncherItemKind;
  label: string;
  detail?: string;
  keywords?: readonly string[];
  execute(): unknown;
}

export interface CollectLauncherItemsOptions {
  /** Include `_`-prefixed hidden system layers/nodes. */
  includeHidden?: boolean;
}

/**
 * Fuzzy score: empty query scores 0; no match returns -1. Higher scores win
 * for exact > prefix > word-boundary > substring > subsequence matches.
 */
export function fuzzyScore(query: string, target: string): number {
  const q = query.trim().toLowerCase();
  if (!q) return 0;
  const t = target.toLowerCase();
  if (!t) return -1;
  if (t === q) return 1000;
  if (t.startsWith(q)) return 800 - Math.min(199, t.length - q.length);

  // Word boundaries: start of target or after a separator / camelCase hump.
  const boundaryIndexes: number[] = [];
  for (let index = 0; index < target.length; index += 1) {
    if (index === 0) {
      boundaryIndexes.push(0);
      continue;
    }
    const prev = target[index - 1]!;
    const current = target[index]!;
    const separator = /[^A-Za-z0-9]/.test(prev);
    const camel = /[a-z0-9]/.test(prev) && /[A-Z]/.test(current);
    if (separator || camel) boundaryIndexes.push(index);
  }
  for (const boundary of boundaryIndexes) {
    if (t.startsWith(q, boundary)) {
      return 600 - Math.min(199, boundary) - Math.min(100, t.length - q.length);
    }
  }

  const index = t.indexOf(q);
  if (index >= 0) {
    return 400 - Math.min(150, index * 2) - Math.min(100, t.length - q.length);
  }

  // Subsequence match.
  let targetIndex = 0;
  let first = -1;
  let last = -1;
  for (const char of q) {
    const found = t.indexOf(char, targetIndex);
    if (found < 0) return -1;
    if (first < 0) first = found;
    last = found;
    targetIndex = found + 1;
  }
  const span = last - first + 1;
  return Math.max(1, 200 - (span - q.length) * 2 - Math.min(100, first));
}

function itemScore(item: LauncherItem, query: string): number {
  const fields: string[] = [item.label, item.id];
  if (item.detail) fields.push(item.detail);
  if (item.keywords) fields.push(...item.keywords);
  let best = -1;
  for (const field of fields) {
    const score = fuzzyScore(query, field);
    if (score > best) best = score;
  }
  return best;
}

export function searchLauncherItems(
  items: readonly LauncherItem[],
  query: string,
): LauncherItem[] {
  const scored: Array<{ item: LauncherItem; score: number; index: number }> = [];
  for (let index = 0; index < items.length; index += 1) {
    const item = items[index]!;
    const score = itemScore(item, query);
    if (score >= 0) scored.push({ item, score, index });
  }
  scored.sort((a, b) => b.score - a.score || a.index - b.index);
  return scored.map((entry) => entry.item);
}

function layerOf(doc: LayoutDoc, nodeId: string) {
  try {
    return layerOfNode(doc, nodeId);
  } catch {
    return undefined;
  }
}

/**
 * Collect launcher entries from the host: registered actions, pane kinds, and
 * live document panes/pipes/layers (hidden `_` ids skipped unless opted in).
 */
export function collectLauncherItems(
  host: ShellHost,
  i18n?: ShellI18n,
  options: CollectLauncherItemsOptions = {},
): LauncherItem[] {
  const activeI18n = i18n ?? defaultLauncherI18n;
  const tr = (key: string, fallback: string): string => {
    const value = activeI18n.t(key);
    return value === key ? fallback : value;
  };
  const includeHidden = options.includeHidden === true;
  const items: LauncherItem[] = [];
  const hidden = (id: string): boolean => !includeHidden && isHiddenId(id);

  for (const actionId of host.actions ?? []) {
    items.push({
      id: `action:${actionId}`,
      kind: "action",
      label: actionId,
      detail: tr("launcher.kind.action", "action"),
      keywords: ["action", "run", actionId],
      execute: () => host.runAction(actionId),
    });
  }

  for (const kind of host.kinds) {
    items.push({
      id: `pane-type:${kind}`,
      kind: "pane-type",
      label: kind,
      detail: tr("launcher.kind.paneType", "pane type"),
      keywords: ["pane", "new", "pane-type", kind],
      execute: () => host.addPane(kind),
    });
  }

  const doc = host.getDoc?.() ?? null;
  if (doc) {
    for (const layer of doc.layers) {
      if (hidden(layer.id)) continue;
      const layerLabel =
        typeof layer.name === "string" && layer.name.trim()
          ? layer.name.trim()
          : layer.id;
      items.push({
        id: `layer:${layer.id}`,
        kind: "layer",
        label: layerLabel,
        detail: tr("launcher.kind.layer", "layer"),
        keywords: ["layer", "focus", layer.id],
        execute: () => host.dispatch?.([{ type: "focus-layer", layerId: layer.id }]),
      });
    }

    for (const node of Object.values(doc.nodes)) {
      if (node.kind === "pane") {
        const pane = node as Pane;
        if (hidden(pane.id)) continue;
        const paneLayer = layerOf(doc, pane.id);
        if (!paneLayer) continue;
        if (layerIsHidden(paneLayer, includeHidden)) continue;
        const title = pane.title?.trim() || pane.id;
        items.push({
          id: `pane:${pane.id}`,
          kind: "pane",
          label: title,
          detail: pane.paneType ? `${tr("launcher.kind.pane", "pane")} · ${pane.paneType}` : tr("launcher.kind.pane", "pane"),
          keywords: ["pane", "focus", pane.id, pane.title ?? "", pane.paneType ?? ""],
          execute: () => host.dispatch?.([{ type: "focus-pane", paneId: pane.id }]),
        });
      } else if (node.kind === "pipe") {
        const pipe = node as Pipe;
        if (hidden(pipe.id)) continue;
        const pipeLayer = layerOf(doc, pipe.id);
        if (!pipeLayer) continue;
        if (layerIsHidden(pipeLayer, includeHidden)) continue;
        const label = pipe.label?.trim() || pipe.id;
        const paneId = firstPaneInSubtree(doc, pipe.id);
        items.push({
          id: `pipe:${pipe.id}`,
          kind: "pipe",
          label,
          detail: tr("launcher.kind.pipe", "group"),
          keywords: ["pipe", "group", "focus", pipe.id, label],
          execute: () => {
            if (!paneId) return undefined;
            return host.dispatch?.([{ type: "focus-pane", paneId }]);
          },
        });
      }
    }
  }

  return items;
}

function layerIsHidden(layer: Layer, includeHidden: boolean): boolean {
  return !includeHidden && isHiddenId(layer.id);
}

const defaultLauncherI18n = createI18n();

export interface ShellSessionOptions {
  i18n?: ShellI18n;
  runtime?: ShellRuntimeId;
  maxHistory?: number;
}

export interface ShellExecuteResult {
  entries: ShellConsoleEntry[];
  output: string;
  error?: string;
}

export interface ShellSession {
  readonly runtime: ShellRuntimeId;
  getHistory(): readonly string[];
  historyPrev(): string | null;
  historyNext(): string | null;
  pushHistory(input: string): void;
  search(query: string): LauncherItem[];
  complete(text: string, pos: number): ShellCompletionResult | null;
  execute(code: string): Promise<ShellExecuteResult>;
  executeLauncherItem(item: LauncherItem): unknown;
  clear(): void;
  getEntries(): ShellConsoleEntry[];
  getOutput(): string;
}

/**
 * Headless interactive shell/launcher session shared by DOM and TUI hosts.
 */
export function createShellSession(
  host: ShellHost,
  options: ShellSessionOptions = {},
): ShellSession {
  const i18n = options.i18n;
  const runtime = options.runtime ?? "browser";
  const maxHistory = Math.max(1, options.maxHistory ?? 100);
  const history: string[] = [];
  let historyCursor = 0;
  const entries: ShellConsoleEntry[] = [];

  const pushHistory = (input: string): void => {
    if (!input.trim()) return;
    history.push(input);
    if (history.length > maxHistory) {
      history.splice(0, history.length - maxHistory);
    }
    historyCursor = history.length;
  };

  return {
    runtime,
    getHistory() {
      return [...history];
    },
    historyPrev() {
      if (history.length === 0 || historyCursor <= 0) return null;
      historyCursor -= 1;
      return history[historyCursor] ?? null;
    },
    historyNext() {
      if (history.length === 0) return null;
      if (historyCursor < history.length - 1) {
        historyCursor += 1;
        return history[historyCursor] ?? null;
      }
      historyCursor = history.length;
      return null;
    },
    pushHistory,
    search(query) {
      return searchLauncherItems(collectLauncherItems(host, i18n), query);
    },
    complete(text, pos) {
      return getShellCompletions(text, pos, host, i18n);
    },
    async execute(code): Promise<ShellExecuteResult> {
      pushHistory(code);
      let runEntries: ShellConsoleEntry[];
      let error: string | undefined;
      try {
        runEntries = await runShellCodeEntries(runtime, code, host, i18n);
      } catch (caught) {
        error =
          caught instanceof Error
            ? `${caught.name}: ${caught.message}`
            : String(caught);
        runEntries = [{ kind: "error", values: [error] }];
      }
      entries.push(...runEntries);
      const output = entriesToText(runEntries);
      return error !== undefined ? { entries: runEntries, output, error } : { entries: runEntries, output };
    },
    executeLauncherItem(item) {
      return item.execute();
    },
    clear() {
      entries.length = 0;
    },
    getEntries() {
      return [...entries];
    },
    getOutput() {
      return entriesToText(entries);
    },
  };
}
