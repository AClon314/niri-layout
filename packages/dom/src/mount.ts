/**
 * `mountLayout(el, options)` — native DOM renderer for the v0.1.0 tree.
 *
 * Structure: `.nl-root` → `.nl-layer` (z stack / fixed viewport frame; each
 * layer is a niri instance) → `.nl-pipe` (a tab group + scroll tunnel:
 * `.nl-pipe-body` scrolls, `.nl-pipe-strip` lists the group's members) →
 * `.nl-pane` leaves. The horizontal root pipe scrolls in its own body too, so
 * its bottom strip stays fixed while columns scroll underneath.
 *
 * The renderer is a projector: it consumes `LayoutDoc`, asks core for geometry,
 * writes transforms/sizes, and translates gestures into `LayoutCommand`s. It
 * never owns layout state.
 */
import {
  activeLayer,
  boundsFromOptions,
  clampPipeSize,
  computeGeometry,
  findNodePosition,
  focusTargetInSubtree,
  isAncestor,
  isDefaultLengthValue,
  isMaxLengthValue,
  isRootPipe,
  layerOfNode,
  layerOfRootPipe,
  planPipeExpandOverrides,
  nodeSizeLimits,
  nodeDisplayTitle,
  parentOf,
  resolveMaxLengthPx,
  resolveParentPipeTraits,
  resolvePipeTraits,
  resolveDoubleClickInterval,
  resolveDragOutPopout,
  resolveLongPressDuration,
  resolveResizeMode,
  resolveSingleTabsBar,
  resolveTitleDoubleClick,
  DEFAULT_DEFAULT_LENGTH,
  DEFAULT_LAYOUT_OPTIONS,
  DEFAULT_NEW_PANE_TYPE,
  defaultPipeTraits,
  scrollPlanForNode,
  type CommandBounds,
  type LayoutCommand,
  type Layer,
  type LayerId,
  type LayoutDoc,
  type LayoutGeometry,
  type LayoutNode,
  type LayoutOptions,
  type NodeBox,
  type NodeId,
  type Pane,
  type PaneId,
  type Pipe,
  type ScrollStep,
} from "@niri-layout/core";
import { createInteractions, type InteractionConfig, type Interactions } from "./pointer.ts";
import { defaultLayoutI18n, translatorFor, type LayoutI18n } from "./i18n.ts";
import { createFrameScheduler, createSizeWatcher, type FrameScheduler, type SizeWatcher } from "./resize.ts";
import {
  el,
  prefersReducedMotion,
  px,
  readCssString,
  readTimeVar,
  readVar,
  setTranslate,
  stripAxis,
} from "./dom.ts";
import type {
  ActivateOptions,
  ActivationEvent,
  ActivationCamera,
} from "./activation.ts";
import { DEFAULT_CAMERA_EASING, parseCssEasing } from "./easing.ts";
import {
  ensureStyles,
  resolveDensity,
  resolveTheme,
  type DensityMode,
  type DensityName,
  type ThemeMode,
  type ThemeName,
} from "./styles.ts";

/** Stable DOM parts of a rendered pane for progressive host customization. */
export interface PaneParts {
  root: HTMLElement;
  body: HTMLElement;
  content: HTMLElement;
  header: HTMLElement;
  /** Full title row (container query scope). */
  title: HTMLElement;
  /** Default `pane.title ?? pane.id` text node (hidden while custom title/slot is active). */
  titleText: HTMLElement;
  /** Dedicated host custom-title slot; also a drag handle (`data-drag-handle`). */
  titleSlot: HTMLElement;
  actions: HTMLElement;
  tail: HTMLElement;
}

/** Narrow context passed to pane progressive hooks (renderPane/title/actions). */
export interface PaneRenderContext {
  paneId: PaneId;
  pane: Pane;
  root: HTMLElement;
  titleText: HTMLElement;
  titleSlot: HTMLElement;
}

export interface StripChipContext {
  pipeId: NodeId;
  childId: NodeId;
  title: string;
  active: boolean;
  kind: "pipe" | "pane";
  node: LayoutNode;
  /** Library-owned outer chip button. */
  chip: HTMLElement;
  /** Host-owned inner content slot appended inside the outer chip. */
  content: HTMLElement;
}

export interface AfterRenderContext {
  root: HTMLElement;
  doc: LayoutDoc;
  geometry: LayoutGeometry;
}

/** Host action slot inside the built-in `.nl-pipe-settings` panel. */
export interface PipeSettingsHostContext {
  pipeId: NodeId;
  root: boolean;
}

/** Extra tab rendered inside the pipe settings's embedded vertical tabs pipe. */
export interface PipeSettingsTab {
  id: string;
  label: string;
  render: (slot: HTMLElement, context: PipeSettingsHostContext) => void | (() => void);
}

/** Stable DOM parts of a rendered pipe for progressive host customization. */
export interface PipeParts {
  root: HTMLElement;
  body: HTMLElement;
  track: HTMLElement;
  strip: HTMLElement | null;
}

/** Host-defined pane type choices shown in the settings `newPaneType` select. */
export interface PaneTypeOption {
  id: string;
  label?: string;
  /**
   * Built-in/library-provided pane type (rendered in the first settings row).
   * Host-injected types (default) render in the second row.
   */
  builtin?: boolean;
}

export interface MountOptions {
  doc: LayoutDoc;
  options?: Partial<LayoutOptions>;
  bounds?: Partial<CommandBounds>;
  onCommand?: (command: LayoutCommand) => void;
  onFocus?: (paneId: PaneId | null, layerId: LayerId) => void;
  /** Fill a pane body. Called once per pane element; may return a cleanup. */
  renderPane?: (pane: Pane, slot: HTMLElement, context: PaneRenderContext) => void | (() => void);
  /**
   * Custom pane title content. Default renders `pane.title ?? pane.id` as text.
   * Return `false` to decline for this pane and keep the default title, or a
   * cleanup function removed when the title is rebuilt / pane disposed.
   */
  renderPaneTitle?: (
    pane: Pane,
    slot: HTMLElement,
    context: PaneRenderContext,
  ) => void | (() => void) | false;
  /** Add controls/buttons to the pane header. Buttons are excluded from drags. */
  renderPaneActions?: (
    pane: Pane,
    slot: HTMLElement,
    context: PaneRenderContext,
  ) => void | (() => void);
  /**
   * Customize a strip chip's inner content (the library still owns the button,
   * data attributes, active state and drag/click delegation).
   */
  renderStripChip?: (
    node: LayoutNode,
    content: HTMLElement,
    context: StripChipContext,
  ) => void | (() => void);
  /** Post-render pipeline hook: inspect/adjust the rendered DOM after each render. */
  onAfterRender?: (context: AfterRenderContext) => void;
  /**
   * Host hook: return true when this pane owns raw input (game iframe, editor,
   * canvas…). Exclusive panes keep layout drag/drag/background-wheel and
   * layout keyboard shortcuts out of the way; Escape/fill/expand still work.
   */
  paneExclusive?: (pane: Pane) => boolean;
  /** Group strip "+" button: host adds a pane to that pipe. */
  onAddPane?: (context: { pipeId: NodeId }) => void;
  /**
   * Host pane types offered by the root fields `newPaneType` select. Pass a
   * function to refresh labels when i18n/locale changes (the settings panel
   * re-renders on i18n revision changes).
   */
  paneTypes?: ReadonlyArray<PaneTypeOption> | (() => ReadonlyArray<PaneTypeOption>);
  /** Group strip name tab (pipeName) click: host notification (settings tab opens automatically). */
  onPipeLabelClick?: (pipeId: NodeId) => void;
  /** Rename action inside the built-in pipe settings tab. */
  onPipeRenameRequest?: (pipeId: NodeId) => void;
  /**
   * Root settings strip button "Reset all": restore the host's default
   * layout/document. Only rendered when provided.
   */
  onResetAll?: () => void;
  /**
   * Add host buttons to the built-in pipe settings actions row. The cleanup is
   * invoked when the panel closes or re-renders.
   */
  renderPipeSettingsActions?: (
    pipe: Pipe,
    slot: HTMLElement,
    context: PipeSettingsHostContext,
  ) => void | (() => void);
  /**
   * Extra settings tabs appended after the built-in `tabs` section inside the
   * pipe settings's embedded vertical tabs pipe. Labels are re-read whenever
   * the settings re-renders (including locale invalidation).
   */
  pipeSettingsTabs?: (
    pipe: Pipe,
    context: PipeSettingsHostContext,
  ) => readonly PipeSettingsTab[];
  interactive?: InteractionConfig | false;
  /** Optional translator (defaults to bundled en_US); see @niri-layout/i18n. */
  i18n?: LayoutI18n;
  className?: string;
  /** Theme mode: auto (day/night by prefers-color-scheme), night, day, warm. Default auto. */
  theme?: ThemeMode;
  /** Called when the resolved theme changes (initial mount included). */
  onThemeChange?: (theme: ThemeName, mode: ThemeMode) => void;
  /** Density preset: auto (touch on coarse pointers, default otherwise), compact, default, touch. */
  density?: DensityMode;
  /** Called when the resolved density changes (initial mount included). */
  onDensityChange?: (density: DensityName, mode: DensityMode) => void;
  /** Called for every activation (pointer, strip, wheel, keyboard, settings, API, …). */
  onActivate?: (event: ActivationEvent) => void;
  /**
   * Camera / layout motion. Default true; false makes focus/scroll changes
   * instant and disables transform transitions. Respects prefers-reduced-motion.
   */
  cameraAnimation?: boolean;
  /** Camera scroll tween duration in ms (default reads --layout-camera-duration, 180ms). */
  cameraDuration?: number;
  /** CSS easing for camera scroll (default reads --layout-camera-easing). */
  cameraEasing?: string;
  /** Continuous active-pane camera centering. Default "off"; one-shot via API/settings. */
  cameraCenter?: CameraCenterMode;
  autoResize?: boolean;
  injectStyles?: boolean;
  styleNonce?: string;
  /** Observe pane content to drive `size: "fit"`. Default true. */
  measure?: boolean;
  /**
   * Pipes with more children than this don't render splitter handles (one DOM
   * node per gap). Default 12.
   */
  maxSplitterChildren?: number;
  /**
   * Show the visible splitter bar inside the edge hit-boxes. Default false:
   * edges are invisible hit-boxes and interaction is indicated by the pane
   * overlay highlights (active outer border / peer dashed bbox / extend fade). Callers can
   * also set `data-splitters="visible"` on the root or override
   * `--layout-splitter-opacity` in CSS.
   */
  showSplitters?: boolean;
}

export type FillMode = "niri" | "web";

/** Default fixed reading width of the centered inner settings pipe. */
const DEFAULT_SETTINGS_WIDTH = 720;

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

/** Continuous active-pane camera mode. One-shot centering is `centerActive()`. */
export type CameraCenterMode = "off" | "continuous";

export interface LayoutHandle {
  readonly element: HTMLElement;
  readonly doc: LayoutDoc;
  readonly geometry: LayoutGeometry;
  readonly options: LayoutOptions;
  update(doc: LayoutDoc): void;
  setOptions(options: Partial<LayoutOptions>): void;
  /** Subscribe to applied documents (fires on `update`). Returns unsubscribe. */
  onUpdate(listener: (doc: LayoutDoc) => void): () => void;
  getNodeElement(nodeId: NodeId): HTMLElement | null;
  getPaneElement(paneId: PaneId): HTMLElement | null;
  getLayerElement(layerId: LayerId): HTMLElement | null;
  /** Stable DOM parts of a pane (root/body/content/header/title/actions/tail). */
  getPaneParts(paneId: PaneId): PaneParts | null;
  /** Stable DOM parts of a pipe (root/body/track/strip). */
  getPipeParts(pipeId: NodeId): PipeParts | null;
  /** Host-exclusive predicate resolved for a pane (single source of truth). */
  isPaneExclusive(paneId: PaneId): boolean;
  /** Toggle the optional visible splitter bars (same as `showSplitters`). */
  setShowSplitters(visible: boolean): void;
  /** Switch drag preview between compact label chip and whole-DOM clone. */
  setDragPreview(mode: "label" | "element"): void;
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
  invalidate(): void;
  destroy(): void;
}

interface SettingsTabSnapshot {
  id: string;
  label: string;
}

interface SettingsRenderKey {
  i18nRevision: number;
  activeTab: string;
  cameraCenter: CameraCenterMode;
  order: string[];
  sizes: Array<[string, number]>;
  tabs: SettingsTabSnapshot[];
  label: string;
  color: string;
  activeChild: string | null;
  fillState: string;
  expanded: boolean;
  rootPipe: boolean;
  stripPosition: string;
  flow: string;
  resizeMode: string;
  titleDoubleClick: string;
  gap: number | null;
  maxLength: string | null;
  defaultLength: string;
  minLength: string | null;
  newPaneType: string;
  singleTabsBar: boolean;
  tree: Array<{
    id: string;
    kind: string;
    title: string;
    depth: number;
    collapsed: boolean;
    activePath: boolean;
  }>;
  treeCollapsed: string[];
  fieldsState: string[];
  selection: string[];
  children: Array<{ id: string; kind: string; title: string }>;
}

function sameSettingsRenderKey(a: SettingsRenderKey | null, b: SettingsRenderKey): boolean {
  if (!a) return false;
  if (
    a.i18nRevision !== b.i18nRevision ||
    a.activeTab !== b.activeTab ||
    a.cameraCenter !== b.cameraCenter ||
    a.label !== b.label ||
    a.color !== b.color ||
    a.activeChild !== b.activeChild ||
    a.fillState !== b.fillState ||
    a.expanded !== b.expanded ||
    a.rootPipe !== b.rootPipe ||
    a.stripPosition !== b.stripPosition ||
    a.flow !== b.flow ||
    a.resizeMode !== b.resizeMode ||
    a.titleDoubleClick !== b.titleDoubleClick ||
    a.gap !== b.gap ||
    a.maxLength !== b.maxLength ||
    a.defaultLength !== b.defaultLength ||
    a.minLength !== b.minLength ||
    a.newPaneType !== b.newPaneType ||
    a.singleTabsBar !== b.singleTabsBar
  ) {
    return false;
  }
  if (
    a.tree.length !== b.tree.length ||
    a.tree.some((row, index) => {
      const other = b.tree[index]!;
      return (
        row.id !== other.id ||
        row.kind !== other.kind ||
        row.title !== other.title ||
        row.depth !== other.depth ||
        row.collapsed !== other.collapsed ||
        row.activePath !== other.activePath
      );
    }) ||
    a.treeCollapsed.length !== b.treeCollapsed.length ||
    a.treeCollapsed.some((value, index) => value !== b.treeCollapsed[index])
  ) {
    return false;
  }
  if (
    a.fieldsState.length !== b.fieldsState.length ||
    a.fieldsState.some((value, index) => value !== b.fieldsState[index])
  ) {
    return false;
  }
  if (
    a.order.length !== b.order.length ||
    a.order.some((value, index) => value !== b.order[index]) ||
    a.tabs.length !== b.tabs.length ||
    a.tabs.some(
      (tab, index) => tab.id !== b.tabs[index]!.id || tab.label !== b.tabs[index]!.label,
    ) ||
    a.selection.length !== b.selection.length ||
    a.selection.some((value, index) => value !== b.selection[index]) ||
    a.children.length !== b.children.length ||
    a.children.some(
      (child, index) =>
        child.id !== b.children[index]!.id ||
        child.kind !== b.children[index]!.kind ||
        child.title !== b.children[index]!.title,
    )
  ) {
    return false;
  }
  if (a.sizes.length !== b.sizes.length) return false;
  return a.sizes.every(
    ([key, value], index) =>
      key === b.sizes[index]![0] && value === b.sizes[index]![1],
  );
}

interface PipeRecord {
  kind: "pipe";
  id: NodeId;
  el: HTMLElement;
  body: HTMLElement;
  track: HTMLElement;
  strip: HTMLElement | null;
  stripKey: string;
  stripActive: NodeId | null;
  stripCleanups: Array<() => void>;
  settings: HTMLElement | null;
  settingsKey: SettingsRenderKey | null;
  settingsCleanups: Array<() => void>;
  splitters: Map<NodeId, HTMLElement>;
  x: number;
  y: number;
  width: number;
  height: number;
  contentWidth: number;
  contentHeight: number;
  flowAxis: "x" | "y";
}

interface PaneRecord {
  kind: "pane";
  id: NodeId;
  el: HTMLElement;
  body: HTMLElement;
  content: HTMLElement;
  header: HTMLElement;
  title: HTMLElement;
  titleText: HTMLElement;
  titleSlot: HTMLElement;
  actions: HTMLElement;
  tail: HTMLElement;
  pane: Pane;
  cleanup?: (() => void) | undefined;
  titleCleanup?: (() => void) | undefined;
  actionsCleanup?: (() => void) | undefined;
  customTitle: boolean;
  exclusive: boolean;
  x: number;
  y: number;
  width: number;
  height: number;
  measuredWidth: number | null;
  tailText: string;
}

type NodeRecord = PipeRecord | PaneRecord;

interface LayerRecord {
  id: LayerId;
  el: HTMLElement;
  track: HTMLElement;
  styleKeys: string[];
  flowAxis: "x" | "y";
}

const ROOT_CLASS = "nl-root";

let mountInstanceCount = 0;

