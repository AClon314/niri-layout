import type { NodeId } from "@niri-layout/core";
import {
  createLazyTreeState,
  type AsyncTreeSearchResult,
  type LazyTreeState,
} from "./tree-view.ts";

/** Scroll positions remembered while a pipe's settings panel is closed/rebuilt. */
export interface SettingsScrollSnapshot {
  innerTop: number;
  embedTop: number;
  tabsLeft: number;
  tabsTop: number;
  treeTop: number;
}

interface SettingsDetectorState {
  samples: number[];
  firstAt: number | null;
  pressedAt: number | null;
}

/**
 * Runtime-only state owned by the built-in pipe settings panel for one mount.
 * Plain containers stay directly readable/writable; methods below only cover
 * compound behavior (pruning, sorted views, prefix cleanup, click suppression,
 * lifecycle reset). Nothing here enters `LayoutDoc`.
 */
export class PipeSettingsState {
  activePipeId: NodeId | null = null;
  showHidden = false;
  /** Suppress scroll-spy tab updates while a settings mount restores scroll. */
  scrollSpySuppressed = false;
  readonly selection = new Set<NodeId>();
  readonly activeTab = new Map<NodeId, string>();
  readonly treeCollapsed = new Set<NodeId>();
  readonly paneOrder = new Map<NodeId, string[]>();
  readonly paneSizes = new Map<string, number>();
  /** px; default 720 capped by root maxLength. */
  readonly paneWidths = new Map<NodeId, number>();
  readonly detectorState = new Map<string, SettingsDetectorState>();
  readonly scrollMemory = new Map<NodeId, SettingsScrollSnapshot>();
  readonly skipScrollMemory = new Set<NodeId>();
  /** Pipes currently settling a freshly mounted settings LayoutDoc. */
  readonly restoringPipes = new Set<NodeId>();
  readonly pendingScrollAnchor = new Map<NodeId, { tabId: string | null; offset: number }>();
  /** Lazy tabs-tree state per pipe (expanded ids, page limit, query). */
  readonly tabsTrees = new Map<NodeId, LazyTreeState>();
  /** Lazy pipe-scoped layers-tree state per pipe. */
  readonly layersTrees = new Map<NodeId, LazyTreeState>();
  /** Pipes whose scoped layers tree shows `_`-prefixed hidden entities. */
  readonly layersShowHidden = new Set<NodeId>();
  /** Latest async tree search status, keyed by `${kind}:${pipeId}`. */
  readonly treeSearch = new Map<
    string,
    { query: string; pending: boolean; result: AsyncTreeSearchResult | null }
  >();

  private suppressClick = false;

  pruneSelection(valid: ReadonlySet<NodeId>): void {
    for (const id of [...this.selection]) {
      if (!valid.has(id)) this.selection.delete(id);
    }
  }

  toggleTreeCollapsed(groupId: NodeId): void {
    if (this.treeCollapsed.has(groupId)) this.treeCollapsed.delete(groupId);
    else this.treeCollapsed.add(groupId);
  }

  /** Toggle one key in a lazy tree's expanded set. */
  toggleTreeExpanded(tree: LazyTreeState, key: string): void {
    if (tree.expandedIds.has(key)) tree.expandedIds.delete(key);
    else tree.expandedIds.add(key);
  }

  collapsedTree(): string[] {
    return [...this.treeCollapsed].sort();
  }

  paneSizesFor(pipeId: NodeId): Array<[string, number]> {
    return [...this.paneSizes.entries()]
      .filter(([key]) => key.startsWith(`${pipeId}:`))
      .sort(([a], [b]) => a.localeCompare(b));
  }

  clearDetectorsFor(pipeId: NodeId): void {
    for (const key of [...this.detectorState.keys()]) {
      if (key.startsWith(`${pipeId}:`)) this.detectorState.delete(key);
    }
  }

  suppressNextClick(): void {
    this.suppressClick = true;
  }

  clearClickSuppression(): void {
    this.suppressClick = false;
  }

  consumeSuppressedClick(): boolean {
    if (!this.suppressClick) return false;
    this.suppressClick = false;
    return true;
  }

  tabsTreeFor(pipeId: NodeId): LazyTreeState {
    let tree = this.tabsTrees.get(pipeId);
    if (!tree) {
      tree = createLazyTreeState();
      this.tabsTrees.set(pipeId, tree);
    }
    return tree;
  }

  layersTreeFor(pipeId: NodeId): LazyTreeState {
    let tree = this.layersTrees.get(pipeId);
    if (!tree) {
      tree = createLazyTreeState();
      this.layersTrees.set(pipeId, tree);
    }
    return tree;
  }

  layersShowsHidden(pipeId: NodeId): boolean {
    return this.layersShowHidden.has(pipeId);
  }

  setLayersShowHidden(pipeId: NodeId, show: boolean): void {
    if (show) this.layersShowHidden.add(pipeId);
    else this.layersShowHidden.delete(pipeId);
  }

  treeSearchFor(key: string): { query: string; pending: boolean; result: AsyncTreeSearchResult | null } {
    return this.treeSearch.get(key) ?? { query: "", pending: false, result: null };
  }

  resetSearch(key: string): void {
    this.treeSearch.delete(key);
  }

  resetForDestroy(): void {
    this.activePipeId = null;
    this.scrollSpySuppressed = false;
    this.selection.clear();
    this.activeTab.clear();
    this.paneWidths.clear();
    this.restoringPipes.clear();
    this.pendingScrollAnchor.clear();
    this.tabsTrees.clear();
    this.layersTrees.clear();
    this.layersShowHidden.clear();
    this.treeSearch.clear();
  }
}
