/**
 * Public TUI contracts: input events, capabilities, hit testing, pane hooks,
 * render options and frame results. Zero host/runtime dependencies.
 */
import type {
  CanvasCamera,
  Layer,
  LayerId,
  LayoutOptions,
  NodeId,
  Pane,
} from "@niri-layout/core";
import type { I18n } from "@niri-layout/i18n";
import type { CellGrid, TuiRect, TuiStyledRun } from "./frame.ts";
import type { TuiDensityName, TuiTheme, TuiThemeName } from "./theme.ts";

export type TuiMouseButton = "left" | "middle" | "right" | "none";

export interface TuiKeyEvent {
  type: "key";
  key: string;
  ctrl?: boolean;
  alt?: boolean;
  shift?: boolean;
  meta?: boolean;
  text?: string;
}

export interface TuiPointerEvent {
  type: "pointer";
  kind: "down" | "move" | "up" | "click" | "double-click" | "wheel";
  col: number;
  row: number;
  button?: TuiMouseButton;
  deltaX?: number;
  deltaY?: number;
  ctrl?: boolean;
  alt?: boolean;
  shift?: boolean;
  meta?: boolean;
}

export interface TuiTextEvent {
  type: "text";
  text: string;
}

export interface TuiResizeEvent {
  type: "resize";
  cols: number;
  rows: number;
}

export interface TuiFocusEvent {
  type: "focus";
  focused: boolean;
}

export type TuiEvent =
  | TuiKeyEvent
  | TuiPointerEvent
  | TuiTextEvent
  | TuiResizeEvent
  | TuiFocusEvent;

export interface TuiCapabilities {
  pointer: "none" | "click" | "full";
  wheelModifiers?: boolean;
  truecolor?: boolean;
}

export type TuiHitKind =
  | "pane-body"
  | "pane-title"
  | "pane-close"
  | "pane-window-action"
  | "strip-tab"
  | "strip-tab-close"
  | "strip-settings"
  | "strip-add"
  | "strip-drag"
  | "splitter-flow"
  | "splitter-cross"
  | "window-resize"
  | "dock-restore"
  | "overlay"
  | "empty-canvas";

export interface TuiHitTarget {
  kind: TuiHitKind;
  rect: TuiRect;
  layerId?: LayerId;
  nodeId?: NodeId;
  paneId?: NodeId;
  pipeId?: NodeId;
  axis?: "x" | "y";
  action?: string;
  meta?: Record<string, unknown>;
}

function pointInRect(rect: TuiRect, col: number, row: number): boolean {
  return (
    rect.width > 0 &&
    rect.height > 0 &&
    col >= rect.x &&
    row >= rect.y &&
    col < rect.x + rect.width &&
    row < rect.y + rect.height
  );
}

/** Ordered hit-target registry resolving the top-most (last registered) hit. */
export class TuiHitMap {
  private entries: TuiHitTarget[] = [];

  /** Register a hit target (paint order: later registrations are on top). */
  add(target: TuiHitTarget): void {
    this.entries.push(target);
  }

  /** Alias for {@link add}. */
  push(target: TuiHitTarget): void {
    this.add(target);
  }

  /** Alias for {@link add}. */
  register(target: TuiHitTarget): void {
    this.add(target);
  }

  clear(): void {
    this.entries.length = 0;
  }

  /** Snapshot of all registered targets in paint order (bottom → top). */
  all(): readonly TuiHitTarget[] {
    return this.entries.slice();
  }

  /** Alias for {@link all}. */
  list(): readonly TuiHitTarget[] {
    return this.all();
  }

  get size(): number {
    return this.entries.length;
  }

  /** Resolve the top-most target containing cell `(col, row)`, or null. */
  hitTest(col: number, row: number): TuiHitTarget | null {
    for (let index = this.entries.length - 1; index >= 0; index -= 1) {
      const target = this.entries[index]!;
      if (pointInRect(target.rect, col, row)) return target;
    }
    return null;
  }

  /** Alias for {@link hitTest}. */
  hitTestAt(col: number, row: number): TuiHitTarget | null {
    return this.hitTest(col, row);
  }

  /** Every target containing `(col, row)`, top-most first. */
  hitTestAll(col: number, row: number): TuiHitTarget[] {
    const hits: TuiHitTarget[] = [];
    for (let index = this.entries.length - 1; index >= 0; index -= 1) {
      const target = this.entries[index]!;
      if (pointInRect(target.rect, col, row)) hits.push(target);
    }
    return hits;
  }
}

export interface TuiDropIndicator {
  kind: "insert" | "group" | "wrap";
  rect?: TuiRect;
  parentId?: NodeId;
  index?: number;
  targetId?: NodeId;
  axis?: "x" | "y";
  label?: string;
}

export interface TuiPaneRenderContext {
  pane: Pane;
  layer: Layer;
  width: number;
  height: number;
  active: boolean;
  exclusive: boolean;
  scrollTop: number;
  theme: TuiTheme;
  density: TuiDensityName;
  i18n: I18n;
}

export interface TuiHooks {
  renderPaneLines?(
    ctx: TuiPaneRenderContext,
  ): readonly (readonly TuiStyledRun[])[] | undefined;
  renderPaneTitle?(ctx: TuiPaneRenderContext): string | readonly TuiStyledRun[] | undefined;
  renderBackground?(
    grid: CellGrid,
    ctx: { cols: number; rows: number; camera: CanvasCamera; theme: TuiTheme },
  ): void;
  onPaneWindowAction?(
    layerId: LayerId,
    action: "minimize" | "maximize" | "dock" | "close",
  ): void;
  onNewPane?(pipeId: NodeId): void;
  onOpenSettings?(pipeId: NodeId, tabId?: string): void;
  onAction?(actionId: string): boolean;
}

export interface TuiRenderOptions {
  cols: number;
  rows: number;
  cellWidthPx?: number;
  cellHeightPx?: number;
  theme?: TuiThemeName | "auto";
  systemDark?: boolean;
  density?: TuiDensityName | "auto";
  camera?: CanvasCamera;
  scrollOffsets?: ReadonlyMap<NodeId, number>;
  paneScrollOffsets?: ReadonlyMap<NodeId, number>;
  /** Pipe whose embedded settings panel is open (highlights its gear chip). */
  settingsPipeId?: NodeId | null;
  /** Pane node ids currently showing an in-pane resize crosshair overlay. */
  resizeCrosshair?: readonly NodeId[] | null;
  inputExclusive?: boolean;
  showHidden?: boolean;
  modTargetId?: NodeId | null;
  dropIndicator?: TuiDropIndicator | null;
  pickedNodeId?: NodeId | null;
  dragPreview?: { col: number; row: number; label: string } | null;
  i18n?: I18n;
  hooks?: TuiHooks;
  topInsetRows?: number;
  bottomInsetRows?: number;
  /** Render a protected embedded settings LayoutDoc sub-layout (hidden `_` ids visible). */
  settingsSubDoc?: boolean;
  /** Partial layout geometry option overrides for sub-layout mounts. */
  layoutOptions?: Partial<LayoutOptions>;
  /** Explicit pre-resolved theme for nested/sub-layout rendering. */
  themeOverride?: TuiTheme;
}
