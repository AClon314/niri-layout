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
  canvasCameraForRect,
  canvasFrameForLayer,
  clampCanvasCamera,
  clampPipeSize,
  computeGeometry,
  panCanvasCamera,
  focusTargetInSubtree,
  isAncestor,
  isRootPipe,
  layerOfNode,
  layerOfRootPipe,
  planPipeExpandOverrides,
  nodeSizeLimits,
  nodeDisplayTitle,
  parentOf,
  resolvePipeTraits,
  isLayerInteractive,
  isLayerLive,
  isLayerVisible,
  isLayerWindowMaximized,
  isLayerWindowMinimized,
  isStackItemInteractive,
  isStackItemVisible,
  resolveDragBackend,
  resolveLayerFollow,
  resolveLayerOpacity,
  resolveLayerPointerEvents,
  resolveLayerWindow,
  resolveLayerWorld,
  resolvePaneCloseable,
  resolvePipeUngroupable,
  resolveResizeMode,
  resolveSingleTabsBar,
  resolveStackItemWorld,
  resolveTitleDoubleClick,
  parentPipeOf,
  resolveUiPreferences,
  DEFAULT_LAYOUT_OPTIONS,
  scrollPlanForNode,
  type CanvasCamera,
  type CommandBounds,
  type Layer,
  type LayerId,
  type LayerWorld,
  type LayoutCommand,
  type LayoutDoc,
  type LayoutOptions,
  type NodeBox,
  type NodeId,
  type Pane,
  type PaneId,
  type Pipe,
  type ScrollStep,
  type StackNode,
  type StripPosition,
} from "@niri-layout/core";
import { createMoveController } from "./move.ts";
import {
  createInteractions,
  resolveEffectiveDragBackend,
  type DragBackendKind,
  type InteractionConfig,
  type Interactions,
} from "./pointer.ts";
import { defaultLayoutI18n, translatorFor } from "./i18n.ts";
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
  validCssColor,
} from "./dom.ts";
import type {
  ActivateOptions,
  ActivationCamera,
} from "./activation.ts";
import { DEFAULT_CAMERA_EASING, parseCssEasing } from "./easing.ts";
import { resolveMountOptions } from "./mount-options-resolve.ts";
import type {
  CameraCenterMode,
  MountOptions,
  PaneRenderContext,
} from "./mount-options.ts";
import { createPipeSettingsPanel } from "./settings-panel.ts";
import type { SettingsRenderKey } from "./settings-ui.ts";
import {
  renderStripChipContent,
  syncSingleTabsBar as syncSingleTabsBarState,
  type SingleTabsContext,
} from "./single-tabs.ts";

import type {
  CameraAnimationOptions,
  FillMode,
  LayoutCoreHandle,
  LayoutDomHandle,
  LayoutControlsHandle,
  LayoutHandle,
  LayoutOverlaysHandle,
  PresentationMode,
} from "./layout-handle.ts";
import {
  ensureStyles,
  resolveDensity,
  resolveTheme,
  type DensityMode,
  type DensityName,
  type ThemeMode,
  type ThemeName,
} from "./styles.ts";

export type {
  AfterRenderContext,
  CameraCenterMode,
  MountGeometryOptions,
  MountCameraOptions,
  MountAppearanceOptions,
  MountHooks,
  MountCallbacks,
  MountOptions,
  PaneParts,
  PaneRenderContext,
  PipeParts,
  EmbeddedSettingsOptions,
  PipeSettingsHostContext,
  PipeSettingsTab,
  StripChipContext,
} from "./mount-options.ts";
export type { PaneTypeOption } from "./pane-types.ts";
export type {
  CameraAnimationOptions,
  FillMode,
  FillState,
  LayoutCoreHandle,
  LayoutDomHandle,
  LayoutControlsHandle,
  LayoutHandle,
  LayoutOverlaysHandle,
  PresentationMode,
} from "./layout-handle.ts";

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
  /** Cross-axis trailing edges (bottom of x-flow / right of y-flow children). */
  crossSplitters: Map<NodeId, HTMLElement>;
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
  resizeCrosshair: HTMLElement;
  dimWidth: HTMLElement;
  dimHeight: HTMLElement;
  pane: Pane;
  layerChromeKey: string;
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
}

interface StackRecord {
  kind: "stack";
  id: NodeId;
  el: HTMLElement;
  items: Map<LayerId, HTMLElement>;
  x: number;
  y: number;
  width: number;
  height: number;
}

type NodeRecord = PipeRecord | PaneRecord | StackRecord;

interface LayerRecord {
  id: LayerId;
  el: HTMLElement;
  track: HTMLElement;
  flowAxis: "x" | "y";
}

const ROOT_CLASS = "nl-root";

let mountInstanceCount = 0;

export interface PrintPresentationTracker {
  before: PresentationMode | null;
}

export function createPrintPresentationTracker(): PrintPresentationTracker {
  return { before: null };
}

/**
 * Enter print projection: when the layout is currently interactive, remember
 * it and switch to `"document"`. Already-document or repeated beforeprint
 * events return `null` (no transition).
 */
export function enterPrintPresentation(
  current: PresentationMode,
  tracker: PrintPresentationTracker,
): PresentationMode | null {
  if (tracker.before !== null || current === "document") return null;
  tracker.before = current;
  return "document";
}

/**
 * Leave print projection: restore the previously remembered presentation
 * (layout) once; manual document mode stays document. Returns `null` when no
 * transition is needed.
 */
export function restorePrintPresentation(
  current: PresentationMode,
  tracker: PrintPresentationTracker,
): PresentationMode | null {
  const before = tracker.before;
  tracker.before = null;
  if (before === null || before === current) return null;
  return before;
}

