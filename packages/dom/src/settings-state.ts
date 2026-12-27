import type { NodeId } from "@niri-layout/core";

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

  resetForDestroy(): void {
    this.activePipeId = null;
    this.selection.clear();
    this.activeTab.clear();
    this.paneWidths.clear();
  }
}
