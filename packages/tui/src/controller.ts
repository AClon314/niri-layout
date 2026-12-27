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
import { resolveTuiStage, type TuiStageMetrics } from "./metrics.ts";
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
  SETTINGS_TABS,
  STRIP_POSITION_OPTIONS,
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

type DragKind = "pane" | "resize" | "window-move" | "window-resize" | "alt-middle";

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
  let destroyed = false;

  let activeDrag: ActiveDrag | null = null;
  let pointerDown: PointerDownState | null = null;
  let suppressExplicitClick = false;
  let lastClick: { col: number; row: number; key: string; time: number } | null = null;
  let settingsEditSelected = false;
  let layerRenameSelected = false;
  let dragPreview: { col: number; row: number; label: string } | null = null;
  let dropIndicator: TuiDropIndicator | null = null;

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
    commit([{ type: "reset-layout", doc: createLayout() }], "reset-layout");
  }

  function setShowHiddenValue(value: boolean): void {
    showHidden = value;
    settingsState.showHidden = value;
    layersState.showHidden = value;
    if (value && layersState.open) {
      layersState.expandedStacks = new Set([
        ...layersState.expandedStacks,
        ...collectStackIdsForExpansion(currentDoc(), true),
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
        { type: "insert-pane", pane, parentId: pipe.id, index: pipe.children.length },
        { type: "focus-pane", paneId: pane.id },
      ],
      `insert-pane ${pane.id}`,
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
    return commit(insertionCommands(plan, pane), `insert-pane ${pane.id}`);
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
    return commit([{ type: "remove-pane", paneId }], `remove-pane ${paneId}`);
  }

  function focusPaneById(paneId: NodeId | null): boolean {
    if (!paneId) return false;
    const doc = currentDoc();
    const pane = doc.nodes[paneId];
    if (!pane || pane.kind !== "pane") return false;
    return commit([{ type: "focus-pane", paneId }], `focus-pane ${paneId}`);
  }

  function focusLayerById(layerId: LayerId): boolean {
    return commit([{ type: "focus-layer", layerId }], `focus-layer ${layerId}`);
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
      [{ type: "set-pipe-traits", pipeId: pipe.id, patches: [{ trait: "flow", value: next }] }],
      `set-pipe-flow ${pipe.id} ${next}`,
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
      [{ type: "set-pipe-traits", pipeId: pipe.id, patches: [{ trait: "stripPosition", value: next }] }],
      `set-pipe-strip-position ${pipe.id} ${next}`,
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
            type: "group-panes",
            paneIds: [active, partner],
            pipe: newPipe,
            parentId: parent.id,
            index: pos.index,
            anchorPaneId: active,
          }
        : {
            type: "wrap-pane",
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
    return commit([command], partner ? `group-panes ${active}` : `wrap-pane ${active}`);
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
    const command: LayoutCommand = { type: "dissolve-pipe", pipeId: pipe.id };
    const reason = validateCommand(doc, command);
    if (reason !== null) {
      showToast(reason);
      return false;
    }
    return commit([command], `dissolve-pipe ${pipe.id}`);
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
    const pipe = getPipe(currentDoc(), pipeId);
    if (!pipe) return false;
    settingsState.open = true;
    settingsState.pipeId = pipe.id;
    settingsState.activeTab = normalizeTabId(tabId);
    settingsState.selectedIndex = 0;
    settingsState.scrollTop = 0;
    settingsState.showHidden = showHidden;
    settingsState.editingField = null;
    settingsState.capturingShortcutId = null;
    settingsState.importError = null;
    layersState.open = false;
    layersState.renamingLayerId = null;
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
    layersState.expandedStacks = collectStackIdsForExpansion(doc, layersState.showHidden);
    settingsState.open = false;
    settingsState.editingField = null;
    helpState.open = false;
    syncLayerSelection(doc);
  }

  function closeLayers(): void {
    layersState.open = false;
    layersState.renamingLayerId = null;
    layersState.renameBuffer = "";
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
      return applyCommands(doc, [{ type: "set-node-size", nodeId: active, size: "fill" }], stage.commandBounds).doc;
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
    return applyCommands(doc, [{ type: "resize-nodes", sizes }], stage.commandBounds).doc;
  }

  function render(): TuiFrame {
    const doc = currentDoc();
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
      renderSettingsOverlay(grid, cols, rows, doc, settingsState, hitMap, theme, i18n, settingsProviders());
    } else if (layersState.open) {
      renderLayersOverlay(grid, cols, rows, doc, layersState, hitMap, theme, i18n, layersProviders());
    }
    if (toast) {
      if (now() <= toast.expires) renderToast(grid, cols, rows, toast.message, theme);
      else toast = null;
    }
    const frame = grid.toFrame(previousGrid ?? undefined);
    previousGrid = grid;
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
      let command: LayoutCommand = { type: "move-pipe", pipeId: sourceId, parentId: destParent.id, index };
      if (validateCommand(doc, command) !== null) {
        command = { type: "move-pipe", pipeId: sourceId, parentId: destParent.id };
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
      const command: LayoutCommand = { type: "move-pane", paneId: sourceId, parentId: parent.id, index };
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
        type: "wrap-pane",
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
        type: "group-panes",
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
      const nodeId = hit.nodeId ?? hit.paneId ?? null;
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
      dragPreview = { col: event.col, row: event.row, label: `${field === "crossSize" ? "cross" : "size"} ${Math.round(startExtent)}` };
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
      dragPreview = { col: event.col, row: event.row, label: `resize ${win.width}×${win.height}` };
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
        drag.previewCommands = [{ type: "resize-nodes", sizes: [{ nodeId: drag.nodeId, crossSize: size }] }];
        dragPreview = { col: event.col, row: event.row, label: `cross ${Math.round(size)}` };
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
          { type: "resize-pair", firstId: drag.nodeId, firstSize: first, secondId: drag.nextNodeId, secondSize: second },
        ];
        dragPreview = { col: event.col, row: event.row, label: `pair ${Math.round(first)} / ${Math.round(second)}` };
        return;
      }
      const size = clampNodeSize(node, drag.axis, Math.round(drag.startExtent + deltaPx), bounds);
      drag.previewSize = size;
      drag.previewCommands = [{ type: "resize-node", nodeId: drag.nodeId, size }];
      dragPreview = { col: event.col, row: event.row, label: `size ${Math.round(size)}` };
      return;
    }
    if (drag.kind === "window-move") {
      const layer = getLayer(currentDoc(), drag.layerId);
      if (!layer) return;
      const nextWorld = {
        x: drag.startWorld.x + Math.round(dc * stage.cellWidthPx),
        y: drag.startWorld.y + Math.round(dr * stage.cellHeightPx),
      };
      drag.previewCommands = [{ type: "set-layer-world", layerId: drag.layerId, world: nextWorld }];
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
          type: "set-layer-window",
          layerId: drag.layerId,
          window: { width: Math.round(width), height: Math.round(height) },
        },
      ];
      dragPreview = { col: event.col, row: event.row, label: `window ${Math.round(width)}×${Math.round(height)}` };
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
      const first = Object.values(plan.layerPreviews)[0];
      dragPreview = {
        col: event.col,
        row: event.row,
        label: first ? `move ${Math.round(first.x)},${Math.round(first.y)}` : "move layers",
      };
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
            [{ type: "resize-nodes", sizes: [{ nodeId: drag.nodeId, crossSize: Math.round(drag.previewSize) }] }],
            `resize-cross ${drag.nodeId}`,
          );
        }
        return true;
      }
      if (drag.mode === "split" && drag.nextNodeId && drag.previewCommands.length > 0) {
        commit(drag.previewCommands, `resize-pair ${drag.nodeId}`);
        return true;
      }
      if (drag.previewSize !== undefined) {
        commit(
          [{ type: "resize-nodes", sizes: [{ nodeId: drag.nodeId, size: Math.round(drag.previewSize) }] }],
          `resize-node ${drag.nodeId}`,
        );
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
        commit(drag.previewCommands, "move-elements");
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
      const command: LayoutCommand = { type: "resize-nodes", sizes: [{ nodeId, crossSize: desired }] };
      if (validateCommand(doc, command) !== null) return false;
      return commit([command], `resize-cross ${nodeId}`);
    }
    const axis = parent.flowAxis;
    const current = axis === "x" ? box.width : box.height;
    const limits = nodeSizeLimits(node, axis, bounds);
    const desired = Math.round(Math.max(limits.min, Math.min(limits.max, current + step)));
    const command: LayoutCommand = { type: "resize-node", nodeId, size: desired };
    if (validateCommand(doc, command) !== null) return false;
    return commit([command], `resize-node ${nodeId}`);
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
      [{ type: "set-node-size", nodeId, size: atCap ? "fit" : targetSize }],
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
          return commit([{ type: "set-layer-window-state", layerId, state: "minimized" }], `minimize ${layerId}`);
        }
        if (action === "maximize") {
          return commit(
            [{ type: "set-layer-window-state", layerId, state: isLayerWindowMaximized(layer) ? "normal" : "maximized" }],
            `maximize ${layerId}`,
          );
        }
        if (action === "dock") {
          return commit([{ type: "set-layer-window", layerId, window: null }], `dock ${layerId}`);
        }
        if (action === "close") {
          const command: LayoutCommand = { type: "remove-layer", layerId };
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
            return commit([{ type: "remove-pipe", pipeId: node.id }], `remove-pipe ${node.id}`);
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
          return commit([{ type: "remove-pipe", pipeId: node.id }], `remove-pipe ${node.id}`);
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
        const commands: LayoutCommand[] = [{ type: "set-layer-window-state", layerId, state: "normal" }];
        if (validateCommand(doc, { type: "focus-layer", layerId }) !== null) {
          // focus-layer validates the pre-restore minimized state; check by
          // applying the restore first on a scratch doc instead of guessing.
          const restored = applyCommands(doc, commands, stageMetrics(doc).commandBounds).doc;
          if (validateCommand(restored, { type: "focus-layer", layerId }) === null) {
            commands.push({ type: "focus-layer", layerId });
          }
        } else {
          commands.push({ type: "focus-layer", layerId });
        }
        const changed = commit(commands, `restore-window ${layerId}`);
        revealLayer(layerId);
        return changed;
      }
      case "empty-canvas":
        return addPaneAtActive();
      case "splitter-flow":
      case "splitter-cross":
        return capabilities.pointer === "click" ? nudgeSplitter(hit, event) : false;
      case "overlay":
        return hit.action === "empty-hint-add" ? addPaneAtActive() : false;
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
      if (layersState.open && hit?.kind === "overlay" && hit.action === "layers-select") {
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
      return commit([{ type: "set-node-size", nodeId: paneId, size: next }], `title-double-click ${paneId}`);
    }
    if (hit.kind === "pane-body") return focusPaneById(hit.paneId ?? hit.nodeId ?? null);
    return false;
  }

  function setSettingsTab(tab: SettingsTabId): void {
    settingsState.activeTab = tab;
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
    else if (row.id.startsWith("global:")) {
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
    if (id.startsWith("global:")) {
      const field = id.slice("global:".length);
      const value = Number(buffer.trim());
      if (!Number.isFinite(value) || value <= 0) {
        showToast("Enter a positive number");
        return false;
      }
      const rounded = Math.round(value);
      const command: LayoutCommand = field === "doubleClickInterval"
        ? { type: "set-double-click-interval", interval: rounded }
        : { type: "set-long-press-duration", duration: rounded };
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
      type TraitPatch = Extract<LayoutCommand, { type: "set-pipe-traits" }>["patches"][number];
      const command: LayoutCommand = {
        type: "set-pipe-traits",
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
    type TraitPatch = Extract<LayoutCommand, { type: "set-pipe-traits" }>["patches"][number];
    const command: LayoutCommand = {
      type: "set-pipe-traits",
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
        type: "set-resize-mode",
        mode: cycleValue(RESIZE_MODE_OPTIONS, resolveResizeMode(doc), direction),
      };
    } else if (field === "titleDoubleClick") {
      const current = resolveTitleDoubleClick(doc);
      command = {
        type: "set-title-double-click",
        mode: cycleValue(TITLE_DOUBLE_CLICK_OPTIONS, current, direction),
      };
    } else if (field === "singleTabsBar") {
      command = { type: "set-single-tabs-bar", enabled: !resolveSingleTabsBar(doc) };
    } else if (field === "dragOutPopout") {
      const current = resolveDragOutPopout(doc);
      command = {
        type: "set-drag-out-popout",
        popout: cycleValue(DRAG_OUT_POPOUT_OPTIONS, current, direction),
      };
    } else if (field === "dragBackend") {
      const current = resolveDragBackend(doc);
      command = {
        type: "set-drag-backend",
        mode: cycleValue(DRAG_BACKEND_OPTIONS, current, direction),
      };
    } else if (field === "doubleClickInterval") {
      command = {
        type: "set-double-click-interval",
        interval: Math.max(10, Math.min(10000, resolveDoubleClickInterval(doc) + direction * 50)),
      };
    } else if (field === "longPressDuration") {
      const current = resolveLongPressDuration(doc);
      command = {
        type: "set-long-press-duration",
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
    return false;
  }

  function handleSettingsAction(action: string, meta: Record<string, unknown>): boolean {
    const doc = currentDoc();
    switch (action) {
      case "settings-close":
      case "settings-backdrop":
        closePipeSettings();
        return true;
      case "settings-tab": {
        if (typeof meta.tab === "string") {
          setSettingsTab(normalizeTabId(meta.tab));
          return true;
        }
        return false;
      }
      case "settings-toggle-hidden":
        setShowHiddenValue(!showHidden);
        return true;
      case "settings-add-pane": {
        const pipeId = typeof meta.pipeId === "string" ? meta.pipeId : settingsState.pipeId;
        return addPaneToPipe(pipeId);
      }
      case "settings-node-focus": {
        if (typeof meta.paneId === "string") return focusPaneById(meta.paneId);
        return focusFirstPaneOf(typeof meta.nodeId === "string" ? meta.nodeId : null);
      }
      case "settings-node-close": {
        const nodeId = typeof meta.nodeId === "string" ? meta.nodeId : null;
        if (!nodeId) return false;
        if (meta.kind === "pane") return closePaneById(nodeId);
        if (meta.kind === "pipe") {
          const pipe = getPipe(doc, nodeId);
          if (!pipe || isRootPipe(doc, nodeId) || !resolvePipeUngroupable(pipe)) return false;
          const command: LayoutCommand = { type: "remove-pipe", pipeId: nodeId };
          if (validateCommand(doc, command) !== null) return false;
          const changed = commit([command], `remove-pipe ${nodeId}`);
          if (changed && settingsState.pipeId === nodeId) settingsState.pipeId = activePipeIdOf();
          return changed;
        }
        return false;
      }
      case "settings-node-dissolve": {
        const pipeId = typeof meta.pipeId === "string" ? meta.pipeId : null;
        if (!pipeId) return false;
        const pipe = getPipe(doc, pipeId);
        if (!pipe || isRootPipe(doc, pipeId) || !resolvePipeUngroupable(pipe)) return false;
        const command: LayoutCommand = { type: "dissolve-pipe", pipeId };
        if (validateCommand(doc, command) !== null) return false;
        return commit([command], `dissolve-pipe ${pipeId}`);
      }
      case "settings-cycle-global": {
        const field = typeof meta.field === "string" ? meta.field : null;
        return field ? cycleGlobalField(field, 1) : false;
      }
      case "settings-cycle-pref": {
        const field = typeof meta.field === "string" ? meta.field : null;
        return field ? cyclePreference(field, 1) : false;
      }
      case "settings-trait": {
        const pipeId = typeof meta.pipeId === "string" ? meta.pipeId : settingsState.pipeId;
        const trait = typeof meta.trait === "string" ? (meta.trait as SettingsTraitName) : null;
        if (!pipeId || !trait) return false;
        if (meta.editable === true) {
          const row = settingsRowsNow().find((entry) => entry.id === `trait:${pipeId}:${trait}`);
          return row ? startSettingsEdit(row) : false;
        }
        return cycleTrait(pipeId, trait, 1);
      }
      case "settings-trait-reset": {
        const pipeId = typeof meta.pipeId === "string" ? meta.pipeId : settingsState.pipeId;
        const trait = typeof meta.trait === "string" ? (meta.trait as SettingsTraitName) : null;
        if (!pipeId || !trait) return false;
        type TraitPatch = Extract<LayoutCommand, { type: "set-pipe-traits" }>["patches"][number];
        const command: LayoutCommand = {
          type: "set-pipe-traits",
          pipeId,
          patches: [{ trait, inherit: true } as TraitPatch],
        };
        if (validateCommand(doc, command) !== null) return false;
        return commit([command], `inherit ${trait}`);
      }
      case "settings-reset-defaults":
        resetDefaults();
        return true;
      case "settings-history-undo": {
        const provider = historyProvider();
        if (!provider.canUndo()) return false;
        provider.undo();
        syncTransientAfterDocChange();
        return true;
      }
      case "settings-history-redo": {
        const provider = historyProvider();
        if (!provider.canRedo()) return false;
        provider.redo();
        syncTransientAfterDocChange();
        return true;
      }
      case "settings-history-jump": {
        if (typeof meta.index !== "number") return false;
        historyProvider().jumpTo(meta.index);
        syncTransientAfterDocChange();
        return true;
      }
      case "settings-history-sync": {
        const provider = historyProvider();
        provider.setSyncHidden?.(!provider.syncHidden);
        return true;
      }
      case "settings-modifier": {
        const current = host?.shortcuts?.modifierKey ?? modifierKey ?? "Alt";
        const next = cycleValue(MODIFIER_OPTIONS, current, 1);
        modifierKey = next;
        host?.shortcuts?.setModifierKey?.(next);
        return true;
      }
      case "settings-key-filter": {
        const row = settingsRowsNow().find((entry) => entry.id === "keys-filter");
        return row ? startSettingsEdit(row) : false;
      }
      case "settings-shortcut-rebind": {
        if (typeof meta.id !== "string") return false;
        settingsState.capturingShortcutId = meta.id;
        return true;
      }
      case "settings-shortcuts-reset":
        host?.shortcuts?.resetAll();
        return true;
      case "settings-import-edit": {
        const row = settingsRowsNow().find((entry) => entry.id === "import-buffer");
        return row ? startSettingsEdit(row) : false;
      }
      case "settings-import-apply": {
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
        const changed = commit([{ type: "reset-layout", doc: parsed.doc }], "import-json");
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
    if (key === "Tab") {
      const tabs = SETTINGS_TABS.map((tab) => tab.id);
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
      const metrics = settingsOverlayMetrics(cols, rows, currentDoc(), settingsState, settingsProviders(), i18n);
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
        const metrics = settingsOverlayMetrics(cols, rows, currentDoc(), settingsState, settingsProviders(), i18n);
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
      case "settings-trait": {
        const pipeId = typeof row.meta?.pipeId === "string" ? row.meta.pipeId : settingsState.pipeId;
        const trait = typeof row.meta?.trait === "string" ? (row.meta.trait as SettingsTraitName) : null;
        if (!pipeId || !trait || row.editable) return false;
        return cycleTrait(pipeId, trait, direction);
      }
      case "settings-cycle-global": {
        const field = typeof row.meta?.field === "string" ? row.meta.field : null;
        if (!field) return false;
        if (row.editable && field !== "doubleClickInterval" && field !== "longPressDuration") return false;
        return cycleGlobalField(field, direction);
      }
      case "settings-cycle-pref": {
        const field = typeof row.meta?.field === "string" ? row.meta.field : null;
        return field ? cyclePreference(field, direction) : false;
      }
      case "settings-modifier": {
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
      (action === "settings-trait" ||
        action === "settings-cycle-global" ||
        action === "settings-cycle-pref" ||
        action === "settings-key-filter" ||
        action === "settings-import-edit")
    ) {
      return startSettingsEdit(row);
    }
    if (action === "settings-key-filter" || action === "settings-import-edit") {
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
      case "layers-close":
      case "layers-backdrop":
        closeLayers();
        return true;
      case "layers-toggle-show-hidden":
        setShowHiddenValue(!showHidden);
        return true;
      case "layers-toggle-sync-hidden": {
        const provider = historyProvider();
        provider.setSyncHidden?.(!provider.syncHidden);
        return true;
      }
      case "layers-select": {
        if (!row) return false;
        layersState.selectedLayerId = row.rowId;
        layersState.selectedNodeId = row.nodeId;
        return true;
      }
      case "layers-toggle-group": {
        const stackId = typeof meta.stackId === "string" ? meta.stackId : null;
        if (!stackId) return false;
        if (layersState.expandedStacks.has(stackId)) layersState.expandedStacks.delete(stackId);
        else layersState.expandedStacks.add(stackId);
        return true;
      }
      case "layers-eye": {
        if (!row) return false;
        if (row.kind === "child" && row.stackId && row.itemId) {
          const command: LayoutCommand = {
            type: "set-stack-item",
            stackId: row.stackId,
            itemId: row.itemId,
            patch: { visible: !isStackItemVisible(row.item!) },
          };
          if (validateCommand(doc, command) !== null) return false;
          return commit([command], `toggle-stack-visible ${row.itemId}`);
        }
        const command: LayoutCommand = { type: "set-layer-visible", layerId: row.layerId, visible: !row.visible };
        if (validateCommand(doc, command) !== null) {
          showToast("Keep at least one interactive layer visible");
          return false;
        }
        return commit([command], `toggle-visible ${row.layerId}`);
      }
      case "layers-lock": {
        if (!row) return false;
        if (row.kind === "child" && row.stackId && row.itemId) {
          const command: LayoutCommand = {
            type: "set-stack-item",
            stackId: row.stackId,
            itemId: row.itemId,
            patch: { pointerEvents: row.locked ? "auto" : "none" },
          };
          if (validateCommand(doc, command) !== null) return false;
          return commit([command], `toggle-stack-lock ${row.itemId}`);
        }
        const command: LayoutCommand = {
          type: "set-layer-pointer-events",
          layerId: row.layerId,
          pointerEvents: row.locked ? "auto" : "none",
        };
        if (validateCommand(doc, command) !== null) {
          showToast("Keep at least one interactive layer unlocked");
          return false;
        }
        return commit([command], `toggle-lock ${row.layerId}`);
      }
      case "layers-follow": {
        if (!row) return false;
        if (row.kind === "child" && row.stackId && row.itemId) {
          const command: LayoutCommand = {
            type: "set-stack-item",
            stackId: row.stackId,
            itemId: row.itemId,
            patch: { follow: !row.follow },
          };
          if (validateCommand(doc, command) !== null) return false;
          return commit([command], `toggle-stack-follow ${row.itemId}`);
        }
        const command: LayoutCommand = { type: "set-layer-follow", layerId: row.layerId, follow: !row.follow };
        if (validateCommand(doc, command) !== null) return false;
        return commit([command], `toggle-follow ${row.layerId}`);
      }
      case "layers-draggable": {
        if (!row) return false;
        if (row.kind === "layer" && (row.detached || row.maximized || row.minimized)) return false;
        if (moveLinkedLayers.has(row.rowId)) moveLinkedLayers.delete(row.rowId);
        else moveLinkedLayers.add(row.rowId);
        return true;
      }
      case "layers-opacity-minus":
      case "layers-opacity-plus":
      case "layers-opacity-reset": {
        if (!row) return false;
        const next = action === "layers-opacity-reset"
          ? 100
          : clamp(row.opacityPercent + (action === "layers-opacity-plus" ? 10 : -10), 0, 100);
        const opacity = next >= 100 ? null : next / 100;
        if (row.kind === "child" && row.stackId && row.itemId) {
          const command: LayoutCommand = {
            type: "set-stack-item",
            stackId: row.stackId,
            itemId: row.itemId,
            patch: { opacity },
          };
          if (validateCommand(doc, command) !== null) return false;
          return commit([command], `stack-opacity ${row.itemId} ${next}%`);
        }
        const command: LayoutCommand = { type: "set-layer-opacity", layerId: row.layerId, opacity };
        if (validateCommand(doc, command) !== null) return false;
        return commit([command], `layer-opacity ${row.layerId} ${next}%`);
      }
      case "layers-new": {
        const plan = planNewLayerCommand(doc, stageMetrics(doc).viewportPx);
        if (!plan) return false;
        const changed = commit([plan], `insert-layer ${plan.layer.id}`);
        if (changed) {
          layersState.selectedLayerId = plan.layer.id;
          layersState.selectedNodeId = plan.layer.rootId;
        }
        return changed;
      }
      case "layers-duplicate": {
        if (!row || row.kind !== "layer") return false;
        const sourceLayer = getLayer(doc, row.layerId);
        if (!sourceLayer || getStack(doc, sourceLayer.rootId)) return false;
        const plan = planDuplicateLayerCommand(doc, row.layerId);
        if (!plan) return false;
        const changed = commit([plan], `duplicate-layer ${row.layerId}`);
        if (changed) {
          layersState.selectedLayerId = plan.layer.id;
          layersState.selectedNodeId = plan.layer.rootId;
        }
        return changed;
      }
      case "layers-delete": {
        if (!row) return false;
        if (row.kind === "child" && row.stackId && row.itemId) {
          const command: LayoutCommand = { type: "remove-stack-item", stackId: row.stackId, itemId: row.itemId };
          if (validateCommand(doc, command) !== null) return false;
          const changed = commit([command], `remove-stack-item ${row.itemId}`);
          if (changed) syncLayerSelection();
          return changed;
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
        const changed = commit([command], `remove-layer ${row.layerId}`);
        if (changed) syncLayerSelection();
        return changed;
      }
      case "layers-move-up":
      case "layers-move-down": {
        if (!row || row.kind !== "layer") return false;
        const command = moveLayerVisualStep(
          doc,
          row.layerId,
          action === "layers-move-up" ? -1 : 1,
          layersState.showHidden,
        );
        if (!command) return false;
        return commit([command], `move-layer ${row.layerId}`);
      }
      case "layers-group": {
        const targets = groupCandidateLayers(doc, layersState, layersProviders());
        const command = planGroupCommand(doc, targets);
        if (!command) return false;
        const fromLinked = moveLinkedLayers.size > 0;
        const changed = commit([command], `group-layers ${command.groupLayerId}`);
        if (changed) {
          if (fromLinked) moveLinkedLayers.clear();
          const layer = getLayer(currentDoc(), command.groupLayerId);
          if (layer) {
            layersState.expandedStacks.add(layer.rootId);
            layersState.expandedStacks.add(command.stackId);
          }
          layersState.selectedLayerId = command.groupLayerId;
          layersState.selectedNodeId = command.stackId;
        }
        return changed;
      }
      case "layers-ungroup": {
        if (!row || row.kind !== "layer") return false;
        const command = planUngroupCommand(doc, row.layerId);
        if (!command) return false;
        const stackId = getLayer(doc, row.layerId)?.rootId;
        const changed = commit([command], `ungroup-layers ${row.layerId}`);
        if (changed) {
          if (stackId) layersState.expandedStacks.delete(stackId);
          layersState.selectedLayerId = null;
          syncLayerSelection();
        }
        return changed;
      }
      case "layers-fit":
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
        type: "set-stack-item",
        stackId: row.stackId,
        itemId: row.itemId,
        patch: { name },
      };
      if (validateCommand(doc, command) !== null) return false;
      return commit([command], `rename-stack-item ${row.itemId}`);
    }
    const command: LayoutCommand = { type: "set-layer-name", layerId: row.layerId, name };
    if (validateCommand(doc, command) !== null) return false;
    return commit([command], `rename-layer ${row.layerId}`);
  }

  function activateLayerRow(row: LayerRowView): boolean {
    const doc = currentDoc();
    if (row.kind === "child") return focusFirstPaneOf(row.nodeId);
    const layer = getLayer(doc, row.layerId);
    if (!layer) return false;
    if (row.minimized) {
      if (!row.visible || row.detached || row.locked) return false;
      const commands: LayoutCommand[] = [
        { type: "set-layer-window-state", layerId: row.layerId, state: "normal" },
        { type: "focus-layer", layerId: row.layerId },
      ];
      const changed = commit(commands, `restore-window ${row.layerId}`);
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
    const doc = currentDoc();
    const layerRows = buildLayerRows(doc, layersState, layersProviders());
    const metrics = layersOverlayMetrics(cols, rows, doc, layersState, layersProviders());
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
      return handleLayersAction(key === "ArrowUp" ? "layers-move-up" : "layers-move-down", {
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
      if (selected?.group) {
        const stackId = selected.kind === "layer"
          ? (() => {
              const layer = getLayer(doc, selected.layerId);
              return layer ? getStack(doc, layer.rootId)?.id ?? null : null;
            })()
          : doc.nodes[selected.nodeId]?.kind === "stack"
            ? selected.nodeId
            : selected.stackId ?? null;
        if (stackId) {
          const wantExpanded = key === "ArrowRight";
          const expanded = layersState.expandedStacks.has(stackId);
          if (wantExpanded !== expanded) {
            if (expanded) layersState.expandedStacks.delete(stackId);
            else layersState.expandedStacks.add(stackId);
          }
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
      return handleLayersAction("layers-delete", selected ? { rowId: selected.rowId } : {});
    }
    if ((key === "d" || key === "D") && (event.ctrl || event.meta)) {
      return handleLayersAction("layers-duplicate", selected ? { rowId: selected.rowId } : {});
    }
    if (key === "n" && !event.ctrl && !event.meta && !event.alt) {
      return handleLayersAction("layers-new", {});
    }
    if (key === "g" && !event.ctrl && !event.meta && !event.alt) {
      return handleLayersAction("layers-group", selected ? { rowId: selected.rowId } : {});
    }
    if (key === "u" && !event.ctrl && !event.meta && !event.alt) {
      return handleLayersAction("layers-ungroup", selected ? { rowId: selected.rowId } : {});
    }
    if (key === "f" && !event.ctrl && !event.meta && !event.alt) {
      return handleLayersAction("layers-fit", {});
    }
    if (selected && (key === "-" || key === "+" || key === "=") && !event.alt) {
      return handleLayersAction(
        key === "-" ? "layers-opacity-minus" : "layers-opacity-plus",
        { rowId: selected.rowId },
      );
    }
    return true;
  }

  function handleOverlayClick(hit: TuiHitTarget | null, event: TuiPointerEvent): boolean {
    void event;
    if (helpState.open) {
      if (!hit) return true;
      if (hit.action === "help-close" || hit.action === "help-backdrop") closeHelp();
      return true;
    }
    if (settingsState.open) {
      if (!hit || hit.kind !== "overlay") return true;
      if (hit.action === "settings-backdrop") {
        closePipeSettings();
        return true;
      }
      return handleSettingsPointerAction(hit);
    }
    if (layersState.open) {
      if (!hit || hit.kind !== "overlay") return true;
      if (hit.action === "layers-backdrop") {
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
      const metrics = settingsOverlayMetrics(cols, rows, currentDoc(), settingsState, settingsProviders(), i18n);
      settingsState.scrollTop = clamp(settingsState.scrollTop + step, 0, metrics.maxScroll);
      return true;
    }
    if (layersState.open) {
      const metrics = layersOverlayMetrics(cols, rows, currentDoc(), layersState, layersProviders());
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
        if (resolved.kind === "move-pane") {
          const plan = planLayoutAction(doc, geometryNow(doc), { type: "move-pane", direction: resolved.direction });
          if (plan.commands.length > 0) commit(plan.commands, plan.label);
          return true;
        }
        if (resolved.kind === "move-pipe") {
          const plan = planLayoutAction(doc, geometryNow(doc), { type: "move-pipe", direction: resolved.direction });
          if (plan.commands.length > 0) commit(plan.commands, plan.label);
          return true;
        }
        if (resolved.kind === "resize") {
          const plan = planLayoutAction(doc, geometryNow(doc), {
            type: "resize",
            delta: (resolved.grow ? 1 : -1) * 60 * resolved.factor,
          });
          if (plan.commands.length > 0) commit(plan.commands, plan.label);
          return true;
        }
      }
      const hasMod = mod === "Alt" ? alt : mod === "Control" ? ctrl : meta;
      if (hasMod) {
        const lower = key.length === 1 ? key.toLowerCase() : key;
        if (key === "PageUp" || key === "PageDown") {
          const plan = planLayoutAction(doc, geometryNow(doc), {
            type: "focus-relative-layer",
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
          return commit([{ type: "remove-pipe", pipeId: pipe.id }], `remove-pipe ${pipe.id}`);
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
            (layersState.open && hit.kind === "overlay" && hit.action === "layers-select")),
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

  function handlePointerEvent(event: TuiPointerEvent): boolean {
    if (event.kind === "wheel") {
      if (handleOverlayWheel(event)) return true;
      if (capabilities.pointer === "none") return false;
      if (resolveInputPriority(currentDoc()).gestures[0] !== "layout") return false;
      const result = ensureRender();
      const hit = result.hitMap.hitTest(event.col, event.row);
      const doc = currentDoc();
      let pipeId: NodeId | null = hit?.pipeId ?? null;
      if (!pipeId && hit?.paneId) pipeId = parentPipeOf(doc, hit.paneId)?.id ?? null;
      if (!pipeId && hit?.nodeId) pipeId = parentPipeOf(doc, hit.nodeId)?.id ?? null;
      if (!pipeId) pipeId = activePipeIdOf(doc);
      if (!pipeId) return false;
      const pipe = getPipe(doc, pipeId);
      if (!pipe) return false;
      const stage = stageMetrics(doc);
      const delta = pipe.flowAxis === "x"
        ? (event.deltaX ?? event.deltaY ?? 0)
        : (event.deltaY ?? event.deltaX ?? 0);
      if (delta === 0) return false;
      const cell = pipe.flowAxis === "x" ? stage.cellWidthPx : stage.cellHeightPx;
      scrollOffsets.set(pipeId, Math.max(0, (scrollOffsets.get(pipeId) ?? 0) + delta * cell * 3));
      return true;
    }
    if (event.kind === "down") {
      if (settingsState.open || layersState.open || helpState.open) {
        const hit = ensureRender().hitMap.hitTest(event.col, event.row);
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
      const button = event.button ?? "left";
      if (button === "right") {
        const id = hit?.nodeId ?? hit?.paneId ?? null;
        if (id) {
          pickedNodeId = pickedNodeId === id ? null : id;
          return true;
        }
        return false;
      }
      let potential: DragKind | null = null;
      if (capabilities.pointer === "full" && button === "left" && hit) {
        if ((hit.kind === "pane-title" || hit.kind === "strip-tab") && !pickedNodeId) potential = "pane";
        else if (hit.kind === "splitter-flow" || hit.kind === "splitter-cross") potential = "resize";
        else if (hit.kind === "strip-drag" && hit.layerId) {
          const layer = getLayer(currentDoc(), hit.layerId);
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
      };
      suppressExplicitClick = false;
      return true;
    }
    if (event.kind === "move") {
      if (activeDrag) {
        updateDrag(event);
        render();
        return true;
      }
      if (pointerDown && pointerDown.potential && pointerDown.potentialHit) {
        const dc = event.col - pointerDown.col;
        const dr = event.row - pointerDown.row;
        if (dc !== 0 || dr !== 0) {
          if (beginDrag(pointerDown.potential, pointerDown, event, pointerDown.potentialHit)) {
            updateDrag(event);
            render();
            return true;
          }
        }
      }
      if (event.alt && capabilities.pointer !== "none" && !settingsState.open && !layersState.open && !helpState.open) {
        const hit = ensureRender().hitMap.hitTest(event.col, event.row);
        const id = hit?.paneId ?? hit?.nodeId ?? null;
        if (id !== modTargetId) {
          modTargetId = id && currentDoc().nodes[id] ? id : null;
          return true;
        }
      } else if (modTargetId) {
        modTargetId = null;
        return true;
      }
      return false;
    }
    if (event.kind === "up") {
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
      layersState.expandedStacks = new Set([
        ...layersState.expandedStacks,
        ...collectStackIdsForExpansion(doc, layersState.showHidden),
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
      return commit(plan.commands, "move-elements");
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
    },
    render,
    getLastRender: () => lastRender,
    dispatchEvent,
    dispatchCommands: (commands) => commit(commands),
    destroy: () => {
      destroyed = true;
      activeDrag = null;
      pointerDown = null;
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