export function mountLayout(container: HTMLElement, inputOptions: MountOptions): LayoutHandle {
  const mountOptions = resolveMountOptions(inputOptions);
  mountOptions.i18n ??= defaultLayoutI18n;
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
  let presentation: PresentationMode = "layout";
  let presentationScroll: Record<NodeId, { left: number; top: number }> | null = null;
  let presentationSavedInert: boolean | null = null;
  let fullPageActive = false;
  const printMedia = win.matchMedia?.("print") ?? null;
  let printMediaActive = printMedia?.matches ?? false;
  const printPresentation = createPrintPresentationTracker();
  let userOptions: Partial<LayoutOptions> = { ...(mountOptions.options ?? {}) };
  const userBounds: Partial<CommandBounds> = { ...(mountOptions.bounds ?? {}) };
  const measurement: { panes: Record<PaneId, { width?: number; height?: number }> } = { panes: {} };
  let revealScheduled = false;
  const pendingReveal = new Set<NodeId>();
  let stripOverflowScheduled = false;
  const pendingStripOverflow = new Set<NodeId>();
  const singleTabsCollapsed = new Set<NodeId>();
  let pendingSingleTabsToggle: { pipeId: NodeId; collapsed: boolean } | null = null;
  let singleBarGroupSeq = 0;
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
  // Effective UI modes: an explicitly stored `doc.ui` field wins over
  // MountOptions appearance defaults; runtime controls can still override
  // until the document's own value changes again.
  let themeMode: ThemeMode = currentDoc.ui?.theme ?? mountOptions.theme ?? "auto";
  let resolvedTheme: ThemeName = "day";
  let densityMode: DensityMode = currentDoc.ui?.density ?? mountOptions.density ?? "auto";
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
  let canvasCamera: CanvasCamera = { x: 0, y: 0 };
  let canvasCameraAnimFrame = 0;
  let canvasCameraAnim: {
    from: CanvasCamera;
    to: CanvasCamera;
    duration: number;
    startedAt: number;
    easing: (t: number) => number;
  } | null = null;
  let layerWorldPreviews: Readonly<Record<LayerId, LayerWorld>> | null = null;
  const moveLinkedLayers = new Set<LayerId>();

  let preview: {
    sizes: Record<NodeId, number>;
    crossSizes: Record<NodeId, number>;
  } | null = null;
  let measure = measureOptions(container, userOptions);
  let geometry = computeGeometry(currentDoc, measure, measurement);
  let destroyed = false;
  const activeI18n = mountOptions.i18n ?? defaultLayoutI18n;
  const t = translatorFor(activeI18n);
  const i18nRevision = (): number => activeI18n.revision ?? 0;

  const embedded = mountOptions.embedded === true;
  const embeddedSettings = mountOptions.embeddedSettings;
  const pipeSettings = mountOptions.enableSettingsPanel
    ? createPipeSettingsPanel({
    root: container,
    t,
    i18nRevision,
    getDoc: () => currentDoc,
    getGeometry: () => geometry,
    domId,
    i18n: activeI18n,
    mountLayout: (el, opts) => mountLayout(el, opts),
    view: {
      fillState: (pipeId) =>
        fillNodeId === pipeId ? `${fillMode}${fillScreen ? ":screen" : ""}` : "",
      isExpanded: (pipeId) => expandedPipeId === pipeId,
      cameraCenter: () => cameraCenterMode,
    },
    host: {
      paneTypes: () =>
        typeof mountOptions.paneTypes === "function"
          ? mountOptions.paneTypes()
          : (mountOptions.paneTypes ?? []),
      tabs: (pipe, context) => mountOptions.pipeSettingsTabs?.(pipe, context) ?? [],
      renderActions: (pipe, slot, context) =>
        mountOptions.renderPipeSettingsActions?.(pipe, slot, context),
      renderPreferences: (pipe, slot, context) =>
        mountOptions.renderPipePreferences?.(pipe, slot, context),
    },
    callbacks: {
      onCommand: (command) => mountOptions.onCommand?.(command),
      render: () => render(),
      activate: (targetId, options) => activate(targetId, options),
      paneElement: (paneId) => paneElement(paneId),
      canResetAll: Boolean(mountOptions.onResetAll),
      actions: {
        resetAll: () => mountOptions.onResetAll?.(),
        rename: (pipeId) => {
          if (mountOptions.onPipeRenameRequest) mountOptions.onPipeRenameRequest(pipeId);
          else mountOptions.onPipeLabelClick?.(pipeId);
        },
        addPane: (pipeId) => mountOptions.onAddPane?.({ pipeId }),
        toggleFill: (pipeId, mode) => toggleFillAction(pipeId, mode),
        screenFill: (pipeId) => activateScreenFill(pipeId),
        toggleExpand: (pipeId) => togglePipeExpand(pipeId),
        center: (pipeId, follow) => {
          const docNow = currentDoc;
          const pipe = docNow.nodes[pipeId];
          if (!pipe || pipe.kind !== "pipe") return;
          const layer = layerOfNode(docNow, pipeId);
          const activePane = layer?.activePaneId ?? null;
          const activeChild =
            activePane !== null
              ? pipe.children.find(
                  (id) => id === activePane || isAncestor(docNow, id, activePane),
                ) ?? null
              : null;
          const target =
            activePane !== null &&
            (activePane === pipeId || isAncestor(docNow, pipeId, activePane))
              ? activePane
              : activeChild ?? pipeId;
          if (follow) {
            cameraCenterMode = cameraCenterMode === "continuous" ? "off" : "continuous";
            closeSettingsForViewAction();
            render();
            if (cameraCenterMode === "continuous") centerNode(target, true);
            return;
          }
          closeSettingsForViewAction();
          render();
          centerNode(target, true);
        },
      },
    },
  })
    : null;

  const scheduler: FrameScheduler = createFrameScheduler();
  const watcher: SizeWatcher = createSizeWatcher(scheduler);
  const layers = new Map<LayerId, LayerRecord>();
  let backgroundCleanup: (() => void) | null = null;
  const nodes = new Map<NodeId, NodeRecord>();
  const nestedPinnedScrollers = new Map<
    HTMLElement,
    { items: Set<HTMLElement>; onScroll: () => void }
  >();
  const observed = new Map<HTMLElement, PaneId>();
  const measureQueue = new Set<PaneRecord>();
  const updateListeners = new Set<(doc: LayoutDoc) => void>();
  const rendered = new Set<NodeId>();
  let renderQueued = false;

  if (embedded) {
    container.classList.add("nl-settings-mount", "is-embedded-settings");
  } else {
    container.classList.add(ROOT_CLASS);
  }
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
  container.dataset.nlPresentation = presentation;

  /**
   * Apply `doc.ui.fullPage` automatically: the layout root becomes a manual
   * top-layer popover + fixed viewport frame when supported, with a fixed CSS
   * fallback. Normally the root keeps its own fixed/clip internal scrolling;
   * document presentation suspends the popover so the DOM can flow normally.
   */
  function syncFullPage(): void {
    const wanted = resolveUiPreferences(currentDoc).fullPage;
    if (wanted) container.dataset.fullPage = "true";
    else delete container.dataset.fullPage;
    // Chromium forces top-layer popovers into its print page layer; suspend
    // the popover while printing so the print projection can flatten the DOM.
    const topLayerWanted = wanted && presentation !== "document" && !printMediaActive;
    if (topLayerWanted === fullPageActive) return;
    fullPageActive = topLayerWanted;
    if (topLayerWanted) {
      if (
        container.isConnected &&
        typeof container.showPopover === "function" &&
        typeof container.hidePopover === "function"
      ) {
        try {
          if (container.getAttribute("popover") !== "manual") {
            container.setAttribute("popover", "manual");
          }
          container.showPopover();
        } catch {
          // Unsupported / disconnected / already in another top layer: keep
          // the CSS fixed-position fallback without the popover attribute.
          container.removeAttribute("popover");
        }
      }
    } else {
      try {
        if (
          typeof container.hidePopover === "function" &&
          container.hasAttribute("popover") &&
          container.matches(":popover-open")
        ) {
          container.hidePopover();
        }
      } catch {
        // ignore close failures; the attribute is removed below regardless
      }
      container.removeAttribute("popover");
    }
  }

  function teardownFullPage(): void {
    try {
      if (
        typeof container.hidePopover === "function" &&
        container.hasAttribute("popover") &&
        container.matches(":popover-open")
      ) {
        container.hidePopover();
      }
    } catch {
      // ignore
    }
    container.removeAttribute("popover");
    fullPageActive = false;
    delete container.dataset.fullPage;
  }

  if (!embedded) syncFullPage();
  container.replaceChildren();
  const backgroundSlot = el("div", {
    className: "nl-background",
    attrs: { "aria-hidden": "true", "data-nl-part": "background" },
  });
  container.appendChild(backgroundSlot);
  if (mountOptions.renderBackground) {
    const cleanup = mountOptions.renderBackground(backgroundSlot, { root: container });
    if (typeof cleanup === "function") backgroundCleanup = cleanup;
  }
  const canvasSlot = el("div", {
    className: "nl-canvas",
    attrs: { "data-nl-part": "canvas" },
  });
  container.appendChild(canvasSlot);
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

  // --- infinite canvas camera ---------------------------------------------

  function canvasViewport(): { width: number; height: number } {
    return {
      width: geometry.options.viewportWidth,
      height: geometry.options.viewportHeight,
    };
  }

  function clampCanvasCameraToGeometry(camera: CanvasCamera): CanvasCamera {
    return clampCanvasCamera(camera, geometry.canvasBounds, canvasViewport());
  }

  function emitCommandBatch(commands: readonly LayoutCommand[]): void {
    if (commands.length === 0) return;
    if (mountOptions.onCommands) {
      mountOptions.onCommands(commands);
      return;
    }
    for (const command of commands) mountOptions.onCommand?.(command);
  }

  function getMoveLinkedLayerIds(): LayerId[] {
    const valid = new Set(currentDoc.layers.map((layer) => layer.id));
    const ids: LayerId[] = [];
    for (const id of moveLinkedLayers) {
      if (valid.has(id)) ids.push(id);
      else moveLinkedLayers.delete(id);
    }
    return ids;
  }

  function setMoveLinkedLayerIds(layerIds: readonly LayerId[]): void {
    moveLinkedLayers.clear();
    const valid = new Set(currentDoc.layers.map((layer) => layer.id));
    for (const id of layerIds) {
      if (valid.has(id)) moveLinkedLayers.add(id);
    }
  }

  function clearStackItemTransforms(): void {
    for (const record of nodes.values()) {
      if (record.kind !== "stack") continue;
      for (const itemEl of record.items.values()) {
        itemEl.style.transform = "";
      }
    }
  }

  function findScrollableAncestor(stackEl: HTMLElement): HTMLElement | null {
    let cursor = stackEl.parentElement;
    while (cursor && cursor !== container) {
      if (
        cursor.classList.contains("nl-pipe-body") ||
        cursor.classList.contains("nl-pane-body")
      ) {
        return cursor;
      }
      cursor = cursor.parentElement;
    }
    return null;
  }

  function collectCameraSpaceStackIds(doc: LayoutDoc): Set<NodeId> {
    const ids = new Set<NodeId>();
    const visit = (nodeId: NodeId): void => {
      if (ids.has(nodeId)) return;
      const node = doc.nodes[nodeId];
      if (!node || node.kind !== "stack") return;
      ids.add(nodeId);
      for (const item of node.items) visit(item.nodeId);
    };
    for (const layer of doc.layers) {
      if (!layer.detached) visit(layer.rootId);
    }
    return ids;
  }

  function resolveRootStripPosition(doc: LayoutDoc, rootId: NodeId | undefined): StripPosition {
    if (!rootId) return "bottom";
    const visited = new Set<NodeId>();
    const visit = (nodeId: NodeId): StripPosition | null => {
      if (visited.has(nodeId)) return null;
      visited.add(nodeId);
      const node = doc.nodes[nodeId];
      if (!node) return null;
      if (node.kind === "pipe") return resolvePipeTraits(doc, node.id).stripPosition;
      if (node.kind !== "stack") return null;
      const ordered: StackNode["items"][number][] = [];
      if (node.activeItemId) {
        const activeItem = node.items.find((item) => item.id === node.activeItemId);
        if (activeItem) ordered.push(activeItem);
      }
      for (let i = node.items.length - 1; i >= 0; i -= 1) {
        const item = node.items[i]!;
        if (item.id !== node.activeItemId && isStackItemInteractive(item)) ordered.push(item);
      }
      for (let i = node.items.length - 1; i >= 0; i -= 1) {
        const item = node.items[i]!;
        if (item.id !== node.activeItemId && !isStackItemInteractive(item) && isStackItemVisible(item)) {
          ordered.push(item);
        }
      }
      for (let i = node.items.length - 1; i >= 0; i -= 1) {
        const item = node.items[i]!;
        if (!ordered.includes(item)) ordered.push(item);
      }
      for (const item of ordered) {
        const found = visit(item.nodeId);
        if (found) return found;
      }
      return null;
    };
    return visit(rootId) ?? "bottom";
  }

  function syncNestedStackScrollers(): void {
    const nextByScroller = new Map<HTMLElement, Set<HTMLElement>>();
    const cameraSpaceStackIds = collectCameraSpaceStackIds(currentDoc);

    for (const record of nodes.values()) {
      if (record.kind !== "stack") continue;
      if (cameraSpaceStackIds.has(record.id)) continue;
      const scroller = findScrollableAncestor(record.el);
      for (const itemEl of record.items.values()) {
        if (
          presentation !== "document" &&
          scroller !== null &&
          itemEl.dataset.stackFollow === "false"
        ) {
          let set = nextByScroller.get(scroller);
          if (!set) {
            set = new Set();
            nextByScroller.set(scroller, set);
          }
          set.add(itemEl);
        } else {
          itemEl.style.transform = "";
        }
      }
    }

    for (const [scroller, entry] of nestedPinnedScrollers) {
      if (nextByScroller.has(scroller)) continue;
      scroller.removeEventListener("scroll", entry.onScroll);
      nestedPinnedScrollers.delete(scroller);
    }

    for (const [scroller, items] of nextByScroller) {
      let entry = nestedPinnedScrollers.get(scroller);
      if (!entry) {
        const onScroll = (): void => {
          const current = nestedPinnedScrollers.get(scroller);
          if (!current || destroyed || presentation === "document") return;
          const sx = scroller.scrollLeft;
          const sy = scroller.scrollTop;
          for (const itemEl of current.items) {
            setTranslate(itemEl, sx, sy);
          }
        };
        entry = { items, onScroll };
        nestedPinnedScrollers.set(scroller, entry);
        scroller.addEventListener("scroll", onScroll, { passive: true });
      } else {
        entry.items = items;
      }
      const sx = scroller.scrollLeft;
      const sy = scroller.scrollTop;
      for (const itemEl of items) {
        setTranslate(itemEl, sx, sy);
      }
    }
  }

  function syncCameraStackPinned(
    stackNode: StackNode,
    originX: number,
    originY: number,
    ancestorPinned: boolean,
    visited: Set<NodeId>,
  ): void {
    if (visited.has(stackNode.id)) return;
    visited.add(stackNode.id);
    const stackRecord = nodes.get(stackNode.id);
    if (!stackRecord || stackRecord.kind !== "stack") return;
    for (const item of stackNode.items) {
      const itemEl = stackRecord.items.get(item.id);
      const itemPinned = !ancestorPinned && itemEl?.dataset.stackFollow === "false";
      if (itemEl) {
        if (itemPinned) {
          setTranslate(itemEl, canvasCamera.x - originX, canvasCamera.y - originY);
        } else {
          itemEl.style.transform = "";
        }
      }
      const childNode = currentDoc.nodes[item.nodeId];
      if (childNode && childNode.kind === "stack") {
        const itemWorld = resolveStackItemWorld(item);
        const nextOriginX = originX + itemWorld.x;
        const nextOriginY = originY + itemWorld.y;
        syncCameraStackPinned(
          childNode,
          nextOriginX,
          nextOriginY,
          ancestorPinned || itemPinned,
          visited,
        );
      }
    }
  }

  /**
   * Synchronize layer screen positions for maximized windows, camera-pinned
   * (`follow: false`) layers, top-level (and nested) stack pinned items and
   * active move-elements world previews.
   */
  function syncPinnedLayers(): void {
    if (presentation === "document") {
      clearStackItemTransforms();
      return;
    }
    const viewport = canvasViewport();
    for (const layer of currentDoc.layers) {
      if (layer.detached) continue;
      const record = layers.get(layer.id);
      if (!record) continue;
      const rootNode = currentDoc.nodes[layer.rootId];
      const rootStackNode = rootNode?.kind === "stack" ? rootNode : undefined;
      if (isLayerWindowMaximized(layer)) {
        record.el.style.left = px(canvasCamera.x);
        record.el.style.top = px(canvasCamera.y);
        record.el.style.width = px(viewport.width);
        record.el.style.height = px(viewport.height);
        record.track.style.width = px(viewport.width);
        record.track.style.height = px(viewport.height);
        if (rootStackNode) {
          syncCameraStackPinned(rootStackNode, canvasCamera.x, canvasCamera.y, true, new Set());
        }
        continue;
      }
      const hasPreview =
        layerWorldPreviews !== null &&
        Object.prototype.hasOwnProperty.call(layerWorldPreviews, layer.id);
      const layerFollow = resolveLayerFollow(layer);
      const groupWorld = hasPreview
        ? layerWorldPreviews![layer.id]!
        : resolveLayerWorld(layer);
      if (!layerFollow) {
        record.el.style.left = px(canvasCamera.x + groupWorld.x);
        record.el.style.top = px(canvasCamera.y + groupWorld.y);
        if (rootStackNode) {
          syncCameraStackPinned(
            rootStackNode,
            canvasCamera.x + groupWorld.x,
            canvasCamera.y + groupWorld.y,
            true,
            new Set(),
          );
        }
      } else if (hasPreview) {
        record.el.style.left = px(groupWorld.x);
        record.el.style.top = px(groupWorld.y);
        if (rootStackNode) {
          syncCameraStackPinned(rootStackNode, groupWorld.x, groupWorld.y, false, new Set());
        }
      } else {
        const frame = geometry.layerById.get(layer.id)?.frame;
        if (frame) {
          record.el.style.left = px(frame.x);
          record.el.style.top = px(frame.y);
        }
        if (rootStackNode) {
          const originX = frame?.x ?? groupWorld.x;
          const originY = frame?.y ?? groupWorld.y;
          syncCameraStackPinned(rootStackNode, originX, originY, false, new Set());
        }
      }
    }
  }

  function previewLayerWorlds(
    previews: Readonly<Record<LayerId, LayerWorld>> | null,
  ): void {
    layerWorldPreviews = previews;
    syncPinnedLayers();
  }

  function writeCanvasTransform(): void {
    if (!canvasSlot) return;
    if (presentation === "document") {
      canvasSlot.style.transform = "none";
      clearStackItemTransforms();
      return;
    }
    setTranslate(canvasSlot, -canvasCamera.x, -canvasCamera.y);
    syncPinnedLayers();
  }

  const moveController = createMoveController({
    getDoc: () => currentDoc,
    getCamera: () => ({ x: canvasCamera.x, y: canvasCamera.y }),
    setCamera: (camera) => setCanvasCameraImmediate(camera),
    getCanvasBounds: () => geometry.canvasBounds,
    getViewport: () => canvasViewport(),
    emitBatch: emitCommandBatch,
    previewLayerWorlds,
  });

  function cancelCanvasCameraAnimation(): void {
    if (canvasCameraAnimFrame !== 0) {
      win.cancelAnimationFrame?.(canvasCameraAnimFrame);
      canvasCameraAnimFrame = 0;
    }
    canvasCameraAnim = null;
  }

  function setCanvasCameraImmediate(camera: CanvasCamera): void {
    cancelCanvasCameraAnimation();
    canvasCamera = clampCanvasCameraToGeometry(camera);
    writeCanvasTransform();
  }

  function applyCanvasCameraTarget(target: CanvasCamera, animate: boolean): void {
    const clamped = clampCanvasCameraToGeometry(target);
    const current = { x: canvasCamera.x, y: canvasCamera.y };
    if (!animate || (Math.abs(clamped.x - current.x) <= 0.5 && Math.abs(clamped.y - current.y) <= 0.5)) {
      setCanvasCameraImmediate(clamped);
      return;
    }
    const config = currentCameraOptions();
    if (
      !config.enabled ||
      config.duration <= 0 ||
      container.dataset.cameraMotion === "off" ||
      typeof win.requestAnimationFrame !== "function"
    ) {
      setCanvasCameraImmediate(clamped);
      return;
    }
    cancelCanvasCameraAnimation();
    const easing = parseCssEasing(config.easing);
    const clock = (): number =>
      typeof win.performance?.now === "function" ? win.performance.now() : Date.now();
    canvasCameraAnim = {
      from: current,
      to: clamped,
      duration: config.duration,
      startedAt: clock(),
      easing,
    };
    const tick = (frameTime: number): void => {
      canvasCameraAnimFrame = 0;
      const anim = canvasCameraAnim;
      if (destroyed || presentation === "document" || !anim) {
        canvasCameraAnim = null;
        return;
      }
      const elapsed = Math.max(0, frameTime - anim.startedAt);
      const progress = Math.min(1, elapsed / anim.duration);
      const eased = anim.easing(progress);
      canvasCamera = {
        x: anim.from.x + (anim.to.x - anim.from.x) * eased,
        y: anim.from.y + (anim.to.y - anim.from.y) * eased,
      };
      writeCanvasTransform();
      if (progress < 1) {
        canvasCameraAnimFrame = win.requestAnimationFrame(tick);
      } else {
        canvasCamera = { x: anim.to.x, y: anim.to.y };
        canvasCameraAnim = null;
        writeCanvasTransform();
      }
    };
    canvasCameraAnimFrame = win.requestAnimationFrame(tick);
  }

  function fitCanvasCamera(animate: boolean): void {
    const bounds = geometry.canvasBounds;
    if (!bounds) {
      applyCanvasCameraTarget({ x: 0, y: 0 }, animate);
      return;
    }
    const target = canvasCameraForRect(
      {
        x: bounds.left,
        y: bounds.top,
        width: Math.max(0, bounds.right - bounds.left),
        height: Math.max(0, bounds.bottom - bounds.top),
      },
      canvasViewport(),
      bounds,
    );
    applyCanvasCameraTarget(target, animate);
  }

  function revealCanvasLayer(layerId: LayerId, animate: boolean): void {
    const layer = currentDoc.layers.find((item) => item.id === layerId);
    if (!layer || !isLayerLive(layer)) return;
    const viewport = canvasViewport();
    const frame = canvasFrameForLayer(layer, viewport.width, viewport.height);
    if (frame.width <= 0 || frame.height <= 0) return;
    const view = canvasCamera;
    const inside =
      frame.x >= view.x - 0.5 &&
      frame.y >= view.y - 0.5 &&
      frame.x + frame.width <= view.x + viewport.width + 0.5 &&
      frame.y + frame.height <= view.y + viewport.height + 0.5;
    if (inside) return;
    const target = canvasCameraForRect(frame, viewport, geometry.canvasBounds);
    applyCanvasCameraTarget(target, animate);
  }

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
        const expandedLayer = layerOfNode(currentDoc, expandedPipeId);
        if (!expandedLayer || !isLayerLive(expandedLayer)) {
          let fallback: NodeId | null = null;
          for (const ancestor of expandedFallbackChain) {
            const layer = layerOfNode(currentDoc, ancestor);
            if (currentDoc.nodes[ancestor] && layer && isLayerLive(layer)) {
              fallback = ancestor;
              break;
            }
          }
          expandedPipeId = fallback;
        }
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
    cancelCanvasCameraAnimation();
    canvasCamera = clampCanvasCameraToGeometry(canvasCamera);
    writeCanvasTransform();
    if (expandedPipeId) container.dataset.expandedPipe = expandedPipeId;
    else delete container.dataset.expandedPipe;
    container.classList.toggle("is-expanded", Boolean(expandedPipeId));
    const activeLayerRecord = activeLayer(currentDoc);
    const active =
      activeLayerRecord &&
      isLayerLive(activeLayerRecord) &&
      isLayerInteractive(activeLayerRecord)
        ? activeLayerRecord
        : null;
    const rootStripLayer = active ?? activeLayerRecord;
    const rootStripPosition = resolveRootStripPosition(currentDoc, rootStripLayer?.rootId);
    container.dataset.rootStripPosition = rootStripPosition;
    const liveLayers = new Set<LayerId>();
    const orderedLayerEls: HTMLElement[] = [];

    for (const [index, layer] of currentDoc.layers.entries()) {
      if (layer.detached) continue; // lives in a pop-out surface
      const layerGeometry = geometry.layerById.get(layer.id);
      if (!layerGeometry) continue;
      liveLayers.add(layer.id);
      const record = ensureLayer(layer);
      applyLayer(record, layer, layerGeometry.root, active?.id === layer.id, index);
      renderNode(layerGeometry.root, { x: 0, y: 0, kind: "layer" }, record.track, layer);
      orderedLayerEls.push(record.el);
    }
    syncPinnedLayers();

    for (const [id, record] of nodes) {
      if (rendered.has(id)) continue;
      disposeRecord(record);
      nodes.delete(id);
    }
    rendered.clear();
    syncNestedStackScrollers();
    for (const [id, record] of layers) {
      if (liveLayers.has(id)) continue;
      record.el.remove();
      layers.delete(id);
    }
    // Keep layer DOM order identical to doc.layers order after move-layer.
    // Only touch nodes when their relative order actually differs: moving an
    // already-ordered layer (e.g. on every preview render) would release
    // pointer capture held by a splitter/drag inside it.
    const actualLayerEls = Array.from(canvasSlot.children).filter(
      (child): child is HTMLElement =>
        child instanceof HTMLElement && child.classList.contains("nl-layer"),
    );
    if (
      actualLayerEls.length === orderedLayerEls.length &&
      actualLayerEls.some((el, index) => el !== orderedLayerEls[index])
    ) {
      for (let index = 0; index < orderedLayerEls.length; index += 1) {
        const layerEl = orderedLayerEls[index]!;
        const from = actualLayerEls.indexOf(layerEl);
        if (from === index) continue;
        const reference = actualLayerEls[index] ?? null;
        canvasSlot.insertBefore(layerEl, reference);
        actualLayerEls.splice(from, 1);
        actualLayerEls.splice(index, 0, layerEl);
      }
    }

    // Fill overlay: render the target subtree again with synthetic viewport
    // geometry while hiding the rest of the layout via CSS. The target element
    // keeps its DOM position (no reparenting). Only ancestors are neutralized;
    // the target itself keeps normal clipping/scroll so its content cannot
    // bleed outside the layout root.
    const fillTargetUsable = (id: NodeId): boolean => {
      if (!currentDoc.nodes[id]) return false;
      const layer = layerOfNode(currentDoc, id);
      if (!layer || !isLayerLive(layer)) return false;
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

    const activePane = active ? (active.activePaneId ?? null) : null;
    if (activePane) ensurePaneActive(activePane);
    for (const record of nodes.values()) {
      if (record.kind !== "pane") continue;
      const isActive = activePane === record.id;
      const activeClass = isActive && !embedded;
      if (record.el.classList.contains("is-active") !== activeClass) {
        record.el.classList.toggle("is-active", activeClass);
      }
      if (isActive) record.el.dataset.paneActive = "true";
      else delete record.el.dataset.paneActive;
      const tabIndex = isActive ? 0 : -1;
      if (record.el.tabIndex !== tabIndex) record.el.tabIndex = tabIndex;
    }
    for (const record of nodes.values()) {
      if (record.kind === "pipe") syncStrip(record);
    }
    interactions && interactions.syncAfterRender();
    if (cameraCenterMode === "continuous" && !suppressContinuousCenter) {
      // Keep the active pane centered after layout/viewport/focus changes.
      // Manual wheel scrolling is still allowed; the next change re-centers.
      const activeCenter = active ? active.activePaneId : null;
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
    const layerEl = el("div", {
      className: embedded ? "nl-settings-layer" : "nl-layer",
      attrs: embedded ? {} : { "data-layer-id": layer.id },
    });
    const track = el("div", { className: "nl-layer-track" });
    layerEl.appendChild(track);
    // Window-layer resize handles stay mounted (CSS shows them only for
    // normal-state window layers). `e | s | se` cover the frame edges.
    if (!embedded) {
      for (const direction of ["e", "s", "se"] as const) {
        layerEl.appendChild(
          el("div", {
            className: "nl-window-resize",
            attrs: {
              "data-window-resize": direction,
              "data-nl-part": "window-resize",
              "aria-hidden": "true",
            },
          }),
        );
      }
    }
    canvasSlot.appendChild(layerEl);
    record = { id: layer.id, el: layerEl, track, flowAxis: "x" };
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
    const visible = isLayerVisible(layer);
    const layerWindow = resolveLayerWindow(layer);
    const minimized = isLayerWindowMinimized(layer);
    const activeVisible = isActive && visible && !minimized;
    record.el.style.zIndex = String(Math.max(0, depth) + 1);
    record.flowAxis = root.flowAxis ?? "x";
    record.el.dataset.flow = record.flowAxis;
    const frame = geometry.layerById.get(layer.id)?.frame;
    if (frame) {
      record.el.style.left = px(frame.x);
      record.el.style.top = px(frame.y);
      record.el.style.width = px(frame.width);
      record.el.style.height = px(frame.height);
    }
    const opacity = resolveLayerOpacity(layer);
    record.el.style.opacity = String(opacity);
    record.el.dataset.layerOpacity = String(opacity);
    record.el.dataset.layerPointerEvents = resolveLayerPointerEvents(layer);
    const follow = resolveLayerFollow(layer);
    record.el.dataset.layerFollow = follow ? "true" : "false";
    record.el.classList.toggle("is-layer-pinned", !follow);
    const world = resolveLayerWorld(layer);
    if (world.x !== 0) record.el.dataset.layerWorldX = String(world.x);
    else delete record.el.dataset.layerWorldX;
    if (world.y !== 0) record.el.dataset.layerWorldY = String(world.y);
    else delete record.el.dataset.layerWorldY;
    if (layer.name !== undefined) {
      record.el.dataset.layerName = layer.name;
      record.el.setAttribute("aria-label", layer.name);
    } else {
      delete record.el.dataset.layerName;
      record.el.removeAttribute("aria-label");
    }
    if (layerWindow) {
      record.el.classList.add("is-window");
      record.el.dataset.layerWindow = "true";
      record.el.dataset.windowState = layerWindow.state ?? "normal";
    } else {
      record.el.classList.remove("is-window");
      delete record.el.dataset.layerWindow;
      delete record.el.dataset.windowState;
    }
    record.el.classList.toggle("is-layer-minimized", minimized);
    if (minimized) record.el.dataset.layerMinimized = "true";
    else delete record.el.dataset.layerMinimized;
    const isGroup = root.kind === "stack";
    record.el.classList.toggle("is-layer-group", isGroup);
    if (isGroup) record.el.dataset.layerGroup = "true";
    else delete record.el.dataset.layerGroup;
    record.el.classList.toggle("is-active", activeVisible && !embedded);
    record.el.classList.toggle("is-layer-hidden", !visible);
    if (visible) delete record.el.dataset.layerHidden;
    else record.el.dataset.layerHidden = "true";
    record.el.toggleAttribute("inert", !activeVisible);
    record.el.setAttribute("aria-hidden", activeVisible ? "false" : "true");
    // Layers use their geometry frame; each pipe scrolls inside its own
    // `.nl-pipe-body`, leaving its strip outside the scroller.
    const trackWidth = frame?.width ?? geometry.options.viewportWidth;
    const trackHeight = frame?.height ?? geometry.options.viewportHeight;
    record.track.style.width = px(trackWidth);
    record.track.style.height = px(trackHeight);
  }

  function renderNode(
    box: NodeBox,
    parent: { x: number; y: number; kind: "layer" | "pipe" | "stack" | "pane" },
    parentTrack: HTMLElement,
    layer: Layer,
    boxMap: ReadonlyMap<NodeId, NodeBox> = geometry.byId,
  ): void {
    if (box.kind === "pipe") renderPipe(box, parent, parentTrack, layer, boxMap);
    else if (box.kind === "stack") renderStack(box, parent, parentTrack, layer, boxMap);
    else renderPane(box, parent, parentTrack, layer, boxMap);
  }

  function createStackRecord(id: NodeId): StackRecord {
    const stackEl = el("div", {
      className: "nl-stack",
      attrs: { "data-node-id": id, "data-nl-part": "stack", role: "group" },
    });
    return {
      kind: "stack",
      id,
      el: stackEl,
      items: new Map(),
      x: Number.NaN,
      y: Number.NaN,
      width: -1,
      height: -1,
    };
  }

  function renderStack(
    box: NodeBox,
    parent: { x: number; y: number; kind: "layer" | "pipe" | "stack" | "pane" },
    parentTrack: HTMLElement,
    layer: Layer,
    boxMap: ReadonlyMap<NodeId, NodeBox> = geometry.byId,
  ): void {
    const node = currentDoc.nodes[box.id];
    if (!node || node.kind !== "stack") return;
    rendered.add(box.id);
    let record = nodes.get(box.id);
    if (!record || record.kind !== "stack") {
      record = createStackRecord(box.id);
      nodes.set(box.id, record);
    }
    if (record.el.parentElement !== parentTrack) parentTrack.appendChild(record.el);
    if (parent.kind === "pane") record.el.dataset.stackOverlay = "true";
    else delete record.el.dataset.stackOverlay;

    const stackItems = box.stackItems ?? [];
    if (box.hidden) {
      record.el.classList.add("is-tab-hidden");
      for (const item of stackItems) {
        const itemEl = record.items.get(item.id);
        const childBox = boxMap.get(item.nodeId);
        if (itemEl && childBox) {
          renderNode(
            childBox,
            { x: item.frame.x, y: item.frame.y, kind: "layer" },
            itemEl,
            layer,
            boxMap,
          );
        }
      }
      return;
    }
    if (record.el.classList.contains("is-tab-hidden")) {
      record.el.classList.remove("is-tab-hidden");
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

    const activeItemIds = new Set<LayerId>();
    const orderedItemEls: HTMLElement[] = [];

    for (const item of stackItems) {
      activeItemIds.add(item.id);
      let itemEl = record.items.get(item.id);
      if (!itemEl) {
        itemEl = el("div", {
          className: "nl-stack-item",
          attrs: {
            "data-stack-item-id": item.id,
            "data-nl-part": "stack-item",
          },
        });
        record.items.set(item.id, itemEl);
        record.el.appendChild(itemEl);
      } else if (itemEl.parentElement !== record.el) {
        record.el.appendChild(itemEl);
      }

      itemEl.dataset.stackItemId = item.id;
      itemEl.dataset.stackFollow = item.follow ? "true" : "false";
      itemEl.classList.toggle("is-layer-pinned", !item.follow);
      itemEl.style.left = px(item.frame.x - box.x);
      itemEl.style.top = px(item.frame.y - box.y);
      itemEl.style.width = px(item.frame.width);
      itemEl.style.height = px(item.frame.height);
      itemEl.style.zIndex = String(item.zIndex + 1);
      itemEl.style.opacity = String(item.opacity);
      itemEl.dataset.layerPointerEvents = item.pointerEvents;

      const hidden = !item.visible;
      itemEl.classList.toggle("is-layer-hidden", hidden);
      if (hidden) itemEl.dataset.layerHidden = "true";
      else delete itemEl.dataset.layerHidden;

      const minimized = item.window?.state === "minimized";
      if (item.window) {
        itemEl.classList.add("is-window");
        itemEl.dataset.layerWindow = "true";
        itemEl.dataset.windowState = item.window.state ?? "normal";
      } else {
        itemEl.classList.remove("is-window");
        delete itemEl.dataset.layerWindow;
        delete itemEl.dataset.windowState;
      }
      itemEl.classList.toggle("is-layer-minimized", minimized);
      if (minimized) itemEl.dataset.layerMinimized = "true";
      else delete itemEl.dataset.layerMinimized;

      const interactive = item.visible && !minimized && item.pointerEvents !== "none";
      itemEl.inert = !interactive;
      itemEl.toggleAttribute("inert", !interactive);
      itemEl.setAttribute("aria-hidden", interactive ? "false" : "true");

      orderedItemEls.push(itemEl);

      const childBox = boxMap.get(item.nodeId);
      if (childBox) {
        renderNode(
          childBox,
          { x: item.frame.x, y: item.frame.y, kind: "layer" },
          itemEl,
          layer,
          boxMap,
        );
      }
    }

    for (const [itemId, existingEl] of record.items) {
      if (activeItemIds.has(itemId)) continue;
      existingEl.remove();
      record.items.delete(itemId);
    }

    const actualItemEls = Array.from(record.el.children).filter(
      (child): child is HTMLElement =>
        Boolean((child as HTMLElement).classList?.contains("nl-stack-item")),
    );
    if (
      actualItemEls.length === orderedItemEls.length &&
      actualItemEls.some((el, index) => el !== orderedItemEls[index])
    ) {
      for (let index = 0; index < orderedItemEls.length; index += 1) {
        const itemEl = orderedItemEls[index]!;
        const from = actualItemEls.indexOf(itemEl);
        if (from === index) continue;
        const reference = actualItemEls[index] ?? null;
        record.el.insertBefore(itemEl, reference);
        actualItemEls.splice(from, 1);
        actualItemEls.splice(index, 0, itemEl);
      }
    }
  }

  function renderPipe(
    box: NodeBox,
    parent: { x: number; y: number; kind: "layer" | "pipe" | "stack" | "pane" },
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
    const embeddedSettingsRoot =
      embedded && embeddedSettings !== undefined && isRoot && box.id === "_settings";
    record.el.classList.toggle("is-root", isRoot && !embeddedSettingsRoot);
    if (embeddedSettingsRoot) {
      record.el.classList.add("nl-pipe-settings-pipe");
      record.el.dataset.settingsEmbed = "pipe";
      record.el.dataset.protected = "true";
      record.el.dataset.flowMode = resolvePipeTraits(currentDoc, box.id).flow;
    }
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
    const ungroupable = resolvePipeUngroupable(node);
    record.el.classList.toggle("is-non-ungroupable", !ungroupable);
    if (!ungroupable) record.el.dataset.ungroupable = "false";
    else delete record.el.dataset.ungroupable;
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
    pipeSettings?.renderPanel(record);

    for (const childId of box.childIds) {
      const child = boxMap.get(childId);
      if (child) renderNode(child, { x: box.inner.x, y: box.inner.y, kind: "pipe" }, record.track, layer, boxMap);
    }
    if (embeddedSettingsRoot) {
      // Keep settings pane DOM order aligned with the protected LayoutDoc order.
      const ordered: HTMLElement[] = [];
      for (const childId of box.childIds) {
        const childRecord = nodes.get(childId);
        if (childRecord) ordered.push(childRecord.el);
      }
      const actual = Array.from(record.track.children).filter(
        (child): child is HTMLElement =>
          child instanceof HTMLElement &&
          (child.classList.contains("nl-pane") || child.classList.contains("nl-pipe")),
      );
      if (
        ordered.length === actual.length &&
        ordered.some((element, index) => element !== actual[index])
      ) {
        for (let index = 0; index < ordered.length; index += 1) {
          const element = ordered[index]!;
          const from = actual.indexOf(element);
          if (from === index) continue;
          const reference = actual[index] ?? null;
          record.track.insertBefore(element, reference);
          actual.splice(from, 1);
          actual.splice(index, 0, element);
        }
      }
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
      crossSplitters: new Map(),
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
   * The strip lists the special pinned settings tab (pipeName, not closable)
   * plus this pipe's child tabs. Layout: `[scrolling tab track][pinned +]`;
   * the settings tab is sticky at the start of the tab track.
   */
  const singleTabsContext: SingleTabsContext = {
    doc: () => currentDoc,
    t,
    get renderStripChip() {
      return mountOptions.renderStripChip;
    },
    i18nRevision,
    settingsDomId,
    instanceId,
    get singleBarGroupSeq() {
      return singleBarGroupSeq;
    },
    set singleBarGroupSeq(value) {
      singleBarGroupSeq = value;
    },
    collapsed: singleTabsCollapsed,
    pendingToggle: () => pendingSingleTabsToggle,
    clearPendingToggle: () => {
      pendingSingleTabsToggle = null;
    },
    scheduleReveal,
    scheduleStripOverflow: (pipeId) => scheduleStripOverflow(pipeId),
    activeElement: () => doc.activeElement,
  };

  function syncStrip(record: PipeRecord): void {
    if (!record.strip) return;
    const pipe = currentDoc.nodes[record.id];
    if (!pipe || pipe.kind !== "pipe") return;
    const layer = layerOfNode(currentDoc, record.id);
    const activePane = layer?.activePaneId ?? null;
    const settingsOpen = pipeSettings ? pipeSettings.isOpen(record.id) : false;
    const embeddedSettingsRoot =
      embedded && embeddedSettings !== undefined && record.id === "_settings";
    const stripPosition = resolvePipeTraits(currentDoc, record.id).stripPosition;
    const embeddedFlow = resolvePipeTraits(currentDoc, record.id).flow;
    const singleBarRoot =
      !embeddedSettingsRoot &&
      resolveSingleTabsBar(currentDoc, record.id) &&
      isRootPipe(currentDoc, record.id);
    if (singleBarRoot && layer) {
      syncSingleTabsBarState(singleTabsContext, record, pipe, activePane, settingsOpen);
      return;
    }
    if (embeddedSettingsRoot) {
      const tabsMode = embeddedFlow === "tabs";
      record.strip.setAttribute("role", tabsMode ? "tablist" : "navigation");
      if (tabsMode) {
        record.strip.setAttribute(
          "aria-orientation",
          stripAxis(stripPosition) === "y" ? "vertical" : "horizontal",
        );
      } else {
        record.strip.removeAttribute("aria-orientation");
      }
      record.strip.setAttribute("aria-label", t("dom.settings.tabsAriaLabel"));
    } else {
      record.strip.setAttribute("role", "navigation");
      record.strip.setAttribute(
        "aria-label",
        t("dom.strip.ariaLabel", { label: pipe.label ?? record.id }),
      );
    }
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
    const key = `${pipe.label ?? ""}|${pipe.color ?? ""}|${stripPosition}|${embeddedFlow}|${entries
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
          if (embeddedSettingsRoot) {
            const tabsMode = resolvePipeTraits(currentDoc, record.id).flow === "tabs";
            const tabId = tab.dataset.settingsEmbedTab ?? "";
            tab.removeAttribute("aria-current");
            if (tabsMode) {
              tab.setAttribute("role", "tab");
              tab.setAttribute("aria-selected", active ? "true" : "false");
              tab.tabIndex = active ? 0 : -1;
              if (embeddedSettings) {
                tab.setAttribute("aria-controls", embeddedSettings.panelDomId(tabId));
              }
            } else {
              tab.removeAttribute("role");
              tab.removeAttribute("aria-selected");
              tab.removeAttribute("tabindex");
              if (active) tab.setAttribute("aria-current", "true");
              if (embeddedSettings) {
                tab.setAttribute("aria-controls", embeddedSettings.panelDomId(tabId));
              }
            }
            continue;
          }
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
    if (embeddedSettingsRoot) {
      const tabsMode = embeddedFlow === "tabs";
      for (const entry of entries) {
        const tabId = entry.childId.startsWith("_settings:")
          ? entry.childId.slice("_settings:".length)
          : entry.childId;
        const chip = el("button", {
          className:
            "nl-pipe-strip-tab nl-settings-embed-tab" +
            (entry.active ? " is-active" : ""),
          attrs: {
            type: "button",
            ...(embeddedSettings
              ? {
                  id: embeddedSettings.tabDomId(tabId),
                  "aria-controls": embeddedSettings.panelDomId(tabId),
                }
              : {}),
            ...(tabsMode
              ? {
                  role: "tab",
                  "aria-selected": entry.active ? "true" : "false",
                  tabindex: entry.active ? "0" : "-1",
                }
              : entry.active
                ? { "aria-current": "true" }
                : {}),
            "data-settings-embed-tab": tabId,
            "data-protected": "true",
            "data-child-id": entry.childId,
            "data-child-kind": entry.kind,
            "data-pipe-id": record.id,
            title: entry.title,
          },
        });
        chip.appendChild(el("span", { className: "nl-pipe-strip-tab-text", text: entry.title }));
        tabs.appendChild(chip);
      }
      record.strip.append(tabs);
      if (embeddedSettings?.stripActions) {
        const cleanup = embeddedSettings.stripActions(record.strip, {
          pipe,
          targetPipeId: embeddedSettings.targetPipeId,
        });
        if (typeof cleanup === "function") record.stripCleanups.push(cleanup);
      }
    } else {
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
        renderStripChipContent(mountOptions.renderStripChip, record.stripCleanups, childNode, {
          chip: tab,
          pipeId: record.id,
          title: entry.title,
          active: entry.active,
        });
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
    }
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
    const resizeMode = box.resizeMode ?? resolveResizeMode(currentDoc, record.id);
    const wanted = new Map<
      NodeId,
      {
        trailing: boolean;
        mode: "push" | "split";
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
      for (const handle of record.crossSplitters.values()) handle.remove();
      record.crossSplitters.clear();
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
        // tab) gets a trailing edge. It always resizes in push mode: there
        // is no next sibling to pair with, so it never toggles resizeMode.
        wanted.set(child.id, {
          trailing: true,
          mode: "push",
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
    const embeddedSettingsRoot =
      embedded && embeddedSettings !== undefined && record.id === "_settings";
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
      if (embeddedSettingsRoot) {
        const tabId = childId.startsWith("_settings:")
          ? childId.slice("_settings:".length)
          : childId;
        handle.classList.add("nl-settings-splitter");
        handle.dataset.settingsSplitter = tabId;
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
          : placement.mode === "split"
            ? "dom.splitter.tooltip.split"
            : "dom.splitter.tooltip.push",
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

    // Cross-axis trailing edges resize a child's own `crossSize` (bottom edge
    // for x-flow, right edge for y-flow). Every direct child of the root gets
    // one consistently — whether it is the only child or one of several, and
    // even while full-span so dragging inward can shrink it. Nested children
    // only get one once they are smaller than the parent cross extent (full
    // span nested children are resized by corner drags; their pipe wrappers
    // already own the outer edge). This also survives group → ungroup: panes
    // promoted back to the root regain the same edge as a fresh root pane.
    const crossAxis = axis === "x" ? "y" : "x";
    const parentCross = axis === "x" ? inner.height : inner.width;
    const rootChildren = isRootPipe(currentDoc, record.id);
    const wantedCross = new Map<
      NodeId,
      { boundary: number; crossStart: number; crossSize: number }
    >();
    for (const child of visibleChildren) {
      const childCross = axis === "x" ? child.height : child.width;
      if (!rootChildren && childCross >= parentCross - 0.5) continue;
      wantedCross.set(child.id, {
        boundary:
          axis === "x"
            ? child.y - inner.y + child.height
            : child.x - inner.x + child.width,
        crossStart: axis === "x" ? child.x - inner.x : child.y - inner.y,
        crossSize: axis === "x" ? child.width : child.height,
      });
    }
    if (embeddedSettingsRoot) {
      for (const handle of record.crossSplitters.values()) handle.remove();
      record.crossSplitters.clear();
      return;
    }
    for (const [id, handle] of record.crossSplitters) {
      if (wantedCross.has(id)) continue;
      handle.remove();
      record.crossSplitters.delete(id);
    }
    for (const [childId, placement] of wantedCross) {
      let handle = record.crossSplitters.get(childId);
      if (!handle) {
        handle = el("div", {
          className: "nl-splitter nl-splitter-cross",
          attrs: {
            "data-node-id": childId,
            "data-resize-field": "crossSize",
            role: "separator",
            tabindex: "0",
          },
        });
        record.track.appendChild(handle);
        record.crossSplitters.set(childId, handle);
      }
      handle.dataset.axis = crossAxis;
      handle.dataset.resizeMode = "push";
      delete handle.dataset.trailing;
      handle.setAttribute("role", "separator");
      handle.setAttribute("aria-orientation", crossAxis === "y" ? "horizontal" : "vertical");
      handle.tabIndex = 0;
      const node = currentDoc.nodes[childId];
      const childBox = boxMap.get(childId);
      if (node && childBox) {
        const currentExtent = crossAxis === "x" ? childBox.width : childBox.height;
        const limits = nodeSizeLimits(node, crossAxis, boundsForA11y);
        const max = Math.min(limits.max, parentCross);
        handle.setAttribute("aria-valuemin", String(Math.round(limits.min)));
        handle.setAttribute("aria-valuemax", String(Math.round(max)));
        handle.setAttribute("aria-valuenow", String(Math.round(currentExtent)));
        handle.setAttribute("aria-valuetext", `${Math.round(currentExtent)}px`);
      }
      const crossTitle = t("dom.splitter.tooltip.crossSize");
      handle.title = crossTitle;
      handle.setAttribute("aria-label", crossTitle);
      if (crossAxis === "y") {
        handle.style.left = px(placement.crossStart);
        handle.style.top = px(placement.boundary);
        handle.style.width = px(placement.crossSize);
        handle.style.height = "";
        handle.style.transform = "translateY(-50%)";
      } else {
        handle.style.left = px(placement.boundary);
        handle.style.top = px(placement.crossStart);
        handle.style.width = "";
        handle.style.height = px(placement.crossSize);
        handle.style.transform = "translateX(-50%)";
      }
    }
  }

  function paneLayerChromeKey(paneId: NodeId): string {
    const layer = layerOfNode(currentDoc, paneId);
    const win = layer ? resolveLayerWindow(layer) : null;
    return layer ? `${layer.id}|${win ? `window:${win.state ?? "normal"}` : "canvas"}|${layer.name ?? ""}` : "";
  }

  function renderPane(
    box: NodeBox,
    parent: { x: number; y: number; kind: "layer" | "pipe" | "stack" | "pane" },
    parentTrack: HTMLElement,
    layer: Layer,
    boxMap: ReadonlyMap<NodeId, NodeBox> = geometry.byId,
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
    const embeddedSettingsPane =
      embedded &&
      embeddedSettings !== undefined &&
      typeof pane.paneType === "string" &&
      pane.paneType.startsWith("settings:");
    if (embeddedSettingsPane) {
      const tabId = pane.paneType!.slice("settings:".length);
      record.el.classList.add("nl-settings-pane");
      record.el.dataset.settingsPanel = tabId;
      record.el.dataset.protected = "true";
      record.el.removeAttribute("data-node-id");
      record.el.removeAttribute("data-pane-id");
      record.content.classList.add("nl-pipe-settings-panel");
      const layerNow = layerOfNode(currentDoc, box.id);
      const isFocus = layerNow?.activePaneId === pane.id;
      record.el.classList.toggle("is-settings-focus", isFocus);
      if (typeof pane.size === "number") {
        record.el.dataset.settingsResized = "true";
      } else {
        delete record.el.dataset.settingsResized;
      }
      if (!record.el.id) record.el.id = embeddedSettings.panelDomId(tabId);
    }
    if (box.hidden) {
      record.el.classList.add("is-tab-hidden");
      if (observed.has(record.content)) {
        watcher.unobserve(record.content);
        observed.delete(record.content);
        measureQueue.delete(record);
      }
      if (box.overlayStackId) {
        const overlayBox = boxMap.get(box.overlayStackId);
        if (overlayBox && overlayBox.kind === "stack") {
          const bodyOrigin = box.body ?? { x: box.x, y: box.y, width: box.width, height: box.height };
          renderNode(
            overlayBox,
            { x: bodyOrigin.x, y: bodyOrigin.y, kind: "pane" },
            record.body,
            layer,
            boxMap,
          );
        }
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
    const embeddedSettingsPaneNow =
      embedded &&
      embeddedSettings !== undefined &&
      typeof pane.paneType === "string" &&
      pane.paneType.startsWith("settings:");
    if (embeddedSettingsPaneNow) {
      const tabId = pane.paneType!.slice("settings:".length);
      const rootTraits = resolvePipeTraits(currentDoc, "_settings");
      if (rootTraits.flow === "tabs") {
        record.el.setAttribute("role", "tabpanel");
        record.el.setAttribute("aria-labelledby", embeddedSettings!.tabDomId(tabId));
        record.el.removeAttribute("aria-label");
      } else {
        record.el.setAttribute("role", "region");
        record.el.removeAttribute("aria-labelledby");
        record.el.setAttribute("aria-label", pane.title ?? tabId);
      }
    }
    const widthText = `${Math.round(box.width)}px`;
    const heightText = `${Math.round(box.height)}px`;
    if (record.dimWidth.textContent !== widthText) {
      record.dimWidth.textContent = widthText;
      record.resizeCrosshair.setAttribute("data-resize-width", widthText);
    }
    if (record.dimHeight.textContent !== heightText) {
      record.dimHeight.textContent = heightText;
      record.resizeCrosshair.setAttribute("data-resize-height", heightText);
    }
    const chromeKey = paneLayerChromeKey(box.id);
    if (record.pane !== pane) {
      record.pane = pane;
      record.layerChromeKey = chromeKey;
      syncPaneChrome(record, pane);
    } else if (record.layerChromeKey !== chromeKey) {
      record.layerChromeKey = chromeKey;
      syncPaneChrome(record, pane);
    }
    if (pane.paneType !== undefined) {
      if (record.el.dataset.paneType !== pane.paneType) record.el.dataset.paneType = pane.paneType;
    } else if (record.el.dataset.paneType !== undefined) {
      delete record.el.dataset.paneType;
    }
    const closeable = resolvePaneCloseable(pane);
    record.el.classList.toggle("is-non-closeable", !closeable);
    if (!closeable) record.el.dataset.closeable = "false";
    else delete record.el.dataset.closeable;
    const exclusive = mountOptions.paneExclusive?.(pane) === true;
    if (record.exclusive !== exclusive) {
      record.exclusive = exclusive;
      record.el.classList.toggle("is-exclusive", exclusive);
      if (exclusive) record.el.dataset.exclusive = "true";
      else delete record.el.dataset.exclusive;
    }
    observePane(record, box.width);
    if (box.overlayStackId) {
      const overlayBox = boxMap.get(box.overlayStackId);
      if (overlayBox && overlayBox.kind === "stack") {
        const bodyOrigin = box.body ?? { x: box.x, y: box.y, width: box.width, height: box.height };
        renderNode(
          overlayBox,
          { x: bodyOrigin.x, y: bodyOrigin.y, kind: "pane" },
          record.body,
          layer,
          boxMap,
        );
      }
    }
  }

  function paneContextFor(record: PaneRecord, pane: Pane = record.pane): PaneRenderContext {
    const layer =
      layerOfNode(currentDoc, record.id) ?? activeLayer(currentDoc) ?? currentDoc.layers[0];
    const resolvedLayer: Layer =
      layer ?? { id: record.id, rootId: record.id, activePaneId: null };
    return {
      paneId: record.id,
      pane,
      layerId: resolvedLayer.id,
      layer: resolvedLayer,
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
    const resizeCrosshair = el("div", {
      className: "nl-pane-resize-crosshair",
      attrs: { "data-nl-part": "resize-crosshair", "aria-hidden": "true" },
    });
    const axisX = el("div", { className: "nl-resize-axis-x" });
    const dimWidth = el("span", {
      className: "nl-resize-dim",
      attrs: { "data-resize-dim": "width" },
    });
    axisX.appendChild(dimWidth);
    const axisY = el("div", { className: "nl-resize-axis-y" });
    const dimHeight = el("span", {
      className: "nl-resize-dim",
      attrs: { "data-resize-dim": "height" },
    });
    axisY.appendChild(dimHeight);
    resizeCrosshair.append(
      axisX,
      axisY,
      el("span", { className: "nl-resize-crosshair-center" }),
    );
    paneEl.append(body, header, resizeCrosshair);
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
      resizeCrosshair,
      dimWidth,
      dimHeight,
      pane,
      layerChromeKey: paneLayerChromeKey(id),
      cleanup: undefined,
      x: Number.NaN,
      y: Number.NaN,
      width: -1,
      height: -1,
      measuredWidth: null,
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
        if (destroyed || presentation === "document") return;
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
      if (presentation === "document") {
        measureQueue.clear();
        return;
      }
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
    if (presentation === "document") return false;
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
    } else if (record.kind === "pipe") {
      for (const cleanup of record.stripCleanups) cleanup();
      record.stripCleanups = [];
      for (const cleanup of record.settingsCleanups) cleanup();
      record.settingsCleanups = [];
    } else {
      record.items.clear();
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
    if (!embedded) record.el.classList.add("is-active");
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
    const activePane = layer && isLayerLive(layer) ? layer.activePaneId : null;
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
    if (!layer || !isLayerLive(layer)) return null;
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
    if (!embedded) syncFullPage();
    // A changed document dragBackend preference always wins; runtime
    // `controls.setDragBackend` stays untouched while the doc field is stable.
    if (resolveDragBackend(previous) !== resolveDragBackend(next)) {
      const effective = resolveDocDragBackend(next);
      if (interactions) {
        interactions.setDragBackend(effective);
      } else {
        defaultDragBackend = effective;
        container.dataset.dragBackend = defaultDragBackend;
      }
    }
    // Apply UI preferences stored on the document automatically (the demo and
    // pop-outs keep one source of truth in `LayoutDoc.ui`).
    const prevUi = previous.ui;
    const nextUi = next.ui;
    const nextTheme = nextUi?.theme;
    if (nextTheme !== undefined) {
      if (nextTheme !== themeMode) {
        themeMode = nextTheme;
        applyTheme();
      }
    } else if (nextTheme !== prevUi?.theme) {
      const fallback = mountOptions.theme ?? "auto";
      if (fallback !== themeMode) {
        themeMode = fallback;
        applyTheme();
      }
    }
    const nextDensity = nextUi?.density;
    if (nextDensity !== undefined) {
      if (nextDensity !== densityMode) {
        densityMode = nextDensity;
        applyDensity();
      }
    } else if (nextDensity !== prevUi?.density) {
      const fallback = mountOptions.density ?? "auto";
      if (fallback !== densityMode) {
        densityMode = fallback;
        applyDensity();
      }
    }
    const nextDragPreview = nextUi?.dragPreview;
    if (interactions) {
      if (nextDragPreview !== undefined) {
        interactions.setDragPreview(nextDragPreview);
      } else if (nextDragPreview !== prevUi?.dragPreview) {
        const fallback =
          interactionConfig === false ? undefined : interactionConfig.dragPreview;
        interactions.setDragPreview(fallback ?? "label");
      }
    }
    const prevLayer = activeLayer(previous);
    const nextLayer = activeLayer(next);
    const prevActive = prevLayer && isLayerLive(prevLayer) ? prevLayer.activePaneId : null;
    const nextActive = nextLayer && isLayerLive(nextLayer) ? nextLayer.activePaneId : null;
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
    const focusLost = focusWasInside && (focusedNow === null || focusedNow === doc.body);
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

  function togglePipeSettings(pipeId: NodeId): void {
    pipeSettings?.toggle(pipeId);
  }

  function setPipeSettings(pipeId: NodeId | null): void {
    pipeSettings?.setOpen(pipeId);
  }

  function closeSettingsForViewAction(): void {
    pipeSettings?.closeForViewAction();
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
    const traitPipeId =
      node.kind === "pipe" ? node.id : (parentPipeOf(currentDoc, nodeId)?.id ?? undefined);
    const action = resolveTitleDoubleClick(currentDoc, traitPipeId);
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
  const configuredDragBackend =
    interactionConfig === false ? undefined : interactionConfig.dragBackend;
  const resolveDocDragBackend = (docNow: LayoutDoc): DragBackendKind =>
    resolveEffectiveDragBackend(docNow, configuredDragBackend);
  let defaultDragBackend: DragBackendKind = resolveDocDragBackend(currentDoc);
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
                if (!parent) break;
                if (parent.kind === "pipe") {
                  const scroller = scrollerOf(parent.id);
                  if (scroller) chain.push(scroller);
                }
                box = parent;
              }
              return chain;
            },
            emit: (command) => mountOptions.onCommand?.(command),
            emitBatch: emitCommandBatch,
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
            getCanvasCamera: () => ({ x: canvasCamera.x, y: canvasCamera.y }),
            setCanvasCamera: (camera) => {
              setCanvasCameraImmediate(camera);
            },
            cancelCanvasCameraAnimation: () => {
              cancelCanvasCameraAnimation();
            },
            previewLayerWorlds,
            getMoveLinkedLayers: getMoveLinkedLayerIds,
          },
          {
            ...interactionConfig,
            ...(currentDoc.ui?.dragPreview !== undefined
              ? { dragPreview: currentDoc.ui.dragPreview }
              : {}),
            dragBackend: defaultDragBackend,
            i18n: activeI18n,
          },
        );

  if (!interactions) container.dataset.dragBackend = defaultDragBackend;

  if (mountOptions.autoResize !== false) {
    watcher.observe(container, () => {
      if (destroyed || presentation === "document") return;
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
  const syncPrintMedia = (): void => {
    const active = printMedia?.matches ?? false;
    if (active === printMediaActive) return;
    printMediaActive = active;
    syncFullPage();
  };
  const onBeforePrint = (): void => {
    printMediaActive = true;
    syncFullPage();
    const next = enterPrintPresentation(presentation, printPresentation);
    if (next) controlsHandle.setPresentation(next);
  };
  const onAfterPrint = (): void => {
    const active = printMedia?.matches ?? false;
    printMediaActive = active;
    const restore = restorePrintPresentation(presentation, printPresentation);
    if (restore) controlsHandle.setPresentation(restore);
    syncFullPage();
  };
  if (!embedded) {
    printMedia?.addEventListener?.("change", syncPrintMedia);
    win.addEventListener("beforeprint", onBeforePrint);
    win.addEventListener("afterprint", onAfterPrint);
  }
  const cancelCameraOnInput = (): void => {
    cancelCameraAnimation();
    cancelCanvasCameraAnimation();
  };
  const cancelCameraOnWheel = (event: WheelEvent): void => {
    // A wheel consumed by the layout (e.g. cycling pipeName tabs) may start a
    // new camera tween in the pointer handler above; do not cancel that one.
    cancelCanvasCameraAnimation();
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

  const layoutHandle: LayoutCoreHandle = {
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
    invalidate() {
      scheduler.cancel();
      render();
    },
  };
  const domHandle: LayoutDomHandle = {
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
  };
  const controlsHandle: LayoutControlsHandle = {
    isPaneExclusive(paneId) {
      const record = nodes.get(paneId);
      return record?.kind === "pane" && record.exclusive;
    },
    setPresentation(mode) {
      if (mode !== "layout" && mode !== "document") return;
      if (presentation === mode) return;
      if (mode === "document") {
        presentationScroll = pipeScrollOffsets();
        presentationSavedInert = container.inert;
      } else if (presentationSavedInert !== null) {
        container.inert = presentationSavedInert;
        presentationSavedInert = null;
      }
      presentation = mode;
      if (mode === "document") cancelCanvasCameraAnimation();
      interactions && interactions.setPresentation(mode);
      container.dataset.nlPresentation = mode;
      writeCanvasTransform();
      if (mode === "document") {
        container.inert = true;
        const active = doc.activeElement;
        if (active instanceof HTMLElement && container.contains(active)) active.blur();
      }
      syncFullPage();
      if (mode === "layout") {
        // Exiting the document projection re-measures the embedded/full-page
        // layout with its real viewport; entering keeps the existing DOM and
        // geometry untouched until the projection is dismissed.
        render();
        if (presentationScroll) {
          const offsets = presentationScroll;
          presentationScroll = null;
          for (const [pipeId, value] of Object.entries(offsets)) {
            const scroller = scrollerOf(pipeId);
            if (!scroller) continue;
            scroller.scrollLeft = value.left;
            scroller.scrollTop = value.top;
          }
        }
      }
      mountOptions.onPresentationChange?.(mode);
    },
    get presentation() {
      return presentation;
    },
    setShowSplitters(visible) {
      applyShowSplitters(visible);
    },
    setDragPreview(mode) {
      if (interactions) interactions.setDragPreview(mode);
    },
    setDragBackend(kind) {
      if (interactions) interactions.setDragBackend(kind);
    },
    get dragBackend() {
      return interactions ? interactions.dragBackend : defaultDragBackend;
    },
    get modifierKey() {
      return interactions ? interactions.modifierKey : null;
    },
    setModifierKey(key) {
      if (interactions) interactions.setModifierKey(key);
    },
    setInputExclusive(enabled) {
      if (interactions) interactions.setInputExclusive(enabled);
    },
    toggleInputExclusive() {
      if (interactions) interactions.toggleInputExclusive();
    },
    get inputExclusive() {
      return interactions ? interactions.inputExclusive : false;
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
    getCamera() {
      return { x: canvasCamera.x, y: canvasCamera.y };
    },
    setCamera(camera, options) {
      applyCanvasCameraTarget(camera, options?.animate === true);
    },
    panCamera(deltaX, deltaY, options) {
      const target = panCanvasCamera(
        canvasCamera,
        deltaX,
        deltaY,
        geometry.canvasBounds,
        canvasViewport(),
      );
      applyCanvasCameraTarget(target, options?.animate === true);
    },
    fitCamera(options) {
      fitCanvasCamera(options?.animate === true);
    },
    revealLayer(layerId, options) {
      revealCanvasLayer(layerId, options?.animate === true);
    },
    getCanvasBounds() {
      const bounds = geometry.canvasBounds;
      return bounds ? { ...bounds } : null;
    },
    moveElements(targets, delta, options) {
      return moveController.moveElements(targets, delta, options);
    },
    previewLayerWorlds(previews) {
      previewLayerWorlds(previews);
    },
    getMoveLinkedLayers() {
      return getMoveLinkedLayerIds();
    },
    setMoveLinkedLayers(layerIds) {
      setMoveLinkedLayerIds(layerIds);
    },
  };
  const overlaysHandle: LayoutOverlaysHandle = {
    openPipeSettings(pipeId, tabId) {
      pipeSettings?.openAtTab(pipeId, tabId);
    },
    get pipeSettings() {
      return pipeSettings?.openPipeId ?? null;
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
  };
  const handle: LayoutHandle = {
    element: container,
    layout: layoutHandle,
    dom: domHandle,
    controls: controlsHandle,
    overlays: overlaysHandle,
    destroy() {
      if (destroyed) return;
      destroyed = true;
      if (presentationSavedInert !== null) {
        container.inert = presentationSavedInert;
        presentationSavedInert = null;
      }
      pendingSingleTabsToggle = null;
      interactions && interactions.destroy();
      printPresentation.before = null;
      teardownFullPage();
      win.removeEventListener("resize", onFillViewportChange);
      win.removeEventListener("scroll", onFillViewportChange, true);
      colorSchemeQuery?.removeEventListener?.("change", onColorSchemeChange);
      pointerQuery?.removeEventListener?.("change", onPointerDensityChange);
      if (!embedded) {
        printMedia?.removeEventListener?.("change", syncPrintMedia);
        win.removeEventListener("beforeprint", onBeforePrint);
        win.removeEventListener("afterprint", onAfterPrint);
      }
      container.removeEventListener("wheel", cancelCameraOnWheel);
      container.removeEventListener("pointerdown", cancelCameraOnInput);
      container.removeEventListener("touchstart", cancelCameraOnInput);
      cancelCameraAnimation();
      cancelCanvasCameraAnimation();
      layerWorldPreviews = null;
      moveLinkedLayers.clear();
      doc.removeEventListener("fullscreenchange", onNativeFullscreenChange);
      clearFillRect();
      clearFillAncestors();
      watcher.disconnect();
      scheduler.cancel();
      pendingReveal.clear();
      revealScheduled = false;
      pendingStripOverflow.clear();
      stripOverflowScheduled = false;
      for (const [scroller, entry] of nestedPinnedScrollers) {
        scroller.removeEventListener("scroll", entry.onScroll);
      }
      nestedPinnedScrollers.clear();
      for (const record of nodes.values()) disposeRecord(record);
      nodes.clear();
      observed.clear();
      updateListeners.clear();
      for (const record of layers.values()) record.el.remove();
      layers.clear();
      canvasSlot.remove();
      backgroundCleanup?.();
      backgroundCleanup = null;
      backgroundSlot.remove();
      if (fillEl) fillEl.classList.remove("is-fill-target");
      fillEl = null;
      fillNodeId = null;
      fillScreen = false;
      expandedPipeId = null;
      cameraCenterMode = "off";
      suppressContinuousCenter = false;
      pipeSettings?.destroy();
      container.classList.remove(
        ROOT_CLASS,
        "nl-settings-mount",
        "is-embedded-settings",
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
      delete container.dataset.nlPresentation;
      delete container.dataset.rootStripPosition;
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
