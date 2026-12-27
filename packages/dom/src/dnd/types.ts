/**
 * Shared drag-and-drop types for the pointer and native HTML5 backends.
 *
 * Runtime interaction configuration lives here (never in LayoutDoc): the
 * backend kind, custom native MIME names and the host bridge contract.
 */
import type {
  BranchPayload,
  CanvasCamera,
  CommandBounds,
  LayoutCommand,
  LayoutDoc,
  LayoutGeometry,
  LayoutModifier,
  LayerId,
  LayerWorld,
  NodeId,
  PaneId,
} from "@niri-layout/core";
import type { ActivateOptions } from "../activation.ts";
import type { LayoutI18n } from "../i18n.ts";
import type { PresentationMode } from "../layout-handle.ts";

export type DragBackendKind = "pointer" | "native";

/** Layer/node identity attached to a native drag for pop-out → main moves. */
export interface NativeDragOrigin {
  layerId: LayerId;
  nodeId: NodeId;
  kind: "pane" | "pipe";
}

/** Optional native HTML5 drag payload configuration (minimal). */
export interface NativeDragConfig {
  /** Custom MIME carrying the serialized branch JSON. */
  mimeType?: string;
  /** Optional lightweight kind marker MIME (payload is `"pane"` or `"pipe"`). */
  kindMimeType?: string;
  /** Custom MIME carrying the serialized drag origin metadata. */
  originMimeType?: string;
  /**
   * Host/adapter callback returning the source layer/node for the current
   * native drag, used by cross-window move recognition (pop-out → main).
   * Invalid/empty returns omit the origin MIME entirely.
   */
  origin?: (source: DragSourceInfo) => NativeDragOrigin | null;
  /**
   * Called when an external branch drop lands on this layout root, before the
   * default `planBranchImport` copy logic. Return `true` when the host already
   * handled it (e.g. moved the source branch back), skipping `insert-branch`.
   */
  onExternalDrop?: (info: {
    payload: BranchPayload;
    target: { parentId: NodeId; index: number };
    origin: NativeDragOrigin | null;
  }) => boolean | void;
  /**
   * Host callback returning extra node ids (e.g. the full document behind a
   * layer slice) that imported branch ids must avoid colliding with.
   */
  reservedNodeIds?: () => Iterable<NodeId>;
}

export interface InteractionHost {
  readonly root: HTMLElement;
  getDoc(): LayoutDoc;
  getGeometry(): LayoutGeometry;
  getBounds(): CommandBounds;
  /** Polite live-region announcement for drag/drop and keyboard context. */
  announce(message: string): void;
  getNodeElement(nodeId: NodeId): HTMLElement | null;
  getPaneElement(paneId: PaneId): HTMLElement | null;
  /** Scroll container of a pipe (the layer element for root pipes). */
  getScrollElement(nodeId: NodeId): HTMLElement | null;
  /** Scroll containers from a pane's parent pipe up to the layer. */
  getParentScrollChain(paneId: PaneId): HTMLElement[];
  emit(command: LayoutCommand): void;
  /** Optional atomic batch emitter for multi-command gestures; falls back to `emit`. */
  emitBatch?(commands: readonly LayoutCommand[]): void;
  /** Unified activation primitive (Pane or Pipe target; camera/focus/emit policy). */
  activate(nodeId: NodeId, options?: ActivateOptions): PaneId | null;
  setDragging(dragging: boolean): void;
  setResizing(resizing: boolean): void;
  previewSizes(
    entries: ReadonlyArray<{ nodeId: NodeId; size?: number; crossSize?: number }> | null,
  ): void;
  addPaneToPipe(pipeId: NodeId): void;
  /** Toggle a nested pipe group in the global single tabs bar. */
  toggleTabGroup(pipeId: NodeId): void;
  /** Group strip name tab (`pipeName`) was activated. */
  pipeLabelClick(pipeId: NodeId): void;
  /** Open / close the built-in pipe settings tab (null closes it). */
  setPipeSettings(pipeId: NodeId | null): void;
  /** Double-click title: toggle the default fill overlay (full niri); root pipe requests native fullscreen. */
  activateDefaultFill(nodeId: NodeId): void;
  /** Exit the fill overlay if active; returns whether it exited. */
  exitFill(): boolean;
  /** Collapse the temporary in-layout Expand state; returns whether it did. */
  collapseExpanded(): boolean;
  clampSize(value: number): number;
  /** Host hook: this pane owns raw input (e.g. iframe game/editor). */
  isPaneExclusive(paneId: PaneId): boolean;
  /** Optional runtime world-camera bridge used by Alt+middle pan gestures. */
  getCanvasCamera?(): CanvasCamera;
  setCanvasCamera?(camera: CanvasCamera): void;
  cancelCanvasCameraAnimation?(): void;
  /** Optional runtime layer-world preview bridge used by move-elements gestures. */
  previewLayerWorlds?(previews: Readonly<Record<LayerId, LayerWorld>> | null): void;
  /** Optional runtime linked layer ids moved together on Alt+middle / window drag. */
  getMoveLinkedLayers?(): readonly LayerId[];
}

