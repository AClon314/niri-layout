import type {
  CanvasBounds,
  CanvasCamera,
  LayerId,
  LayerWorld,
  LayoutDoc,
  LayoutGeometry,
  LayoutModifier,
  LayoutOptions,
  MoveDelta,
  MoveElementsOptions,
  MovePlan,
  MoveTarget,
  NodeId,
  PaneId,
} from "@niri-layout/core";
import type { ActivateOptions } from "./activation.ts";
import type {
  CameraCenterMode,
  PaneParts,
  PipeParts,
} from "./mount-options.ts";
import type { DensityMode, DensityName, ThemeMode, ThemeName } from "./styles.ts";
import type { DragBackendKind } from "./dnd/types.ts";

export type FillMode = "niri" | "web";

export type PresentationMode = "layout" | "document";

export interface FillState {
  nodeId: NodeId;
  mode: FillMode;
  screen: boolean;
}

export interface CameraAnimationOptions {
  enabled: boolean;
  duration: number;
  easing: string;
}

/** Options for runtime infinite-canvas camera moves. */
export interface CanvasCameraOptions {
  /** Animate the camera with rAF when motion is enabled (default false). */
  animate?: boolean;
}

/** Document, geometry, measurement and subscription surface. */
export interface LayoutCoreHandle {
  readonly doc: LayoutDoc;
  readonly geometry: LayoutGeometry;
  readonly options: LayoutOptions;
  update(doc: LayoutDoc): void;
  setOptions(options: Partial<LayoutOptions>): void;
  /** Subscribe to applied documents (fires on `update`). Returns unsubscribe. */
  onUpdate(listener: (doc: LayoutDoc) => void): () => void;
  /** Re-measure container CSS vars and re-render. */
  invalidate(): void;
}

/** Stable DOM query surface. */
export interface LayoutDomHandle {
  getNodeElement(nodeId: NodeId): HTMLElement | null;
  getPaneElement(paneId: PaneId): HTMLElement | null;
  getLayerElement(layerId: LayerId): HTMLElement | null;
  /** Stable DOM parts of a pane (root/body/content/header/title/actions/tail). */
  getPaneParts(paneId: PaneId): PaneParts | null;
  /** Stable DOM parts of a pipe (root/body/track/strip). */
  getPipeParts(pipeId: NodeId): PipeParts | null;
}

