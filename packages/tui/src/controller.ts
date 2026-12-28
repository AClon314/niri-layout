/**
 * Interactive TUI layout controller: capability-graded keyboard/pointer input,
 * drag/resize/pick-drop engine, runtime camera/scroll/fill state and built-in
 * overlays. Host-agnostic: no DOM/Node/timers, all time comes from `now`.
 */
import {
  activeLayer,
  activePipeOf,
  applyCommands,
  canvasCameraForRect,
  canvasFrameForLayer,
  clampCanvasCamera,
  clampNodeSize,
  computeCanvasBounds,
  computeGeometry,
  createHistory,
  createLayout,
  createPane,
  createPipe,
  describeCommand,
  deserialize,
  findNodePosition,
  firstPaneInSubtree,
  getLayer,
  getPipe,
  getStack,
  insertionCommands,
  isAncestor,
  isGapValue,
  isLayerInteractive,
  isLayerLive,
  isLayerWindowMaximized,
  isMaxLengthValue,
  isDefaultLengthValue,
  isRootPipe,
  isStackItemVisible,
  nodeDisplayTitle,
  nodeSizeLimits,
  nextId,
  nextPipeLabel,
  panCanvasCamera,
  parentPipeOf,
  planElementsMove,
  planLayoutAction,
  planPaneInsertion,
  resolveDoubleClickInterval,
  resolveDragBackend,
  resolveDragOutPopout,
  resolveInputPriority,
  resolveLongPressDuration,
  resolveTitleDoubleClick,
  resolveLayerFollow,
  resolveLayerWindow,
  resolveLayerWorld,
  resolveLayoutKey,
  resolveMaxLengthPx,
  resolvePaneCloseable,
  resolvePipeTraits,
  resolvePipeUngroupable,
  resolveResizeMode,
  resolveSingleTabsBar,
  resolveUiPreferences,
  validateCommand,
  type Axis,
  type CanvasBounds,
  type CanvasCamera,
  type InputPriority,
  type LayoutCommand,
  type LayoutDoc,
  type LayoutModifier,
  type LayerId,
  type MoveDelta,
  type MoveElementsOptions,
  type MoveTarget,
  type NodeId,
  type Pipe,
  type StripPosition,
} from "@niri-layout/core";
import { createI18n, type I18n } from "@niri-layout/i18n";
import { CellGrid, type TuiFrame, type TuiRect } from "./frame.ts";
import {
  projectNodeBoxToStage,
  resolveTuiStage,
  rootStripPositionOf,
  type TuiStageMetrics,
} from "./metrics.ts";
import { renderLayoutToGrid, type TuiRenderResult } from "./render.ts";
import { resolveTuiTheme, type TuiDensityName, type TuiTheme, type TuiThemeName } from "./theme.ts";
import type {
  TuiCapabilities,
  TuiDropIndicator,
  TuiEvent,
  TuiHitMap,
  TuiHitTarget,
  TuiHooks,
  TuiKeyEvent,
  TuiPointerEvent,
  TuiRenderOptions,
} from "./types.ts";
import { renderEmptyHint, renderToast } from "./overlays/chrome.ts";
import { planTuiLayerAction } from "./overlays/layer-manager.ts";
import {
  helpOverlayMetrics,
  renderHelpOverlay,
  type HelpOverlayState,
  type HelpShortcutEntry,
} from "./overlays/help.ts";
import {
  DENSITY_OPTIONS,
  DRAG_BACKEND_OPTIONS,
  DRAG_OUT_POPOUT_OPTIONS,
  FLOW_OPTIONS,
  LOCALE_OPTIONS,
  MODIFIER_OPTIONS,
  RESIZE_MODE_OPTIONS,
  STRIP_POSITION_OPTIONS,
  availableSettingsTabs,
  computeEmbeddedSettingsBox,
  THEME_OPTIONS,
  TITLE_DOUBLE_CLICK_OPTIONS,
  buildSettingsRows,
  createSettingsOverlayState,
  isSelectableSettingsRow,
  renderSettingsOverlay,
  settingsOverlayMetrics,
  traitInitialEditBuffer,
  type SettingsHistoryProvider,
  type SettingsOverlayProviders,
  type SettingsEmbeddedPanel,
  type SettingsOverlayState,
  type SettingsPreferenceProvider,
  type SettingsRow,
  type SettingsSerializationProvider,
  type SettingsShortcutProvider,
  type SettingsTabId,
  type SettingsTraitName,
} from "./overlays/settings.ts";
import {
  buildLayerRows,
  clampLayersOffset,
  collectStackIdsForExpansion,
  createLayersOverlayState,
  groupCandidateLayers,
  layersOverlayMetrics,
  moveLayerVisualStep,
  planDeleteLayerCommand,
  planDuplicateLayerCommand,
  planGroupCommand,
  planNewLayerCommand,
  planUngroupCommand,
  renderLayersOverlay,
  resolveSelectedLayerRow,
  type LayerRowView,
  type LayersOverlayProviders,
  type LayersOverlayState,
} from "./overlays/layers.ts";

export type {
  SettingsTabId,
  SettingsOverlayState,
  SettingsHistoryProvider,
  SettingsShortcutProvider,
  SettingsPreferenceProvider,
  SettingsSerializationProvider,
  SettingsOverlayProviders,
} from "./overlays/settings.ts";
export type { LayersOverlayState } from "./overlays/layers.ts";

export interface TuiHostCallbacks {
  history?: SettingsHistoryProvider;
  shortcuts?: SettingsShortcutProvider;
  preferences?: SettingsPreferenceProvider;
  serialization?: SettingsSerializationProvider;
  onToggleFloating?(nodeId?: NodeId): void;
  onOpenShell?(): void;
  onDispatch?(commands: readonly LayoutCommand[]): LayoutDoc | void;
  onRender?(frame: TuiFrame): void;
  topInsetRows?: number;
  bottomInsetRows?: number;
  renderTopBar?(grid: CellGrid, rect: TuiRect, hitMap: TuiHitMap, theme: TuiTheme): void;
  renderBottomBar?(grid: CellGrid, rect: TuiRect, hitMap: TuiHitMap, theme: TuiTheme): void;
}

export interface TuiMountOptions {
  doc: LayoutDoc;
  cols: number;
  rows: number;
  capabilities?: Partial<TuiCapabilities>;
  cellWidthPx?: number;
  cellHeightPx?: number;
  theme?: TuiThemeName | "auto";
  systemDark?: boolean;
  density?: TuiDensityName | "auto";
  i18n?: I18n;
  modifierKey?: LayoutModifier | null;
  now?: () => number;
  hooks?: TuiHooks;
  host?: TuiHostCallbacks;
}

export type TuiFillMode = "none" | "fill" | "expand";

export interface TuiLayoutControls {
  getCamera(): CanvasCamera;
  setCamera(cam: CanvasCamera): void;
  panCamera(dx: number, dy: number): void;
  fitCamera(): void;
  revealLayer(layerId: LayerId): void;
  getCanvasBounds(): CanvasBounds | null;
  moveElements(targets: readonly MoveTarget[], delta: MoveDelta, options?: MoveElementsOptions): boolean;
  getMoveLinkedLayers(): LayerId[];
  setMoveLinkedLayers(ids: readonly LayerId[]): void;
  toggleMoveLinkedLayer(id: LayerId): boolean;
  getFillMode(): TuiFillMode;
  setFillMode(mode: TuiFillMode): void;
  getTheme(): TuiThemeName | "auto";
  setTheme(theme: TuiThemeName | "auto"): void;
  getDensity(): TuiDensityName | "auto";
  setDensity(density: TuiDensityName | "auto"): void;
  getI18n(): I18n;
  setI18n(i18n: I18n): void;
  getInputExclusive(): boolean;
  setInputExclusive(value: boolean): void;
  toggleInputExclusive(): boolean;
  getModifierKey(): LayoutModifier | null;
  setModifierKey(mod: LayoutModifier | null): void;
  getShowHidden(): boolean;
  setShowHidden(value: boolean): void;
  getPickedNodeId(): NodeId | null;
  pickNode(id: NodeId | null): void;
  cancelPick(): void;
  showToast(message: string, durationMs?: number): void;
}

export interface TuiLayoutOverlays {
  openPipeSettings(pipeId: NodeId, tabId?: string): boolean;
  closePipeSettings(): void;
  getSettingsState(): SettingsOverlayState;
  openLayers(): void;
  closeLayers(): void;
  toggleLayers(): void;
  isLayersOpen(): boolean;
  getLayersState(): LayersOverlayState;
  openHelp(): void;
  closeHelp(): void;
  toggleHelp(): void;
  isHelpOpen(): boolean;
}

export interface TuiLayoutHandle {
  getDoc(): LayoutDoc;
  update(doc: LayoutDoc): void;
  resize(cols: number, rows: number): void;
  render(): TuiFrame;
  getLastRender(): TuiRenderResult | null;
  dispatchEvent(event: TuiEvent): boolean;
  dispatchCommands(commands: readonly LayoutCommand[]): boolean;
  destroy(): void;
  controls: TuiLayoutControls;
  overlays: TuiLayoutOverlays;
}

type DragKind = "pane" | "resize" | "mod-resize" | "window-move" | "window-resize" | "alt-middle";

interface PaneDropPlan {
  commands: LayoutCommand[];
  indicator: TuiDropIndicator;
}

interface ActiveDragBase {
  kind: DragKind;
  startCol: number;
  startRow: number;
  moved: boolean;
}

interface PaneDragState extends ActiveDragBase {
  kind: "pane";
  sourceId: NodeId;
  label: string;
  plan: PaneDropPlan | null;
}

interface ResizeDragState extends ActiveDragBase {
  kind: "resize";
  nodeId: NodeId;
  parentId: NodeId;
  axis: Axis;
  field: "size" | "crossSize";
  trailing: boolean;
  mode: "push" | "split";
  startExtent: number;
  nextNodeId?: NodeId;
  nextStartExtent: number;
  previewCommands: LayoutCommand[];
  previewSize?: number;
}

interface ModResizeDragState extends ActiveDragBase {
  kind: "mod-resize";
  nodeId: NodeId;
  parentId: NodeId;
  startWidth: number;
  startHeight: number;
  previewCommands: LayoutCommand[];
}

interface WindowMoveDragState extends ActiveDragBase {
  kind: "window-move";
  layerId: LayerId;
  startWorld: { x: number; y: number };
  previewCommands: LayoutCommand[];
}

interface WindowResizeDragState extends ActiveDragBase {
  kind: "window-resize";
  layerId: LayerId;
  handle: "e" | "s" | "se";
  startWidth: number;
  startHeight: number;
  previewCommands: LayoutCommand[];
}

interface AltMiddleDragState extends ActiveDragBase {
  kind: "alt-middle";
  mode: "camera" | "layers";
  startCamera: CanvasCamera;
  previewCommands: LayoutCommand[];
}

type ActiveDrag =
  | PaneDragState
  | ResizeDragState
  | ModResizeDragState
  | WindowMoveDragState
  | WindowResizeDragState
  | AltMiddleDragState;

interface PointerDownState {
  col: number;
  row: number;
  time: number;
  button: string;
  alt: boolean;
  ctrl: boolean;
  shift: boolean;
  meta: boolean;
  hit: TuiHitTarget | null;
  potential: DragKind | null;
  potentialHit: TuiHitTarget | null;
  dragSourceId?: NodeId;
}

