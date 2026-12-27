/**
 * Pipe-scoped Layers Manager pane rendered inside every pipe's settings panel.
 *
 * Strictly scoped to the owning pipe (`recordId`) and its descendants. Uses the
 * shared lazy tree helpers (`collectLazyTreePage` → core `iterateLayoutTree` +
 * `takeTreePage`) and cancellable async search results managed by the settings
 * panel. Every mutation goes through undoable core `LayoutCommand`s.
 */
import {
  createLayerManagerDataSource,
  resolveStackItemFollow,
  resolveStackItemOpacity,
  resolveStackItemPointerEvents,
  type LayoutCommand,
  type LayoutDoc,
  type NodeId,
  type StackItem,
  type StackNode,
} from "@niri-layout/core";
import type { SettingsTranslate } from "./settings-ui.ts";
import { mountLayerManager } from "./layer-manager.ts";
import {
  collectLazyTreePage,
  createLazyTreeState,
  type AsyncTreeSearchResult,
  type LazyTreeState,
} from "./tree-view.ts";

export interface SettingsLayersSearchSnapshot {
  query: string;
  pending: boolean;
  result: AsyncTreeSearchResult | null;
}

export interface SettingsLayersModel {
  rows: ReturnType<typeof collectLazyTreePage>["rows"];
  hasMore: boolean;
  activePathKeys: Set<string>;
  searching: boolean;
  hasAnyStack: boolean;
}

function scopedHasStack(doc: LayoutDoc, pipeId: NodeId, showHidden: boolean): boolean {
  const queue: NodeId[] = [pipeId];
  const seen = new Set<NodeId>();
  while (queue.length > 0) {
    const id = queue.pop()!;
    if (seen.has(id)) continue;
    seen.add(id);
    if (!showHidden && id.startsWith("_")) continue;
    const node = doc.nodes[id];
    if (!node) continue;
    if (node.kind === "stack") return true;
    if (node.kind === "pipe") {
      for (const childId of node.children) queue.push(childId);
    } else if (node.kind === "pane" && node.stackId) {
      if (showHidden || !node.stackId.startsWith("_")) {
        const stack = doc.nodes[node.stackId];
        if (stack?.kind === "stack") return true;
      }
    }
  }
  return false;
}

export function collectSettingsLayersModel(
  doc: LayoutDoc,
  pipeId: NodeId,
  state: LazyTreeState,
  showHidden: boolean,
  search: SettingsLayersSearchSnapshot | undefined,
): SettingsLayersModel {
  const query = state.query.trim();
  const searching = query.length > 0 && search?.pending === true;
  if (query.length > 0) {
    return {
      rows: search?.result?.matches ?? [],
      hasMore: false,
      activePathKeys: new Set<string>(),
      searching,
      hasAnyStack: scopedHasStack(doc, pipeId, showHidden),
    };
  }
  const page = collectLazyTreePage(doc, { kind: "pipe-layers", pipeId }, state, {
    showHidden,
  });
  return {
    rows: page.rows,
    hasMore: page.hasMore,
    activePathKeys: page.activePathKeys,
    searching: false,
    hasAnyStack: scopedHasStack(doc, pipeId, showHidden),
  };
}

/** Stable metadata tokens for the settings re-render key. */
export function settingsLayersDetailTokens(doc: LayoutDoc, rows: readonly { kind: string; id: string; stackId?: NodeId; label: string }[]): string[] {
  const out: string[] = [];
  for (const row of rows) {
    if (row.kind === "stack") {
      const stack = doc.nodes[row.id];
      if (stack?.kind === "stack") {
        out.push(
          `stack:${row.id}|${row.label}|${stack.items.length}|${stack.activeItemId ?? ""}`,
        );
      }
      continue;
    }
    if (row.kind !== "stack-item" || !row.stackId) continue;
    const stack = doc.nodes[row.stackId];
    if (stack?.kind !== "stack") continue;
    const item = stack.items.find((entry) => entry.id === row.id);
    if (!item) continue;
    out.push(
      `item:${row.stackId}:${row.id}|${row.label}|${item.visible !== false}|${resolveStackItemOpacity(item)}|${resolveStackItemPointerEvents(item)}|${resolveStackItemFollow(item)}`,
    );
  }
  return out;
}

export function stackItemOf(
  doc: LayoutDoc,
  stackId: NodeId | undefined,
  itemId: string,
): { stack: StackNode; item: StackItem; index: number } | null {
  if (!stackId) return null;
  const stack = doc.nodes[stackId];
  if (!stack || stack.kind !== "stack") return null;
  const index = stack.items.findIndex((entry) => entry.id === itemId);
  if (index < 0) return null;
  return { stack, item: stack.items[index]!, index };
}

export {
  planAddScopedStack,
  planAddStackItem,
  planAttachOverlayStack,
  planMoveStackItem,
  planRemoveStack,
  planRemoveStackItem,
  planSetStackItem,
} from "@niri-layout/core";

export interface RenderSettingsLayersOptions {
  doc: LayoutDoc;
  pipeId: NodeId;
  model: SettingsLayersModel;
  showHidden: boolean;
  query: string;
  search: SettingsLayersSearchSnapshot | undefined;
  t: SettingsTranslate;
  /** Live doc getter + runtime state adapter for the unified component. */
  getDoc?: () => LayoutDoc;
  tree?: LazyTreeState;
  getShowHidden?: () => boolean;
  setShowHidden?: (value: boolean) => void;
  onCommands?: (commands: readonly LayoutCommand[], label: string) => void;
}

export function renderSettingsLayersPane(
  slot: HTMLElement,
  options: RenderSettingsLayersOptions,
): void {
  const tree = options.tree ?? createLazyTreeState();
  if (tree.query.length === 0 && options.query.length > 0) tree.query = options.query;
  mountLayerManager(slot, {
    dataSource: createLayerManagerDataSource(options.getDoc ?? (() => options.doc), {
      kind: "pipe",
      pipeId: options.pipeId,
    }),
    variant: "settings",
    t: options.t,
    getDoc: options.getDoc ?? (() => options.doc),
    settings: {
      pipeId: options.pipeId,
      adapter: {
        tree,
        getShowHidden: options.getShowHidden ?? (() => options.showHidden),
        setShowHidden: options.setShowHidden ?? (() => undefined),
      },
      onCommands: options.onCommands ?? (() => undefined),
    },
  });
}