export interface InteractionConfig {
  /** Drag start distance in px. Default 4. */
  dragThreshold?: number;
  /** Which elements start a pane drag: pane header (default) or the whole pane. */
  dragSource?: "header" | "pane";
  /**
   * Drag preview: `"label"` (default) shows a compact title chip; `"element"`
   * clones the whole pane/pipe DOM as a floating preview.
   */
  dragPreview?: "label" | "element";
  /**
   * Drag backend. `"auto"` (or omitted/invalid) defaults by environment
   * (Chromium mobile → `"pointer"`, otherwise `"native"`). `"pointer"` uses
   * Pointer Events; `"native"` uses HTML5 Drag & Drop for mouse drags
   * (touch/pen still use the pointer backend), enabling cross-window drags.
   * A document-global `doc.dragBackend` explicit value takes precedence in
   * `mountLayout`; this config is the host fallback when the doc is `"auto"`.
   */
  dragBackend?: DragBackendKind | "auto";
  /** Optional native HTML5 drag payload MIME configuration. */
  nativeDrag?: NativeDragConfig;
  /** Edge auto-scroll while dragging/resizing. Default enabled. */
  autoScroll?: { edge?: number; maxSpeed?: number } | false;
  /** Keyboard resize step in px. Default 40. */
  resizeStep?: number;
  /** Primary keyboard modifier for layout shortcuts. Default "Alt". */
  keymapModifier?: "Alt" | "Control" | "Meta";
  /**
   * Standalone modifier key that temporarily enables pointer selection/depth
   * wheel, modifier drag and relative right-button resize. Default `"Alt"`,
   * `null` disables the whole modifier gesture layer.
   */
  modifierKey?: LayoutModifier | null;
  /** Touch/pen long-press delay (ms) before a strip chip starts dragging. Default 320. */
  chipLongPressMs?: number;
  /** Hold delay (ms) on a splitter to toggle extend/resize on release. Default 500. */
  splitterLongPressMs?: number;
  /**
   * Runtime exclusive-input toggle combo (layout shortcuts/gestures yield to
   * the active pane until toggled back). Default `"Control+Shift+Enter"`;
   * `null` disables the shortcut (still available via handle.controls).
   */
  exclusiveShortcut?: string | null;
  /** Middle mouse button closes the hovered tab chip. Default true. */
  middleClickClose?: boolean;
  /** Enable 3-finger touch scroll of the root pipe. Default true. */
  threeFingerScroll?: boolean;
  drag?: boolean;
  resize?: boolean;
  keyboard?: boolean;
  /** Optional translator (defaults to bundled en_US); see @niri-layout/i18n. */
  i18n?: LayoutI18n;
  /**
   * Host callback when a pane/pipe/tab is dropped outside the layout root and
   * the document's global `dragOutPopout` is not `"none"`. Return `true` when
   * the host opened the requested pop-out surface (the pointer adapter then
   * skips the default in-layout detach/wrap); return false/undefined to fall
   * back to the default behavior.
   */
  onDragOut?: (info: {
    nodeId: NodeId;
    isPipe: boolean;
    sourcePipeId: NodeId | null;
    popout: "pip" | "window" | "tab";
  }) => boolean | void;
}

export interface Interactions {
  destroy(): void;
  cancel(): boolean;
  readonly dragging: boolean;
  readonly resizing: boolean;
  /** Runtime exclusive input mode (all layout shortcuts/gestures yield to pane). */
  readonly inputExclusive: boolean;
  setInputExclusive(enabled: boolean): void;
  toggleInputExclusive(): void;
  /** Runtime presentation projection: document mode skips layout gestures/shortcuts. */
  readonly presentation: PresentationMode;
  setPresentation(mode: PresentationMode): void;
  /** Switch drag preview at runtime (also available through mount option `interactive.dragPreview`). */
  setDragPreview(mode: "label" | "element"): void;
  /** Active drag backend (environment default: Chromium mobile pointer, else native). */
  readonly dragBackend: DragBackendKind;
  /** Switch drag backend at runtime, cancelling any in-flight gesture. */
  setDragBackend(kind: DragBackendKind): void;
  /** Sync backend-specific DOM markers after a render (native draggable attrs). */
  syncAfterRender(): void;
  /** Configured standalone modifier key (null when disabled). */
  readonly modifierKey: LayoutModifier | null;
  /** Update the standalone modifier key at runtime (clears active modifier state). */
  setModifierKey(key: LayoutModifier | null): void;
}

export type PaneDropDirection = "top" | "right" | "bottom" | "left";
export type PaneDropZone = "inner" | "outer";

export type DropTarget =
  | { kind: "pipe"; parentId: NodeId; index: number }
  | {
      kind: "strip";
      parentId: NodeId;
      index: number;
      /** Global single tabs bar: target may be a nested group inside root strip. */
      singleBar?: true;
      rootPipeId?: NodeId;
      anchorId?: NodeId | null;
      after?: boolean;
      /** Visual fallback anchor when the logical anchor is collapsed/hidden. */
      visualAnchorEl?: HTMLElement;
    }
  | { kind: "detach" }
  | {
      kind: "pane";
      mode: "move" | "group";
      parentId: NodeId;
      index: number;
      targetPaneId: PaneId;
      direction: PaneDropDirection;
      zone: PaneDropZone;
      hoist: boolean;
    };

export type DragSource = "pane" | "chip" | "label" | "mod";

export interface DragSourceInfo {
  source: DragSource;
  nodeId: NodeId;
  isPipe: boolean;
  sourcePipeId: NodeId;
  label: string;
}

/** Visual/target feedback state shared by both drag backends. */
export interface DragFeedbackState extends DragSourceInfo {
  lastClientX: number;
  lastClientY: number;
  target: DropTarget | null;
  hoist: boolean;
  dropLine: HTMLElement | null;
  dropLineParent: HTMLElement | null;
  indicator: HTMLElement | null;
  indicatorParent: HTMLElement | null;
  highlighted: HTMLElement | null;
  hint: HTMLElement | null;
  popoutHint: HTMLElement | null;
}

export interface DragHitTest {
  (clientX: number, clientY: number): Element | null;
}