export function mountLayout(container: HTMLElement, mountOptions: MountOptions): LayoutHandle {
  const instanceId = ++mountInstanceCount;
  const doc = container.ownerDocument;
  const domId = (kind: string, key: string): string => {
    const safe = key.replace(/[^A-Za-z0-9_-]/g, (ch) => `_${ch.codePointAt(0)!.toString(36)}_`);
    return `nl-${kind}-${instanceId}-${safe}`;
  };
  const settingsDomId = (pipeId: NodeId): string => domId("settings", pipeId);
  const win = doc.defaultView ?? window;
  if (mountOptions.injectStyles !== false) {
    ensureStyles(doc, mountOptions.styleNonce ? { nonce: mountOptions.styleNonce } : {});
  }

  let currentDoc = mountOptions.doc;
  let userOptions: Partial<LayoutOptions> = { ...(mountOptions.options ?? {}) };
  const userBounds: Partial<CommandBounds> = { ...(mountOptions.bounds ?? {}) };
  const measurement: { panes: Record<PaneId, { width?: number; height?: number }> } = { panes: {} };
  let revealScheduled = false;
  const pendingReveal = new Set<NodeId>();
  let stripOverflowScheduled = false;
  const pendingStripOverflow = new Set<NodeId>();
  let settingsPipeId: NodeId | null = null;
  const settingsSelection = new Set<NodeId>();
  const settingsActiveTab = new Map<NodeId, string>();
  const settingsTreeCollapsed = new Set<NodeId>();
  const singleTabsCollapsed = new Set<NodeId>();
  let pendingSingleTabsToggle: { pipeId: NodeId; collapsed: boolean } | null = null;
  let singleBarGroupSeq = 0;
  const settingsPaneOrder = new Map<NodeId, string[]>();
  const settingsPaneSizes = new Map<string, number>();
  const settingsPaneWidths = new Map<NodeId, number>(); // px; default 720 capped by root maxLength
  const settingsDetectorState = new Map<
    string,
    { samples: number[]; firstAt: number | null; pressedAt: number | null }
  >();
  let suppressSettingsClick = false;
  let fillNodeId: NodeId | null = null;
  let fillMode: FillMode = "niri";
  let fillScreen = false;
  let fillEl: HTMLElement | null = null;
  const fillAncestors: HTMLElement[] = [];
  let fillFallbackChain: NodeId[] = [];
  let expandedPipeId: NodeId | null = null;
  let expandedFallbackChain: NodeId[] = [];
  let cameraCenterMode: CameraCenterMode = mountOptions.cameraCenter ?? "off";
  let suppressContinuousCenter = false;
  let themeMode: ThemeMode = mountOptions.theme ?? "auto";
  let resolvedTheme: ThemeName = "day";
  let densityMode: DensityMode = mountOptions.density ?? "auto";
  let resolvedDensity: DensityName = "default";
  const cameraOverrides: {
    enabled?: boolean;
    duration?: number;
    easing?: string;
  } = {};
  if (mountOptions.cameraAnimation !== undefined) cameraOverrides.enabled = mountOptions.cameraAnimation;
  if (mountOptions.cameraDuration !== undefined) cameraOverrides.duration = mountOptions.cameraDuration;
  if (mountOptions.cameraEasing !== undefined) cameraOverrides.easing = mountOptions.cameraEasing;
  let cameraAnimFrame = 0;
  let cameraTracks: { scroller: HTMLElement; fromLeft: number; fromTop: number; toLeft: number; toTop: number }[] = [];

  let preview: {
    sizes: Record<NodeId, number>;
    crossSizes: Record<NodeId, number>;
  } | null = null;
  let measure = measureOptions(container, userOptions);
  let geometry = computeGeometry(currentDoc, measure, measurement);
  let destroyed = false;

  const scheduler: FrameScheduler = createFrameScheduler();
  const watcher: SizeWatcher = createSizeWatcher(scheduler);
  const layers = new Map<LayerId, LayerRecord>();
  const nodes = new Map<NodeId, NodeRecord>();
  const observed = new Map<HTMLElement, PaneId>();
  const measureQueue = new Set<PaneRecord>();
  const updateListeners = new Set<(doc: LayoutDoc) => void>();
  const rendered = new Set<NodeId>();
  let renderQueued = false;
  const activeI18n = mountOptions.i18n ?? defaultLayoutI18n;
  const t = translatorFor(activeI18n);
  const i18nRevision = (): number => activeI18n.revision ?? 0;

  container.classList.add(ROOT_CLASS);
  if (mountOptions.className) {
    container.classList.add(...mountOptions.className.split(/\s+/).filter(Boolean));
  }
  if (!container.hasAttribute("tabindex")) container.tabIndex = -1;
  if (!container.hasAttribute("role")) container.setAttribute("role", "group");
  const ownsContainerLabel = !container.hasAttribute("aria-label");
  if (ownsContainerLabel) container.setAttribute("aria-label", t("dom.root.ariaLabel"));
  if (prefersReducedMotion(win)) container.style.setProperty("--layout-transition", "0ms");
  const applyShowSplitters = (visible: boolean): void => {
    if (visible) container.dataset.splitters = "visible";
    else delete container.dataset.splitters;
  };
  applyShowSplitters(mountOptions.showSplitters === true);
  container.replaceChildren();
  const liveRegion = el("div", {
    className: "nl-live-region",
    attrs: { role: "status", "aria-live": "polite", "aria-atomic": "true" },
  });
  container.appendChild(liveRegion);

  function applyTheme(notify = true): void {
    resolvedTheme = resolveTheme(themeMode, win);
    container.dataset.theme = resolvedTheme;
    container.dataset.themeMode = themeMode;
    if (notify) mountOptions.onThemeChange?.(resolvedTheme, themeMode);
  }

  function applyDensity(notify = true): void {
    resolvedDensity = resolveDensity(densityMode, win);
    container.dataset.density = resolvedDensity;
    container.dataset.densityMode = densityMode;
    if (notify) mountOptions.onDensityChange?.(resolvedDensity, densityMode);
  }

  function currentCameraOptions(): CameraAnimationOptions {
    const reduced = prefersReducedMotion(win);
    return {
      enabled: (cameraOverrides.enabled ?? true) && !reduced,
      duration: Math.max(
        0,
        cameraOverrides.duration ?? readTimeVar(container, "--layout-camera-duration", 180),
      ),
      easing:
        cameraOverrides.easing ??
        readCssString(container, "--layout-camera-easing", DEFAULT_CAMERA_EASING),
    };
  }

  function applyCameraMotion(): void {
    container.dataset.cameraMotion = currentCameraOptions().enabled ? "on" : "off";
  }

  applyTheme();
  applyDensity();
  applyCameraMotion();

  // --- measurement --------------------------------------------------------

  function measureOptions(node: HTMLElement, overrides: Partial<LayoutOptions>): LayoutOptions {
    const width = node.clientWidth || window.innerWidth;
    const gap = readVar(node, "--layout-gap", 8);
    const minPipe = readVar(
      node,
      "--layout-min-pipe-size",
      DEFAULT_LAYOUT_OPTIONS.minPipeSize,
    );
    const css: Partial<LayoutOptions> = {
      gap,
      padding: readVar(node, "--layout-padding", 8),
      scrollPadding: readVar(node, "--layout-scroll-padding", 4),
      headerSize: readVar(node, "--layout-header-size", 34),
      minPaneWidth: readVar(node, "--layout-min-pane-width", DEFAULT_LAYOUT_OPTIONS.minPaneWidth),
      minPaneHeight: readVar(node, "--layout-min-pane-height", DEFAULT_LAYOUT_OPTIONS.minPaneHeight),
      minPipeSize: minPipe,
      maxPipeSize: readVar(node, "--layout-max-pipe-size", DEFAULT_LAYOUT_OPTIONS.maxPipeSize),
      defaultPipeSize: Math.max(
        minPipe,
        Math.min(
          DEFAULT_LAYOUT_OPTIONS.maxPipeSize,
          Math.round(width * 0.34) || DEFAULT_LAYOUT_OPTIONS.defaultPipeSize,
        ),
      ),
      defaultPaneExtent: readVar(
        node,
        "--layout-default-pane-extent",
        DEFAULT_LAYOUT_OPTIONS.defaultPaneExtent,
      ),
      viewportWidth: width,
      viewportHeight: node.clientHeight || window.innerHeight,
    };
    const merged: Partial<LayoutOptions> = { ...css, ...stripUndefined(overrides) };
    if (overrides.viewportWidth === undefined) merged.viewportWidth = width;
    if (overrides.viewportHeight === undefined) {
      merged.viewportHeight = node.clientHeight || window.innerHeight;
    }
    return { ...measureDefaults(), ...stripUndefined(merged) };
  }

  function currentBounds(): CommandBounds {
    return boundsFromOptions(
      {
        minPipeSize: measure.minPipeSize,
        maxPipeSize: measure.maxPipeSize,
        defaultPipeSize: measure.defaultPipeSize,
        minPaneWidth: measure.minPaneWidth,
        minPaneHeight: measure.minPaneHeight,
      },
      userBounds,
    );
  }

  function docForGeometry(): LayoutDoc {
    if (!preview) return currentDoc;
    let changed = false;
    const nodes: Record<NodeId, LayoutDoc["nodes"][NodeId]> = { ...currentDoc.nodes };
    const ids = new Set([...Object.keys(preview.sizes), ...Object.keys(preview.crossSizes)]);
    for (const id of ids) {
      const node = currentDoc.nodes[id];
      if (!node) continue;
      const next = { ...node } as LayoutDoc["nodes"][NodeId];
      const size = preview.sizes[id];
      const crossSize = preview.crossSizes[id];
      if (size !== undefined) next.size = size;
      if (crossSize !== undefined) next.crossSize = crossSize;
      nodes[id] = next;
      changed = true;
    }
    return changed ? { ...currentDoc, nodes } : currentDoc;
  }

  function syncFillRect(): void {
    if (!fillEl) return;
    if (fillMode === "web") {
      container.style.setProperty("--nl-fill-left", "0px");
      container.style.setProperty("--nl-fill-top", "0px");
      container.style.setProperty("--nl-fill-width", px(win.innerWidth));
      container.style.setProperty("--nl-fill-height", px(win.innerHeight));
      return;
    }
    const rect = container.getBoundingClientRect();
    container.style.setProperty("--nl-fill-left", px(rect.left));
    container.style.setProperty("--nl-fill-top", px(rect.top));
    container.style.setProperty("--nl-fill-width", px(rect.width));
    container.style.setProperty("--nl-fill-height", px(rect.height));
  }

  function clearFillRect(): void {
    for (const key of [
      "--nl-fill-left",
      "--nl-fill-top",
      "--nl-fill-width",
      "--nl-fill-height",
    ]) {
      container.style.removeProperty(key);
    }
  }

  function syncFillAncestors(target: HTMLElement | null): void {
    for (const element of fillAncestors) element.classList.remove("is-fill-ancestor");
    fillAncestors.length = 0;
    if (!target) return;
    let current = target.parentElement;
    while (current && current !== container) {
      current.classList.add("is-fill-ancestor");
      fillAncestors.push(current);
      current = current.parentElement;
    }
  }

  function clearFillAncestors(): void {
    for (const element of fillAncestors) element.classList.remove("is-fill-ancestor");
    fillAncestors.length = 0;
  }

  function computeFillBox(
    nodeId: NodeId,
    mode: FillMode,
  ): { box: NodeBox; boxes: ReadonlyMap<NodeId, NodeBox> } | null {
    const node = currentDoc.nodes[nodeId];
    if (!node) return null;
    const viewportWidth = mode === "web" ? win.innerWidth : container.clientWidth || win.innerWidth;
    const viewportHeight = mode === "web" ? win.innerHeight : container.clientHeight || win.innerHeight;
    let wrapperId = "__nl_fs_wrapper__";
    while (currentDoc.nodes[wrapperId]) wrapperId += "_";
    const wrapper: Pipe = {
      kind: "pipe",
      id: wrapperId,
      flowAxis: "y",
      children: [nodeId],
    };
    const nodesCopy: Record<NodeId, LayoutDoc["nodes"][NodeId]> = { ...currentDoc.nodes };
    nodesCopy[nodeId] = { ...node, size: viewportHeight, crossSize: "fill" };
    nodesCopy[wrapperId] = wrapper;
    const layer = layerOfNode(currentDoc, nodeId);
    const fsDoc: LayoutDoc = {
      version: currentDoc.version,
      layers: [
        {
          id: "__nl_fs_layer__",
          rootId: wrapperId,
          activePaneId: layer?.activePaneId ?? null,
        },
      ],
      nodes: nodesCopy,
      activeLayerId: "__nl_fs_layer__",
    };
    const fsOptions: Partial<LayoutOptions> = {
      ...measure,
      // The synthetic wrapper's own scroll inset must not eat into the filled
      // target box; the target keeps its normal inner inset for its children.
      viewportWidth: viewportWidth + measure.scrollPadding * 2,
      viewportHeight: viewportHeight + measure.scrollPadding * 2,
      padding: 0,
      minPipeSize: 0,
      minPaneHeight: 0,
      maxPipeSize: Math.max(measure.maxPipeSize, viewportWidth, viewportHeight),
    };
    const fsGeometry = computeGeometry(fsDoc, fsOptions, measurement);
    const box = fsGeometry.byId.get(nodeId);
    return box ? { box, boxes: fsGeometry.byId } : null;
  }

  // --- render -------------------------------------------------------------

  function render(): void {
    if (destroyed) return;
    if (!resolveSingleTabsBar(currentDoc)) {
      singleTabsCollapsed.clear();
      pendingSingleTabsToggle = null;
    }
    if (ownsContainerLabel) container.setAttribute("aria-label", t("dom.root.ariaLabel"));
    measure = measureOptions(container, userOptions);
    let expandedOverrides: { sizes?: Record<NodeId, number>; crossSizes?: Record<NodeId, number> } | null = null;
    const expandable = (id: NodeId): boolean => {
      const node = currentDoc.nodes[id];
      if (!node || node.kind !== "pipe" || isRootPipe(currentDoc, id)) return false;
      const plan = planPipeExpandOverrides(currentDoc, id, measure);
      return Boolean(plan.sizes && Object.keys(plan.sizes).length > 0);
    };
    if (expandedPipeId) {
      if (!expandable(expandedPipeId)) {
        let nextTarget: NodeId | null = null;
        for (const ancestor of expandedFallbackChain) {
          if (expandable(ancestor)) {
            nextTarget = ancestor;
            break;
          }
        }
        expandedPipeId = nextTarget;
      }
      if (expandedPipeId) {
        const plan = planPipeExpandOverrides(currentDoc, expandedPipeId, measure);
        expandedOverrides = plan;
      }
    }
    expandedFallbackChain = [];
    geometry = computeGeometry(
      docForGeometry(),
      measure,
      measurement,
      expandedOverrides ?? undefined,
    );
    if (expandedPipeId) container.dataset.expandedPipe = expandedPipeId;
    else delete container.dataset.expandedPipe;
    container.classList.toggle("is-expanded", Boolean(expandedPipeId));
    const active = activeLayer(currentDoc);
    const liveLayers = new Set<LayerId>();

    for (const [index, layer] of currentDoc.layers.entries()) {
      if (layer.detached) continue; // lives in a pop-out surface
      const layerGeometry = geometry.layerById.get(layer.id);
      if (!layerGeometry) continue;
      liveLayers.add(layer.id);
      const record = ensureLayer(layer);
      applyLayer(record, layer, layerGeometry.root, active?.id === layer.id, index);
      renderNode(layerGeometry.root, { x: 0, y: 0, kind: "layer" }, record.track, layer);
    }

    for (const [id, record] of nodes) {
      if (rendered.has(id)) continue;
      disposeRecord(record);
      nodes.delete(id);
    }
    rendered.clear();
    for (const [id, record] of layers) {
      if (liveLayers.has(id)) continue;
      record.el.remove();
      layers.delete(id);
    }

    // Fill overlay: render the target subtree again with synthetic viewport
    // geometry while hiding the rest of the layout via CSS. The target element
    // keeps its DOM position (no reparenting). Only ancestors are neutralized;
    // the target itself keeps normal clipping/scroll so its content cannot
    // bleed outside the layout root.
    const fillTargetUsable = (id: NodeId): boolean => {
      if (!currentDoc.nodes[id]) return false;
      const layer = layerOfNode(currentDoc, id);
      if (!layer || layer.detached) return false;
      return Boolean(nodes.get(id));
    };
    if (fillNodeId && !fillTargetUsable(fillNodeId)) {
      let nextTarget: NodeId | null = null;
      for (const ancestor of fillFallbackChain) {
        if (fillTargetUsable(ancestor)) {
          nextTarget = ancestor;
          break;
        }
      }
      if (nextTarget !== null) {
        // Seamlessly move the active full action to the nearest surviving
        // parent DOM (closing a pane → its pipe; ungrouping a pipe → parent).
        fillNodeId = nextTarget;
      } else {
        const wasScreen = fillScreen;
        fillNodeId = null;
        fillScreen = false;
        if (wasScreen) exitNativeIfNeeded();
      }
    }
    fillFallbackChain = [];
    const fsLayer = fillNodeId ? layerOfNode(currentDoc, fillNodeId) : null;
    let fsRendered = false;
    if (fillNodeId && fsLayer) {
      const fsResult = computeFillBox(fillNodeId, fillMode);
      const fsBox = fsResult?.box;
      const targetRecord = nodes.get(fillNodeId);
      const parentTrack = targetRecord?.el.parentElement ?? null;
      if (fsResult && fsBox && targetRecord && parentTrack) {
        fsRendered = true;
        if (fillEl !== targetRecord.el) {
          fillEl?.classList.remove("is-fill-target");
          fillEl = targetRecord.el;
        }
        fillEl.classList.add("is-fill-target");
        container.classList.add("is-fill-active");
        container.dataset.fillMode = fillMode;
        if (fillScreen) container.dataset.fillScreen = "true";
        else delete container.dataset.fillScreen;
        syncFillAncestors(targetRecord.el);
        syncFillRect();
        renderNode(fsBox, { x: 0, y: 0, kind: "layer" }, parentTrack, fsLayer, fsResult.boxes);
      }
    }
    if (!fsRendered) {
      container.classList.remove("is-fill-active");
      delete container.dataset.fillMode;
      delete container.dataset.fillScreen;
      if (fillEl) {
        fillEl.classList.remove("is-fill-target");
        fillEl = null;
      }
      syncFillAncestors(null);
      clearFillRect();
    }

    const activePane = active && !active.detached ? (active.activePaneId ?? null) : null;
    if (activePane) ensurePaneActive(activePane);
    for (const record of nodes.values()) {
      if (record.kind !== "pane") continue;
      const isActive = activePane === record.id;
      if (record.el.classList.contains("is-active") !== isActive) {
        record.el.classList.toggle("is-active", isActive);
        if (isActive) record.el.dataset.paneActive = "true";
        else delete record.el.dataset.paneActive;
      }
      const tabIndex = isActive ? 0 : -1;
      if (record.el.tabIndex !== tabIndex) record.el.tabIndex = tabIndex;
    }
    for (const record of nodes.values()) {
      if (record.kind === "pipe") syncStrip(record);
    }
    if (cameraCenterMode === "continuous" && !suppressContinuousCenter) {
      // Keep the active pane centered after layout/viewport/focus changes.
      // Manual wheel scrolling is still allowed; the next change re-centers.
      const activeCenter = active && !active.detached ? active.activePaneId : null;
      if (activeCenter && geometry.byId.has(activeCenter)) {
        applyScrollPlan(
          scrollPlanForNode(geometry, activeCenter, "center", pipeScrollOffsets()),
          false,
        );
      }
    }
    mountOptions.onAfterRender?.({ root: container, doc: currentDoc, geometry });
  }

  function ensureLayer(layer: Layer): LayerRecord {
    let record = layers.get(layer.id);
    if (record) return record;
    const layerEl = el("div", { className: "nl-layer", attrs: { "data-layer-id": layer.id } });
    const track = el("div", { className: "nl-layer-track" });
    layerEl.appendChild(track);
    container.appendChild(layerEl);
    record = { id: layer.id, el: layerEl, track, styleKeys: [], flowAxis: "x" };
    layers.set(layer.id, record);
    return record;
  }

  function applyLayer(
    record: LayerRecord,
    layer: Layer,
    root: NodeBox,
    isActive: boolean,
    depth: number,
  ): void {
    record.el.style.zIndex = String(Math.max(0, depth));
    record.flowAxis = root.flowAxis ?? "x";
    record.el.dataset.flow = record.flowAxis;
    record.el.classList.toggle("is-active", isActive);
    record.el.toggleAttribute("inert", !isActive);
    record.el.setAttribute("aria-hidden", isActive ? "false" : "true");
    // The layer is a fixed frame; every pipe (including the root) scrolls
    // inside its own `.nl-pipe-body`, leaving its strip outside the scroller.
    record.track.style.width = px(geometry.options.viewportWidth);
    record.track.style.height = px(geometry.options.viewportHeight);
    void root;

    // Host style props (opacity, filter, transform, …) are applied inline.
    const style = layer.style ?? {};
    for (const key of record.styleKeys) {
      if (!(key in style)) record.el.style.removeProperty(key);
    }
    for (const [key, value] of Object.entries(style)) record.el.style.setProperty(key, value);
    record.styleKeys = Object.keys(style);
  }

  function renderNode(
    box: NodeBox,
    parent: { x: number; y: number; kind: "layer" | "pipe" },
    parentTrack: HTMLElement,
    layer: Layer,
    boxMap: ReadonlyMap<NodeId, NodeBox> = geometry.byId,
  ): void {
    if (box.kind === "pipe") renderPipe(box, parent, parentTrack, layer, boxMap);
    else renderPane(box, parent, parentTrack);
  }

  function renderPipe(
    box: NodeBox,
    parent: { x: number; y: number; kind: "layer" | "pipe" },
    parentTrack: HTMLElement,
    layer: Layer,
    boxMap: ReadonlyMap<NodeId, NodeBox> = geometry.byId,
  ): void {
    const node = currentDoc.nodes[box.id];
    if (!node || node.kind !== "pipe") return;
    rendered.add(box.id);
    let record = nodes.get(box.id);
    if (!record || record.kind !== "pipe") {
      record = createPipeRecord(box.id);
      nodes.set(box.id, record);
    }
    if (record.el.parentElement !== parentTrack) parentTrack.appendChild(record.el);
    const isRoot = parent.kind === "layer";
    record.el.classList.toggle("is-root", isRoot);
    const pipeAccessibleName = nodeDisplayTitle(currentDoc, box.id);
    record.el.setAttribute(
      "aria-label",
      isRoot ? t("dom.layer.ariaLabel", { id: pipeAccessibleName }) : pipeAccessibleName,
    );
    record.flowAxis = box.flowAxis ?? "x";
    record.el.dataset.flow = record.flowAxis;
    record.body.dataset.flow = record.flowAxis;
    const flowMode = box.flowMode ?? resolvePipeTraits(currentDoc, box.id).flow;
    record.el.dataset.flowMode = flowMode;
    const stripPosition = box.stripPosition ?? resolvePipeTraits(currentDoc, box.id).stripPosition;
    const previousStripPosition = record.el.dataset.stripPosition;
    record.el.dataset.stripPosition = stripPosition;
    record.el.classList.toggle("is-expanded", expandedPipeId === box.id);
    if (box.hidden) {
      record.el.classList.add("is-tab-hidden");
      for (const childId of box.childIds) {
        const child = boxMap.get(childId);
        if (child) renderNode(child, { x: box.inner.x, y: box.inner.y, kind: "pipe" }, record.track, layer, boxMap);
      }
      return;
    }
    if (record.el.classList.contains("is-tab-hidden")) record.el.classList.remove("is-tab-hidden");
    const x = box.x - parent.x;
    const y = box.y - parent.y;
    if (record.x !== x || record.y !== y) {
      setTranslate(record.el, x, y);
      record.x = x;
      record.y = y;
    }
    const pipeSizeChanged = record.width !== box.width || record.height !== box.height;
    if (record.width !== box.width) {
      record.el.style.width = px(box.width);
      record.width = box.width;
    }
    if (record.height !== box.height) {
      record.el.style.height = px(box.height);
      record.height = box.height;
    }
    if (record.contentWidth !== box.contentWidth) {
      record.track.style.width = px(box.contentWidth);
      record.contentWidth = box.contentWidth;
    }
    if (record.contentHeight !== box.contentHeight) {
      record.track.style.height = px(box.contentHeight);
      record.contentHeight = box.contentHeight;
    }
    const scrollPad = geometry.options.scrollPadding;
    if (record.track.dataset.scrollPad !== String(scrollPad)) {
      record.track.style.margin = scrollPad > 0 ? px(scrollPad) : "";
      record.track.dataset.scrollPad = String(scrollPad);
    }
    record.el.classList.toggle("is-overflowing", box.overflowX || box.overflowY);
    const resolvedGroupColor = box.color ? validCssColor(box.color) : null;
    if (resolvedGroupColor) record.el.style.setProperty("--nl-group-color", resolvedGroupColor);
    else record.el.style.removeProperty("--nl-group-color");

    // The group strip is only present when the pipe has one; keep the same
    // label DOM when only its edge changes so dblclick keeps working.
    if (box.stripRect !== null) {
      if (!record.strip) {
        record.strip = el("div", {
          className: "nl-pipe-strip",
          attrs: {
            role: "navigation",
            "data-nl-part": "pipe-strip",
            "data-pipe-id": box.id,
            "aria-label": t("dom.strip.ariaLabel", { label: node.label ?? box.id }),
          },
        });
        record.el.appendChild(record.strip);
      }
      record.strip.dataset.stripPosition = stripPosition;
    } else if (record.strip) {
      for (const cleanup of record.stripCleanups) cleanup();
      record.stripCleanups = [];
      record.strip.remove();
      record.strip = null;
      record.stripKey = "";
    }
    renderSettingsPanel(record);

    for (const childId of box.childIds) {
      const child = boxMap.get(childId);
      if (child) renderNode(child, { x: box.inner.x, y: box.inner.y, kind: "pipe" }, record.track, layer, boxMap);
    }
    syncSplitters(record, box, boxMap);
    if (
      record.strip &&
      (pipeSizeChanged || (previousStripPosition ?? "bottom") !== stripPosition)
    ) {
      scheduleStripOverflow(record.id);
    }
  }

  function createPipeRecord(id: NodeId): PipeRecord {
    const pipeEl = el("div", {
      className: "nl-pipe",
      attrs: { "data-node-id": id, "data-nl-part": "pipe-root", role: "group" },
    });
    const body = el("div", { className: "nl-pipe-body", attrs: { "data-nl-part": "pipe-body" } });
    const track = el("div", { className: "nl-pipe-track", attrs: { "data-nl-part": "pipe-track" } });
    body.appendChild(track);
    pipeEl.appendChild(body);
    return {
      kind: "pipe",
      id,
      el: pipeEl,
      body,
      track,
      strip: null,
      stripKey: "",
      stripActive: null,
      stripCleanups: [],
      settings: null,
      settingsKey: null,
      settingsCleanups: [],
      splitters: new Map(),
      x: Number.NaN,
      y: Number.NaN,
      width: -1,
      height: -1,
      contentWidth: -1,
      contentHeight: -1,
      flowAxis: "x",
    };
  }

  /**
   * The group strip lists this pipe's children (its tabs) with the active one
   * marked. Layout: `[name button][scrolling chip track][+ button]`; the name
   * and `+` stay pinned, the chips scroll independently.
   */
  function nodeTitle(childId: NodeId): string {
    return nodeDisplayTitle(currentDoc, childId);
  }

  /**
   * Stable OKLCH hue seed for the global single tabs bar. `pipe.id` is the
   * immutable identity of a pipe; label/color/children/size can change without
   * the group hue jumping around. Explicit Pipe.color still wins as an override.
   */
  function singleBarGroupHue(pipe: Pipe): number {
    let hash = 2166136261;
    for (let index = 0; index < pipe.id.length; index += 1) {
      hash ^= pipe.id.charCodeAt(index);
      hash = Math.imul(hash, 16777619) >>> 0;
    }
    return Math.round((hash % 3600) / 10);
  }

  function applySingleBarGroupColor(element: HTMLElement, pipe: Pipe): void {
    const explicit = pipe.color ? validCssColor(pipe.color) : null;
    if (explicit) {
      element.style.setProperty("--nl-group-color", explicit);
      element.style.removeProperty("--nl-group-hue");
    } else {
      element.style.removeProperty("--nl-group-color");
      element.style.setProperty("--nl-group-hue", String(singleBarGroupHue(pipe)));
    }
  }

  function singleBarPaneCount(pipeId: NodeId, memo: Map<NodeId, number>): number {
    const cached = memo.get(pipeId);
    if (cached !== undefined) return cached;
    const node = currentDoc.nodes[pipeId];
    if (!node || node.kind !== "pipe") return 0;
    let count = 0;
    for (const childId of node.children) {
      const child = currentDoc.nodes[childId];
      if (!child) continue;
      if (child.kind === "pane") count += 1;
      else count += singleBarPaneCount(childId, memo);
    }
    memo.set(pipeId, count);
    return count;
  }

  function singleBarGroupPath(pipe: Pipe, activePane: PaneId | null): boolean {
    return activePane !== null && isAncestor(currentDoc, pipe.id, activePane);
  }

  function singleBarSignature(
    pipe: Pipe,
    activePane: PaneId | null,
    countMemo: Map<NodeId, number>,
  ): string {
    const children = pipe.children
      .map((childId) => {
        const child = currentDoc.nodes[childId];
        if (!child) return "";
        if (child.kind === "pane") {
          return `p:${child.id}:${child.title ?? ""}:${child.paneType ?? ""}:${activePane === child.id ? "1" : "0"}`;
        }
        const collapsed = singleTabsCollapsed.has(childId);
        const activePath = singleBarGroupPath(child, activePane);
        return `g:${child.id}:${child.label ?? ""}:${child.color ?? ""}:${collapsed ? "c" : "e"}:${activePath ? "a" : "-"}:${singleBarPaneCount(childId, countMemo)}:{${singleBarSignature(child, activePane, countMemo)}}`;
      })
      .join("|");
    return `${pipe.id}:${pipe.label ?? ""}:${pipe.color ?? ""}:${children}`;
  }

  function syncSingleTabsBar(
    record: PipeRecord,
    pipe: Pipe,
    activePane: PaneId | null,
    settingsOpen: boolean,
  ): void {
    if (!record.strip) return;
    const countMemo = new Map<NodeId, number>();
    const key = `single|${i18nRevision()}|${settingsOpen ? "1" : "0"}|${activePane ?? ""}|${singleBarSignature(pipe, activePane, countMemo)}`;
    if (record.stripKey === key && record.strip.childElementCount > 0) return;
    const prevTabs = record.strip.querySelector<HTMLElement>(".nl-pipe-strip-tabs");
    const vertical = stripAxis(record.el.dataset.stripPosition) === "y";
    const scrollLeft = prevTabs ? (vertical ? prevTabs.scrollTop : prevTabs.scrollLeft) : 0;
    const prevActive = record.stripActive;
    // Preserve keyboard focus across a strip rebuild (activation/toggle/drag).
    const prevFocus = doc.activeElement;
    let focusDescriptor: { kind: "group" | "leaf" | "settings"; id: string; pipeId?: string; proxy?: boolean } | null = null;
    if (prevFocus instanceof HTMLElement && record.strip.contains(prevFocus)) {
      if (prevFocus.classList.contains("nl-single-tab-group-header")) {
        const id = prevFocus.dataset.singleTabGroup;
        if (id) focusDescriptor = { kind: "group", id };
      } else if (prevFocus.classList.contains("nl-single-tab-leaf")) {
        const id = prevFocus.dataset.childId;
        if (id) {
          focusDescriptor = {
            kind: "leaf",
            id,
            pipeId: prevFocus.dataset.pipeId ?? "",
            proxy: prevFocus.classList.contains("nl-single-tab-proxy"),
          };
        }
      } else if (prevFocus.classList.contains("nl-pipe-strip-label")) {
        focusDescriptor = { kind: "settings", id: prevFocus.dataset.pipeId ?? "" };
      }
    }
    record.stripKey = key;
    record.stripActive = activePane;
    record.strip.setAttribute("role", "navigation");
    record.strip.setAttribute("aria-label", t("dom.strip.group.treeAriaLabel"));
    for (const cleanup of record.stripCleanups) cleanup();
    record.stripCleanups = [];
    record.strip.replaceChildren();

    const tabs = el("div", { className: "nl-pipe-strip-tabs nl-single-tabs-track" });
    const labelText = pipe.label ?? pipe.id;
    const settingsLabel = el("button", {
      className: "nl-pipe-strip-label is-settings-tab" + (settingsOpen ? " is-active" : ""),
      text: labelText,
      attrs: {
        type: "button",
        "aria-expanded": settingsOpen ? "true" : "false",
        ...(settingsOpen ? { "aria-controls": settingsDomId(record.id) } : {}),
        title: t("dom.strip.settingsTab.title", { label: labelText }),
        "data-pipe-id": record.id,
        "data-settings-tab": "true",
        "aria-label": t("dom.strip.settingsTab.ariaLabel", { label: labelText }),
      },
    });
    tabs.appendChild(settingsLabel);

    const leafCache = new Map<string, HTMLElement>();
    const makeLeaf = (
      childId: NodeId,
      parentPipeId: NodeId,
      proxy = false,
    ): HTMLElement | null => {
      const cacheKey = `${proxy ? "proxy" : "leaf"}:${parentPipeId}:${childId}`;
      const cached = leafCache.get(cacheKey);
      if (cached) return cached;
      const childNode = currentDoc.nodes[childId];
      if (!childNode) return null;
      const title = nodeDisplayTitle(currentDoc, childId);
      const active = activePane === childId;
      const leaf = el("button", {
        className:
          "nl-pipe-strip-tab nl-single-tab-leaf" +
          (proxy ? " nl-single-tab-proxy" : "") +
          (active ? " is-active" : ""),
        attrs: {
          type: "button",
          ...(active ? { "aria-current": "true" } : {}),
          "data-child-id": childId,
          "data-child-kind": childNode.kind,
          "data-pipe-id": parentPipeId,
          title,
          "aria-label": title,
        },
      });
      const leafContent = el("span", {
        className: "nl-pipe-strip-tab-content",
        attrs: { "data-nl-part": "chip-content" },
      });
      leaf.appendChild(leafContent);
      if (!proxy && mountOptions.renderStripChip) {
        const cleanup = mountOptions.renderStripChip(childNode, leafContent, {
          pipeId: parentPipeId,
          childId,
          title,
          active,
          kind: childNode.kind,
          node: childNode,
          chip: leaf,
          content: leafContent,
        });
        if (typeof cleanup === "function") record.stripCleanups.push(cleanup);
      } else {
        leafContent.appendChild(el("span", { className: "nl-pipe-strip-tab-text", text: title }));
      }
      leafCache.set(cacheKey, leaf);
      return leaf;
    };

    const makeGroup = (
      groupPipeId: NodeId,
      parentPipeId: NodeId,
      depth: number,
    ): HTMLElement | null => {
      const groupPipe = currentDoc.nodes[groupPipeId];
      if (!groupPipe || groupPipe.kind !== "pipe") return null;
      const collapsed = singleTabsCollapsed.has(groupPipeId);
      const activePath = singleBarGroupPath(groupPipe, activePane);
      const groupLabel = groupPipe.label ?? groupPipeId;
      const count = singleBarPaneCount(groupPipeId, countMemo);
      const headLabel = t(
        activePath ? "dom.strip.group.ariaLabelActive" : "dom.strip.group.ariaLabel",
        { label: groupLabel, count },
      );
      const groupDomId = `nl-single-group-${instanceId}-${++singleBarGroupSeq}`;
      const group = el("div", {
        className:
          "nl-single-tab-group" +
          (collapsed ? " is-collapsed" : " is-expanded") +
          (activePath ? " is-active-path" : ""),
        attrs: {
          id: groupDomId,
          role: "group",
          "data-single-tab-group-wrap": groupPipeId,
          "data-depth": String(depth),
          "data-collapsed": collapsed ? "true" : "false",
          "data-active-path": activePath ? "true" : "false",
          "aria-label": headLabel,
          ...(pendingSingleTabsToggle?.pipeId === groupPipeId
            ? { "data-single-tab-animate": pendingSingleTabsToggle.collapsed ? "collapse" : "expand" }
            : {}),
        },
      });
      applySingleBarGroupColor(group, groupPipe);
      const header = el("button", {
        className:
          "nl-pipe-strip-tab nl-single-tab-group-header" +
          (activePath ? " is-active-path" : ""),
        attrs: {
          type: "button",
          "aria-expanded": collapsed ? "false" : "true",
          "aria-controls": groupDomId,
          "aria-label": headLabel,
          title: t(collapsed ? "dom.strip.group.expandTitle" : "dom.strip.group.collapseTitle", {
            label: groupLabel,
            count,
          }),
          "data-single-tab-group": groupPipeId,
          "data-pipe-id": parentPipeId,
          "data-child-id": groupPipeId,
          "data-child-kind": "pipe",
        },
      });
      header.append(
        el("span", { className: "nl-single-tab-group-dot", attrs: { "aria-hidden": "true" } }),
        el("span", { className: "nl-single-tab-group-label", text: groupLabel }),
        el("span", { className: "nl-single-tab-group-count", text: String(count) }),
        el("span", {
          className: "nl-single-tab-group-chevron",
          text: "▾",
          attrs: { "aria-hidden": "true" },
        }),
      );
      group.appendChild(header);
      if (collapsed) {
        if (activePath && activePane) {
          const pos = findNodePosition(currentDoc, activePane);
          if (pos) {
            const proxy = makeLeaf(activePane, pos.parentId, true);
            if (proxy) group.appendChild(proxy);
          }
        }
        return group;
      }
      const members = el("div", {
        className: "nl-single-tab-group-members",
        attrs: { role: "group" },
      });
      for (const childId of groupPipe.children) {
        const child = currentDoc.nodes[childId];
        if (!child) continue;
        if (child.kind === "pipe") {
          const nested = makeGroup(childId, groupPipeId, depth + 1);
          if (nested) members.appendChild(nested);
        } else {
          const leaf = makeLeaf(childId, groupPipeId);
          if (leaf) members.appendChild(leaf);
        }
      }
      if (members.childElementCount > 0) group.appendChild(members);
      return group;
    };

    for (const childId of pipe.children) {
      const child = currentDoc.nodes[childId];
      if (!child) continue;
      if (child.kind === "pipe") {
        const group = makeGroup(childId, record.id, 1);
        if (group) tabs.appendChild(group);
      } else {
        const leaf = makeLeaf(childId, record.id);
        if (leaf) tabs.appendChild(leaf);
      }
    }
    pendingSingleTabsToggle = null;

    const add = el("button", {
      className: "nl-pipe-strip-add",
      text: "+",
      attrs: {
        type: "button",
        title: t("dom.strip.addPane.title"),
        "data-pipe-id": record.id,
        "aria-label": t("dom.strip.addPane.label"),
      },
    });
    record.strip.append(tabs, add);
    if (scrollLeft > 0) {
      if (vertical) tabs.scrollTop = scrollLeft;
      else tabs.scrollLeft = scrollLeft;
    }
    if (focusDescriptor) {
      let el: HTMLElement | null = null;
      if (focusDescriptor.kind === "group") {
        el = Array.from(
          record.strip.querySelectorAll<HTMLElement>("[data-single-tab-group]"),
        ).find((item) => item.dataset.singleTabGroup === focusDescriptor!.id) ?? null;
      } else if (focusDescriptor.kind === "leaf") {
        el = Array.from(
          record.strip.querySelectorAll<HTMLElement>(".nl-single-tab-leaf"),
        ).find(
          (item) =>
            item.dataset.childId === focusDescriptor!.id &&
            item.dataset.pipeId === focusDescriptor!.pipeId &&
            (focusDescriptor!.proxy
              ? item.classList.contains("nl-single-tab-proxy")
              : !item.classList.contains("nl-single-tab-proxy")),
        ) ?? null;
      } else {
        el = Array.from(
          record.strip.querySelectorAll<HTMLElement>(".nl-pipe-strip-label"),
        ).find((item) => item.dataset.pipeId === focusDescriptor!.id) ?? null;
      }
      el?.focus({ preventScroll: true });
    }
    if (activePane && (prevActive !== activePane || prevTabs === null)) {
      scheduleReveal(record.id);
    }
    scheduleStripOverflow(record.id);
  }

  /**
   * The strip lists the special pinned settings tab (pipeName, not closable)
   * plus this pipe's child tabs. Layout: `[scrolling tab track][pinned +]`;
   * the settings tab is sticky at the start of the tab track.
   */
  function syncStrip(record: PipeRecord): void {
    if (!record.strip) return;
    const pipe = currentDoc.nodes[record.id];
    if (!pipe || pipe.kind !== "pipe") return;
    const layer = layerOfNode(currentDoc, record.id);
    const activePane = layer?.activePaneId ?? null;
    const settingsOpen = settingsPipeId === record.id;
    const singleBarRoot =
      resolveSingleTabsBar(currentDoc) && isRootPipe(currentDoc, record.id);
    if (singleBarRoot && layer) {
      syncSingleTabsBar(record, pipe, activePane, settingsOpen);
      return;
    }
    record.strip.setAttribute("role", "navigation");
    record.strip.setAttribute(
      "aria-label",
      t("dom.strip.ariaLabel", { label: pipe.label ?? record.id }),
    );
    const entries = pipe.children.map((childId) => {
      const child = currentDoc.nodes[childId];
      const title = nodeTitle(childId);
      const active =
        activePane !== null &&
        (childId === activePane || isAncestor(currentDoc, childId, activePane));
      return { childId, title, active, kind: child?.kind ?? "pane" };
    });
    let activeChild = entries.find((entry) => entry.active)?.childId ?? null;
    if (resolvePipeTraits(currentDoc, record.id).flow === "tabs" && activeChild === null && entries.length > 0) {
      entries[0]!.active = true;
      activeChild = entries[0]!.childId;
    }
    const key = `${pipe.label ?? ""}|${pipe.color ?? ""}|${entries
      .map((entry) => `${entry.childId}:${entry.kind}:${entry.title}`)
      .join("|")}|i18n:${i18nRevision()}`;
    if (record.stripKey === key && record.strip.childElementCount > 0) {
      // Active/settings state changed only: update classes/aria in place so
      // host renderStripChip DOM (iframes, custom nodes) is never rebuilt.
      const prevActive = record.stripActive;
      record.stripActive = activeChild;
      const tabs = record.strip.querySelector<HTMLElement>(".nl-pipe-strip-tabs");
      if (tabs) {
        for (const tab of tabs.querySelectorAll<HTMLElement>(".nl-pipe-strip-tab")) {
          const active = tab.dataset.childId === activeChild;
          tab.classList.toggle("is-active", active);
          tab.removeAttribute("aria-selected");
          if (active) tab.setAttribute("aria-current", "true");
          else tab.removeAttribute("aria-current");
        }
        const label = tabs.querySelector<HTMLElement>(".nl-pipe-strip-label");
        if (label) {
          label.classList.toggle("is-active", settingsOpen);
          label.removeAttribute("aria-selected");
          label.setAttribute("aria-expanded", settingsOpen ? "true" : "false");
          if (settingsOpen) label.setAttribute("aria-controls", settingsDomId(record.id));
          else label.removeAttribute("aria-controls");
        }
      }
      if (activeChild && prevActive !== activeChild) scheduleReveal(record.id);
      return;
    }
    const prevTabs = record.strip.querySelector<HTMLElement>(".nl-pipe-strip-tabs");
    const vertical = stripAxis(record.el.dataset.stripPosition) === "y";
    const scrollLeft = prevTabs ? (vertical ? prevTabs.scrollTop : prevTabs.scrollLeft) : 0;
    const prevActive = record.stripActive;
    record.stripKey = key;
    record.stripActive = activeChild;
    for (const cleanup of record.stripCleanups) cleanup();
    record.stripCleanups = [];
    record.strip.replaceChildren();

    const tabs = el("div", { className: "nl-pipe-strip-tabs" });
    const labelText = pipe.label ?? pipe.id;
    const label = el("button", {
      className: "nl-pipe-strip-label is-settings-tab" + (settingsOpen ? " is-active" : ""),
      text: labelText,
      attrs: {
        type: "button",
        "aria-expanded": settingsOpen ? "true" : "false",
        ...(settingsOpen ? { "aria-controls": settingsDomId(record.id) } : {}),
        title: t("dom.strip.settingsTab.title", { label: labelText }),
        "data-pipe-id": record.id,
        "data-settings-tab": "true",
        "aria-label": t("dom.strip.settingsTab.ariaLabel", { label: labelText }),
      },
    });
    tabs.appendChild(label);
    for (const entry of entries) {
      const tab = el("button", {
        className: "nl-pipe-strip-tab" + (entry.active ? " is-active" : ""),
        attrs: {
          type: "button",
          ...(entry.active ? { "aria-current": "true" } : {}),
          "data-child-id": entry.childId,
          "data-child-kind": entry.kind,
          "data-pipe-id": record.id,
          title: entry.title,
        },
      });
      const childNode = currentDoc.nodes[entry.childId];
      const tabContent = el("span", {
        className: "nl-pipe-strip-tab-content",
        attrs: { "data-nl-part": "chip-content" },
      });
      tab.appendChild(tabContent);
      if (mountOptions.renderStripChip && childNode) {
        const cleanup = mountOptions.renderStripChip(childNode, tabContent, {
          pipeId: record.id,
          childId: entry.childId,
          title: entry.title,
          active: entry.active,
          kind: entry.kind,
          node: childNode,
          chip: tab,
          content: tabContent,
        });
        if (typeof cleanup === "function") record.stripCleanups.push(cleanup);
      } else {
        tabContent.appendChild(el("span", { className: "nl-pipe-strip-tab-text", text: entry.title }));
      }
      tabs.appendChild(tab);
    }

    const add = el("button", {
      className: "nl-pipe-strip-add",
      text: "+",
      attrs: {
        type: "button",
        title: t("dom.strip.addPane.title"),
        "data-pipe-id": record.id,
        "aria-label": t("dom.strip.addPane.label"),
      },
    });

    record.strip.append(tabs, add);
    if (scrollLeft > 0) {
      if (vertical) tabs.scrollTop = scrollLeft;
      else tabs.scrollLeft = scrollLeft;
    }

    // Keep the active chip visible without scrolling the page. Layout reads
    // are deferred to one rAF (batch read → batched writes) so rendering N
    // strips never forces N synchronous layouts during mount.
    if (activeChild && (prevActive !== activeChild || prevTabs === null)) {
      scheduleReveal(record.id);
    }
    // The pinned "+" separator shadow is only shown once chips actually
    // overflow their viewport; measure in the same deferred frame.
    scheduleStripOverflow(record.id);
  }

  function scheduleStripOverflow(pipeId: NodeId): void {
    pendingStripOverflow.add(pipeId);
    if (stripOverflowScheduled) return;
    stripOverflowScheduled = true;
    scheduler.schedule(() => {
      stripOverflowScheduled = false;
      syncStripOverflows();
    });
  }

  function syncStripOverflows(): void {
    if (destroyed) {
      pendingStripOverflow.clear();
      return;
    }
    const updates: Array<{ strip: HTMLElement; overflow: boolean }> = [];
    for (const id of pendingStripOverflow) {
      const record = nodes.get(id);
      if (!record || record.kind !== "pipe" || !record.strip) continue;
      const tabs = record.strip.querySelector<HTMLElement>(".nl-pipe-strip-tabs");
      if (!tabs) continue;
      const vertical = stripAxis(record.el.dataset.stripPosition) === "y";
      const total = vertical ? tabs.scrollHeight : tabs.scrollWidth;
      const viewport = vertical ? tabs.clientHeight : tabs.clientWidth;
      updates.push({ strip: record.strip, overflow: total > viewport + 1 });
    }
    pendingStripOverflow.clear();
    for (const { strip, overflow } of updates) {
      if (overflow) strip.dataset.tabsOverflow = "true";
      else delete strip.dataset.tabsOverflow;
    }
  }

  // --- pipe settings tab ---------------------------------------------------

  function settingsButton(
    action: string,
    text: string,
    extra: Record<string, string> = {},
  ): HTMLButtonElement {
    return el("button", {
      className: "nl-pipe-settings-btn",
      text,
      attrs: { type: "button", "data-settings-action": action, ...extra },
    }) as HTMLButtonElement;
  }

  function removeSettingsChild(_pipeId: NodeId, childId: NodeId): void {
    const docNow = currentDoc;
    const node = docNow.nodes[childId];
    if (!node) return;
    if (node.kind === "pipe" && isRootPipe(docNow, childId)) return;
    if (!findNodePosition(docNow, childId)) return;
    if (node.kind === "pane") mountOptions.onCommand?.({ type: "remove-pane", paneId: childId });
    else mountOptions.onCommand?.({ type: "remove-pipe", pipeId: childId });
  }

  function afterSettingsMutation(): void {
    if (settingsPipeId !== null && !currentDoc.nodes[settingsPipeId]) {
      settingsPipeId = null;
      settingsSelection.clear();
    }
    render();
  }

  function focusSettingsChild(pipeId: NodeId, childId: NodeId): void {
    const docNow = currentDoc;
    const layer = layerOfNode(docNow, pipeId);
    if (!layer) return;
    const paneId = focusTargetInSubtree(docNow, layer, childId);
    if (!paneId) return;
    activate(childId, { by: "settings", camera: "nearest", closeSettings: true });
  }

  function settingsFlowMode(panel: HTMLElement): "scroll" | "tabs" {
    const inner = panel.querySelector<HTMLElement>(".nl-pipe-settings-pipe");
    return inner?.dataset.flowMode === "tabs" ? "tabs" : "scroll";
  }

  function syncSettingsActive(panel: HTMLElement, tabId: string): void {
    const flowMode = settingsFlowMode(panel);
    for (const chip of panel.querySelectorAll<HTMLElement>("[data-settings-embed-tab]")) {
      const active = chip.dataset.settingsEmbedTab === tabId;
      chip.classList.toggle("is-active", active);
      if (flowMode === "tabs") {
        chip.setAttribute("role", "tab");
        chip.setAttribute("aria-selected", active ? "true" : "false");
        chip.removeAttribute("aria-current");
        chip.tabIndex = active ? 0 : -1;
      } else {
        chip.removeAttribute("role");
        chip.removeAttribute("aria-selected");
        chip.removeAttribute("tabindex");
        if (active) chip.setAttribute("aria-current", "true");
        else chip.removeAttribute("aria-current");
      }
    }
    for (const pane of panel.querySelectorAll<HTMLElement>(".nl-settings-pane[data-settings-panel]")) {
      const active = pane.dataset.settingsPanel === tabId;
      pane.classList.toggle("is-settings-focus", active);
      const hidden = flowMode === "tabs" && !active;
      pane.classList.toggle("is-tab-hidden", hidden);
      pane.setAttribute("aria-hidden", hidden ? "true" : "false");
      const splitter = panel.querySelector<HTMLElement>(
        `.nl-settings-splitter[data-settings-splitter="${pane.dataset.settingsPanel ?? ""}"]`,
      );
      splitter?.classList.toggle("is-tab-hidden", hidden);
    }
  }

  function scrollSettingsTab(panel: HTMLElement, tabId: string): void {
    if (settingsFlowMode(panel) === "tabs") return;
    const body = panel.querySelector<HTMLElement>(
      ".nl-pipe-settings-pipe > .nl-pipe-body",
    );
    if (!body) return;
    const pane = Array.from(
      panel.querySelectorAll<HTMLElement>(".nl-settings-pane[data-settings-panel]"),
    ).find((item) => item.dataset.settingsPanel === tabId);
    if (!pane) return;
    const bodyRect = body.getBoundingClientRect();
    const paneRect = pane.getBoundingClientRect();
    const targetTop = body.scrollTop + (paneRect.top - bodyRect.top);
    if (
      targetTop < body.scrollTop ||
      targetTop + paneRect.height > body.scrollTop + body.clientHeight
    ) {
      body.scrollTop = Math.max(0, targetTop - 2);
    }
  }

  function onSettingsClick(event: MouseEvent, pipeId: NodeId): void {
    if (suppressSettingsClick) {
      suppressSettingsClick = false;
      return;
    }
    const target = event.target as Element | null;
    if (!(target instanceof Element)) return;
    const treeToggle = target.closest<HTMLElement>("[data-settings-tree-toggle]");
    if (treeToggle?.dataset.settingsTreeToggle) {
      event.preventDefault();
      const groupId = treeToggle.dataset.settingsTreeToggle;
      if (settingsTreeCollapsed.has(groupId)) settingsTreeCollapsed.delete(groupId);
      else settingsTreeCollapsed.add(groupId);
      render();
      return;
    }
    const openPipeButton = target.closest<HTMLElement>("[data-settings-open-pipe]");
    if (openPipeButton?.dataset.settingsOpenPipe) {
      const targetPipeId = openPipeButton.dataset.settingsOpenPipe;
      const targetPipe = currentDoc.nodes[targetPipeId];
      if (!targetPipe || targetPipe.kind !== "pipe") return;
      settingsActiveTab.set(targetPipeId, "tabs");
      setPipeSettings(targetPipeId);
      return;
    }
    const resetAll = target.closest<HTMLElement>("[data-settings-reset-all]");
    if (resetAll) {
      event.preventDefault();
      mountOptions.onResetAll?.();
      return;
    }
    const rootLink = target.closest<HTMLElement>("[data-settings-root-link]");
    if (rootLink?.dataset.settingsRootLink) {
      event.preventDefault();
      const rootId = rootLink.dataset.settingsRootLink;
      const rootNode = currentDoc.nodes[rootId];
      if (!rootNode || rootNode.kind !== "pipe") return;
      settingsActiveTab.set(rootId, "tabs");
      setPipeSettings(rootId);
      return;
    }
    const embedTab = target.closest<HTMLElement>("[data-settings-embed-tab]");
    if (embedTab?.dataset.settingsEmbedTab) {
      const nextTab = embedTab.dataset.settingsEmbedTab;
      settingsActiveTab.set(pipeId, nextTab);
      const record = nodes.get(pipeId);
      const panel = record?.kind === "pipe" ? record.settings : null;
      if (panel) {
        syncSettingsActive(panel, nextTab);
        scrollSettingsTab(panel, nextTab);
      }
      embedTab.focus({ preventScroll: true });
      return;
    }
    const focusButton = target.closest<HTMLElement>("[data-settings-focus]");
    if (focusButton?.dataset.settingsFocus) {
      focusSettingsChild(pipeId, focusButton.dataset.settingsFocus);
      return;
    }
    const closeButton = target.closest<HTMLElement>("[data-settings-close]");
    if (closeButton?.dataset.settingsClose) {
      const childId = closeButton.dataset.settingsClose;
      settingsSelection.delete(childId);
      removeSettingsChild(pipeId, childId);
      afterSettingsMutation();
      return;
    }
    const actionButton = target.closest<HTMLElement>("[data-settings-action]");
    if (!actionButton) return;
    const action = actionButton.dataset.settingsAction;
    const pipe = currentDoc.nodes[pipeId];
    if (!pipe || pipe.kind !== "pipe") return;
    if (action === "rename") {
      if (mountOptions.onPipeRenameRequest) mountOptions.onPipeRenameRequest(pipeId);
      else mountOptions.onPipeLabelClick?.(pipeId);
      return;
    }
    if (action === "add-pane") {
      mountOptions.onAddPane?.({ pipeId });
      return;
    }
    if (action === "dissolve") {
      if (isRootPipe(currentDoc, pipeId)) return;
      settingsPipeId = null;
      settingsSelection.clear();
      mountOptions.onCommand?.({ type: "dissolve-pipe", pipeId });
      render();
      return;
    }
    if (action === "fill-niri") {
      toggleFillAction(pipeId, "niri");
      return;
    }
    if (action === "fill-web") {
      toggleFillAction(pipeId, "web");
      return;
    }
    if (action === "screen") {
      activateScreenFill(pipeId);
      return;
    }
    if (action === "expand") {
      togglePipeExpand(pipeId);
      return;
    }
    if (action === "center" || action === "center-follow") {
      const layer = layerOfNode(currentDoc, pipeId);
      const activePane = layer?.activePaneId ?? null;
      const activeChild =
        activePane !== null
          ? pipe.children.find(
              (id) => id === activePane || isAncestor(currentDoc, id, activePane),
            ) ?? null
          : null;
      const target =
        activePane !== null &&
        (activePane === pipeId || isAncestor(currentDoc, pipeId, activePane))
          ? activePane
          : activeChild ?? pipeId;
      if (action === "center-follow") {
        cameraCenterMode = cameraCenterMode === "continuous" ? "off" : "continuous";
        closeSettingsForViewAction();
        render();
        if (cameraCenterMode === "continuous") centerNode(target, true);
        return;
      }
      closeSettingsForViewAction();
      render();
      centerNode(target, true);
      return;
    }
    if (action === "strip-cycle") {
      const order = ["bottom", "top", "left", "right"] as const;
      const current = resolvePipeTraits(currentDoc, pipeId).stripPosition;
      const next = order[(order.indexOf(current) + 1) % order.length]!;
      mountOptions.onCommand?.({ type: "set-pipe-traits", pipeId: pipeId, patches: [{ trait: "stripPosition", value: next }] });
      render();
      return;
    }
    const layer = layerOfNode(currentDoc, pipeId);
    const activePane = layer?.activePaneId ?? null;
    const activeChild =
      activePane !== null
        ? pipe.children.find(
            (id) => id === activePane || isAncestor(currentDoc, id, activePane),
          ) ?? null
        : null;
    let targets: NodeId[] = [];
    if (action === "close-selected") {
      const descendants: NodeId[] = [];
      const collect = (id: NodeId): void => {
        const node = currentDoc.nodes[id];
        if (!node || node.kind !== "pipe") return;
        for (const childId of node.children) {
          descendants.push(childId);
          collect(childId);
        }
      };
      collect(pipeId);
      targets = descendants.filter((id) => settingsSelection.has(id));
    } else if (action === "close-others") {
      targets = activeChild ? pipe.children.filter((id) => id !== activeChild) : [];
    } else if (action === "close-all") {
      targets = [...pipe.children];
    }
    if (targets.length === 0) return;
    settingsSelection.clear();
    for (const childId of targets) removeSettingsChild(pipeId, childId);
    afterSettingsMutation();
  }

  function onSettingsFieldChange(
    field: string,
    control: HTMLInputElement | HTMLSelectElement,
    pipeId: NodeId,
  ): void {
    const pipe = currentDoc.nodes[pipeId];
    if (!pipe || pipe.kind !== "pipe") return;
    const isRoot = isRootPipe(currentDoc, pipeId);
    const emit = (command: LayoutCommand): void => {
      mountOptions.onCommand?.(command);
      render();
    };
    if (field === "label") {
      const value = control.value.trim();
      emit({ type: "set-pipe-traits", pipeId: pipeId, patches: [{ trait: "label", value: value.length > 0 ? value : null }] });
      return;
    }
    if (field === "color") {
      const value = control.value.trim();
      emit({ type: "set-pipe-traits", pipeId: pipeId, patches: [{ trait: "color", value: value.length > 0 ? value : null }] });
      return;
    }
    if (field === "flow") {
      if (control.value === "") {
        if (!isRoot) emit({ type: "set-pipe-traits", pipeId: pipeId, patches: [{ trait: "flow", inherit: true }] });
        return;
      }
      if (control.value === "scroll" || control.value === "tabs") {
        emit({ type: "set-pipe-traits", pipeId: pipeId, patches: [{ trait: "flow", value: control.value }] });
      }
      return;
    }
    if (field === "resizeMode" && (control.value === "extend" || control.value === "resize")) {
      emit({ type: "set-resize-mode", mode: control.value });
      return;
    }
    if (
      field === "titleDoubleClick" &&
      (control.value === "niri" || control.value === "web" || control.value === "screen")
    ) {
      emit({ type: "set-title-double-click", mode: control.value });
      return;
    }
    if (
      field === "dragOutPopout" &&
      (control.value === "none" ||
        control.value === "layer" ||
        control.value === "pip" ||
        control.value === "window" ||
        control.value === "tab")
    ) {
      emit({ type: "set-drag-out-popout", popout: control.value });
      return;
    }
    if (field === "singleTabsBar") {
      emit({ type: "set-single-tabs-bar", enabled: control.value === "true" });
      return;
    }
    if (field === "doubleClickInterval" || field === "longPressDuration") {
      const value = Number(control.value);
      if (!Number.isFinite(value) || value < 10 || value > 10000) {
        control.setCustomValidity(
          t(
            field === "doubleClickInterval"
              ? "dom.settings.fields.doubleClickIntervalInvalid"
              : "dom.settings.fields.longPressDurationInvalid",
          ),
        );
        control.reportValidity();
        return;
      }
      control.setCustomValidity("");
      settingsDetectorState.delete(`${pipeId}:${field}`);
      if (field === "doubleClickInterval") {
        emit({ type: "set-double-click-interval", interval: value });
      } else {
        emit({ type: "set-long-press-duration", duration: value });
      }
      return;
    }
    if (field === "newPaneType") {
      if (control.value.length === 0) {
        if (!isRoot) emit({ type: "set-pipe-traits", pipeId: pipeId, patches: [{ trait: "newPaneType", inherit: true }] });
        return;
      }
      emit({ type: "set-pipe-traits", pipeId: pipeId, patches: [{ trait: "newPaneType", value: control.value }] });
      return;
    }
    if (field === "stripPosition") {
      const value = control.value;
      if (value === "") {
        if (!isRoot) {
          emit({ type: "set-pipe-traits", pipeId: pipeId, patches: [{ trait: "stripPosition", inherit: true }] });
        }
        return;
      }
      if (value === "bottom" || value === "top" || value === "left" || value === "right") {
        emit({ type: "set-pipe-traits", pipeId: pipeId, patches: [{ trait: "stripPosition", value: value }] });
      }
      return;
    }
    if (field === "gap") {
      const raw = control.value.trim();
      if (raw.length === 0) {
        control.setCustomValidity("");
        if (isRoot) emit({ type: "set-pipe-traits", pipeId: pipeId, patches: [{ trait: "gap", value: null }] });
        else emit({ type: "set-pipe-traits", pipeId: pipeId, patches: [{ trait: "gap", inherit: true }] });
        return;
      }
      const gap = Number(raw);
      if (!Number.isFinite(gap) || gap < 0) {
        control.setCustomValidity(t("dom.settings.fields.gapInvalid"));
        control.reportValidity();
        return;
      }
      control.setCustomValidity("");
      emit({ type: "set-pipe-traits", pipeId: pipeId, patches: [{ trait: "gap", value: gap }] });
      return;
    }
    if (field === "maxLength") {
      const value = control.value.trim();
      if (value.length === 0) {
        control.setCustomValidity("");
        if (isRoot) emit({ type: "set-pipe-traits", pipeId: pipeId, patches: [{ trait: "maxLength", value: null }] });
        else emit({ type: "set-pipe-traits", pipeId: pipeId, patches: [{ trait: "maxLength", inherit: true }] });
        return;
      }
      if (!isRoot && (value === "∞" || value === t("dom.settings.fields.unlimited"))) {
        control.setCustomValidity("");
        emit({ type: "set-pipe-traits", pipeId: pipeId, patches: [{ trait: "maxLength", value: null }] });
        return;
      }
      if (!isMaxLengthValue(value)) {
        control.setCustomValidity(t("dom.settings.fields.maxLengthInvalid"));
        control.reportValidity();
        return;
      }
      control.setCustomValidity("");
      emit({ type: "set-pipe-traits", pipeId: pipeId, patches: [{ trait: "maxLength", value: value }] });
      return;
    }
    if (field === "defaultLength") {
      const value = control.value.trim();
      if (value.length === 0) {
        control.setCustomValidity("");
        if (isRoot) emit({ type: "set-pipe-traits", pipeId: pipeId, patches: [{ trait: "defaultLength", value: null }] });
        else emit({ type: "set-pipe-traits", pipeId: pipeId, patches: [{ trait: "defaultLength", inherit: true }] });
        return;
      }
      if (!isDefaultLengthValue(value)) {
        control.setCustomValidity(t("dom.settings.fields.defaultLengthInvalid"));
        control.reportValidity();
        return;
      }
      control.setCustomValidity("");
      emit({ type: "set-pipe-traits", pipeId: pipeId, patches: [{ trait: "defaultLength", value: value }] });
      return;
    }
    if (field === "minLength") {
      const value = control.value.trim();
      if (value.length === 0) {
        control.setCustomValidity("");
        if (isRoot) emit({ type: "set-pipe-traits", pipeId: pipeId, patches: [{ trait: "minLength", value: null }] });
        else emit({ type: "set-pipe-traits", pipeId: pipeId, patches: [{ trait: "minLength", inherit: true }] });
        return;
      }
      if (!isRoot && (value === "∞" || value === t("dom.settings.fields.unlimited"))) {
        control.setCustomValidity("");
        emit({ type: "set-pipe-traits", pipeId: pipeId, patches: [{ trait: "minLength", value: null }] });
        return;
      }
      if (!isMaxLengthValue(value)) {
        control.setCustomValidity(t("dom.settings.fields.minLengthInvalid"));
        control.reportValidity();
        return;
      }
      control.setCustomValidity("");
      emit({ type: "set-pipe-traits", pipeId: pipeId, patches: [{ trait: "minLength", value: value }] });
    }
  }

  function descendantIdsOf(pipeId: NodeId): NodeId[] {
    const out: NodeId[] = [];
    const collect = (id: NodeId): void => {
      const node = currentDoc.nodes[id];
      if (!node || node.kind !== "pipe") return;
      for (const childId of node.children) {
        if (!currentDoc.nodes[childId]) continue;
        out.push(childId);
        collect(childId);
      }
    };
    collect(pipeId);
    return out;
  }

  /** Update selection checkboxes/footer in place without rebuilding the panel. */
  function syncSettingsSelectionUi(pipeId: NodeId): void {
    const record = nodes.get(pipeId);
    const panel = record?.kind === "pipe" ? record.settings : null;
    if (!panel) return;
    const all = descendantIdsOf(pipeId);
    const allSet = new Set(all);
    for (const id of [...settingsSelection]) {
      if (!allSet.has(id)) settingsSelection.delete(id);
    }
    for (const check of panel.querySelectorAll<HTMLInputElement>("[data-settings-check]")) {
      const childId = check.dataset.settingsCheck;
      if (childId) check.checked = settingsSelection.has(childId);
    }
    const selected = all.filter((id) => settingsSelection.has(id)).length;
    const selectAll = panel.querySelector<HTMLInputElement>("[data-settings-select-all]");
    if (selectAll) {
      selectAll.checked = all.length > 0 && selected === all.length;
      selectAll.indeterminate = selected > 0 && selected < all.length;
    }
    const closeSelected = panel.querySelector<HTMLButtonElement>(
      '[data-settings-action="close-selected"]',
    );
    if (closeSelected) closeSelected.disabled = selected === 0;
  }

  function onSettingsChange(event: Event, pipeId: NodeId): void {
    const target = event.target;
    const pipe = currentDoc.nodes[pipeId];
    if (!pipe || pipe.kind !== "pipe") return;
    if (
      (target instanceof HTMLInputElement || target instanceof HTMLSelectElement) &&
      target.dataset.settingsField
    ) {
      onSettingsFieldChange(target.dataset.settingsField, target, pipeId);
      return;
    }
    if (!(target instanceof HTMLInputElement)) return;
    if (target.dataset.settingsSelectAll !== undefined) {
      settingsSelection.clear();
      if (target.checked) {
        for (const childId of descendantIdsOf(pipeId)) settingsSelection.add(childId);
      }
      syncSettingsSelectionUi(pipeId);
      return;
    }
    const childId = target.dataset.settingsCheck;
    if (!childId) return;
    if (target.checked) settingsSelection.add(childId);
    else settingsSelection.delete(childId);
    syncSettingsSelectionUi(pipeId);
  }

  function ensureSettingsPanel(record: PipeRecord): void {
    const open = settingsPipeId === record.id;
    record.el.classList.toggle("is-settings-open", open);
    record.strip?.classList.toggle("is-settings-open", open);
    const settingsLabel = record.strip?.querySelector<HTMLElement>(".nl-pipe-strip-label");
    if (settingsLabel) {
      settingsLabel.classList.toggle("is-active", open);
      settingsLabel.removeAttribute("aria-selected");
      settingsLabel.setAttribute("aria-expanded", open ? "true" : "false");
      if (open) settingsLabel.setAttribute("aria-controls", settingsDomId(record.id));
      else settingsLabel.removeAttribute("aria-controls");
    }
    if (!open) {
      settingsActiveTab.delete(record.id);
      for (const key of [...settingsDetectorState.keys()]) {
        if (key.startsWith(`${record.id}:`)) settingsDetectorState.delete(key);
      }
      for (const cleanup of record.settingsCleanups) cleanup();
      record.settingsCleanups = [];
      if (record.settings) {
        record.settings.remove();
        record.settings = null;
        record.settingsKey = null;
      }
      return;
    }
    if (record.settings) return;
    const panel = el("div", {
      className: "nl-pipe-settings",
      attrs: {
        id: settingsDomId(record.id),
        "data-nl-part": "settings-panel",
        role: "region",
        tabindex: "-1",
        "data-pipe-id": record.id,
        "aria-label": t("dom.settings.ariaLabel"),
      },
    });
    panel.addEventListener("click", (event) => onSettingsClick(event as MouseEvent, record.id));
    panel.addEventListener("change", (event) => onSettingsChange(event, record.id));
    panel.addEventListener("submit", (event) => {
      event.preventDefault();
      const form = event.target;
      if (!(form instanceof HTMLFormElement)) return;
      const active = doc.activeElement;
      if (active instanceof HTMLElement && form.contains(active)) active.blur();
    });
    record.el.appendChild(panel);
    record.settings = panel;
    record.settingsKey = null;
  }

  interface SettingsPaneEntry {
    pane: HTMLElement;
    content: HTMLElement;
    splitter: HTMLElement;
  }

  function settingsWidthLimits(recordId: NodeId): { panelWidth: number; maxWidth: number } {
    const layer = layerOfNode(currentDoc, recordId);
    const rootId = layer?.rootId ?? recordId;
    const rootBox = geometry.byId.get(rootId);
    const fallbackWidth = container.clientWidth || DEFAULT_SETTINGS_WIDTH;
    const panelWidth = Math.max(
      0,
      rootBox ? rootBox.inner.width + geometry.options.scrollPadding * 2 : fallbackWidth,
    );
    const maxLength = resolvePipeTraits(currentDoc, rootId).maxLength;
    const rootVisibleHeight = rootBox
      ? rootBox.inner.height + geometry.options.scrollPadding * 2
      : geometry.options.viewportHeight;
    const cap = resolveMaxLengthPx(maxLength, panelWidth, geometry.options, {
      width: panelWidth,
      height: rootVisibleHeight,
    });
    const maxWidth = Math.max(0, Math.min(panelWidth, Number.isFinite(cap) ? cap : panelWidth));
    return { panelWidth, maxWidth };
  }

  function syncSettingsWidth(panel: HTMLElement, recordId: NodeId): void {
    const { panelWidth, maxWidth } = settingsWidthLimits(recordId);
    const stored = settingsPaneWidths.get(recordId);
    const width = Math.max(0, Math.min(stored ?? DEFAULT_SETTINGS_WIDTH, maxWidth, panelWidth));
    panel.style.setProperty("--nl-settings-width", px(width));
    for (const handle of panel.querySelectorAll<HTMLElement>("[data-settings-width-handle]")) {
      handle.setAttribute("aria-valuemin", String(Math.round(Math.min(240, maxWidth))));
      handle.setAttribute("aria-valuemax", String(Math.round(maxWidth)));
      handle.setAttribute("aria-valuenow", String(Math.round(width)));
      handle.setAttribute("aria-valuetext", `${Math.round(width)}px`);
    }
  }

  function createSettingsGhost(label: string, x: number, y: number): HTMLElement {
    const ghost = doc.createElement("div");
    ghost.className = "nl-drag-ghost";
    ghost.textContent = label;
    if (container.dataset.theme) ghost.dataset.theme = container.dataset.theme;
    if (container.dataset.density) ghost.dataset.density = container.dataset.density;
    setTranslate(ghost, x - 24, y - 16);
    doc.body.appendChild(ghost);
    return ghost;
  }

  function bindSettingsInteractions(
    record: PipeRecord,
    panel: HTMLElement,
    embed: HTMLElement,
    innerWrap: HTMLElement,
    embedTrack: HTMLElement,
    orderedTabs: Array<{ id: string; label: string }>,
    embedTabs: HTMLElement,
    settingsPanes: Map<string, SettingsPaneEntry>,
  ): void {
    let detachActive: (() => void) | null = null;
    let settingsScrollFrame = 0;
    let settingsScrollBody: HTMLElement | null = null;
    const onSettingsScroll = (): void => {
      if (settingsScrollFrame) return;
      settingsScrollFrame = win.requestAnimationFrame(() => {
        settingsScrollFrame = 0;
        if (!panel.isConnected || !settingsScrollBody) return;
        if (settingsFlowMode(panel) !== "scroll") return;
        const panes = Array.from(
          panel.querySelectorAll<HTMLElement>(".nl-settings-pane[data-settings-panel]"),
        );
        if (panes.length === 0) return;
        const bodyRect = settingsScrollBody.getBoundingClientRect();
        if (bodyRect.height <= 0) return;
        const threshold = bodyRect.top + Math.min(48, bodyRect.height * 0.2);
        let next = panes[0]!.dataset.settingsPanel ?? "";
        for (const pane of panes) {
          if (pane.getBoundingClientRect().top <= threshold) {
            next = pane.dataset.settingsPanel ?? next;
          } else {
            break;
          }
        }
        if (
          settingsScrollBody.scrollTop + settingsScrollBody.clientHeight >=
          settingsScrollBody.scrollHeight - 2
        ) {
          next = panes.at(-1)!.dataset.settingsPanel ?? next;
        }
        if (!next) return;
        const previous = settingsActiveTab.get(record.id);
        settingsActiveTab.set(record.id, next);
        if (previous !== next) {
          syncSettingsActive(panel, next);
          const tabsTrack = panel.querySelector<HTMLElement>(
            ".nl-pipe-settings-pipe > .nl-pipe-strip > .nl-pipe-strip-tabs",
          );
          const activeChip = panel.querySelector<HTMLElement>(
            `[data-settings-embed-tab="${next}"]`,
          );
          if (tabsTrack && activeChip && tabsTrack.scrollWidth > tabsTrack.clientWidth) {
            const target =
              activeChip.offsetLeft - Math.max(0, (tabsTrack.clientWidth - activeChip.offsetWidth) / 2);
            tabsTrack.scrollLeft = Math.max(0, Math.min(tabsTrack.scrollWidth - tabsTrack.clientWidth, target));
          }
        } else if (!panel.querySelector('[data-settings-embed-tab].is-active')) {
          syncSettingsActive(panel, next);
        }
      });
    };
    const settingsPaneMaxHeight = (pane: HTMLElement): number => {
      const raw = win.getComputedStyle(pane).maxHeight.trim();
      if (raw.endsWith("px")) {
        const pxValue = Number.parseFloat(raw);
        return Number.isFinite(pxValue) ? Math.max(48, Math.round(pxValue)) : 2000;
      }
      // `max-content`/`fit-content` (default CSS config --layout-settings-pane-max-height)
      // is enforced natively by the browser; JS only caps the explicit px style.
      return 2000;
    };
    const clampSettingsPaneHeight = (pane: HTMLElement, value: number): number =>
      Math.max(48, Math.min(settingsPaneMaxHeight(pane), Math.round(value)));
    const updateSettingsSplitterAria = (splitter: HTMLElement, pane: HTMLElement): void => {
      const h = Math.round(pane.getBoundingClientRect().height || 48);
      splitter.setAttribute("aria-valuemin", "48");
      splitter.setAttribute("aria-valuemax", String(Math.max(48, settingsPaneMaxHeight(pane))));
      splitter.setAttribute("aria-valuenow", String(h));
      splitter.setAttribute("aria-valuetext", `${h}px`);
    };
    for (const entry of settingsPanes.values()) {
      updateSettingsSplitterAria(entry.splitter, entry.pane);
    }
    const onPanelKeyDown = (event: KeyboardEvent): void => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      const tabChip = target.closest<HTMLElement>("[data-settings-embed-tab]");
      if (tabChip && settingsFlowMode(panel) === "tabs") {
        if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
        const chips = Array.from(
          embedTabs.querySelectorAll<HTMLElement>("[data-settings-embed-tab]"),
        );
        if (chips.length === 0) return;
        event.preventDefault();
        const current = chips.indexOf(tabChip);
        let next = current;
        if (event.key === "Home") next = 0;
        else if (event.key === "End") next = chips.length - 1;
        else if (event.key === "ArrowRight") next = (current + 1) % chips.length;
        else next = (current - 1 + chips.length) % chips.length;
        const chip = chips[next]!;
        chip.focus({ preventScroll: true });
        chip.click();
        return;
      }
      const splitter = target.closest<HTMLElement>(".nl-settings-splitter");
      if (splitter?.dataset.settingsSplitter) {
        if (!["ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)) return;
        const tabId = splitter.dataset.settingsSplitter;
        const entry = settingsPanes.get(tabId);
        if (!entry) return;
        event.preventDefault();
        const key = `${record.id}:${tabId}`;
        if (event.key === "Home") {
          entry.pane.style.removeProperty("height");
          delete entry.pane.dataset.settingsResized;
          settingsPaneSizes.delete(key);
        } else if (event.key === "End") {
          const max = clampSettingsPaneHeight(entry.pane, 2000);
          entry.pane.style.height = px(max);
          entry.pane.dataset.settingsResized = "true";
          settingsPaneSizes.set(key, max);
        } else {
          const delta = event.key === "ArrowDown" ? 16 : -16;
          const current = Math.max(48, Math.round(entry.pane.getBoundingClientRect().height || 48));
          const next = clampSettingsPaneHeight(entry.pane, current + delta);
          entry.pane.style.height = px(next);
          entry.pane.dataset.settingsResized = "true";
          settingsPaneSizes.set(key, next);
        }
        updateSettingsSplitterAria(splitter, entry.pane);
        return;
      }
      const widthHandle = target.closest<HTMLElement>("[data-settings-width-handle]");
      if (widthHandle) {
        if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
        event.preventDefault();
        const limits = settingsWidthLimits(record.id);
        const minWidth = Math.min(240, limits.maxWidth);
        if (event.key === "Home") {
          settingsPaneWidths.delete(record.id);
        } else if (event.key === "End") {
          settingsPaneWidths.set(record.id, limits.maxWidth);
        } else {
          const currentWidth = panel.querySelector<HTMLElement>(".nl-pipe-settings-pipe")
            ?.getBoundingClientRect().width ?? minWidth;
          const delta = event.key === "ArrowRight" ? 16 : -16;
          settingsPaneWidths.set(
            record.id,
            Math.max(minWidth, Math.min(limits.maxWidth, currentWidth + delta)),
          );
        }
        syncSettingsWidth(panel, record.id);
        return;
      }
    };
    panel.addEventListener("keydown", onPanelKeyDown);
    const cleanup = (): void => {
      detachActive?.();
      detachActive = null;
      if (settingsScrollFrame) win.cancelAnimationFrame(settingsScrollFrame);
      settingsScrollFrame = 0;
      settingsScrollBody?.removeEventListener("scroll", onSettingsScroll);
      settingsScrollBody = null;
      panel.removeEventListener("pointerdown", onPointerDown);
      panel.removeEventListener("keydown", onPanelKeyDown);
    };
    record.settingsCleanups.push(cleanup);
    settingsScrollBody = panel.querySelector<HTMLElement>(
      ".nl-pipe-settings-pipe > .nl-pipe-body",
    );
    if (settingsScrollBody && settingsFlowMode(panel) === "scroll") {
      settingsScrollBody.addEventListener("scroll", onSettingsScroll, { passive: true });
    }

    const paneElements = (): HTMLElement[] =>
      orderedTabs
        .map((tab) => settingsPanes.get(tab.id)?.pane)
        .filter((pane): pane is HTMLElement => Boolean(pane));

    let lastSettingsDouble: { key: string; time: number; x: number; y: number } | null = null;
    const performSettingsDoubleClick = (key: string): void => {
      if (key === "width") {
        settingsPaneWidths.delete(record.id);
        syncSettingsWidth(panel, record.id);
        return;
      }
      if (!key.startsWith("splitter:")) return;
      const tabId = key.slice("splitter:".length);
      const entry = settingsPanes.get(tabId);
      if (!entry) return;
      entry.pane.style.removeProperty("height");
      delete entry.pane.dataset.settingsResized;
      settingsPaneSizes.delete(`${record.id}:${tabId}`);
    };
    const noteSettingsPointerClick = (
      key: string,
      event: { clientX: number; clientY: number },
    ): void => {
      const now = performance.now();
      const interval = resolveDoubleClickInterval(currentDoc);
      const previous = lastSettingsDouble;
      if (
        previous &&
        previous.key === key &&
        now - previous.time <= interval &&
        Math.hypot(event.clientX - previous.x, event.clientY - previous.y) <= 12
      ) {
        lastSettingsDouble = null;
        performSettingsDoubleClick(key);
      } else {
        lastSettingsDouble = { key, time: now, x: event.clientX, y: event.clientY };
      }
    };

    const onPointerDown = (event: PointerEvent): void => {
      const target = event.target as Element | null;
      if (!(target instanceof Element)) return;
      if (detachActive) return;

      // Width: drag either edge of the centered inner settings pipe. Keeping
      // the pipe centered means the opposite edge mirrors the movement.
      const widthHandle = target.closest<HTMLElement>("[data-settings-width-handle]");
      if (widthHandle) {
        if (event.button !== 0) return;
        event.preventDefault();
        event.stopPropagation();
        const pointerId = event.pointerId;
        const side = widthHandle.dataset.settingsWidthHandle === "left" ? "left" : "right";
        const panelRect = panel.getBoundingClientRect();
        const center = panelRect.left + panelRect.width / 2;
        const startX = event.clientX;
        const limits = settingsWidthLimits(record.id);
        const maxWidth = Math.max(0, Math.min(panelRect.width, limits.maxWidth));
        const minWidth = Math.min(240, maxWidth);
        let moved = false;
        const applyWidth = (clientX: number): void => {
          const half = side === "right" ? clientX - center : center - clientX;
          const width = Math.max(minWidth, Math.min(maxWidth, Math.max(1, half * 2)));
          settingsPaneWidths.set(record.id, width);
          panel.style.setProperty("--nl-settings-width", px(width));
        };
        widthHandle.classList.add("is-resizing");
        embed.classList.add("is-settings-width-resizing");
        const move = (ev: PointerEvent): void => {
          if (ev.pointerId !== pointerId) return;
          if (!moved) {
            if (Math.abs(ev.clientX - startX) < 2) return;
            moved = true;
          }
          ev.preventDefault();
          applyWidth(ev.clientX);
        };
        const detach = (): void => {
          win.removeEventListener("pointermove", move);
          win.removeEventListener("pointerup", up);
          win.removeEventListener("pointercancel", cancel);
          win.removeEventListener("keydown", onKeyDown);
          win.removeEventListener("blur", onBlur);
          widthHandle.classList.remove("is-resizing");
          embed.classList.remove("is-settings-width-resizing");
          detachActive = null;
        };
        const up = (ev: PointerEvent): void => {
          if (ev.pointerId !== pointerId) return;
          const wasMoved = moved;
          detach();
          if (!wasMoved) noteSettingsPointerClick("width", ev);
        };
        const cancel = (ev: PointerEvent): void => {
          if (ev.pointerId === pointerId) detach();
        };
        const onKeyDown = (ev: KeyboardEvent): void => {
          if (ev.key === "Escape") detach();
        };
        const onBlur = (): void => detach();
        win.addEventListener("pointermove", move);
        win.addEventListener("pointerup", up);
        win.addEventListener("pointercancel", cancel);
        win.addEventListener("keydown", onKeyDown);
        win.addEventListener("blur", onBlur);
        detachActive = detach;
        return;
      }

      // Resize: drag a splitter after any settings pane (trailing splitter
      // resizes the last pane). CSS flex flow moves following panes natively.
      const splitter = target.closest<HTMLElement>(".nl-settings-splitter");
      if (splitter?.dataset.settingsSplitter) {
        if (event.button !== 0) return;
        const tabId = splitter.dataset.settingsSplitter;
        const entry = settingsPanes.get(tabId);
        if (!entry) return;
        event.preventDefault();
        event.stopPropagation();
        const pointerId = event.pointerId;
        const startY = event.clientY;
        const startHeight = Math.max(48, entry.pane.getBoundingClientRect().height);
        const key = `${record.id}:${tabId}`;
        let moved = false;
        entry.splitter.classList.add("is-resizing");
        try {
          entry.splitter.setPointerCapture(pointerId);
        } catch {
          // best effort
        }
        const move = (ev: PointerEvent): void => {
          if (ev.pointerId !== pointerId) return;
          ev.preventDefault();
          if (!moved) {
            if (Math.abs(ev.clientY - startY) < 2) return;
            moved = true;
          }
          const next = clampSettingsPaneHeight(entry.pane, startHeight + ev.clientY - startY);
          entry.pane.style.height = px(next);
          entry.pane.dataset.settingsResized = "true";
          settingsPaneSizes.set(key, next);
          updateSettingsSplitterAria(entry.splitter, entry.pane);
        };
        const detach = (): void => {
          win.removeEventListener("pointermove", move);
          win.removeEventListener("pointerup", up);
          win.removeEventListener("pointercancel", cancel);
          entry.splitter.classList.remove("is-resizing");
          try {
            if (entry.splitter.hasPointerCapture(pointerId)) {
              entry.splitter.releasePointerCapture(pointerId);
            }
          } catch {
            // already released
          }
          detachActive = null;
        };
        const up = (ev: PointerEvent): void => {
          if (ev.pointerId !== pointerId) return;
          const wasMoved = moved;
          detach();
          if (!wasMoved) noteSettingsPointerClick(`splitter:${tabId}`, ev);
        };
        const cancel = (ev: PointerEvent): void => {
          if (ev.pointerId === pointerId) detach();
        };
        win.addEventListener("pointermove", move);
        win.addEventListener("pointerup", up);
        win.addEventListener("pointercancel", cancel);
        detachActive = detach;
        return;
      }

      // Reorder: drag a settings pane header or a settings strip chip inside
      // the embedded settings pipe only, using the same label ghost/threshold
      // interaction as document title/chip drags. Leaving the inner pipe
      // cancels the drop; no detach / wrap / nested pipe is ever created here.
      if (target.closest("input, select, textarea, button:not([data-settings-embed-tab])")) return;
      const chip = target.closest<HTMLElement>("[data-settings-embed-tab]");
      const header = target.closest<HTMLElement>(".nl-settings-pane > .nl-pane-header");
      let tabId: string | undefined;
      let sourcePane: HTMLElement | undefined;
      let sourceEl: HTMLElement | undefined;
      if (chip?.dataset.settingsEmbedTab) {
        tabId = chip.dataset.settingsEmbedTab;
        sourcePane = settingsPanes.get(tabId)?.pane;
        sourceEl = chip;
      } else if (header) {
        const pane = header.closest<HTMLElement>(".nl-settings-pane");
        tabId = pane?.dataset.settingsPanel;
        sourcePane = pane ?? undefined;
        sourceEl = header;
      }
      if (!tabId || !sourcePane || !sourceEl) return;
      if (event.button !== 0) return;
      const pointerId = event.pointerId;
      const startX = event.clientX;
      const startY = event.clientY;
      const label =
        sourceEl.textContent?.trim() ||
        orderedTabs.find((tab) => tab.id === tabId)?.label ||
        tabId;
      let moved = false;
      let dropIndex: number | null = null;
      let ghost: HTMLElement | null = null;
      let dropLine: HTMLElement | null = null;
      const embedStrip = embedTabs.parentElement;
      const dropChips = (): HTMLElement[] =>
        Array.from(embedTabs.querySelectorAll<HTMLElement>("[data-settings-embed-tab]")).filter(
          (item) => item.dataset.settingsEmbedTab !== tabId,
        );
      const removeDropLine = (): void => {
        dropLine?.remove();
        dropLine = null;
      };
      const placeDropLine = (index: number): void => {
        if (!dropLine) {
          dropLine = doc.createElement("div");
          dropLine.className = "nl-drop-line nl-settings-drop-line";
          embedTabs.appendChild(dropLine);
        }
        const chips = dropChips();
        let offset = 2;
        if (chips.length > 0) {
          if (index >= chips.length) {
            const last = chips.at(-1)!;
            offset = last.offsetLeft + last.offsetWidth + 1;
          } else {
            const next = chips[Math.max(0, index)]!;
            offset = next.offsetLeft - 1;
          }
        }
        dropLine.style.transform = `translateX(${offset}px)`;
      };

      const move = (ev: PointerEvent): void => {
        if (ev.pointerId !== pointerId) return;
        const dx = ev.clientX - startX;
        const dy = ev.clientY - startY;
        if (!moved) {
          if (Math.hypot(dx, dy) < 4) return;
          moved = true;
          ev.preventDefault();
          embed.classList.add("is-settings-reordering");
          sourceEl!.classList.add("is-settings-drag-source");
          container.classList.add("is-dragging");
          ghost = createSettingsGhost(label, ev.clientX, ev.clientY);
        }
        ev.preventDefault();
        setTranslate(ghost!, ev.clientX - 24, ev.clientY - 16);
        const rect = innerWrap.getBoundingClientRect();
        const inside =
          ev.clientX >= rect.left &&
          ev.clientX <= rect.right &&
          ev.clientY >= rect.top &&
          ev.clientY <= rect.bottom;
        if (!inside) {
          dropIndex = null;
          removeDropLine();
          embedStrip?.classList.remove("is-drop-target");
          clearDropMarks();
          return;
        }
        // Tabs-bar reorder uses the same horizontal chip-midpoint insertion
        // line as a normal pipe strip; dropping over the pane body still uses
        // pane midpoints (and mirrors the target index in the tab bar).
        const stripRect = embedStrip?.getBoundingClientRect();
        const overStrip =
          stripRect !== undefined &&
          ev.clientX >= stripRect.left &&
          ev.clientX <= stripRect.right &&
          ev.clientY >= stripRect.top &&
          ev.clientY <= stripRect.bottom;
        embedStrip?.classList.toggle("is-drop-target", overStrip);
        const others = paneElements().filter((pane) => pane !== sourcePane);
        let index = 0;
        if (overStrip) {
          clearDropMarks();
          const chips = dropChips();
          for (const item of chips) {
            const chipRect = item.getBoundingClientRect();
            if (ev.clientX < chipRect.left + chipRect.width / 2) break;
            index += 1;
          }
          // Scroll the tab track when dragging near its edges (like strip
          // chips in a regular pipe), so off-screen settings tabs stay reachable.
          const tabsRect = embedTabs.getBoundingClientRect();
          if (ev.clientX < tabsRect.left + 28) embedTabs.scrollLeft -= 16;
          else if (ev.clientX > tabsRect.right - 28) embedTabs.scrollLeft += 16;
        } else {
          for (const pane of others) {
            const paneRect = pane.getBoundingClientRect();
            if (ev.clientY > paneRect.top + paneRect.height / 2) index += 1;
            else break;
          }
          clearDropMarks();
          if (others.length > 0) {
            if (index < others.length) others[index]!.dataset.settingsDrop = "before";
            else others.at(-1)!.dataset.settingsDrop = "after";
          }
        }
        dropIndex = index;
        placeDropLine(index);
      };
      const clearDropMarks = (): void => {
        for (const pane of paneElements()) delete pane.dataset.settingsDrop;
      };
      const apply = (): void => {
        if (dropIndex === null) return;
        const ids = orderedTabs.map((tab) => tab.id);
        const from = ids.indexOf(tabId!);
        if (from < 0) return;
        ids.splice(from, 1);
        const insert = Math.max(0, Math.min(ids.length, dropIndex));
        ids.splice(insert, 0, tabId!);
        if (from === insert) return;
        settingsPaneOrder.set(record.id, ids);
        const nextTabs: Array<{ id: string; label: string }> = [];
        for (const id of ids) {
          const tab = orderedTabs.find((item) => item.id === id);
          if (tab) nextTabs.push(tab);
        }
        orderedTabs.splice(0, orderedTabs.length, ...nextTabs);
        for (const id of ids) {
          const entry = settingsPanes.get(id);
          if (!entry) continue;
          embedTrack.append(entry.pane, entry.splitter);
          const button = Array.from(embedTabs.children).find(
            (child) => (child as HTMLElement).dataset.settingsEmbedTab === id,
          );
          if (button) embedTabs.append(button);
        }
      };
      const detach = (): void => {
        win.removeEventListener("pointermove", move);
        win.removeEventListener("pointerup", up);
        win.removeEventListener("pointercancel", cancel);
        win.removeEventListener("keydown", onKeyDown);
        win.removeEventListener("blur", onBlur);
        embed.classList.remove("is-settings-reordering");
        sourceEl!.classList.remove("is-settings-drag-source");
        container.classList.remove("is-dragging");
        embedStrip?.classList.remove("is-drop-target");
        ghost?.remove();
        ghost = null;
        removeDropLine();
        clearDropMarks();
        detachActive = null;
      };
      const up = (ev: PointerEvent): void => {
        if (ev.pointerId !== pointerId) return;
        if (moved && dropIndex !== null) apply();
        const wasMoved = moved;
        detach();
        if (wasMoved) {
          suppressSettingsClick = true;
          win.setTimeout(() => {
            suppressSettingsClick = false;
          }, 0);
        }
      };
      const cancel = (ev: PointerEvent): void => {
        if (ev.pointerId !== pointerId) return;
        const wasMoved = moved;
        detach();
        if (wasMoved) {
          suppressSettingsClick = true;
          win.setTimeout(() => {
            suppressSettingsClick = false;
          }, 0);
        }
      };
      const onKeyDown = (ev: KeyboardEvent): void => {
        if (ev.key !== "Escape") return;
        const wasMoved = moved;
        detach();
        if (wasMoved) {
          suppressSettingsClick = true;
          win.setTimeout(() => {
            suppressSettingsClick = false;
          }, 0);
        }
      };
      const onBlur = (): void => {
        const wasMoved = moved;
        detach();
        if (wasMoved) {
          suppressSettingsClick = true;
          win.setTimeout(() => {
            suppressSettingsClick = false;
          }, 0);
        }
      };
      win.addEventListener("pointermove", move);
      win.addEventListener("pointerup", up);
      win.addEventListener("pointercancel", cancel);
      win.addEventListener("keydown", onKeyDown);
      win.addEventListener("blur", onBlur);
      detachActive = detach;
    };

    panel.addEventListener("pointerdown", onPointerDown);
  }

  function renderPipeFieldsPane(slot: HTMLElement, pipe: Pipe, recordId: NodeId): void {
    const traits = resolvePipeTraits(currentDoc, recordId);
    const rootPipe = isRootPipe(currentDoc, recordId);
    const parentTraits = resolveParentPipeTraits(currentDoc, recordId) ?? defaultPipeTraits();
    const unlimited = t("dom.settings.fields.unlimited");
    const inheritLabel = (value: string): string =>
      t("dom.settings.fields.inheritPlaceholder", { value });
    const traitToken = (value: string | null | undefined): string =>
      value === null || value === undefined ? unlimited : String(value);
    const form = el("form", {
      className: "nl-pipe-settings-form",
      attrs: { novalidate: "true", "data-settings-form": "pipe" },
    }) as HTMLFormElement;
    const idBase = `nl-pipe-field-${recordId}`;
    let seq = 0;
    const fieldRow = (
      key: string,
      labelText: string,
      control: HTMLInputElement | HTMLSelectElement,
      extra?: HTMLElement,
    ): HTMLElement => {
      seq += 1;
      const id = `${idBase}-${key}-${seq}`;
      control.id = id;
      control.classList.add("nl-pipe-settings-field-control");
      control.dataset.settingsField = key;
      if (!extra) {
        const label = el("label", {
          className: "nl-pipe-settings-field",
          attrs: { for: id },
        });
        label.append(
          el("span", { className: "nl-pipe-settings-field-label", text: labelText }),
          control,
        );
        return label;
      }
      const wrap = el("div", { className: "nl-pipe-settings-field" });
      wrap.appendChild(
        el("label", {
          className: "nl-pipe-settings-field-label",
          text: labelText,
          attrs: { for: id },
        }),
      );
      const row = el("div", { className: "nl-pipe-settings-field-row" });
      row.append(control, extra);
      wrap.appendChild(row);
      return wrap;
    };
    const textInput = (value: string, placeholder: string): HTMLInputElement => {
      const input = el("input", {
        className: "nl-pipe-settings-field-control",
        attrs: { type: "text", placeholder, spellcheck: "false", autocomplete: "off" },
      }) as HTMLInputElement;
      input.value = value;
      return input;
    };
    const appendRadioOptions = (
      group: HTMLElement,
      key: string,
      groupName: string,
      options: Array<[string, string]>,
      value: string,
      idOffset: number,
    ): void => {
      for (const [index, [optionValue, optionLabel]] of options.entries()) {
        const optionId = `${groupName}-${idOffset + index}`;
        const label = el("label", { className: "nl-pipe-settings-radio" });
        const input = el("input", {
          className: "nl-pipe-settings-radio-input",
          attrs: { type: "radio", name: groupName, value: optionValue, id: optionId },
        }) as HTMLInputElement;
        input.dataset.settingsField = key;
        input.checked = value === optionValue;
        label.append(input, el("span", { className: "nl-pipe-settings-radio-text", text: optionLabel }));
        group.appendChild(label);
      }
    };
    const radioRow = (
      key: string,
      labelText: string,
      options: Array<[string, string]>,
      value: string,
    ): HTMLElement => {
      seq += 1;
      const groupName = `${idBase}-${key}-${seq}`;
      const wrap = el("div", { className: "nl-pipe-settings-field" });
      wrap.appendChild(
        el("span", { className: "nl-pipe-settings-field-label", text: labelText }),
      );
      const group = el("div", {
        className: "nl-pipe-settings-radio-group",
        attrs: { role: "radiogroup", "aria-label": labelText },
      });
      appendRadioOptions(group, key, groupName, options, value, 0);
      wrap.appendChild(group);
      return wrap;
    };
    const radioRowsField = (
      key: string,
      labelText: string,
      rows: Array<{ row: string; options: Array<[string, string]> }>,
      value: string,
    ): HTMLElement => {
      seq += 1;
      const groupName = `${idBase}-${key}-${seq}`;
      const wrap = el("div", { className: "nl-pipe-settings-field" });
      wrap.appendChild(
        el("span", { className: "nl-pipe-settings-field-label", text: labelText }),
      );
      const group = el("div", {
        className: "nl-pipe-settings-radio-group nl-pipe-settings-pane-types",
        attrs: { role: "radiogroup", "aria-label": labelText },
      });
      let offset = 0;
      for (const { row, options } of rows) {
        if (options.length === 0) continue;
        const rowEl = el("div", {
          className: "nl-pipe-settings-radio-row",
          attrs: { "data-pane-type-row": row },
        });
        appendRadioOptions(rowEl, key, groupName, options, value, offset);
        offset += options.length;
        group.appendChild(rowEl);
      }
      wrap.appendChild(group);
      return wrap;
    };
    const createDurationDetector = (
      kind: "doubleClickInterval" | "longPressDuration",
      input: HTMLInputElement,
    ): HTMLButtonElement => {
      const stateKey = `${recordId}:${kind}`;
      const getState = (): { samples: number[]; firstAt: number | null; pressedAt: number | null } => {
        let state = settingsDetectorState.get(stateKey);
        if (!state) {
          state = { samples: [], firstAt: null, pressedAt: null };
          settingsDetectorState.set(stateKey, state);
        }
        return state;
      };
      const button = el("button", {
        className: "nl-settings-detector",
        attrs: {
          type: "button",
          "data-settings-detector": kind,
          "aria-label": t(`dom.settings.fields.detectors.${kind}.ariaLabel`),
          title: t(`dom.settings.fields.detectors.${kind}.title`),
        },
      }) as HTMLButtonElement;
      const label = el("span", {
        className: "nl-settings-detector-label",
        text: t(`dom.settings.fields.detectors.${kind}.label`),
      });
      const meta = el("span", { className: "nl-settings-detector-meta" });
      button.append(label, meta);
      const refreshDetector = (): void => {
        const state = getState();
        const average =
          state.samples.length > 0
            ? Math.round(state.samples.reduce((sum, value) => sum + value, 0) / state.samples.length)
            : null;
        meta.textContent =
          average !== null
            ? t(`dom.settings.fields.detectors.${kind}.sample`, {
                avg: average,
                count: state.samples.length,
              })
            : t(`dom.settings.fields.detectors.${kind}.hint`);
        button.classList.toggle("is-recorded", state.samples.length > 0);
      };
      const commitSample = (sample: number): void => {
        const state = getState();
        state.samples.push(sample);
        const average = Math.round(
          state.samples.reduce((sum, value) => sum + value, 0) / state.samples.length,
        );
        input.value = String(average);
        input.setCustomValidity("");
        refreshDetector();
        const command: LayoutCommand =
          kind === "doubleClickInterval"
            ? { type: "set-double-click-interval", interval: average }
            : { type: "set-long-press-duration", duration: average };
        mountOptions.onCommand?.(command);
        render();
      };
      refreshDetector();
      if (kind === "doubleClickInterval") {
        button.addEventListener("pointerdown", (event) => {
          if (event.button !== 0) return;
          event.preventDefault();
          event.stopPropagation();
          const state = getState();
          const now = performance.now();
          if (state.firstAt === null || now - state.firstAt > 5000) {
            state.firstAt = now;
            return;
          }
          const gap = now - state.firstAt;
          if (gap >= 10 && gap <= 5000) {
            state.firstAt = null;
            commitSample(gap);
          } else {
            state.firstAt = now;
          }
        });
      } else {
        button.addEventListener("pointerdown", (event) => {
          if (event.button !== 0) return;
          event.preventDefault();
          event.stopPropagation();
          const state = getState();
          state.pressedAt = performance.now();
          try {
            button.setPointerCapture(event.pointerId);
          } catch {
            // best effort
          }
        });
        const release = (event: PointerEvent): void => {
          if (event.button !== 0) return;
          event.preventDefault();
          event.stopPropagation();
          const state = getState();
          if (state.pressedAt === null) return;
          const duration = performance.now() - state.pressedAt;
          state.pressedAt = null;
          if (duration >= 10) commitSample(Math.round(duration));
        };
        button.addEventListener("pointerup", release);
        button.addEventListener("pointercancel", () => {
          getState().pressedAt = null;
        });
        button.addEventListener("contextmenu", (event) => event.preventDefault());
      }
      return button;
    };
    const inheritedOptions = (
      options: Array<[string, string]>,
      explicit: string | null | undefined,
      inheritedValue: string,
      computedValue: string,
    ): { options: Array<[string, string]>; value: string } => {
      if (rootPipe) {
        return {
          options,
          value:
            options.find(([value]) => value === computedValue)?.[0] ??
            options[0]?.[0] ??
            "",
        };
      }
      return {
        options: [["", inheritLabel(inheritedValue)], ...options],
        value: explicit === undefined ? "" : explicit === null ? (options[0]?.[0] ?? "") : explicit,
      };
    };

    const section = (key: string, legendText: string): HTMLFieldSetElement => {
      const fieldset = el("fieldset", {
        className: "nl-pipe-settings-fieldset",
        attrs: { "data-settings-section": key },
      }) as HTMLFieldSetElement;
      fieldset.appendChild(
        el("legend", { className: "nl-pipe-settings-legend", text: legendText }),
      );
      return fieldset;
    };
    const identitySection = section(
      "identity",
      t("dom.settings.fields.sections.identity"),
    );
    identitySection.appendChild(
      fieldRow("label", t("dom.settings.fields.label"), textInput(pipe.label ?? "", t("dom.settings.fields.labelPlaceholder"))),
    );
    identitySection.appendChild(
      fieldRow("color", t("dom.settings.fields.color"), textInput(pipe.color ?? "", t("dom.settings.fields.colorPlaceholder"))),
    );
    identitySection.appendChild(
      el("p", {
        className: "nl-pipe-settings-note muted",
        text: t("dom.settings.fields.sections.identityNote"),
      }),
    );
    form.appendChild(identitySection);
    if (rootPipe) {
      const globalSection = section(
        "global",
        t("dom.settings.fields.sections.global"),
      );
      globalSection.appendChild(
        radioRow(
          "resizeMode",
          t("dom.settings.fields.resizeMode"),
          [
            ["extend", "extend"],
            ["resize", "resize"],
          ],
          resolveResizeMode(currentDoc),
        ),
      );
      globalSection.appendChild(
        radioRow(
          "titleDoubleClick",
          t("dom.settings.fields.titleDoubleClick"),
          [
            ["niri", t("dom.settings.fields.titleDoubleClickOptions.niri")],
            ["web", t("dom.settings.fields.titleDoubleClickOptions.web")],
            ["screen", t("dom.settings.fields.titleDoubleClickOptions.screen")],
          ],
          resolveTitleDoubleClick(currentDoc),
        ),
      );
      globalSection.appendChild(
        radioRow(
          "dragOutPopout",
          t("dom.settings.fields.dragOutPopout"),
          [
            ["none", t("dom.settings.fields.dragOutPopoutOptions.none")],
            ["layer", t("dom.settings.fields.dragOutPopoutOptions.layer")],
            ["pip", t("dom.settings.fields.dragOutPopoutOptions.pip")],
            ["window", t("dom.settings.fields.dragOutPopoutOptions.window")],
            ["tab", t("dom.settings.fields.dragOutPopoutOptions.tab")],
          ],
          resolveDragOutPopout(currentDoc),
        ),
      );
      globalSection.appendChild(
        radioRow(
          "singleTabsBar",
          t("dom.settings.fields.singleTabsBar"),
          [
            ["false", t("dom.settings.fields.singleTabsBarOptions.perPipe")],
            ["true", t("dom.settings.fields.singleTabsBarOptions.single")],
          ],
          resolveSingleTabsBar(currentDoc) ? "true" : "false",
        ),
      );
      const doubleClickInput = el("input", {
        className: "nl-pipe-settings-field-control",
        attrs: {
          type: "number",
          min: "10",
          max: "10000",
          step: "10",
          inputmode: "numeric",
        },
      }) as HTMLInputElement;
      doubleClickInput.value = String(resolveDoubleClickInterval(currentDoc));
      globalSection.appendChild(
        fieldRow(
          "doubleClickInterval",
          t("dom.settings.fields.doubleClickInterval"),
          doubleClickInput,
          createDurationDetector("doubleClickInterval", doubleClickInput),
        ),
      );
      const longPressInput = el("input", {
        className: "nl-pipe-settings-field-control",
        attrs: {
          type: "number",
          min: "10",
          max: "10000",
          step: "10",
          inputmode: "numeric",
        },
      }) as HTMLInputElement;
      longPressInput.value = String(resolveLongPressDuration(currentDoc));
      globalSection.appendChild(
        fieldRow(
          "longPressDuration",
          t("dom.settings.fields.longPressDuration"),
          longPressInput,
          createDurationDetector("longPressDuration", longPressInput),
        ),
      );
      globalSection.appendChild(
        el("p", {
          className: "nl-pipe-settings-note muted",
          text: t("dom.settings.fields.sections.globalNote"),
        }),
      );
      form.appendChild(globalSection);
    }
    const inheritedSection = section(
      "inherited",
      t(
        rootPipe
          ? "dom.settings.fields.sections.inherited"
          : "dom.settings.fields.sections.inheritedNonRoot",
      ),
    );
    const flow = inheritedOptions(
      [
        ["scroll", "scroll"],
        ["tabs", "tabs"],
      ],
      pipe.flow,
      parentTraits.flow,
      traits.flow,
    );
    inheritedSection.appendChild(
      radioRow("flow", t("dom.settings.fields.flow"), flow.options, flow.value),
    );
    const gapInput = el("input", {
      className: "nl-pipe-settings-field-control",
      attrs: {
        type: "number",
        min: "0",
        step: "1",
        inputmode: "numeric",
        placeholder: rootPipe
          ? t("dom.settings.fields.gapPlaceholder", {
              gap: Math.round(geometry.options.gap),
            })
          : inheritLabel(String(parentTraits.gap ?? geometry.options.gap)),
      },
    }) as HTMLInputElement;
    gapInput.value =
      pipe.gap === undefined || pipe.gap === null ? "" : String(pipe.gap);
    inheritedSection.appendChild(fieldRow("gap", t("dom.settings.fields.gap"), gapInput));
    const strip = inheritedOptions(
      (["bottom", "top", "left", "right"] as const).map((position) => [
        position,
        t(`dom.settings.stripPositions.${position}`),
      ]),
      pipe.stripPosition,
      parentTraits.stripPosition,
      traits.stripPosition,
    );
    inheritedSection.appendChild(
      radioRow(
        "stripPosition",
        t("dom.settings.fields.stripPosition"),
        strip.options,
        strip.value,
      ),
    );
    const maxLengthListId = `${idBase}-maxlength-list`;
    const maxLengthInput = textInput(
      (() => {
        if (rootPipe) {
          return pipe.maxLength === undefined
            ? (traits.maxLength ?? "")
            : pipe.maxLength === null
              ? ""
              : pipe.maxLength;
        }
        if (pipe.maxLength === undefined) return "";
        return pipe.maxLength === null ? "∞" : pipe.maxLength;
      })(),
      rootPipe
        ? t("dom.settings.fields.maxLengthPlaceholder")
        : inheritLabel(traitToken(parentTraits.maxLength)),
    );
    maxLengthInput.setAttribute("list", maxLengthListId);
    maxLengthInput.setAttribute("aria-label", t("dom.settings.fields.maxLength"));
    const maxLengthWrap = fieldRow("maxLength", t("dom.settings.fields.maxLength"), maxLengthInput);
    const datalist = document.createElement("datalist");
    datalist.id = maxLengthListId;
    for (const value of ["100%", "100cqmin", "100cqmax"]) {
      const option = document.createElement("option");
      option.value = value;
      datalist.appendChild(option);
    }
    maxLengthWrap.appendChild(datalist);
    inheritedSection.appendChild(maxLengthWrap);
    const defaultLengthListId = `${idBase}-defaultlength-list`;
    const defaultLengthValue = rootPipe
      ? pipe.defaultLength === undefined || pipe.defaultLength === null
        ? traits.defaultLength
        : pipe.defaultLength
      : pipe.defaultLength === undefined
        ? ""
        : pipe.defaultLength === null
          ? currentDoc.nodes[recordId]?.kind === "pipe" &&
            (currentDoc.nodes[recordId] as Pipe).flowAxis === "x"
            ? DEFAULT_DEFAULT_LENGTH
            : "fit"
          : pipe.defaultLength;
    const defaultLengthInput = textInput(
      defaultLengthValue,
      rootPipe
        ? t("dom.settings.fields.defaultLengthPlaceholder")
        : inheritLabel(parentTraits.defaultLength),
    );
    defaultLengthInput.setAttribute("list", defaultLengthListId);
    defaultLengthInput.setAttribute("aria-label", t("dom.settings.fields.defaultLength"));
    const defaultLengthWrap = fieldRow(
      "defaultLength",
      t("dom.settings.fields.defaultLength"),
      defaultLengthInput,
    );
    const defaultLengthList = document.createElement("datalist");
    defaultLengthList.id = defaultLengthListId;
    for (const value of ["50%", "100%", "fit", "fill"]) {
      const option = document.createElement("option");
      option.value = value;
      defaultLengthList.appendChild(option);
    }
    defaultLengthWrap.appendChild(defaultLengthList);
    inheritedSection.appendChild(defaultLengthWrap);
    const minLengthListId = `${idBase}-minlength-list`;
    const minLengthValue = rootPipe
      ? pipe.minLength === undefined || pipe.minLength === null
        ? ""
        : pipe.minLength
      : pipe.minLength === undefined
        ? ""
        : pipe.minLength === null
          ? "∞"
          : pipe.minLength;
    const minLengthInput = textInput(
      minLengthValue,
      rootPipe
        ? t("dom.settings.fields.minLengthPlaceholder")
        : inheritLabel(traitToken(parentTraits.minLength)),
    );
    minLengthInput.setAttribute("list", minLengthListId);
    minLengthInput.setAttribute("aria-label", t("dom.settings.fields.minLength"));
    const minLengthWrap = fieldRow(
      "minLength",
      t("dom.settings.fields.minLength"),
      minLengthInput,
    );
    const minLengthList = document.createElement("datalist");
    minLengthList.id = minLengthListId;
    for (const value of ["120px", "160px", "20%", "50%"]) {
      const option = document.createElement("option");
      option.value = value;
      minLengthList.appendChild(option);
    }
    minLengthWrap.appendChild(minLengthList);
    inheritedSection.appendChild(minLengthWrap);
    const rawPaneTypes =
      typeof mountOptions.paneTypes === "function"
        ? mountOptions.paneTypes()
        : (mountOptions.paneTypes ?? []);
    const builtinPaneChoices: Array<[string, string]> = [];
    const hostPaneChoices: Array<[string, string]> = [];
    const seenPaneTypes = new Set<string>();
    const addPaneChoice = (choice: PaneTypeOption): void => {
      if (!choice || typeof choice.id !== "string" || choice.id.length === 0) return;
      if (seenPaneTypes.has(choice.id)) return;
      seenPaneTypes.add(choice.id);
      const pair: [string, string] = [choice.id, choice.label ?? choice.id];
      const builtin =
        choice.builtin === true ||
        (!("builtin" in choice) && choice.id === DEFAULT_NEW_PANE_TYPE);
      (builtin ? builtinPaneChoices : hostPaneChoices).push(pair);
    };
    for (const choice of rawPaneTypes) addPaneChoice(choice);
    if (!seenPaneTypes.has(DEFAULT_NEW_PANE_TYPE)) {
      addPaneChoice({ id: DEFAULT_NEW_PANE_TYPE, label: DEFAULT_NEW_PANE_TYPE, builtin: true });
    }
    if (!seenPaneTypes.has(traits.newPaneType)) {
      addPaneChoice({ id: traits.newPaneType, label: traits.newPaneType });
    }
    const paneRows: Array<{ row: string; options: Array<[string, string]> }> = [];
    if (!rootPipe) {
      paneRows.push({ row: "inherit", options: [["", inheritLabel(parentTraits.newPaneType)]] });
    }
    paneRows.push({ row: "builtin", options: builtinPaneChoices });
    paneRows.push({ row: "host", options: hostPaneChoices });
    const paneTypeValue = rootPipe
      ? builtinPaneChoices.some(([value]) => value === traits.newPaneType) ||
        hostPaneChoices.some(([value]) => value === traits.newPaneType)
        ? traits.newPaneType
        : (builtinPaneChoices[0]?.[0] ?? hostPaneChoices[0]?.[0] ?? "")
      : pipe.newPaneType === undefined
        ? ""
        : pipe.newPaneType === null
          ? (builtinPaneChoices[0]?.[0] ?? hostPaneChoices[0]?.[0] ?? "")
          : pipe.newPaneType;
    inheritedSection.appendChild(
      radioRowsField(
        "newPaneType",
        t("dom.settings.fields.newPaneType"),
        paneRows,
        paneTypeValue,
      ),
    );
    inheritedSection.appendChild(
      el("p", {
        className: "nl-pipe-settings-note muted",
        text: t(
          rootPipe
            ? "dom.settings.fields.note"
            : "dom.settings.fields.noteNonRoot",
        ),
      }),
    );
    form.appendChild(inheritedSection);
    slot.replaceChildren(form);
  }

  function renderSettingsPanel(record: PipeRecord): void {
    ensureSettingsPanel(record);
    const panel = record.settings;
    if (!panel) return;
    syncSettingsWidth(panel, record.id);
    const pipe = currentDoc.nodes[record.id];
    if (!pipe || pipe.kind !== "pipe") return;
    const layer = layerOfNode(currentDoc, record.id);
    const activePane = layer?.activePaneId ?? null;
    const children = pipe.children.filter((id) => currentDoc.nodes[id]);
    const activeChild =
      activePane !== null
        ? children.find(
            (id) => id === activePane || isAncestor(currentDoc, id, activePane),
          ) ?? null
        : null;
    const rootPipe = isRootPipe(currentDoc, record.id);
    const fillState = fillNodeId === record.id ? `${fillMode}${fillScreen ? ":screen" : ""}` : "";
    const expanded = expandedPipeId === record.id;
    const stripPosition = resolvePipeTraits(currentDoc, record.id).stripPosition;
    // Host tabs (keys/import json) belong to the root niri pipe only; other
    // pipes expose just tabs + fields (plus a link back to root settings).
    const hostTabs = rootPipe
      ? (
          mountOptions.pipeSettingsTabs?.(pipe, { pipeId: record.id, root: rootPipe }) ?? []
        ).filter((tab) => tab && tab.id && tab.id !== "tabs" && tab.id !== "fields")
      : [];
    const allTabs = [
      { id: "tabs", label: t("dom.settings.tabs.list") },
      { id: "fields", label: t("dom.settings.tabs.fields") },
      ...hostTabs.map((tab) => ({ id: tab.id, label: tab.label })),
    ];
    let activeTab = settingsActiveTab.get(record.id) ?? "tabs";
    if (!allTabs.some((tab) => tab.id === activeTab)) activeTab = "tabs";
    settingsActiveTab.set(record.id, activeTab);
    // Normalize the runtime order before computing the re-render key so a
    // fresh open does not trigger a second rebuild on the next resize/render.
    const normalizedOrder: Array<{ id: string; label: string }> = [];
    for (const id of settingsPaneOrder.get(record.id) ?? []) {
      const tab = allTabs.find((item) => item.id === id);
      if (tab && !normalizedOrder.includes(tab)) normalizedOrder.push(tab);
    }
    for (const tab of allTabs) {
      if (!normalizedOrder.includes(tab)) normalizedOrder.push(tab);
    }
    settingsPaneOrder.set(record.id, normalizedOrder.map((tab) => tab.id));
    const traits = resolvePipeTraits(currentDoc, record.id);
    const settingsFlow = traits.flow === "tabs" ? "tabs" : "scroll";
    const allDescendantIds: NodeId[] = [];
    const treeRows: Array<{
      id: NodeId;
      kind: "pane" | "pipe";
      title: string;
      depth: number;
      collapsed: boolean;
      activePath: boolean;
      node: LayoutNode;
    }> = [];
    const collectDescendants = (parentId: NodeId): void => {
      const parent = currentDoc.nodes[parentId];
      if (!parent || parent.kind !== "pipe") return;
      for (const childId of parent.children) {
        const child = currentDoc.nodes[childId];
        if (!child) continue;
        allDescendantIds.push(childId);
        collectDescendants(childId);
      }
    };
    collectDescendants(record.id);
    const walkTree = (parentId: NodeId, depth: number): void => {
      const parent = currentDoc.nodes[parentId];
      if (!parent || parent.kind !== "pipe") return;
      for (const childId of parent.children) {
        const child = currentDoc.nodes[childId];
        if (!child) continue;
        const collapsed = child.kind === "pipe" && settingsTreeCollapsed.has(childId);
        const activePath =
          activePane !== null && (childId === activePane || isAncestor(currentDoc, childId, activePane));
        treeRows.push({
          id: childId,
          kind: child.kind,
          title: nodeTitle(childId),
          depth,
          collapsed,
          activePath,
          node: child,
        });
        if (child.kind === "pipe" && !collapsed) walkTree(childId, depth + 1);
      }
    };
    walkTree(record.id, 0);
    const allDescendantSet = new Set(allDescendantIds);
    for (const id of [...settingsSelection]) {
      if (!allDescendantSet.has(id)) settingsSelection.delete(id);
    }
    const key: SettingsRenderKey = {
      i18nRevision: i18nRevision(),
      activeTab,
      cameraCenter: cameraCenterMode,
      order: normalizedOrder.map((tab) => tab.id),
      sizes: [...settingsPaneSizes.entries()]
        .filter(([k]) => k.startsWith(`${record.id}:`))
        .sort(([a], [b]) => a.localeCompare(b)),
      tabs: allTabs.map((tab) => ({ id: tab.id, label: tab.label })),
      label: pipe.label ?? "",
      color: pipe.color ?? "",
      activeChild,
      fillState,
      expanded,
      rootPipe,
      stripPosition,
      flow: traits.flow,
      resizeMode: resolveResizeMode(currentDoc),
      titleDoubleClick: resolveTitleDoubleClick(currentDoc),
      gap: pipe.gap ?? null,
      maxLength: traits.maxLength,
      defaultLength: traits.defaultLength,
      minLength: traits.minLength,
      newPaneType: traits.newPaneType,
      singleTabsBar: resolveSingleTabsBar(currentDoc),
      tree: treeRows.map((row) => ({
        id: row.id,
        kind: row.kind,
        title: row.title,
        depth: row.depth,
        collapsed: row.collapsed,
        activePath: row.activePath,
      })),
      treeCollapsed: [...settingsTreeCollapsed].sort(),
      fieldsState: (() => {
        const parent = resolveParentPipeTraits(currentDoc, record.id) ?? defaultPipeTraits();
        return [
          pipe.flow,
          pipe.gap,
          pipe.stripPosition,
          pipe.maxLength,
          pipe.defaultLength,
          pipe.minLength,
          pipe.newPaneType,
          traits.flow,
          traits.gap,
          traits.stripPosition,
          traits.maxLength,
          traits.defaultLength,
          traits.minLength,
          traits.newPaneType,
          parent.flow,
          parent.gap,
          parent.stripPosition,
          parent.maxLength,
          parent.defaultLength,
          parent.minLength,
          parent.newPaneType,
          geometry.options.gap,
          resolveSingleTabsBar(currentDoc),
          resolveResizeMode(currentDoc),
          resolveTitleDoubleClick(currentDoc),
          resolveDragOutPopout(currentDoc),
          currentDoc.doubleClickInterval,
          currentDoc.longPressDuration,
          resolveDoubleClickInterval(currentDoc),
          resolveLongPressDuration(currentDoc),
        ].map((value) => (value === undefined ? "undefined" : String(value)));
      })(),
      selection: [...settingsSelection].sort(),
      children: children.map((id) => {
        const node = currentDoc.nodes[id]!;
        return {
          id,
          kind: node.kind,
          title: node.kind === "pane" ? (node.title ?? "") : (node.label ?? ""),
        };
      }),
    };
    if (sameSettingsRenderKey(record.settingsKey, key) && panel.childElementCount > 0) return;
    // Preserve the embedded settings pipe's scroll positions across a rebuild
    // (e.g. a field/detector update) so camera/viewport never jumps back to the
    // start of the settings sections.
    const prevInnerBody = panel.querySelector<HTMLElement>(
      ".nl-pipe-settings-pipe > .nl-pipe-body",
    );
    const savedInnerScroll = prevInnerBody ? prevInnerBody.scrollTop : null;
    const prevEmbedBody = panel.querySelector<HTMLElement>(
      ".nl-pipe-settings-embed > .nl-pipe-body",
    );
    const savedEmbedScroll = prevEmbedBody ? prevEmbedBody.scrollTop : null;
    const prevSettingsTabs = panel.querySelector<HTMLElement>(
      ".nl-pipe-settings-pipe > .nl-pipe-strip > .nl-pipe-strip-tabs",
    );
    const savedTabsScrollLeft = prevSettingsTabs ? prevSettingsTabs.scrollLeft : 0;
    const prevSettingsTree = panel.querySelector<HTMLElement>(".nl-pipe-settings-tree");
    const savedTreeScroll = prevSettingsTree ? prevSettingsTree.scrollTop : 0;
    // Preserve keyboard focus + text selection across field/tree/form updates
    // instead of dropping focus to body (and letting applyDoc steal it back).
    const activeBefore = doc.activeElement;
    let savedFocus: {
      path: number[];
      selectionStart?: number | null;
      selectionEnd?: number | null;
    } | null = null;
    if (activeBefore instanceof HTMLElement && panel.contains(activeBefore) && activeBefore !== panel) {
      const path: number[] = [];
      let cursor: HTMLElement | null = activeBefore;
      while (cursor && cursor !== panel) {
        const parent: HTMLElement | null = cursor.parentElement;
        if (!parent) break;
        path.unshift(Array.prototype.indexOf.call(parent.children, cursor));
        cursor = parent;
      }
      const isText = activeBefore instanceof HTMLInputElement || activeBefore instanceof HTMLTextAreaElement;
      savedFocus = {
        path,
        ...(isText
          ? {
              selectionStart: (activeBefore as HTMLInputElement | HTMLTextAreaElement).selectionStart,
              selectionEnd: (activeBefore as HTMLInputElement | HTMLTextAreaElement).selectionEnd,
            }
          : {}),
      };
    }
    record.settingsKey = key;
    for (const cleanup of record.settingsCleanups) cleanup();
    record.settingsCleanups = [];
    panel.replaceChildren();

    // The settings pipe is a protected runtime vertical (flowAxis: "y")
    // multi-pane pipe: all sections (tabs / keys / import json) are visible,
    // stacked panes with native scrolling, resize splitters and reorder drags.
    // It is not a doc node; drags never leave it or create nested pipes.
    const orderedTabs = [...normalizedOrder];

    const embed = el("div", {
      className: "nl-pipe nl-pipe-settings-embed",
      attrs: {
        role: "group",
        "data-nl-part": "settings-embed",
        "data-flow": "y",
        "data-flow-mode": "scroll",
        "data-strip-position": "bottom",
        "data-settings-embed": "true",
        "data-protected": "true",
      },
    });
    const embedBody = el("div", {
      className: "nl-pipe-body",
      attrs: { "data-flow": "y" },
    });
    const embedTrack = el("div", { className: "nl-pipe-track nl-settings-stage" });
    const innerWrap = el("div", { className: "nl-settings-inner-wrap" });
    const inner = el("div", {
      className: "nl-pipe nl-pipe-settings-pipe",
      attrs: {
        role: "group",
        "data-nl-part": "settings-pipe",
        "data-flow": "y",
        "data-flow-mode": settingsFlow,
        "data-strip-position": "bottom",
        "data-settings-embed": "pipe",
        "data-protected": "true",
      },
    });
    const embedBodyInner = el("div", {
      className: "nl-pipe-body",
      attrs: { "data-flow": "y" },
    });
    const embedTrackInner = el("div", { className: "nl-pipe-track nl-settings-track" });
    const settingsPanes = new Map<string, SettingsPaneEntry>();
    const settingsTabsMode = settingsFlow === "tabs";
    for (const tab of orderedTabs) {
      const selected = tab.id === activeTab;
      const hidden = settingsTabsMode && !selected;
      const tabDomId = domId("settings-tab", `${record.id}::${tab.id}`);
      const panelDomId = domId("settings-panel", `${record.id}::${tab.id}`);
      const pane = el("div", {
        className:
          "nl-pane nl-settings-pane" +
          (selected ? " is-settings-focus" : "") +
          (hidden ? " is-tab-hidden" : ""),
        attrs: {
          id: panelDomId,
          ...(settingsTabsMode
            ? { role: "tabpanel", "aria-labelledby": tabDomId }
            : { role: "region", "aria-label": tab.label }),
          "data-settings-panel": tab.id,
          "data-protected": "true",
          "aria-hidden": hidden ? "true" : "false",
        },
      });
      const sizeKey = `${record.id}:${tab.id}`;
      const savedSize = settingsPaneSizes.get(sizeKey);
      if (typeof savedSize === "number" && Number.isFinite(savedSize) && savedSize > 0) {
        pane.style.height = px(savedSize);
        pane.dataset.settingsResized = "true";
      }
      const paneBody = el("div", { className: "nl-pane-body" });
      const content = el("div", { className: "nl-pane-content nl-pipe-settings-panel" });
      paneBody.appendChild(content);
      const header = el("div", { className: "nl-pane-header" });
      header.appendChild(el("span", { className: "nl-pane-title", text: tab.label }));
      pane.append(paneBody, header);
      const splitter = el("div", {
        className: "nl-settings-splitter" + (hidden ? " is-tab-hidden" : ""),
        attrs: {
          role: "separator",
          "aria-orientation": "horizontal",
          tabindex: "0",
          "data-settings-splitter": tab.id,
          title: t("dom.splitter.tooltip.extend"),
          "aria-label": t("dom.splitter.tooltip.extend"),
        },
      });
      embedTrackInner.append(pane, splitter);
      settingsPanes.set(tab.id, { pane, content, splitter });
    }
    embedBodyInner.appendChild(embedTrackInner);

    const embedStrip = el("div", {
      className: "nl-pipe-strip",
      attrs: {
        role: settingsTabsMode ? "tablist" : "navigation",
        ...(settingsTabsMode ? { "aria-orientation": "horizontal" } : {}),
        "data-strip-position": "bottom",
        "aria-label": t("dom.settings.tabsAriaLabel"),
      },
    });
    const embedTabs = el("div", { className: "nl-pipe-strip-tabs" });
    for (const tab of orderedTabs) {
      const selected = tab.id === activeTab;
      const tabDomId = domId("settings-tab", `${record.id}::${tab.id}`);
      const panelDomId = domId("settings-panel", `${record.id}::${tab.id}`);
      const button = el("button", {
        className: "nl-pipe-strip-tab nl-settings-embed-tab" + (selected ? " is-active" : ""),
        attrs: {
          type: "button",
          id: tabDomId,
          ...(settingsTabsMode
            ? {
                role: "tab",
                "aria-selected": selected ? "true" : "false",
                "aria-controls": panelDomId,
                tabindex: selected ? "0" : "-1",
              }
            : {
                ...(selected ? { "aria-current": "true" } : {}),
                "aria-controls": panelDomId,
              }),
          "data-settings-embed-tab": tab.id,
          "data-protected": "true",
          title: tab.label,
        },
      });
      button.appendChild(el("span", { className: "nl-pipe-strip-tab-text", text: tab.label }));
      embedTabs.appendChild(button);
    }
    embedStrip.appendChild(embedTabs);
    if (rootPipe && mountOptions.onResetAll) {
      embedStrip.appendChild(
        el("button", {
          className: "nl-settings-reset-all",
          text: t("dom.settings.resetAll"),
          attrs: {
            type: "button",
            "data-settings-reset-all": "true",
            "data-no-drag": "true",
            "aria-label": t("dom.settings.resetAllAria"),
            title: t("dom.settings.resetAllAria"),
          },
        }),
      );
    }
    if (!rootPipe) {
      const layer = layerOfNode(currentDoc, record.id);
      const rootId = layer?.rootId ?? null;
      if (rootId) {
        const rootLink = el("button", {
          className: "nl-settings-root-link",
          text: t("dom.settings.fields.rootLink"),
          attrs: {
            type: "button",
            "data-settings-root-link": rootId,
            "data-no-drag": "true",
            "aria-label": t("dom.settings.rootLinkAria"),
          },
        });
        embedStrip.appendChild(rootLink);
      }
    }
    inner.append(embedBodyInner, embedStrip);
    innerWrap.append(inner);
    for (const side of ["left", "right"] as const) {
      innerWrap.appendChild(
        el("div", {
          className: "nl-settings-width-handle",
          attrs: {
            role: "separator",
            "aria-orientation": "vertical",
            tabindex: "0",
            "data-settings-width-handle": side,
            "aria-label": t("dom.settings.widthHandle.ariaLabel"),
            title: t("dom.settings.widthHandle.title"),
          },
        }),
      );
    }
    embedTrack.appendChild(innerWrap);
    embedBody.appendChild(embedTrack);
    embed.append(embedBody);
    panel.appendChild(embed);
    bindSettingsInteractions(
      record,
      panel,
      embed,
      innerWrap,
      embedTrackInner,
      orderedTabs,
      embedTabs,
      settingsPanes,
    );

    // Render every section, not just the focused tab; switching chips scrolls
    // to the existing pane and preserves all content/DOM state.
    for (const tab of orderedTabs) {
      if (tab.id === "tabs" || tab.id === "fields") continue;
      const hostTab = hostTabs.find((item) => item.id === tab.id);
      if (!hostTab) continue;
      const cleanup = hostTab.render(settingsPanes.get(tab.id)!.content, {
        pipeId: record.id,
        root: rootPipe,
      });
      if (typeof cleanup === "function") record.settingsCleanups.push(cleanup);
    }
    if (savedInnerScroll === null && activeTab !== orderedTabs[0]?.id) {
      win.requestAnimationFrame(() => {
        if (panel.isConnected) scrollSettingsTab(panel, activeTab);
      });
    }
    const content = settingsPanes.get("tabs")!.content;

    const head = el("div", { className: "nl-pipe-settings-head" });
    const titleWrap = el("div", { className: "nl-pipe-settings-title-wrap" });
    titleWrap.append(
      el("strong", { className: "nl-pipe-settings-title", text: pipe.label ?? record.id }),
      el("span", {
        className: "nl-pipe-settings-count",
        text: t("dom.settings.tabCount", { count: children.length }),
      }),
    );
    const headActions = el("div", { className: "nl-pipe-settings-head-actions" });
    headActions.append(
      settingsButton("rename", t("dom.settings.actions.rename")),
      settingsButton("add-pane", t("dom.settings.actions.addPane")),
    );
    head.append(titleWrap, headActions);
    content.appendChild(head);

    const actions = el("div", { className: "nl-pipe-settings-actions" });
    const fullNiri = settingsButton(
      "fill-niri",
      t(fillState === "niri" ? "dom.settings.actions.fullNiri.exitLabel" : "dom.settings.actions.fullNiri.label"),
      { title: t("dom.settings.actions.fullNiri.title") },
    );
    fullNiri.disabled = rootPipe;
    const webFill = settingsButton(
      "fill-web",
      t(fillState === "web" ? "dom.settings.actions.webFill.exitLabel" : "dom.settings.actions.webFill.label"),
      { title: t("dom.settings.actions.webFill.title") },
    );
    const screen = settingsButton(
      "screen",
      t(fillState === "niri:screen" ? "dom.settings.actions.screen.exitLabel" : "dom.settings.actions.screen.label"),
      { title: t("dom.settings.actions.screen.title") },
    );
    const expand = settingsButton(
      "expand",
      t(expanded ? "dom.settings.actions.expand.collapseLabel" : "dom.settings.actions.expand.label"),
      { title: t("dom.settings.actions.expand.title") },
    );
    expand.disabled = rootPipe || children.length === 0;
    const center = settingsButton("center", t("dom.settings.actions.center.label"), {
      title: t("dom.settings.actions.center.title"),
    });
    center.disabled = children.length === 0;
    const centerFollow = settingsButton(
      "center-follow",
      t(
        cameraCenterMode === "continuous"
          ? "dom.settings.actions.centerFollow.exitLabel"
          : "dom.settings.actions.centerFollow.label",
      ),
      {
        title: t("dom.settings.actions.centerFollow.title"),
        "aria-pressed": cameraCenterMode === "continuous" ? "true" : "false",
      },
    );
    centerFollow.classList.toggle("is-active", cameraCenterMode === "continuous");
    const dissolve = settingsButton("dissolve", t("dom.settings.actions.dissolve.label"), {
      title: t("dom.settings.actions.dissolve.title"),
    });
    dissolve.disabled = rootPipe;
    actions.append(fullNiri, webFill, screen, expand, center, centerFollow, dissolve);
    const hostCleanup = mountOptions.renderPipeSettingsActions?.(pipe, actions, {
      pipeId: pipe.id,
      root: rootPipe,
    });
    if (typeof hostCleanup === "function") record.settingsCleanups.push(hostCleanup);
    content.appendChild(actions);

    const list = el("div", {
      className: "nl-pipe-settings-list nl-pipe-settings-tree",
      attrs: { role: "list", "aria-label": t("dom.settings.treeAriaLabel") },
    });
    if (treeRows.length === 0) {
      list.appendChild(
        el("div", {
          className: "nl-pipe-settings-empty",
          text: t("dom.settings.empty"),
        }),
      );
    }
    for (const treeRow of treeRows) {
      const { node, id: childId } = treeRow;
      const title = treeRow.title;
      const row = el("div", {
        className:
          "nl-pipe-settings-row nl-pipe-settings-tree-row" +
          (treeRow.activePath ? " is-active-path" : "") +
          (childId === activeChild ? " is-active" : "") +
          (node.kind === "pipe" ? " is-pipe" : ""),
        attrs: {
          role: "listitem",
          "data-child-id": childId,
          "data-child-kind": node.kind,
          "data-child-depth": String(treeRow.depth),
        },
      });
      row.style.setProperty("--_nl-settings-tree-depth", String(treeRow.depth));
      if (node.kind === "pipe" && node.children.length > 0) {
        row.appendChild(
          el("button", {
            className: "nl-pipe-settings-tree-toggle",
            text: treeRow.collapsed ? "▸" : "▾",
            attrs: {
              type: "button",
              "data-settings-tree-toggle": childId,
              "aria-expanded": treeRow.collapsed ? "false" : "true",
              "aria-label": t(
                treeRow.collapsed
                  ? "dom.settings.rows.expandGroupAria"
                  : "dom.settings.rows.collapseGroupAria",
                { title },
              ),
            },
          }),
        );
      } else {
        row.appendChild(
          el("span", {
            className: "nl-pipe-settings-tree-spacer",
            attrs: { "aria-hidden": "true" },
          }),
        );
      }
      const check = el("input", {
        className: "nl-pipe-settings-check",
        attrs: {
          type: "checkbox",
          "data-settings-check": childId,
          "aria-label": t("dom.settings.rows.selectAria", { title }),
        },
      }) as HTMLInputElement;
      check.checked = settingsSelection.has(childId);
      const badge = el("span", {
        className: "nl-pipe-settings-badge",
        text: t(node.kind === "pane" ? "dom.settings.rows.badgePane" : "dom.settings.rows.badgeGroup"),
      });
      const name = el("span", {
        className: "nl-pipe-settings-name",
        text: title,
        attrs: { title },
      });
      row.append(check, badge, name);
      if (node.kind === "pipe") {
        const openPipe = el("button", {
          className: "nl-pipe-settings-open-pipe",
          text: "⚙",
          attrs: {
            type: "button",
            "data-settings-open-pipe": childId,
            "aria-label": t("dom.settings.rows.openPipeSettingsAria", { title }),
            title: t("dom.settings.rows.openPipeSettingsTitle", { title }),
          },
        });
        row.appendChild(openPipe);
      }
      const focus = el("button", {
        className: "nl-pipe-settings-focus",
        text: t("dom.settings.rows.open"),
        attrs: {
          type: "button",
          "data-settings-focus": childId,
          "aria-label": t("dom.settings.rows.openAria", { title }),
        },
      });
      const close = el("button", {
        className: "nl-pipe-settings-close",
        text: t("dom.settings.rows.closeGlyph"),
        attrs: {
          type: "button",
          "data-settings-close": childId,
          "aria-label": t("dom.settings.rows.closeAria", { title }),
          title: t("dom.settings.rows.closeTitle", { title }),
        },
      });
      row.append(focus, close);
      list.appendChild(row);
    }
    content.appendChild(list);

    const foot = el("div", { className: "nl-pipe-settings-foot" });
    const selectAllWrap = el("label", { className: "nl-pipe-settings-select-all" });
    const selectAll = el("input", {
      attrs: {
        type: "checkbox",
        "data-settings-select-all": "true",
        "aria-label": t("dom.settings.footer.selectAllAria"),
      },
    }) as HTMLInputElement;
    selectAll.checked =
      allDescendantIds.length > 0 &&
      allDescendantIds.every((id) => settingsSelection.has(id));
    const selectedVisible = allDescendantIds.filter((id) => settingsSelection.has(id)).length;
    selectAll.indeterminate =
      selectedVisible > 0 && selectedVisible < allDescendantIds.length;
    selectAllWrap.append(selectAll, el("span", { text: t("dom.settings.footer.all") }));
    foot.appendChild(selectAllWrap);

    const others = activeChild ? children.filter((id) => id !== activeChild) : [];
    const closeSelected = settingsButton("close-selected", t("dom.settings.footer.closeSelected"));
    closeSelected.disabled = selectedVisible === 0;
    const closeOthers = settingsButton("close-others", t("dom.settings.footer.closeOthers"));
    closeOthers.disabled = others.length === 0;
    const closeAll = settingsButton("close-all", t("dom.settings.footer.closeAll"));
    closeAll.disabled = children.length === 0;
    foot.append(closeSelected, closeOthers, closeAll);
    content.appendChild(foot);

    const fieldsPane = settingsPanes.get("fields");
    if (fieldsPane) renderPipeFieldsPane(fieldsPane.content, pipe, record.id);
    const nextInnerBody = panel.querySelector<HTMLElement>(
      ".nl-pipe-settings-pipe > .nl-pipe-body",
    );
    if (nextInnerBody && savedInnerScroll !== null && settingsFlow === "scroll") {
      nextInnerBody.scrollTop = savedInnerScroll;
    } else if (nextInnerBody) {
      nextInnerBody.scrollTop = 0;
    }
    const nextEmbedBody = panel.querySelector<HTMLElement>(
      ".nl-pipe-settings-embed > .nl-pipe-body",
    );
    if (nextEmbedBody && savedEmbedScroll !== null) nextEmbedBody.scrollTop = savedEmbedScroll;
    const nextSettingsTabs = panel.querySelector<HTMLElement>(
      ".nl-pipe-settings-pipe > .nl-pipe-strip > .nl-pipe-strip-tabs",
    );
    if (nextSettingsTabs && savedTabsScrollLeft > 0) nextSettingsTabs.scrollLeft = savedTabsScrollLeft;
    const nextSettingsTree = panel.querySelector<HTMLElement>(".nl-pipe-settings-tree");
    if (nextSettingsTree && savedTreeScroll > 0) nextSettingsTree.scrollTop = savedTreeScroll;
    if (savedFocus) {
      let node: Element | null = panel;
      for (const index of savedFocus.path) {
        node = node?.children[index] ?? null;
        if (!node) break;
      }
      if (node instanceof HTMLElement && node !== panel && panel.contains(node)) {
        node.focus({ preventScroll: true });
        if (
          (node instanceof HTMLInputElement || node instanceof HTMLTextAreaElement) &&
          savedFocus.selectionStart !== undefined &&
          savedFocus.selectionStart !== null
        ) {
          try {
            node.setSelectionRange(savedFocus.selectionStart, savedFocus.selectionEnd ?? savedFocus.selectionStart);
          } catch {
            // input type may not support selection ranges (e.g. number/checkbox)
          }
        }
      }
    }
  }

  function scheduleReveal(pipeId: NodeId): void {
    pendingReveal.add(pipeId);
    if (revealScheduled) return;
    revealScheduled = true;
    scheduler.schedule(() => {
      revealScheduled = false;
      revealActiveChips();
    });
  }

  function revealActiveChips(): void {
    if (destroyed) {
      pendingReveal.clear();
      return;
    }
    const updates: Array<{ tabs: HTMLElement; vertical: boolean; offset: number }> = [];
    for (const id of pendingReveal) {
      const record = nodes.get(id);
      if (!record || record.kind !== "pipe" || !record.stripActive) continue;
      const tabs = record.strip?.querySelector<HTMLElement>(".nl-pipe-strip-tabs");
      if (!tabs) continue;
      const chip = Array.from(tabs.querySelectorAll<HTMLElement>(".nl-pipe-strip-tab")).find(
        (item) => item.dataset.childId === record.stripActive,
      );
      if (!chip) continue;
      const vertical = stripAxis(record.el.dataset.stripPosition) === "y";
      const viewport = vertical ? tabs.clientHeight : tabs.clientWidth;
      const total = vertical ? tabs.scrollHeight : tabs.scrollWidth;
      const max = Math.max(0, total - viewport);
      const start = vertical ? chip.offsetTop : chip.offsetLeft;
      const size = vertical ? chip.offsetHeight : chip.offsetWidth;
      const centered = viewport > 0 ? start - Math.max(0, (viewport - size) / 2) : Math.max(0, start - 8);
      updates.push({ tabs, vertical, offset: Math.min(max, Math.max(0, centered)) });
    }
    pendingReveal.clear();
    for (const { tabs, vertical, offset } of updates) {
      if (vertical) tabs.scrollTop = offset;
      else tabs.scrollLeft = offset;
    }
  }

  /** Splitter handles between children, plus a trailing handle on the last child. */
  function syncSplitters(
    record: PipeRecord,
    box: NodeBox,
    boxMap: ReadonlyMap<NodeId, NodeBox> = geometry.byId,
  ): void {
    const axis = box.flowAxis ?? "x";
    const limit = mountOptions.maxSplitterChildren ?? 12;
    const resizeMode = resolveResizeMode(currentDoc);
    const wanted = new Map<
      NodeId,
      {
        trailing: boolean;
        mode: "extend" | "resize";
        boundary: number;
        crossStart: number;
        crossSize: number;
      }
    >();
    const visibleChildren = box.childIds
      .map((childId) => boxMap.get(childId))
      .filter((child): child is NodeBox => child !== undefined && !child.hidden);
    if (visibleChildren.length > limit) {
      for (const handle of record.splitters.values()) handle.remove();
      record.splitters.clear();
      return;
    }
    const inner = box.inner;
    const gap = box.gap ?? geometry.options.gap;
    for (let index = 0; index < visibleChildren.length; index += 1) {
      const child = visibleChildren[index]!;
      const next = visibleChildren[index + 1];
      const x = child.x - inner.x;
      const y = child.y - inner.y;
      if (!next) {
        // Every pipe's last child (including a singleton or the single visible
        // tab) gets a trailing edge. It always resizes in extend mode: there
        // is no next sibling to pair with, so it never toggles resizeMode.
        wanted.set(child.id, {
          trailing: true,
          mode: "extend",
          boundary: axis === "x" ? x + child.width : y + child.height,
          crossStart: axis === "x" ? y : x,
          crossSize: axis === "x" ? child.height : child.width,
        });
      } else if (axis === "x") {
        wanted.set(child.id, {
          trailing: false,
          mode: resizeMode,
          boundary: next.x - inner.x - gap / 2,
          crossStart: 0,
          crossSize: Math.max(0, inner.height),
        });
      } else {
        wanted.set(child.id, {
          trailing: false,
          mode: resizeMode,
          boundary: next.y - inner.y - gap / 2,
          crossStart: 0,
          crossSize: Math.max(0, inner.width),
        });
      }
    }
    for (const [id, handle] of record.splitters) {
      if (wanted.has(id)) continue;
      handle.remove();
      record.splitters.delete(id);
    }
    const boundsForA11y = currentBounds();
    for (const [childId, placement] of wanted) {
      let handle = record.splitters.get(childId);
      if (!handle) {
        handle = el("div", {
          className: "nl-splitter",
          attrs: { "data-node-id": childId, "data-axis": axis, tabindex: "0" },
        });
        record.track.appendChild(handle);
        record.splitters.set(childId, handle);
      }
      handle.dataset.axis = axis;
      handle.dataset.resizeMode = placement.mode;
      if (placement.trailing) handle.dataset.trailing = "true";
      else delete handle.dataset.trailing;
      handle.setAttribute("role", "separator");
      handle.setAttribute("aria-orientation", axis === "x" ? "vertical" : "horizontal");
      handle.tabIndex = 0;
      const splitterNode = currentDoc.nodes[childId];
      const splitterBox = splitterNode ? geometry.byId.get(childId) : undefined;
      if (splitterNode && splitterBox) {
        const currentExtent = axis === "x" ? splitterBox.width : splitterBox.height;
        const limits = nodeSizeLimits(splitterNode, axis, boundsForA11y);
        handle.setAttribute("aria-valuemin", String(Math.round(limits.min)));
        handle.setAttribute("aria-valuemax", String(Math.round(limits.max)));
        handle.setAttribute("aria-valuenow", String(Math.round(currentExtent)));
        handle.setAttribute("aria-valuetext", `${Math.round(currentExtent)}px`);
      }
      const splitterTitle = t(
        placement.trailing
          ? "dom.splitter.tooltip.trailing"
          : placement.mode === "resize"
            ? "dom.splitter.tooltip.resize"
            : "dom.splitter.tooltip.extend",
      );
      handle.title = splitterTitle;
      handle.setAttribute("aria-label", splitterTitle);
      // The hit-box thickness itself is CSS (--layout-edge-hit-size calc by
      // density); JS only places the boundary and centers/anchors the box.
      if (axis === "x") {
        handle.style.left = px(placement.boundary);
        handle.style.top = px(placement.crossStart);
        handle.style.width = "";
        handle.style.height = px(placement.crossSize);
        handle.style.transform = placement.trailing ? "translateX(-100%)" : "translateX(-50%)";
      } else {
        handle.style.left = px(placement.crossStart);
        handle.style.top = px(placement.boundary);
        handle.style.width = px(placement.crossSize);
        handle.style.height = "";
        handle.style.transform = placement.trailing ? "translateY(-100%)" : "translateY(-50%)";
      }
    }
  }

  function renderPane(
    box: NodeBox,
    parent: { x: number; y: number; kind: "layer" | "pipe" },
    parentTrack: HTMLElement,
  ): void {
    const pane = currentDoc.nodes[box.id];
    if (!pane || pane.kind !== "pane") return;
    rendered.add(box.id);
    let record = nodes.get(box.id);
    if (!record || record.kind !== "pane") {
      record = createPaneRecord(box.id, pane);
      nodes.set(box.id, record);
    }
    if (record.el.parentElement !== parentTrack) parentTrack.appendChild(record.el);
    if (box.hidden) {
      record.el.classList.add("is-tab-hidden");
      if (observed.has(record.content)) {
        watcher.unobserve(record.content);
        observed.delete(record.content);
        measureQueue.delete(record);
      }
      return;
    }
    if (record.el.classList.contains("is-tab-hidden")) {
      record.el.classList.remove("is-tab-hidden");
      record.measuredWidth = null;
    }
    const x = box.x - parent.x;
    const y = box.y - parent.y;
    if (record.x !== x || record.y !== y) {
      setTranslate(record.el, x, y);
      record.x = x;
      record.y = y;
    }
    if (record.width !== box.width) {
      record.el.style.width = px(box.width);
      record.width = box.width;
    }
    if (record.height !== box.height) {
      record.el.style.height = px(box.height);
      record.height = box.height;
    }
    const label = pane.title ?? pane.id;
    if (!record.customTitle && record.titleText.textContent !== label) {
      record.titleText.textContent = label;
    }
    const labelledBy =
      record.titleSlot.childElementCount > 0
        ? record.titleSlot.id
        : record.titleText.id;
    if (record.el.getAttribute("aria-labelledby") !== labelledBy) {
      record.el.setAttribute("aria-labelledby", labelledBy);
    }
    record.el.removeAttribute("aria-label");
    const tailText = box.autoSize
      ? t("dom.pane.fitSize", { height: Math.round(box.height) })
      : t("dom.pane.dimensions", { width: Math.round(box.width), height: Math.round(box.height) });
    if (record.tailText !== tailText) {
      record.tail.textContent = tailText;
      record.tailText = tailText;
    }
    if (record.pane !== pane) {
      record.pane = pane;
      syncPaneChrome(record, pane);
    }
    if (pane.paneType !== undefined) {
      if (record.el.dataset.paneType !== pane.paneType) record.el.dataset.paneType = pane.paneType;
    } else if (record.el.dataset.paneType !== undefined) {
      delete record.el.dataset.paneType;
    }
    const exclusive = mountOptions.paneExclusive?.(pane) === true;
    if (record.exclusive !== exclusive) {
      record.exclusive = exclusive;
      record.el.classList.toggle("is-exclusive", exclusive);
      if (exclusive) record.el.dataset.exclusive = "true";
      else delete record.el.dataset.exclusive;
    }
    observePane(record, box.width);
  }

  function paneContextFor(record: PaneRecord, pane: Pane = record.pane): PaneRenderContext {
    return {
      paneId: record.id,
      pane,
      root: record.el,
      titleText: record.titleText,
      titleSlot: record.titleSlot,
    };
  }

  function createPaneRecord(id: NodeId, pane: Pane): PaneRecord {
    const paneEl = el("div", {
      className: "nl-pane",
      attrs: {
        "data-node-id": id,
        "data-pane-id": id,
        "data-nl-part": "pane-root",
        ...(pane.paneType !== undefined ? { "data-pane-type": pane.paneType } : {}),
        role: "group",
        "aria-roledescription": t("dom.pane.roleDescription"),
        "aria-labelledby": domId("pane-title-text", id),
        tabindex: "-1",
      },
    });
    const body = el("div", {
      className: "nl-pane-body",
      attrs: { "data-nl-part": "pane-body" },
    });
    const content = el("div", {
      className: "nl-pane-content",
      attrs: { "data-nl-part": "pane-content" },
    });
    body.appendChild(content);
    const header = el("div", {
      className: "nl-pane-header",
      attrs: { "data-nl-part": "pane-header" },
    });
    const title = el("span", {
      className: "nl-pane-title",
      attrs: { "data-nl-part": "pane-title" },
    });
    const titleText = el("span", {
      className: "nl-pane-title-text",
      attrs: {
        id: domId("pane-title-text", id),
        "data-drag-handle": "true",
        "data-nl-part": "pane-title-text",
      },
    });
    const titleSlot = el("span", {
      className: "nl-pane-title-slot",
      attrs: {
        id: domId("pane-title-slot", id),
        "data-drag-handle": "true",
        "data-nl-part": "pane-title-slot",
      },
    });
    title.append(titleText, titleSlot);
    const actions = el("span", {
      className: "nl-pane-header-actions",
      attrs: { "data-nl-part": "pane-actions" },
    });
    const tail = el("span", {
      className: "nl-pane-header-tail",
      attrs: { "data-nl-part": "pane-tail" },
    });
    header.append(title, actions, tail);
    paneEl.append(body, header);
    const record: PaneRecord = {
      kind: "pane",
      id,
      el: paneEl,
      body,
      content,
      header,
      title,
      titleText,
      titleSlot,
      actions,
      tail,
      pane,
      cleanup: undefined,
      x: Number.NaN,
      y: Number.NaN,
      width: -1,
      height: -1,
      measuredWidth: null,
      tailText: "",
      customTitle: false,
      exclusive: false,
    };
    // Title/actions are populated before pane content so hosts can mount
    // header controls (e.g. shell toolbar / address field) into the slot.
    syncPaneChrome(record, pane, paneContextFor(record, pane));
    const cleanup = mountOptions.renderPane?.(pane, content, paneContextFor(record, pane));
    record.cleanup = typeof cleanup === "function" ? cleanup : undefined;
    return record;
  }

  function syncPaneChrome(
    record: PaneRecord,
    pane: Pane,
    context: PaneRenderContext = paneContextFor(record, pane),
  ): void {
    const label = pane.title ?? pane.id;
    // The slot can hold host content mounted from renderPane (e.g. shell
    // toolbar) while renderPaneTitle declined. Preserve that content across
    // pane-object updates and only refresh the default text. Custom title
    // hooks (iframe address bar) rebuild their slot on pane updates.
    const preserveSlot =
      !record.customTitle && record.titleSlot.childElementCount > 0;
    record.titleText.textContent = label;
    if (!preserveSlot) {
      record.titleCleanup?.();
      record.titleCleanup = undefined;
      record.titleSlot.replaceChildren();
      if (mountOptions.renderPaneTitle) {
        const result = mountOptions.renderPaneTitle(pane, record.titleSlot, context);
        if (result === false) {
          record.customTitle = false;
          delete record.title.dataset.customTitle;
        } else {
          record.customTitle = true;
          record.title.dataset.customTitle = "true";
          if (typeof result === "function") record.titleCleanup = result;
        }
      } else {
        record.customTitle = false;
        delete record.title.dataset.customTitle;
      }
    }
    record.actionsCleanup?.();
    record.actionsCleanup = undefined;
    record.actions.replaceChildren();
    if (mountOptions.renderPaneActions) {
      const cleanup = mountOptions.renderPaneActions(pane, record.actions, context);
      if (typeof cleanup === "function") record.actionsCleanup = cleanup;
    }
  }

  /** Observe pane content so `size: "fit"` gets real numbers. */
  function observePane(record: PaneRecord, width: number): void {
    if (mountOptions.measure === false) return;
    if (!observed.has(record.content)) {
      observed.set(record.content, record.id);
      watcher.observe(record.content, () => {
        if (destroyed) return;
        if (measureOne(record)) scheduleRender();
      });
      measureQueue.add(record);
      scheduleMeasureFlush();
    } else if (record.measuredWidth === null || Math.abs(record.measuredWidth - width) > 0.5) {
      measureQueue.add(record);
      scheduleMeasureFlush();
    }
    record.measuredWidth = width;
  }

  function scheduleMeasureFlush(): void {
    scheduler.schedule(() => {
      if (destroyed) return;
      let changed = false;
      for (const record of measureQueue) {
        if (!nodes.has(record.id)) continue;
        if (measureOne(record)) changed = true;
      }
      measureQueue.clear();
      if (changed) render();
    });
  }

  function measureOne(record: PaneRecord): boolean {
    if (record.el.classList.contains("is-tab-hidden")) return false;
    const rect = record.content.getBoundingClientRect();
    // A pipe body hidden by CSS (e.g. while its settings panel is open) reports
    // a 0×0 rect; do not overwrite the last real measurement with zero.
    if (rect.width === 0 && rect.height === 0) return false;
    const previous = measurement.panes[record.id];
    if (previous && Math.abs((previous.height ?? 0) - rect.height) < 0.5) {
      return false;
    }
    // Only height is intrinsic: `.nl-pane-content` is a block that fills the
    // pane width, so feeding its measured width back into geometry would shrink
    // the pane by its border each frame until it hits minPaneWidth.
    measurement.panes[record.id] = { height: rect.height };
    return true;
  }

  function scheduleRender(): void {
    if (renderQueued || destroyed) return;
    renderQueued = true;
    scheduler.schedule(() => {
      renderQueued = false;
      render();
    });
  }

  function disposeRecord(record: NodeRecord): void {
    if (record.kind === "pane") {
      record.cleanup?.();
      record.titleCleanup?.();
      record.actionsCleanup?.();
      watcher.unobserve(record.content);
      observed.delete(record.content);
    } else {
      for (const cleanup of record.stripCleanups) cleanup();
      record.stripCleanups = [];
      for (const cleanup of record.settingsCleanups) cleanup();
      record.settingsCleanups = [];
    }
    record.el.remove();
  }

  // --- focus / scroll -----------------------------------------------------

  function paneElement(paneId: PaneId): HTMLElement | null {
    const record = nodes.get(paneId);
    return record?.kind === "pane" ? record.el : null;
  }

  function ensurePaneActive(paneId: PaneId): void {
    const record = nodes.get(paneId);
    if (record?.kind !== "pane") return;
    record.el.classList.add("is-active");
    record.el.dataset.paneActive = "true";
    record.el.tabIndex = 0;
  }

  /** Every pipe scrolls inside its own body (the root pipe too). */
  function scrollerOf(pipeId: NodeId): HTMLElement | null {
    const record = nodes.get(pipeId);
    if (!record || record.kind !== "pipe") return null;
    return record.body;
  }

  function pipeScrollOffsets(): Record<NodeId, { left: number; top: number }> {
    const offsets: Record<NodeId, { left: number; top: number }> = {};
    for (const record of nodes.values()) {
      if (record.kind !== "pipe") continue;
      const scroller = scrollerOf(record.id);
      if (!scroller) continue;
      offsets[record.id] = { left: scroller.scrollLeft, top: scroller.scrollTop };
    }
    return offsets;
  }

  function cancelCameraAnimation(): void {
    if (cameraAnimFrame !== 0) {
      win.cancelAnimationFrame?.(cameraAnimFrame);
      cameraAnimFrame = 0;
    }
    cameraTracks = [];
  }

  function writeScroll(step: ScrollStep): void {
    const scroller = scrollerOf(step.pipeId);
    if (!scroller) return;
    if (Math.abs(scroller.scrollLeft - step.left) > 0.5) scroller.scrollLeft = step.left;
    if (Math.abs(scroller.scrollTop - step.top) > 0.5) scroller.scrollTop = step.top;
  }

  function applyScrollPlan(plan: ScrollStep[], animate = true): void {
    cancelCameraAnimation();
    if (!animate) {
      for (const step of plan) writeScroll(step);
      return;
    }
    const config = currentCameraOptions();
    if (!config.enabled || config.duration <= 0) {
      for (const step of plan) writeScroll(step);
      return;
    }
    const tracks: typeof cameraTracks = [];
    for (const step of plan) {
      const scroller = scrollerOf(step.pipeId);
      if (!scroller) continue;
      const fromLeft = scroller.scrollLeft;
      const fromTop = scroller.scrollTop;
      if (Math.abs(fromLeft - step.left) <= 0.5 && Math.abs(fromTop - step.top) <= 0.5) continue;
      tracks.push({ scroller, fromLeft, fromTop, toLeft: step.left, toTop: step.top });
    }
    if (tracks.length === 0) return;
    const easing = parseCssEasing(config.easing);
    const clock = (): number =>
      typeof win.performance?.now === "function" ? win.performance.now() : Date.now();
    const startedAt = clock();
    cameraTracks = tracks;
    const tick = (frameTime: number): void => {
      cameraAnimFrame = 0;
      if (destroyed) {
        cameraTracks = [];
        return;
      }
      const elapsed = Math.max(0, frameTime - startedAt);
      const t = Math.min(1, elapsed / config.duration);
      const eased = easing(t);
      for (const track of cameraTracks) {
        if (!track.scroller.isConnected) continue;
        track.scroller.scrollLeft = track.fromLeft + (track.toLeft - track.fromLeft) * eased;
        track.scroller.scrollTop = track.fromTop + (track.toTop - track.fromTop) * eased;
      }
      if (t < 1) {
        cameraAnimFrame = win.requestAnimationFrame(tick);
      } else {
        for (const track of cameraTracks) {
          if (!track.scroller.isConnected) continue;
          track.scroller.scrollLeft = track.toLeft;
          track.scroller.scrollTop = track.toTop;
        }
        cameraTracks = [];
      }
    };
    cameraAnimFrame = win.requestAnimationFrame(tick);
  }

  function scrollToPane(paneId: PaneId, align: "start" | "nearest" | "center" = "nearest"): void {
    applyScrollPlan(scrollPlanForNode(geometry, paneId, align, pipeScrollOffsets()));
  }

  function centerNode(nodeId: NodeId, animate = true): void {
    if (!geometry.byId.has(nodeId)) return;
    applyScrollPlan(scrollPlanForNode(geometry, nodeId, "center", pipeScrollOffsets()), animate);
  }

  function centerActiveNode(animate = true, nodeId?: NodeId): void {
    if (nodeId) {
      centerNode(nodeId, animate);
      return;
    }
    const layer = activeLayer(currentDoc);
    const activePane = layer && !layer.detached ? layer.activePaneId : null;
    if (activePane) centerNode(activePane, animate);
  }

  /** Unified activation primitive: target (Pipe|Pane) → paneId. */
  function activate(targetId: NodeId, options: ActivateOptions = {}): PaneId | null {
    const by = options.by ?? "api";
    const camera: ActivationCamera =
      cameraCenterMode === "continuous" ? "center" : (options.camera ?? "none");
    const docNow = currentDoc;
    const node = docNow.nodes[targetId];
    if (!node) return null;
    const layer = layerOfNode(docNow, targetId);
    if (!layer) return null;
    const paneId =
      node.kind === "pane" ? node.id : focusTargetInSubtree(docNow, layer, targetId);
    if (!paneId || docNow.nodes[paneId]?.kind !== "pane") return null;

    if (options.closeSettings) setPipeSettings(null);
    if (options.emitCommand !== false) {
      suppressContinuousCenter = true;
      try {
        mountOptions.onCommand?.({ type: "focus-pane", paneId });
      } finally {
        suppressContinuousCenter = false;
      }
    }
    // The host applies commands synchronously during `onCommand`; if the pane
    // disappeared or the document moved on, stop without touching stale DOM.
    if (currentDoc.nodes[paneId]?.kind !== "pane") return null;
    if (camera !== "none") {
      const plan = scrollPlanForNode(geometry, paneId, camera, pipeScrollOffsets());
      applyScrollPlan(plan);
    }
    if (options.focusDom !== false) {
      const element = paneElement(paneId);
      if (element && doc.activeElement !== element) element.focus({ preventScroll: true });
    }
    mountOptions.onActivate?.({ targetId, paneId, by, camera });
    return paneId;
  }

  // --- doc plumbing -------------------------------------------------------

  function ancestorChain(doc: LayoutDoc, nodeId: NodeId | null): NodeId[] {
    const chain: NodeId[] = [];
    if (!nodeId) return chain;
    let cursor = parentOf(doc, nodeId);
    const seen = new Set<NodeId>();
    while (cursor && !seen.has(cursor)) {
      seen.add(cursor);
      chain.push(cursor);
      cursor = parentOf(doc, cursor);
    }
    return chain;
  }

  function applyDoc(next: LayoutDoc): void {
    const previous = currentDoc;
    // Remember parent DOM candidates from the previous document so removing or
    // ungrouping a fill/expand target can retarget its nearest surviving parent
    // without dropping the active full/expand action.
    if (fillNodeId !== null) fillFallbackChain = ancestorChain(previous, fillNodeId);
    if (expandedPipeId !== null) expandedFallbackChain = ancestorChain(previous, expandedPipeId);
    currentDoc = next;
    const prevActive = activeLayer(previous)?.activePaneId ?? null;
    const nextActive = activeLayer(next)?.activePaneId ?? null;
    const focusChanged =
      previous.activeLayerId !== next.activeLayerId || prevActive !== nextActive;
    const focusWasInside = doc.activeElement !== null && container.contains(doc.activeElement);
    render();
    // Re-parenting a pane (move) blurs it in Chromium: restore focus when the
    // gesture/keyboard chain started inside the layout AND focus was actually
    // lost. If focus is still on a descendant (e.g. clicking an editor in an
    // inactive pane activates that pane via focusin), never steal it back to
    // the pane root.
    const focusedNow = doc.activeElement;
    const focusLost =
      !focusWasInside ||
      focusedNow === null ||
      focusedNow === doc.body ||
      !container.contains(focusedNow);
    if (focusLost && nextActive) {
      const element = paneElement(nextActive);
      if (element && doc.activeElement !== element) element.focus({ preventScroll: true });
    }
    if (focusChanged) {
      // Callers that want to reveal a newly focused pane call `focusPane`
      // explicitly; auto-revealing here made clicking a partially visible pane
      // alternate between top/bottom alignment on every click.
      mountOptions.onFocus?.(nextActive, next.activeLayerId);
    }
    for (const listener of updateListeners) listener(next);
  }

  function focusOpenSettings(pipeId: NodeId): void {
    const record = nodes.get(pipeId);
    const panel = record?.kind === "pipe" ? record.settings : null;
    if (!panel) return;
    const active = panel.querySelector<HTMLElement>(
      '.nl-settings-embed-tab.is-active, [data-settings-embed-tab][aria-current="true"], [data-settings-embed-tab][aria-selected="true"]',
    );
    (active ?? panel).focus({ preventScroll: true });
  }

  function restoreSettingsFocus(closedPipeId: NodeId): void {
    const groupHeader = Array.from(
      container.querySelectorAll<HTMLElement>("[data-single-tab-group]"),
    ).find((item) => item.dataset.singleTabGroup === closedPipeId);
    if (groupHeader) {
      groupHeader.focus({ preventScroll: true });
      return;
    }
    const label = Array.from(
      container.querySelectorAll<HTMLElement>(".nl-pipe-strip-label"),
    ).find((item) => item.dataset.pipeId === closedPipeId);
    if (label) {
      label.focus({ preventScroll: true });
      return;
    }
    const activePane = activeLayer(currentDoc)?.activePaneId;
    if (activePane) {
      const paneEl = paneElement(activePane);
      if (paneEl) paneEl.focus({ preventScroll: true });
    }
  }

  function settingsContainsFocus(): boolean {
    const active = doc.activeElement;
    return active instanceof HTMLElement && active.closest(".nl-pipe-settings") !== null;
  }

  function togglePipeSettings(pipeId: NodeId): void {
    const node = currentDoc.nodes[pipeId];
    if (!node || node.kind !== "pipe") return;
    const closing = settingsPipeId === pipeId;
    const focusWasInside = settingsContainsFocus();
    const prev = settingsPipeId;
    settingsPipeId = closing ? null : pipeId;
    settingsSelection.clear();
    render();
    if (!closing) focusOpenSettings(pipeId);
    else if (focusWasInside && prev !== null) restoreSettingsFocus(prev);
  }

  function setPipeSettings(pipeId: NodeId | null): void {
    if (pipeId !== null) {
      const node = currentDoc.nodes[pipeId];
      if (!node || node.kind !== "pipe") return;
      if (settingsPipeId !== pipeId) settingsSelection.clear();
    } else {
      settingsSelection.clear();
    }
    if (settingsPipeId === pipeId) return;
    const prev = settingsPipeId;
    const focusWasInside = settingsContainsFocus();
    settingsPipeId = pipeId;
    render();
    if (pipeId !== null) focusOpenSettings(pipeId);
    else if (focusWasInside && prev !== null) restoreSettingsFocus(prev);
  }

  function closeSettingsForViewAction(): void {
    const active = doc.activeElement;
    if (active instanceof HTMLElement && active.closest(".nl-pipe-settings")) {
      container.focus({ preventScroll: true });
    }
    settingsPipeId = null;
    settingsSelection.clear();
    settingsActiveTab.clear();
  }

  function exitNativeIfNeeded(): void {
    if (doc.fullscreenElement === container && typeof doc.exitFullscreen === "function") {
      void doc.exitFullscreen().catch(() => {
        // Fullscreen API may reject if already exited.
      });
    }
  }

  function toggleFillAction(nodeId: NodeId, mode: FillMode): void {
    if (!currentDoc.nodes[nodeId]) return;
    if (isRootPipe(currentDoc, nodeId) && mode === "niri") return;
    const same = fillNodeId === nodeId && fillMode === mode && !fillScreen;
    const wasScreen = fillScreen && doc.fullscreenElement === container;
    closeSettingsForViewAction();
    if (same) {
      fillNodeId = null;
      fillScreen = false;
      render();
      if (wasScreen) exitNativeIfNeeded();
      return;
    }
    fillNodeId = nodeId;
    fillMode = mode;
    fillScreen = false;
    render();
    if (wasScreen) exitNativeIfNeeded();
  }

  function activateScreenFill(nodeId: NodeId): void {
    if (!currentDoc.nodes[nodeId]) return;
    const same = fillNodeId === nodeId && fillScreen;
    closeSettingsForViewAction();
    if (same) {
      fillNodeId = null;
      fillScreen = false;
      render();
      exitNativeIfNeeded();
      return;
    }
    fillNodeId = nodeId;
    fillMode = "niri";
    fillScreen = true;
    render();
    if (doc.fullscreenElement !== container) {
      void requestNativeFullscreen().catch(() => {
        if (fillNodeId === nodeId && fillScreen) {
          fillNodeId = null;
          fillScreen = false;
          render();
        }
      });
    }
  }

  function exitFill(): boolean {
    if (fillNodeId === null && !fillScreen) return false;
    const wasScreen = fillScreen && doc.fullscreenElement === container;
    fillNodeId = null;
    fillScreen = false;
    render();
    if (wasScreen) exitNativeIfNeeded();
    return true;
  }

  function toggleSingleTabsGroup(pipeId: NodeId): void {
    const node = currentDoc.nodes[pipeId];
    if (!node || node.kind !== "pipe" || isRootPipe(currentDoc, pipeId)) return;
    if (singleTabsCollapsed.has(pipeId)) singleTabsCollapsed.delete(pipeId);
    else singleTabsCollapsed.add(pipeId);
    pendingSingleTabsToggle = { pipeId, collapsed: singleTabsCollapsed.has(pipeId) };
    render();
    win.requestAnimationFrame(() => {
      if (destroyed) return;
      for (const header of container.querySelectorAll<HTMLElement>("[data-single-tab-group]")) {
        if (header.dataset.singleTabGroup === pipeId) {
          header.focus({ preventScroll: true });
          break;
        }
      }
    });
  }

  function togglePipeExpand(pipeId: NodeId): void {
    const node = currentDoc.nodes[pipeId];
    if (!node || node.kind !== "pipe") return;
    if (isRootPipe(currentDoc, pipeId)) return;
    expandedPipeId = expandedPipeId === pipeId ? null : pipeId;
    closeSettingsForViewAction();
    render();
  }

  function collapseExpanded(): boolean {
    if (expandedPipeId === null) return false;
    expandedPipeId = null;
    render();
    return true;
  }

  function requestNativeFullscreen(): Promise<void> {
    const fullscreenElement = doc.fullscreenElement;
    if (fullscreenElement === container) {
      return doc.exitFullscreen ? doc.exitFullscreen() : Promise.resolve();
    }
    if (typeof container.requestFullscreen !== "function") {
      return Promise.reject(new Error("Fullscreen API is not available"));
    }
    return container.requestFullscreen();
  }

  function activateDefaultFill(nodeId: NodeId): void {
    const node = currentDoc.nodes[nodeId];
    if (!node) return;
    const action = resolveTitleDoubleClick(currentDoc);
    const isRoot = node.kind === "pipe" && layerOfRootPipe(currentDoc, nodeId);
    if (action === "web") {
      toggleFillAction(nodeId, "web");
      return;
    }
    if (action === "screen") {
      if (isRoot) {
        void requestNativeFullscreen().catch(() => {
          // Fullscreen denied / unsupported: stay as-is.
        });
      } else {
        activateScreenFill(nodeId);
      }
      return;
    }
    if (isRoot) {
      void requestNativeFullscreen().catch(() => {
        // Fullscreen denied / unsupported: stay as-is.
      });
      return;
    }
    toggleFillAction(nodeId, "niri");
  }

  // --- interactions -------------------------------------------------------

  const interactionConfig: InteractionConfig | false = mountOptions.interactive ?? {};
  const interactions: Interactions | false =
    interactionConfig === false
      ? false
      : createInteractions(
          {
            root: container,
            getDoc: () => currentDoc,
            getGeometry: () => geometry,
            getBounds: currentBounds,
            announce: (message: string) => {
              if (liveRegion.textContent !== message) liveRegion.textContent = message;
            },
            getNodeElement: (nodeId) => nodes.get(nodeId)?.el ?? null,
            getPaneElement: paneElement,
            getScrollElement: scrollerOf,
            getParentScrollChain: (paneId) => {
              const chain: HTMLElement[] = [];
              let box = geometry.byId.get(paneId);
              while (box?.parentId) {
                const parent = geometry.byId.get(box.parentId);
                if (!parent || parent.kind !== "pipe") break;
                const scroller = scrollerOf(parent.id);
                if (scroller) chain.push(scroller);
                box = parent;
              }
              return chain;
            },
            emit: (command) => mountOptions.onCommand?.(command),
            activate,
            setDragging: (value) => container.classList.toggle("is-dragging", value),
            setResizing: (value) => container.classList.toggle("is-resizing", value),
            previewSizes: (entries) => {
              if (entries === null || entries.length === 0) {
                preview = null;
              } else {
                const sizes: Record<NodeId, number> = {};
                const crossSizes: Record<NodeId, number> = {};
                for (const entry of entries) {
                  if (entry.size !== undefined) sizes[entry.nodeId] = entry.size;
                  if (entry.crossSize !== undefined) crossSizes[entry.nodeId] = entry.crossSize;
                }
                preview = { sizes, crossSizes };
              }
              render();
            },
            addPaneToPipe: (pipeId) => mountOptions.onAddPane?.({ pipeId }),
            toggleTabGroup: (pipeId) => toggleSingleTabsGroup(pipeId),
            pipeLabelClick: (pipeId) => {
              togglePipeSettings(pipeId);
              mountOptions.onPipeLabelClick?.(pipeId);
            },
            setPipeSettings,
            activateDefaultFill,
            exitFill,
            collapseExpanded,
            clampSize: (value) => clampPipeSize(value, currentBounds()),
            isPaneExclusive: (paneId) => {
              const record = nodes.get(paneId);
              return record?.kind === "pane" && record.exclusive;
            },
          },
          { ...interactionConfig, i18n: activeI18n },
        );

  if (mountOptions.autoResize !== false) {
    watcher.observe(container, () => {
      if (destroyed) return;
      scheduleRender();
    });
  }
  const colorSchemeQuery = win.matchMedia?.("(prefers-color-scheme: dark)") ?? null;
  const onColorSchemeChange = (): void => {
    if (themeMode === "auto") applyTheme();
  };
  colorSchemeQuery?.addEventListener?.("change", onColorSchemeChange);
  const pointerQuery = win.matchMedia?.("(pointer: coarse)") ?? null;
  const onPointerDensityChange = (): void => {
    if (densityMode !== "auto") return;
    applyDensity();
    render();
  };
  pointerQuery?.addEventListener?.("change", onPointerDensityChange);
  const cancelCameraOnInput = (): void => cancelCameraAnimation();
  const cancelCameraOnWheel = (event: WheelEvent): void => {
    // A wheel consumed by the layout (e.g. cycling pipeName tabs) may start a
    // new camera tween in the pointer handler above; do not cancel that one.
    if (!event.defaultPrevented) cancelCameraAnimation();
  };
  container.addEventListener("wheel", cancelCameraOnWheel, { passive: true });
  container.addEventListener("pointerdown", cancelCameraOnInput, { passive: true });
  container.addEventListener("touchstart", cancelCameraOnInput, { passive: true });

  const onFillViewportChange = (): void => {
    if (fillEl) syncFillRect();
  };
  const onNativeFullscreenChange = (): void => {
    if (fillNodeId !== null && fillScreen && doc.fullscreenElement !== container) {
      fillNodeId = null;
      fillScreen = false;
      render();
      return;
    }
    if (fillEl) {
      syncFillRect();
      scheduleRender();
    }
  };
  win.addEventListener("resize", onFillViewportChange);
  win.addEventListener("scroll", onFillViewportChange, true);
  doc.addEventListener("fullscreenchange", onNativeFullscreenChange);

  render();

  const handle: LayoutHandle = {
    element: container,
    get doc() {
      return currentDoc;
    },
    get geometry() {
      return geometry;
    },
    get options() {
      return measure;
    },
    update(next) {
      if (destroyed || next === currentDoc) return;
      preview = null;
      applyDoc(next);
    },
    setOptions(next) {
      userOptions = { ...userOptions, ...stripUndefined(next) };
      render();
    },
    onUpdate(listener) {
      updateListeners.add(listener);
      return () => updateListeners.delete(listener);
    },
    getNodeElement(nodeId) {
      return nodes.get(nodeId)?.el ?? null;
    },
    getPaneElement(paneId) {
      return paneElement(paneId);
    },
    getLayerElement(layerId) {
      return layers.get(layerId)?.el ?? null;
    },
    getPaneParts(paneId) {
      const record = nodes.get(paneId);
      if (!record || record.kind !== "pane") return null;
      return {
        root: record.el,
        body: record.body,
        content: record.content,
        header: record.header,
        title: record.title,
        titleText: record.titleText,
        titleSlot: record.titleSlot,
        actions: record.actions,
        tail: record.tail,
      };
    },
    getPipeParts(pipeId) {
      const record = nodes.get(pipeId);
      if (!record || record.kind !== "pipe") return null;
      return { root: record.el, body: record.body, track: record.track, strip: record.strip };
    },
    isPaneExclusive(paneId) {
      const record = nodes.get(paneId);
      return record?.kind === "pane" && record.exclusive;
    },
    setShowSplitters(visible) {
      applyShowSplitters(visible);
    },
    setDragPreview(mode) {
      if (interactions) interactions.setDragPreview(mode);
    },
    openPipeSettings(pipeId, tabId) {
      if (pipeId !== null && tabId !== undefined) settingsActiveTab.set(pipeId, tabId);
      setPipeSettings(pipeId);
    },
    get pipeSettings() {
      return settingsPipeId;
    },
    toggleFill(nodeId, mode = "niri") {
      toggleFillAction(nodeId, mode);
    },
    exitFill() {
      return exitFill();
    },
    get fill() {
      return fillNodeId === null ? null : { nodeId: fillNodeId, mode: fillMode, screen: fillScreen };
    },
    togglePipeExpand(pipeId) {
      togglePipeExpand(pipeId);
    },
    get expandedPipe() {
      return expandedPipeId;
    },
    setTheme(mode) {
      if (themeMode === mode) return;
      themeMode = mode;
      applyTheme();
    },
    get themeMode() {
      return themeMode;
    },
    get theme() {
      return resolvedTheme;
    },
    setDensity(mode) {
      if (densityMode === mode) return;
      densityMode = mode;
      applyDensity();
      render();
    },
    get densityMode() {
      return densityMode;
    },
    get density() {
      return resolvedDensity;
    },
    setCameraAnimation(next) {
      if (typeof next === "boolean") {
        cameraOverrides.enabled = next;
      } else {
        if ("enabled" in next) {
          if (next.enabled === undefined) delete cameraOverrides.enabled;
          else cameraOverrides.enabled = next.enabled;
        }
        if ("duration" in next) {
          if (next.duration === undefined) delete cameraOverrides.duration;
          else cameraOverrides.duration = Math.max(0, next.duration);
        }
        if ("easing" in next) {
          if (next.easing === undefined) delete cameraOverrides.easing;
          else cameraOverrides.easing = next.easing;
        }
      }
      applyCameraMotion();
      if (!currentCameraOptions().enabled) cancelCameraAnimation();
    },
    get cameraAnimation() {
      return currentCameraOptions();
    },
    centerActive(nodeId) {
      centerActiveNode(true, nodeId);
    },
    setCameraCenter(mode) {
      if (cameraCenterMode === mode) return;
      cameraCenterMode = mode;
      if (mode === "continuous") centerActiveNode(true);
    },
    get cameraCenter() {
      return cameraCenterMode;
    },
    requestFullscreen() {
      return requestNativeFullscreen();
    },
    scrollOffsets: pipeScrollOffsets,
    restoreScroll(offsets) {
      cancelCameraAnimation();
      for (const [pipeId, value] of Object.entries(offsets)) {
        const scroller = scrollerOf(pipeId);
        if (!scroller) continue;
        scroller.scrollLeft = value.left;
        scroller.scrollTop = value.top;
      }
    },
    scrollToPane,
    focusPane(paneId) {
      if (!paneId) return;
      // Handle-level focus only focuses the DOM element; scrolling is explicit
      // via `scrollToPane`, `activate(..., { camera })` or keyboard/pointer paths.
      activate(paneId, { by: "api", camera: "none", focusDom: true, emitCommand: false });
    },
    activate(targetId, options) {
      return activate(targetId, options);
    },
    invalidate() {
      scheduler.cancel();
      render();
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      pendingSingleTabsToggle = null;
      interactions && interactions.destroy();
      win.removeEventListener("resize", onFillViewportChange);
      win.removeEventListener("scroll", onFillViewportChange, true);
      colorSchemeQuery?.removeEventListener?.("change", onColorSchemeChange);
      pointerQuery?.removeEventListener?.("change", onPointerDensityChange);
      container.removeEventListener("wheel", cancelCameraOnWheel);
      container.removeEventListener("pointerdown", cancelCameraOnInput);
      container.removeEventListener("touchstart", cancelCameraOnInput);
      cancelCameraAnimation();
      doc.removeEventListener("fullscreenchange", onNativeFullscreenChange);
      clearFillRect();
      clearFillAncestors();
      watcher.disconnect();
      scheduler.cancel();
      pendingReveal.clear();
      revealScheduled = false;
      pendingStripOverflow.clear();
      stripOverflowScheduled = false;
      for (const record of nodes.values()) disposeRecord(record);
      nodes.clear();
      observed.clear();
      updateListeners.clear();
      for (const record of layers.values()) record.el.remove();
      layers.clear();
      if (fillEl) fillEl.classList.remove("is-fill-target");
      fillEl = null;
      fillNodeId = null;
      fillScreen = false;
      expandedPipeId = null;
      cameraCenterMode = "off";
      suppressContinuousCenter = false;
      settingsPipeId = null;
      settingsSelection.clear();
      settingsActiveTab.clear();
      settingsPaneWidths.clear();
      container.classList.remove(
        ROOT_CLASS,
        "is-dragging",
        "is-resizing",
        "is-edge-active",
        "is-fill-active",
        "is-settings-open",
      );
      delete container.dataset.splitters;
      delete container.dataset.edgeMode;
      delete container.dataset.fillMode;
      delete container.dataset.expandedPipe;
      delete container.dataset.theme;
      delete container.dataset.themeMode;
      delete container.dataset.density;
      delete container.dataset.densityMode;
      delete container.dataset.cameraMotion;
    },
  };
  return handle;
}

// --- helpers --------------------------------------------------------------


function stripUndefined<T extends object>(value: T): Partial<T> {
  const out: Partial<T> = {};
  for (const [key, item] of Object.entries(value)) {
    if (item !== undefined) (out as Record<string, unknown>)[key] = item;
  }
  return out;
}

function measureDefaults(): LayoutOptions {
  // DOM defaults mirror core geometry; only scrollPadding differs because the
  // DOM stylesheet reserves a default inner inset (core geometry stays 0).
  return { ...DEFAULT_LAYOUT_OPTIONS, scrollPadding: 4 };
}

/** Accept any valid CSS color (named/hex/oklch/var()/…); invalid tokens fall back to accent. */
function validCssColor(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const css = typeof CSS !== "undefined" ? CSS : undefined;
  if (css && typeof css.supports === "function") {
    return css.supports("color", trimmed) ? trimmed : null;
  }
  return trimmed;
}