function finiteOr(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function normalizeKeyName(raw: string): string {
  switch (raw) {
    case "left": return "ArrowLeft";
    case "right": return "ArrowRight";
    case "up": return "ArrowUp";
    case "down": return "ArrowDown";
    case "escape":
    case "esc": return "Escape";
    case "enter":
    case "return": return "Enter";
    case "tab": return "Tab";
    case "backspace": return "Backspace";
    case "delete": return "Delete";
    case "home": return "Home";
    case "end": return "End";
    case "pageup": return "PageUp";
    case "pagedown": return "PageDown";
    case "space": return " ";
    case "f1": return "F1";
    case "f2": return "F2";
    default: return raw;
  }
}

function nextUniqueNodeId(doc: LayoutDoc, prefix: string): string {
  for (;;) {
    const id = nextId(prefix);
    if (!doc.nodes[id] && !doc.layers.some((layer) => layer.id === id)) return id;
  }
}

function cycleValue<T extends string>(options: readonly T[], current: T, direction: number): T {
  const index = options.indexOf(current);
  const nextIndex = (Math.max(0, index) + (direction < 0 ? -1 : 1) + options.length) % options.length;
  return options[nextIndex] ?? options[0]!;
}

function dropZone(target: TuiHitTarget, col: number, row: number): "left" | "right" | "top" | "bottom" | "center" {
  const rect = target.rect;
  if (rect.width <= 0 || rect.height <= 0) return "center";
  const rx = (col - rect.x + 0.5) / rect.width;
  const ry = (row - rect.y + 0.5) / rect.height;
  if (rect.width >= 4 && rx < 0.25) return "left";
  if (rect.width >= 4 && rx > 0.75) return "right";
  if (rect.height >= 3 && ry < 0.25) return "top";
  if (rect.height >= 3 && ry > 0.75) return "bottom";
  return "center";
}

function keyComboFromEvent(event: TuiKeyEvent, key: string): string {
  const parts: string[] = [];
  if (event.ctrl) parts.push("Ctrl");
  if (event.alt) parts.push("Alt");
  if (event.shift) parts.push("Shift");
  if (event.meta) parts.push("Meta");
  let normalizedKey = key;
  if (normalizedKey === " " || normalizedKey === "space") normalizedKey = "Space";
  else if (normalizedKey.length === 1 && /[a-z]/.test(normalizedKey)) {
    normalizedKey = normalizedKey.toUpperCase();
  }
  parts.push(normalizedKey);
  return parts.join("+");
}

/** Mount a complete interactive TUI layout controller. */
export function mountTuiLayout(options: TuiMountOptions): TuiLayoutHandle {
  const hooks = options.hooks;
  const host = options.host;
  const now = options.now ?? (() => Date.now());
  const capabilities: TuiCapabilities = {
    pointer: options.capabilities?.pointer ?? "full",
    wheelModifiers: options.capabilities?.wheelModifiers ?? true,
    truecolor: options.capabilities?.truecolor ?? true,
  };

  let cols = Math.max(1, Math.floor(finiteOr(options.cols, 80)));
  let rows = Math.max(1, Math.floor(finiteOr(options.rows, 24)));
  const cellWidthPx = Math.max(1, finiteOr(options.cellWidthPx, 10));
  const cellHeightPx = Math.max(1, finiteOr(options.cellHeightPx, 20));
  const systemDark = options.systemDark === true;

  const internalHistory = createHistory(options.doc, {
    recordFocus: false,
    bounds: {
      minPipeSize: 160,
      maxPipeSize: 2400,
      defaultPipeSize: 420,
      minPaneWidth: 120,
      minPaneHeight: 96,
    },
  });
  let i18n = options.i18n ?? createI18n();
  let modifierKey: LayoutModifier | null = options.modifierKey === undefined ? "Alt" : options.modifierKey;
  let inputExclusive = false;
  let showHidden = false;
  let pickedNodeId: NodeId | null = null;
  let modTargetId: NodeId | null = null;
  let fillMode: TuiFillMode = "none";
  let camera: CanvasCamera = { x: 0, y: 0 };
  let themeOption: TuiThemeName | "auto" =
    options.theme ?? host?.preferences?.theme ?? resolveUiPreferences(options.doc).theme;
  let densityOption: TuiDensityName | "auto" =
    options.density ?? host?.preferences?.density ?? resolveUiPreferences(options.doc).density;
  let localeOption = host?.preferences?.locale ?? "auto";
  const moveLinkedLayers = new Set<LayerId>();
  const scrollOffsets = new Map<NodeId, number>();
  const paneScrollOffsets = new Map<NodeId, number>();

  const settingsState = createSettingsOverlayState();
  const layersState = createLayersOverlayState();
  const helpState: HelpOverlayState = { open: false, scrollTop: 0 };
  let toast: { message: string; expires: number } | null = null;

  let lastRender: TuiRenderResult | null = null;
  let lastRenderDoc: LayoutDoc | null = null;
  let previousGrid: CellGrid | null = null;
  let previewRenderDepth = 0;
  let destroyed = false;

  let activeDrag: ActiveDrag | null = null;
  let pointerDown: PointerDownState | null = null;
  let suppressExplicitClick = false;
  let lastClick: { col: number; row: number; key: string; time: number } | null = null;
  let settingsEditSelected = false;
  let layerRenameSelected = false;
  let dragPreview: { col: number; row: number; label: string } | null = null;
  let dropIndicator: TuiDropIndicator | null = null;
  let layersTitleDrag:
    | { startCol: number; startRow: number; startOffsetX: number; startOffsetY: number }
    | null = null;
  let resizeFlash: { nodeId: NodeId; expires: number } | null = null;

  const currentDoc = (): LayoutDoc => internalHistory.doc;
  const resolvedThemeName = (): TuiThemeName => {
    if (themeOption === "auto") {
      if (host?.preferences && host.preferences.theme === "auto") return host.preferences.resolvedTheme;
      return systemDark ? "night" : "day";
    }
    return themeOption;
  };
  const resolvedDensityName = (): TuiDensityName => {
    if (densityOption === "auto") {
      if (host?.preferences && host.preferences.density === "auto") return host.preferences.resolvedDensity;
      return "default";
    }
    return densityOption;
  };
  const currentTheme = (): TuiTheme => resolveTuiTheme(resolvedThemeName(), systemDark);

  function modifierEventActive(event: {
    alt?: boolean;
    ctrl?: boolean;
    meta?: boolean;
  }): boolean {
    if (modifierKey === null) return false;
    if (modifierKey === "Alt") return event.alt === true;
    if (modifierKey === "Control") return event.ctrl === true;
    return event.meta === true;
  }

  function deepestNodeAt(doc: LayoutDoc, hit: TuiHitTarget | null): NodeId | null {
    if (!hit) return null;
    const candidates: Array<NodeId | null | undefined> = [
      hit.paneId,
      hit.nodeId,
      hit.pipeId,
    ];
    for (const candidate of candidates) {
      if (!candidate) continue;
      const node = doc.nodes[candidate];
      if (node && (node.kind === "pane" || node.kind === "pipe")) return node.id;
    }
    return null;
  }

  function pipeMaxScroll(box: { flowAxis: Axis | null; contentWidth: number; contentHeight: number; inner: { width: number; height: number } }): number {
    const axis = box.flowAxis ?? "x";
    return Math.max(
      0,
      axis === "x"
        ? box.contentWidth - box.inner.width
        : box.contentHeight - box.inner.height,
    );
  }

  function paneBodyCells(doc: LayoutDoc, paneId: NodeId, stage: TuiStageMetrics): { width: number; height: number } | null {
    const box = computeGeometry(doc, stage.layoutOptions).byId.get(paneId);
    if (!box || box.kind !== "pane") return null;
    const body = box.body ?? {
      x: box.x,
      y: box.y,
      width: box.width,
      height: box.height,
    };
    return {
      width: Math.max(1, Math.round(body.width / stage.cellWidthPx)),
      height: Math.max(1, Math.round(body.height / stage.cellHeightPx)),
    };
  }

  function paneContentLineCount(
    doc: LayoutDoc,
    paneId: NodeId,
    width: number,
    height: number,
    scrollTop = 0,
  ): number {
    const pane = doc.nodes[paneId];
    if (!pane || pane.kind !== "pane") return 0;
    const layer = activeLayer(doc) ?? doc.layers[doc.layers.length - 1] ?? {
      id: "layer",
      rootId: paneId,
      activePaneId: paneId,
    };
    if (!hooks?.renderPaneLines) {
      return 3;
    }
    try {
      const lines = hooks.renderPaneLines({
        pane,
        layer,
        width,
        height,
        active: layer.activePaneId === pane.id,
        exclusive: inputExclusive && layer.activePaneId === pane.id,
        scrollTop,
        theme: currentTheme(),
        density: resolvedDensityName(),
        i18n,
      });
      if (lines) return lines.length;
    } catch {
      // Host hook failures fall back to default pane content height.
    }
    return 3;
  }

  function maxPaneScrollPx(doc: LayoutDoc, paneId: NodeId, stage: TuiStageMetrics): number {
    const cells = paneBodyCells(doc, paneId, stage);
    if (!cells) return 0;
    const currentPx = paneScrollOffsets.get(paneId) ?? 0;
    const rows = paneContentLineCount(
      doc,
      paneId,
      cells.width,
      cells.height,
      currentPx,
    );
    const maxRows = Math.max(0, rows - cells.height);
    return maxRows * stage.cellHeightPx;
  }

  function clampScrollState(doc: LayoutDoc = currentDoc()): void {
    const stage = stageMetrics(doc);
    const geometry = computeGeometry(doc, stage.layoutOptions);
    for (const [pipeId, value] of [...scrollOffsets]) {
      const box = geometry.byId.get(pipeId);
      if (!box || box.kind !== "pipe") {
        scrollOffsets.delete(pipeId);
        continue;
      }
      const max = pipeMaxScroll(box);
      const next = clamp(value, 0, max);
      if (next === 0) scrollOffsets.delete(pipeId);
      else scrollOffsets.set(pipeId, next);
    }
    for (const [paneId, value] of [...paneScrollOffsets]) {
      const max = maxPaneScrollPx(doc, paneId, stage);
      const next = clamp(value, 0, max);
      if (next === 0) paneScrollOffsets.delete(paneId);
      else paneScrollOffsets.set(paneId, next);
    }
  }

  function layersOptionsNow(doc: LayoutDoc = currentDoc()): { stripPosition: StripPosition } {
    return { stripPosition: rootStripPositionOf(doc) };
  }

  function renderPreview(): TuiFrame {
    previewRenderDepth += 1;
    try {
      return render();
    } finally {
      previewRenderDepth -= 1;
    }
  }

  function embeddedSettingsPanelNow(doc: LayoutDoc = currentDoc()): SettingsEmbeddedPanel | undefined {
    if (!settingsState.open || !settingsState.pipeId) return undefined;
    const pipeId = settingsState.pipeId;
    const pipe = getPipe(doc, pipeId);
    if (!pipe) return undefined;
    const stage = stageMetrics(doc);
    const geometry = computeGeometry(doc, stage.layoutOptions);
    const box = geometry.byId.get(pipeId);
    if (!box) return undefined;
    const layer = doc.layers.find((entry) => entry.id === box.layerId) ?? activeLayer(doc);
    const layerGeom = layer ? geometry.layerById.get(layer.id) : undefined;
    if (!layer || !layerGeom) return undefined;
    const maximized = isLayerWindowMaximized(layer);
    const follow = resolveLayerFollow(layer);
    const originX = maximized ? 0 : follow ? layerGeom.frame.x - camera.x : layerGeom.frame.x;
    const originY = maximized ? 0 : follow ? layerGeom.frame.y - camera.y : layerGeom.frame.y;
    const innerRect = projectNodeBoxToStage(box.inner, stage, originX, originY);
    const traits = resolvePipeTraits(doc, pipeId);
    const panelBox = computeEmbeddedSettingsBox(
      innerRect,
      traits.stripPosition,
      stage.stageRect,
    );
    return {
      box: panelBox,
      stripPosition: traits.stripPosition,
      flow: traits.flow,
    };
  }

  function stageMetrics(doc: LayoutDoc = currentDoc()): TuiStageMetrics {
    const base: TuiRenderOptions = {
      cols,
      rows,
      cellWidthPx,
      cellHeightPx,
      theme: resolvedThemeName(),
      density: resolvedDensityName(),
      systemDark,
    };
    if (host?.topInsetRows !== undefined) base.topInsetRows = host.topInsetRows;
    if (host?.bottomInsetRows !== undefined) base.bottomInsetRows = host.bottomInsetRows;
    return resolveTuiStage(doc, base);
  }

  function geometryNow(doc: LayoutDoc = currentDoc()) {
    return computeGeometry(doc, stageMetrics(doc).layoutOptions);
  }

  function canvasBoundsOf(doc: LayoutDoc = currentDoc()): CanvasBounds | null {
    const stage = stageMetrics(doc);
    const frames = [];
    for (const layer of doc.layers) {
      if (!isLayerLive(layer)) continue;
      frames.push(canvasFrameForLayer(layer, stage.viewportPx.width, stage.viewportPx.height));
    }
    return computeCanvasBounds(frames);
  }

  function clampCameraNow(): void {
    camera = clampCanvasCamera(camera, canvasBoundsOf(), stageMetrics().viewportPx);
  }

  function showToast(message: string, durationMs?: number): void {
    const duration = durationMs === undefined ? 2600 : Math.max(0, finiteOr(durationMs, 2600));
    toast = { message, expires: now() + duration };
  }

  function syncLayerSelection(doc: LayoutDoc = currentDoc()): void {
    const rows = buildLayerRows(doc, layersState, layersProviders());
    if (rows.length === 0) {
      layersState.selectedLayerId = null;
      layersState.selectedNodeId = null;
      return;
    }
    const existing = layersState.selectedLayerId
      ? rows.find((row) => row.rowId === layersState.selectedLayerId)
      : undefined;
    if (existing) {
      layersState.selectedNodeId = existing.nodeId;
      return;
    }
    const active = rows.find((row) => row.kind === "layer" && row.active) ?? rows[0]!;
    layersState.selectedLayerId = active.rowId;
    layersState.selectedNodeId = active.nodeId;
  }

  function syncTransientAfterDocChange(): void {
    const doc = currentDoc();
    if (pickedNodeId && !doc.nodes[pickedNodeId]) pickedNodeId = null;
    if (modTargetId && !doc.nodes[modTargetId]) modTargetId = null;
    if (settingsState.pipeId && !getPipe(doc, settingsState.pipeId)) {
      settingsState.pipeId = activePipeIdOf(doc);
      settingsState.selectedIndex = 0;
    }
    if (settingsState.open && !settingsState.pipeId) settingsState.open = false;
    if (layersState.open) syncLayerSelection(doc);
    clampCameraNow();
    clampScrollState(doc);
  }

  function historyProvider(): SettingsHistoryProvider {
    if (host?.history) return host.history;
    return {
      entries: () =>
        internalHistory.entries.map((entry, index) => ({
          index,
          label: entry.label ?? describeCommand(entry.command),
          current: index === internalHistory.entries.length - 1,
        })),
      canUndo: () => internalHistory.canUndo,
      canRedo: () => internalHistory.canRedo,
      undo: () => {
        if (internalHistory.undo()) syncTransientAfterDocChange();
      },
      redo: () => {
        if (internalHistory.redo()) syncTransientAfterDocChange();
      },
      jumpTo: (index: number) => {
        const target = Math.max(0, Math.min(internalHistory.entries.length, Math.trunc(index) + 1));
        while (internalHistory.entries.length > target && internalHistory.canUndo) internalHistory.undo();
        while (internalHistory.entries.length < target && internalHistory.canRedo) internalHistory.redo();
        syncTransientAfterDocChange();
      },
      get syncHidden(): boolean {
        return internalHistory.syncHidden;
      },
      setSyncHidden: (value: boolean) => {
        internalHistory.setSyncHidden(value);
      },
    };
  }

  function preferencesProvider(): SettingsPreferenceProvider {
    return {
      theme: themeOption,
      resolvedTheme: resolvedThemeName(),
      setTheme: (value) => setTheme(value),
      density: densityOption,
      resolvedDensity: resolvedDensityName(),
      setDensity: (value) => setDensity(value),
      locale: localeOption,
      resolvedLocale: host?.preferences?.resolvedLocale ?? i18n.locale,
      setLocale: (value) => setLocalePreference(value),
      onResetDefaults: () => resetDefaults(),
    };
  }

  function settingsProviders(): SettingsOverlayProviders {
    const shortcuts: SettingsShortcutProvider = host?.shortcuts ?? {
      list: () => [],
      rebind: () => {},
      resetAll: () => {},
      get modifierKey(): LayoutModifier {
        return modifierKey ?? "Alt";
      },
      setModifierKey: (mod: LayoutModifier) => {
        modifierKey = mod;
      },
    };
    const result: SettingsOverlayProviders = {
      history: historyProvider(),
      preferences: preferencesProvider(),
      shortcuts,
    };
    if (host?.serialization) result.serialization = host.serialization;
    return result;
  }

  function layersProviders(): LayersOverlayProviders {
    const result: LayersOverlayProviders = { moveLinkedLayers };
    if (historyProvider().syncHidden) result.syncHidden = true;
    return result;
  }

  function commit(commands: readonly LayoutCommand[], label?: string): boolean {
    if (commands.length === 0) return false;
    const before = currentDoc();
    const text = label ?? describeCommand(commands[0]!);
    let changed = internalHistory.applyBatch(commands, text);
    let nextDoc = internalHistory.doc;
    if (host?.onDispatch) {
      const returned = host.onDispatch(commands);
      if (returned && returned !== nextDoc) {
        internalHistory.reset(returned);
        nextDoc = returned;
        changed = true;
      }
    }
    if (!changed && nextDoc === before) return false;
    syncTransientAfterDocChange();
    return true;
  }

  function setTheme(value: TuiThemeName | "auto"): void {
    themeOption = value;
    host?.preferences?.setTheme(value);
  }

  function setDensity(value: TuiDensityName | "auto"): void {
    densityOption = value;
    host?.preferences?.setDensity(value);
  }

  function setLocalePreference(value: string): void {
    localeOption = value;
    host?.preferences?.setLocale?.(value);
    if (value !== "auto") {
      try {
        i18n.setLocale(value);
      } catch {
        // Keep current locale when malformed.
      }
    }
  }

  function resetDefaults(): void {
    if (host?.preferences?.onResetDefaults) {
      host.preferences.onResetDefaults();
      return;
    }
    commit([{ type: "resetLayout", doc: createLayout() }], "resetLayout");
  }

  function setShowHiddenValue(value: boolean): void {
    showHidden = value;
    settingsState.showHidden = value;
    settingsState.tabsTreeReady = false;
    settingsState.layersTreeReady = false;
    layersState.showHidden = value;
    if (value && layersState.open) {
      const all = collectStackIdsForExpansion(currentDoc(), true);
      layersState.expandedStacks = new Set([
        ...layersState.expandedStacks,
        ...all,
      ]);
      layersState.expandedIds = new Set([
        ...layersState.expandedIds,
        ...all,
      ]);
    }
  }

  function setInputExclusive(value: boolean): void {
    inputExclusive = Boolean(value);
  }

  function toggleInputExclusive(): boolean {
    inputExclusive = !inputExclusive;
    return inputExclusive;
  }

  function activePaneIdOf(doc: LayoutDoc = currentDoc()): NodeId | null {
    return activeLayer(doc)?.activePaneId ?? null;
  }

  function activePipeIdOf(doc: LayoutDoc = currentDoc()): NodeId | null {
    return activePipeOf(doc)?.id ?? activeLayer(doc)?.rootId ?? null;
  }

  function addPaneToPipe(pipeId: NodeId | null): boolean {
    const doc = currentDoc();
    if (!pipeId) return false;
    const pipe = getPipe(doc, pipeId);
    if (!pipe) return false;
    const paneType = resolvePipeTraits(doc, pipe.id).newPaneType;
    const pane = createPane({
      id: nextUniqueNodeId(doc, "p"),
      title: `${paneType} · pane`,
      paneType,
    });
    return commit(
      [
        { type: "insertPane", pane, parentId: pipe.id, index: pipe.children.length },
        { type: "focusPane", paneId: pane.id },
      ],
      `insertPane ${pane.id}`,
    );
  }

  function addPaneAtActive(): boolean {
    const doc = currentDoc();
    const plan = planPaneInsertion(doc, { activePaneId: activePaneIdOf(doc) });
    if (!plan) return false;
    const paneType = resolvePipeTraits(doc, plan.traitPipeId).newPaneType;
    const pane = createPane({
      id: nextUniqueNodeId(doc, "p"),
      title: `${paneType} · pane`,
      paneType,
    });
    return commit(insertionCommands(plan, pane), `insertPane ${pane.id}`);
  }

  function closePaneById(paneId: NodeId | null): boolean {
    const doc = currentDoc();
    if (!paneId) return false;
    const pane = doc.nodes[paneId];
    if (!pane || pane.kind !== "pane") return false;
    if (!resolvePaneCloseable(pane)) {
      showToast("Pane is protected (closeable: false)");
      return false;
    }
    return commit([{ type: "removePane", paneId }], `removePane ${paneId}`);
  }

  function focusPaneById(paneId: NodeId | null): boolean {
    if (!paneId) return false;
    const doc = currentDoc();
    const pane = doc.nodes[paneId];
    if (!pane || pane.kind !== "pane") return false;
    return commit([{ type: "focusPane", paneId }], `focusPane ${paneId}`);
  }

  function focusLayerById(layerId: LayerId): boolean {
    return commit([{ type: "focusLayer", layerId }], `focusLayer ${layerId}`);
  }

  function focusFirstPaneOf(nodeId: NodeId | null): boolean {
    if (!nodeId) return false;
    const doc = currentDoc();
    const node = doc.nodes[nodeId];
    if (!node) return false;
    if (node.kind === "pane") return focusPaneById(node.id);
    return focusPaneById(firstPaneInSubtree(doc, node.id));
  }

  function togglePipeFlow(pipeId: NodeId | null): boolean {
    const doc = currentDoc();
    if (!pipeId) return false;
    const pipe = getPipe(doc, pipeId);
    if (!pipe) return false;
    const current = resolvePipeTraits(doc, pipe.id).flow;
    const next = current === "tabs" ? "scroll" : "tabs";
    return commit(
      [{ type: "setPipeTraits", pipeId: pipe.id, patches: [{ trait: "flow", value: next }] }],
      `setPipeFlow ${pipe.id} ${next}`,
    );
  }

  function cycleStripPosition(pipeId: NodeId | null): boolean {
    const doc = currentDoc();
    if (!pipeId) return false;
    const pipe = getPipe(doc, pipeId);
    if (!pipe) return false;
    const current = resolvePipeTraits(doc, pipe.id).stripPosition;
    const next = cycleValue<StripPosition>(STRIP_POSITION_OPTIONS, current, 1);
    return commit(
      [{ type: "setPipeTraits", pipeId: pipe.id, patches: [{ trait: "stripPosition", value: next }] }],
      `setPipeStripPosition ${pipe.id} ${next}`,
    );
  }

  function groupActivePane(): boolean {
    const doc = currentDoc();
    const active = activePaneIdOf(doc);
    if (!active) return false;
    const pos = findNodePosition(doc, active);
    if (!pos) return false;
    const parent = getPipe(doc, pos.parentId);
    if (!parent) return false;
    if (!resolvePipeUngroupable(parent)) {
      showToast("Group is protected (ungroupable: false)");
      return false;
    }
    let partner: NodeId | null = null;
    for (let index = pos.index + 1; index < parent.children.length; index += 1) {
      const node = doc.nodes[parent.children[index]!];
      if (node?.kind === "pane") {
        partner = node.id;
        break;
      }
    }
    if (!partner) {
      for (let index = pos.index - 1; index >= 0; index -= 1) {
        const node = doc.nodes[parent.children[index]!];
        if (node?.kind === "pane") {
          partner = node.id;
          break;
        }
      }
    }
    const pipeId = nextUniqueNodeId(doc, "group");
    const newPipe = createPipe({
      id: pipeId,
      flowAxis: parent.flowAxis === "x" ? "y" : "x",
      label: nextPipeLabel(doc.nodes),
      children: [],
    });
    const command: LayoutCommand =
      partner !== null
        ? {
            type: "groupPanes",
            paneIds: [active, partner],
            pipe: newPipe,
            parentId: parent.id,
            index: pos.index,
            anchorPaneId: active,
          }
        : {
            type: "wrapPane",
            paneId: active,
            pipe: newPipe,
            parentId: parent.id,
            index: pos.index,
          };
    const reason = validateCommand(doc, command);
    if (reason !== null) {
      showToast(reason);
      return false;
    }
    return commit([command], partner ? `groupPanes ${active}` : `wrapPane ${active}`);
  }

  function dissolveActivePipe(): boolean {
    const doc = currentDoc();
    const active = activePaneIdOf(doc);
    if (!active) return false;
    const pipe = parentPipeOf(doc, active);
    if (!pipe || isRootPipe(doc, pipe.id)) return false;
    if (!resolvePipeUngroupable(pipe)) {
      showToast("Group is protected (ungroupable: false)");
      return false;
    }
    const command: LayoutCommand = { type: "dissolvePipe", pipeId: pipe.id };
    const reason = validateCommand(doc, command);
    if (reason !== null) {
      showToast(reason);
      return false;
    }
    return commit([command], `dissolvePipe ${pipe.id}`);
  }

  function undoAction(redo: boolean): boolean {
    const provider = historyProvider();
    if (redo) {
      if (!provider.canRedo()) return false;
      provider.redo();
    } else {
      if (!provider.canUndo()) return false;
      provider.undo();
    }
    syncTransientAfterDocChange();
    return true;
  }

  function normalizeTabId(tabId: string | undefined): SettingsTabId {
    switch (tabId) {
      case "layers": return "layers";
      case "preferences":
      case "fields": return "preferences";
      case "history": return "history";
      case "keys":
      case "shortcuts": return "keys";
      case "import":
      case "json": return "import";
      case "tabs":
      default: return "tabs";
    }
  }

  function openPipeSettings(pipeId: NodeId, tabId?: string): boolean {
    const doc = currentDoc();
    const pipe = getPipe(doc, pipeId);
    if (!pipe) return false;
    settingsState.open = true;
    settingsState.pipeId = pipe.id;
    const requested = normalizeTabId(tabId);
    settingsState.activeTab = availableSettingsTabs(doc, pipe.id).some(
      (tab) => tab.id === requested,
    )
      ? requested
      : "tabs";
    settingsState.selectedIndex = 0;
    settingsState.scrollTop = 0;
    settingsState.showHidden = showHidden;
    settingsState.editingField = null;
    settingsState.capturingShortcutId = null;
    settingsState.importError = null;
    settingsState.tabsExpanded = new Set<string>();
    settingsState.layersExpanded = new Set<string>();
    settingsState.tabsTreeReady = false;
    settingsState.layersTreeReady = false;
    settingsState.tabsPageLimit = 60;
    settingsState.layersPageLimit = 60;
    settingsState.tabsSearch = "";
    settingsState.layersSearch = "";
    layersState.open = false;
    layersState.renamingLayerId = null;
    layersState.searchEditing = false;
    helpState.open = false;
    return true;
  }

  function closePipeSettings(): void {
    settingsState.open = false;
    settingsState.editingField = null;
    settingsEditSelected = false;
    settingsState.capturingShortcutId = null;
  }

  function openLayers(): void {
    const doc = currentDoc();
    layersState.open = true;
    layersState.showHidden = showHidden;
    layersState.renamingLayerId = null;
    layersState.searchEditing = false;
    const expandedStacks = collectStackIdsForExpansion(doc, layersState.showHidden);
    layersState.expandedStacks = expandedStacks;
    const expandedIds = new Set<string>(expandedStacks);
    for (const layer of doc.layers) {
      const root = doc.nodes[layer.rootId];
      if (root?.kind === "stack") expandedIds.add(layer.id);
    }
    layersState.expandedIds = expandedIds;
    settingsState.open = false;
    settingsState.editingField = null;
    helpState.open = false;
    syncLayerSelection(doc);
  }

  function closeLayers(): void {
    layersState.open = false;
    layersState.renamingLayerId = null;
    layersState.renameBuffer = "";
    layersState.searchEditing = false;
  }

  function toggleLayers(): void {
    if (layersState.open) closeLayers();
    else openLayers();
  }

  function openHelp(): void {
    helpState.open = true;
    helpState.scrollTop = 0;
    settingsState.open = false;
    layersState.open = false;
  }

  function closeHelp(): void {
    helpState.open = false;
  }

  function toggleHelp(): void {
    if (helpState.open) closeHelp();
    else openHelp();
  }

  function fillPreviewDoc(doc: LayoutDoc): LayoutDoc {
    if (fillMode === "none") return doc;
    const stage = stageMetrics(doc);
    if (fillMode === "fill") {
      const active = activePaneIdOf(doc);
      if (!active) return doc;
      const box = geometryNow(doc).byId.get(active);
      if (!box?.parentId) return doc;
      return applyCommands(doc, [{ type: "setNodeSize", nodeId: active, size: "fill" }], stage.commandBounds).doc;
    }
    const target = activePipeIdOf(doc);
    if (!target) return doc;
    const geometry = geometryNow(doc);
    const box = geometry.byId.get(target);
    if (!box?.parentId) return doc;
    const sizes: Array<{ nodeId: NodeId; size?: number; crossSize?: number }> = [];
    const visit = (nodeId: NodeId): void => {
      const current = geometry.byId.get(nodeId);
      const node = doc.nodes[nodeId];
      if (!current || !node) return;
      if (node.kind === "pipe") for (const childId of node.children) visit(childId);
      const parent = current.parentId ? doc.nodes[current.parentId] : null;
      if (parent && parent.kind === "pipe") {
        const axis = parent.flowAxis;
        const width = Math.round(current.width);
        const height = Math.round(current.height);
        sizes.push({
          nodeId,
          ...(axis === "x" ? { size: width, crossSize: height } : { size: height, crossSize: width }),
        });
      }
    };
    visit(target);
    if (sizes.length === 0) return doc;
    return applyCommands(doc, [{ type: "resizeNodes", sizes }], stage.commandBounds).doc;
  }

  function resizeCrosshairNodeIds(doc: LayoutDoc): NodeId[] {
    const ids: NodeId[] = [];
    const addNode = (nodeId: NodeId | undefined): void => {
      if (!nodeId) return;
      let target = nodeId;
      const node = doc.nodes[target];
      if (node && node.kind !== "pane") {
        target = firstPaneInSubtree(doc, target) ?? target;
      }
      if (doc.nodes[target]?.kind === "pane" && !ids.includes(target)) ids.push(target);
    };
    if (activeDrag && (activeDrag.kind === "resize" || activeDrag.kind === "mod-resize")) {
      addNode(activeDrag.nodeId);
      if (activeDrag.kind === "resize" && activeDrag.mode === "split" && activeDrag.nextNodeId) {
        addNode(activeDrag.nextNodeId);
      }
    } else if (resizeFlash) {
      if (now() <= resizeFlash.expires) addNode(resizeFlash.nodeId);
      else resizeFlash = null;
    }
    return ids;
  }

  function render(): TuiFrame {
    const doc = currentDoc();
    clampScrollState(doc);
    const stage = stageMetrics(doc);
    let renderDoc = doc;
    if (activeDrag && activeDrag.kind !== "pane" && activeDrag.kind !== "alt-middle") {
      if (activeDrag.previewCommands.length > 0) {
        const res = applyCommands(doc, activeDrag.previewCommands, stage.commandBounds);
        if (res.applied.length > 0) renderDoc = res.doc;
      }
    } else if (activeDrag && activeDrag.kind === "alt-middle" && activeDrag.mode === "layers") {
      if (activeDrag.previewCommands.length > 0) {
        const res = applyCommands(doc, activeDrag.previewCommands, stage.commandBounds);
        if (res.applied.length > 0) renderDoc = res.doc;
      }
    } else if (!activeDrag) {
      renderDoc = fillPreviewDoc(doc);
    }

    const theme = currentTheme();
    const renderOptions: TuiRenderOptions = {
      cols,
      rows,
      cellWidthPx,
      cellHeightPx,
      theme: resolvedThemeName(),
      systemDark,
      density: resolvedDensityName(),
      camera,
      scrollOffsets,
      paneScrollOffsets,
      settingsPipeId: settingsState.open ? settingsState.pipeId : null,
      resizeCrosshair: resizeCrosshairNodeIds(doc),
      inputExclusive,
      showHidden,
      modTargetId,
      dropIndicator,
      pickedNodeId,
      dragPreview,
      i18n,
      ...(hooks ? { hooks } : {}),
    };
    if (host?.topInsetRows !== undefined) renderOptions.topInsetRows = host.topInsetRows;
    if (host?.bottomInsetRows !== undefined) renderOptions.bottomInsetRows = host.bottomInsetRows;

    const result = renderLayoutToGrid(renderDoc, renderOptions);
    const hitMap = result.hitMap;
    const grid = result.grid;
    if (host?.renderTopBar && (host.topInsetRows ?? 0) > 0) {
      try {
        host.renderTopBar(grid, { x: 0, y: 0, width: cols, height: host.topInsetRows ?? 0 }, hitMap, theme);
      } catch {
        // Host chrome must not break rendering.
      }
    }
    if (host?.renderBottomBar && (host.bottomInsetRows ?? 0) > 0) {
      try {
        const h = host.bottomInsetRows ?? 0;
        host.renderBottomBar(grid, { x: 0, y: rows - h, width: cols, height: h }, hitMap, theme);
      } catch {
        // Host chrome must not break rendering.
      }
    }

    const active = activeLayer(doc);
    if (active && !active.detached && !active.window && active.visible !== false) {
      const root = getPipe(doc, active.rootId);
      if (root && root.children.length === 0) {
        renderEmptyHint(grid, result.stageRect, hitMap, theme, i18n, "Alt+T");
      }
    }
    if (helpState.open) {
      const shortcuts: readonly HelpShortcutEntry[] | undefined = host?.shortcuts?.list();
      helpState.scrollTop = clamp(
        Math.floor(helpState.scrollTop),
        0,
        helpOverlayMetrics(cols, rows, i18n, shortcuts).maxScroll,
      );
      renderHelpOverlay(grid, cols, rows, helpState, hitMap, theme, i18n, shortcuts);
    } else if (settingsState.open) {
      renderSettingsOverlay(
        grid,
        cols,
        rows,
        doc,
        settingsState,
        hitMap,
        theme,
        i18n,
        settingsProviders(),
        embeddedSettingsPanelNow(doc),
      );
    } else if (layersState.open) {
      renderLayersOverlay(
        grid,
        cols,
        rows,
        doc,
        layersState,
        hitMap,
        theme,
        i18n,
        layersProviders(),
        layersOptionsNow(doc),
      );
    }
    if (toast) {
      if (now() <= toast.expires) renderToast(grid, cols, rows, toast.message, theme);
      else toast = null;
    }
    const frame = grid.toFrame(previousGrid ?? undefined);
    // Preview renders inside pointer handling compute a frame for immediate
    // observation, but when no host onRender consumes it the next explicit
    // render() (e.g. the ANSI CLI's outer render) must still carry the dirty
    // rows. Only advance the diff baseline when the frame is delivered, or on
    // an explicit non-preview render.
    if (previewRenderDepth === 0 || host?.onRender) previousGrid = grid;
    result.frame = frame;
    lastRender = result;
    lastRenderDoc = doc;
    try {
      host?.onRender?.(frame);
    } catch {
      // Host observer must not break rendering.
    }
    return frame;
  }

  function ensureRender(): TuiRenderResult {
    if (!lastRender || lastRenderDoc !== currentDoc()) render();
    return lastRender!;
  }

  function targetPipeForHit(doc: LayoutDoc, hit: TuiHitTarget | null): Pipe | null {
    if (!hit) return null;
    if (hit.kind === "strip-drag" || hit.kind === "strip-settings" || hit.kind === "strip-add") {
      return getPipe(doc, hit.pipeId ?? hit.nodeId ?? null);
    }
    if (hit.kind === "strip-tab") {
      const node = hit.nodeId ? doc.nodes[hit.nodeId] : undefined;
      if (node?.kind === "pipe") return node;
      return hit.paneId ? parentPipeOf(doc, hit.paneId) : hit.pipeId ? getPipe(doc, hit.pipeId) : null;
    }
    if (hit.paneId) return parentPipeOf(doc, hit.paneId);
    if (hit.nodeId) return parentPipeOf(doc, hit.nodeId);
    return null;
  }

  function planPaneDrop(
    doc: LayoutDoc,
    sourceId: NodeId,
    hit: TuiHitTarget | null,
    col: number,
    row: number,
  ): PaneDropPlan | null {
    if (!hit) return null;
    const source = doc.nodes[sourceId];
    if (!source) return null;
    const targetNodeId = hit.nodeId ?? hit.paneId ?? hit.pipeId ?? null;
    if (!targetNodeId) return null;
    const targetNode = doc.nodes[targetNodeId];
    const targetPipe = targetNode?.kind === "pipe"
      ? targetNode
      : targetNode?.kind === "pane"
        ? parentPipeOf(doc, targetNode.id)
        : targetPipeForHit(doc, hit);
    if (!targetPipe) return null;
    const zone = dropZone(hit, col, row);
    const position = targetNode && targetNode.kind !== "stack" ? findNodePosition(doc, targetNodeId) : null;

    if (source.kind === "pipe") {
      let destParent = targetPipe;
      let index = targetPipe.children.length;
      if (position) {
        const parent = getPipe(doc, position.parentId);
        if (!parent) return null;
        destParent = parent;
        const after = zone === "right" || zone === "bottom";
        index = position.index + (after ? 1 : 0);
      }
      let command: LayoutCommand = { type: "movePipe", pipeId: sourceId, parentId: destParent.id, index };
      if (validateCommand(doc, command) !== null) {
        command = { type: "movePipe", pipeId: sourceId, parentId: destParent.id };
      }
      if (validateCommand(doc, command) !== null) return null;
      return {
        commands: [command],
        indicator: {
          kind: "insert",
          targetId: targetNodeId,
          parentId: destParent.id,
          index,
          axis: destParent.flowAxis,
          label: `Move ${nodeDisplayTitle(doc, sourceId)}`,
        },
      };
    }
    if (source.kind !== "pane" || targetNodeId === sourceId) return null;
    const sourceParent = parentPipeOf(doc, sourceId);

    const paneMove = (parent: Pipe, index: number): PaneDropPlan | null => {
      const command: LayoutCommand = { type: "movePane", paneId: sourceId, parentId: parent.id, index };
      if (validateCommand(doc, command) !== null) return null;
      return {
        commands: [command],
        indicator: {
          kind: "insert",
          targetId: parent.id,
          parentId: parent.id,
          index,
          axis: parent.flowAxis,
          label: `Move ${nodeDisplayTitle(doc, sourceId)}`,
        },
      };
    };

    const wrapPane = (parent: Pipe, index: number): PaneDropPlan | null => {
      const pipe = createPipe({
        id: nextUniqueNodeId(doc, "group"),
        flowAxis: parent.flowAxis === "x" ? "y" : "x",
        label: nextPipeLabel(doc.nodes),
        children: [],
      });
      const command: LayoutCommand = {
        type: "wrapPane",
        paneId: sourceId,
        pipe,
        parentId: parent.id,
        index,
      };
      if (validateCommand(doc, command) !== null) return null;
      return {
        commands: [command],
        indicator: {
          kind: "wrap",
          targetId: sourceId,
          parentId: parent.id,
          index,
          axis: parent.flowAxis,
          label: `Wrap ${nodeDisplayTitle(doc, sourceId)}`,
        },
      };
    };

    if (targetNode?.kind === "pipe") {
      const axis = targetNode.flowAxis;
      const edge =
        axis === "x"
          ? zone === "left" ? 0 : zone === "right" ? targetNode.children.length : -1
          : zone === "top" ? 0 : zone === "bottom" ? targetNode.children.length : -1;
      const index = edge >= 0 ? edge : targetNode.children.length;
      return paneMove(targetNode, index) ?? wrapPane(targetNode, index);
    }
    if (targetNode?.kind !== "pane" || !position) return null;
    const targetParent = parentPipeOf(doc, targetNode.id);
    if (!targetParent) return null;
    const flowAxis = targetParent.flowAxis;
    const alongEdge = flowAxis === "x" ? zone === "left" || zone === "right" : zone === "top" || zone === "bottom";
    const after = flowAxis === "x" ? zone === "right" || zone === "bottom" : zone === "bottom" || zone === "right";
    const edgeIndex = position.index + (after ? 1 : 0);

    if (zone === "center") {
      const groupPipe = createPipe({
        id: nextUniqueNodeId(doc, "group"),
        flowAxis: targetParent.flowAxis === "x" ? "y" : "x",
        label: nextPipeLabel(doc.nodes),
        children: [],
      });
      const groupCommand: LayoutCommand = {
        type: "groupPanes",
        paneIds: [sourceId, targetNode.id],
        pipe: groupPipe,
        parentId: targetParent.id,
        index: position.index,
        anchorPaneId: targetNode.id,
      };
      if (validateCommand(doc, groupCommand) === null) {
        return {
          commands: [groupCommand],
          indicator: {
            kind: "group",
            targetId: targetNode.id,
            parentId: targetParent.id,
            index: position.index,
            axis: flowAxis,
            label: `Group ${nodeDisplayTitle(doc, sourceId)}`,
          },
        };
      }
      return paneMove(targetParent, targetParent.children.length);
    }
    if (alongEdge) return paneMove(targetParent, edgeIndex);
    return wrapPane(targetParent, edgeIndex) ?? (sourceParent?.id === targetParent.id ? paneMove(targetParent, edgeIndex) : null);
  }

  function beginDrag(kind: DragKind, down: PointerDownState, event: TuiPointerEvent, hit: TuiHitTarget): boolean {
    const doc = currentDoc();
    if (kind === "pane") {
      const nodeId = down.dragSourceId ?? hit.nodeId ?? hit.paneId ?? null;
      if (!nodeId || !doc.nodes[nodeId]) return false;
      activeDrag = {
        kind: "pane",
        startCol: down.col,
        startRow: down.row,
        moved: false,
        sourceId: nodeId,
        label: nodeDisplayTitle(doc, nodeId),
        plan: null,
      };
      dragPreview = { col: event.col, row: event.row, label: nodeDisplayTitle(doc, nodeId) };
      return true;
    }
    if (kind === "resize") {
      const nodeId = hit.nodeId;
      if (!nodeId) return false;
      const pos = findNodePosition(doc, nodeId);
      const parent = pos ? getPipe(doc, pos.parentId) : null;
      const geometry = geometryNow(doc);
      const box = geometry.byId.get(nodeId);
      if (!pos || !parent || !box) return false;
      const field = hit.kind === "splitter-cross" ? "crossSize" : "size";
      const axis: Axis = field === "crossSize" ? (parent.flowAxis === "x" ? "y" : "x") : parent.flowAxis;
      const trailing = field === "crossSize" ? true : hit.meta?.trailing === true;
      const index = parent.children.indexOf(nodeId);
      const nextId = !trailing && index >= 0 ? parent.children[index + 1] : undefined;
      const nextBox = nextId ? geometry.byId.get(nextId) : undefined;
      const startExtent = axis === "x" ? box.width : box.height;
      const nextStartExtent = nextBox ? (axis === "x" ? nextBox.width : nextBox.height) : 0;
      const mode =
        trailing || field === "crossSize" ? "push" : resolveResizeMode(doc, parent.id);
      activeDrag = {
        kind: "resize",
        startCol: down.col,
        startRow: down.row,
        moved: false,
        nodeId,
        parentId: parent.id,
        axis,
        field,
        trailing,
        mode,
        startExtent,
        ...(nextId ? { nextNodeId: nextId } : {}),
        nextStartExtent,
        previewCommands: [],
      };
      dragPreview = null;
      return true;
    }
    if (kind === "mod-resize") {
      const nodeId = down.dragSourceId ?? hit.nodeId ?? hit.paneId ?? null;
      if (!nodeId) return false;
      const node = doc.nodes[nodeId];
      const pos = findNodePosition(doc, nodeId);
      const parent = pos ? getPipe(doc, pos.parentId) : null;
      const geometry = geometryNow(doc);
      const box = geometry.byId.get(nodeId);
      if (!node || !pos || !parent || !box) return false;
      activeDrag = {
        kind: "mod-resize",
        startCol: down.col,
        startRow: down.row,
        moved: false,
        nodeId,
        parentId: parent.id,
        startWidth: box.width,
        startHeight: box.height,
        previewCommands: [],
      };
      dragPreview = null;
      return true;
    }
    if (kind === "window-move") {
      const layerId = hit.layerId;
      if (!layerId) return false;
      const layer = getLayer(doc, layerId);
      if (!layer) return false;
      const win = resolveLayerWindow(layer);
      if (!win || win.state === "minimized" || win.state === "maximized") return false;
      activeDrag = {
        kind: "window-move",
        startCol: down.col,
        startRow: down.row,
        moved: false,
        layerId,
        startWorld: resolveLayerWorld(layer),
        previewCommands: [],
      };
      dragPreview = { col: event.col, row: event.row, label: `move window ${layerId}` };
      return true;
    }
    if (kind === "window-resize") {
      const layerId = hit.layerId;
      const action = hit.action;
      if (!layerId || (action !== "e" && action !== "s" && action !== "se")) return false;
      const layer = getLayer(doc, layerId);
      const win = layer ? resolveLayerWindow(layer) : null;
      if (!win || win.state === "minimized" || win.state === "maximized") return false;
      activeDrag = {
        kind: "window-resize",
        startCol: down.col,
        startRow: down.row,
        moved: false,
        layerId,
        handle: action,
        startWidth: win.width,
        startHeight: win.height,
        previewCommands: [],
      };
      dragPreview = null;
      return true;
    }
    if (kind === "alt-middle") {
      activeDrag = {
        kind: "alt-middle",
        startCol: down.col,
        startRow: down.row,
        moved: false,
        mode: moveLinkedLayers.size > 0 ? "layers" : "camera",
        startCamera: { ...camera },
        previewCommands: [],
      };
      return true;
    }
    return false;
  }

  function updateDrag(event: TuiPointerEvent): void {
    const drag = activeDrag;
    if (!drag) return;
    const stage = stageMetrics();
    const dc = event.col - drag.startCol;
    const dr = event.row - drag.startRow;
    if (!drag.moved) {
      if (dc === 0 && dr === 0) return;
      drag.moved = true;
    }
    if (drag.kind === "pane") {
      const hit = ensureRender().hitMap.hitTest(event.col, event.row);
      dragPreview = { col: event.col, row: event.row, label: drag.label };
      const plan = planPaneDrop(currentDoc(), drag.sourceId, hit, event.col, event.row);
      drag.plan = plan;
      dropIndicator = plan ? plan.indicator : null;
      return;
    }
    if (drag.kind === "resize") {
      const doc = currentDoc();
      const node = doc.nodes[drag.nodeId];
      if (!node) return;
      const deltaPx = drag.axis === "x" ? dc * stage.cellWidthPx : dr * stage.cellHeightPx;
      const bounds = stage.commandBounds;
      if (drag.field === "crossSize") {
        const geometry = geometryNow(doc);
        const parentBox = geometry.byId.get(drag.parentId);
        const parentCross = parentBox
          ? drag.axis === "x" ? parentBox.inner.width : parentBox.inner.height
          : Number.POSITIVE_INFINITY;
        const limits = nodeSizeLimits(node, drag.axis, bounds);
        const desired = Math.round(drag.startExtent + deltaPx);
        const size = Math.max(limits.min, Math.min(Math.min(limits.max, parentCross), desired));
        drag.previewSize = size;
        drag.previewCommands = [{ type: "resizeNodes", sizes: [{ nodeId: drag.nodeId, crossSize: size }] }];
        dragPreview = null;
        return;
      }
      if (drag.mode === "split" && drag.nextNodeId) {
        const nextNode = doc.nodes[drag.nextNodeId];
        if (!nextNode) return;
        const limitsA = nodeSizeLimits(node, drag.axis, bounds);
        const limitsB = nodeSizeLimits(nextNode, drag.axis, bounds);
        const total = drag.startExtent + drag.nextStartExtent;
        const desired = Math.round(drag.startExtent + deltaPx);
        const lo = Math.max(limitsA.min, total - limitsB.max);
        const hi = Math.min(limitsA.max, total - limitsB.min);
        let first = hi >= lo ? Math.min(hi, Math.max(lo, desired)) : clampNodeSize(node, drag.axis, desired, bounds);
        first = clampNodeSize(node, drag.axis, first, bounds);
        const second = clampNodeSize(nextNode, drag.axis, total - first, bounds);
        drag.previewSize = first;
        drag.previewCommands = [
          { type: "resizePair", firstId: drag.nodeId, firstSize: first, secondId: drag.nextNodeId, secondSize: second },
        ];
        dragPreview = null;
        return;
      }
      const size = clampNodeSize(node, drag.axis, Math.round(drag.startExtent + deltaPx), bounds);
      drag.previewSize = size;
      drag.previewCommands = [{ type: "resizeNode", nodeId: drag.nodeId, size }];
      dragPreview = null;
      return;
    }
    if (drag.kind === "mod-resize") {
      const doc = currentDoc();
      const node = doc.nodes[drag.nodeId];
      const parent = getPipe(doc, drag.parentId);
      if (!node || !parent) return;
      const geometry = geometryNow(doc);
      const parentBox = geometry.byId.get(parent.id);
      const bounds = stage.commandBounds;
      const widthDelta = dc * stage.cellWidthPx;
      const heightDelta = dr * stage.cellHeightPx;
      const flowAxis = parent.flowAxis;
      const crossAxis: Axis = flowAxis === "x" ? "y" : "x";
      const flowLimits = nodeSizeLimits(node, flowAxis, bounds);
      const crossLimits = nodeSizeLimits(node, crossAxis, bounds);
      const parentCross =
        parentBox && flowAxis === "x"
          ? parentBox.inner.height
          : parentBox?.inner.width ?? Number.POSITIVE_INFINITY;
      let desiredSize: number;
      let desiredCross: number;
      if (flowAxis === "x") {
        desiredSize = drag.startWidth + widthDelta;
        desiredCross = drag.startHeight + heightDelta;
      } else {
        desiredSize = drag.startHeight + heightDelta;
        desiredCross = drag.startWidth + widthDelta;
      }
      const size = Math.round(
        clamp(desiredSize, flowLimits.min, Math.min(flowLimits.max, flowLimits.max)),
      );
      const crossSize = Math.round(
        clamp(
          desiredCross,
          crossLimits.min,
          Math.min(crossLimits.max, parentCross),
        ),
      );
      drag.previewCommands = [
        { type: "resizeNodes", sizes: [{ nodeId: drag.nodeId, size, crossSize }] },
      ];
      dragPreview = null;
      return;
    }
    if (drag.kind === "window-move") {
      const layer = getLayer(currentDoc(), drag.layerId);
      if (!layer) return;
      const nextWorld = {
        x: drag.startWorld.x + Math.round(dc * stage.cellWidthPx),
        y: drag.startWorld.y + Math.round(dr * stage.cellHeightPx),
      };
      drag.previewCommands = [{ type: "setLayerWorld", layerId: drag.layerId, world: nextWorld }];
      dragPreview = { col: event.col, row: event.row, label: `world ${nextWorld.x},${nextWorld.y}` };
      return;
    }
    if (drag.kind === "window-resize") {
      const layer = getLayer(currentDoc(), drag.layerId);
      if (!layer) return;
      const win = resolveLayerWindow(layer);
      if (!win) return;
      const dx = Math.round(dc * stage.cellWidthPx);
      const dy = Math.round(dr * stage.cellHeightPx);
      const width = drag.handle === "e" || drag.handle === "se" ? Math.max(160, drag.startWidth + dx) : drag.startWidth;
      const height = drag.handle === "s" || drag.handle === "se" ? Math.max(120, drag.startHeight + dy) : drag.startHeight;
      drag.previewCommands = [
        {
          type: "setLayerWindow",
          layerId: drag.layerId,
          window: { width: Math.round(width), height: Math.round(height) },
        },
      ];
      dragPreview = null;
      return;
    }
    if (drag.kind === "alt-middle") {
      if (drag.mode === "camera") {
        const dx = dc * stage.cellWidthPx;
        const dy = dr * stage.cellHeightPx;
        camera = panCanvasCamera(camera, -dx, -dy, canvasBoundsOf(), stage.viewportPx);
        return;
      }
      const doc = currentDoc();
      const targets: MoveTarget[] = [...moveLinkedLayers]
        .filter((id) => getLayer(doc, id))
        .map((id) => ({ kind: "layer" as const, layerId: id }));
      if (targets.length === 0) return;
      const plan = planElementsMove(
        doc,
        targets,
        { dx: dc * stage.cellWidthPx, dy: dr * stage.cellHeightPx },
        { includeHidden: false },
      );
      drag.previewCommands = plan.commands;
      dragPreview = null;
    }
  }

  function finishDrag(commitDrag: boolean): boolean {
    const drag = activeDrag;
    activeDrag = null;
    dragPreview = null;
    dropIndicator = null;
    if (!drag) return false;
    if (!commitDrag) {
      clampCameraNow();
      return true;
    }
    if (drag.kind === "pane") {
      if (drag.moved && drag.plan) commit(drag.plan.commands, "drop-pane");
      return true;
    }
    if (drag.kind === "resize") {
      if (!drag.moved) return true;
      if (drag.field === "crossSize") {
        if (drag.previewSize !== undefined) {
          commit(
            [{ type: "resizeNodes", sizes: [{ nodeId: drag.nodeId, crossSize: Math.round(drag.previewSize) }] }],
            `resize-cross ${drag.nodeId}`,
          );
        }
        return true;
      }
      if (drag.mode === "split" && drag.nextNodeId && drag.previewCommands.length > 0) {
        commit(drag.previewCommands, `resizePair ${drag.nodeId}`);
        return true;
      }
      if (drag.previewSize !== undefined) {
        commit(
          [{ type: "resizeNodes", sizes: [{ nodeId: drag.nodeId, size: Math.round(drag.previewSize) }] }],
          `resizeNode ${drag.nodeId}`,
        );
      }
      return true;
    }
    if (drag.kind === "mod-resize") {
      if (drag.moved && drag.previewCommands.length > 0) {
        commit(drag.previewCommands, `resizeNode ${drag.nodeId}`);
      }
      return true;
    }
    if (drag.kind === "window-move") {
      if (drag.moved && drag.previewCommands.length > 0) commit(drag.previewCommands, `move-window ${drag.layerId}`);
      return true;
    }
    if (drag.kind === "window-resize") {
      if (drag.moved && drag.previewCommands.length > 0) commit(drag.previewCommands, `resize-window ${drag.layerId}`);
      return true;
    }
    if (drag.kind === "alt-middle") {
      if (drag.mode === "layers" && drag.moved && drag.previewCommands.length > 0) {
        commit(drag.previewCommands, "moveElements");
      }
      return true;
    }
    return true;
  }

  function nudgeSplitter(hit: TuiHitTarget, event: TuiPointerEvent): boolean {
    const doc = currentDoc();
    const nodeId = hit.nodeId;
    if (!nodeId) return false;
    const node = doc.nodes[nodeId];
    const pos = findNodePosition(doc, nodeId);
    const parent = pos ? getPipe(doc, pos.parentId) : null;
    if (!node || !parent) return false;
    const geometry = geometryNow(doc);
    const box = geometry.byId.get(nodeId);
    if (!box) return false;
    const bounds = stageMetrics(doc).commandBounds;
    const step = event.shift ? -60 : 60;
    if (hit.kind === "splitter-cross") {
      const axis: Axis = parent.flowAxis === "x" ? "y" : "x";
      const current = axis === "x" ? box.width : box.height;
      const limits = nodeSizeLimits(node, axis, bounds);
      const parentBox = geometry.byId.get(parent.id);
      const parentCross = parentBox
        ? axis === "x" ? parentBox.inner.width : parentBox.inner.height
        : Number.POSITIVE_INFINITY;
      const desired = Math.round(Math.max(limits.min, Math.min(Math.min(limits.max, parentCross), current + step)));
      const command: LayoutCommand = { type: "resizeNodes", sizes: [{ nodeId, crossSize: desired }] };
      if (validateCommand(doc, command) !== null) return false;
      const changed = commit([command], `resize-cross ${nodeId}`);
      if (changed) {
        resizeFlash = {
          nodeId: doc.nodes[nodeId]?.kind === "pane" ? nodeId : firstPaneInSubtree(doc, nodeId) ?? nodeId,
          expires: now() + 1500,
        };
      }
      return changed;
    }
    const axis = parent.flowAxis;
    const current = axis === "x" ? box.width : box.height;
    const limits = nodeSizeLimits(node, axis, bounds);
    const desired = Math.round(Math.max(limits.min, Math.min(limits.max, current + step)));
    const command: LayoutCommand = { type: "resizeNode", nodeId, size: desired };
    if (validateCommand(doc, command) !== null) return false;
    const changed = commit([command], `resizeNode ${nodeId}`);
    if (changed) {
      resizeFlash = {
        nodeId: doc.nodes[nodeId]?.kind === "pane" ? nodeId : firstPaneInSubtree(doc, nodeId) ?? nodeId,
        expires: now() + 1500,
      };
    }
    return changed;
  }

  function flashResizeForCommands(doc: LayoutDoc, commands: readonly LayoutCommand[]): void {
    let nodeId: NodeId | null = null;
    for (const command of commands) {
      if (command.type === "resizeNode") {
        nodeId = command.nodeId;
        break;
      }
      if (command.type === "resizeNodes") {
        nodeId = command.sizes[0]?.nodeId ?? null;
        if (nodeId) break;
      }
      if (command.type === "resizePair") {
        nodeId = command.firstId;
        break;
      }
    }
    if (!nodeId) return;
    const target = doc.nodes[nodeId]?.kind === "pane"
      ? nodeId
      : firstPaneInSubtree(doc, nodeId) ?? nodeId;
    resizeFlash = { nodeId: target, expires: now() + 1500 };
  }

  function doubleClickSplitter(hit: TuiHitTarget): boolean {
    if (hit.kind !== "splitter-flow") return false;
    const doc = currentDoc();
    const nodeId = hit.nodeId;
    if (!nodeId) return false;
    const node = doc.nodes[nodeId];
    const pos = findNodePosition(doc, nodeId);
    const parent = pos ? getPipe(doc, pos.parentId) : null;
    if (!node || !parent) return false;
    const geometry = geometryNow(doc);
    const parentBox = geometry.byId.get(parent.id);
    if (!parentBox) return false;
    const axis = parent.flowAxis;
    const innerExtent = axis === "x" ? parentBox.inner.width : parentBox.inner.height;
    const container = { width: parentBox.inner.width, height: parentBox.inner.height };
    const cap = resolveMaxLengthPx(
      resolvePipeTraits(doc, parent.id).maxLength,
      innerExtent,
      geometry.options,
      container,
    );
    const targetSize = Math.round(Number.isFinite(cap) && cap > 0 ? cap : Math.max(1, innerExtent));
    const atCap = typeof node.size === "number" && Math.abs(node.size - targetSize) <= 1;
    return commit(
      [{ type: "setNodeSize", nodeId, size: atCap ? "fit" : targetSize }],
      `double-click-size ${nodeId}`,
    );
  }

  function handlePaneClick(hit: TuiHitTarget, event: TuiPointerEvent): boolean {
    const doc = currentDoc();
    switch (hit.kind) {
      case "pane-body":
      case "pane-title":
        return focusPaneById(hit.paneId ?? hit.nodeId ?? null);
      case "pane-close":
        if (event.button === "middle" || event.button === "right") return true;
        return closePaneById(hit.paneId ?? hit.nodeId ?? null);
      case "pane-window-action": {
        const layerId = hit.layerId;
        const action = hit.action;
        if (!layerId || !action) return false;
        if (hooks?.onPaneWindowAction) {
          hooks.onPaneWindowAction(layerId, action as "minimize" | "maximize" | "dock" | "close");
          return true;
        }
        const layer = getLayer(doc, layerId);
        if (!layer) return false;
        if (action === "minimize") {
          return commit([{ type: "setLayerWindowState", layerId, state: "minimized" }], `minimize ${layerId}`);
        }
        if (action === "maximize") {
          return commit(
            [{ type: "setLayerWindowState", layerId, state: isLayerWindowMaximized(layer) ? "normal" : "maximized" }],
            `maximize ${layerId}`,
          );
        }
        if (action === "dock") {
          return commit([{ type: "setLayerWindow", layerId, window: null }], `dock ${layerId}`);
        }
        if (action === "close") {
          const command: LayoutCommand = { type: "removeLayer", layerId };
          if (validateCommand(doc, command) !== null) return false;
          return commit([command], `close-window ${layerId}`);
        }
        return false;
      }
      case "strip-tab": {
        const nodeId = hit.nodeId ?? null;
        if (event.button === "middle") {
          if (!nodeId) return false;
          const node = doc.nodes[nodeId];
          if (!node) return false;
          if (node.kind === "pane") return closePaneById(node.id);
          if (node.kind === "pipe") {
            if (isRootPipe(doc, node.id) || !resolvePipeUngroupable(node)) return false;
            return commit([{ type: "removePipe", pipeId: node.id }], `removePipe ${node.id}`);
          }
          return false;
        }
        return focusFirstPaneOf(nodeId);
      }
      case "strip-tab-close": {
        const nodeId = hit.nodeId ?? null;
        if (!nodeId) return false;
        const node = doc.nodes[nodeId];
        if (!node) return false;
        if (node.kind === "pane") return closePaneById(node.id);
        if (node.kind === "pipe") {
          if (isRootPipe(doc, node.id) || !resolvePipeUngroupable(node)) return false;
          return commit([{ type: "removePipe", pipeId: node.id }], `removePipe ${node.id}`);
        }
        return false;
      }
      case "strip-settings": {
        const pipeId = hit.pipeId ?? hit.nodeId ?? null;
        if (!pipeId) return false;
        hooks?.onOpenSettings?.(pipeId, "tabs");
        return openPipeSettings(pipeId, "tabs");
      }
      case "strip-add": {
        const pipeId = hit.pipeId ?? hit.nodeId ?? null;
        if (!pipeId) return false;
        hooks?.onNewPane?.(pipeId);
        return addPaneToPipe(pipeId);
      }
      case "strip-drag": {
        const layerId = hit.layerId;
        if (!layerId) return false;
        const layer = getLayer(doc, layerId);
        if (!layer || !isLayerInteractive(layer)) return false;
        return focusLayerById(layerId);
      }
      case "dock-restore": {
        const layerId = hit.layerId;
        if (!layerId) return false;
        const commands: LayoutCommand[] = [{ type: "setLayerWindowState", layerId, state: "normal" }];
        if (validateCommand(doc, { type: "focusLayer", layerId }) !== null) {
          // focusLayer validates the pre-restore minimized state; check by
          // applying the restore first on a scratch doc instead of guessing.
          const restored = applyCommands(doc, commands, stageMetrics(doc).commandBounds).doc;
          if (validateCommand(restored, { type: "focusLayer", layerId }) === null) {
            commands.push({ type: "focusLayer", layerId });
          }
        } else {
          commands.push({ type: "focusLayer", layerId });
        }
        const changed = commit(commands, `restoreWindow ${layerId}`);
        revealLayer(layerId);
        return changed;
      }
      case "empty-canvas":
        return addPaneAtActive();
      case "splitter-flow":
      case "splitter-cross":
        return capabilities.pointer === "click" ? nudgeSplitter(hit, event) : false;
      case "overlay":
        return hit.action === "emptyHintAdd" ? addPaneAtActive() : false;
      case "window-resize":
        return false;
      default:
        return false;
    }
  }

  function handlePickDrop(sourceId: NodeId, hit: TuiHitTarget, event: TuiPointerEvent): boolean {
    const doc = currentDoc();
    if (!doc.nodes[sourceId]) {
      pickedNodeId = null;
      return false;
    }
    const plan = planPaneDrop(doc, sourceId, hit, event.col, event.row);
    pickedNodeId = null;
    if (!plan) return false;
    return commit(plan.commands, "pick-drop");
  }

  function pickActiveNode(): boolean {
    const active = activePaneIdOf(currentDoc());
    if (!active) return false;
    pickedNodeId = pickedNodeId === active ? null : active;
    return true;
  }

  function handlePointerClick(event: TuiPointerEvent): boolean {
    if (settingsState.open || layersState.open || helpState.open) {
      const hit = ensureRender().hitMap.hitTest(event.col, event.row);
      return handleOverlayClick(hit, event);
    }
    if (capabilities.pointer === "none") return false;
    if (resolveInputPriority(currentDoc()).gestures[0] !== "layout") return false;
    const hit = ensureRender().hitMap.hitTest(event.col, event.row);
    if (!hit) return false;
    if (event.button === "right") {
      const id = hit.nodeId ?? hit.paneId ?? null;
      if (id) {
        pickedNodeId = pickedNodeId === id ? null : id;
        return true;
      }
      return false;
    }
    if (event.button === "middle") return handlePaneClick(hit, event);
    if (pickedNodeId) {
      if (hit.kind === "empty-canvas") {
        pickedNodeId = null;
        return true;
      }
      if (
        hit.kind === "pane-body" ||
        hit.kind === "pane-title" ||
        hit.kind === "strip-tab" ||
        hit.kind === "strip-drag" ||
        hit.kind === "strip-settings" ||
        hit.kind === "strip-add"
      ) {
        return handlePickDrop(pickedNodeId, hit, event);
      }
      pickedNodeId = null;
      return true;
    }
    return handlePaneClick(hit, event);
  }

  function handleDoubleClick(event: TuiPointerEvent): boolean {
    if (settingsState.open || layersState.open || helpState.open) {
      const hit = ensureRender().hitMap.hitTest(event.col, event.row);
      if (layersState.open && hit?.kind === "overlay" && hit.action === "layersSelect") {
        const rowId = typeof hit.meta?.rowId === "string" ? hit.meta.rowId : null;
        if (rowId) {
          layersState.selectedLayerId = rowId;
          const row = buildLayerRows(currentDoc(), layersState, layersProviders()).find((entry) => entry.rowId === rowId);
          if (row) {
            layersState.selectedNodeId = row.nodeId;
            layersState.renamingLayerId = row.rowId;
            layersState.renameBuffer = row.name;
            return true;
          }
        }
      }
      return false;
    }
    if (capabilities.pointer !== "full") return false;
    if (resolveInputPriority(currentDoc()).gestures[0] !== "layout") return false;
    const hit = ensureRender().hitMap.hitTest(event.col, event.row);
    if (!hit) return false;
    if (hit.kind === "splitter-flow") return doubleClickSplitter(hit);
    if (hit.kind === "pane-title") {
      const paneId = hit.paneId ?? hit.nodeId ?? null;
      if (!paneId) return false;
      const pane = currentDoc().nodes[paneId];
      if (!pane || pane.kind !== "pane") return false;
      const next = pane.size === "fill" ? "fit" : "fill";
      return commit([{ type: "setNodeSize", nodeId: paneId, size: next }], `title-double-click ${paneId}`);
    }
    if (hit.kind === "pane-body") return focusPaneById(hit.paneId ?? hit.nodeId ?? null);
    return false;
  }

  function setSettingsTab(tab: SettingsTabId): void {
    const doc = currentDoc();
    const available = availableSettingsTabs(doc, settingsState.pipeId);
    settingsState.activeTab = available.some((entry) => entry.id === tab)
      ? tab
      : "tabs";
    settingsState.selectedIndex = 0;
    settingsState.scrollTop = 0;
    settingsState.editingField = null;
    settingsEditSelected = false;
    settingsState.capturingShortcutId = null;
    settingsState.importError = null;
  }

  function settingsRowsNow(): SettingsRow[] {
    return buildSettingsRows(currentDoc(), settingsState, settingsProviders(), i18n);
  }

  function moveSettingsSelection(step: number): void {
    const settingRows = settingsRowsNow();
    if (settingRows.length === 0) return;
    const selectable = settingRows
      .map((row, index) => ({ row, index }))
      .filter((entry) => isSelectableSettingsRow(entry.row));
    if (selectable.length === 0) return;
    const current = selectable.findIndex((entry) => entry.index === settingsState.selectedIndex);
    const next = current < 0
      ? step > 0 ? 0 : selectable.length - 1
      : clamp(current + step, 0, selectable.length - 1);
    settingsState.selectedIndex = selectable[next]!.index;
    const metrics = settingsOverlayMetrics(
      cols,
      rows,
      currentDoc(),
      settingsState,
      settingsProviders(),
      i18n,
      embeddedSettingsPanelNow(),
    );
    if (settingsState.selectedIndex < settingsState.scrollTop) {
      settingsState.scrollTop = settingsState.selectedIndex;
    } else if (settingsState.selectedIndex >= settingsState.scrollTop + metrics.contentRows) {
      settingsState.scrollTop = settingsState.selectedIndex - metrics.contentRows + 1;
    }
    settingsState.scrollTop = clamp(settingsState.scrollTop, 0, metrics.maxScroll);
  }

  function startSettingsEdit(row: SettingsRow): boolean {
    if (!row.editable) return false;
    let buffer = row.value ?? "";
    if (row.id === "keys-filter") buffer = settingsState.keyFilter;
    else if (row.id === "import-buffer") buffer = settingsState.importBuffer;
    else if (row.id === "settings-search") {
      buffer =
        settingsState.activeTab === "layers"
          ? settingsState.layersSearch
          : settingsState.tabsSearch;
    } else if (row.id.startsWith("meta:")) {
      const parts = row.id.split(":");
      const pipeId = parts[1] ?? settingsState.pipeId;
      const field = parts[2];
      const pipe = pipeId ? getPipe(currentDoc(), pipeId) : null;
      if (pipe && field === "label") buffer = pipe.label ?? "";
      else if (pipe && field === "color") buffer = pipe.color ?? "";
    } else if (row.id.startsWith("global:")) {
      const field = row.id.slice("global:".length);
      if (field === "doubleClickInterval") buffer = String(resolveDoubleClickInterval(currentDoc()));
      else if (field === "longPressDuration") {
        buffer = String(resolveLongPressDuration(currentDoc()));
      }
    } else if (row.id.startsWith("trait:")) {
      const meta = row.meta ?? {};
      const pipeId = typeof meta.pipeId === "string" ? meta.pipeId : settingsState.pipeId;
      const trait = typeof meta.trait === "string" ? (meta.trait as SettingsTraitName) : null;
      if (pipeId && trait) buffer = traitInitialEditBuffer(currentDoc(), pipeId, trait);
    }
    settingsState.editingField = { id: row.id, buffer };
    settingsEditSelected = true;
    return true;
  }

  function commitSettingsEdit(): boolean {
    const editing = settingsState.editingField;
    if (!editing) return false;
    settingsEditSelected = false;
    const buffer = editing.buffer;
    const id = editing.id;
    if (id === "keys-filter") {
      settingsState.keyFilter = buffer;
      settingsState.editingField = null;
      settingsState.selectedIndex = 0;
      return true;
    }
    if (id === "import-buffer") {
      settingsState.importBuffer = buffer;
      settingsState.editingField = null;
      return true;
    }
    if (id === "settings-search") {
      if (settingsState.activeTab === "layers") settingsState.layersSearch = buffer;
      else settingsState.tabsSearch = buffer;
      settingsState.editingField = null;
      settingsState.selectedIndex = 0;
      settingsState.scrollTop = 0;
      return true;
    }
    if (id.startsWith("meta:")) {
      const parts = id.split(":");
      const pipeId = parts[1] ?? settingsState.pipeId;
      const field = parts[2];
      if (!pipeId || (field !== "label" && field !== "color")) return false;
      if (!getPipe(currentDoc(), pipeId)) return false;
      const trimmed = buffer.trim();
      const command: LayoutCommand = {
        type: "setPipeTraits",
        pipeId,
        patches: [
          {
            trait: field,
            value: trimmed.length > 0 ? trimmed : null,
          } as Extract<LayoutCommand, { type: "setPipeTraits" }>["patches"][number],
        ],
      };
      if (validateCommand(currentDoc(), command) !== null) {
        showToast("Invalid value");
        return false;
      }
      settingsState.editingField = null;
      commit([command], `set-pipe-${field}`);
      return true;
    }
    if (id.startsWith("global:")) {
      const field = id.slice("global:".length);
      const value = Number(buffer.trim());
      if (!Number.isFinite(value) || value <= 0) {
        showToast("Enter a positive number");
        return false;
      }
      const rounded = Math.round(value);
      const command: LayoutCommand = field === "doubleClickInterval"
        ? { type: "setDoubleClickInterval", interval: rounded }
        : { type: "setLongPressDuration", duration: rounded };
      if (validateCommand(currentDoc(), command) !== null) return false;
      settingsState.editingField = null;
      commit([command], `set-${field}`);
      return true;
    }
    if (id.startsWith("trait:")) {
      const parts = id.split(":");
      const pipeId = parts[1] ?? settingsState.pipeId;
      const trait = parts[2] as SettingsTraitName | undefined;
      if (!pipeId || !trait) return false;
      if (!getPipe(currentDoc(), pipeId)) return false;
      const raw = buffer.trim();
      let patch: { trait: SettingsTraitName; value?: unknown; inherit?: true };
      if (raw.length === 0) {
        patch = { trait, inherit: true };
      } else if (trait === "gap") {
        const value: unknown = /^-?\d+(\.\d+)?$/.test(raw) ? Number(raw) : raw;
        if (!isGapValue(value)) {
          showToast("Invalid gap value");
          return false;
        }
        patch = { trait, value };
      } else if (trait === "maxLength" || trait === "minLength") {
        if (!isMaxLengthValue(raw)) {
          showToast("Invalid length value");
          return false;
        }
        patch = { trait, value: raw };
      } else if (trait === "fillMinLength") {
        if (
          raw.toLowerCase() === "none" ||
          raw.toLowerCase() === "null" ||
          raw === "∞" ||
          raw === "无"
        ) {
          patch = { trait, value: null };
        } else if (!isMaxLengthValue(raw)) {
          showToast("Invalid length value");
          return false;
        } else {
          patch = { trait, value: raw };
        }
      } else if (trait === "defaultLength") {
        if (!isDefaultLengthValue(raw)) {
          showToast("Invalid default length");
          return false;
        }
        patch = { trait, value: raw };
      } else if (trait === "newPaneType") {
        patch = { trait, value: raw };
      } else if (trait === "flow") {
        if (raw !== "scroll" && raw !== "tabs") return false;
        patch = { trait, value: raw };
      } else if (trait === "stripPosition") {
        if (!STRIP_POSITION_OPTIONS.includes(raw as StripPosition)) return false;
        patch = { trait, value: raw };
      } else if (trait === "autoCloseEmpty" || trait === "singleTabsBar") {
        patch = { trait, value: raw === "true" || raw === "on" || raw === "1" };
      } else if (trait === "resizeMode") {
        if (raw !== "push" && raw !== "split") return false;
        patch = { trait, value: raw };
      } else if (trait === "titleDoubleClick") {
        if (raw !== "niri" && raw !== "web" && raw !== "screen") return false;
        patch = { trait, value: raw };
      } else if (trait === "dragOutPopout") {
        if (
          raw !== "none" &&
          raw !== "auto" &&
          raw !== "pip" &&
          raw !== "window" &&
          raw !== "tab"
        ) {
          return false;
        }
        patch = { trait, value: raw };
      } else if (trait === "dragBackend") {
        if (raw !== "auto" && raw !== "pointer" && raw !== "native") return false;
        patch = { trait, value: raw };
      } else if (trait === "doubleClickInterval" || trait === "longPressDuration") {
        const value = Number(raw);
        if (!Number.isFinite(value) || value <= 0) return false;
        patch = { trait, value: Math.round(value) };
      } else if (trait === "inputPriority") {
        const [shortcutsRaw, gesturesRaw] = raw.split("|");
        if (!shortcutsRaw || !gesturesRaw) return false;
        const parseOrder = (text: string): ("layout" | "host" | "pane")[] | null => {
          const order = text.split(">").map((part) => part.trim());
          if (
            order.length !== 3 ||
            new Set(order).size !== 3 ||
            !order.every((part) => part === "layout" || part === "host" || part === "pane")
          ) {
            return null;
          }
          return order as ("layout" | "host" | "pane")[];
        };
        const shortcuts = parseOrder(shortcutsRaw);
        const gestures = parseOrder(gesturesRaw);
        if (!shortcuts || !gestures) return false;
        patch = { trait, value: { shortcuts, gestures } };
      } else {
        return false;
      }
      type TraitPatch = Extract<LayoutCommand, { type: "setPipeTraits" }>["patches"][number];
      const command: LayoutCommand = {
        type: "setPipeTraits",
        pipeId,
        patches: [patch as TraitPatch],
      };
      if (validateCommand(currentDoc(), command) !== null) {
        showToast("Invalid value");
        return false;
      }
      settingsState.editingField = null;
      commit([command], `set-pipe-trait ${trait}`);
      return true;
    }
    settingsState.editingField = null;
    return true;
  }

  function cycleTrait(pipeId: NodeId, trait: SettingsTraitName, direction: number): boolean {
    const doc = currentDoc();
    if (!getPipe(doc, pipeId)) return false;
    const resolved = resolvePipeTraits(doc, pipeId);
    let value: unknown;
    if (trait === "flow") value = cycleValue(FLOW_OPTIONS, resolved.flow, direction);
    else if (trait === "stripPosition") value = cycleValue(STRIP_POSITION_OPTIONS, resolved.stripPosition, direction);
    else if (trait === "autoCloseEmpty") value = !resolved.autoCloseEmpty;
    else if (trait === "resizeMode") value = cycleValue(RESIZE_MODE_OPTIONS, resolved.resizeMode, direction);
    else if (trait === "titleDoubleClick") value = cycleValue(TITLE_DOUBLE_CLICK_OPTIONS, resolved.titleDoubleClick, direction);
    else if (trait === "singleTabsBar") value = !resolved.singleTabsBar;
    else if (trait === "dragOutPopout") value = cycleValue(DRAG_OUT_POPOUT_OPTIONS, resolved.dragOutPopout, direction);
    else if (trait === "dragBackend") value = cycleValue(DRAG_BACKEND_OPTIONS, resolved.dragBackend, direction);
    else if (trait === "doubleClickInterval") {
      value = Math.max(10, Math.min(10000, resolved.doubleClickInterval + direction * 50));
    } else if (trait === "longPressDuration") {
      value = Math.max(10, Math.min(10000, resolved.longPressDuration + direction * 50));
    } else if (trait === "inputPriority") {
      const orders: InputPriority[] = [
        { shortcuts: ["layout", "pane", "host"], gestures: ["layout", "pane", "host"] },
        { shortcuts: ["layout", "host", "pane"], gestures: ["layout", "host", "pane"] },
        { shortcuts: ["pane", "layout", "host"], gestures: ["pane", "layout", "host"] },
        { shortcuts: ["pane", "host", "layout"], gestures: ["pane", "host", "layout"] },
        { shortcuts: ["host", "layout", "pane"], gestures: ["host", "layout", "pane"] },
        { shortcuts: ["host", "pane", "layout"], gestures: ["host", "pane", "layout"] },
      ];
      const keyOf = (priority: InputPriority): string =>
        `${priority.shortcuts.join(">")}|${priority.gestures.join(">")}`;
      const currentKey = keyOf(resolved.inputPriority);
      const index = orders.findIndex((order) => keyOf(order) === currentKey);
      const nextIndex = (index + direction + orders.length) % orders.length;
      value = orders[nextIndex];
    } else return false;
    type TraitPatch = Extract<LayoutCommand, { type: "setPipeTraits" }>["patches"][number];
    const command: LayoutCommand = {
      type: "setPipeTraits",
      pipeId,
      patches: [{ trait, value } as TraitPatch],
    };
    if (validateCommand(doc, command) !== null) return false;
    return commit([command], `set-pipe-trait ${trait}`);
  }

  function cycleGlobalField(field: string, direction: number): boolean {
    const doc = currentDoc();
    let command: LayoutCommand | null = null;
    if (field === "resizeMode") {
      command = {
        type: "setResizeMode",
        mode: cycleValue(RESIZE_MODE_OPTIONS, resolveResizeMode(doc), direction),
      };
    } else if (field === "titleDoubleClick") {
      const current = resolveTitleDoubleClick(doc);
      command = {
        type: "setTitleDoubleClick",
        mode: cycleValue(TITLE_DOUBLE_CLICK_OPTIONS, current, direction),
      };
    } else if (field === "singleTabsBar") {
      command = { type: "setSingleTabsBar", enabled: !resolveSingleTabsBar(doc) };
    } else if (field === "dragOutPopout") {
      const current = resolveDragOutPopout(doc);
      command = {
        type: "setDragOutPopout",
        popout: cycleValue(DRAG_OUT_POPOUT_OPTIONS, current, direction),
      };
    } else if (field === "dragBackend") {
      const current = resolveDragBackend(doc);
      command = {
        type: "setDragBackend",
        mode: cycleValue(DRAG_BACKEND_OPTIONS, current, direction),
      };
    } else if (field === "doubleClickInterval") {
      command = {
        type: "setDoubleClickInterval",
        interval: Math.max(10, Math.min(10000, resolveDoubleClickInterval(doc) + direction * 50)),
      };
    } else if (field === "longPressDuration") {
      const current = resolveLongPressDuration(doc);
      command = {
        type: "setLongPressDuration",
        duration: Math.max(10, Math.min(10000, current + direction * 50)),
      };
    }
    if (!command) return false;
    if (validateCommand(doc, command) !== null) return false;
    return commit([command], `set-${field}`);
  }

  function cyclePreference(field: string, direction: number): boolean {
    if (field === "theme") {
      setTheme(cycleValue(THEME_OPTIONS, themeOption, direction));
      return true;
    }
    if (field === "density") {
      setDensity(cycleValue(DENSITY_OPTIONS, densityOption, direction));
      return true;
    }
    if (field === "locale") {
      const next = cycleValue(LOCALE_OPTIONS, localeOption as (typeof LOCALE_OPTIONS)[number], direction);
      setLocalePreference(next);
      return true;
    }
    if (field === "dragPreview") {
      const current = resolveUiPreferences(currentDoc()).dragPreview;
      const next = current === "label" ? "element" : "label";
      return commit(
        [{ type: "setUiPreferences", patch: { dragPreview: next } }],
        "set-ui-drag-preview",
      );
    }
    if (field === "flush") {
      const current = resolveUiPreferences(currentDoc()).flush;
      return commit(
        [{ type: "setUiPreferences", patch: { flush: !current } }],
        "set-ui-flush",
      );
    }
    return false;
  }

  function handleSettingsAction(action: string, meta: Record<string, unknown>): boolean {
    const doc = currentDoc();
    switch (action) {
      case "settingsClose":
      case "settingsBackdrop":
        closePipeSettings();
        return true;
      case "settingsTab": {
        if (typeof meta.tab === "string") {
          setSettingsTab(normalizeTabId(meta.tab));
          return true;
        }
        return false;
      }
      case "settingsToggleHidden":
        setShowHiddenValue(!showHidden);
        return true;
      case "settingsAddPane": {
        const pipeId = typeof meta.pipeId === "string" ? meta.pipeId : settingsState.pipeId;
        return addPaneToPipe(pipeId);
      }
      case "settingsOpenRoot": {
        const layer = activeLayer(doc) ?? doc.layers[doc.layers.length - 1];
        let rootId = layer && getPipe(doc, layer.rootId) ? layer.rootId : null;
        if (!rootId) {
          for (const entry of [...doc.layers].reverse()) {
            if (getPipe(doc, entry.rootId)) {
              rootId = entry.rootId;
              break;
            }
          }
        }
        return rootId ? openPipeSettings(rootId, "tabs") : false;
      }
      case "settingsNodeOpenPipe": {
        const pipeId =
          typeof meta.pipeId === "string"
            ? meta.pipeId
            : typeof meta.nodeId === "string"
              ? meta.nodeId
              : null;
        if (!pipeId || !getPipe(doc, pipeId)) return false;
        return openPipeSettings(pipeId, "tabs");
      }
      case "settingsTreeToggle": {
        const scope = meta.scope === "layers" ? "layers" : "tabs";
        const keys: string[] = [];
        for (const candidate of [meta.rowKey, meta.id, meta.nodeId]) {
          if (typeof candidate === "string" && candidate.length > 0 && !keys.includes(candidate)) {
            keys.push(candidate);
          }
        }
        if (keys.length === 0) return false;
        const set =
          scope === "layers" ? settingsState.layersExpanded : settingsState.tabsExpanded;
        const expanded = keys.some((key) => set.has(key));
        if (expanded) {
          for (const key of keys) set.delete(key);
        } else {
          for (const key of keys) set.add(key);
        }
        return true;
      }
      case "settingsTreeLoadMore": {
        if (meta.scope === "layers") settingsState.layersPageLimit += 60;
        else settingsState.tabsPageLimit += 60;
        return true;
      }
      case "settingsSearchEdit": {
        const row = settingsRowsNow().find((entry) => entry.id === "settings-search");
        return row ? startSettingsEdit(row) : false;
      }
      case "settingsAddGroup": {
        const pipeId =
          typeof meta.pipeId === "string" ? meta.pipeId : settingsState.pipeId;
        const target = pipeId ? getPipe(doc, pipeId) : null;
        if (!target) return false;
        const groupId = nextUniqueNodeId(doc, "group");
        const newPipe = createPipe({
          id: groupId,
          flowAxis: target.flowAxis === "x" ? "y" : "x",
          label: nextPipeLabel(doc.nodes),
          children: [],
        });
        const command: LayoutCommand = {
          type: "insertPipe",
          pipe: newPipe,
          parentId: target.id,
          index: target.children.length,
        };
        if (validateCommand(doc, command) !== null) return false;
        return commit([command], `insertPipe ${groupId}`);
      }
      case "settingsLayersAddStack": {
        const pipeId =
          typeof meta.pipeId === "string" ? meta.pipeId : settingsState.pipeId;
        const target = pipeId ? getPipe(doc, pipeId) : null;
        if (!target) return false;
        const plan = planTuiLayerAction(
          doc,
          { kind: "pipe", pipeId: target.id },
          { type: "addStack", pipeId: target.id },
        );
        if (!plan || plan.commands.length === 0) return false;
        const changed = commit(plan.commands, plan.label ?? `insertStack ${plan.stackId}`);
        if (changed && plan.stackId) {
          settingsState.layersExpanded.add(plan.stackId);
          settingsState.layersExpanded.add(`${"node"}:${plan.stackId}`);
        }
        return changed;
      }
      case "settingsLayerAddItem": {
        const stackId = typeof meta.stackId === "string" ? meta.stackId : null;
        const pipeId = typeof meta.pipeId === "string" ? meta.pipeId : settingsState.pipeId;
        if (!stackId || !pipeId) return false;
        const plan = planTuiLayerAction(
          doc,
          { kind: "pipe", pipeId },
          { type: "addStackItem", stackId },
        );
        if (!plan || plan.commands.length === 0) return false;
        const changed = commit(plan.commands, plan.label ?? `insertStackItem`);
        if (changed) {
          settingsState.layersExpanded.add(`${"node"}:${stackId}`);
          if (plan.itemId) settingsState.layersExpanded.add(`stack-item:${stackId}:${plan.itemId}`);
        }
        return changed;
      }
      case "settingsLayerAttachOverlay": {
        const paneId =
          typeof meta.paneId === "string"
            ? meta.paneId
            : typeof meta.nodeId === "string"
              ? meta.nodeId
              : null;
        const pipeId = typeof meta.pipeId === "string" ? meta.pipeId : settingsState.pipeId;
        if (!paneId || !pipeId) return false;
        const plan = planTuiLayerAction(
          doc,
          { kind: "pipe", pipeId },
          { type: "attachOverlayStack", paneId },
        );
        if (!plan || plan.commands.length === 0) return false;
        const changed = commit(plan.commands, plan.label ?? `insertStack`);
        if (changed) {
          settingsState.layersExpanded.add(`${"node"}:${paneId}`);
          if (plan.stackId) settingsState.layersExpanded.add(`${"node"}:${plan.stackId}`);
        }
        return changed;
      }
      case "settingsLayerEye": {
        const stackId = typeof meta.stackId === "string" ? meta.stackId : null;
        const itemId = typeof meta.itemId === "string" ? meta.itemId : null;
        if (!stackId || !itemId) return false;
        const stack = getStack(doc, stackId);
        const item = stack?.items.find((entry) => entry.id === itemId);
        if (!item) return false;
        const command: LayoutCommand = {
          type: "setStackItem",
          stackId,
          itemId,
          patch: { visible: item.visible === false },
        };
        if (validateCommand(doc, command) !== null) return false;
        return commit([command], `toggle-stack-visible ${itemId}`);
      }
      case "settingsLayerLock": {
        const stackId = typeof meta.stackId === "string" ? meta.stackId : null;
        const itemId = typeof meta.itemId === "string" ? meta.itemId : null;
        if (!stackId || !itemId) return false;
        const stack = getStack(doc, stackId);
        const item = stack?.items.find((entry) => entry.id === itemId);
        if (!item) return false;
        const command: LayoutCommand = {
          type: "setStackItem",
          stackId,
          itemId,
          patch: { pointerEvents: item.pointerEvents === "none" ? "auto" : "none" },
        };
        if (validateCommand(doc, command) !== null) return false;
        return commit([command], `toggle-stack-lock ${itemId}`);
      }
      case "settingsLayerFollow": {
        const stackId = typeof meta.stackId === "string" ? meta.stackId : null;
        const itemId = typeof meta.itemId === "string" ? meta.itemId : null;
        if (!stackId || !itemId) return false;
        const stack = getStack(doc, stackId);
        const item = stack?.items.find((entry) => entry.id === itemId);
        if (!item) return false;
        const command: LayoutCommand = {
          type: "setStackItem",
          stackId,
          itemId,
          patch: { follow: !(item.follow !== false) },
        };
        if (validateCommand(doc, command) !== null) return false;
        return commit([command], `toggle-stack-follow ${itemId}`);
      }
      case "settingsLayerOpacityDec":
      case "settingsLayerOpacityInc": {
        const stackId = typeof meta.stackId === "string" ? meta.stackId : null;
        const itemId = typeof meta.itemId === "string" ? meta.itemId : null;
        if (!stackId || !itemId) return false;
        const stack = getStack(doc, stackId);
        const item = stack?.items.find((entry) => entry.id === itemId);
        if (!item) return false;
        const current = typeof item.opacity === "number" ? item.opacity : 1;
        const delta = action === "settingsLayerOpacityDec" ? -0.1 : 0.1;
        const next = clamp(Math.round((current + delta) * 100), 0, 100);
        const patch = { opacity: next >= 100 ? null : next / 100 };
        const command: LayoutCommand = {
          type: "setStackItem",
          stackId,
          itemId,
          patch,
        };
        if (validateCommand(doc, command) !== null) return false;
        return commit([command], `stack-opacity ${itemId} ${next}%`);
      }
      case "settingsLayerReorderUp":
      case "settingsLayerReorderDown": {
        const stackId = typeof meta.stackId === "string" ? meta.stackId : null;
        const itemId = typeof meta.itemId === "string" ? meta.itemId : null;
        if (!stackId || !itemId) return false;
        const stack = getStack(doc, stackId);
        if (!stack) return false;
        const index = stack.items.findIndex((entry) => entry.id === itemId);
        if (index < 0) return false;
        const next = index + (action === "settingsLayerReorderUp" ? -1 : 1);
        if (next < 0 || next >= stack.items.length) return false;
        const command: LayoutCommand = {
          type: "moveStackItem",
          stackId,
          itemId,
          index: next,
        };
        if (validateCommand(doc, command) !== null) return false;
        return commit([command], `moveStackItem ${itemId}`);
      }
      case "settingsLayerRemove": {
        const treeKind =
          typeof meta.treeKind === "string" ? meta.treeKind : null;
        const nodeId =
          typeof meta.nodeId === "string" ? meta.nodeId : null;
        const stackId = typeof meta.stackId === "string" ? meta.stackId : null;
        const itemId = typeof meta.itemId === "string" ? meta.itemId : null;
        if (stackId && itemId) {
          const command: LayoutCommand = { type: "removeStackItem", stackId, itemId };
          if (validateCommand(doc, command) !== null) return false;
          return commit([command], `removeStackItem ${itemId}`);
        }
        if (treeKind === "pane" || (nodeId && doc.nodes[nodeId]?.kind === "pane")) {
          return closePaneById(nodeId);
        }
        if (treeKind === "pipe" || (nodeId && doc.nodes[nodeId]?.kind === "pipe")) {
          const pipe = nodeId ? getPipe(doc, nodeId) : null;
          if (!pipe || isRootPipe(doc, nodeId ?? "") || !resolvePipeUngroupable(pipe)) {
            return false;
          }
          const command: LayoutCommand = { type: "removePipe", pipeId: pipe.id };
          if (validateCommand(doc, command) !== null) return false;
          return commit([command], `removePipe ${pipe.id}`);
        }
        return false;
      }
      case "settingsLayerRemoveStack": {
        const stackId =
          typeof meta.stackId === "string"
            ? meta.stackId
            : typeof meta.nodeId === "string"
              ? meta.nodeId
              : null;
        if (!stackId) return false;
        const command: LayoutCommand = { type: "removeStack", stackId };
        if (validateCommand(doc, command) !== null) return false;
        return commit([command], `removeStack ${stackId}`);
      }
      case "settingsNodeFocus": {
        if (typeof meta.paneId === "string") return focusPaneById(meta.paneId);
        return focusFirstPaneOf(typeof meta.nodeId === "string" ? meta.nodeId : null);
      }
      case "settingsNodeClose": {
        const nodeId = typeof meta.nodeId === "string" ? meta.nodeId : null;
        if (!nodeId) return false;
        if (meta.kind === "pane") return closePaneById(nodeId);
        if (meta.kind === "pipe") {
          const pipe = getPipe(doc, nodeId);
          if (!pipe || isRootPipe(doc, nodeId) || !resolvePipeUngroupable(pipe)) return false;
          const command: LayoutCommand = { type: "removePipe", pipeId: nodeId };
          if (validateCommand(doc, command) !== null) return false;
          const changed = commit([command], `removePipe ${nodeId}`);
          if (changed && settingsState.pipeId === nodeId) settingsState.pipeId = activePipeIdOf();
          return changed;
        }
        return false;
      }
      case "settingsNodeDissolve": {
        const pipeId = typeof meta.pipeId === "string" ? meta.pipeId : null;
        if (!pipeId) return false;
        const pipe = getPipe(doc, pipeId);
        if (!pipe || isRootPipe(doc, pipeId) || !resolvePipeUngroupable(pipe)) return false;
        const command: LayoutCommand = { type: "dissolvePipe", pipeId };
        if (validateCommand(doc, command) !== null) return false;
        return commit([command], `dissolvePipe ${pipeId}`);
      }
      case "settingsCycleGlobal": {
        const field = typeof meta.field === "string" ? meta.field : null;
        return field ? cycleGlobalField(field, 1) : false;
      }
      case "settingsCyclePref": {
        const field = typeof meta.field === "string" ? meta.field : null;
        return field ? cyclePreference(field, 1) : false;
      }
      case "settingsTrait": {
        const pipeId = typeof meta.pipeId === "string" ? meta.pipeId : settingsState.pipeId;
        const trait = typeof meta.trait === "string" ? (meta.trait as SettingsTraitName) : null;
        if (!pipeId || !trait) return false;
        if (meta.editable === true) {
          const row = settingsRowsNow().find((entry) => entry.id === `trait:${pipeId}:${trait}`);
          return row ? startSettingsEdit(row) : false;
        }
        return cycleTrait(pipeId, trait, 1);
      }
      case "settingsTraitReset": {
        const pipeId = typeof meta.pipeId === "string" ? meta.pipeId : settingsState.pipeId;
        const trait = typeof meta.trait === "string" ? (meta.trait as SettingsTraitName) : null;
        if (!pipeId || !trait) return false;
        type TraitPatch = Extract<LayoutCommand, { type: "setPipeTraits" }>["patches"][number];
        const command: LayoutCommand = {
          type: "setPipeTraits",
          pipeId,
          patches: [{ trait, inherit: true } as TraitPatch],
        };
        if (validateCommand(doc, command) !== null) return false;
        return commit([command], `inherit ${trait}`);
      }
      case "settingsEqualizePipe": {
        const pipeId = typeof meta.pipeId === "string" ? meta.pipeId : settingsState.pipeId;
        if (!pipeId) return false;
        const command: LayoutCommand = { type: "equalizePipe", pipeId };
        if (validateCommand(doc, command) !== null) return false;
        return commit([command], `equalizePipe ${pipeId}`);
      }
      case "settingsPipeMetaReset": {
        const pipeId = typeof meta.pipeId === "string" ? meta.pipeId : settingsState.pipeId;
        const field = meta.field === "color" ? "color" : meta.field === "label" ? "label" : null;
        if (!pipeId || !field) return false;
        type TraitPatch = Extract<LayoutCommand, { type: "setPipeTraits" }>["patches"][number];
        const command: LayoutCommand = {
          type: "setPipeTraits",
          pipeId,
          patches: [{ trait: field, value: null } as TraitPatch],
        };
        if (validateCommand(doc, command) !== null) return false;
        return commit([command], `reset-pipe-${field}`);
      }
      case "settingsFlowAxis": {
        const pipeId = typeof meta.pipeId === "string" ? meta.pipeId : settingsState.pipeId;
        const pipe = pipeId ? getPipe(doc, pipeId) : null;
        if (!pipe) return false;
        const next = pipe.flowAxis === "y" ? "x" : "y";
        const command: LayoutCommand = {
          type: "setPipeFlowAxis",
          pipeId: pipe.id,
          flowAxis: next,
        };
        if (validateCommand(doc, command) !== null) return false;
        return commit([command], `setPipeFlowAxis ${pipe.id} ${next}`);
      }
      case "settingsResetDefaults":
        resetDefaults();
        return true;
      case "settingsHistoryUndo": {
        const provider = historyProvider();
        if (!provider.canUndo()) return false;
        provider.undo();
        syncTransientAfterDocChange();
        return true;
      }
      case "settingsHistoryRedo": {
        const provider = historyProvider();
        if (!provider.canRedo()) return false;
        provider.redo();
        syncTransientAfterDocChange();
        return true;
      }
      case "settingsHistoryJump": {
        if (typeof meta.index !== "number") return false;
        historyProvider().jumpTo(meta.index);
        syncTransientAfterDocChange();
        return true;
      }
      case "settingsHistorySync": {
        const provider = historyProvider();
        provider.setSyncHidden?.(!provider.syncHidden);
        return true;
      }
      case "settingsModifier": {
        const current = host?.shortcuts?.modifierKey ?? modifierKey ?? "Alt";
        const next = cycleValue(MODIFIER_OPTIONS, current, 1);
        modifierKey = next;
        host?.shortcuts?.setModifierKey?.(next);
        return true;
      }
      case "settingsKeyFilter": {
        const row = settingsRowsNow().find((entry) => entry.id === "keys-filter");
        return row ? startSettingsEdit(row) : false;
      }
      case "settingsShortcutRebind": {
        if (typeof meta.id !== "string") return false;
        settingsState.capturingShortcutId = meta.id;
        return true;
      }
      case "settingsShortcutsReset":
        host?.shortcuts?.resetAll();
        return true;
      case "settingsImportEdit": {
        const row = settingsRowsNow().find((entry) => entry.id === "import-buffer");
        return row ? startSettingsEdit(row) : false;
      }
      case "settingsImportApply": {
        const raw = settingsState.importBuffer;
        if (!raw.trim()) {
          settingsState.importError = "Nothing to import.";
          return false;
        }
        if (host?.serialization) {
          const result = host.serialization.importJson(raw);
          settingsState.importError = result.ok ? null : (result.error ?? "Import failed.");
          return result.ok;
        }
        try {
          JSON.parse(raw);
        } catch (error) {
          settingsState.importError = error instanceof Error ? error.message : "Invalid JSON";
          return false;
        }
        const parsed = deserialize(raw);
        settingsState.importError = parsed.errors.length > 0 ? parsed.errors[0]! : null;
        const changed = commit([{ type: "resetLayout", doc: parsed.doc }], "import-json");
        if (changed) settingsState.importBuffer = "";
        return changed;
      }
      default:
        return false;
    }
  }

  function handleSettingsKey(event: TuiKeyEvent): boolean {
    const key = normalizeKeyName(event.key);
    if (settingsState.capturingShortcutId) {
      if (key === "Escape") {
        settingsState.capturingShortcutId = null;
        return true;
      }
      if (key === "Control" || key === "Alt" || key === "Shift" || key === "Meta" || key === "CapsLock") {
        return true;
      }
      const id = settingsState.capturingShortcutId;
      const combo = keyComboFromEvent(event, key);
      host?.shortcuts?.rebind(id, [combo]);
      settingsState.capturingShortcutId = null;
      return true;
    }
    if (settingsState.editingField) {
      if (key === "Escape") {
        settingsState.editingField = null;
        settingsEditSelected = false;
        return true;
      }
      if (key === "Enter") {
        commitSettingsEdit();
        return true;
      }
      if (key === "Backspace") {
        if (settingsState.editingField) {
          if (settingsEditSelected) {
            settingsState.editingField.buffer = "";
          } else {
            settingsState.editingField.buffer = Array.from(settingsState.editingField.buffer).slice(0, -1).join("");
          }
          settingsEditSelected = false;
        }
        return true;
      }
      if (key === " ") {
        if (settingsState.editingField) {
          if (settingsEditSelected) settingsState.editingField.buffer = "";
          settingsState.editingField.buffer += " ";
          settingsEditSelected = false;
        }
        return true;
      }
      if (!event.ctrl && !event.meta && !event.alt && Array.from(key).length === 1) {
        if (settingsState.editingField) {
          if (settingsEditSelected) settingsState.editingField.buffer = "";
          settingsState.editingField.buffer += event.text ?? key;
          settingsEditSelected = false;
        }
        return true;
      }
      return true;
    }
    if (key === "Escape") {
      closePipeSettings();
      return true;
    }
    if (key === "/" && !event.ctrl && !event.meta && !event.alt) {
      const row = settingsRowsNow().find((entry) => entry.id === "settings-search");
      return row ? startSettingsEdit(row) : true;
    }
    if ((key === "s" || key === "g") && !event.ctrl && !event.meta && !event.alt) {
      const row = settingsRowsNow()[settingsState.selectedIndex];
      const pipeId =
        typeof row?.meta?.pipeId === "string" && row.meta?.treeKind === "pipe"
          ? row.meta.pipeId
          : null;
      if (pipeId && getPipe(currentDoc(), pipeId)) {
        return openPipeSettings(pipeId, "tabs");
      }
    }
    if (key === "Backspace" || key === "Delete") {
      const row = settingsRowsNow()[settingsState.selectedIndex];
      if (row?.action === "settingsTrait" && row.meta?.explicit === true && !row.editable) {
        return handleSettingsAction("settingsTraitReset", { ...(row.meta ?? {}) });
      }
    }
    if (key === "Tab") {
      const tabs = availableSettingsTabs(currentDoc(), settingsState.pipeId).map((tab) => tab.id);
      if (tabs.length === 0) return true;
      const index = Math.max(0, tabs.indexOf(settingsState.activeTab));
      const next = tabs[(index + (event.shift ? -1 : 1) + tabs.length) % tabs.length]!;
      setSettingsTab(next);
      return true;
    }
    if (key === "ArrowUp" || key === "ArrowDown") {
      moveSettingsSelection(key === "ArrowDown" ? 1 : -1);
      return true;
    }
    if (key === "PageUp" || key === "PageDown") {
      const metrics = settingsOverlayMetrics(
        cols,
        rows,
        currentDoc(),
        settingsState,
        settingsProviders(),
        i18n,
        embeddedSettingsPanelNow(),
      );
      moveSettingsSelection((key === "PageDown" ? 1 : -1) * Math.max(1, metrics.contentRows - 1));
      return true;
    }
    if (key === "Home" || key === "End") {
      const settingRows = settingsRowsNow();
      const selectable = settingRows
        .map((row, index) => ({ row, index }))
        .filter((entry) => isSelectableSettingsRow(entry.row));
      if (selectable.length > 0) {
        settingsState.selectedIndex = key === "Home" ? selectable[0]!.index : selectable[selectable.length - 1]!.index;
        const metrics = settingsOverlayMetrics(
        cols,
        rows,
        currentDoc(),
        settingsState,
        settingsProviders(),
        i18n,
        embeddedSettingsPanelNow(),
      );
        settingsState.scrollTop = key === "Home" ? 0 : Math.max(0, settingsState.selectedIndex - metrics.contentRows + 1);
      }
      return true;
    }
    if (key === "ArrowLeft" || key === "ArrowRight") {
      const row = settingsRowsNow()[settingsState.selectedIndex];
      if (!row || row.disabled) return true;
      return settingsRowDirection(row, key === "ArrowLeft" ? -1 : 1);
    }
    if (key === "Enter" || key === " ") {
      const row = settingsRowsNow()[settingsState.selectedIndex];
      if (!row || row.disabled) return true;
      if (row.editable) return startSettingsEdit(row);
      return row.action ? handleSettingsAction(row.action, row.meta ?? {}) : true;
    }
    if (key === "F2") {
      const row = settingsRowsNow()[settingsState.selectedIndex];
      if (row?.editable) return startSettingsEdit(row);
      return true;
    }
    return true;
  }

  function settingsRowDirection(row: SettingsRow, direction: number): boolean {
    if (row.disabled || !row.action) return false;
    switch (row.action) {
      case "settingsFlowAxis": {
        const pipeId = typeof row.meta?.pipeId === "string" ? row.meta.pipeId : settingsState.pipeId;
        return handleSettingsAction("settingsFlowAxis", { pipeId });
      }
      case "settingsTrait": {
        const pipeId = typeof row.meta?.pipeId === "string" ? row.meta.pipeId : settingsState.pipeId;
        const trait = typeof row.meta?.trait === "string" ? (row.meta.trait as SettingsTraitName) : null;
        if (!pipeId || !trait || row.editable) return false;
        return cycleTrait(pipeId, trait, direction);
      }
      case "settingsCycleGlobal": {
        const field = typeof row.meta?.field === "string" ? row.meta.field : null;
        if (!field) return false;
        if (row.editable && field !== "doubleClickInterval" && field !== "longPressDuration") return false;
        return cycleGlobalField(field, direction);
      }
      case "settingsCyclePref": {
        const field = typeof row.meta?.field === "string" ? row.meta.field : null;
        return field ? cyclePreference(field, direction) : false;
      }
      case "settingsModifier": {
        const current = host?.shortcuts?.modifierKey ?? modifierKey ?? "Alt";
        const next = cycleValue(MODIFIER_OPTIONS, current, direction);
        modifierKey = next;
        host?.shortcuts?.setModifierKey?.(next);
        return true;
      }
      default:
        return false;
    }
  }

  function handleSettingsPointerAction(hit: TuiHitTarget): boolean {
    const action = hit.action;
    if (!action) return true;
    const meta = { ...(hit.meta ?? {}) };
    if (typeof meta.rowIndex === "number") settingsState.selectedIndex = meta.rowIndex;
    const rows = settingsRowsNow();
    const row = typeof meta.rowId === "string"
      ? rows.find((entry) => entry.id === meta.rowId)
      : rows[settingsState.selectedIndex];
    if (
      row &&
      action === row.action &&
      row.editable &&
      (action === "settingsTrait" ||
        action === "settingsPipeMeta" ||
        action === "settingsCycleGlobal" ||
        action === "settingsCyclePref" ||
        action === "settingsKeyFilter" ||
        action === "settingsImportEdit" ||
        action === "settingsSearchEdit")
    ) {
      return startSettingsEdit(row);
    }
    if (action === "settingsKeyFilter" || action === "settingsImportEdit") {
      return row ? startSettingsEdit(row) : false;
    }
    return handleSettingsAction(action, meta);
  }

  function handleLayersAction(action: string, meta: Record<string, unknown>): boolean {
    const doc = currentDoc();
    const rows = buildLayerRows(doc, layersState, layersProviders());
    const row =
      (typeof meta.rowId === "string" ? rows.find((entry) => entry.rowId === meta.rowId) : undefined) ??
      (layersState.selectedLayerId ? rows.find((entry) => entry.rowId === layersState.selectedLayerId) : undefined) ??
      null;
    switch (action) {
      case "layersClose":
      case "layersBackdrop":
        closeLayers();
        return true;
      case "layersToggleShowHidden":
        setShowHiddenValue(!showHidden);
        return true;
      case "layersToggleSyncHidden": {
        const provider = historyProvider();
        provider.setSyncHidden?.(!provider.syncHidden);
        return true;
      }
      case "layersSelect": {
        if (!row) return false;
        layersState.selectedLayerId = row.rowId;
        layersState.selectedNodeId = row.nodeId;
        return true;
      }
      case "layersToggleGroup": {
        const stackId = typeof meta.stackId === "string" ? meta.stackId : null;
        if (!stackId) return false;
        if (typeof meta.layerId === "string") {
          layersState.expandedIds.add(meta.layerId);
        }
        const expand = !layersState.expandedStacks.has(stackId);
        if (expand) {
          layersState.expandedStacks.add(stackId);
          layersState.expandedIds.add(stackId);
          layersState.expandedIds.add(`${"node"}:${stackId}`);
        } else {
          layersState.expandedStacks.delete(stackId);
          layersState.expandedIds.delete(stackId);
          layersState.expandedIds.delete(`${"node"}:${stackId}`);
        }
        return true;
      }
      case "layersToggleNode": {
        const key =
          (typeof meta.rowKey === "string" && meta.rowKey) ||
          (typeof meta.treeKey === "string" && meta.treeKey) ||
          row?.treeKey ||
          null;
        if (!key) return false;
        if (layersState.expandedIds.has(key)) layersState.expandedIds.delete(key);
        else layersState.expandedIds.add(key);
        if (row?.stackId && layersState.expandedIds.has(row.stackId)) {
          layersState.expandedStacks.add(row.stackId);
        }
        return true;
      }
      case "layersToggleNodeId": {
        const key = typeof meta.nodeId === "string" ? meta.nodeId : null;
        if (!key) return false;
        if (layersState.expandedIds.has(key)) layersState.expandedIds.delete(key);
        else layersState.expandedIds.add(key);
        return true;
      }
      case "layersLoadMore":
        layersState.pageLimit += 60;
        return true;
      case "layersSearchEdit":
        layersState.searchEditing = true;
        return true;
      case "layersOpenNode": {
        if (!row) return false;
        const target = row.paneId ?? row.nodeId;
        return focusFirstPaneOf(target);
      }
      case "layersOpenPipeSettings": {
        const pipeId =
          typeof meta.pipeId === "string"
            ? meta.pipeId
            : row?.treeKind === "pipe"
              ? row.nodeId
              : null;
        if (!pipeId || !getPipe(doc, pipeId)) return false;
        return openPipeSettings(pipeId, "tabs");
      }
      case "layersCloseNode": {
        if (!row) return false;
        if (row.treeKind === "pane" || (row.nodeId && doc.nodes[row.nodeId]?.kind === "pane")) {
          return closePaneById(row.paneId ?? row.nodeId);
        }
        if (row.treeKind === "pipe" || (row.nodeId && doc.nodes[row.nodeId]?.kind === "pipe")) {
          const pipe = getPipe(doc, row.nodeId);
          if (!pipe || isRootPipe(doc, pipe.id) || !resolvePipeUngroupable(pipe)) return false;
          const command: LayoutCommand = { type: "removePipe", pipeId: pipe.id };
          if (validateCommand(doc, command) !== null) return false;
          return commit([command], `removePipe ${pipe.id}`);
        }
        if (row.treeKind === "stack" || row.stackId) {
          const stackId = row.treeKind === "stack" ? row.nodeId : row.stackId!;
          const command: LayoutCommand = { type: "removeStack", stackId };
          if (validateCommand(doc, command) !== null) return false;
          return commit([command], `removeStack ${stackId}`);
        }
        return false;
      }
      case "layersCloseNodeDisabled":
        return false;
      case "layersEye": {
        if (!row) return false;
        if (row.kind === "child" && row.stackId && row.itemId) {
          const command: LayoutCommand = {
            type: "setStackItem",
            stackId: row.stackId,
            itemId: row.itemId,
            patch: { visible: !isStackItemVisible(row.item!) },
          };
          if (validateCommand(doc, command) !== null) return false;
          return commit([command], `toggle-stack-visible ${row.itemId}`);
        }
        const command: LayoutCommand = { type: "setLayerVisible", layerId: row.layerId, visible: !row.visible };
        if (validateCommand(doc, command) !== null) {
          showToast("Keep at least one interactive layer visible");
          return false;
        }
        return commit([command], `toggleVisible ${row.layerId}`);
      }
      case "layersLock": {
        if (!row) return false;
        if (row.kind === "child" && row.stackId && row.itemId) {
          const command: LayoutCommand = {
            type: "setStackItem",
            stackId: row.stackId,
            itemId: row.itemId,
            patch: { pointerEvents: row.locked ? "auto" : "none" },
          };
          if (validateCommand(doc, command) !== null) return false;
          return commit([command], `toggle-stack-lock ${row.itemId}`);
        }
        const command: LayoutCommand = {
          type: "setLayerPointerEvents",
          layerId: row.layerId,
          pointerEvents: row.locked ? "auto" : "none",
        };
        if (validateCommand(doc, command) !== null) {
          showToast("Keep at least one interactive layer unlocked");
          return false;
        }
        return commit([command], `toggleLock ${row.layerId}`);
      }
      case "layersFollow": {
        if (!row) return false;
        if (row.kind === "child" && row.stackId && row.itemId) {
          const command: LayoutCommand = {
            type: "setStackItem",
            stackId: row.stackId,
            itemId: row.itemId,
            patch: { follow: !row.follow },
          };
          if (validateCommand(doc, command) !== null) return false;
          return commit([command], `toggle-stack-follow ${row.itemId}`);
        }
        const command: LayoutCommand = { type: "setLayerFollow", layerId: row.layerId, follow: !row.follow };
        if (validateCommand(doc, command) !== null) return false;
        return commit([command], `toggleFollow ${row.layerId}`);
      }
      case "layersDraggable": {
        if (!row) return false;
        if (row.kind === "layer" && (row.detached || row.maximized || row.minimized)) return false;
        if (moveLinkedLayers.has(row.rowId)) moveLinkedLayers.delete(row.rowId);
        else moveLinkedLayers.add(row.rowId);
        return true;
      }
      case "layersOpacityMinus":
      case "layersOpacityPlus":
      case "layersOpacityReset": {
        if (!row) return false;
        const next = action === "layersOpacityReset"
          ? 100
          : clamp(row.opacityPercent + (action === "layersOpacityPlus" ? 10 : -10), 0, 100);
        const opacity = next >= 100 ? null : next / 100;
        if (row.kind === "child" && row.stackId && row.itemId) {
          const command: LayoutCommand = {
            type: "setStackItem",
            stackId: row.stackId,
            itemId: row.itemId,
            patch: { opacity },
          };
          if (validateCommand(doc, command) !== null) return false;
          return commit([command], `stack-opacity ${row.itemId} ${next}%`);
        }
        const command: LayoutCommand = { type: "setLayerOpacity", layerId: row.layerId, opacity };
        if (validateCommand(doc, command) !== null) return false;
        return commit([command], `layerOpacity ${row.layerId} ${next}%`);
      }
      case "layersNew": {
        const plan = planNewLayerCommand(doc, stageMetrics(doc).viewportPx);
        if (!plan) return false;
        const changed = commit([plan], `insertLayer ${plan.layer.id}`);
        if (changed) {
          layersState.selectedLayerId = plan.layer.id;
          layersState.selectedNodeId = plan.layer.rootId;
        }
        return changed;
      }
      case "layersDuplicate": {
        if (!row || row.kind !== "layer") return false;
        const sourceLayer = getLayer(doc, row.layerId);
        if (!sourceLayer || getStack(doc, sourceLayer.rootId)) return false;
        const plan = planDuplicateLayerCommand(doc, row.layerId);
        if (!plan) return false;
        const changed = commit([plan], `duplicateLayer ${row.layerId}`);
        if (changed) {
          layersState.selectedLayerId = plan.layer.id;
          layersState.selectedNodeId = plan.layer.rootId;
        }
        return changed;
      }
      case "layersDelete": {
        if (!row) return false;
        if (row.kind === "child" && row.stackId && row.itemId) {
          const command: LayoutCommand = { type: "removeStackItem", stackId: row.stackId, itemId: row.itemId };
          if (validateCommand(doc, command) !== null) return false;
          const changed = commit([command], `removeStackItem ${row.itemId}`);
          if (changed) syncLayerSelection();
          return changed;
        }
        if (row.kind === "child" && row.treeKind) {
          return handleLayersAction("layersCloseNode", { rowId: row.rowId });
        }
        if (row.detached) {
          showToast("Close the pop-out window before deleting this layer");
          return false;
        }
        const command = planDeleteLayerCommand(doc, row.layerId);
        if (!command) {
          showToast("Can't delete the last interactive layer");
          return false;
        }
        const changed = commit([command], `removeLayer ${row.layerId}`);
        if (changed) syncLayerSelection();
        return changed;
      }
      case "layersMoveUp":
      case "layersMoveDown": {
        if (!row || row.kind !== "layer") return false;
        const command = moveLayerVisualStep(
          doc,
          row.layerId,
          action === "layersMoveUp" ? -1 : 1,
          layersState.showHidden,
        );
        if (!command) return false;
        return commit([command], `moveLayer ${row.layerId}`);
      }
      case "layersGroup": {
        const targets = groupCandidateLayers(doc, layersState, layersProviders());
        const command = planGroupCommand(doc, targets);
        if (!command) return false;
        const fromLinked = moveLinkedLayers.size > 0;
        const changed = commit([command], `groupLayers ${command.groupLayerId}`);
        if (changed) {
          if (fromLinked) moveLinkedLayers.clear();
          const layer = getLayer(currentDoc(), command.groupLayerId);
          if (layer) {
            layersState.expandedStacks.add(layer.rootId);
            layersState.expandedStacks.add(command.stackId);
            layersState.expandedIds.add(layer.id);
            layersState.expandedIds.add(layer.rootId);
            layersState.expandedIds.add(command.stackId);
          }
          layersState.selectedLayerId = command.groupLayerId;
          layersState.selectedNodeId = command.stackId;
        }
        return changed;
      }
      case "layersUngroup": {
        if (!row || row.kind !== "layer") return false;
        const command = planUngroupCommand(doc, row.layerId);
        if (!command) return false;
        const stackId = getLayer(doc, row.layerId)?.rootId;
        const changed = commit([command], `ungroupLayers ${row.layerId}`);
        if (changed) {
          if (stackId) layersState.expandedStacks.delete(stackId);
          layersState.selectedLayerId = null;
          syncLayerSelection();
        }
        return changed;
      }
      case "layersFit":
        fitCamera();
        return true;
      default:
        return false;
    }
  }

  function beginLayerRename(): boolean {
    const row = resolveSelectedLayerRow(currentDoc(), layersState);
    if (!row) return false;
    layersState.renamingLayerId = row.rowId;
    layersState.renameBuffer = row.name;
    layerRenameSelected = true;
    return true;
  }

  function commitLayerRename(): boolean {
    const renamingId = layersState.renamingLayerId;
    if (!renamingId) return false;
    layerRenameSelected = false;
    const doc = currentDoc();
    const rows = buildLayerRows(doc, layersState, layersProviders());
    const row = rows.find((entry) => entry.rowId === renamingId);
    layersState.renamingLayerId = null;
    if (!row) return false;
    const raw = layersState.renameBuffer;
    const name = raw.trim().length > 0 ? raw.trim() : null;
    if (row.kind === "child" && row.stackId && row.itemId) {
      const command: LayoutCommand = {
        type: "setStackItem",
        stackId: row.stackId,
        itemId: row.itemId,
        patch: { name },
      };
      if (validateCommand(doc, command) !== null) return false;
      return commit([command], `rename-stack-item ${row.itemId}`);
    }
    const command: LayoutCommand = { type: "setLayerName", layerId: row.layerId, name };
    if (validateCommand(doc, command) !== null) return false;
    return commit([command], `renameLayer ${row.layerId}`);
  }

  function activateLayerRow(row: LayerRowView): boolean {
    const doc = currentDoc();
    if (row.kind === "child") return focusFirstPaneOf(row.nodeId);
    const layer = getLayer(doc, row.layerId);
    if (!layer) return false;
    if (row.minimized) {
      if (!row.visible || row.detached || row.locked) return false;
      const commands: LayoutCommand[] = [
        { type: "setLayerWindowState", layerId: row.layerId, state: "normal" },
        { type: "focusLayer", layerId: row.layerId },
      ];
      const changed = commit(commands, `restoreWindow ${row.layerId}`);
      revealLayer(row.layerId);
      return changed;
    }
    if (!isLayerInteractive(layer)) return false;
    const changed = focusLayerById(row.layerId);
    revealLayer(row.layerId);
    return changed;
  }

  function handleLayersKey(event: TuiKeyEvent): boolean {
    const key = normalizeKeyName(event.key);
    if (layersState.searchEditing) {
      if (key === "Escape") {
        layersState.searchEditing = false;
        return true;
      }
      if (key === "Enter") {
        layersState.searchEditing = false;
        layersState.scrollTop = 0;
        return true;
      }
      if (key === "Backspace") {
        layersState.query = Array.from(layersState.query).slice(0, -1).join("");
        layersState.scrollTop = 0;
        return true;
      }
      if (key === " ") {
        layersState.query += " ";
        layersState.scrollTop = 0;
        return true;
      }
      if (!event.ctrl && !event.meta && !event.alt && Array.from(key).length === 1) {
        layersState.query += event.text ?? key;
        layersState.scrollTop = 0;
        return true;
      }
      return true;
    }
    if (layersState.renamingLayerId) {
      if (key === "Escape") {
        layersState.renamingLayerId = null;
        layersState.renameBuffer = "";
        layerRenameSelected = false;
        return true;
      }
      if (key === "Enter") {
        commitLayerRename();
        return true;
      }
      if (key === "Backspace") {
        if (layerRenameSelected) {
          layersState.renameBuffer = "";
        } else {
          layersState.renameBuffer = Array.from(layersState.renameBuffer).slice(0, -1).join("");
        }
        layerRenameSelected = false;
        return true;
      }
      if (key === " ") {
        if (layerRenameSelected) layersState.renameBuffer = "";
        layersState.renameBuffer += " ";
        layerRenameSelected = false;
        return true;
      }
      if (!event.ctrl && !event.meta && !event.alt && Array.from(key).length === 1) {
        if (layerRenameSelected) layersState.renameBuffer = "";
        layersState.renameBuffer += event.text ?? key;
        layerRenameSelected = false;
        return true;
      }
      return true;
    }
    if (key === "Escape") {
      closeLayers();
      return true;
    }
    if (key === "/" && !event.ctrl && !event.meta && !event.alt) {
      layersState.searchEditing = true;
      layersState.renamingLayerId = null;
      return true;
    }
    const doc = currentDoc();
    const layerRows = buildLayerRows(doc, layersState, layersProviders());
    const metrics = layersOverlayMetrics(cols, rows, doc, layersState, layersProviders(), layersOptionsNow(doc));
    const foundIndex = layerRows.findIndex((row) => row.rowId === layersState.selectedLayerId);
    const currentIndex = foundIndex < 0 ? 0 : foundIndex;
    const selectIndex = (index: number): void => {
      if (layerRows.length === 0) return;
      const target = layerRows[clamp(index, 0, layerRows.length - 1)]!;
      layersState.selectedLayerId = target.rowId;
      layersState.selectedNodeId = target.nodeId;
      if (index < layersState.scrollTop) layersState.scrollTop = index;
      else if (index >= layersState.scrollTop + metrics.listHeight) {
        layersState.scrollTop = index - metrics.listHeight + 1;
      }
      layersState.scrollTop = clamp(layersState.scrollTop, 0, metrics.maxScroll);
    };
    const selected = layerRows[currentIndex] ?? null;
    if (event.alt && (key === "ArrowUp" || key === "ArrowDown") && selected?.kind === "layer") {
      return handleLayersAction(key === "ArrowUp" ? "layersMoveUp" : "layersMoveDown", {
        rowId: selected.rowId,
        layerId: selected.layerId,
      });
    }
    if (key === "ArrowUp") {
      selectIndex(foundIndex < 0 ? layerRows.length - 1 : currentIndex - 1);
      return true;
    }
    if (key === "ArrowDown") {
      selectIndex(foundIndex < 0 ? 0 : currentIndex + 1);
      return true;
    }
    if (key === "Home") {
      selectIndex(0);
      return true;
    }
    if (key === "End") {
      selectIndex(layerRows.length - 1);
      return true;
    }
    if (key === "ArrowLeft" || key === "ArrowRight") {
      if (selected?.hasChildren) {
        const wantExpanded = key === "ArrowRight";
        const keyId = selected.treeKey ?? null;
        if (selected.treeKind === "layer") {
          if (wantExpanded) layersState.expandedIds.add(selected.layerId);
          else layersState.expandedIds.delete(selected.layerId);
        } else if (selected.treeKind === "stack" && selected.stackId) {
          if (wantExpanded) {
            layersState.expandedStacks.add(selected.stackId);
            layersState.expandedIds.add(selected.stackId);
            layersState.expandedIds.add(`${"node"}:${selected.stackId}`);
          } else {
            layersState.expandedStacks.delete(selected.stackId);
            layersState.expandedIds.delete(selected.stackId);
            layersState.expandedIds.delete(`${"node"}:${selected.stackId}`);
          }
        } else if (keyId) {
          if (wantExpanded) layersState.expandedIds.add(keyId);
          else layersState.expandedIds.delete(keyId);
        }
      }
      return true;
    }
    if (key === "Enter" || key === " ") {
      return selected ? activateLayerRow(selected) : true;
    }
    if (key === "F2" || (key === "r" && !event.ctrl && !event.meta && !event.alt)) {
      return beginLayerRename();
    }
    if (key === "Delete" || key === "Backspace") {
      return handleLayersAction("layersDelete", selected ? { rowId: selected.rowId } : {});
    }
    if ((key === "d" || key === "D") && (event.ctrl || event.meta)) {
      return handleLayersAction("layersDuplicate", selected ? { rowId: selected.rowId } : {});
    }
    if (key === "n" && !event.ctrl && !event.meta && !event.alt) {
      return handleLayersAction("layersNew", {});
    }
    if (key === "g" && !event.ctrl && !event.meta && !event.alt) {
      return handleLayersAction("layersGroup", selected ? { rowId: selected.rowId } : {});
    }
    if (key === "u" && !event.ctrl && !event.meta && !event.alt) {
      return handleLayersAction("layersUngroup", selected ? { rowId: selected.rowId } : {});
    }
    if (key === "f" && !event.ctrl && !event.meta && !event.alt) {
      return handleLayersAction("layersFit", {});
    }
    if (selected && (key === "-" || key === "+" || key === "=") && !event.alt) {
      return handleLayersAction(
        key === "-" ? "layersOpacityMinus" : "layersOpacityPlus",
        { rowId: selected.rowId },
      );
    }
    return true;
  }

  function handleOverlayClick(hit: TuiHitTarget | null, event: TuiPointerEvent): boolean {
    void event;
    if (helpState.open) {
      if (!hit) return true;
      if (hit.action === "helpClose" || hit.action === "helpBackdrop") closeHelp();
      return true;
    }
    if (settingsState.open) {
      if (!hit || hit.kind !== "overlay") return true;
      if (hit.action === "settingsBackdrop") {
        closePipeSettings();
        return true;
      }
      return handleSettingsPointerAction(hit);
    }
    if (layersState.open) {
      if (!hit || hit.kind !== "overlay") return true;
      if (hit.action === "layersBackdrop") {
        closeLayers();
        return true;
      }
      return handleLayersAction(hit.action ?? "", { ...(hit.meta ?? {}) });
    }
    return false;
  }

  function handleOverlayWheel(event: TuiPointerEvent): boolean {
    const delta = (event.deltaY ?? 0) || (event.deltaX ?? 0);
    const step = delta === 0 ? 0 : Math.sign(delta) * 3;
    if (helpState.open) {
      const shortcuts = host?.shortcuts?.list();
      const metrics = helpOverlayMetrics(cols, rows, i18n, shortcuts);
      helpState.scrollTop = clamp(helpState.scrollTop + step, 0, metrics.maxScroll);
      return true;
    }
    if (settingsState.open) {
      const metrics = settingsOverlayMetrics(
        cols,
        rows,
        currentDoc(),
        settingsState,
        settingsProviders(),
        i18n,
        embeddedSettingsPanelNow(),
      );
      settingsState.scrollTop = clamp(settingsState.scrollTop + step, 0, metrics.maxScroll);
      return true;
    }
    if (layersState.open) {
      const metrics = layersOverlayMetrics(cols, rows, currentDoc(), layersState, layersProviders(), layersOptionsNow());
      layersState.scrollTop = clamp(layersState.scrollTop + step, 0, metrics.maxScroll);
      return true;
    }
    return false;
  }

  function handleLayoutKey(event: TuiKeyEvent): boolean {
    const doc = currentDoc();
    const key = normalizeKeyName(event.key);
    const ctrl = event.ctrl === true;
    const alt = event.alt === true;
    const shift = event.shift === true;
    const meta = event.meta === true;
    if (ctrl && shift && key === "Enter") {
      toggleInputExclusive();
      return true;
    }
    if (inputExclusive) return false;
    if (key === "Escape") {
      if (activeDrag) {
        finishDrag(false);
        pointerDown = null;
        return true;
      }
      if (pickedNodeId) {
        pickedNodeId = null;
        return true;
      }
      return false;
    }
    if (resolveInputPriority(doc).shortcuts[0] !== "layout") return false;
    if (key === "F1" || (key === "?" && !ctrl && !meta) || (alt && key === "/")) {
      toggleHelp();
      return true;
    }
    if (key === "p" && !alt && !ctrl && !meta && !shift) {
      return pickActiveNode();
    }
    const mod = modifierKey;
    if (mod !== null) {
      const resolved = resolveLayoutKey(
        { key, altKey: alt, ctrlKey: ctrl, shiftKey: shift, metaKey: meta },
        { modifier: mod },
      );
      if (resolved) {
        if (resolved.kind === "inert") return true;
        if (resolved.kind === "focus") {
          const plan = planLayoutAction(doc, geometryNow(doc), { type: "focus", direction: resolved.direction });
          if (plan.commands.length > 0) commit(plan.commands, plan.label);
          return true;
        }
        if (resolved.kind === "movePane") {
          const plan = planLayoutAction(doc, geometryNow(doc), { type: "movePane", direction: resolved.direction });
          if (plan.commands.length > 0) commit(plan.commands, plan.label);
          return true;
        }
        if (resolved.kind === "movePipe") {
          const plan = planLayoutAction(doc, geometryNow(doc), { type: "movePipe", direction: resolved.direction });
          if (plan.commands.length > 0) commit(plan.commands, plan.label);
          return true;
        }
        if (resolved.kind === "resize") {
          const plan = planLayoutAction(doc, geometryNow(doc), {
            type: "resize",
            delta: (resolved.grow ? 1 : -1) * 60 * resolved.factor,
          });
          if (plan.commands.length > 0) {
            const changed = commit(plan.commands, plan.label);
            if (changed) flashResizeForCommands(currentDoc(), plan.commands);
          }
          return true;
        }
      }
      const hasMod = mod === "Alt" ? alt : mod === "Control" ? ctrl : meta;
      if (hasMod) {
        const lower = key.length === 1 ? key.toLowerCase() : key;
        if (key === "PageUp" || key === "PageDown") {
          const plan = planLayoutAction(doc, geometryNow(doc), {
            type: "focusRelativeLayer",
            step: key === "PageUp" ? 1 : -1,
          });
          if (plan.commands.length > 0) commit(plan.commands, plan.label);
          return true;
        }
        if (lower === "t" && !shift && !ctrl && !meta) return addPaneAtActive();
        if (lower === "q" && !shift) return closePaneById(activePaneIdOf(doc));
        if (lower === "q" && shift) {
          const active = activePaneIdOf(doc);
          const pipe = active ? parentPipeOf(doc, active) : null;
          if (!pipe || isRootPipe(doc, pipe.id) || !resolvePipeUngroupable(pipe)) return true;
          return commit([{ type: "removePipe", pipeId: pipe.id }], `removePipe ${pipe.id}`);
        }
        if (lower === "w" && !shift) return togglePipeFlow(activePipeIdOf(doc));
        if (lower === "t" && shift) return cycleStripPosition(activePipeIdOf(doc));
        if (lower === "g" && !ctrl && !meta) return groupActivePane();
        if (lower === "u" && !ctrl && !meta) return dissolveActivePipe();
        if (lower === "z" && !ctrl && !meta) return undoAction(shift);
        if (lower === "v" && !ctrl && !meta) {
          host?.onToggleFloating?.(activePaneIdOf(doc) ?? undefined);
          return true;
        }
        if (lower === "r" && !ctrl && !meta && !shift) {
          host?.onOpenShell?.();
          return Boolean(host?.onOpenShell);
        }
        if ((lower === "s" || key === ",") && !ctrl && !meta) {
          const pipeId = activePipeIdOf(doc);
          return pipeId ? openPipeSettings(pipeId, "tabs") : false;
        }
        if (lower === "l" && shift && !ctrl && !meta) {
          toggleLayers();
          return true;
        }
        if (lower === "f" && !ctrl && !meta) {
          if (shift) fillMode = "none";
          else fillMode = fillMode === "none" ? "fill" : fillMode === "fill" ? "expand" : "none";
          return true;
        }
        if (/^[1-9]$/.test(key) && !shift) {
          const layer = doc.layers[Number(key) - 1];
          return layer ? focusLayerById(layer.id) : false;
        }
      }
    }
    return false;
  }

  function processClickEvent(event: TuiPointerEvent): boolean {
    const button = event.button ?? "left";
    if (button === "right") {
      if (settingsState.open || layersState.open || helpState.open) return true;
      return handlePointerClick(event);
    }
    if (
      (capabilities.pointer === "click" || capabilities.pointer === "full") &&
      !settingsState.open &&
      !helpState.open
    ) {
      const hit = ensureRender().hitMap.hitTest(event.col, event.row);
      const doubleCandidate = Boolean(
        hit &&
          (hit.kind === "splitter-flow" ||
            hit.kind === "pane-title" ||
            hit.kind === "pane-body" ||
            (layersState.open && hit.kind === "overlay" && hit.action === "layersSelect")),
      );
      if (!doubleCandidate) {
        lastClick = null;
        return handlePointerClick(event);
      }
      const interval = resolveDoubleClickInterval(currentDoc());
      const key = hit ? `${hit.kind}:${hit.nodeId ?? hit.paneId ?? hit.pipeId ?? ""}:${hit.action ?? ""}` : "";
      const isDouble = Boolean(
        lastClick &&
          lastClick.key === key &&
          lastClick.col === event.col &&
          lastClick.row === event.row &&
          Math.abs(now() - lastClick.time) <= interval,
      );
      lastClick = { col: event.col, row: event.row, key, time: now() };
      if (isDouble) {
        lastClick = null;
        return handleDoubleClick(event);
      }
    }
    return handlePointerClick(event);
  }

  function stepModHierarchy(doc: LayoutDoc, hit: TuiHitTarget | null, direction: -1 | 1): boolean {
    const current =
      modTargetId ??
      deepestNodeAt(doc, hit) ??
      activePaneIdOf(doc) ??
      activePipeIdOf(doc);
    if (!current) return false;
    const currentDocNode = doc.nodes[current];
    if (!currentDocNode) return false;
    if (direction < 0) {
      // Scroll up → shallower ancestor, stopping at a root's direct child.
      const parent = parentPipeOf(doc, current);
      if (!parent) return true;
      if (isRootPipe(doc, parent.id)) return true;
      modTargetId = parent.id;
      return true;
    }
    // Scroll down → deeper descendant (toward active pane / first child).
    if (currentDocNode.kind === "pane") return true;
    if (currentDocNode.kind === "pipe") {
      if (currentDocNode.children.length === 0) return true;
      const activePane = activePaneIdOf(doc);
      let nextId: NodeId | null = null;
      if (activePane && isAncestor(doc, currentDocNode.id, activePane)) {
        for (const childId of currentDocNode.children) {
          if (childId === activePane || isAncestor(doc, childId, activePane)) {
            nextId = childId;
            break;
          }
        }
      }
      if (!nextId) {
        nextId =
          currentDocNode.children.find((childId) => Boolean(doc.nodes[childId])) ?? null;
      }
      if (!nextId) return true;
      const childNode = doc.nodes[nextId];
      if (childNode?.kind === "pipe" || childNode?.kind === "pane") {
        modTargetId = nextId;
      } else {
        const pane = firstPaneInSubtree(doc, nextId);
        if (pane) modTargetId = pane;
      }
      return true;
    }
    if (currentDocNode.kind === "stack") {
      const activePane = activePaneIdOf(doc);
      for (let index = currentDocNode.items.length - 1; index >= 0; index -= 1) {
        const item = currentDocNode.items[index]!;
        const node = doc.nodes[item.nodeId];
        if (!node) continue;
        if (
          activePane &&
          (item.nodeId === activePane || isAncestor(doc, item.nodeId, activePane))
        ) {
          if (node.kind === "pane" || node.kind === "pipe") modTargetId = node.id;
          else {
            const pane = firstPaneInSubtree(doc, node.id);
            if (pane) modTargetId = pane;
          }
          return true;
        }
      }
      const first = currentDocNode.items.at(-1)?.nodeId;
      if (first) {
        const pane =
          doc.nodes[first]?.kind === "pane" ? first : firstPaneInSubtree(doc, first);
        if (pane) modTargetId = pane;
      }
      return true;
    }
    return true;
  }

  function handlePointerEvent(event: TuiPointerEvent): boolean {
    if (event.kind === "wheel") {
      if (handleOverlayWheel(event)) return true;
      if (capabilities.pointer === "none") return false;
      if (resolveInputPriority(currentDoc()).gestures[0] !== "layout") return false;
      const result = ensureRender();
      const hit = result.hitMap.hitTest(event.col, event.row);
      const doc = currentDoc();
      const wheelDelta = (event.deltaY ?? 0) || (event.deltaX ?? 0);
      if (
        capabilities.pointer === "full" &&
        modifierEventActive(event) &&
        wheelDelta !== 0
      ) {
        if (stepModHierarchy(doc, hit, wheelDelta < 0 ? -1 : 1)) return true;
      }
      const stage = stageMetrics(doc);
      const deltaY = event.deltaY ?? 0;
      const paneId =
        hit?.paneId ??
        (hit?.nodeId && doc.nodes[hit.nodeId]?.kind === "pane"
          ? hit.nodeId
          : null);
      if (paneId && deltaY !== 0) {
        const cells = paneBodyCells(doc, paneId, stage);
        if (cells) {
          const current = paneScrollOffsets.get(paneId) ?? 0;
          const rows = paneContentLineCount(doc, paneId, cells.width, cells.height, current);
          const maxPx = Math.max(0, rows - cells.height) * stage.cellHeightPx;
          if (maxPx > 0) {
            const step = Math.sign(deltaY) * stage.cellHeightPx * Math.max(1, Math.abs(deltaY));
            const next = clamp(current + step, 0, maxPx);
            if (next !== current) {
              if (next === 0) paneScrollOffsets.delete(paneId);
              else paneScrollOffsets.set(paneId, next);
              return true;
            }
          }
        }
      }
      let pipeId: NodeId | null = hit?.pipeId ?? null;
      if (!pipeId && hit?.paneId) pipeId = parentPipeOf(doc, hit.paneId)?.id ?? null;
      if (!pipeId && hit?.nodeId) pipeId = parentPipeOf(doc, hit.nodeId)?.id ?? null;
      if (!pipeId) pipeId = activePipeIdOf(doc);
      if (!pipeId) return false;
      const pipe = getPipe(doc, pipeId);
      if (!pipe) return false;
      const delta = pipe.flowAxis === "x"
        ? (event.deltaX ?? event.deltaY ?? 0)
        : (event.deltaY ?? event.deltaX ?? 0);
      if (delta === 0) return false;
      const cell = pipe.flowAxis === "x" ? stage.cellWidthPx : stage.cellHeightPx;
      const box = computeGeometry(doc, stage.layoutOptions).byId.get(pipeId);
      const max = box && box.kind === "pipe" ? pipeMaxScroll(box) : 0;
      const next = clamp((scrollOffsets.get(pipeId) ?? 0) + delta * cell * 3, 0, max);
      if (next === 0) scrollOffsets.delete(pipeId);
      else scrollOffsets.set(pipeId, next);
      return true;
    }
    if (event.kind === "down") {
      if (settingsState.open || layersState.open || helpState.open) {
        const hit = ensureRender().hitMap.hitTest(event.col, event.row);
        if (layersState.open && hit?.action === "layersDragTitle") {
          layersTitleDrag = {
            startCol: event.col,
            startRow: event.row,
            startOffsetX: layersState.offsetX,
            startOffsetY: layersState.offsetY,
          };
          pointerDown = null;
          return true;
        }
        pointerDown = {
          col: event.col,
          row: event.row,
          time: now(),
          button: event.button ?? "left",
          alt: event.alt === true,
          ctrl: event.ctrl === true,
          shift: event.shift === true,
          meta: event.meta === true,
          hit,
          potential: null,
          potentialHit: null,
        };
        return true;
      }
      if (capabilities.pointer === "none") return false;
      if (resolveInputPriority(currentDoc()).gestures[0] !== "layout") return false;
      const result = ensureRender();
      const hit = result.hitMap.hitTest(event.col, event.row);
      const doc = currentDoc();
      const button = event.button ?? "left";
      if (button === "right") {
        if (capabilities.pointer === "full" && modifierEventActive(event)) {
          const target = modTargetId ?? deepestNodeAt(doc, hit);
          if (target && doc.nodes[target]) {
            pointerDown = {
              col: event.col,
              row: event.row,
              time: now(),
              button,
              alt: event.alt === true,
              ctrl: event.ctrl === true,
              shift: event.shift === true,
              meta: event.meta === true,
              hit,
              potential: "mod-resize",
              potentialHit: hit,
              dragSourceId: target,
            };
            suppressExplicitClick = false;
            return true;
          }
        }
        const id = hit?.nodeId ?? hit?.paneId ?? null;
        if (id) {
          pickedNodeId = pickedNodeId === id ? null : id;
          return true;
        }
        return false;
      }
      let potential: DragKind | null = null;
      let dragSourceId: NodeId | undefined;
      const modLeft =
        capabilities.pointer === "full" &&
        button === "left" &&
        !pickedNodeId &&
        modifierEventActive(event) &&
        Boolean(hit) &&
        (hit!.kind === "pane-body" ||
          hit!.kind === "pane-title" ||
          hit!.kind === "strip-tab" ||
          hit!.kind === "strip-drag");
      if (modLeft && hit) {
        const source = modTargetId ?? deepestNodeAt(doc, hit);
        if (source && doc.nodes[source]) {
          potential = "pane";
          dragSourceId = source;
        }
      }
      if (!potential && capabilities.pointer === "full" && button === "left" && hit) {
        if ((hit.kind === "pane-title" || hit.kind === "strip-tab") && !pickedNodeId) potential = "pane";
        else if (hit.kind === "splitter-flow" || hit.kind === "splitter-cross") potential = "resize";
        else if (hit.kind === "strip-drag" && hit.layerId) {
          const layer = getLayer(doc, hit.layerId);
          const win = layer ? resolveLayerWindow(layer) : null;
          if (win && win.state !== "minimized" && win.state !== "maximized") potential = "window-move";
        } else if (hit.kind === "window-resize") potential = "window-resize";
      }
      if (capabilities.pointer === "full" && button === "middle" && event.alt) potential = "alt-middle";
      pointerDown = {
        col: event.col,
        row: event.row,
        time: now(),
        button,
        alt: event.alt === true,
        ctrl: event.ctrl === true,
        shift: event.shift === true,
        meta: event.meta === true,
        hit,
        potential,
        potentialHit: hit,
        ...(dragSourceId ? { dragSourceId } : {}),
      };
      suppressExplicitClick = false;
      return true;
    }
    if (event.kind === "move") {
      if (layersTitleDrag) {
        const dx = event.col - layersTitleDrag.startCol;
        const dy = event.row - layersTitleDrag.startRow;
        const clampedOffset = clampLayersOffset(
          cols,
          rows,
          layersTitleDrag.startOffsetX + dx,
          layersTitleDrag.startOffsetY + dy,
        );
        layersState.offsetX = clampedOffset.offsetX;
        layersState.offsetY = clampedOffset.offsetY;
        renderPreview();
        return true;
      }
      if (activeDrag) {
        updateDrag(event);
        renderPreview();
        return true;
      }
      if (pointerDown && pointerDown.potential && pointerDown.potentialHit) {
        const dc = event.col - pointerDown.col;
        const dr = event.row - pointerDown.row;
        if (dc !== 0 || dr !== 0) {
          if (beginDrag(pointerDown.potential, pointerDown, event, pointerDown.potentialHit)) {
            updateDrag(event);
            renderPreview();
            return true;
          }
        }
      }
      if (
        modifierEventActive(event) &&
        capabilities.pointer === "full" &&
        !settingsState.open &&
        !layersState.open &&
        !helpState.open &&
        resolveInputPriority(currentDoc()).gestures[0] === "layout"
      ) {
        const doc = currentDoc();
        const hit = ensureRender().hitMap.hitTest(event.col, event.row);
        const deepest = deepestNodeAt(doc, hit);
        let next = deepest;
        if (modTargetId && deepest && doc.nodes[modTargetId]) {
          if (modTargetId === deepest || isAncestor(doc, modTargetId, deepest)) {
            next = modTargetId;
          }
        }
        if (next !== modTargetId) {
          modTargetId = next && doc.nodes[next] ? next : null;
          return true;
        }
      } else if (modTargetId) {
        modTargetId = null;
        return true;
      }
      return false;
    }
    if (event.kind === "up") {
      if (layersTitleDrag) {
        layersTitleDrag = null;
        pointerDown = null;
        return true;
      }
      if (activeDrag) {
        const handled = finishDrag(true);
        pointerDown = null;
        return handled;
      }
      const down = pointerDown;
      pointerDown = null;
      if (!down) return false;
      if (settingsState.open || layersState.open || helpState.open) {
        return handlePointerClick({
          ...event,
          kind: "click",
          button: down.button as import("./types.ts").TuiMouseButton,
          alt: down.alt,
          ctrl: down.ctrl,
          shift: down.shift,
          meta: down.meta,
        });
      }
      if (down.button === "left") {
        const handled = processClickEvent({
          ...event,
          kind: "click",
          button: down.button as import("./types.ts").TuiMouseButton,
          alt: down.alt,
          ctrl: down.ctrl,
          shift: down.shift,
          meta: down.meta,
        });
        suppressExplicitClick = true;
        return handled;
      }
      return true;
    }
    if (event.kind === "click") {
      if (suppressExplicitClick) {
        suppressExplicitClick = false;
        return true;
      }
      return processClickEvent(event);
    }
    if (event.kind === "double-click") return handleDoubleClick(event);
    return false;
  }

  function handleKeyEvent(event: TuiKeyEvent): boolean {
    if (
      event.ctrl === true &&
      event.shift === true &&
      normalizeKeyName(event.key) === "Enter"
    ) {
      toggleInputExclusive();
      return true;
    }
    if (helpState.open) {
      const key = normalizeKeyName(event.key);
      const shortcuts = host?.shortcuts?.list();
      const metrics = helpOverlayMetrics(cols, rows, i18n, shortcuts);
      if (
        key === "Escape" ||
        key === "F1" ||
        (key === "?" && !event.ctrl && !event.meta) ||
        (event.alt && key === "/")
      ) {
        closeHelp();
        return true;
      }
      if (key === "ArrowUp") {
        helpState.scrollTop = clamp(helpState.scrollTop - 1, 0, metrics.maxScroll);
        return true;
      }
      if (key === "ArrowDown") {
        helpState.scrollTop = clamp(helpState.scrollTop + 1, 0, metrics.maxScroll);
        return true;
      }
      if (key === "PageUp") {
        helpState.scrollTop = clamp(helpState.scrollTop - Math.max(1, metrics.bodyRows - 1), 0, metrics.maxScroll);
        return true;
      }
      if (key === "PageDown") {
        helpState.scrollTop = clamp(helpState.scrollTop + Math.max(1, metrics.bodyRows - 1), 0, metrics.maxScroll);
        return true;
      }
      return true;
    }
    if (settingsState.open) return handleSettingsKey(event);
    if (layersState.open) return handleLayersKey(event);
    return handleLayoutKey(event);
  }

  function dispatchEvent(event: TuiEvent): boolean {
    if (destroyed) return false;
    if (event.type === "resize") {
      cols = Math.max(1, Math.floor(finiteOr(event.cols, cols)));
      rows = Math.max(1, Math.floor(finiteOr(event.rows, rows)));
      clampCameraNow();
      clampScrollState();
      return true;
    }
    if (event.type === "key") return handleKeyEvent(event);
    if (event.type === "text") {
      if (settingsState.open && settingsState.editingField) {
        if (settingsEditSelected) {
          settingsState.editingField.buffer = event.text;
          settingsEditSelected = false;
        } else {
          settingsState.editingField.buffer += event.text;
        }
        return true;
      }
      if (layersState.open && layersState.searchEditing) {
        layersState.query += event.text;
        layersState.scrollTop = 0;
        return true;
      }
      if (layersState.open && layersState.renamingLayerId) {
        if (layerRenameSelected) {
          layersState.renameBuffer = event.text;
          layerRenameSelected = false;
        } else {
          layersState.renameBuffer += event.text;
        }
        return true;
      }
      // Printable characters from ANSI terminal parsers arrive as `text` events;
      // forward single-character presses (and typed text in overlays) to the key
      // router so shortcuts like `?`, `p`, and Layers/Settings hotkeys work in TTYs.
      let handled = false;
      for (const ch of event.text) {
        if (handleKeyEvent({ type: "key", key: ch, text: ch })) handled = true;
      }
      return handled;
    }
    if (event.type === "pointer") return handlePointerEvent(event);
    return false;
  }

  function revealLayer(layerId: LayerId): void {
    const doc = currentDoc();
    const layer = getLayer(doc, layerId);
    if (!layer) return;
    const stage = stageMetrics(doc);
    const frame = canvasFrameForLayer(layer, stage.viewportPx.width, stage.viewportPx.height);
    camera = canvasCameraForRect(frame, stage.viewportPx, canvasBoundsOf(doc));
  }

  function fitCamera(): void {
    const doc = currentDoc();
    const stage = stageMetrics(doc);
    const bounds = canvasBoundsOf(doc);
    if (!bounds) {
      camera = clampCanvasCamera({ x: 0, y: 0 }, bounds, stage.viewportPx);
      return;
    }
    camera = clampCanvasCamera(
      {
        x: (bounds.left + bounds.right) / 2 - stage.viewportPx.width / 2,
        y: (bounds.top + bounds.bottom) / 2 - stage.viewportPx.height / 2,
      },
      bounds,
      stage.viewportPx,
    );
  }

  function update(doc: LayoutDoc): void {
    internalHistory.reset(doc);
    if (settingsState.open && settingsState.pipeId && !getPipe(doc, settingsState.pipeId)) {
      settingsState.pipeId = activePipeIdOf(doc);
    }
    if (settingsState.open && !settingsState.pipeId) settingsState.open = false;
    if (layersState.open) {
      const expanded = collectStackIdsForExpansion(doc, layersState.showHidden);
      layersState.expandedStacks = new Set([
        ...layersState.expandedStacks,
        ...expanded,
      ]);
      layersState.expandedIds = new Set([
        ...layersState.expandedIds,
        ...expanded,
      ]);
      syncLayerSelection(doc);
    }
    syncTransientAfterDocChange();
  }

  render();

  const controls: TuiLayoutControls = {
    getCamera: () => ({ ...camera }),
    setCamera: (next) => {
      camera = clampCanvasCamera(next, canvasBoundsOf(), stageMetrics().viewportPx);
    },
    panCamera: (dx, dy) => {
      camera = panCanvasCamera(camera, dx, dy, canvasBoundsOf(), stageMetrics().viewportPx);
    },
    fitCamera,
    revealLayer,
    getCanvasBounds: () => {
      const bounds = canvasBoundsOf();
      return bounds ? { ...bounds } : null;
    },
    moveElements: (targets, delta, moveOptions) => {
      const plan = planElementsMove(currentDoc(), targets, delta, moveOptions);
      if (plan.commands.length === 0) return false;
      return commit(plan.commands, "moveElements");
    },
    getMoveLinkedLayers: () => [...moveLinkedLayers],
    setMoveLinkedLayers: (ids) => {
      moveLinkedLayers.clear();
      const doc = currentDoc();
      for (const id of ids) if (getLayer(doc, id)) moveLinkedLayers.add(id);
    },
    toggleMoveLinkedLayer: (id) => {
      if (moveLinkedLayers.has(id)) {
        moveLinkedLayers.delete(id);
        return false;
      }
      if (getLayer(currentDoc(), id)) {
        moveLinkedLayers.add(id);
        return true;
      }
      return false;
    },
    getFillMode: () => fillMode,
    setFillMode: (mode) => {
      fillMode = mode === "fill" || mode === "expand" ? mode : "none";
    },
    getTheme: () => themeOption,
    setTheme,
    getDensity: () => densityOption,
    setDensity,
    getI18n: () => i18n,
    setI18n: (next) => {
      i18n = next;
    },
    getInputExclusive: () => inputExclusive,
    setInputExclusive,
    toggleInputExclusive,
    getModifierKey: () => modifierKey,
    setModifierKey: (mod) => {
      modifierKey = mod;
    },
    getShowHidden: () => showHidden,
    setShowHidden: setShowHiddenValue,
    getPickedNodeId: () => pickedNodeId,
    pickNode: (id) => {
      if (id === null) {
        pickedNodeId = null;
        return;
      }
      pickedNodeId = currentDoc().nodes[id] ? id : null;
    },
    cancelPick: () => {
      pickedNodeId = null;
    },
    showToast,
  };

  const overlays: TuiLayoutOverlays = {
    openPipeSettings,
    closePipeSettings,
    getSettingsState: () => ({
      ...settingsState,
      editingField: settingsState.editingField ? { ...settingsState.editingField } : null,
    }),
    openLayers,
    closeLayers,
    toggleLayers,
    isLayersOpen: () => layersState.open,
    getLayersState: () => ({
      ...layersState,
      expandedStacks: new Set(layersState.expandedStacks),
    }),
    openHelp,
    closeHelp,
    toggleHelp,
    isHelpOpen: () => helpState.open,
  };

  return {
    getDoc: () => currentDoc(),
    update,
    resize: (nextCols, nextRows) => {
      cols = Math.max(1, Math.floor(finiteOr(nextCols, cols)));
      rows = Math.max(1, Math.floor(finiteOr(nextRows, rows)));
      clampCameraNow();
      clampScrollState();
    },
    render,
    getLastRender: () => lastRender,
    dispatchEvent,
    dispatchCommands: (commands) => commit(commands),
    destroy: () => {
      destroyed = true;
      activeDrag = null;
      pointerDown = null;
      layersTitleDrag = null;
      resizeFlash = null;
      dropIndicator = null;
      dragPreview = null;
      scrollOffsets.clear();
      paneScrollOffsets.clear();
      moveLinkedLayers.clear();
      settingsState.open = false;
      layersState.open = false;
      helpState.open = false;
      lastRender = null;
      lastRenderDoc = null;
      previousGrid = null;
    },
    controls,
    overlays,
  };
}