/** Imperative chrome, camera, scroll, focus and activation controls. */
export interface LayoutControlsHandle {
  /** Host-exclusive predicate resolved for a pane (single source of truth). */
  isPaneExclusive(paneId: PaneId): boolean;
  /**
   * Runtime presentation projection: interactive layout vs read-only
   * document/print flow. Browser beforeprint/afterprint automatically enters
   * document projection and restores the previous mode; actual switches fire
   * `MountCallbacks.onPresentationChange`.
   */
  setPresentation(mode: PresentationMode): void;
  readonly presentation: PresentationMode;
  /** Toggle the optional visible splitter bars (same as `showSplitters`). */
  setShowSplitters(visible: boolean): void;
  /** Switch drag preview between compact label chip and whole-DOM clone. */
  setDragPreview(mode: "label" | "element"): void;
  /** Switch drag backend (pointer default; native HTML5 DnD for mouse). */
  setDragBackend(kind: DragBackendKind): void;
  readonly dragBackend: DragBackendKind;
  /** Configured standalone modifier gesture key (null when disabled). */
  readonly modifierKey: LayoutModifier | null;
  /** Update the standalone modifier key at runtime (clears active modifier state). */
  setModifierKey(key: LayoutModifier | null): void;
  /** Runtime exclusive input mode: layout shortcuts/gestures yield to the active pane. */
  setInputExclusive(enabled: boolean): void;
  toggleInputExclusive(): void;
  readonly inputExclusive: boolean;
  /** Theme control: auto follows prefers-color-scheme between day/night. */
  setTheme(mode: ThemeMode): void;
  readonly themeMode: ThemeMode;
  readonly theme: ThemeName;
  /** Density control (typography + spacing + control size preset). */
  setDensity(mode: DensityMode): void;
  readonly densityMode: DensityMode;
  readonly density: DensityName;
  /** Camera scroll / transform motion control. */
  setCameraAnimation(next: boolean | Partial<CameraAnimationOptions>): void;
  readonly cameraAnimation: CameraAnimationOptions;
  /** One-shot: center the active pane (or a specific node) in every ancestor scroller. */
  centerActive(nodeId?: NodeId): void;
  /** Enable/disable continuous active-pane centering (follows focus + layout changes). */
  setCameraCenter(mode: CameraCenterMode): void;
  readonly cameraCenter: CameraCenterMode;
  /** Request native Fullscreen API on the layout root. */
  requestFullscreen(): Promise<void>;
  /** Current native scroll offsets of every pipe (root pipes report their layer). */
  scrollOffsets(): Record<NodeId, { left: number; top: number }>;
  restoreScroll(offsets: Record<NodeId, { left: number; top: number }>): void;
  scrollToPane(paneId: PaneId, align?: "start" | "nearest" | "center"): void;
  focusPane(paneId: PaneId | null): void;
  /**
   * Unified activation primitive. `target` may be a Pipe or Pane; a Pipe
   * resolves to the active pane inside it (or its first pane). Defaults:
   * `by: "api"`, `camera: "none"` (preserve scroll), DOM focus + `focus-pane` on.
   */
  activate(targetId: NodeId, options?: ActivateOptions): PaneId | null;
  /** Runtime infinite-canvas camera (world top-left at the viewport origin). */
  getCamera(): CanvasCamera;
  setCamera(camera: CanvasCamera, options?: CanvasCameraOptions): void;
  panCamera(deltaX: number, deltaY: number, options?: CanvasCameraOptions): void;
  /** Center the live-layer canvas bbox in the viewport (clamped); 0,0 when empty. */
  fitCamera(options?: CanvasCameraOptions): void;
  /** Reveal a live visible layer's viewport frame if it is not fully in view. */
  revealLayer(layerId: LayerId, options?: CanvasCameraOptions): void;
  /** Current live-layer world bounds (copy), or null when there are no live layers. */
  getCanvasBounds(): CanvasBounds | null;
  /** Plan and commit an element move (layers/nodes) as a single atomic batch. */
  moveElements(
    targets: readonly MoveTarget[],
    delta: MoveDelta,
    options?: MoveElementsOptions,
  ): MovePlan;
  /** Runtime-only layer world previews during interactive moves (null clears). */
  previewLayerWorlds(previews: Readonly<Record<LayerId, LayerWorld>> | null): void;
  /** Runtime-only linked layer ids moved together on Alt+middle / window drag. */
  getMoveLinkedLayers(): LayerId[];
  setMoveLinkedLayers(layerIds: readonly LayerId[]): void;
}

/** Built-in pipe settings and runtime fill/expand overlays. */
export interface LayoutOverlaysHandle {
  /** Open/close the built-in pipe settings tab (null closes it). */
  openPipeSettings(pipeId: NodeId | null, tabId?: string): void;
  readonly pipeSettings: NodeId | null;
  /** Toggle a fill overlay: "niri" = layout root area, "web" = browser viewport. */
  toggleFill(nodeId: NodeId, mode?: FillMode): void;
  exitFill(): boolean;
  /** Active fill overlay state, or null. */
  readonly fill: FillState | null;
  /** Toggle the in-layout Expand action for a non-root pipe (keeps scroll). */
  togglePipeExpand(pipeId: NodeId): void;
  readonly expandedPipe: NodeId | null;
}

/** Public mount handle with namespaced sub-handles. */
export interface LayoutHandle {
  readonly element: HTMLElement;
  readonly layout: LayoutCoreHandle;
  readonly dom: LayoutDomHandle;
  readonly controls: LayoutControlsHandle;
  readonly overlays: LayoutOverlaysHandle;
  destroy(): void;
}
